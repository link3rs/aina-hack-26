// Cua de verificacions Tallafocs, compartida pel worker i per la càrrega històrica.
import { db } from './db'
import { ainaReady } from './aina'
import { pool } from './ingest'
import { runEventTallafocs } from './tallafocs'

const STUCK_MIN = 15

/** Encua les notícies publicades que encara no tenen cap verificació. */
export async function enqueuePending(limit: number): Promise<number> {
  if (!ainaReady()) return 0
  const c = await db()
  const { data: events } = await c.from('events').select('id')
    .eq('status', 'published').eq('verification_status', 'pendent')
    .order('independent_sources', { ascending: false }).order('last_updated_at', { ascending: false }).limit(limit)
  const ids = (events ?? []).map((e) => e.id as string)
  if (!ids.length) return 0
  const busy = new Set<string>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await c.from('verification_jobs').select('event_id').in('event_id', ids.slice(i, i + 200)).in('status', ['queued', 'running'])
    for (const r of data ?? []) busy.add(r.event_id as string)
  }
  const rows = ids.filter((id) => !busy.has(id)).map((event_id) => ({ event_id, trigger: 'automatic' }))
  if (rows.length) await c.from('verification_jobs').insert(rows)
  return rows.length
}

/** Processa la cua amb `concurrency` investigacions alhora. Cada tasca es reserva de manera atòmica,
 *  de manera que diversos processos (worker i càrrega històrica) poden treballar-hi sense duplicar feina. */
export async function verifyCycle(concurrency: number, max = concurrency * 2): Promise<{ ok: number; error: number }> {
  const c = await db()
  // Tasques que van quedar "en curs" per un procés aturat: tornen a la cua.
  await c.from('verification_jobs').update({ status: 'queued', started_at: null }).eq('status', 'running').lt('started_at', new Date(Date.now() - STUCK_MIN * 60_000).toISOString())
  const { data: jobs } = await c.from('verification_jobs').select('id,event_id,trigger').eq('status', 'queued').order('created_at').limit(max)
  const out = { ok: 0, error: 0 }
  await pool(jobs ?? [], concurrency, async (job) => {
    const { data: mine } = await c.from('verification_jobs').update({ status: 'running', started_at: new Date().toISOString() }).eq('id', job.id).eq('status', 'queued').select('id')
    if (!mine?.length) return // un altre procés l'ha agafada
    try {
      await runEventTallafocs(job.event_id, job.trigger, () => {})
      await c.from('verification_jobs').update({ status: 'ok', finished_at: new Date().toISOString() }).eq('id', job.id)
      out.ok++
    } catch (e) {
      await c.from('verification_jobs').update({ status: 'error', error: String((e as Error).message).slice(0, 500), finished_at: new Date().toISOString() }).eq('id', job.id)
      out.error++
    }
  })
  return out
}
