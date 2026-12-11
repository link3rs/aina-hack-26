import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { cx, ESPURNA_KIND, haptic, NATURE, VERDICT, type Evidence, type SourceRef } from '../lib/core'
import { useStore } from '../lib/store'
import { Foc, Icon, Loader, SourceLogo, soft, spring } from './ui'

// ───────────────────────── Estat en viu d'una investigació (SSE)
export type LiveEvidence = { n: number; stance: Evidence['stance']; quote: string }
export type LiveClaim = { i: number; text: string; verdict?: string; explanation?: string; evidence?: LiveEvidence[] }
export type LiveEspurna = { kind: string; nature: string; claim_text: string; explanation: string; evidence: LiveEvidence[] }
export type Live = { steps: { id: string; label: string; status: string; detail?: string }[]; sources: SourceRef[]; claims: LiveClaim[]; espurnes: LiveEspurna[]; text: string }
export const emptyLive = (): Live => ({ steps: [], sources: [], claims: [], espurnes: [], text: '' })

export function reduceLive(l: Live, e: Record<string, any>): Live {
  switch (e.type) {
    case 'step': return { ...l, steps: [...l.steps.filter((s) => s.id !== e.id), { id: e.id, label: e.label, status: e.status, detail: e.detail }] }
    case 'source': return l.sources.some((s) => s.n === e.source.n) ? l : { ...l, sources: [...l.sources, e.source] }
    case 'claim': return { ...l, claims: [...l.claims, e.claim] }
    case 'verdict': return { ...l, claims: l.claims.map((c) => (c.i === e.claim.i ? e.claim : c)) }
    case 'espurna': return { ...l, espurnes: [...l.espurnes, e.espurna] }
    case 'token': return { ...l, text: l.text + e.text }
    default: return l
  }
}
export const resolve = (ev: LiveEvidence[] | undefined, sources: SourceRef[]): Evidence[] =>
  (ev ?? []).flatMap((e) => { const s = sources.find((x) => x.n === e.n); return s ? [{ url: s.url, title: s.title, source_name: s.source, quote: e.quote, stance: e.stance }] : [] })

const STEP_ORDER = ['gather', 'claims', 'search', 'contrast', 'context', 'report']

/** Visualització del progrés real de la investigació. */
export function ResearchLive({ live, running }: { live: Live; running: boolean }) {
    const steps = [...live.steps].sort((a, b) => STEP_ORDER.indexOf(a.id) - STEP_ORDER.indexOf(b.id))
  return (
    <div>
      <div>
        <ol className="space-y-2.5">
          <AnimatePresence initial={false}>
            {steps.map((s) => (
              <motion.li key={s.id} layout initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={soft} className="flex items-center gap-3 text-[14px]">
                <span className={cx('grid h-4 w-4 shrink-0 place-items-center', s.status === 'done' ? 'bg-fg text-bg' : 'border border-accent')}>
                  {s.status === 'done' ? <Icon name="check" size={11} /> : <span className="h-1.5 w-1.5 animate-pulse bg-accent" />}
                </span>
                <span className={s.status === 'done' ? 'text-muted' : 'font-bold'}>{s.label}</span>
                {s.detail && <span className="label num ml-auto text-muted">{s.detail}</span>}
              </motion.li>
            ))}
          </AnimatePresence>
        </ol>
        {running && !steps.length && <Loader label="Iniciant la investigació" />}
        {live.sources.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-1.5">
            <AnimatePresence initial={false}>
              {live.sources.slice(-14).map((s) => (
                <motion.span key={s.n} layout initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={spring} className="label inline-flex items-center gap-1.5 border border-line py-1 pl-1 pr-1.5 text-muted"><SourceLogo url={s.url} name={s.source} size={14} />{s.source}</motion.span>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>
    </div>
  )
}

function EvidenceList({ items }: { items: Evidence[] }) {
  if (!items.length) return <p className="mt-3 text-[13px] text-muted">Sense evidències enllaçades.</p>
  return (
    <ul className="mt-3 space-y-2.5">
      {items.map((e, i) => (
        <li key={i} className="border-l-2 pl-3" style={{ borderColor: e.stance === 'contradiu' ? 'var(--accent)' : e.stance === 'suport' ? 'var(--fg)' : 'var(--line)' }}>
          <p className="label flex items-center gap-1.5 text-muted"><SourceLogo url={e.url} name={e.source_name ?? undefined} size={14} />{e.stance === 'contradiu' ? 'Contradiu' : e.stance === 'suport' ? 'Dona suport' : 'Context'} / {e.source_name}</p>
          {e.quote && <p className="mt-1 text-[14px] leading-snug">«{e.quote}»</p>}
          {!e.url.startsWith('attachment:') && (
            <a href={e.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-[13px] underline underline-offset-4">{e.title ?? 'Obre la font'}<Icon name="out" size={12} /></a>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Espurna: punt conflictiu compacte, interactiu i expandible. */
export function EspurnaCard({ espurna, onReport, index = 0 }: { espurna: { id?: string; kind: string; nature: string; claim_text: string; explanation: string; evidence: Evidence[] }; onReport?: () => void; index?: number }) {
  const [open, setOpen] = useState(false)
  const falsa = espurna.nature === 'fals'
  return (
    <motion.div layout initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ ...soft, delay: index * 0.06 }} className={cx('border border-l-[3px] border-l-accent', falsa ? 'border-accent' : 'border-line')}>
      <button className="flex w-full items-start gap-3 p-4 text-left" aria-expanded={open} onClick={() => { haptic(); setOpen(!open) }}>
        <motion.span animate={{ rotate: open ? 45 : 0 }} transition={spring} className="mt-0.5 text-accent"><Icon name="spark" size={18} /></motion.span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className={cx('label px-1.5 py-1', falsa ? 'bg-accent text-[#0e0e0c]' : 'border border-fg')}>{NATURE[espurna.nature] ?? espurna.nature}</span>
            <span className="label text-muted">{ESPURNA_KIND[espurna.kind] ?? espurna.kind}</span>
          </span>
          <span className="mt-2.5 block text-[16px] font-bold leading-snug tracking-tight">«{espurna.claim_text}»</span>
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden">
            <div className="border-t border-line p-4">
              <p className="text-[15px] leading-snug">{espurna.explanation}</p>
              <EvidenceList items={espurna.evidence} />
              {onReport && <button className="label mt-4 inline-flex items-center gap-1.5 text-muted underline underline-offset-4" onClick={onReport}><Icon name="flag" size={12} />Informa d’un error o aporta evidències</button>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

export function ClaimRow({ claim }: { claim: { text: string; verdict?: string; explanation?: string | null; evidence: Evidence[] } }) {
  const [open, setOpen] = useState(false)
  const v = claim.verdict
  return (
    <motion.div layout className="border-b border-line">
      <button className="flex w-full items-start gap-3 py-3.5 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="mt-[7px] h-2 w-2 shrink-0" style={{ background: v === 'confirmada' ? 'var(--fg)' : v === 'refutada' ? 'var(--accent)' : 'var(--line)' }} />
        <span className="min-w-0 flex-1 text-[15px] leading-snug">{claim.text}</span>
        <span className={cx('label shrink-0 px-1.5 py-1', !v ? 'animate-pulse text-muted' : v === 'confirmada' ? 'bg-fg text-bg' : v === 'refutada' ? 'bg-accent text-[#0e0e0c]' : 'border border-fg')}>{v ? VERDICT[v] ?? v : 'Contrastant'}</span>
      </button>
      <AnimatePresence initial={false}>
        {open && claim.explanation && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden">
            <div className="pb-4"><p className="text-[14px] leading-snug text-muted">{claim.explanation}</p><EvidenceList items={claim.evidence} /></div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

/** Resultat estructurat (afirmacions + Espurnes), tant en viu com desat. */
export function ResearchResult({ claims, espurnes, onReportEspurna }: {
  claims: { text: string; verdict?: string; explanation?: string | null; evidence: Evidence[] }[]
  espurnes: { id?: string; kind: string; nature: string; claim_text: string; explanation: string; evidence: Evidence[] }[]
  onReportEspurna?: (e: { id?: string; claim_text: string }) => void
}) {
  const needAuth = useStore((s) => s.needAuth)
  return (
    <>
      {espurnes.length > 0 && (
        <div id="espurnes" className="mt-6">
          <h4 className="label mb-3 flex items-center gap-1.5 text-accent"><Icon name="spark" size={13} />{espurnes.length} {espurnes.length === 1 ? 'Espurna' : 'Espurnes'}</h4>
          <div className="space-y-2.5">{espurnes.map((e, i) => <EspurnaCard key={e.id ?? i} espurna={e} index={i} onReport={onReportEspurna && (() => needAuth() && onReportEspurna(e))} />)}</div>
        </div>
      )}
      {claims.length > 0 && (
        <div className="mt-6">
          <h4 className="label mb-1 text-muted">Afirmacions contrastades</h4>
          {claims.map((c, i) => <ClaimRow key={i} claim={c} />)}
        </div>
      )}
    </>
  )
}
