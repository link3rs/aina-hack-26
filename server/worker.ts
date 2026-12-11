// Worker independent: indexació periòdica i cua de verificacions Tallafocs.
import { ainaReady } from './aina'
import { runIngestion } from './ingest'
import { enqueuePending, verifyCycle } from './queue'

const INGEST_EVERY_MIN = Number(process.env.INGEST_EVERY_MIN ?? 15)
const AUTO_VERIFY_PER_CYCLE = Number(process.env.AUTO_VERIFY_PER_CYCLE ?? 6)
const VERIFY_CONCURRENCY = Number(process.env.VERIFY_CONCURRENCY ?? 2)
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

if (once) {
  await ingestCycle()
  await enqueuePending(AUTO_VERIFY_PER_CYCLE)
  await verifyCycle(VERIFY_CONCURRENCY)
  process.exit(0)
}

console.log(`[worker] en marxa · ingestió cada ${INGEST_EVERY_MIN} min · AINA ${ainaReady() ? 'configurada' : 'SENSE CLAU'}`)
let busy = false
const tick = async () => {
  if (busy) return
  busy = true
  try { await ingestCycle(); await enqueuePending(AUTO_VERIFY_PER_CYCLE) } finally { busy = false }
}
void tick()
setInterval(tick, INGEST_EVERY_MIN * 60_000)
let verifying = false
setInterval(() => {
  if (verifying) return
  verifying = true
  void verifyCycle(VERIFY_CONCURRENCY).catch((e) => console.error('[verify]', e.message)).finally(() => { verifying = false })
}, 30_000)
