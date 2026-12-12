// Eines convencionals de cerca i extracció (no generatives).
import { XMLParser } from 'fast-xml-parser'
import { parseHTML } from 'linkedom'
import { Readability } from '@mozilla/readability'
import { db } from './db'
import { stripHtml } from './ingest'

const UA = 'Mozilla/5.0 (compatible; PuntIComaBot/0.1; +https://veu.link3rs.com)'
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text' })

export type Source = { n: number; url: string; title: string; source: string; snippet: string; kind: 'article' | 'web' | 'wiki' | 'document'; published_at?: string }
export type Found = Omit<Source, 'n'>

const get = (url: string, ms = 10000) => fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ca,es;q=0.8,en;q=0.5' }, signal: AbortSignal.timeout(ms), redirect: 'follow' })

/** Cerca de notícies recents a tota la premsa (RSS públic de Google News). */
export type Press = { url: string; title: string; source: string; domain: string; published_at?: string }
/** Cerca de premsa (RSS públic de Google News) amb el nom i el domini del mitjà de cada resultat. */
export async function searchPress(query: string, lang: 'ca' | 'es' = 'ca', limit = 6): Promise<Press[]> {
  try {
    let res: Response | null = null
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await get(`https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${lang}&gl=ES&ceid=ES:${lang}`)
      if (res.status !== 429 && res.status < 500) break
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)))
    }
    if (!res?.ok) { console.warn(`[search] Google News ${res?.status} (${lang}) «${query.slice(0, 60)}»`); return [] }
    const items = xml.parse(await res.text())?.rss?.channel?.item
    const list = (Array.isArray(items) ? items : items ? [items] : []) as Record<string, unknown>[]
    return list.slice(0, limit).map((it) => {
      const src = it.source as Record<string, string> | string | undefined
      const source = typeof src === 'object' ? String(src['#text'] ?? '') : String(src ?? '')
      let domain = ''
      try { domain = typeof src === 'object' && src['@_url'] ? new URL(src['@_url']).hostname.replace(/^www\./, '') : '' } catch { /* sense domini */ }
      const title = stripHtml(String(it.title ?? '')).replace(new RegExp(`\\s+-\\s+${source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), '')
      return { url: String(it.link), title, source: source || 'Premsa', domain, published_at: it.pubDate ? new Date(String(it.pubDate)).toISOString() : undefined }
    })
  } catch (e) { console.warn(`[search] Google News error: ${String((e as Error).message).slice(0, 80)}`); return [] }
}

/** Cerca de notícies recents a tota la premsa. */
export async function searchNews(query: string, lang: 'ca' | 'es' = 'ca', limit = 6): Promise<Found[]> {
  return (await searchPress(query, lang, limit)).map((p) => ({ url: p.url, title: p.title, source: p.source, snippet: p.title, kind: 'web' as const, published_at: p.published_at }))
}

/** Cerca web general (sortida RSS pública de Bing): arriba a pàgines oficials que la premsa no recull. */
export async function searchWeb(query: string, limit = 5): Promise<Found[]> {
  try {
    const res = await get(`https://www.bing.com/search?format=rss&setlang=ca&cc=ES&q=${encodeURIComponent(query)}`, 8000)
    if (!res.ok) return []
    const items = xml.parse(await res.text())?.rss?.channel?.item
    const list = (Array.isArray(items) ? items : items ? [items] : []) as Record<string, unknown>[]
    return list.slice(0, limit).flatMap((it) => {
      const url = String(it.link ?? ''), title = stripHtml(String(it.title ?? '')), desc = stripHtml(String(it.description ?? ''))
      let host = ''
      try { host = new URL(url).hostname.replace(/^www\./, '') } catch { return [] }
      if (!title || /bing\.com$/.test(host)) return []
      return [{ url, title, source: host, snippet: desc ? `${title}. ${desc}` : title, kind: 'web' as const }]
    })
  } catch { return [] }
}

/** Context enciclopèdic (Viquipèdia en català). */
export async function searchWiki(query: string, limit = 2): Promise<Found[]> {
  try {
    const res = await get(`https://ca.wikipedia.org/w/api.php?action=query&list=search&format=json&utf8=1&srlimit=${limit}&srsearch=${encodeURIComponent(query)}`)
    if (!res.ok) return []
    const json = (await res.json()) as { query?: { search?: { title: string; snippet: string }[] } }
    return (json.query?.search ?? []).map((r) => ({
      url: `https://ca.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, '_'))}`,
      title: r.title, source: 'Viquipèdia', snippet: stripHtml(r.snippet), kind: 'wiki' as const,
    }))
  } catch { return [] }
}

const MONTHS = ['gener|enero', 'febrer|febrero', 'març|marzo', 'abril', 'maig|mayo', 'juny|junio', 'juliol|julio', 'agost|agosto', 'setembre|septiembre', 'octubre', 'novembre|noviembre', 'desembre|diciembre']
/** Si la introducció dona una data de naixement (i cap de defunció), hi afegeix l'edat d'avui ja calculada: els models s'equivoquen restant. */
function withAge(extract: string): string {
  const head = extract.slice(0, 260)
  const paren = head.match(/\(([^()]{6,120})\)/)?.[1]
  if (!paren) return extract
  const dates = [...paren.matchAll(new RegExp(`(\\d{1,2})\\s+(?:de\\s+|d')?(${MONTHS.join('|')})\\s+(?:de\\s+|del\\s+)?(\\d{4})`, 'gi'))]
  if (dates.length !== 1 || /[–—-]\s*\D*\d{4}\s*$/.test(paren.slice(dates[0].index! + dates[0][0].length))) return extract
  const [, d, m, y] = dates[0]
  const month = MONTHS.findIndex((x) => x.split('|').includes(m.toLowerCase()))
  const now = new Date()
  let age = now.getFullYear() - Number(y)
  if (now.getMonth() < month || (now.getMonth() === month && now.getDate() < Number(d))) age--
  if (!(age > 0 && age < 120)) return extract
  const at = extract.indexOf(')') + 1
  return `${extract.slice(0, at)} [Edat calculada avui, ${now.toISOString().slice(0, 10)}: ${age} anys]${extract.slice(at)}`
}

/** L'article de la Viquipèdia d'una persona, entitat o esdeveniment, amb el text de la introducció (dades de fons: qui és, dates, xifres). */
export async function wikiArticle(entity: string): Promise<Found | null> {
  for (const lang of ['ca', 'es'] as const) {
    try {
      const res = await get(`https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrlimit=1&gsrsearch=${encodeURIComponent(entity)}&prop=extracts&exintro=1&explaintext=1&redirects=1&format=json&utf8=1`)
      if (!res.ok) continue
      const pages = ((await res.json()) as { query?: { pages?: Record<string, { title: string; extract?: string }> } }).query?.pages
      const page = pages ? Object.values(pages)[0] : null
      if (page?.extract && page.extract.length > 120) page.extract = withAge(page.extract)
      if (page?.extract && page.extract.length > 120) return { url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`, title: page.title, source: 'Viquipèdia', snippet: page.extract.replace(/\s+/g, ' ').slice(0, 2000), kind: 'wiki' }
    } catch { /* es prova l'altra llengua */ }
  }
  return null
}

/** Notícies ja indexades i contrastades per Punt i Coma. */
export async function searchIndexed(query: string, limit = 5): Promise<Found[]> {
  try {
    const c = await db()
    const { data: events } = await c.rpc('search_events', { q: query })
    const ids = ((events ?? []) as { id: string }[]).slice(0, 3).map((e) => e.id)
    if (!ids.length) return []
    const { data } = await c.from('event_articles').select('articles(url,title,description,published_at,sources(name))').in('event_id', ids).limit(limit * 2)
    return (data ?? []).map((r) => {
      const a = r.articles as unknown as { url: string; title: string; description: string | null; published_at: string; sources: { name: string } }
      return { url: a.url, title: a.title, source: a.sources?.name ?? 'Font', snippet: (a.description ?? a.title).slice(0, 400), kind: 'article' as const, published_at: a.published_at }
    }).slice(0, limit)
  } catch { return [] }
}

function isPublicUrl(raw: string): URL | null {
  try {
    const u = new URL(raw)
    if (!/^https?:$/.test(u.protocol)) return null
    const h = u.hostname.toLowerCase()
    // Evita SSRF cap a xarxes internes.
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h.includes(':')) return null
    return u
  } catch { return null }
}

/** Baixa una pàgina i n'extreu el text principal. */
export async function fetchPage(raw: string): Promise<Found | null> {
  const u = isPublicUrl(raw)
  if (!u) return null
  try {
    const res = await get(u.toString(), 12000)
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) return null
    const html = (await res.text()).slice(0, 1_500_000)
    const { document } = parseHTML(html)
    const article = new Readability(document as unknown as Document).parse()
    const body = (article?.textContent ?? stripHtml(html)).replace(/\s+/g, ' ').trim()
    if (body.length < 80) return null
    return { url: u.toString(), title: article?.title || u.hostname, source: article?.siteName || u.hostname.replace(/^www\./, ''), snippet: body.slice(0, 5000), kind: 'web' }
  } catch { return null }
}

/** Imatge principal d'un article (og:image / twitter:image), llegida de la pàgina del mitjà. */
export async function pageImage(raw: string): Promise<string | null> {
  const u = isPublicUrl(raw)
  if (!u || u.hostname.endsWith('google.com')) return null
  try {
    const res = await get(u.toString(), 9000)
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) return null
    const head = (await res.text()).slice(0, 200_000)
    const m = head.match(/<meta[^>]+(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["'][^>]*content=["']([^"']+)["']/i)
      ?? head.match(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i)
    if (!m) return null
    const img = new URL(m[1].replace(/&amp;/g, '&'), res.url || u).toString()
    return /^https:\/\//.test(img) && !/logo|favicon|default|placeholder/i.test(img) ? img : null
  } catch { return null }
}

const toneCache = new Map<string, { tone: 'light' | 'dark'; color: string }>()
/** Color mitjà i to de la franja superior d'una imatge. */
export async function imageTone(raw: string): Promise<{ tone: 'light' | 'dark'; color: string } | null> {
  const u = isPublicUrl(raw)
  if (!u) return null
  const hit = toneCache.get(u.toString())
  if (hit) return hit
  try {
    const res = await get(u.toString(), 9000)
    if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > 12_000_000) return null
    const { default: sharp } = await import('sharp')
    const img = sharp(buf).resize(32, 32, { fit: 'fill' }).removeAlpha()
    const { data } = await img.extract({ left: 0, top: 0, width: 32, height: 8 }).raw().toBuffer({ resolveWithObject: true })
    let r = 0, g = 0, b = 0
    for (let i = 0; i < data.length; i += 3) { r += data[i]; g += data[i + 1]; b += data[i + 2] }
    const n = data.length / 3; r /= n; g /= n; b /= n
    const out = { tone: (0.2126 * r + 0.7152 * g + 0.0722 * b > 150 ? 'light' : 'dark') as 'light' | 'dark', color: '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('') }
    if (toneCache.size > 2000) toneCache.clear()
    toneCache.set(u.toString(), out)
    return out
  } catch { return null }
}

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36'
/** Converteix un enllaç de Google News (el que retorna la cerca per dates) en l'adreça real de l'article al mitjà. */
export async function resolveGoogleNews(raw: string): Promise<string | null> {
  const id = raw.match(/news\.google\.com\/(?:rss\/)?articles\/([^?/]+)/)?.[1]
  if (!id) return null
  try {
    const page = await fetch(`https://news.google.com/rss/articles/${id}`, { headers: { 'user-agent': BROWSER_UA }, signal: AbortSignal.timeout(10000) })
    if (!page.ok) return null
    const html = await page.text()
    const sg = html.match(/data-n-a-sg="([^"]+)"/)?.[1], ts = html.match(/data-n-a-ts="([^"]+)"/)?.[1]
    if (!sg || !ts) return null
    const req = [[['Fbv4je', JSON.stringify(['garturlreq', [['X', 'X', ['X', 'X'], null, null, 1, 1, 'US:en', null, 1, null, null, null, null, null, 0, 1], 'X', 'X', 1, [1, 1, 1], 1, 1, null, 0, 0, null, 0], id, Number(ts), sg]), null, 'generic']]]
    const res = await fetch('https://news.google.com/_/DotsSplashUi/data/batchexecute', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8', 'user-agent': BROWSER_UA },
      body: 'f.req=' + encodeURIComponent(JSON.stringify(req)), signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) return null
    const url = (await res.text()).match(/garturlres\\",\\"(https?:[^\\]+)\\"/)?.[1]
    return url && isPublicUrl(url) ? url : null
  } catch { return null }
}

/** Llegeix la pàgina d'un article: adreça final, foto principal i text. */
export async function readArticle(raw: string): Promise<{ url: string; image: string | null; text: string; description: string } | null> {
  const u = isPublicUrl(raw)
  if (!u) return null
  try {
    const res = await fetch(u.toString(), { headers: { 'user-agent': BROWSER_UA, 'accept-language': 'ca,es;q=0.8' }, signal: AbortSignal.timeout(12000) })
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) return null
    const html = (await res.text()).slice(0, 1_500_000)
    const meta = (names: string) => (html.match(new RegExp(`<meta[^>]+(?:property|name)=["'](?:${names})["'][^>]*content=["']([^"']+)["']`, 'i'))
      ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:${names})["']`, 'i')))?.[1]?.replace(/&amp;/g, '&') ?? null
    const img = meta('og:image(?::secure_url)?|twitter:image(?::src)?')
    let image: string | null = null
    if (img) { try { const abs = new URL(img, res.url || u).toString(); if (/^https:\/\//.test(abs) && !/logo|favicon|placeholder|default[-_.]/i.test(abs)) image = abs } catch { /* adreça invàlida */ } }
    const { document } = parseHTML(html)
    const article = new Readability(document as unknown as Document).parse()
    const text = (article?.textContent ?? '').replace(/\s+/g, ' ').trim()
    return { url: res.url || u.toString(), image, text: text.slice(0, 6000), description: stripHtml(meta('og:description|description') ?? '').slice(0, 600) }
  } catch { return null }
}

export const extractUrls = (text: string) => [...new Set(text.match(/https?:\/\/[^\s<>"')\]]+/g) ?? [])].slice(0, 3)

/** Paraules clau per a una consulta de cerca a partir d'una frase. */
export function keywords(text: string, max = 9): string {
  const stop = new Set('el la els les un una de del dels al a amb per que què i o en es no és ha han hi ho va com més però si ja molt tot aquest aquesta sobre entre fins des segons quin quina quins quines qui on quan són ser fer cert veritat diu diuen los las con por para su lo como muy sin es son este esta'.split(' '))
  return text.replace(/https?:\/\/\S+/g, ' ').split(/[^\p{L}\p{N}%.'’·-]+/u).filter((w) => w.length > 2 && !stop.has(w.toLowerCase())).slice(0, max).join(' ')
}

/** Acumulador de fonts numerades i sense duplicats. */
export class SourceBook {
  list: Source[] = []
  add(found: Found[], onNew?: (s: Source) => void): Source[] {
    const added: Source[] = []
    for (const f of found) {
      let s = this.list.find((x) => x.url === f.url || (x.title === f.title && x.source === f.source))
      if (!s) { s = { ...f, n: this.list.length + 1 }; this.list.push(s); onNew?.(s) }
      added.push(s)
    }
    return added
  }
}

/** Llegeix el text d'una imatge (captura, foto d'un titular) amb OCR convencional. Cap model AINA no hi veu. */
export async function readImageText(buf: Uint8Array): Promise<string> {
  const sharp = (await import('sharp')).default
  const png = await sharp(buf).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).grayscale().normalize().png().toBuffer()
  const { createWorker } = await import('tesseract.js')
  const { tmpdir } = await import('node:os')
  const worker = await createWorker(['cat', 'spa'], 1, { cachePath: tmpdir() })
  try { return (await worker.recognize(png)).data.text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() }
  finally { await worker.terminate() }
}

/** Descripció d'una imatge amb Gemini (visió): text visible transcrit i què s'hi veu. Només per a fotos que envia l'usuari a l'Agent. */
export const visionReady = () => !!process.env.GEMINI_API_KEY
export async function describeImage(buf: Uint8Array): Promise<string> {
  const sharp = (await import('sharp')).default
  const jpg = await sharp(buf).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer()
  const model = process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite'
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', signal: AbortSignal.timeout(40000),
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY! },
    body: JSON.stringify({
      contents: [{ parts: [
        { inline_data: { mime_type: 'image/jpeg', data: jpg.toString('base64') } },
        { text: 'Descriu aquesta imatge en català perquè un verificador de notícies la pugui contrastar. Respon només amb aquestes dues parts, sense cap frase d\'entrada:\nTEXT VISIBLE: transcriu literalment tot el text que s\'hi llegeix (titulars, missatges, noms, dates, xifres, logotips). Si no n\'hi ha, escriu «cap».\nDESCRIPCIÓ: en tres o quatre frases, què s\'hi veu, quin tipus d\'imatge és (captura d\'una xarxa social, portada, fotografia, cartell, missatge de xat…) i quina afirmació comunica. No identifiquis ningú pel seu aspecte: anomena una persona només si el seu nom apareix escrit. No hi afegeixis opinions ni dades que no es vegin.' },
      ] }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 900 },
    }),
  })
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const json = await res.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[] }
  const text = (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim()
  if (!text) throw new Error('Gemini no ha retornat cap descripció')
  // Sense la frase d'entrada ni les negretes: només les dues parts
  const at = text.search(/TEXT VISIBLE/i)
  return (at > 0 ? text.slice(at) : text).replace(/\*\*/g, '').trim()
}
