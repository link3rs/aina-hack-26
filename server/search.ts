// Eines convencionals de cerca i extracció (no generatives).
import { XMLParser } from 'fast-xml-parser'
import { parseHTML } from 'linkedom'
import { Readability } from '@mozilla/readability'
import { db } from './db'
import { stripHtml } from './ingest'

const UA = 'Mozilla/5.0 (compatible; PuntIComaBot/0.1; +https://veu.link3rs.com)'
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text' })

export type Source = { n: number; url: string; title: string; source: string; snippet: string; kind: 'article' | 'web' | 'wiki' | 'document'; published_at?: string }
type Found = Omit<Source, 'n'>

const get = (url: string, ms = 10000) => fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ca,es;q=0.8,en;q=0.5' }, signal: AbortSignal.timeout(ms), redirect: 'follow' })

/** Cerca de notícies recents a tota la premsa (RSS públic de Google News). */
export async function searchNews(query: string, lang: 'ca' | 'es' = 'ca', limit = 6): Promise<Found[]> {
  try {
    const res = await get(`https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${lang}&gl=ES&ceid=ES:${lang}`)
    if (!res.ok) return []
    const items = xml.parse(await res.text())?.rss?.channel?.item
    const list = (Array.isArray(items) ? items : items ? [items] : []) as Record<string, unknown>[]
    return list.slice(0, limit).map((it) => {
      const src = it.source as Record<string, string> | string | undefined
      const source = typeof src === 'object' ? src['#text'] : String(src ?? '')
      const title = stripHtml(String(it.title ?? '')).replace(new RegExp(`\\s+-\\s+${source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), '')
      return { url: String(it.link), title, source: source || 'Premsa', snippet: title, kind: 'web' as const, published_at: it.pubDate ? new Date(String(it.pubDate)).toISOString() : undefined }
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
