// API d'orquestració + servidor de la web app.
import { Hono, type Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { readFile } from 'node:fs/promises'
import { db, env, userDb, userFromToken } from './db'
import { ainaReady, chatStream, listModels, speak, transcribe, type ChatMessage } from './aina'
import { investigate, runEventTallafocs, type TfEvent } from './tallafocs'
import { SourceBook, imageTone, extractUrls, fetchPage, keywords, searchIndexed, searchNews, type Source } from './search'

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

app.use('/api/*', async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
})

app.get('/api/health', (c) => c.json({ ok: true, aina: ainaReady(), models: env.models }))

app.get('/api/image-tone', async (c) => {
  const tone = await imageTone(c.req.query('u') ?? '')
  c.header('Cache-Control', 'public, max-age=86400')
  return c.json(tone ?? { tone: 'dark', color: null })
})

// ───────────────────────── Agent
const AGENT_SYSTEM = `Ets l'Agent de Punt i Coma, un assistent d'investigació de l'actualitat. Respons sempre en català, de manera clara i concisa.
Regles:
- Basa't en les fonts numerades que se't proporcionen i cita-les amb [n] just després de cada dada.
- Si les fonts no permeten respondre, digues-ho obertament. No inventis fets, xifres, citacions ni enllaços.
- Distingeix fets confirmats, informació no confirmada, discrepàncies entre fonts i opinions.
- No diguis a l'usuari què ha de pensar: dona-li les eines per valorar-ho.`

app.post('/api/agent', async (c) => {
  const auth = await requireUser(c)
  if (!auth) return c.json({ error: 'Cal iniciar sessió' }, 401)
  if (limited(`agent:${auth.user.id}`, 12)) return c.json({ error: 'Massa peticions. Torna-ho a provar d\'aquí a un minut.' }, 429)
  const body = await c.req.json<{ conversationId?: string; message: string; eventId?: string; tallafocs?: boolean; attachmentIds?: string[]; regenerate?: boolean }>()
  const message = (body.message ?? '').trim().slice(0, 6000)
  if (!message) return c.json({ error: 'Missatge buit' }, 400)
  const u = userDb(auth.token)

  return streamSSE(c, async (stream) => {
    const send = (data: unknown) => stream.writeSSE({ data: JSON.stringify(data) })
    const abort = new AbortController()
    stream.onAbort(() => abort.abort())
    try {
      // Conversa (RLS: sempre com l'usuari)
      let conversationId = body.conversationId
      if (!conversationId) {
        const { data, error } = await u.from('conversations').insert({ title: message.slice(0, 70), event_id: body.eventId ?? null }).select('id').single()
        if (error || !data) throw new Error('No s\'ha pogut crear la conversa')
        conversationId = data.id as string
      }
      const { data: history } = await u.from('messages').select('role,content').eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(8)
      if (!body.regenerate) await u.from('messages').insert({ conversation_id: conversationId, role: 'user', content: message })
      await send({ type: 'meta', conversationId })

      // Context: notícia, URLs, adjunts i cerca
      const book = new SourceBook()
      const onSource = (source: Source) => { void send({ type: 'source', source }) }
      await send({ type: 'step', id: 'gather', label: 'Reunint fonts', status: 'running' })
      let subject = message
      if (body.eventId) {
        const { data: ev } = await u.from('events').select('title,summary').eq('id', body.eventId).single()
        const { data: links } = await u.from('event_articles').select('articles(url,title,description,published_at,sources(name))').eq('event_id', body.eventId)
        book.add((links ?? []).map((l) => {
          const a = l.articles as unknown as { url: string; title: string; description: string | null; published_at: string; sources: { name: string } }
          return { url: a.url, title: a.title, source: a.sources?.name ?? 'Font', snippet: (a.description ?? a.title).slice(0, 500), kind: 'article' as const, published_at: a.published_at }
        }), onSource)
        if (ev) subject = `Notícia: ${ev.title}. ${ev.summary ?? ''}\nPregunta: ${message}`
      }
      const pages = (await Promise.all(extractUrls(message).map(fetchPage))).filter((p) => p !== null)
      book.add(pages, onSource)
      if (pages.length) subject += `\n\nContingut de les pàgines indicades:\n${pages.map((p) => `${p.title}: ${p.snippet.slice(0, 1500)}`).join('\n')}`
      if (body.attachmentIds?.length) {
        const { data: atts } = await u.from('attachments').select('id,filename,extracted_text').in('id', body.attachmentIds.slice(0, 4))
        await u.from('attachments').update({ conversation_id: conversationId }).in('id', body.attachmentIds.slice(0, 4))
        book.add((atts ?? []).filter((a) => a.extracted_text).map((a) => ({ url: `attachment:${a.id}`, title: a.filename, source: 'Document adjunt', snippet: String(a.extracted_text).slice(0, 5000), kind: 'document' as const })), onSource)
        if (atts?.length) subject += `\n\nDocuments adjunts:\n${atts.map((a) => `${a.filename}: ${String(a.extracted_text ?? '').slice(0, 2000)}`).join('\n')}`
      }
      const q = keywords(message)
      if (q.split(' ').length >= 2 || !book.list.length) {
        const [indexed, news] = await Promise.all([searchIndexed(q), searchNews(q, 'ca', 5)])
        book.add([...indexed, ...news], onSource)
      }
      await send({ type: 'step', id: 'gather', label: 'Fonts reunides', status: 'done', detail: `${book.list.length} fonts` })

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
        const { data: tf } = await c0.from('tallafocs').insert({
          conversation_id: conversationId, status: 'completat', conclusion: r.conclusion, steps: r.steps, sources_consulted: r.sources,
          model: env.models.alia, trigger: 'agent', completed_at: new Date().toISOString(),
        }).select('id').single()
        research = { tallafocsId: tf?.id ?? null, claims: r.claims, espurnes: r.espurnes }
      } else {
        const msgs: ChatMessage[] = [
          { role: 'system', content: AGENT_SYSTEM },
          ...((history ?? []).reverse().map((m) => ({ role: m.role as 'user' | 'assistant', content: String(m.content).slice(0, 1500) }))),
          { role: 'user', content: `${subject}\n\nFonts disponibles:\n${book.list.slice(0, 12).map((s) => `[${s.n}] ${s.source} — ${s.title}: ${s.snippet.slice(0, s.kind === 'article' ? 500 : 1800)}`).join('\n') || '(cap font trobada)'}` },
        ]
        for await (const t of chatStream(msgs, { model: env.models.prelude, maxTokens: 900, signal: abort.signal })) {
          content += t
          await send({ type: 'token', text: t })
        }
      }

      const citations = book.list.map(({ n, url, title, source, kind }) => ({ n, url, title, source, kind }))
      const { data: saved } = await u.from('messages').insert({ conversation_id: conversationId, role: 'assistant', content, citations, research }).select('id').single()
      await u.from('conversations').update({ updated_at: new Date().toISOString() }).eq('id', conversationId)
      await send({ type: 'done', messageId: saved?.id ?? null, conversationId })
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
  const auth = await requireUser(c)
  if (!auth) return c.json({ error: 'Cal iniciar sessió' }, 401)
  if (limited(`stt:${auth.user.id}`, 10)) return c.json({ error: 'Massa peticions' }, 429)
  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File) || file.size > 25 * 1024 * 1024) return c.json({ error: 'Àudio no vàlid' }, 400)
  try { return c.json({ text: await transcribe(file, file.name || 'audio.webm') }) }
  catch (e) { return c.json({ error: (e as Error).message }, 503) }
})

app.post('/api/tts', async (c) => {
  const auth = await requireUser(c)
  if (!auth) return c.json({ error: 'Cal iniciar sessió' }, 401)
  if (limited(`tts:${auth.user.id}`, 10)) return c.json({ error: 'Massa peticions' }, 429)
  const { text } = await c.req.json<{ text: string }>()
  if (!text?.trim()) return c.json({ error: 'Text buit' }, 400)
  try {
    const res = await speak(text)
    return new Response(res.body, { headers: { 'Content-Type': res.headers.get('content-type') ?? 'audio/mpeg' } })
  } catch (e) { return c.json({ error: (e as Error).message }, 503) }
})

// ───────────────────────── Adjunts (PDF, DOCX, text)
app.post('/api/attachments', async (c) => {
  const auth = await requireUser(c)
  if (!auth) return c.json({ error: 'Cal iniciar sessió' }, 401)
  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File) || file.size > 20 * 1024 * 1024) return c.json({ error: 'Fitxer no vàlid (màxim 20 MB)' }, 400)
  const buf = new Uint8Array(await file.arrayBuffer())
  const name = file.name.toLowerCase()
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
    } else return c.json({ error: 'Format no compatible. Formats admesos: PDF, DOCX, TXT, MD, CSV.' }, 415)
  } catch { return c.json({ error: 'No s\'ha pogut llegir el document.' }, 422) }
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
