// Força ara la revisió d'un seguiment (per provar-lo sense esperar 3 hores):  npx tsx --env-file=.env scripts/watch-check.ts <id>
import { db } from '../server/db'
import { watchCycle } from '../server/watches'
const id = process.argv[2]
if (!id) { console.error('Falta l\'id del seguiment'); process.exit(1) }
const c = await db()
await c.from('watches').update({ next_check_at: new Date().toISOString() }).eq('id', id)
console.log(await watchCycle(10))
const { data } = await c.from('watches').select('status,checks_done,next_check_at,result_title,result_body,result_sources').eq('id', id).single()
console.log(JSON.stringify(data, null, 1).slice(0, 1400))
process.exit(0)
