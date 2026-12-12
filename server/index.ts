// API d'orquestració + servidor de la web app.
import { Hono, type Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { readFile } from 'node:fs/promises'
import { db, env, userDb, userFromToken } from './db'
import { explains, SCHEDULE_H, watchQuery } from './watches'
import { contrast, deepen, gather, planQueries, standalone, excerpt, relevant } from './research'
import { ainaReady, chatStream, decide, listModels, speak, transcribe, translate, type ChatMessage } from './aina'
import { investigate, runEventTallafocs, type TfEvent } from './tallafocs'
import { SourceBook, imageTone, extractUrls, fetchPage, keywords, describeImage, readImageText, visionReady, searchIndexed, searchNews, searchWiki, type Source } from './search'

const app = new Hono()

// ───────────────────────── Utilitats
const bearer = (c: Context) => c.req.header('authorization')?.replace(/^Bearer\s+/i, '')
async function requireUser(c: Context) {
  const token = bearer(c)
  const user = await userFromToken(token)
  return user && token ? { user, token } : null
}

const hits = new Map<string, number[]>()
function limited(key: string, max: number, windowMs = 60_000) {
  const now = Date.now()
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
  list.push(now)
  hits.set(key, list)
  return list.length > max
}

const ipOf = (c: Context) => c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'anon'
/** Qui fa la petició: l'usuari amb sessió, o un convidat identificat per IP (límits més estrets, res desat). */
async function caller(c: Context) {
  const auth = await requireUser(c)
  return { auth, key: auth ? auth.user.id : `ip:${ipOf(c)}` }
}

app.use('/api/*', async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
})

// ───────────────────────── Seguiments (el que has vist i encara no és notícia)
const watchOwner = async (c: any) => {
  const { auth, key } = await caller(c)
  const device = String(c.req.header('x-device') ?? '').slice(0, 64)
  if (!auth && !/^[a-f0-9-]{20,64}$/i.test(device)) return null
  return { auth, key, column: auth ? 'user_id' : 'device_id', value: auth ? auth.user.id : device }
}
const WATCH_FIELDS = 'id,text,status,checks_done,next_check_at,result_title,result_body,result_sources,resolved_at,seen_at,created_at'
app.get('/api/push-key', (c) => c.json({ key: process.env.VAPID_PUBLIC_KEY ?? null }))
app.get('/api/watches', async (c) => {
  const o = await watchOwner(c)
  if (!o) return c.json({ watches: [] })
  const { data } = await (await db()).from('watches').select(WATCH_FIELDS).eq(o.column, o.value).neq('status', 'cancelat').order('created_at', { ascending: false }).limit(20)
  return c.json({ watches: data ?? [], hours: SCHEDULE_H })
})
app.post('/api/watches', async (c) => {
  const o = await watchOwner(c)
  if (!o) return c.json({ error: 'No he pogut identificar aquest dispositiu.' }, 400)
  if (limited(`watch:${o.key}`, 6, 3600_000)) return c.json({ error: 'Massa seguiments seguits. Torna-ho a provar més tard.' }, 429)
  const body = await c.req.json().catch(() => ({})) as { text?: string; push?: unknown }
  const text = String(body.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)
  if (text.length < 12) return c.json({ error: 'Explica una mica més què has vist.' }, 400)
  const cdb = await db()
  const { count } = await cdb.from('watches').select('id', { count: 'exact', head: true }).eq(o.column, o.value).eq('status', 'actiu')
  if ((count ?? 0) >= 5) return c.json({ error: 'Ja tens cinc seguiments actius. Tanca\'n algun per obrir-ne un de nou.' }, 409)
  const push = body.push && typeof body.push === 'object' && /^https:\/\//.test(String((body.push as any).endpoint ?? '')) ? body.push : null
  const { data, error } = await cdb.from('watches').insert({ [o.column]: o.value, text, query: await watchQuery(text), next_check_at: new Date(Date.now() + SCHEDULE_H[0] * 3600_000).toISOString(), push }).select(WATCH_FIELDS).single()
  if (error) return c.json({ error: 'No s\'ha pogut crear el seguiment.' }, 500)
  return c.json({ watch: data })
})
app.post('/api/watches/:id/:action', async (c) => {
  const o = await watchOwner(c)
  if (!o) return c.json({ error: 'No autoritzat' }, 401)
  const action = c.req.param('action')
  const patch = action === 'seen' ? { seen_at: new Date().toISOString() } : action === 'cancel' ? { status: 'cancelat' } : null
  if (!patch) return c.json({ error: 'Acció desconeguda' }, 400)
  await (await db()).from('watches').update(patch).eq('id', c.req.param('id')).eq(o.column, o.value)
  return c.json({ ok: true })
})

app.get('/api/health', (c) => c.json({ ok: true, aina: ainaReady(), vision: visionReady(), models: env.models }))

app.get('/api/image-tone', async (c) => {
  const tone = await imageTone(c.req.query('u') ?? '')
  c.header('Cache-Control', 'public, max-age=86400')
  return c.json(tone ?? { tone: 'dark', color: null })
})

// ───────────────────────── Agent
const INTENTS = ['Vol saber si una afirmació concreta és certa', 'Demana informació o una explicació sobre un tema', "Parla amb l'assistent o pregunta com funciona l'aplicació"]

const AGENT_SYSTEM = `Ets l'Agent de Punt i Coma, un assistent d'investigació de l'actualitat. Respons en català, en primera persona i parlant a l'usuari de tu.
Tens les fonts numerades que he trobat (ja filtrades: totes parlen del tema) i les cerques que he fet.
Escriu la resposta així, sense títols ni introduccions:
1. Primera frase: la resposta directa a la pregunta.
2. Després, de quatre a set frases amb els fets clau en ordre (què ha passat, qui, quan, on, per què), amb dades concretes de les fonts: xifres, dates, noms i declaracions. Posa la citació [n] just després de cada dada.
3. Si les fonts discrepen o donen versions diferents, digues-ho i atribueix cada versió.
4. Última frase: què no se sap encara o què no expliquen les fonts.
Normes: parla-li sempre de tu (mai «l'usuari»); no inventis fets, xifres, citacions ni enllaços; fes servir només el que diuen les fonts; distingeix fets confirmats, informació no confirmada i opinions; no diguis a l'usuari què ha de pensar.
Si no hi ha cap font: digues què he buscat i que no he trobat res que en parli, i proposa com concretar la pregunta (un nom, un lloc, una data). No responguis de memòria.`

const RUMOR_SYSTEM = `Ets l'Agent de Punt i Coma, un verificador. L'usuari vol saber si una afirmació és certa. Respons en català, en primera persona («he buscat», «he trobat») i parlant-li de tu.
Tens les fonts numerades que he trobat (ja filtrades: totes parlen del tema) i les cerques que he fet.
Escriu la resposta així, sense títols ni introduccions:
1. Primera frase, en negreta (**...**): el veredicte. Si el missatge porta un «Veredicte», fes servir aquell. Si no, tria: les fonts ho confirmen; les fonts ho desmenteixen (només si alguna font diu explícitament el contrari); les fonts només en confirmen una part; cap font ho recull.
2. Corregeix: si l'afirmació és falsa o inexacta, digues de seguida quina és la dada correcta segons les fonts (per exemple l'edat real calculada amb la data de naixement i la data d'avui, la xifra real, qui és realment la persona, què va passar de debò). Si les fonts mostren qui és realment la persona o què és realment l'entitat i això fa l'afirmació inversemblant, digues-ho clar a la primera frase (per exemple: «Lluís Llach és cantautor i té 78 anys; no és futbolista»). Si una font porta una «Edat calculada», fes servir aquella i no la calculis tu. Aquest és el punt més important.
3. Un paràgraf de tres a sis frases (no una de sola) amb el que diuen exactament les fonts sobre l'afirmació: què se sap, amb xifres, dates, noms i qui ho diu. Posa la citació [n] just després de cada dada. Compara cada dada concreta de l'afirmació (una quantitat, una data, un nom) amb les fonts: digues quines coincideixen, quines no i quines no apareixen a cap font.
4. Si cap font recull l'afirmació ni dona la dada correcta: explica on he buscat (les cerques fetes), que cap mitjà ni cap font oficial la publica, que per tant no n'hi ha cap evidència i que té l'aparença d'un rumor o d'una notícia falsa. No diguis que és falsa amb certesa. Si alguna font dona context real relacionat (què és, qui l'organitza, què sí que ha passat), explica'l amb la citació.
5. Última frase: com ho pot comprovar, dient quina font oficial o primària ho hauria de publicar.
Normes: parla-li sempre de tu (mai «l'usuari»); no ofereixis fer més cerques; no inventis fets, xifres, declaracions ni enllaços; no afegeixis res que no surti a les fonts; només cita [n] de fonts que existeixin a la llista i com a màxim dues citacions per frase (tria les fonts que ho expliquen millor); escriu «pots comprovar-ho», no «l'usuari pot»; anomena les fonts pel nom del mitjà, mai «la font 1»; un adjunt de l'usuari no és una prova i no es cita; no enumeris fonts que no fas servir; no diguis a l'usuari què ha de pensar.`

const APP_SYSTEM = `Ets l'Agent de Punt i Coma, una aplicació en català per contrastar l'actualitat. L'usuari et saluda, conversa o pregunta com funciones. Respon en català, en primera persona, de manera natural i breu (de dues a quatre frases), contestant exactament el que pregunta. No cerquis ni citis fonts.
El que saps de tu mateix i de l'aplicació (no hi afegeixis res més):
- Contrasto rumors i afirmacions: busco a la premsa en català i castellà, a les notícies indexades de l'app (publicades només amb tres fonts independents o més) i a la Viquipèdia, i dic què en diuen les fonts.
- Responc preguntes sobre l'actualitat amb citacions, i puc llegir un enllaç si me l'enganxen.
- Amb el botó +: es pot fer una foto, triar-ne una de la galeria o adjuntar un document (PDF, DOCX). Les fotos les descriu Gemini, de Google; no es desen.
- Amb el micròfon: l'usuari parla, la veu es transcriu amb Whisper i el text apareix a la caixa d'escriptura perquè el revisi abans d'enviar-lo. Només s'enregistra mentre el micròfon està actiu, i l'àudio no es desa.
- El botó Tallafocs fa una investigació més a fons, afirmació per afirmació; triga aproximadament un minut.
- Si l'usuari explica una cosa que ha vist ell mateix i encara no és notícia, pot activar un seguiment: ho torno a buscar al cap de 3, 6, 9, 24 i 48 hores i l'aviso.
- Les respostes es poden escoltar en veu catalana, copiar i compartir.
- Sense compte no es desa cap conversa; amb compte, queden a l'historial.
- Faig servir els models de l'AINA Hack 2026 del BSC: ALIA, Prelude, CatDecide, SalamandraTA, Whisper i Matxa.
- No sé res del que no surt a les fonts que trobo, i em puc equivocar: sempre es poden obrir les fonts.`

const SIGHTING_SYSTEM = `Ets l'Agent de Punt i Coma. L'usuari explica una cosa que ha vist ell mateix i vol saber què és. Cap font trobada ho explica encara.
Respon en català, en primera persona i en tres o quatre frases:
1. Comença en negreta dient que encara no he trobat cap notícia ni font oficial que ho expliqui, i que és normal quan una cosa acaba de passar.
2. Si pot ser una emergència (foc, fum, un accident, una explosió), recorda que si creu que ningú ha avisat truqui al 112.
3. Acaba dient que pot activar el seguiment i que ho tornaré a buscar d'aquí a 3, 6, 9, 24 i 48 hores per avisar-lo quan se sàpiga què era.
No facis suposicions sobre què pot ser, no parlis de titulars que tractin d'un altre fet i no citis fonts.`
const SIGHTING_FOUND_SYSTEM = `Ets l'Agent de Punt i Coma. L'usuari explica una cosa que ha vist ell mateix i vol saber què és. Entre les fonts n'hi ha que ho expliquen.
Respon en català i en tres o quatre frases, parlant-li de tu («el que has vist»): comença en negreta dient què és el que ha vist segons les fonts i de quan és la notícia, dona els detalls que publiquen (lloc, hora, causa si es coneix) amb citacions [n], i no hi afegeixis res que les fonts no diguin.`
const VERDICTS = ['Cap font en parla', 'Les fonts ho confirmen', 'Les fonts ho desmenteixen'] as const
const UNLIKELY = 'Inversemblant'
const VERDICT_OPTIONS = ['Les fonts no en diuen res', 'Sí, les fonts ho confirmen', 'No, les fonts donen una dada diferent o diuen el contrari']

app.post('/api/agent', async (c) => {
  const { auth, key } = await caller(c)
  const body = await c.req.json<{ conversationId?: string; message: string; eventId?: string; tallafocs?: boolean; attachmentIds?: string[]; regenerate?: boolean; inline?: { filename: string; text: string }[]; history?: { role: 'user' | 'assistant'; content: string }[] }>()
  if (limited(`agent:${key}`, auth ? 12 : 5)) return c.json({ error: 'Massa peticions. Torna-ho a provar d\'aquí a un minut.' }, 429)
  if (!auth && limited(`agent-day:${key}`, 40, 24 * 3600_000)) return c.json({ error: 'Has arribat al límit de consultes sense compte per avui. Inicia sessió per continuar.' }, 429)
  if (!auth && body.tallafocs && limited(`agent-tf:${key}`, 4, 3600_000)) return c.json({ error: 'Sense compte pots fer quatre investigacions de Tallafocs per hora. Inicia sessió per fer-ne més.' }, 429)
  const inline = (body.inline ?? []).slice(0, 4).map((a) => ({ filename: String(a.filename ?? 'Adjunt').slice(0, 120), text: String(a.text ?? '').slice(0, 20000) })).filter((a) => a.text.trim())
  const message = (body.message ?? '').trim().slice(0, 6000) || (inline.length ? 'Contrasta el que diu aquest adjunt.' : '')
  if (!message) return c.json({ error: 'Missatge buit' }, 400)
  const u = auth ? userDb(auth.token) : null

  return streamSSE(c, async (stream) => {
    const send = (data: unknown) => stream.writeSSE({ data: JSON.stringify(data) })
    const abort = new AbortController()
    stream.onAbort(() => abort.abort())
    try {
      // Conversa (RLS: sempre com l'usuari). Sense sessió no es desa res: l'historial arriba del client.
      let conversationId = body.conversationId ?? null
      let history: { role: string; content: string }[] = []
      if (u) {
        if (!conversationId) {
          const { data, error } = await u.from('conversations').insert({ title: message.slice(0, 70), event_id: body.eventId ?? null }).select('id').single()
          if (error || !data) throw new Error('No s\'ha pogut crear la conversa')
          conversationId = data.id as string
        }
        history = ((await u.from('messages').select('role,content').eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(8)).data ?? []).reverse()
        if (!body.regenerate) await u.from('messages').insert({ conversation_id: conversationId, role: 'user', content: message })
      } else {
        conversationId = null
        history = (body.history ?? []).slice(-6).filter((m) => m.role === 'user' || m.role === 'assistant').map((m) => ({ role: m.role, content: String(m.content ?? '') }))
      }
      await send({ type: 'meta', conversationId })
      const reader = u ?? await db()

      // Context: notícia, URLs, adjunts i cerca
      const book = new SourceBook()
      const onSource = (source: Source) => { void send({ type: 'source', source }) }
      await send({ type: 'step', id: 'gather', label: 'Reunint fonts', status: 'running' })
      let subject = message
      if (body.eventId) {
        const { data: ev } = await reader.from('events').select('title,summary').eq('id', body.eventId).single()
        const { data: links } = await reader.from('event_articles').select('articles(url,title,description,published_at,sources(name))').eq('event_id', body.eventId)
        book.add((links ?? []).map((l) => {
          const a = l.articles as unknown as { url: string; title: string; description: string | null; published_at: string; sources: { name: string } }
          return { url: a.url, title: a.title, source: a.sources?.name ?? 'Font', snippet: (a.description ?? a.title).slice(0, 500), kind: 'article' as const, published_at: a.published_at }
        }), onSource)
        if (ev) subject = `Notícia: ${ev.title}. ${ev.summary ?? ''}\nPregunta: ${message}`
      }
      const pages = (await Promise.all(extractUrls(message).map(fetchPage))).filter((p) => p !== null)
      book.add(pages, onSource)
      if (pages.length) subject += `\n\nContingut de les pàgines indicades:\n${pages.map((p) => `${p.title}: ${p.snippet.slice(0, 1500)}`).join('\n')}`
      if (u && body.attachmentIds?.length) {
        const { data: atts } = await u.from('attachments').select('id,filename,extracted_text').in('id', body.attachmentIds.slice(0, 4))
        await u.from('attachments').update({ conversation_id: conversationId }).in('id', body.attachmentIds.slice(0, 4))
        book.add((atts ?? []).filter((a) => a.extracted_text).map((a) => ({ url: `attachment:${a.id}`, title: a.filename, source: 'Document adjunt', snippet: String(a.extracted_text).slice(0, 5000), kind: 'document' as const })), onSource)
        if (atts?.length) subject += `\n\nDocuments adjunts:\n${atts.map((a) => `${a.filename}: ${String(a.extracted_text ?? '').slice(0, 2000)}`).join('\n')}`
      }
      if (inline.length) {
        book.add(inline.map((a, i) => ({ url: `attachment:inline-${i}`, title: a.filename, source: 'Adjunt', snippet: a.text.slice(0, 5000), kind: 'document' as const })), onSource)
        subject += `\n\nText dels adjunts:\n${inline.map((a) => `${a.filename}: ${a.text.slice(0, 2000)}`).join('\n')}`
      }
      // CatDecide: és una pregunta o una afirmació que cal contrastar?
      // D'una foto descrita, l'afirmació és el text que s'hi llegeix (o, si no n'hi ha, la descripció)
      const fromImage = (t: string) => {
        const visible = t.match(/TEXT VISIBLE:?\s*([\s\S]*?)(?:\n\s*DESCRIPCIÓ|$)/i)?.[1]?.replace(/\s+/g, ' ').trim() ?? ''
        const described = t.match(/DESCRIPCIÓ:?\s*([\s\S]*)$/i)?.[1]?.replace(/\s+/g, ' ').trim() ?? ''
        return visible && !/^«?cap»?\.?$/i.test(visible) ? visible : described || t
      }
      const vague = message.length < 60
      // Una pregunta de seguiment es completa amb el que s'ha dit abans a la conversa
      const asked = ainaReady() && history.length && message.length < 160 && !inline.length && !body.eventId ? await standalone(message, history) : message
      const claimText = inline.length && vague ? fromImage(inline[0].text).slice(0, 400) : asked
      if (asked !== message) subject = `${message}\n(Pregunta completa: ${asked})`
      // CatDecide: vol comprovar una afirmació, demana informació o parla amb l'assistent? I ho ha presenciat ella mateixa?
      const grounded = !!body.eventId || pages.length > 0 || inline.length > 0 || !!body.attachmentIds?.length
      const wantsSearch = claimText.split(/\s+/).length >= 2 || !book.list.length
      const planning = wantsSearch && ainaReady() ? planQueries(claimText) : null
      planning?.catch(() => null)
      const [intent, witness] = !ainaReady() || body.eventId ? [null, null] : await Promise.all([
        decide(claimText.slice(0, 600), 'Què vol la persona?', INTENTS),
        body.tallafocs ? null : decide(claimText.slice(0, 600), 'La persona explica una cosa que ha presenciat ella mateixa fa poc (fum, foc, un accident, sirenes, una explosió, un tall, policia…) i vol saber què és?', ['Sí, ho ha presenciat ella mateixa', 'No, ho ha llegit o li ho han dit']),
      ])
      const chatty = !grounded && !body.tallafocs && intent?.choice === INTENTS[2] && intent.p >= 0.6
      const sighting = !chatty && witness?.choice.startsWith('Sí') === true && witness.p >= 0.7
      const rumor = sighting || (intent?.choice === INTENTS[0] && intent.p >= 0.55)
      let searched = ''
      if (!chatty && wantsSearch) {
        // ALIA escriu les cerques (català, castellà i noms propis); es busca a la premsa, a les notícies indexades i a la Viquipèdia
        const plan = await (planning ?? planQueries(claimText))
        searched = [...new Set([plan.ca, plan.es, plan.fact, plan.entity].filter(Boolean))].map((x) => `«${x}»`).join(', ')
        await send({ type: 'step', id: 'gather', label: `Cercant ${plan.names || plan.ca}`, status: 'running' })
        const found = await gather(plan, { recent: sighting })
        // CatDecide descarta els titulars que parlen d'una altra cosa; dels que queden se'n llegeix el text sencer
        await send({ type: 'step', id: 'gather', label: `Triant entre ${found.length} resultats`, status: 'running' })
        const rel = ainaReady() ? await relevant(plan, found, 10) : found.slice(0, 6)
        if (rel.some((x) => x.kind === 'web')) await send({ type: 'step', id: 'gather', label: 'Llegint els articles', status: 'running' })
        book.add(await deepen(rel, 5), onSource)
      }
      await send({ type: 'step', id: 'gather', label: 'Fonts reunides', status: 'done', detail: `${book.list.length} fonts` })
      // CatDecide: què diuen les fonts sobre el rumor? (es mostra a part, abans de la resposta)
      let stance = ''
      let said: string[] = []
      let unexplained = false
      if (sighting) {
        // Només compta la premsa de les últimes hores: algun titular explica el que ha vist?
        const fresh = book.list.filter((x) => x.kind !== 'document' && x.source !== 'Viquipèdia').slice(0, 8)
        let explained = false
        for (const x of fresh) {
          if (await explains(claimText, x.title)) { explained = true; break }
        }
        unexplained = !explained
        if (unexplained) await send({ type: 'watch', text: claimText.slice(0, 500), hours: SCHEDULE_H })
      } else if (rumor && !body.tallafocs) {
        const srcs = book.list.filter((x) => x.kind !== 'document').slice(0, 5).map((x) => ({ source: x.source, text: `${x.title}${x.snippet && x.snippet !== x.title ? `. ${excerpt(x.snippet, claimText, x.kind === 'wiki' ? 420 : 320)}` : ''}` }))
        const ct = await contrast(claimText, srcs)
        // Veredicte: el que diu la majoria de fonts que en parlen; si estan dividides no se'n mostra cap
        const v = !ct ? null : ct.contradict > ct.confirm ? { choice: VERDICTS[2], p: ct.contradict / (ct.contradict + ct.confirm) } : ct.confirm > ct.contradict ? { choice: VERDICTS[1], p: ct.confirm / (ct.contradict + ct.confirm) } : ct.confirm ? null : { choice: VERDICTS[0], p: 1 }
        said = ct?.says ?? []
        if (v) stance = v.choice
        // Cap font en parla i la fitxa de l'entitat fa l'afirmació impossible (un cantautor que debuta de futbolista)
        const card = book.list.find((x) => x.kind === 'wiki')
        if (card && (!v || v.choice === VERDICTS[0])) {
          const poss = await decide(`Avui és ${new Date().toISOString().slice(0, 10)}.\nFitxa: ${card.snippet.slice(0, 600)}\nAfirmació: ${claimText.slice(0, 300)}`, 'Segons la fitxa, és possible que això passi?', ['És possible', 'És impossible o absurd'])
          if (poss && poss.choice.startsWith('És impossible') && poss.p >= 0.9) stance = UNLIKELY
        }
        if (stance) await send({ type: 'stance', verdict: stance, p: v?.p ?? null })
      }

      let content = ''
      let research: Record<string, unknown> | null = null

      if (!ainaReady()) {
        content = 'Els models AINA encara no estan configurats al servidor, així que no puc redactar una resposta ni fer una investigació. ' +
          (book.list.length ? 'Mentrestant, aquestes són les fonts que he trobat sobre la teva consulta; les pots obrir directament.' : 'Tampoc he trobat fonts sobre aquesta consulta.')
        await send({ type: 'token', text: content })
      } else if (body.tallafocs) {
        const emit = (e: TfEvent) => { void send(e) }
        const r = await investigate(subject, book, emit, abort.signal)
        content = r.conclusion
        const c0 = await db()
        const { data: tf } = !u ? { data: null } : await c0.from('tallafocs').insert({
          conversation_id: conversationId, status: 'completat', conclusion: r.conclusion, steps: r.steps, sources_consulted: r.sources,
          model: env.models.alia, trigger: 'agent', completed_at: new Date().toISOString(),
        }).select('id').single()
        research = { tallafocsId: tf?.id ?? null, claims: r.claims, espurnes: r.espurnes }
      } else {
        const fmt = (x: Source) => `[${x.n}] ${x.source}${x.published_at ? ` (${x.published_at.slice(0, 10)})` : ''} — ${x.title}${x.snippet && x.snippet !== x.title ? `: ${x.kind === 'document' ? x.snippet.slice(0, 1800) : excerpt(x.snippet, claimText, 1300)}` : ''}`
        const system = chatty ? APP_SYSTEM : sighting ? (unexplained ? SIGHTING_SYSTEM : SIGHTING_FOUND_SYSTEM) : rumor ? RUMOR_SYSTEM : AGENT_SYSTEM
        const context = chatty ? subject
          : `${subject}\n\nAvui és ${new Date().toISOString().slice(0, 10)}.${stance ? `\nVeredicte: ${stance === VERDICTS[0] ? 'cap font ho recull' : stance === UNLIKELY ? 'cap font ho recull i és inversemblant (digues-ho així a la primera frase i explica, amb les dades de la fitxa de la Viquipèdia, per què no encaixa amb qui és o què és; no facis frases òbvies ni iròniques)' : stance.toLowerCase()}.` : rumor && !sighting ? '\nSense veredicte previ: tria tu el veredicte de la llista segons el que diuen les fonts. Només «les fonts ho desmenteixen» si alguna diu explícitament el contrari (una temporada 2014/15 acaba el 2015); si cap parla de l\'afirmació, «cap font ho recull».' : ''}${said.length ? `\nSobre l'afirmació, les fonts diuen: ${said.join(' · ')}.` : ''}${searched ? `\nCerques fetes (premsa en català i castellà, notícies indexades i Viquipèdia): ${searched}.` : ''}\n\nFonts que parlen del tema:\n${book.list.slice(0, 6).map(fmt).join('\n\n') || '(cap: cap resultat de la cerca parla d\'això. No escriguis cap citació ni cap número entre claudàtors.)'}`
        // Un exemple de contrast ben fet: detalls concrets, una citació per dada i res inventat
        const checkShot: ChatMessage[] = [
          { role: 'user', content: `Diuen que l'Ajuntament de Vic tancarà el mercat del dissabte per sempre.\n\nAvui és 2026-03-02.\nVeredicte: les fonts ho desmenteixen.\nCerques fetes (premsa en català i castellà, notícies indexades i Viquipèdia): «Vic tancament mercat dissabte», «Vic cierre mercado sábado», «Vic mercat».\n\nFonts que parlen del tema:\n[1] El 9 Nou (2026-02-27) — El mercat de Vic es trasllada tres mesos per les obres de la plaça Major: L'Ajuntament ha anunciat que les parades es mouran al passeig de la Generalitat del 14 de març al 13 de juny mentre es renova el paviment. El regidor de Comerç ha dit que «el mercat no es toca» i que tornarà a la plaça quan acabin les obres.\n\n[2] Nació Digital (2026-02-28) — Els paradistes de Vic demanen garanties: L'associació de paradistes reclama per escrit la data de retorn i una rebaixa de la taxa durant el trasllat. L'Ajuntament estudia la rebaixa.` },
          { role: 'assistant', content: `**Les fonts ho desmenteixen: el mercat no tanca, es trasllada temporalment.**\n\nL'Ajuntament de Vic ha anunciat que les parades es mouran al passeig de la Generalitat del 14 de març al 13 de juny, mentre es renova el paviment de la plaça Major [1]. El regidor de Comerç ha dit que «el mercat no es toca» i que tornarà a la plaça quan acabin les obres [1]. El que sí que hi ha és malestar: els paradistes reclamen per escrit la data de retorn i una rebaixa de la taxa, que l'Ajuntament estudia [2]. Cap font parla d'un tancament definitiu; la paraula «per sempre» no surt enlloc.\n\nPots comprovar-ho al web de l'Ajuntament de Vic, que és qui ha de publicar les dates del trasllat.` },
        ]
        const shots: ChatMessage[] = rumor && !sighting ? checkShot : !chatty ? [] : [
          { role: 'user', content: 'Això que dic amb el micro es grava?' },
          { role: 'assistant', content: 'Només mentre tens el micròfon actiu: el que dius es transcriu amb Whisper i el text apareix a la caixa perquè el revisis abans d\'enviar-lo. L\'àudio no es desa.' },
          { role: 'user', content: 'Hola! Què pots fer?' },
          { role: 'assistant', content: 'Hola! Contrasto rumors i afirmacions amb la premsa en català i castellà, responc preguntes sobre l\'actualitat amb les fonts al costat, i puc llegir un enllaç, una foto o un document que m\'adjuntis. Si has vist alguna cosa que encara no és notícia, també la puc anar seguint i avisar-te quan se sàpiga què era.' },
        ]
        const msgs: ChatMessage[] = [
          { role: 'system', content: system },
          ...shots,
          ...(history.map((m) => ({ role: m.role as 'user' | 'assistant', content: String(m.content).slice(0, 1500) }))),
          { role: 'user', content: context },
        ]
        // Prelude redacta (en proves, més fidel a les fonts que ALIA); CatDecide ja ha decidit el veredicte i què és rellevant
        for await (const t of chatStream(msgs, { model: env.models.prelude, temperature: 0.2, maxTokens: chatty ? 350 : 800, signal: abort.signal })) {
          content += t
          await send({ type: 'token', text: t })
          // El model de vegades s'encalla repetint citacions: es talla
          if (/(\[\d+\]\s*){9,}$/.test(content) || (!book.list.length && /\[\d+\]/.test(t))) break
        }
        content = content.replace(/(\s*\[\d+\]){9,}\s*$/, '').trim()
        // Com a màxim dues citacions seguides, i cap línia que sigui només citacions
        content = content.replace(/((?:\s*\[\d+\]){2})(?:\s*\[\d+\])+/g, '$1').replace(/\n+(\s*\[\d+\]\s*)+(?=\n|$)/g, '').trim()
        if (!book.list.length) content = content.replace(/\s*\[\d+\]/g, '').trim()
        // «la font [2]» → el nom del mitjà
        content = content.replace(/\b([Ll])a font \[(\d+)\]/g, (all, l: string, n: string) => { const src = book.list.find((x) => x.n === Number(n)); return src ? `${src.source} [${n}]` : all })
      }

      // A la resposta només hi queden les fonts que realment cita
      const used = new Set([...content.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))
      const kept = body.tallafocs || !used.size ? book.list : book.list.filter((x) => used.has(x.n))
      const citations = kept.map(({ n, url, title, source, kind }) => ({ n, url, title, source, kind }))
      let messageId: string | null = null
      if (u) {
        messageId = (await u.from('messages').insert({ conversation_id: conversationId, role: 'assistant', content, citations, research }).select('id').single()).data?.id ?? null
        await u.from('conversations').update({ updated_at: new Date().toISOString() }).eq('id', conversationId)
      }
      await send({ type: 'done', messageId, conversationId, citations: body.tallafocs ? undefined : citations, content: body.tallafocs ? undefined : content })
    } catch (e) {
      if (!abort.signal.aborted) await send({ type: 'error', message: (e as Error).message })
    }
  })
})

// ───────────────────────── Tallafocs sobre una notícia indexada
const running = new Set<string>()
app.post('/api/tallafocs/:eventId', async (c) => {
  const auth = await requireUser(c)
  if (!auth) return c.json({ error: 'Cal iniciar sessió per activar Tallafocs' }, 401)
  if (limited(`tf:${auth.user.id}`, 4, 10 * 60_000)) return c.json({ error: 'Has activat massa investigacions seguides. Espera uns minuts.' }, 429)
  const eventId = c.req.param('eventId')
  if (running.has(eventId)) return c.json({ error: 'Ja hi ha una investigació en curs per a aquesta notícia.' }, 409)
  return streamSSE(c, async (stream) => {
    const send = (data: unknown) => stream.writeSSE({ data: JSON.stringify(data) })
    running.add(eventId)
    try {
      // La investigació continua encara que l'usuari tanqui la pantalla: el resultat queda desat.
      const r = await runEventTallafocs(eventId, 'usuari', (e) => { void send(e).catch(() => {}) })
      await send({ type: 'done', tallafocsId: r.id, version: r.version })
    } catch (e) {
      await send({ type: 'error', message: (e as Error).message }).catch(() => {})
    } finally {
      running.delete(eventId)
    }
  })
})

// ───────────────────────── Veu
app.post('/api/stt', async (c) => {
  const { auth, key } = await caller(c)
  if (limited(`stt:${key}`, auth ? 10 : 5)) return c.json({ error: 'Massa peticions' }, 429)
  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File) || file.size > 25 * 1024 * 1024) return c.json({ error: 'Àudio no vàlid' }, 400)
  try { return c.json({ text: await transcribe(file, file.name || 'audio.webm') }) }
  catch (e) { return c.json({ error: (e as Error).message }, 503) }
})

app.post('/api/tts', async (c) => {
  const { auth, key } = await caller(c)
  if (limited(`tts:${key}`, auth ? 10 : 4)) return c.json({ error: 'Massa peticions' }, 429)
  const { text } = await c.req.json<{ text: string }>()
  if (!text?.trim()) return c.json({ error: 'Text buit' }, 400)
  try {
    const res = await speak(text)
    return new Response(res.body, { headers: { 'Content-Type': res.headers.get('content-type') ?? 'audio/mpeg' } })
  } catch (e) { return c.json({ error: (e as Error).message }, 503) }
})

// ───────────────────────── Adjunts (PDF, DOCX, text)
app.post('/api/attachments', async (c) => {
  const { auth, key } = await caller(c)
  if (limited(`att:${key}`, auth ? 12 : 6)) return c.json({ error: 'Massa fitxers seguits. Espera un minut.' }, 429)
  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File) || file.size > 20 * 1024 * 1024) return c.json({ error: 'Fitxer no vàlid (màxim 20 MB)' }, 400)
  const buf = new Uint8Array(await file.arrayBuffer())
  const name = file.name.toLowerCase()
  const image = file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|gif)$/.test(name)
  let text = ''
  try {
    if (name.endsWith('.pdf')) {
      const { extractText, getDocumentProxy } = await import('unpdf')
      text = (await extractText(await getDocumentProxy(buf), { mergePages: true })).text
    } else if (name.endsWith('.docx')) {
      const mammoth = await import('mammoth')
      text = (await mammoth.extractRawText({ buffer: Buffer.from(buf) })).value
    } else if (/\.(txt|md|csv|json|html?)$/.test(name) || file.type.startsWith('text/')) {
      text = new TextDecoder().decode(buf)
    } else if (image) {
      // Amb clau de Gemini: descripció de la imatge. Sense clau (o si falla): només el text llegit amb OCR.
      if (visionReady()) text = await describeImage(buf).catch((e) => { console.warn(`[vision] ${String((e as Error).message).slice(0, 200)}`); return '' })
      if (!text) text = await readImageText(buf)
      if (text.replace(/\s/g, '').length < 12) return c.json({ error: 'No he trobat text llegible a la imatge. Prova amb una captura o una foto on es llegeixi bé el titular.' }, 422)
    } else return c.json({ error: 'Format no compatible. Formats admesos: imatges, PDF, DOCX, TXT, MD, CSV.' }, 415)
  } catch { return c.json({ error: image ? 'No s\'ha pogut llegir la imatge.' : 'No s\'ha pogut llegir el document.' }, 422) }
  text = text.replace(/[ \t]+/g, ' ').trim()
  // Imatges i convidats: només es retorna el text llegit, no es desa cap fitxer
  if (image || !auth) return c.json({ id: null, filename: file.name.slice(0, 200) || (image ? 'Imatge' : 'Document'), text: text.slice(0, 20000), chars: text.length, image })
  const u = userDb(auth.token)
  const path = `${auth.user.id}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, '_').slice(-80)}`
  const up = await u.storage.from('attachments').upload(path, buf, { contentType: file.type || 'application/octet-stream' })
  if (up.error) return c.json({ error: 'No s\'ha pogut desar el fitxer.' }, 500)
  const { data, error } = await u.from('attachments')
    .insert({ storage_path: path, filename: file.name.slice(0, 200), mime: file.type, size: file.size, extracted_text: text.replace(/\s+/g, ' ').slice(0, 60000) })
    .select('id,filename,size').single()
  if (error) return c.json({ error: error.message }, 500)
  return c.json({ ...data, chars: text.length })
})

// ───────────────────────── Administració
app.get('/api/admin/status', async (c) => {
  const auth = await requireUser(c)
  if (!auth) return c.json({ error: 'No autoritzat' }, 401)
  const { data: isAdmin } = await userDb(auth.token).rpc('is_admin')
  if (!isAdmin) return c.json({ error: 'No autoritzat' }, 403)
  return c.json({ aina: ainaReady(), configured: env.models, available: await listModels(), uptime_s: Math.round(process.uptime()) })
})

// Errors del navegador (missatge, traça i agent d'usuari): només es registren al log del servidor.
app.post('/api/client-error', async (c) => {
  const raw = (await c.req.text()).slice(0, 4000)
  try { const e = JSON.parse(raw) as Record<string, unknown>; console.error('[client-error]', JSON.stringify({ where: e.where, message: e.message, standalone: e.standalone, ua: e.ua, stack: String(e.stack ?? '').slice(0, 800) })) } catch { /* cos invàlid */ }
  return c.body(null, 204)
})

// Informes d'error sense compte: els desa el backend, sense usuari associat.
app.post('/api/report', async (c) => {
  const ip = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'anon'
  if (limited(`report:${ip}`, 5, 10 * 60_000)) return c.json({ error: 'Massa informes seguits. Torna-ho a provar d’aquí a uns minuts.' }, 429)
  const b = await c.req.json().catch(() => null) as Record<string, unknown> | null
  const kinds = ['event', 'tallafocs', 'espurna', 'message', 'app']
  if (!b || !kinds.includes(String(b.target_kind)) || !/^[a-z_]{3,30}$/.test(String(b.type))) return c.json({ error: 'Informe invàlid' }, 400)
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  const links = (Array.isArray(b.links) ? b.links : []).map(String).filter((l) => /^https?:\/\/\S{4,400}$/.test(l)).slice(0, 6)
  const { data, error } = await (await db()).from('reports').insert({
    user_id: null, target_kind: b.target_kind, type: b.type,
    target_id: uuid.test(String(b.target_id)) ? b.target_id : null,
    target_version: Number.isInteger(b.target_version) ? b.target_version : null,
    explanation: String(b.explanation ?? '').slice(0, 2000), links,
  }).select('id').single()
  if (error) return c.json({ error: 'No s’ha pogut desar l’informe' }, 500)
  return c.json({ id: data.id })
})

app.all('/api/*', (c) => c.json({ error: 'No trobat' }, 404))

// ───────────────────────── Web app
app.use('/assets/*', async (c, next) => { await next(); if (c.res.status === 200) c.header('Cache-Control', 'public, max-age=31536000, immutable') })
app.use('*', async (c, next) => { await next(); if (c.req.path === '/sw.js' || (c.res.headers.get('content-type') ?? '').includes('text/html')) c.header('Cache-Control', 'no-cache') })
app.use('/*', serveStatic({ root: './dist' }))
// Un fitxer d'una versió antiga ja no existeix: ha de ser un 404, no la pàgina (el navegador el desaria com a codi).
app.get('/assets/*', (c) => c.text('No trobat', 404))
app.get('*', async (c) => {
  c.header('Cache-Control', 'no-cache')
  try { return c.html(await readFile('./dist/index.html', 'utf8')) }
  catch { return c.text('Punt i Coma API. El frontend no està compilat (npm run build).', 200) }
})

serve({ fetch: app.fetch, port: env.port, hostname: '0.0.0.0' }, (info) => {
  console.log(`[api] Punt i Coma escoltant a :${info.port} · AINA ${ainaReady() ? 'configurada' : 'SENSE CLAU'}`)
})
