import { createClient } from '@supabase/supabase-js'
import { QueryClient } from '@tanstack/react-query'

export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'vdp-auth' },
})

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, gcTime: 30 * 60_000, retry: 1, refetchOnWindowFocus: false } },
})

// ───────────────────────── Tipus
export type FeedEvent = {
  id: string; title: string; summary: string | null; summary_model: string | null
  image_url: string | null; image_credit: string | null; category_slug: string | null
  status: string; verification_status: 'pendent' | 'en_curs' | 'sense_espurnes' | 'amb_espurnes' | 'no_concloent'
  independent_sources: number; article_count: number; espurnes_count: number; tallafocs_version: number; is_positive?: boolean
  first_seen_at: string; last_updated_at: string; published_at: string | null
  location_name: string | null; location_region: string | null; location_precision: string | null
  lat: number | null; lng: number | null
}
export type Article = {
  id: string; url: string; title: string; description: string | null; language: string
  origin_agency: string | null; published_at: string; sources: { name: string; domain: string; owner_group: string }
}
export type Evidence = { id?: string; url: string; title: string | null; source_name: string | null; quote: string | null; stance: 'suport' | 'contradiu' | 'context' }
export type Claim = { id: string; text: string; verdict: string; explanation: string | null; position: number; evidence: Evidence[] }
export type Espurna = { id: string; kind: string; nature: 'fals' | 'no_confirmat' | 'discrepancia' | 'opinio'; claim_text: string; explanation: string; evidence: Evidence[] }
export type Tallafocs = {
  id: string; version: number; status: string; conclusion: string | null; model: string | null
  created_at: string; completed_at: string | null; sources_consulted: SourceRef[]; claims: Claim[]; espurnes: Espurna[]
}
export type SourceRef = { n: number; url: string; title: string; source: string; kind: string; snippet?: string }
export type Revision = { id: string; kind: string; note: string; created_at: string }
export type ReportTarget = { kind: 'event' | 'tallafocs' | 'espurna' | 'message' | 'app'; id?: string; version?: number; label: string }

// ───────────────────────── Vocabulari
export const CATEGORIES: [string, string][] = [
  ['politica', 'Política'], ['societat', 'Societat'], ['economia', 'Economia'], ['internacional', 'Internacional'],
  ['cultura', 'Cultura'], ['esports', 'Esports'], ['ciencia', 'Ciència i tecnologia'], ['medi-ambient', 'Medi ambient'],
  ['salut', 'Salut'], ['successos', 'Successos'],
]
/** Categoria transversal: bones notícies, decidides per CatDecide. */
export const POSITIVES: [string, string] = ['positives', 'Positives :)']
export const catName = (slug: string | null) => CATEGORIES.find(([s]) => s === slug)?.[1] ?? 'Actualitat'

export const VERIFICATION: Record<FeedEvent['verification_status'], string> = {
  pendent: 'Sense verificar',
  en_curs: 'Tallafocs en curs',
  sense_espurnes: 'Verificada',
  amb_espurnes: 'Verificada',
  no_concloent: 'Verificació no concloent',
}
export const VERDICT: Record<string, string> = {
  confirmada: 'Confirmada', refutada: 'Refutada', no_confirmada: 'No confirmada',
  discrepancia: 'Discrepància', descontextualitzada: 'Descontextualitzada', opinio: 'Opinió',
}
export const ESPURNA_KIND: Record<string, string> = {
  contradiccio: 'Contradicció entre fonts', refutada: 'Afirmació refutada', dada_incorrecta: 'Dada incorrecta o desactualitzada',
  descontextualitzada: 'Informació descontextualitzada', omissio: 'Omissió rellevant', sense_evidencia: 'Sense evidència suficient',
  titular: 'Titular que no es correspon',
}
export const NATURE: Record<string, string> = { fals: 'Informació falsa', no_confirmat: 'No confirmat', discrepancia: 'Discrepància', opinio: 'Opinió' }
export const REPORT_TYPES: [string, string][] = [
  ['incorrecta', 'Informació incorrecta'], ['font_poc_fiable', 'Font poc fiable'], ['error_verificacio', 'Error de verificació'],
  ['desactualitzada', 'Informació desactualitzada'], ['falta_context', 'Falta de context'], ['traduccio', 'Traducció incorrecta'],
  ['ubicacio', 'Ubicació geogràfica incorrecta'], ['duplicada', 'Notícia duplicada'], ['inadequat', 'Contingut inadequat'],
  ['tecnic', 'Problema tècnic'], ['altres', 'Altres'],
]
export const REPORT_STATUS: Record<string, string> = { rebut: 'Rebut', pendent: 'Pendent de revisió', en_revisio: 'En revisió', resolt: 'Resolt', descartat: 'Descartat' }
export const PRECISION: Record<string, string> = { exacta: '', municipi: '', comarca: 'Ubicació aproximada (comarca)', regio: 'Ubicació aproximada (regió)', pais: 'Ubicació aproximada (país)' }

// ───────────────────────── Format
const rtf = new Intl.RelativeTimeFormat('ca', { numeric: 'auto' })
export function ago(iso: string) {
  const s = (Date.parse(iso) - Date.now()) / 1000
  const a = Math.abs(s)
  if (a < 3600) return rtf.format(Math.round(s / 60), 'minute')
  if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour')
  if (a < 7 * 86400) return rtf.format(Math.round(s / 86400), 'day')
  return new Date(iso).toLocaleDateString('ca', { day: 'numeric', month: 'short' })
}
export const fullDate = (iso: string) => new Date(iso).toLocaleString('ca', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
export const today = () => new Date().toLocaleDateString('ca', { weekday: 'long', day: 'numeric', month: 'long' })
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

// ───────────────────────── Hàptica
let hapticLabel: HTMLLabelElement | null = null
/** Vibració a Android; a iOS 17.4+ s'aprofita el clic hàptic del control «switch». */
export function haptic(kind: 'light' | 'medium' = 'light') {
  try {
    if (navigator.vibrate) { navigator.vibrate(kind === 'medium' ? 14 : 7); return }
    if (!hapticLabel) {
      hapticLabel = document.createElement('label')
      hapticLabel.setAttribute('aria-hidden', 'true')
      hapticLabel.style.cssText = 'position:fixed;left:-99px;top:0;opacity:0;pointer-events:none'
      const input = document.createElement('input')
      input.type = 'checkbox'
      input.setAttribute('switch', '')
      hapticLabel.appendChild(input)
      document.body.appendChild(hapticLabel)
    }
    hapticLabel.click()
  } catch { /* sense suport */ }
}

// ───────────────────────── API pròpia
export async function token() {
  return (await supabase.auth.getSession()).data.session?.access_token
}
export async function api(path: string, init: RequestInit = {}) {
  const t = await token()
  return fetch(path, { ...init, headers: { ...(init.headers ?? {}), ...(t ? { Authorization: `Bearer ${t}` } : {}) } })
}
/** POST amb resposta SSE: crida `on` per cada esdeveniment JSON. */
export async function stream(path: string, body: unknown, on: (e: Record<string, any>) => void, signal?: AbortSignal) {
  const res = await api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })
  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.error ?? `Error ${res.status}`)
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let i: number
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i)
      buf = buf.slice(i + 2)
      const data = chunk.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('')
      if (data) try { on(JSON.parse(data)) } catch { /* fragment no JSON */ }
    }
  }
}

export async function share(title: string, url: string) {
  haptic()
  if (navigator.share) { try { await navigator.share({ title, url }) } catch { /* cancel·lat */ } return 'shared' }
  await navigator.clipboard.writeText(url)
  return 'copied'
}
export const eventUrl = (id: string) => `${location.origin}/?n=${id}`
