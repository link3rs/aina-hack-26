import { XMLParser } from 'fast-xml-parser'
import { db, env } from './db'
import { ainaReady, chatJson, decide, translate } from './aina'
import { AGENCIES, CATEGORY_KEYWORDS, EXTRA_FEEDS, PLACES, SOURCES, type Place } from './catalog'
import { keywords, pageImage, readArticle, resolveGoogleNews, searchPress } from './search'

const FOREIGN_PER_CYCLE = Number(process.env.FOREIGN_PER_CYCLE ?? 24)
export const UA = 'Mozilla/5.0 (compatible; PuntIComaBot/0.1; +https://veu.link3rs.com)'
const WINDOW_H = 72
const PIPELINE_CONCURRENCY = Number(process.env.PIPELINE_CONCURRENCY ?? 4)

/** Executa fn sobre tots els elements amb un màxim de `n` alhora. */
export async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, async () => { while (i < items.length) await fn(items[i++]) }))
}
const MIN_INDEPENDENT = 3
const SIM_THRESHOLD = Number(process.env.CLUSTER_THRESHOLD ?? 0.3)
const COMPACT_AVG = Number(process.env.CLUSTER_AVG ?? 0.2)

// ───────────────────────── Text
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', hellip: '…', middot: '·', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', euro: '€' }
export function decodeEntities(s: string) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
}
export function stripHtml(html: string) {
  return decodeEntities(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
}

const STOP = new Set(('el la els les un una uns unes de del dels al als a amb per que què i o en es se s no ni és son són ha han hi ho va van ser fer fa com més mes pero però si ja molt tot tots aquest aquesta aquests seu seva seus sobre entre fins des després abans durant contra sense també quan on qui cap any anys dia dies avui ahir demà nou nova pot poden vol dir diu segons ' +
  'los las unos unas y con por para su sus lo le les este esta estos como mas más muy sin tras desde hasta hay fue han ser son está están año años hoy ayer dice según tiene puede cuando donde quien todo todos').split(' '))

export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
function stems(text: string): string[] {
  return norm(text).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d{1,2}$/.test(w)).map((w) => w.slice(0, 6))
}

export function detectLanguage(text: string, fallback: string): string {
  const t = ` ${text.toLowerCase()} `
  const count = (words: string[]) => words.reduce((n, w) => n + (t.split(w).length - 1), 0)
  const ca = count([' amb ', ' els ', ' i ', ' és ', ' aquest', ' per a ', ' què ', "l'", ' seva ', ' dels ', 'ç'])
  const es = count([' con ', ' los ', ' y ', ' es ', ' este ', ' para ', ' qué ', ' su ', ' las ', 'ñ', ' del '])
  if (ca + es < 3) return fallback
  return ca >= es ? 'ca' : 'es'
}

// ───────────────────────── RSS
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text', processEntities: true, htmlEntities: true })
const text = (v: unknown): string => (v == null ? '' : typeof v === 'object' ? String((v as Record<string, unknown>)['#text'] ?? '') : String(v))
const arr = <T,>(v: T | T[] | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v])

type Parsed = { url: string; title: string; description: string; content: string; image_url: string | null; author: string | null; tags: string[]; published_at: string }

function pickImage(item: Record<string, unknown>, html: string): string | null {
  const candidates: unknown[] = [
    ...arr(item['media:content'] as object), ...arr(item['media:thumbnail'] as object), ...arr(item.enclosure as object),
    ...arr((item['media:group'] as Record<string, unknown> | undefined)?.['media:content'] as object),
  ]
  for (const c of candidates) {
    const o = c as Record<string, string>
    const url = o?.['@_url']
    const type = o?.['@_type'] ?? o?.['@_medium'] ?? ''
    if (url && !/video|audio/.test(type)) return url
  }
  const m = html.match(/<img[^>]+src=["']([^"']+)["']/i)
  return m ? decodeEntities(m[1]) : null
}

function parseFeed(body: string): Parsed[] {
  const doc = xml.parse(body)
  const items = arr(doc?.rss?.channel?.item ?? doc?.feed?.entry ?? doc?.['rdf:RDF']?.item) as Record<string, unknown>[]
  const out: Parsed[] = []
  for (const it of items) {
    const links = arr(it.link as unknown)
    const link = links.map((l) => (typeof l === 'string' ? l : (l as Record<string, string>)['@_href'] ?? text(l))).find(Boolean) ?? text(it.guid)
    const title = stripHtml(text(it.title))
    const rawDesc = text(it.description ?? it.summary)
    const rawContent = text(it['content:encoded'] ?? it.content)
    const date = new Date(text(it.pubDate ?? it.published ?? it.updated ?? it['dc:date']))
    if (!link || !/^https?:/.test(link) || !title || Number.isNaN(date.getTime())) continue
    out.push({
      url: link.trim().split('#')[0],
      title,
      description: stripHtml(rawDesc).slice(0, 600),
      content: stripHtml(rawContent).slice(0, 6000),
      image_url: pickImage(it, rawContent + rawDesc),
      author: stripHtml(text(it['dc:creator'] ?? (it.author as Record<string, unknown>)?.name ?? it.author)).slice(0, 120) || null,
      tags: arr(it.category as unknown).map((c) => stripHtml(text(c))).filter(Boolean).slice(0, 8),
      published_at: date.toISOString(),
    })
  }
  return out
}

function detectAgency(a: Parsed): string | null {
  const probe = `${a.author ?? ''} | ${a.description.slice(0, 160)} | ${a.content.slice(0, 200)} | ${a.content.slice(-120)}`
  for (const [name, re] of AGENCIES) if (re.test(probe)) return name
  return null
}

// ───────────────────────── Classificació i geolocalització
export function classify(textBlob: string, title: string): string {
  const t = ` ${norm(title)} ${norm(title)} ${norm(title)} ${norm(textBlob)} `
  let best = 'societat'
  let bestScore = 0
  for (const [slug, words] of Object.entries(CATEGORY_KEYWORDS)) {
    let score = 0
    for (const w of words) score += t.split(norm(w)).length - 1
    if (score > bestScore) { best = slug; bestScore = score }
  }
  return best
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const placeRes = PLACES.map((p) => ({ p, re: new RegExp(`(?<![\\p{L}])(${[p.name, ...(p.alt ?? [])].map(escapeRe).join('|')})(?![\\p{L}])`, 'gu') }))
const CLUB_CITIES = new Set(['Barcelona', 'Girona', 'Madrid', 'València', 'Sevilla', 'Bilbao'])

export function locate(articles: { title: string; description: string | null }[], category: string): Place | null {
  let best: Place | null = null
  let bestScore = 0
  for (const { p, re } of placeRes) {
    if (category === 'esports' && CLUB_CITIES.has(p.name)) continue
    let score = 0
    for (const a of articles) {
      score += (a.title.match(re)?.length ?? 0) * 3 + ((a.description ?? '').match(re)?.length ?? 0)
    }
    if (p.precision === 'municipi') score *= 1.2
    if (score > bestScore) { best = p; bestScore = score }
  }
  return bestScore >= 3 ? best : null
}

// ───────────────────────── Agrupació
type Art = {
  id: string; source_id: string; url: string; title: string; description: string | null; content: string | null
  image_url: string | null; language: string; origin_agency: string | null; published_at: string; tags: string[]
}
type Vec = Map<string, number>

function vectorize(arts: Art[]): Vec[] {
  const docs = arts.map((a) => [...stems(a.title), ...stems(a.title), ...stems((a.description ?? '').slice(0, 300))])
  const df = new Map<string, number>()
  for (const d of docs) for (const s of new Set(d)) df.set(s, (df.get(s) ?? 0) + 1)
  return docs.map((d) => {
    const v: Vec = new Map()
    for (const s of d) v.set(s, (v.get(s) ?? 0) + 1)
    let len = 0
    for (const [s, tf] of v) {
      const w = (1 + Math.log(tf)) * Math.log(1 + arts.length / (df.get(s) ?? 1))
      v.set(s, w); len += w * w
    }
    len = Math.sqrt(len) || 1
    for (const [s, w] of v) v.set(s, w / len)
    return v
  })
}
function cosine(a: Vec, b: Vec) {
  if (a.size > b.size) [a, b] = [b, a]
  let dot = 0
  for (const [s, w] of a) { const o = b.get(s); if (o) dot += w * o }
  return dot
}

/** Semblança mitjana de cada article amb la resta del grup (0–1). Un article que no hi pertany queda molt per sota. */
export function cohesion(arts: { title: string; description: string | null }[]): number[] {
  const vecs = vectorize(arts as Art[])
  return arts.map((_, i) => arts.length < 2 ? 1 : vecs.reduce((sum, v, j) => (j === i ? sum : sum + cosine(vecs[i], v)), 0) / (arts.length - 1))
}

/** Parteix un grup enllaçat en cadena en subgrups compactes: un article només entra en un subgrup
 *  si s'assembla prou a la MITJANA dels seus membres, no només a un d'ells. */
function compact(group: number[], vecs: Vec[], titleSets: Set<string>[], avgMin: number): number[][] {
  if (group.length < 3) return [group]
  const subs: number[][] = []
  for (const i of group) {
    let best = -1, bestAvg = 0
    subs.forEach((sub, k) => {
      const avg = sub.reduce((s, j) => s + cosine(vecs[i], vecs[j]), 0) / sub.length
      const shares = sub.some((j) => { let n = 0; for (const t of titleSets[i]) if (titleSets[j].has(t)) n++; return n >= 2 })
      if (avg >= avgMin && (shares || avg >= 0.6) && avg > bestAvg) { best = k; bestAvg = avg }
    })
    if (best >= 0) subs[best].push(i); else subs.push([i])
  }
  return subs
}

export function cluster(arts: Art[], avgMin = COMPACT_AVG): number[][] {
  const vecs = vectorize(arts)
  const titleSets = arts.map((a) => new Set(stems(a.title)))
  const parent = arts.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  for (let i = 0; i < arts.length; i++) {
    for (let j = i + 1; j < arts.length; j++) {
      if (Math.abs(Date.parse(arts[i].published_at) - Date.parse(arts[j].published_at)) > 48 * 3600_000) continue
      const sim = cosine(vecs[i], vecs[j])
      if (sim < SIM_THRESHOLD) continue
      let shared = 0
      for (const s of titleSets[i]) if (titleSets[j].has(s)) shared++
      if (shared >= 2 || sim >= 0.6) parent[find(i)] = find(j)
    }
  }
  const groups = new Map<number, number[]>()
  arts.forEach((_, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), i]) })
  return avgMin <= 0 ? [...groups.values()] : [...groups.values()].flatMap((g) => compact(g, vecs, titleSets, avgMin))
}

const SAME = 'Mateix fet', OTHER = 'Fets diferents'
export const sameFact = (a: string, b: string) => decide(`Titular A: ${a}\nTitular B: ${b}`, 'Els dos titulars expliquen el mateix fet concret (mateixos protagonistes, mateix lloc i mateix moment)?', [SAME, OTHER])

/** CatDecide confirma quins articles d'una notícia parlen del mateix fet que el seu titular de referència.
 *  Un article només es descarta si el model diu «fets diferents» amb molta seguretat i dues vegades:
 *  contra el titular de la notícia i contra un altre article que sí que hi pertany.
 *  Retorna els índexs descartats; null si el model no ha pogut decidir res. */
export async function outsiders(arts: { title: string }[], reference: string, sure = GROUP_SURE): Promise<number[] | null> {
  if (!ainaReady() || !arts.length) return []
  const first = await Promise.all(arts.map((a) => a.title.trim() === reference.trim() ? Promise.resolve({ choice: SAME, p: 1 }) : sameFact(reference, a.title)))
  if (first.every((d) => !d)) return null
  const inside = arts.filter((_, i) => first[i]?.choice === SAME).sort((a, b) => b.title.length - a.title.length)
  const out: number[] = []
  for (let i = 0; i < arts.length; i++) {
    const d = first[i]
    if (!d || d.choice !== OTHER || d.p < sure) continue
    const second = inside.find((a) => a.title !== reference)
    if (!second) { out.push(i); continue }
    const d2 = await sameFact(second.title, arts[i].title)
    if (d2 && d2.choice === OTHER && d2.p >= sure) out.push(i)
  }
  return out
}
const GROUP_SURE = Number(process.env.GROUP_SURE ?? 0.9)
const GROUP_CHECK = process.env.GROUP_CHECK !== 'off'
const MAX_GROUP_CHECKS = Number(process.env.MAX_GROUP_CHECKS ?? 14)

// ───────────────────────── Pipeline
export type IngestStats = { feeds_ok: number; feeds_error: number; articles_new: number; events_new: number; events_updated: number; events_published: number; enriched: number; located?: number; images?: number; hydrated?: number; refined?: number; translated?: number; rejected?: number; positives?: number; rescued?: number }

export async function fetchFeed(url: string): Promise<Parsed[]> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml, */*' }, signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return parseFeed(await res.text())
}

export type IngestOptions = { from?: number; to?: number; skipFeeds?: boolean; enrich?: boolean }

/** Un cicle d'indexació. Amb `from`/`to` agrupa una finestra concreta (càrrega històrica) sense tornar a llegir els feeds. */
export async function runIngestion(o: IngestOptions = {}): Promise<IngestStats> {
  const c = await db()
  const stats: IngestStats = { feeds_ok: 0, feeds_error: 0, articles_new: 0, events_new: 0, events_updated: 0, events_published: 0, enriched: 0 }
  const { data: job } = await c.from('ingestion_jobs').insert({}).select('id').single()
  try {
    // 1. Fonts i nomenclàtor
    await c.from('sources').upsert(SOURCES, { onConflict: 'domain', ignoreDuplicates: true })
    await c.from('locations').upsert(
      PLACES.map((p) => ({ name: p.name, region: p.region ?? null, country: p.country, precision: p.precision, geom: `SRID=4326;POINT(${p.lng} ${p.lat})` })),
      { onConflict: 'name,country', ignoreDuplicates: true },
    )
    const { data: sources } = await c.from('sources').select('*').eq('active', true)
    const { data: locs } = await c.from('locations').select('id,name,country')
    const locId = new Map((locs ?? []).map((l) => [`${l.name}|${l.country}`, l.id as string]))
    const sourceById = new Map((sources ?? []).map((s) => [s.id as string, s]))

    // 2. Descobriment i extracció
    const since = o.from ?? Date.now() - WINDOW_H * 3600_000
    const until = o.to ?? Date.now() + 3600_000
    const foreign: { source_id: string; lang: string; item: Parsed }[] = []
    if (!o.skipFeeds) await Promise.all((sources ?? []).map(async (s) => {
      try {
        const extra = (await Promise.all((EXTRA_FEEDS[s.domain as string] ?? []).map((u) => fetchFeed(u).catch(() => [] as Parsed[])))).flat()
        const seenUrl = new Set<string>()
        let items = [...await fetchFeed(s.feed_url), ...extra].filter((i) => !seenUrl.has(i.url) && seenUrl.add(i.url)).filter((i) => Date.parse(i.published_at) > since && Date.parse(i.published_at) < Date.now() + 3600_000)
        // Altres llengües: es reserven per traduir-les al català abans de desar-les
        if (s.language !== 'ca' && s.language !== 'es') { foreign.push(...items.slice(0, 12).map((item) => ({ source_id: s.id as string, lang: s.language as string, item }))); items = [] }
        const rows = items.map((i) => ({
          source_id: s.id, ...i, origin_agency: detectAgency(i),
          language: detectLanguage(`${i.title} ${i.description}`, s.language),
        }))
        if (rows.length) {
          const { data, error } = await c.from('articles').upsert(rows, { onConflict: 'url', ignoreDuplicates: true }).select('id')
          if (error) throw new Error(error.message)
          stats.articles_new += data?.length ?? 0
        }
        stats.feeds_ok++
        await c.from('sources').update({ last_fetched_at: new Date().toISOString(), last_error: null }).eq('id', s.id)
      } catch (e) {
        stats.feeds_error++
        await c.from('sources').update({ last_error: String((e as Error).message).slice(0, 300) }).eq('id', s.id)
      }
    }))

    // 2b. Fonts internacionals: SalamandraTA tradueix titular i entradeta; es conserva el titular original
    if (foreign.length && ainaReady()) {
      const known = new Set<string>()
      const urls = foreign.map((f) => f.item.url)
      for (let i = 0; i < urls.length; i += 15) {
        const { data } = await c.from('articles').select('url').in('url', urls.slice(i, i + 15))
        for (const r of data ?? []) known.add(r.url as string)
      }
      // Repartit entre mitjans (els més recents de cadascun) per no gastar la quota en un de sol
      const bySource = new Map<string, typeof foreign>()
      for (const f of foreign.filter((x) => !known.has(x.item.url)).sort((a, b) => Date.parse(b.item.published_at) - Date.parse(a.item.published_at))) bySource.set(f.source_id, [...(bySource.get(f.source_id) ?? []), f])
      const picked: typeof foreign = []
      for (let round = 0; picked.length < FOREIGN_PER_CYCLE && round < 12; round++) for (const list of bySource.values()) if (list[round] && picked.length < FOREIGN_PER_CYCLE) picked.push(list[round])
      let translated = 0, failed = 0, lastError = ''
      await pool(picked, 4, async ({ source_id, lang, item }) => {
        const title = await translate(item.title, lang, 'ca')
        if (!title || title.trim().toLowerCase() === item.title.trim().toLowerCase()) { failed++; return }
        const description = item.description ? (await translate(item.description.slice(0, 400), lang, 'ca')) ?? '' : ''
        const { data, error } = await c.from('articles').upsert([{ ...item, source_id, title: title.slice(0, 300), title_original: item.title, description, content: '', origin_agency: detectAgency(item), language: lang }], { onConflict: 'url', ignoreDuplicates: true }).select('id')
        if (error) { failed++; lastError = error.message }
        translated += data?.length ?? 0
      })
      stats.articles_new += translated
      stats.translated = translated
      if (failed) console.error(`[ingest] traducció: ${failed} de ${picked.length} sense desar${lastError ? ` · ${lastError.slice(0, 160)}` : ' (el model no ha respost)'}`)
    }

    // 3-5. Duplicats, agrupació i recompte de fonts independents
    // Es llegeixen per pàgines i començant pels més recents: l'API retorna com a màxim 1.000 files per consulta,
    // i si es tallés pels més antics els articles nous no s'agruparien mai.
    const recent: Art[] = []
    for (let page = 0; page < 6; page++) {
      const { data } = await c.from('articles')
        .select('id,source_id,url,title,description,content,image_url,language,origin_agency,published_at,tags')
        .gte('published_at', new Date(since).toISOString()).lt('published_at', new Date(until).toISOString())
        .order('published_at', { ascending: false }).range(page * 1000, page * 1000 + 999)
      recent.push(...((data ?? []) as Art[]))
      if ((data?.length ?? 0) < 1000) break
    }
    const arts = recent.reverse()
    const mapped = new Map<string, string>()
    for (let i = 0; i < arts.length; i += 300) {
      const { data } = await c.from('event_articles').select('event_id,article_id').in('article_id', arts.slice(i, i + 300).map((a) => a.id))
      for (const r of data ?? []) mapped.set(r.article_id, r.event_id)
    }

    // Articles que ALIA ja ha descartat d'una notícia: no s'hi tornen a afegir
    const rejected = new Set<string>()
    for (let i = 0; i < arts.length; i += 300) {
      const { data } = await c.from('event_article_rejections').select('event_id,article_id').in('article_id', arts.slice(i, i + 300).map((a) => a.id))
      for (const r of data ?? []) rejected.add(`${r.event_id}|${r.article_id}`)
    }
    const freshBy = new Map<string, Set<string>>()

    const touched = new Set<string>()
    for (const group of cluster(arts)) {
      if (group.length < 2) continue
      const members = group.map((i) => arts[i])
      const tally = new Map<string, number>()
      for (const m of members) { const e = mapped.get(m.id); if (e) tally.set(e, (tally.get(e) ?? 0) + 1) }
      let eventId = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
      let fresh = members.filter((m) => !mapped.has(m.id) && !(eventId && rejected.has(`${eventId}|${m.id}`)))
      if (!fresh.length) {
        // Articles que ALIA va separar d'aquesta notícia: si són dos o més, formen una notícia pròpia (que també es comprovarà)
        const orphans = members.filter((m) => !mapped.has(m.id))
        if (orphans.length < 2) continue
        fresh = orphans; eventId = undefined as unknown as string
      }
      if (!eventId) {
        const pool0 = fresh.length === members.length ? members : fresh
        const lead = pool0.find((m) => m.language === 'ca') ?? pool0[0]
        const { data: ev, error } = await c.from('events')
          .insert({ title: lead.title, first_seen_at: members[0].published_at, last_updated_at: members[members.length - 1].published_at })
          .select('id').single()
        if (error || !ev) continue
        eventId = ev.id as string
        stats.events_new++
      } else stats.events_updated++
      await c.from('event_articles').upsert(fresh.map((m) => ({ event_id: eventId, article_id: m.id })), { onConflict: 'article_id', ignoreDuplicates: true })
      for (const m of fresh) mapped.set(m.id, eventId)
      touched.add(eventId)
      freshBy.set(eventId, new Set([...(freshBy.get(eventId) ?? []), ...fresh.map((m) => m.id)]))
    }
    // Notícies pendents amb prou fonts que encara esperen la confirmació d'ALIA
    const { data: waiting } = await c.from('events').select('id').eq('status', 'pending').gte('independent_sources', MIN_INDEPENDENT).is('grouping_checked_at', null).order('last_updated_at', { ascending: false }).limit(Number(process.env.WAITING_LIMIT ?? 30))
    if (GROUP_CHECK) for (const w of waiting ?? []) touched.add(w.id as string)
    let checks = 0

    // 6, 11, 12. Classificació, geolocalització i publicació
    for (const eventId of touched) {
      const { data: ev } = await c.from('events').select('*').eq('id', eventId).single()
      const { data: links } = await c.from('event_articles').select('articles(*)').eq('event_id', eventId)
      let members = ((links ?? []).map((l) => l.articles as unknown as Art)).filter(Boolean).sort((a, b) => a.published_at.localeCompare(b.published_at))
      if (!ev || !members.length) continue
      const keysOf = (list: Art[]) => new Set(list.map((m) => m.origin_agency ?? sourceById.get(m.source_id)?.owner_group ?? m.source_id))

      // 5b. Abans de publicar (o d'afegir fonts a una notícia publicada), ALIA confirma que els articles parlen del mateix fet
      const freshIds = freshBy.get(eventId) ?? new Set<string>()
      const wouldPublish = ev.status === 'pending' && keysOf(members).size >= MIN_INDEPENDENT
      let hold = false, checked = false
      if (GROUP_CHECK && ainaReady() && (wouldPublish || (ev.status === 'published' && freshIds.size))) {
        if (checks >= MAX_GROUP_CHECKS) hold = true
        else {
          checks++
          const cand = (wouldPublish ? members : members.filter((m) => freshIds.has(m.id))).slice(0, 14)
          const out = await outsiders(cand, ev.title)
          if (out === null) hold = true
          else {
            checked = true
            const drop = out.map((i) => cand[i].id)
            if (drop.length) {
              await c.from('event_article_rejections').upsert(drop.map((article_id) => ({ event_id: eventId, article_id })), { onConflict: 'event_id,article_id', ignoreDuplicates: true })
              await c.from('event_articles').delete().eq('event_id', eventId).in('article_id', drop)
              members = members.filter((m) => !drop.includes(m.id))
              stats.rejected = (stats.rejected ?? 0) + drop.length
              if (!members.length) continue
            }
          }
        }
      }
      const keys = keysOf(members)
      const blob = members.map((m) => `${m.title}. ${m.description ?? ''} ${m.tags.join(' ')}`).join(' ')
      const category = ev.category_slug ?? classify(blob, members.map((m) => m.title).join(' '))
      const withImage = members.find((m) => m.image_url && m.language === 'ca') ?? members.find((m) => m.image_url)
      const publish = ev.status === 'pending' && keys.size >= MIN_INDEPENDENT && !hold
      const grew = members.length > ev.article_count
      await c.from('events').update({
        category_slug: category,
        location_id: ev.location_id ?? null, // la ubicació la decideix ALIA a locateEvents()
        image_url: ev.image_url ?? withImage?.image_url ?? null,
        image_credit: ev.image_credit ?? (withImage ? sourceById.get(withImage.source_id)?.name ?? null : null),
        article_count: members.length,
        independent_sources: keys.size,
        ...(checked ? { grouping_checked_at: new Date().toISOString() } : {}),
        last_updated_at: members[members.length - 1].published_at,
        ...(publish ? { status: 'published', published_at: new Date().toISOString() } : {}),
      }).eq('id', eventId)
      if (publish) {
        stats.events_published++
        await c.from('revisions').insert({ event_id: eventId, kind: 'publicacio', note: `Publicada amb ${keys.size} fonts independents (${members.length} articles).` })
      } else if (ev.status === 'published' && grew) {
        await c.from('revisions').insert({ event_id: eventId, kind: 'noves_fonts', note: `S'hi han afegit articles nous: ${members.length} articles de ${keys.size} fonts independents.` })
        await notifySavers(eventId, 'saved_updates', 'Actualització d’una notícia guardada', ev.title)
      }
    }

    // 9b. Tercera font per a les notícies que s'han quedat amb dues (es publicaran al cicle següent, un cop confirmades)
    if (o.enrich !== false) stats.rescued = (await rescueEvents(Number(process.env.RESCUE_PER_CYCLE ?? 6))).added

    // 10. Titulars i resums (només amb models AINA; sense clau, queden pendents)
    if (o.enrich !== false) stats.enriched = await enrichEvents(14)

    // 11. Ubicació precisa: la decideix ALIA; Nominatim només converteix el nom en coordenades
    if (o.enrich !== false) stats.located = await locateEvents(16)

    // 12. Fotos: si el feed no en portava, es llegeix la imatge principal de la pàgina de l'article
    if (o.enrich !== false) { stats.hydrated = await hydrateEvents(8, 2); stats.images = await fillImages(12); stats.refined = await refineLocations(8); stats.positives = await markPositives(12) }

    await c.from('ingestion_jobs').update({ status: 'ok', stats, finished_at: new Date().toISOString() }).eq('id', job?.id)
    return stats
  } catch (e) {
    await c.from('ingestion_jobs').update({ status: 'error', stats, error: String((e as Error).message), finished_at: new Date().toISOString() }).eq('id', job?.id)
    throw e
  }
}

export async function notifySavers(eventId: string, pref: string, title: string, body: string) {
  const c = await db()
  // El backend no pot llegir bookmarks aliens (RLS); la funció SQL fa el fan-out respectant preferències.
  await c.rpc('notify_event_savers', { p_event: eventId, p_pref: pref, p_title: title, p_body: body })
}

const CATS = Object.keys(CATEGORY_KEYWORDS)

/** Genera titular neutral i resum multi-font amb ALIA. */
/** Llegeix les pàgines originals dels articles d'una notícia (fins a `perEvent`): adreça real, foto i text.
 *  Dona foto a les notícies que no en tenen i text complet per al resum, la ubicació i Tallafocs. */
export async function hydrateEvents(limit: number, concurrency = 2, perEvent = 3): Promise<number> {
  const c = await db()
  const pick = async (noImage: boolean) => {
    let q = c.from('events').select('id,image_url,event_articles!inner(articles!inner(id))').eq('status', 'published')
      .is('event_articles.articles.hydrated_at', null).order('last_updated_at', { ascending: false }).limit(limit)
    q = noImage ? q.is('image_url', null) : q.not('image_url', 'is', null)
    return ((await q).data ?? []) as { id: string; image_url: string | null }[]
  }
  const events = await pick(true)
  if (events.length < limit) events.push(...(await pick(false)).slice(0, limit - events.length))
  let done = 0
  await pool(events, concurrency, async (ev) => {
    const { data: links } = await c.from('event_articles').select('articles(id,url,language,description,content,image_url,hydrated_at,source_id,sources(name))').eq('event_id', ev.id)
    const arts = (links ?? []).map((l) => l.articles as unknown as { id: string; url: string; language: string; description: string | null; content: string | null; image_url: string | null; hydrated_at: string | null; source_id: string; sources: { name: string } | null })
      .filter((a) => a && !a.hydrated_at)
    // Un article per mitjà, en català primer: així la foto i el text vénen de fonts diferents.
    const seen = new Set<string>()
    const todo = arts.sort((a, b) => Number(b.language === 'ca') - Number(a.language === 'ca')).filter((a) => !seen.has(a.source_id) && seen.add(a.source_id)).slice(0, perEvent)
    let image = ev.image_url, credit: string | null = null
    for (const a of todo) {
      const now = new Date().toISOString()
      const real = a.url.includes('news.google.com') ? await resolveGoogleNews(a.url) : a.url
      const page = real ? await readArticle(real) : null
      if (!page) { await c.from('articles').update({ hydrated_at: now }).eq('id', a.id); await new Promise((r) => setTimeout(r, 400)); continue }
      const patch = { hydrated_at: now, image_url: a.image_url ?? page.image, content: a.content?.trim() ? a.content : page.text, description: a.description?.trim() ? a.description : page.description || page.text.slice(0, 300) }
      // L'adreça real pot existir ja (mateix article arribat pel feed del mitjà): en aquest cas es conserva l'enllaç antic.
      const { error } = await c.from('articles').update({ ...patch, url: real! }).eq('id', a.id)
      if (error) await c.from('articles').update(patch).eq('id', a.id)
      if (!image && page.image) { image = page.image; credit = a.sources?.name ?? null }
      await new Promise((r) => setTimeout(r, 400))
    }
    if (image && !ev.image_url) await c.from('events').update({ image_url: image, image_credit: credit }).eq('id', ev.id).is('image_url', null)
    if (todo.length) done++
  })
  return done
}

/** CatDecide decideix si una notícia publicada és una bona notícia (categoria «Positives»). */
export async function markPositives(limit: number): Promise<number> {
  if (!ainaReady()) return 0
  const c = await db()
  const { data: events } = await c.from('events').select('id,title,summary').eq('status', 'published').not('summary', 'is', null)
    .is('positive_checked_at', null).order('last_updated_at', { ascending: false }).limit(limit)
  let positives = 0
  await pool(events ?? [], 4, async (ev) => {
    const d = await decide(`${ev.title}. ${String(ev.summary ?? '').slice(0, 400)}`, 'És una bona notícia? (un avenç, un èxit, una millora, una celebració o un fet esperançador)', ['Bona notícia', 'Notícia neutra', 'Mala notícia'])
    if (!d) return
    const yes = d.choice === 'Bona notícia' && d.p >= POSITIVE_SURE
    await c.from('events').update({ is_positive: yes, positive_checked_at: new Date().toISOString(), positive_model: env.models.catdecide }).eq('id', ev.id)
    if (yes) positives++
  })
  return positives
}
const POSITIVE_SURE = Number(process.env.POSITIVE_SURE ?? 0.7)

/** Notícies publicades sense foto: es prova la imatge principal dels seus articles (enllaços directes al mitjà). */
export async function fillImages(limit: number, concurrency = PIPELINE_CONCURRENCY): Promise<number> {
  const c = await db()
  const { data: events } = await c.from('events').select('id').eq('status', 'published').is('image_url', null).order('last_updated_at', { ascending: false }).limit(limit * 3)
  let done = 0
  await pool(events ?? [], concurrency, async (ev) => {
    if (done >= limit) return
    const { data: links } = await c.from('event_articles').select('articles(url,language,sources(name))').eq('event_id', ev.id).limit(12)
    const arts = (links ?? []).map((l) => l.articles as unknown as { url: string; language: string; sources: { name: string } | null })
      .filter((a) => a?.url && !a.url.includes('news.google.com')).sort((a, b) => Number(b.language === 'ca') - Number(a.language === 'ca')).slice(0, 3)
    for (const a of arts) {
      const img = await pageImage(a.url)
      if (!img) continue
      await c.from('events').update({ image_url: img, image_credit: a.sources?.name ?? null }).eq('id', ev.id).is('image_url', null)
      done++
      return
    }
  })
  return done
}

export async function enrichEvents(limit: number, concurrency = PIPELINE_CONCURRENCY): Promise<number> {
  const c = await db()
  const { data: events } = await c.from('events').select('id,title,category_slug')
    .eq('status', 'published').is('summary', null).order('last_updated_at', { ascending: false }).limit(limit)
  let done = 0
  await pool(events ?? [], concurrency, async (ev) => {
    const { data: links } = await c.from('event_articles').select('articles(title,description,language,sources(name))').eq('event_id', ev.id)
    const arts = (links ?? []).map((l) => l.articles as unknown as { title: string; description: string | null; language: string; sources: { name: string } })
    if (!ainaReady()) {
      // Sense models: com a mínim tradueix… res. No inventem resums; només garantim titular en català si n'hi ha.
      return
    }
    try {
      const corpus = arts.slice(0, 8).map((a, i) => `[${i + 1}] ${a.sources?.name}: ${a.title}. ${a.description ?? ''}`).join('\n')
      const out = await chatJson<{ titular?: string; resum?: string; categoria?: string }>([
        { role: 'system', content: 'Ets l\'editor de Punt i Coma, un servei català de contrast informatiu. Escrius en català, amb to neutral i sense opinions. Només fas servir fets presents a les fonts proporcionades. Si les fonts discrepen, ho dius explícitament sense resoldre-ho.' },
        { role: 'user', content: `Fonts sobre un mateix esdeveniment:\n${corpus}\n\nRetorna NOMÉS un JSON amb aquesta forma:\n{"titular": "titular informatiu i neutral, màxim 90 caràcters", "resum": "resum de 2 frases curtes, màxim 45 paraules, basat en les fonts", "categoria": "una de: ${CATS.join(', ')}"}` },
      ], { model: env.models.alia, maxTokens: 500 })
      if (!out?.resum) return
      await c.from('events').update({
        title: out.titular?.slice(0, 160) || ev.title,
        summary: out.resum,
        summary_model: env.models.alia,
        ...(out.categoria && CATS.includes(out.categoria) ? { category_slug: out.categoria } : {}),
      }).eq('id', ev.id)
      await c.from('revisions').insert({ event_id: ev.id, kind: 'resum', note: `Resum generat a partir de ${arts.length} articles amb ${env.models.alia}.` })
      done++
    } catch (e) {
      console.error('[enrich]', (e as Error).message)
    }
  })
  // Titulars en castellà sense resum: tradueix-los amb SalamandraTA.
  if (ainaReady()) {
    const { data: es } = await c.from('events').select('id,title').eq('status', 'published').is('summary', null).limit(10)
    for (const ev of es ?? []) {
      if (detectLanguage(ev.title, 'ca') !== 'es') continue
      const t = await translate(ev.title, 'es', 'ca')
      if (t) await c.from('events').update({ title: t.slice(0, 160) }).eq('id', ev.id)
    }
  }
  return done
}

// ───────────────────────── Ubicació precisa (decisió del model + geocodificació convencional)
type Geo = { lat: number; lng: number; country: string; name: string; kind: string }
const geoCache = new Map<string, Promise<Geo | null>>()
let geoChain: Promise<unknown> = Promise.resolve()
/** Nominatim admet 1 petició/s: les crides es fan en cua encara que el pipeline vagi en paral·lel, i es reaprofiten. */
function geocode(q: string): Promise<Geo | null> {
  const key = q.toLowerCase()
  const hit = geoCache.get(key)
  if (hit) return hit
  const run = geoChain.then(async (): Promise<Geo | null> => {
    await new Promise((r) => setTimeout(r, 1100))
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&addressdetails=1&q=${encodeURIComponent(q)}`, { headers: { 'user-agent': UA, 'accept-language': 'ca' }, signal: AbortSignal.timeout(10_000) })
      if (!r.ok) return null
      const [hit] = (await r.json()) as { lat: string; lon: string; name?: string; display_name?: string; category?: string; type?: string; addresstype?: string; address?: { country_code?: string } }[]
      if (!hit) return null
      return { lat: Number(hit.lat), lng: Number(hit.lon), country: (hit.address?.country_code ?? 'es').toUpperCase(), name: `${hit.name ?? ''} ${hit.display_name ?? ''}`, kind: `${hit.category ?? ''}:${hit.addresstype ?? hit.type ?? ''}` }
    } catch { return null }
  })
  geoChain = run
  geoCache.set(key, run)
  return run
}
const km = (a: Geo, b: Geo) => {
  const rad = (d: number) => (d * Math.PI) / 180
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}
const AMBITS = ['exacta', 'municipi', 'comarca', 'regio', 'pais'] as const

const AREA = /^(boundary|place):(city|town|village|municipality|county|state|country|province|region|administrative|suburb|hamlet|island|archipelago|continent)?/
const GENERIC = new Set('ajuntament palau seu centre edifici oficina oficines plaça placa carrer avinguda estacio hospital jutjat jutjats estadi museu teatre escola institut universitat parc port aeroport mercat casa consell govern ministeri sant santa barcelona madrid catalunya espanya'.split(' '))
const sig = (t: string) => new Set(norm(t).split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !GENERIC.has(w)).map((w) => w.slice(0, 5)))
let photonChain: Promise<unknown> = Promise.resolve()
/** Photon (OpenStreetMap, cerca tolerant): troba equipaments que Nominatim no encerta amb el nom exacte. */
function photon(q: string): Promise<Geo | null> {
  const run = photonChain.then(async (): Promise<Geo | null> => {
    await new Promise((r) => setTimeout(r, 350))
    try {
      const r = await fetch(`https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(q)}`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(10_000) })
      if (!r.ok) return null
      const f = ((await r.json()) as { features?: { geometry: { coordinates: [number, number] }; properties: Record<string, string> }[] }).features?.[0]
      if (!f) return null
      const pr = f.properties
      const area = ['city', 'county', 'state', 'country', 'district', 'locality', 'region'].includes(pr.type ?? '')
      return { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], country: (pr.countrycode ?? 'ES').toUpperCase(), name: `${pr.name ?? ''} ${pr.street ?? ''}`, kind: area ? 'place:city' : `${pr.osm_key ?? ''}:${pr.osm_value ?? ''}` }
    } catch { return null }
  })
  photonChain = run
  return run
}
/** Coordenades d'un lloc conegut segons la Viquipèdia (monuments, seus d'institucions, estadis). */
async function wikiGeo(q: string): Promise<Geo | null> {
  for (const lang of ['ca', 'es', 'en']) {
    try {
      const r = await fetch(`https://${lang}.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrlimit=2&gsrsearch=${encodeURIComponent(q)}&prop=coordinates&origin=*`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) })
      if (!r.ok) continue
      const pages = Object.values(((await r.json()) as { query?: { pages?: Record<string, { index: number; title: string; coordinates?: { lat: number; lon: number }[] }> } }).query?.pages ?? {}).sort((a, b) => a.index - b.index)
      const hit = pages.find((x) => x.coordinates?.length)
      if (hit) return { lat: hit.coordinates![0].lat, lng: hit.coordinates![0].lon, country: '', name: hit.title, kind: 'wiki:article' }
    } catch { /* següent llengua */ }
  }
  return null
}
/** Busca un lloc concret amb tres eines; només el dona per bo si el nom coincideix amb el que es buscava i cau dins del municipi. */
async function pinpoint(lloc: string, municipi: string, pais: string | undefined): Promise<Geo | null> {
  const base = await geocode(pais ? `${municipi}, ${pais}` : municipi)
  if (!base) return null
  const want = sig(lloc)
  const fits = (g: Geo | null) => !!g && !AREA.test(g.kind) && km(g, base) <= 30 && km(g, base) > 0.03 && (!want.size || [...want].some((w) => sig(g.name).has(w)))
  for (const find of [() => geocode(`${lloc}, ${municipi}`), () => photon(`${lloc} ${municipi}`), () => wikiGeo(`${lloc} ${municipi}`)]) {
    const g = await find()
    if (fits(g)) return { ...g!, country: g!.country || base.country }
  }
  return null
}

/** Punt exacte per a les notícies que encara no en tenen (situades al municipi, a la regió o enlloc): ALIA rellegeix
 *  el text complet i proposa fins a tres llocs concrets (el que diuen les fonts o la seu de l'entitat protagonista).
 *  Nominatim en dona les coordenades; només s'accepta un lloc amb nom propi que coincideixi amb el que es buscava. */
export async function refineLocations(limit: number, concurrency = PIPELINE_CONCURRENCY): Promise<number> {
  if (!ainaReady()) return 0
  const c = await db()
  const { data: events } = await c.from('events').select('id,title,summary,locations(name,precision)')
    .eq('status', 'published').is('location_refined_at', null).not('location_model', 'is', null).order('last_updated_at', { ascending: false }).limit(limit)
  let done = 0
  await pool(events ?? [], concurrency, async (ev) => {
    try {
      const now = { location_refined_at: new Date().toISOString() }
      const cur = ev.locations as unknown as { name: string; precision: string } | null
      if (cur?.precision === 'exacta') { await c.from('events').update(now).eq('id', ev.id); return }
      const { data: links } = await c.from('event_articles').select('articles(title,description,content)').eq('event_id', ev.id)
      const arts = (links ?? []).map((l) => l.articles as unknown as { title: string; description: string | null; content: string | null })
        .sort((a, b) => (b.content?.length ?? 0) - (a.content?.length ?? 0)).slice(0, 4)
      const corpus = arts.map((a, i) => `[${i + 1}] ${a.title}. ${(a.content || a.description || '').slice(0, 1400)}`).join('\n')
      const out = await chatJson<{ candidats?: { lloc?: string; municipi?: string; pais?: string; motiu?: string }[] }>([
        { role: 'system', content: 'Ets un documentalista que geolocalitza notícies amb precisió. Tries llocs reals i coneguts, amb el seu nom oficial; no inventes adreces ni números de carrer.' },
        { role: 'user', content: `Notícia: ${ev.title}\n${ev.summary ?? ''}\n\nFonts:\n${corpus}\n\nUbicació actual al mapa: ${cur ? `${cur.name} (massa general)` : 'cap'}.\n\nDigues fins a tres llocs concrets i reals on situar aquesta notícia en un mapa, del més adequat al menys:\n1. El lloc exacte on passa el fet principal (no d'on ve algú ni on van passar fets anteriors), si les fonts el diuen (edifici, equipament, recinte, carrer, plaça, barri, port, estació, hospital, estadi, jutjat). Motiu: "fonts".\n2. Si no el diuen, la seu de la institució, empresa, club o entitat protagonista (el parlament o govern que pren la decisió, l'ajuntament del municipi, el tribunal que dicta la sentència, l'estadi de l'equip local, la seu de l'empresa o de l'organisme). Motiu: "seu".\n3. Si tampoc, l'equipament més directament lligat al tema dins del municipi. Motiu: "seu".\nRegles: el lloc ha de ser a la ciutat i al país on passa el fet (un atac a Ucraïna no se situa a Barcelona; si algú «torna a Catalunya», el lloc és on arriba, no d'on surt). Un programa de ràdio o televisió, un diari o un festival que només s'esmenta de passada no és un lloc: si algú fa declaracions en una entrevista, posa la seu del seu partit o institució. Si la notícia és un recull, un rànquing, una guia pràctica, una previsió del temps o un avís que afecta tot un país o diverses regions, retorna la llista buida.\nCada lloc ha de tenir nom propi i ser fàcil de trobar en un mapa. No posis només el nom d'un municipi, d'una comarca o d'un país. Si la notícia és genèrica i no es pot lligar a cap lloc concret, retorna la llista buida.\nRetorna NOMÉS un JSON: {"candidats": [{"lloc": "nom oficial del lloc", "municipi": "municipi on és", "pais": "país", "motiu": "fonts | seu"}]}` },
      ], { model: env.models.alia, maxTokens: 260 })
      const patch: Record<string, unknown> = { ...now }
      for (const cand of (out?.candidats ?? []).slice(0, 3)) {
        // Nom net: sense parèntesis ni el municipi o el país repetits al darrere
        const municipi = cand.municipi?.replace(/\s*\(.*?\)/g, '').split(',')[0].trim()
        const lloc = cand.lloc?.replace(/\s*\(.*?\)/g, '').split(',')[0].trim()
        if (!lloc || !municipi || lloc.length > 90 || (!sig(lloc).size && lloc.split(' ').length < 2)) continue
        if (lloc.localeCompare(municipi, 'ca', { sensitivity: 'base' }) === 0) continue
        const exact = await pinpoint(lloc, municipi, cand.pais?.trim())
        if (!exact) continue
        const { data: loc } = await c.from('locations').upsert({ name: `${lloc}, ${municipi}`.slice(0, 140), country: exact.country, precision: 'exacta', region: municipi, geom: `SRID=4326;POINT(${exact.lng} ${exact.lat})` }, { onConflict: 'name,country' }).select('id').single()
        if (loc?.id) { patch.location_id = loc.id; patch.location_model = `${env.models.alia}${cand.motiu === 'seu' ? ' · seu' : ''}`; done++; break }
      }
      if (process.env.DEBUG_LOCATE) console.log('[refine]', ev.title.slice(0, 60), '→', patch.location_id ? 'exacta' : 'igual', JSON.stringify(out?.candidats ?? null).slice(0, 220))
      await c.from('events').update(patch).eq('id', ev.id)
    } catch (e) { console.error('[refine]', (e as Error).message) }
  })
  return done
}

/** Tercera font: per a les notícies que s'han quedat amb dues fonts independents, es busca a tota la premsa si algun
 *  altre mitjà ha explicat el mateix fet. CatDecide ho confirma titular per titular; la publicació segueix el camí de sempre. */
const AGGREGATORS = /(^|\.)(msn\.com|yahoo\.com|yahoo\.es|news\.google\.com|flipboard\.com|headtopics\.com|newsbreak\.com)$/
export async function rescueEvents(limit: number, concurrency = 3): Promise<{ checked: number; added: number; ready: number }> {
  const r = { checked: 0, added: 0, ready: 0 }
  if (!ainaReady()) return r
  const c = await db()
  const { data: events } = await c.from('events').select('id,title,first_seen_at,last_updated_at')
    .eq('status', 'pending').eq('independent_sources', 2).is('rescue_checked_at', null)
    .gte('last_updated_at', new Date(Date.now() - 5 * 86_400_000).toISOString()).order('last_updated_at', { ascending: false }).limit(limit)
  const { data: sources } = await c.from('sources').select('id,name,domain,owner_group')
  const byDomain = new Map((sources ?? []).map((s) => [s.domain as string, s]))
  const byId = new Map((sources ?? []).map((s) => [s.id as string, s]))
  const stem = (t: string) => new Set(norm(t).split(/[^a-z0-9]+/).filter((w) => w.length > 3).map((w) => w.slice(0, 5)))
  await pool(events ?? [], concurrency, async (ev) => {
    try {
      r.checked++
      const { data: links } = await c.from('event_articles').select('articles(id,title,source_id,origin_agency,published_at)').eq('event_id', ev.id)
      const members = (links ?? []).map((l) => l.articles as unknown as { id: string; title: string; source_id: string; origin_agency: string | null; published_at: string }).filter(Boolean)
      const keyOf = (m: { source_id: string; origin_agency: string | null }) => m.origin_agency ?? byId.get(m.source_id)?.owner_group ?? m.source_id
      const keys = new Set(members.map(keyOf))
      const titles = new Set(members.map((m) => norm(m.title).slice(0, 60)))
      const want = stem(members.map((m) => m.title).join(' '))
      const memberStems = members.map((m) => stem(m.title))
      const from = Date.parse(ev.first_seen_at) - 2 * 86_400_000, to = Date.parse(ev.last_updated_at) + 2 * 86_400_000
      const q = `${keywords(ev.title, 7)} when:7d`
      // Segona consulta més curta: els noms propis i les primeres paraules clau (la frase sencera sovint no troba res)
      const words = keywords(ev.title, 9).split(' ')
      const names = words.filter((w, i) => i > 0 && /^\p{Lu}/u.test(w)).slice(0, 3)
      const short = [...new Set([...names, ...words.filter((w) => !names.includes(w) && w.length > 4).slice(0, 4 - Math.min(names.length, 2))])].join(' ')
      const lists = await Promise.all([searchPress(q, 'ca', 12), searchPress(q, 'es', 12), searchPress(`${short} when:7d`, 'ca', 12), searchPress(`${short} when:7d`, 'es', 12)])
      const ca = [...lists[0], ...lists[2]], es = [...lists[1], ...lists[3]]
      await new Promise((res) => setTimeout(res, 500))
      const seen = new Set<string>()
      const cands = [...ca.map((p) => ({ ...p, lang: 'ca' })), ...es.map((p) => ({ ...p, lang: 'es' }))].flatMap((p) => {
        const t = p.published_at ? Date.parse(p.published_at) : NaN
        const key = byDomain.get(p.domain)?.owner_group ?? p.domain
        if (!p.domain || AGGREGATORS.test(p.domain) || keys.has(key) || seen.has(key) || !(t >= from && t <= to) || p.title.length < 25 || titles.has(norm(p.title).slice(0, 60))) return []
        let shared = 0
        const mine = stem(p.title)
        for (const w of mine) if (want.has(w)) shared++
        if (shared < 2) return []
        // Un titular gairebé idèntic al d'una font que ja hi és acostuma a ser el mateix teletip: no compta com a font independent
        if (memberStems.some((m) => { let both = 0; for (const w of mine) if (m.has(w)) both++; return both / (mine.size + m.size - both) >= 0.7 })) return []
        seen.add(key)
        return [{ ...p, key, shared }]
      }).sort((a, b) => b.shared - a.shared).slice(0, 4)
      if (process.env.DEBUG_RESCUE) console.log('[rescue]', ev.title.slice(0, 70), '· q:', short, '· resultats', ca.length + es.length, '· candidats', cands.map((x) => `${x.domain}(${x.shared})`).join(' '))
      let confirmed = 0
      for (const cand of cands) {
        if (confirmed >= 2) break
        const d = await sameFact(ev.title, cand.title)
        if (process.env.DEBUG_RESCUE) console.log('   ', d?.choice, d?.p, '·', cand.title.slice(0, 90))
        if (!d || d.choice !== SAME || d.p < (cand.shared >= 3 ? 0.55 : 0.75)) continue
        let src = byDomain.get(cand.domain)
        if (!src) {
          const { data } = await c.from('sources').upsert({ name: cand.source.slice(0, 80), domain: cand.domain, feed_url: `https://${cand.domain}/`, owner_group: cand.source.slice(0, 80), language: cand.lang, scope: 'cerca', active: false }, { onConflict: 'domain' }).select('id,name,domain,owner_group').single()
          if (!data) continue
          src = data; byDomain.set(cand.domain, data); byId.set(data.id as string, data)
        }
        await c.from('articles').upsert([{ source_id: src.id, url: cand.url, title: cand.title.slice(0, 300), description: null, published_at: cand.published_at, language: detectLanguage(cand.title, cand.lang), tags: [] }], { onConflict: 'url', ignoreDuplicates: true })
        const { data: art } = await c.from('articles').select('id').eq('url', cand.url).maybeSingle()
        if (!art) continue
        const { data: linked } = await c.from('event_articles').upsert([{ event_id: ev.id, article_id: art.id }], { onConflict: 'article_id', ignoreDuplicates: true }).select('article_id')
        if (!linked?.length) continue
        keys.add(cand.key); confirmed++; r.added++
      }
      await c.from('events').update({ rescue_checked_at: new Date().toISOString(), ...(confirmed ? { independent_sources: keys.size, article_count: members.length + confirmed } : {}) }).eq('id', ev.id)
      if (keys.size >= MIN_INDEPENDENT) r.ready++
    } catch (e) { console.error('[rescue]', (e as Error).message) }
  })
  return r
}

/** ALIA decideix on passa cada notícia (lloc concret si les fonts el diuen). Mai s'inventen coordenades:
 *  si el lloc no es pot geocodificar, es baixa al municipi; si tampoc, la notícia queda sense ubicació. */
export async function locateEvents(limit: number, concurrency = PIPELINE_CONCURRENCY): Promise<number> {
  if (!ainaReady()) return 0
  const c = await db()
  const { data: events } = await c.from('events').select('id,title,summary')
    .eq('status', 'published').is('location_model', null).order('last_updated_at', { ascending: false }).limit(limit)
  let done = 0
  await pool(events ?? [], concurrency, async (ev) => {
    try {
      const { data: links } = await c.from('event_articles').select('articles(title,description)').eq('event_id', ev.id)
      const arts = (links ?? []).map((l) => l.articles as unknown as { title: string; description: string | null })
      const corpus = arts.slice(0, 6).map((a, i) => `[${i + 1}] ${a.title}. ${a.description ?? ''}`).join('\n')
      const out = await chatJson<{ lloc?: string | null; municipi?: string | null; territori?: string | null; ambit?: string }>([
        { role: 'system', content: 'Ets un documentalista que geolocalitza notícies. Només fas servir llocs esmentats explícitament a les fonts. No dedueixes ni inventes adreces.' },
        { role: 'user', content: `Fonts sobre un mateix esdeveniment:\n${corpus}\n\nOn passa físicament el fet principal? Retorna NOMÉS un JSON:\n{"lloc": "nom oficial del lloc concret (equipament, edifici, recinte, carrer, barri, port, hospital, estadi...) si les fonts el diuen, o null", "municipi": "municipi on passa, o null", "territori": "comarca, regió o país si no hi ha municipi, o null", "ambit": "exacta | municipi | comarca | regio | pais | cap"}\n\nRegles:\n- Fes servir NOMÉS llocs que surtin a les fonts d'aquesta notícia; mai els dels exemples.\n- "exacta" només si les fonts esmenten un lloc concret.\n- Si s'esmenta un municipi (on passa el fet, on es deté algú, on té la seu la institució local afectada), omple "municipi" i ambit és "municipi".\n- Si només s'esmenta una comarca, regió o país, omple "territori".\n- "cap" només si el text no esmenta cap municipi, regió ni país. La majoria de notícies sí que n'esmenten algun.\n\nExemples:\n"L'IPC puja dues dècimes al novembre" -> {"lloc": null, "municipi": null, "territori": null, "ambit": "cap"}\n"Detenen a Lleida un home per estafa" -> {"lloc": null, "municipi": "Lleida", "territori": "Segrià", "ambit": "municipi"}\n"El congrés de pediatria s'inaugura a l'Auditori de Girona" -> {"lloc": "Auditori de Girona", "municipi": "Girona", "territori": "Gironès", "ambit": "exacta"}\n"L'ajuntament de Valls contracta tres agents" -> {"lloc": null, "municipi": "Valls", "territori": "Alt Camp", "ambit": "municipi"}\n"Les pluges deixen 80 litres al Pallars Sobirà" -> {"lloc": null, "municipi": null, "territori": "Pallars Sobirà", "ambit": "comarca"}` },
      ], { model: env.models.alia, maxTokens: 200 })
      if (!out) return
      // Segona comprovació abans de donar una notícia per no localitzable: pregunta directa i curta al mateix model.
      if (!out.municipi?.trim() && !out.territori?.trim()) {
        const second = await chatJson<{ municipi?: string | null; territori?: string | null }>([
          { role: 'system', content: 'Extreus topònims de textos periodístics. No inventes res.' },
          { role: 'user', content: `Text:\n${corpus}\n\nQuin és el lloc geogràfic principal que esmenta el text? Retorna NOMÉS un JSON: {"municipi": "ciutat o poble esmentat on passa el fet, o null", "territori": "regió o país esmentat, o null"}` },
        ], { model: env.models.alia, maxTokens: 80 })
        if (second?.municipi?.trim() || second?.territori?.trim()) { out.lloc = null; out.municipi = second.municipi ?? null; out.territori = second.territori ?? null; out.ambit = second.municipi?.trim() ? 'municipi' : 'regio' }
      }
      if (process.env.DEBUG_LOCATE) console.log('[locate]', ev.title.slice(0, 60), JSON.stringify(out))
      const municipi = out.municipi?.trim() || null, territori = out.territori?.trim() || null
      const same = (a: string, b: string | null) => !!b && a.localeCompare(b, 'ca', { sensitivity: 'base' }) === 0
      const raw = out.lloc?.trim() || null
      const lloc = raw && !same(raw, municipi) && !same(raw, territori) ? raw : null
      let name: string | null = null, precision: (typeof AMBITS)[number] = 'municipi', geo: Geo | null = null
      if (out.ambit !== 'cap') {
        const base = municipi ? await geocode(municipi) : null
        if (lloc && municipi) {
          const exact = await geocode(`${lloc}, ${municipi}`)
          // El lloc concret ha de caure a prop del municipi; si no, el resultat és d'un homònim i es descarta.
          if (exact && base && km(exact, base) < 25) { geo = exact; name = `${lloc}, ${municipi}`; precision = 'exacta' }
        }
        if (!geo && base && municipi) { geo = base; name = municipi; precision = 'municipi' }
        if (!geo && territori) {
          geo = await geocode(territori)
          if (geo) { name = territori; precision = AMBITS.includes(out.ambit as never) && out.ambit !== 'exacta' && out.ambit !== 'municipi' ? (out.ambit as (typeof AMBITS)[number]) : 'regio' }
        }
      }
      let location_id: string | null = null
      if (geo && name) {
        const { data: loc } = await c.from('locations').upsert({ name: name.slice(0, 140), country: geo.country, precision, region: precision === 'exacta' ? municipi : territori, geom: `SRID=4326;POINT(${geo.lng} ${geo.lat})` }, { onConflict: 'name,country' }).select('id').single()
        location_id = loc?.id ?? null
      }
      await c.from('events').update({ location_id, location_model: env.models.alia }).eq('id', ev.id)
      done++
    } catch (e) {
      console.error('[locate]', (e as Error).message)
    }
  })
  return done
}
