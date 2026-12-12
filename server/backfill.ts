// Càrrega històrica d'alt volum: recupera articles dels últims dies, els agrupa i en paral·lel
// genera resums, ubicacions i verificacions. Tota la IA surt dels models del BSC.
//   npm run backfill -- --days 7 --concurrency 6 [--no-discover] [--no-verify]
import { XMLParser } from 'fast-xml-parser'
import { db } from './db'
import { ainaReady } from './aina'
import { decodeEntities, detectLanguage, enrichEvents, fillImages, hydrateEvents, locateEvents, markPositives, norm, pool, refineLocations, rescueEvents, runIngestion, UA } from './ingest'
import { enqueuePending, verifyCycle } from './queue'

const arg = (name: string, def: number) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : def }
const flag = (name: string) => process.argv.includes(`--${name}`)
const DAYS = arg('days', 7)
const CONCURRENCY = arg('concurrency', 6)
const DAY = 86_400_000
const day = (t: number) => new Date(t).toISOString().slice(0, 10)
const secs = (t: number) => `${Math.round((Date.now() - t) / 1000)}s`
const key = (title: string) => norm(title).replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 90)

/** Articles antics per mitjà i dia. Els RSS només cobreixen les últimes hores, així que es fa servir la cerca
 *  de Google Notícies (eina convencional): en dona el titular, la data i un enllaç que redirigeix a l'article. */
async function discover(): Promise<number> {
  const c = await db()
  const { data: sources } = await c.from('sources').select('id,name,domain,language').eq('active', true)
  const from = Date.now() - DAYS * DAY
  const seen = new Map<string, Set<string>>()
  for (let page = 0; ; page++) {
    const { data } = await c.from('articles').select('source_id,title').gte('published_at', new Date(from - DAY).toISOString()).range(page * 1000, page * 1000 + 999)
    for (const a of data ?? []) { if (!seen.has(a.source_id)) seen.set(a.source_id, new Set()); seen.get(a.source_id)!.add(key(a.title)) }
    if ((data?.length ?? 0) < 1000) break
  }
  const parser = new XMLParser({ ignoreAttributes: true })
  const tasks = (sources ?? []).flatMap((s) => Array.from({ length: DAYS + 1 }, (_, d) => ({ s, t: from + d * DAY })))
  let added = 0, failed = 0
  await pool(tasks, 3, async ({ s, t }) => {
    try {
      const lang = s.language === 'es' ? 'es' : 'ca'
      const q = encodeURIComponent(`site:${s.domain} after:${day(t - DAY)} before:${day(t + DAY)}`)
      let res: Response | null = null
      for (let attempt = 0; attempt < 4; attempt++) {
        res = await fetch(`https://news.google.com/rss/search?q=${q}&hl=${lang}&gl=ES&ceid=ES:${lang}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) })
        if (res.status !== 429 && res.status < 500) break
        await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)))
      }
      if (!res?.ok) throw new Error(`HTTP ${res?.status}`)
      await new Promise((r) => setTimeout(r, 400))
      const items = parser.parse(await res.text())?.rss?.channel?.item
      const known = seen.get(s.id) ?? seen.set(s.id, new Set()).get(s.id)!
      const rows = []
      for (const it of Array.isArray(items) ? items : items ? [items] : []) {
        const published = Date.parse(String(it.pubDate))
        if (!(published >= from && published <= Date.now())) continue
        const title = decodeEntities(String(it.title ?? '')).replace(/\s+[-–|]\s+[^-–|]{2,40}$/, '').trim()
        const k = key(title)
        if (title.length < 25 || known.has(k) || !it.link) continue
        known.add(k)
        rows.push({ source_id: s.id, url: String(it.link), title: title.slice(0, 300), description: null, published_at: new Date(published).toISOString(), language: detectLanguage(title, s.language), tags: [] })
      }
      for (let i = 0; i < rows.length; i += 200) {
        const { data, error } = await c.from('articles').upsert(rows.slice(i, i + 200), { onConflict: 'url', ignoreDuplicates: true }).select('id')
        if (error) throw new Error(error.message)
        added += data?.length ?? 0
      }
    } catch (e) { failed++; console.error(`[discover] ${s.domain} ${day(t)}: ${(e as Error).message}`) }
  })
  console.log(`[discover] ${added} articles nous · ${tasks.length - failed}/${tasks.length} consultes correctes`)
  return added
}

const count = async (filter: (q: any) => any) => { const c = await db(); const { count } = await filter(c.from('events').select('id', { count: 'exact', head: true }).eq('status', 'published')); return count ?? 0 }

if (!ainaReady()) { console.error('Falta AINA_API_KEY: sense els models no es pot generar res.'); process.exit(1) }
const t0 = Date.now()
const before = await count((q) => q)
console.log(`[backfill] ${DAYS} dies · ${CONCURRENCY} en paral·lel · ${before} notícies publicades abans`)

if (!flag('no-discover')) { const t = Date.now(); await discover(); console.log(`[backfill] descobriment en ${secs(t)}`) }

// Tercera font per a les notícies amb dues fonts independents
if (flag('rescue')) {
  const t = Date.now(); const tot = { checked: 0, added: 0, ready: 0 }
  for (let i = 0; i < 200; i++) {
    const r = await rescueEvents(24, 3)
    tot.checked += r.checked; tot.added += r.added; tot.ready += r.ready
    if (!r.checked) break
    console.log(`[backfill] rescat: ${tot.checked} revisades · ${tot.added} fonts afegides · ${tot.ready} arriben a tres fonts`)
  }
  console.log(`[backfill] rescat en ${secs(t)}`)
}

// Agrupació per finestres de 3 dies que avancen d'un en un, de la més antiga a la més nova.
{
  const t = Date.now(); let published = 0, created = 0
  for (let d = DAYS; d >= 0; d--) {
    const to = Date.now() - (d - 1) * DAY
    const s = await runIngestion({ from: to - 3 * DAY, to, skipFeeds: true, enrich: false })
    published += s.events_published; created += s.events_new
  }
  console.log(`[backfill] agrupació en ${secs(t)} · ${created} esdeveniments nous · ${published} publicats (3+ fonts independents)`)
}

// Resums i ubicacions en paral·lel.
{
  const t = Date.now(); let enriched = 0, located = 0
  for (let i = 0; i < 60; i++) { const n = await enrichEvents(CONCURRENCY * 4, CONCURRENCY); enriched += n; if (!n) break }
  console.log(`[backfill] ${enriched} resums en ${secs(t)}`)
  const t2 = Date.now()
  for (let i = 0; i < 60; i++) { const n = await locateEvents(CONCURRENCY * 4, CONCURRENCY); located += n; if (!n) break }
  console.log(`[backfill] ${located} ubicacions en ${secs(t2)}`)
}

// Text i foto de la pàgina original, ubicació exacta i categoria Positives.
{
  const t = Date.now(); let hydrated = 0, images = 0, refined = 0, positives = 0
  for (let i = 0; i < 60; i++) { const n = await hydrateEvents(24, 3); hydrated += n; if (!n) break }
  for (let i = 0; i < 20; i++) { const n = await fillImages(40); images += n; if (!n) break }
  for (let i = 0; i < 40; i++) { const n = await refineLocations(CONCURRENCY * 4, CONCURRENCY); refined += n; if (!n) break }
  for (let i = 0; i < 40; i++) { const before = positives; positives += await markPositives(40); if (i > 2 && positives === before) break }
  console.log(`[backfill] ${hydrated} articles llegits · ${images} fotos · ${refined} ubicacions exactes · ${positives} positives en ${secs(t)}`)
}

// Verificacions Tallafocs en paral·lel.
if (!flag('no-verify')) {
  const t = Date.now(); let ok = 0, error = 0
  for (let i = 0; i < 400; i++) {
    await enqueuePending(CONCURRENCY * 2)
    const r = await verifyCycle(CONCURRENCY, CONCURRENCY * 2)
    ok += r.ok; error += r.error
    if (!r.ok && !r.error) break
    console.log(`[backfill] verificades ${ok} (errors ${error}) · ${(ok / ((Date.now() - t) / 60_000)).toFixed(1)}/min`)
  }
  console.log(`[backfill] ${ok} verificacions en ${secs(t)} · ${error} errors`)
}

const after = await count((q) => q)
console.log(`[backfill] fet en ${secs(t0)} · notícies publicades: ${before} → ${after} · amb resum ${await count((q) => q.not('summary', 'is', null))} · verificades ${await count((q) => q.neq('verification_status', 'pendent'))}`)
process.exit(0)
