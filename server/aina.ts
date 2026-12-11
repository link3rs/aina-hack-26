import { db, env } from './db'

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }
type ChatOpts = { model?: string; temperature?: number; maxTokens?: number; signal?: AbortSignal }

export const ainaReady = () => Boolean(env.ainaKey)

async function metric(model: string, endpoint: string, started: number, status: number, error?: string) {
  try {
    const c = await db()
    await c.from('api_metrics').insert({
      model, endpoint, ok: status >= 200 && status < 300, status,
      latency_ms: Date.now() - started, error: error?.slice(0, 500) ?? null,
    })
  } catch { /* les mètriques mai han de trencar la petició */ }
}

// L'API del BSC accepta unes 8 crides simultànies sense errors (mesurat: a 32 en rebutja un terç).
const MAX_PARALLEL = Number(process.env.AINA_CONCURRENCY ?? 8)
let active = 0
const waiting: (() => void)[] = []
// La clau del hackathon té un límit de 60 peticions per minut, compartit per tots els processos (web, worker i càrrega).
// Cada procés es queda per sota (AINA_RPM) perquè l'Agent dels usuaris no es quedi sense quota.
const RPM = Number(process.env.AINA_RPM ?? 24)
const sent: number[] = []
let pacing: Promise<void> = Promise.resolve()
function pace(): Promise<void> {
  const turn = pacing.then(async () => {
    for (;;) {
      const now = Date.now()
      while (sent.length && now - sent[0] > 60_000) sent.shift()
      if (sent.length < RPM) { sent.push(now); return }
      await new Promise((r) => setTimeout(r, 60_000 - (now - sent[0]) + 50))
    }
  })
  pacing = turn
  return turn
}
async function acquire() { await pace(); if (active >= MAX_PARALLEL) await new Promise<void>((r) => waiting.push(r)); else active++ }
function release() { const next = waiting.shift(); if (next) next(); else active-- }

async function post(path: string, body: unknown, signal?: AbortSignal) {
  await acquire()
  try {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${env.ainaBase}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.ainaKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      })
      if (![429, 502, 503].includes(res.status) || attempt >= 5) return res
      await res.arrayBuffer().catch(() => null)
      // 429: la quota es renova cada minut; s'espera prou perquè el reintent tingui sentit.
      await new Promise((r) => setTimeout(r, (res.status === 429 ? 12_000 : 1500) * (attempt + 1) + Math.random() * 1000))
    }
  } finally { release() }
}

function chatBody(messages: ChatMessage[], o: ChatOpts, stream: boolean, thinkingOff: boolean) {
  return {
    model: o.model ?? env.models.prelude,
    messages,
    temperature: o.temperature ?? 0.2,
    max_tokens: o.maxTokens ?? 1200,
    stream,
    ...(thinkingOff ? { chat_template_kwargs: { enable_thinking: false } } : {}),
  }
}

async function chatRequest(messages: ChatMessage[], o: ChatOpts, stream: boolean) {
  if (!ainaReady()) throw new Error('AINA_API_KEY no configurada')
  const model = o.model ?? env.models.prelude
  const started = Date.now()
  let res = await post('/chat/completions', chatBody(messages, o, stream, true), o.signal)
  // Alguns desplegaments no accepten chat_template_kwargs: reintenta sense.
  if (res.status === 400 || res.status === 422) res = await post('/chat/completions', chatBody(messages, o, stream, false), o.signal)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    void metric(model, 'chat', started, res.status, text)
    throw new Error(`AINA ${model} ha respost ${res.status}: ${text.slice(0, 200)}`)
  }
  void metric(model, 'chat', started, res.status)
  return res
}

export async function chat(messages: ChatMessage[], o: ChatOpts = {}): Promise<string> {
  const res = await chatRequest(messages, o, false)
  const json = (await res.json()) as { choices?: { message?: { content?: string } }[] }
  return json.choices?.[0]?.message?.content?.trim() ?? ''
}

export async function* chatStream(messages: ChatMessage[], o: ChatOpts = {}): AsyncGenerator<string> {
  const res = await chatRequest(messages, o, true)
  const reader = res.body!.getReader()
  const dec = new TextDecoder()
  let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') return
      try {
        const delta = JSON.parse(data).choices?.[0]?.delta?.content
        if (delta) yield delta as string
      } catch { /* fragment incomplet */ }
    }
  }
}

/** Demana JSON al model i el recupera encara que vingui embolicat en text. */
export async function chatJson<T>(messages: ChatMessage[], o: ChatOpts = {}): Promise<T | null> {
  const text = await chat(messages, { temperature: 0, ...o })
  return parseJson<T>(text)
}

export function parseJson<T>(text: string): T | null {
  const cleaned = text.replace(/```(?:json)?/g, '')
  for (const [open, close] of [['{', '}'], ['[', ']']] as const) {
    const a = cleaned.indexOf(open)
    const b = cleaned.lastIndexOf(close)
    if (a >= 0 && b > a) {
      try { return JSON.parse(cleaned.slice(a, b + 1)) as T } catch { /* prova l'altre delimitador */ }
    }
  }
  return null
}

const LANG: Record<string, string> = { es: 'Spanish', en: 'English', fr: 'French', ca: 'Catalan', de: 'German', it: 'Italian', pt: 'Portuguese' }

/** Traducció amb SalamandraTA. Retorna null si no es pot traduir (mai inventa). */
export async function translate(text: string, from: string, to = 'ca'): Promise<string | null> {
  if (!ainaReady() || from === to || !text.trim()) return null
  const src = LANG[from] ?? 'Spanish'
  const tgt = LANG[to] ?? 'Catalan'
  try {
    const out = await chat(
      [{ role: 'user', content: `Translate the following text from ${src} into ${tgt}.\n${src}: ${text} \n${tgt}: ` }],
      { model: env.models.salamandra, temperature: 0, maxTokens: 600 },
    )
    return out || null
  } catch { return null }
}

/** Decisió amb CatDecide: tria una de les opcions i en dona la probabilitat (0–1). Null si no respon bé. */
export async function decide(text: string, question: string, options: string[]): Promise<{ choice: string; p: number } | null> {
  if (!ainaReady()) return null
  try {
    const out = await chat([{ role: 'user', content: `Text: ${text}\nPregunta: ${question}\nOpcions: ${options.join('; ')}` }], { model: env.models.catdecide, temperature: 0, maxTokens: 120 })
    const m = out.match(/→\s*\*\*(.+?)\*\*\s*\(([\d.,]+)\s*%\)/)
    const choice = m && options.find((o) => o.toLowerCase() === m[1].trim().toLowerCase())
    return m && choice ? { choice, p: Number(m[2].replace(',', '.')) / 100 } : null
  } catch { return null }
}

export async function transcribe(file: Blob, filename: string): Promise<string> {
  if (!ainaReady()) throw new Error('AINA_API_KEY no configurada')
  const started = Date.now()
  const form = new FormData()
  form.append('model', env.models.whisper)
  form.append('language', 'ca')
  form.append('file', file, filename)
  const res = await fetch(`${env.ainaBase}/audio/transcriptions`, {
    method: 'POST', headers: { Authorization: `Bearer ${env.ainaKey}` }, body: form,
  })
  void metric(env.models.whisper, 'stt', started, res.status)
  if (!res.ok) throw new Error(`Transcripció: ${res.status}`)
  const json = (await res.json()) as { text?: string }
  return json.text ?? ''
}

export async function speak(text: string): Promise<Response> {
  if (!ainaReady()) throw new Error('AINA_API_KEY no configurada')
  const started = Date.now()
  const res = await post('/audio/speech', {
    model: env.models.matxa, input: text.slice(0, 3000), voice: process.env.AINA_TTS_VOICE ?? '0', response_format: 'mp3',
  })
  void metric(env.models.matxa, 'tts', started, res.status)
  if (!res.ok) throw new Error(`Síntesi de veu: ${res.status}`)
  return res
}

/** Comprova quins models exposa realment l'API (per al panell d'administració). */
export async function listModels(): Promise<string[] | null> {
  if (!ainaReady()) return null
  try {
    const res = await fetch(`${env.ainaBase}/models`, { headers: { Authorization: `Bearer ${env.ainaKey}` } })
    if (!res.ok) return null
    const json = (await res.json()) as { data?: { id: string }[] }
    return json.data?.map((m) => m.id) ?? null
  } catch { return null }
}
