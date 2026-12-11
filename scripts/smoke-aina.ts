// Prova ràpida dels sis models AINA: npx tsx --env-file=.env scripts/smoke-aina.ts
import { chat, chatStream, chatJson, translate, speak } from '../server/aina'
import { env } from '../server/db'

const t = async (name: string, fn: () => Promise<unknown>) => {
  const s = Date.now()
  try { console.log(`OK   ${name} (${Date.now() - s} ms):`, String(await fn()).slice(0, 160)) }
  catch (e) { console.log(`FAIL ${name}:`, String((e as Error).message).slice(0, 300)) }
}
await t('alia chat', () => chat([{ role: 'user', content: 'Quina és la capital de Catalunya? Respon en una frase.' }], { model: env.models.alia }))
await t('alia json', async () => JSON.stringify(await chatJson([{ role: 'user', content: 'Retorna només aquest JSON: {"ok": true, "ciutat": "Girona"}' }], { model: env.models.alia })))
await t('prelude stream', async () => { let out = ''; for await (const c of chatStream([{ role: 'user', content: 'Explica en una frase què és un castell humà.' }], { model: env.models.prelude })) out += c; return out })
await t('salamandra', () => translate('El gobierno aprobará mañana los presupuestos.', 'es', 'ca'))
await t('matxa', async () => { const r = await speak('Bon dia! Això és una prova.'); const b = await r.arrayBuffer(); return `${r.status} ${r.headers.get('content-type')} ${b.byteLength} bytes` })
await t('catdecide', async () => {
  const r = await fetch(`${env.ainaBase}/systemone`, { method: 'POST', headers: { authorization: `Bearer ${env.ainaKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: env.models.catdecide, state: 'El Barça guanya la lliga després de vèncer el Madrid.', questions: { tema: { type: 'choice', instructions: "De quin tema tracta l'`estat`?", criteria: { esports: 'Esports', politica: 'Política', economia: 'Economia' } } } }) })
  return `${r.status} ${(await r.text()).slice(0, 200)}`
})
process.exit(0)
