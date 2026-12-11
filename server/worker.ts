// Worker independent: indexació periòdica i cua de verificacions Tallafocs.
import { db } from './db'
import { ainaReady } from './aina'
import { runIngestion } from './ingest'
import { runEventTallafocs } from './tallafocs'

const INGEST_EVERY_MIN = Number(process.env.INGEST_EVERY_MIN ?? 15)
const AUTO_VERIFY_PER_CYCLE = Number(process.env.AUTO_VERIFY_PER_CYCLE ?? 3)
const once = process.argv.includes('--once')

async function ingestCycle() {
  const started = Date.now()
  try {
    const stats = await runIngestion()
    console.log(`[ingest] ok en ${Math.round((Date.now() - started) / 1000)}s`, JSON.stringify(stats))
  } catch (e) {
    console.error('[ingest] error', (e as Error).message)
  }
}

/** Encua automàticament les notícies publicades que encara no tenen cap verificació. */
async function enqueueAutomatic() {
  if (!ainaReady()) return
  const c = await db()
  const { data: events } = await c.from('events').select('id')
    .eq('status', 'published').eq('verification_status', 'pendent')
    .order('independent_sources', { ascending: false }).order('last_updated_at', { ascending: false }).limit(AUTO_VERIFY_PER_CYCLE)
  for (const ev of events ?? []) {
    const { count } = await c.from('verification_jobs').select('id', { count: 'exact', head: true }).eq('event_id', ev.id).in('status', ['queued', 'running'])
    if (!count) await c.from('verification_jobs').insert({ event_id: ev.id, trigger: 'automatic' })
  }
}

async function verifyCycle() {
  const c = await db()
  const { data: jobs } = await c.from('verification_jobs').select('*').eq('status', 'queued').order('created_at').limit(4)
  for (const job of jobs ?? []) {
    await c.from('verification_jobs').update({ status: 'running', started_at: new Date().toISOString() }).eq('id', job.id)
    try {
      await runEventTallafocs(job.event_id, job.trigger, () => {})
      await c.from('verification_jobs').update({ status: 'ok', finished_at: new Date().toISOString() }).eq('id', job.id)
    } catch (e) {
      await c.from('verification_jobs').update({ status: 'error', error: String((e as Error).message).slice(0, 500), finished_at: new Date().toISOString() }).eq('id', job.id)
    }
  }
}

if (once) {
  await ingestCycle()
  await enqueueAutomatic()
  await verifyCycle()
  process.exit(0)
}

console.log(`[worker] en marxa · ingestió cada ${INGEST_EVERY_MIN} min · AINA ${ainaReady() ? 'configurada' : 'SENSE CLAU'}`)
let busy = false
const tick = async () => {
  if (busy) return
  busy = true
  try { await ingestCycle(); await enqueueAutomatic() } finally { busy = false }
}
void tick()
setInterval(tick, INGEST_EVERY_MIN * 60_000)
setInterval(() => { void verifyCycle().catch((e) => console.error('[verify]', e.message)) }, 30_000)
