// Verifica una notícia publicada amb Tallafocs: npx tsx --env-file=.env scripts/smoke-tallafocs.ts [eventId]
import { db } from '../server/db'
import { runEventTallafocs } from '../server/tallafocs'
const client = await db()
let id = process.argv[2]
if (!id) {
  const { data } = await client.from('events').select('id,title,summary').eq('status', 'published').not('summary', 'is', null).order('independent_sources', { ascending: false }).limit(1)
  id = data?.[0]?.id; console.log('Notícia:', data?.[0]?.title, '\nResum:', String(data?.[0]?.summary).slice(0, 300))
}
const counts: Record<string, number> = {}
let text = ''
const s = Date.now()
const out = await runEventTallafocs(id!, 'manual', (e: any) => {
  counts[e.type] = (counts[e.type] ?? 0) + 1
  if (e.type === 'step') console.log('·', e.label ?? e.id)
  if (e.type === 'verdict') console.log('  veredicte:', e.verdict, '—', String(e.explanation ?? '').slice(0, 110))
  if (e.type === 'espurna') console.log('  ESPURNA:', e.kind, '/', e.nature, '—', String(e.title ?? e.claim ?? '').slice(0, 110))
  if (e.type === 'token') text += e.text
})
console.log('\nEsdeveniments:', counts, `· ${Math.round((Date.now() - s) / 1000)} s`)
console.log('Conclusió:', text.slice(0, 500))
console.log('Resultat:', JSON.stringify(out)?.slice(0, 200))
process.exit(0)
