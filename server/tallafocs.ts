// Tallafocs: investigació transparent i estructurada d'afirmacions.
import { db, env } from './db'
import { ainaReady, chatJson, chatStream } from './aina'
import { notifySavers } from './ingest'
import { SourceBook, keywords, searchNews, searchWiki, type Source } from './search'

export type Verdict = 'confirmada' | 'refutada' | 'no_confirmada' | 'discrepancia' | 'descontextualitzada' | 'opinio'
export type Evidence = { n: number; stance: 'suport' | 'contradiu' | 'context'; quote: string }
export type Claim = { i: number; text: string; verdict?: Verdict; explanation?: string; evidence?: Evidence[] }
export type Espurna = { kind: string; nature: 'fals' | 'no_confirmat' | 'discrepancia' | 'opinio'; claim_text: string; explanation: string; claim?: number; evidence: Evidence[] }
export type TfEvent =
  | { type: 'step'; id: string; label: string; status: 'running' | 'done'; detail?: string }
  | { type: 'source'; source: Source }
  | { type: 'claim'; claim: Claim }
  | { type: 'verdict'; claim: Claim }
  | { type: 'espurna'; espurna: Espurna }
  | { type: 'token'; text: string }
export type Emit = (e: TfEvent) => void
export type Investigation = { claims: Claim[]; espurnes: Espurna[]; sources: Source[]; conclusion: string; steps: TfEvent[] }

const SYSTEM = `Ets Tallafocs, el sistema de verificació de Punt i Coma. Treballes en català, amb rigor i sense opinions.
Regles: només pots basar-te en les fonts numerades que se't donen. No inventis dades, citacions ni fonts. Si l'evidència no és suficient, digues-ho: "no confirmada" no vol dir "falsa". Distingeix fets d'opinions.`

const VERDICTS: Verdict[] = ['confirmada', 'refutada', 'no_confirmada', 'discrepancia', 'descontextualitzada', 'opinio']
const TO_ESPURNA: Partial<Record<Verdict, Pick<Espurna, 'kind' | 'nature'>>> = {
  refutada: { kind: 'refutada', nature: 'fals' },
  discrepancia: { kind: 'contradiccio', nature: 'discrepancia' },
  descontextualitzada: { kind: 'descontextualitzada', nature: 'discrepancia' },
}
const EXTRA_KINDS = ['titular', 'omissio', 'dada_incorrecta', 'contradiccio', 'descontextualitzada']

const fmt = (sources: Source[], max = 420) => sources.map((s) => `[${s.n}] ${s.source} — ${s.title}${s.snippet && s.snippet !== s.title ? `: ${s.snippet.slice(0, max)}` : ''}`).join('\n')

function cleanEvidence(raw: unknown, valid: Set<number>): Evidence[] {
  if (!Array.isArray(raw)) return []
  return raw.map((e) => {
    const o = e as Record<string, unknown>
    const stance = String(o.posicio ?? o.stance ?? 'context')
    return { n: Number(o.font ?? o.n), stance: (stance === 'suport' || stance === 'contradiu' ? stance : 'context') as Evidence['stance'], quote: String(o.cita ?? o.quote ?? '').slice(0, 400) }
  }).filter((e) => valid.has(e.n)).slice(0, 5)
}

export async function investigate(subject: string, corpus: SourceBook, emit: Emit, signal?: AbortSignal): Promise<Investigation> {
  if (!ainaReady()) throw new Error('Els models AINA no estan configurats al servidor: Tallafocs no pot investigar sense ALIA.')
  const steps: TfEvent[] = []
  const send: Emit = (e) => { if (e.type !== 'token') steps.push(e); emit(e) }
  const opts = { model: env.models.alia, signal }

  // 1. Extracció d'afirmacions verificables
  send({ type: 'step', id: 'claims', label: 'Extraient afirmacions verificables', status: 'running' })
  const raw = await chatJson<{ afirmacions?: string[] }>([
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `Text a verificar:\n${subject.slice(0, 2500)}\n\nFonts inicials:\n${fmt(corpus.list.slice(0, 8))}\n\nExtreu entre 2 i 4 afirmacions factuals concretes i comprovables (xifres, fets, declaracions atribuïdes, dates), les més importants de la notícia. No incloguis opinions, valoracions ni detalls secundaris o obvis.\nRetorna NOMÉS JSON: {"afirmacions": ["..."]}` },
  ], { ...opts, maxTokens: 500 })
  const claims: Claim[] = (raw?.afirmacions ?? []).filter((t) => typeof t === 'string' && t.trim()).slice(0, 4).map((text, i) => ({ i: i + 1, text: text.trim() }))
  if (!claims.length) throw new Error('No s\'han pogut extreure afirmacions verificables d\'aquest contingut.')
  claims.forEach((claim) => send({ type: 'claim', claim }))
  send({ type: 'step', id: 'claims', label: 'Afirmacions extretes', status: 'done', detail: `${claims.length} afirmacions` })

  // 2. Cerca de fonts independents i documentació
  send({ type: 'step', id: 'search', label: 'Cercant fonts independents', status: 'running' })
  const perClaim = new Map<number, Source[]>()
  await Promise.all(claims.map(async (claim) => {
    const q = keywords(claim.text)
    const [ca, es, wiki] = await Promise.all([searchNews(q, 'ca', 5), searchNews(q, 'es', 3), searchWiki(keywords(claim.text, 5), 1)])
    perClaim.set(claim.i, corpus.add([...ca, ...es, ...wiki], (source) => send({ type: 'source', source })))
  }))
  send({ type: 'step', id: 'search', label: 'Fonts consultades', status: 'done', detail: `${corpus.list.length} fonts` })

  // 3. Contrast de cada afirmació amb les evidències
  send({ type: 'step', id: 'contrast', label: 'Contrastant evidències', status: 'running' })
  const espurnes: Espurna[] = []
  const initial = corpus.list.filter((s) => s.kind === 'article' || s.kind === 'document').slice(0, 8)
  const contrastOne = async (claim: Claim) => {
    const pool = [...new Map([...initial, ...(perClaim.get(claim.i) ?? [])].map((s) => [s.n, s])).values()].slice(0, 14)
    const valid = new Set(pool.map((s) => s.n))
    const out = await chatJson<{ veredicte?: string; explicacio?: string; evidencies?: unknown }>([
      { role: 'system', content: SYSTEM },
      { role: 'user', content: `Afirmació: "${claim.text}"\n\nFonts disponibles:\n${fmt(pool)}\n\nContrasta l'afirmació NOMÉS amb aquestes fonts. Les fonts són mitjans que cobreixen el fet: els seus titulars i textos compten com a evidència. Veredictes possibles:\n- confirmada: dues o més fonts de mitjans diferents la sostenen (encara que sigui amb altres paraules) i cap la contradiu\n- refutada: les fonts la contradiuen amb evidència\n- no_confirmada: només la sosté una font, o cap\n- discrepancia: les fonts donen versions o xifres diferents\n- descontextualitzada: és certa però li falta context essencial\n- opinio: és una valoració, no un fet comprovable\n\nRetorna NOMÉS JSON: {"veredicte": "...", "explicacio": "2-3 frases que citin les fonts amb [n]", "evidencies": [{"font": n, "posicio": "suport|contradiu|context", "cita": "fragment literal breu de la font"}]}` },
    ], { ...opts, maxTokens: 700 })
    claim.verdict = VERDICTS.includes(out?.veredicte as Verdict) ? (out!.veredicte as Verdict) : 'no_confirmada'
    claim.explanation = out?.explicacio?.trim() || 'El model no ha pogut contrastar aquesta afirmació amb les fonts disponibles.'
    claim.evidence = cleanEvidence(out?.evidencies, valid)
    send({ type: 'verdict', claim })
    const map = TO_ESPURNA[claim.verdict]
    if (map) {
      const espurna: Espurna = { ...map, claim_text: claim.text, explanation: claim.explanation, claim: claim.i, evidence: claim.evidence }
      espurnes.push(espurna)
      send({ type: 'espurna', espurna })
    }
  }

  // 4. Titular, omissions i dades desactualitzades (en paral·lel amb el contrast)
  send({ type: 'step', id: 'context', label: 'Revisant titular, omissions i context', status: 'running' })
  const valid = new Set(corpus.list.map((s) => s.n))
  const extraP = chatJson<{ espurnes?: { tipus?: string; afirmacio?: string; explicacio?: string; evidencies?: unknown }[] }>([
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `Contingut analitzat:\n${subject.slice(0, 1800)}\n\nFonts:\n${fmt(corpus.list.slice(0, 16), 300)}\n\nDetecta, NOMÉS si les fonts ho demostren: titulars que no es corresponen amb el contingut (titular), omissions rellevants (omissio), dades incorrectes o desactualitzades (dada_incorrecta), contradiccions entre fonts (contradiccio). Si no n'hi ha cap, retorna una llista buida.\nRetorna NOMÉS JSON: {"espurnes": [{"tipus": "...", "afirmacio": "...", "explicacio": "...", "evidencies": [{"font": n, "posicio": "suport|contradiu|context", "cita": "..."}]}]}` },
  ], { ...opts, maxTokens: 700 }).catch(() => null)
  await Promise.all(claims.map(contrastOne))
  espurnes.sort((a, b) => (a.claim ?? 0) - (b.claim ?? 0))
  send({ type: 'step', id: 'contrast', label: 'Evidències contrastades', status: 'done' })
  const extra = await extraP
  for (const e of (extra?.espurnes ?? []).slice(0, 2)) {
    if (!e.afirmacio || !e.explicacio || !EXTRA_KINDS.includes(e.tipus ?? '')) continue
    const evidence = cleanEvidence(e.evidencies, valid)
    if (!evidence.length) continue // sense evidència enllaçada no és una Espurna
    const espurna: Espurna = { kind: e.tipus!, nature: e.tipus === 'dada_incorrecta' ? 'fals' : 'discrepancia', claim_text: e.afirmacio, explanation: e.explicacio, evidence }
    espurnes.push(espurna)
    send({ type: 'espurna', espurna })
  }
  send({ type: 'step', id: 'context', label: 'Context revisat', status: 'done', detail: `${espurnes.length} Espurnes` })

  // 5. Informe
  send({ type: 'step', id: 'report', label: 'Redactant l\'informe', status: 'running' })
  let conclusion = ''
  const digest = claims.map((c) => `- "${c.text}" → ${c.verdict}: ${c.explanation}`).join('\n')
  for await (const t of chatStream([
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `Resultats de la investigació:\n${digest}\n\nEscriu la conclusió de l'informe en 2 o 3 frases curtes (màxim 60 paraules): què queda confirmat i què no. No donis cap puntuació ni percentatge de veracitat. No diguis al lector què ha de pensar.` },
  ], { ...opts, maxTokens: 400 })) { conclusion += t; emit({ type: 'token', text: t }) }
  send({ type: 'step', id: 'report', label: 'Informe completat', status: 'done' })

  return { claims, espurnes, sources: corpus.list, conclusion: conclusion.trim(), steps }
}

/** Verifica una notícia indexada i desa una nova versió de l'informe. */
export async function runEventTallafocs(eventId: string, trigger: string, emit: Emit, signal?: AbortSignal) {
  const c = await db()
  const { data: ev } = await c.from('events').select('*').eq('id', eventId).single()
  if (!ev) throw new Error('Notícia no trobada')
  const { data: links } = await c.from('event_articles').select('articles(url,title,description,content,published_at,sources(name))').eq('event_id', eventId)
  const book = new SourceBook()
  book.add((links ?? []).map((l) => {
    const a = l.articles as unknown as { url: string; title: string; description: string | null; content: string | null; published_at: string; sources: { name: string } }
    return { url: a.url, title: a.title, source: a.sources?.name ?? 'Font', snippet: (a.content || a.description || a.title).slice(0, 900), kind: 'article' as const, published_at: a.published_at }
  }))
  book.list.forEach((source) => emit({ type: 'source', source }))

  const version = (ev.tallafocs_version ?? 0) + 1
  const previous = ev.verification_status
  const { data: tf, error } = await c.from('tallafocs').insert({ event_id: eventId, version, trigger, model: env.models.alia }).select('id').single()
  if (error || !tf) throw new Error(error?.message ?? 'No s\'ha pogut crear l\'informe')
  await c.from('events').update({ verification_status: 'en_curs' }).eq('id', eventId)

  try {
    const subject = `${ev.title}\n${ev.summary ?? ''}\n${book.list.slice(0, 5).map((s) => s.snippet).join('\n')}`
    const r = await investigate(subject, book, emit, signal)
    const { data: claimRows } = await c.from('claims').insert(r.claims.map((cl) => ({
      tallafocs_id: tf.id, event_id: eventId, text: cl.text, verdict: cl.verdict, explanation: cl.explanation, position: cl.i,
    }))).select('id,position')
    const claimId = new Map((claimRows ?? []).map((x) => [x.position as number, x.id as string]))
    const byN = new Map(r.sources.map((s) => [s.n, s]))
    const evRow = (e: Evidence, ids: { claim_id?: string; espurna_id?: string }) => {
      const s = byN.get(e.n)!
      return { ...ids, url: s.url, title: s.title, source_name: s.source, quote: e.quote || null, stance: e.stance }
    }
    const evidence = r.claims.flatMap((cl) => (cl.evidence ?? []).map((e) => evRow(e, { claim_id: claimId.get(cl.i) })))
    for (const esp of r.espurnes) {
      const { data: row } = await c.from('espurnes').insert({
        tallafocs_id: tf.id, event_id: eventId, claim_id: esp.claim ? claimId.get(esp.claim) ?? null : null,
        kind: esp.kind, nature: esp.nature, claim_text: esp.claim_text, explanation: esp.explanation,
      }).select('id').single()
      if (row) evidence.push(...esp.evidence.map((e) => evRow(e, { espurna_id: row.id })))
    }
    if (evidence.length) await c.from('evidence').insert(evidence)

    const confirmed = r.claims.filter((cl) => cl.verdict === 'confirmada').length
    const status = r.espurnes.length ? 'amb_espurnes' : confirmed * 2 >= r.claims.length ? 'sense_espurnes' : 'no_concloent'
    await c.from('tallafocs').update({ status: 'completat', conclusion: r.conclusion, steps: r.steps, sources_consulted: r.sources, completed_at: new Date().toISOString() }).eq('id', tf.id)
    await c.from('events').update({ verification_status: status, espurnes_count: r.espurnes.length, tallafocs_version: version }).eq('id', eventId)
    await c.from('revisions').insert({ event_id: eventId, kind: 'verificacio', note: `Tallafocs v${version}: ${r.claims.length} afirmacions contrastades amb ${r.sources.length} fonts, ${r.espurnes.length} Espurnes.` })
    await notifySavers(eventId, r.espurnes.length ? 'new_espurnes' : 'tallafocs_done', r.espurnes.length ? `${r.espurnes.length} Espurnes detectades` : 'Investigació Tallafocs completada', ev.title)
    return { id: tf.id as string, version, ...r }
  } catch (e) {
    await c.from('tallafocs').update({ status: 'error', conclusion: String((e as Error).message).slice(0, 400), completed_at: new Date().toISOString() }).eq('id', tf.id)
    await c.from('events').update({ verification_status: previous }).eq('id', eventId)
    throw e
  }
}
