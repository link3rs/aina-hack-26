// Repassa les notícies publicades: CatDecide confirma que tots els articles de cada notícia parlen del mateix fet.
// Els que no, se'n treuen; si la notícia es queda amb menys de 3 fonts independents, torna a pendent.
import { db } from '../server/db'
import { outsiders } from '../server/ingest'

const c = await db()
const { data: events } = await c.from('events').select('id,title').eq('status', 'published').is('grouping_checked_at', null).order('last_updated_at', { ascending: false }).limit(Number(process.env.LIMIT ?? 1000))
const DRY = process.env.DRY === '1'
let checked = 0, changed = 0, removed = 0, unpublished = 0, failed = 0
const queue = [...(events ?? [])]
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let ev = queue.shift(); ev; ev = queue.shift()) {
    const { data: links } = await c.from('event_articles').select('articles(id,title,description,origin_agency,source_id,published_at,sources(owner_group))').eq('event_id', ev.id)
    type A = { id: string; title: string; description: string | null; origin_agency: string | null; source_id: string; published_at: string; sources: { owner_group: string } | null }
    let arts = (links ?? []).map((l) => l.articles as unknown as A).filter(Boolean).sort((a, b) => a.published_at.localeCompare(b.published_at))
    const cand = arts.slice(0, 14)
    const out = await outsiders(cand, ev.title)
    if (out === null) { failed++; continue }
    checked++
    if (out.length && DRY) { changed++; console.log(`[sec] ${ev.title.slice(0, 70)}\n` + cand.map((a, i) => `   ${out.includes(i) ? 'FORA' : '    '} ${a.title.slice(0, 90)}`).join('\n')); continue }
    if (DRY) continue
    const patch: Record<string, unknown> = { grouping_checked_at: new Date().toISOString() }
    if (out.length) {
      const drop = out.map((i) => cand[i].id)
      await c.from('event_article_rejections').upsert(drop.map((article_id) => ({ event_id: ev.id, article_id })), { onConflict: 'event_id,article_id', ignoreDuplicates: true })
      await c.from('event_articles').delete().eq('event_id', ev.id).in('article_id', drop)
      arts = arts.filter((a) => !drop.includes(a.id))
      const keys = new Set(arts.map((a) => a.origin_agency ?? a.sources?.owner_group ?? a.source_id))
      changed++; removed += drop.length
      Object.assign(patch, { article_count: arts.length, independent_sources: keys.size, summary: null })
      if (keys.size < 3) { patch.status = 'pending'; unpublished++ }
      console.log(`[regroup] -${drop.length} · ${keys.size} fonts${keys.size < 3 ? ' · DESPUBLICADA' : ''} · ${ev.title.slice(0, 70)}`)
    }
    await c.from('events').update(patch).eq('id', ev.id)
  }
}))
console.log('[regroup]', JSON.stringify({ total: events?.length ?? 0, checked, changed, removed, unpublished, failed }))
process.exit(0)
