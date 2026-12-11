// Torna a verificar amb Tallafocs les notícies publicades que han quedat "no concloents" (nova versió de l'informe).
import { db } from '../server/db'
import { verifyCycle } from '../server/queue'

const limit = Number(process.argv[2] ?? 60)
const c = await db()
const { data: events } = await c.from('events').select('id').eq('status', 'published').eq('verification_status', 'no_concloent').order('last_updated_at', { ascending: false }).limit(limit)
const ids = (events ?? []).map((e) => e.id as string)
const { data: busy } = await c.from('verification_jobs').select('event_id').in('event_id', ids).in('status', ['queued', 'running'])
const skip = new Set((busy ?? []).map((b) => b.event_id as string))
const rows = ids.filter((id) => !skip.has(id)).map((event_id) => ({ event_id, trigger: 'reanalisi' }))
if (rows.length) await c.from('verification_jobs').insert(rows)
console.log(`[reverify] ${rows.length} notícies a la cua`)
let ok = 0, error = 0
for (;;) {
  const r = await verifyCycle(4, 8)
  if (!r.ok && !r.error) break
  ok += r.ok; error += r.error
  console.log(`[reverify] fetes ${ok} · errors ${error}`)
}
const { data: after } = await c.from('events').select('verification_status').eq('status', 'published')
const tally: Record<string, number> = {}
for (const e of after ?? []) tally[e.verification_status as string] = (tally[e.verification_status as string] ?? 0) + 1
console.log('[reverify] estat final', JSON.stringify(tally))
process.exit(0)
