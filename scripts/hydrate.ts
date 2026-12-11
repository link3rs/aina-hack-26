// Llegeix les pàgines originals dels articles de les notícies publicades (foto, text, adreça real)
// i després fa la segona cerca d'ubicació exacta.
import { db } from '../server/db'
import { hydrateEvents, refineLocations } from '../server/ingest'

const c = await db()
const count = async () => {
  const { count: total } = await c.from('events').select('id', { count: 'exact', head: true }).eq('status', 'published')
  const { count: noImg } = await c.from('events').select('id', { count: 'exact', head: true }).eq('status', 'published').is('image_url', null)
  const { count: muni } = await c.from('events').select('id,locations!inner(precision)', { count: 'exact', head: true }).eq('status', 'published').eq('locations.precision', 'municipi')
  const { count: exact } = await c.from('events').select('id,locations!inner(precision)', { count: 'exact', head: true }).eq('status', 'published').eq('locations.precision', 'exacta')
  return { total, senseFoto: noImg, municipi: muni, exacta: exact }
}
console.log('[hydrate] abans', JSON.stringify(await count()))
let n = 0
for (let i = 0; i < 40; i++) { const d = await hydrateEvents(8, 2); if (!d) break; n += d; console.log(`[hydrate] notícies llegides ${n}`, JSON.stringify(await count())) }
let r = 0
for (let i = 0; i < 40; i++) {
  const before = (await count()).municipi ?? 0
  const d = await refineLocations(8, 3); r += d
  const { count: pending } = await c.from('events').select('id,locations!inner(precision)', { count: 'exact', head: true }).eq('status', 'published').is('location_refined_at', null).eq('locations.precision', 'municipi')
  console.log(`[refine] ubicacions exactes noves ${r} · pendents ${pending} (municipi abans ${before})`)
  if (!pending) break
}
console.log('[hydrate] després', JSON.stringify(await count()))
process.exit(0)
