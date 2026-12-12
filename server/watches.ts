// Seguiments: l'usuari explica una cosa que ha vist (fum, un incendi, un accident…) i encara no hi ha notícia.
// El worker la torna a buscar a les 3, 6, 9, 24 i 48 hores; quan una font ho explica, l'avisa.
// Les decisions les pren CatDecide i l'explicació la redacta ALIA; la cerca és convencional.
import { createRequire } from 'node:module'
import type WebPush from 'web-push'
import { db, env } from './db'
import { ainaReady, chat, decide, translate } from './aina'
import { keywords, searchIndexed, searchNews, type Found } from './search'

const webpush = createRequire(import.meta.url)('web-push') as typeof WebPush
export const SCHEDULE_H = [3, 6, 9, 24, 48]
const HOUR = 3_600_000
const SURE = Number(process.env.WATCH_SURE ?? 0.6)

const pushReady = () => !!process.env.VAPID_PUBLIC_KEY && !!process.env.VAPID_PRIVATE_KEY
if (pushReady()) webpush.setVapidDetails('https://veu.link3rs.com', process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!)

async function notify(push: unknown, title: string, body: string) {
  if (!push || !pushReady()) return
  try { await webpush.sendNotification(push as WebPush.PushSubscription, JSON.stringify({ title, body: body.slice(0, 180), url: '/?s=agent' }), { TTL: 24 * 3600 }) }
  catch (e) { console.warn(`[watch] avís no enviat: ${String((e as Error).message).slice(0, 120)}`) }
}

type Watch = { id: string; text: string; query: string; checks_done: number; created_at: string; push: unknown }

/** CatDecide: aquesta notícia pot ser l'explicació del que descriu el testimoni? (formulació mesurada amb 10 casos coneguts: 10 encerts) */
export async function explains(testimony: string, headline: string): Promise<boolean> {
  const v = await decide(`Testimoni: ${testimony.slice(0, 300)}\nNotícia: ${headline}`, 'La notícia pot ser l\'explicació del que descriu el testimoni?', ['Sí, pot ser-ho', 'No, no hi té relació'])
  return v?.choice.startsWith('Sí') === true && v.p >= SURE
}

/** ALIA converteix el que explica l'usuari en una cerca curta: el tipus de fet i el lloc. */
export async function watchQuery(text: string): Promise<string> {
  const out = await chat([
    { role: 'system', content: 'Converteixes el que explica una persona en una cerca de notícies. Respon només amb la cerca: de tres a cinc paraules en català amb el tipus de fet i el lloc (municipi, edifici o zona). Sense verbs, sense cometes i sense cap explicació.' },
    { role: 'user', content: 'He vist molt de fum negre que surt d\'una nau del polígon de Rubí, hi ha bombers' },
    { role: 'assistant', content: 'incendi nau polígon Rubí' },
    { role: 'user', content: text.slice(0, 400) },
  ], { model: env.models.alia, temperature: 0, maxTokens: 24 }).catch(() => '')
  const q = out.split('\n')[0].replace(/["«»“”.:]/g, '').trim()
  return q.split(/\s+/).length >= 2 && q.length <= 70 ? q : keywords(text, 6) || text.slice(0, 80)
}

/** Busca notícies posteriors al que va veure l'usuari i es queda només amb les que CatDecide diu que ho expliquen. */
export async function findExplanation(w: Pick<Watch, 'text' | 'query' | 'created_at'>): Promise<Found[]> {
  const since = Date.parse(w.created_at) - 6 * HOUR
  const es = await translate(w.query, 'ca', 'es').catch(() => null)
  const found = (await Promise.all([
    searchIndexed(w.query), searchNews(`${w.query} when:3d`, 'ca', 6), es ? searchNews(`${es.replace(/["«».]/g, '').slice(0, 70)} when:3d`, 'es', 5) : Promise.resolve([]),
  ])).flat()
  const seen = new Set<string>()
  const recent = found.filter((f) => {
    const k = f.title.toLowerCase().slice(0, 70)
    if (seen.has(k) || (f.published_at && Date.parse(f.published_at) < since)) return false
    seen.add(k); return true
  }).slice(0, 8)
  const hits: Found[] = []
  for (const f of recent) {
    if (await explains(w.text, f.title)) hits.push(f)
  }
  return hits
}

async function explain(text: string, hits: Found[]): Promise<{ title: string; body: string }> {
  const out = await chat([
    { role: 'system', content: 'Ets un periodista que explica en català, amb rigor i sense adjectius, què ha passat. Fes servir només el que diuen les fonts.' },
    { role: 'user', content: `Una persona va veure això i volia saber què era: «${text.slice(0, 300)}»\n\nFonts publicades després:\n${hits.map((h, i) => `[${i + 1}] ${h.source} — ${h.title}${h.snippet && h.snippet !== h.title ? `: ${h.snippet.slice(0, 400)}` : ''}`).join('\n')}\n\nRespon exactament amb aquest format, sense res més:\nTITULAR: un sol titular curt (màxim 10 paraules, sense cometes)\nEXPLICACIÓ: dues o tres frases que expliquin què va ser el que va veure, segons les fonts.` },
  ], { model: env.models.alia, temperature: 0.2, maxTokens: 260 }).catch(() => '')
  const clean = out.replace(/\*\*/g, '')
  const title = clean.match(/TITULAR:\s*(.+)/i)?.[1]?.trim()
  const body = clean.match(/EXPLICACIÓ:\s*([\s\S]+)/i)?.[1]?.replace(/\s+/g, ' ').trim()
  return { title: (title && title.length > 8 ? title : hits[0].title).slice(0, 120), body: (body ?? hits[0].title).slice(0, 700) }
}

/** Revisa els seguiments que toquen. Retorna quants n'ha revisat i quants n'ha resolt. */
export async function watchCycle(limit = 4): Promise<{ checked: number; resolved: number }> {
  if (!ainaReady()) return { checked: 0, resolved: 0 }
  const c = await db()
  const { data } = await c.from('watches').select('id,text,query,checks_done,created_at,push').eq('status', 'actiu').lte('next_check_at', new Date().toISOString()).order('next_check_at').limit(limit)
  let resolved = 0
  for (const w of (data ?? []) as Watch[]) {
    try {
      const hits = await findExplanation(w)
      const now = new Date().toISOString()
      if (hits.length) {
        const r = await explain(w.text, hits)
        await c.from('watches').update({ status: 'resolt', result_title: r.title, result_body: r.body, result_sources: hits.slice(0, 5).map(({ url, title, source }) => ({ url, title, source })), resolved_at: now, last_checked_at: now, checks_done: w.checks_done + 1 }).eq('id', w.id)
        await notify(w.push, 'Ja se sap què era', r.title)
        resolved++
        continue
      }
      const done = w.checks_done + 1
      if (done >= SCHEDULE_H.length) {
        await c.from('watches').update({ status: 'caducat', result_title: 'Cap notícia en 48 hores', result_body: 'He buscat cinc vegades durant dos dies i cap mitjà ni font oficial ha publicat res que expliqui el que vas veure.', resolved_at: now, last_checked_at: now, checks_done: done }).eq('id', w.id)
        await notify(w.push, 'Seguiment tancat', 'En 48 hores cap mitjà ha publicat res sobre el que vas veure.')
      } else {
        await c.from('watches').update({ checks_done: done, last_checked_at: now, next_check_at: new Date(Date.parse(w.created_at) + SCHEDULE_H[done] * HOUR).toISOString() }).eq('id', w.id)
      }
    } catch (e) { console.error(`[watch] ${w.id}: ${(e as Error).message}`) }
  }
  if (data?.length) console.log(`[watch] ${data.length} revisats · ${resolved} resolts`)
  return { checked: data?.length ?? 0, resolved }
}
