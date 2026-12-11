import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { cx, reducedMotion, VERIFICATION, type FeedEvent } from '../lib/core'
import { useStore } from '../lib/store'

export const spring = { type: 'spring', stiffness: 420, damping: 36, mass: 0.9 } as const
export const soft = { type: 'spring', stiffness: 260, damping: 30 } as const

// ───────────────────────── Iconografia lineal pròpia (traç 1.5, graella 24)
const paths: Record<string, ReactNode> = {
  noticies: <><path d="M4 5h16M4 10h16M4 15h9M4 20h9" /><rect x="16" y="14.5" width="4" height="5.5" /></>,
  mapa: <><path d="M12 21s6.5-5.6 6.5-11A6.5 6.5 0 0 0 5.5 10c0 5.400 6.500 11 6.500 11Z" /><rect x="10.200" y="8.200" width="3.600" height="3.600" /></>,
  agent: <><path d="M4 5h16v11H11l-5 4v-4H4Z" /><path d="M8.500 10.500h7" /></>,
  flame: <path d="M12 3c.6 3.200 4.500 5 4.500 9.500a4.500 4.500 0 0 1-9 0c0-1.700.8-2.900 1.800-3.900.3 1.600 1 2.400 1.900 2.700C10.600 8.600 10.900 5.400 12 3Z" />,
  spark: <path d="M12 3v6M12 15v6M3 12h6M15 12h6M6 6l3 3M15 15l3 3M18 6l-3 3M9 15l-3 3" />,
  bookmark: <path d="M6.500 4h11v16.500l-5.500-4-5.500 4Z" />,
  share: <><path d="M12 15V3.500M7.500 8 12 3.500 16.500 8" /><path d="M5 12.500V20h14v-7.500" /></>,
  more: <><rect x="4.200" y="11" width="2" height="2" /><rect x="11" y="11" width="2" height="2" /><rect x="17.800" y="11" width="2" height="2" /></>,
  close: <path d="M5 5l14 14M19 5 5 19" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  back: <path d="M14.500 5 7.500 12l7 7" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  out: <path d="M8 16 18 6M10 6h8v8" />,
  open: <path d="M4 6h16v12H4zM4 10h16" />,
  archive: <><path d="M4 4.500h16v4H4zM5.500 8.500V20h13V8.500" /><path d="M9.500 12.500h5" /></>,
  user: <><rect x="8.500" y="4" width="7" height="7" /><path d="M4.500 20.500c0-4 3.400-6 7.500-6s7.500 2 7.500 6" /></>,
  bell: <><path d="M6 17V10.500a6 6 0 0 1 12 0V17l1.500 1.500h-15Z" /><path d="M10 21h4" /></>,
  sources: <path d="M4 5.500h16M4 12h16M4 18.500h16M8 3v5M15 9.500v5M10 16v5" />,
  listen: <><path d="M4 9.500v5h3.500l5 4v-13l-5 4Z" /><path d="M16 9c1.300 1.600 1.300 4.400 0 6M18.500 6.500c2.700 3 2.700 8 0 11" /></>,
  stop: <rect x="6.500" y="6.500" width="11" height="11" />,
  link: <><path d="M10 14a4 4 0 0 0 5.700 0l3-3A4 4 0 0 0 13 5.300l-1 1" /><path d="M14 10a4 4 0 0 0-5.700 0l-3 3A4 4 0 0 0 11 18.700l1-1" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  hide: <><path d="M3 12s3.500-6 9-6 9 6 9 6-3.500 6-9 6-9-6-9-6Z" /><path d="M4 4l16 16" /></>,
  flag: <path d="M6 21V4h12l-2.500 4.500L18 13H6" />,
  thumbUp: <path d="M8 20.500H4.500v-9H8Zm0-9 3.500-7c1.500 0 2.500 1 2.500 2.500V10h4.500c1 0 1.800.9 1.600 1.900l-1.300 7c-.2.900-.900 1.600-1.900 1.600H8" />,
  thumbDown: <path d="M8 3.500H4.500v9H8Zm0 9 3.500 7c1.500 0 2.500-1 2.500-2.500V14h4.500c1 0 1.800-.9 1.600-1.900l-1.300-7c-.2-.9-.900-1.600-1.900-1.600H8" />,
  search: <><rect x="4" y="4" width="12" height="12" /><path d="m16 16 4.500 4.500" /></>,
  send: <path d="M12 20V4.500M5.500 11 12 4.500l6.500 6.500" />,
  camera: <><path d="M3.500 7.500h4l1.500-2.500h6l1.500 2.500h4v11.500h-17z" /><circle cx="12" cy="13" r="3.500" /></>,
  image: <><rect x="3.500" y="4.500" width="17" height="15" /><path d="m3.500 16 5-5 4.500 4.500 3-3 4.500 4.500" /><circle cx="15.500" cy="9" r="1.250" /></>,
  doc: <><path d="M6.500 3.500h8l3 3v14h-11z" /><path d="M9 11h6M9 14.500h6" /></>,
  mic: <><rect x="9" y="3.500" width="6" height="10.500" rx="3" /><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3" /></>,
  clip: <path d="M19 11.500 12 18.500a4.500 4.500 0 0 1-6.400-6.400l7.500-7.500a3 3 0 0 1 4.300 4.300L10 16.300a1.500 1.500 0 0 1-2.100-2.100l6.600-6.600" />,
  copy: <><rect x="8" y="8" width="12" height="12" /><path d="M16 8V4H4v12h4" /></>,
  redo: <path d="M19.500 5v5.500H14M19 10.500A7.500 7.500 0 1 0 19.500 14" />,
  history: <><path d="M4.500 12A7.500 7.500 0 1 0 7 6.500L4.500 9" /><path d="M4.500 4.500V9H9M12 8v4.500l3 2" /></>,
  locate: <><rect x="8" y="8" width="8" height="8" /><path d="M12 2.500V8M12 16v5.500M2.500 12H8M16 12h5.500" /></>,
  check: <path d="m5 12.500 4.500 4.500L19 7.500" />,
  star: <path d="m12 3.500 2.600 5.600 6 .7-4.500 4.100 1.300 6-5.400-3.100-5.400 3.100 1.300-6L3.400 9.800l6-.7Z" />,
  trash: <path d="M4.500 6.500h15M9.500 6.500V4h5v2.500M6.500 6.500 7.500 20h9l1-13.500" />,
  folder: <path d="M3.500 6h6.500l2 2.500h8.500V19h-17Z" />,
  settings: <><rect x="9" y="9" width="6" height="6" /><path d="M12 2.500V6M12 18v3.500M2.500 12H6M18 12h3.500M5.300 5.300l2.500 2.500M16.200 16.200l2.500 2.500M18.700 5.300l-2.500 2.500M7.800 16.200l-2.500 2.500" /></>,
}
export type IconName = keyof typeof paths
export function Icon({ name, size = 20, fill, className }: { name: string; size?: number; fill?: boolean; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" strokeLinejoin="miter" className={className} aria-hidden>
      {paths[name]}
    </svg>
  )
}

export function IconButton({ icon, label, onClick, active, fill, size = 20, className }: { icon: string; label: string; onClick?: (e: React.MouseEvent) => void; active?: boolean; fill?: boolean; size?: number; className?: string }) {
  return (
    <motion.button type="button" aria-label={label} title={label} aria-pressed={active} whileTap={{ scale: 0.86 }} transition={spring}
      onClick={(e) => { e.stopPropagation(); onClick?.(e) }}
      className={cx('grid h-10 w-10 shrink-0 place-items-center', active ? 'text-accent' : 'text-fg', className)}>
      <Icon name={icon} size={size} fill={fill ?? active} />
    </motion.button>
  )
}

export function Button({ children, onClick, variant = 'solid', disabled, type = 'button', className }: { children: ReactNode; onClick?: () => void; variant?: 'solid' | 'line' | 'accent'; disabled?: boolean; type?: 'button' | 'submit'; className?: string }) {
  return (
    <motion.button type={type} disabled={disabled} onClick={onClick} whileTap={disabled ? undefined : { scale: 0.97 }} transition={spring}
      className={cx('flex h-12 items-center justify-center gap-2 px-5 text-[15px] font-bold tracking-tight disabled:opacity-40',
        variant === 'solid' && 'bg-fg text-bg', variant === 'line' && 'border border-fg', variant === 'accent' && 'bg-accent text-[#0e0e0c]', className)}>
      {children}
    </motion.button>
  )
}

/** Estat de verificació: quadrat indicador + text. Mai una puntuació. */
export function Status({ event, className }: { event: Pick<FeedEvent, 'verification_status' | 'espurnes_count'>; className?: string }) {
  const s = event.verification_status
  const n = event.espurnes_count
  return (
    <span className={cx('inline-flex flex-wrap items-center gap-x-4 gap-y-1.5', className)}>
      <span className={cx('label inline-flex items-center gap-1.5', s === 'pendent' ? 'text-muted' : 'text-fg')}>
        <span className={cx('h-1.5 w-1.5', s === 'pendent' ? 'border border-muted' : s === 'en_curs' ? 'animate-pulse bg-accent' : 'bg-fg')} />
        {VERIFICATION[s]}
      </span>
      {n > 0 && <span className="label num inline-flex items-center gap-1 text-accent"><Icon name="spark" size={13} />{n} {n === 1 ? 'Espurna' : 'Espurnes'}</span>}
    </span>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('skeleton', className)} />
}

/** Indicador de càrrega propi: tres barres que es propaguen. */
export function Loader({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 text-muted" role="status">
      <div className="flex h-4 items-end gap-[3px]">
        {[0, 1, 2].map((i) => (
          <motion.span key={i} className="w-[3px] bg-accent" animate={reducedMotion() ? { height: 10 } : { height: [4, 16, 4] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15, ease: 'easeInOut' }} />
        ))}
      </div>
      {label && <span className="label">{label}</span>}
    </div>
  )
}

/** Full inferior / panell lateral amb física natural i tancament per arrossegament. */
export function Sheet({ open, onClose, children, title, full, z = 60 }: { open: boolean; onClose: () => void; children: ReactNode; title?: string; full?: boolean; z?: number }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [open, onClose])
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 flex items-end justify-center md:items-stretch md:justify-end" style={{ zIndex: z }} initial="hidden" animate="show" exit="hidden">
          <motion.div className="absolute inset-0" style={{ background: 'var(--dim)' }} variants={{ hidden: { opacity: 0 }, show: { opacity: 1 } }} transition={{ duration: 0.2 }} onClick={onClose} />
          <motion.div role="dialog" aria-modal aria-label={title}
            className={cx('relative flex w-full flex-col bg-bg md:h-full md:max-h-none md:w-[440px] md:border-l md:border-line', full ? 'h-[calc(100%-env(safe-area-inset-top)-12px)]' : 'max-h-[88%]')}
            variants={{ hidden: { y: '100%', x: 0 }, show: { y: 0, x: 0 } }} transition={soft}
            drag="y" dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.5 }} dragListener={false}
            onDragEnd={(_, i) => { if (i.offset.y > 120 || i.velocity.y > 600) onClose() }}>
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-line pl-5 pr-2">
              <h2 className="text-[17px] font-bold tracking-tight">{title}</h2>
              <IconButton icon="close" label="Tanca" onClick={onClose} />
            </div>
            <div className="scroll flex-1 pb-safe">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts)
  return (
    <div className="pointer-events-none fixed inset-x-0 z-[90] flex flex-col items-center gap-2" style={{ bottom: 'calc(env(safe-area-inset-bottom) + 84px)' }} aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8 }} transition={spring}
            className="bg-fg px-4 py-2.5 text-[13px] font-bold text-bg">{t.text}</motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}

/** Aparició progressiva en entrar al viewport. */
export function Reveal({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  return (
    <motion.div className={className} initial={reducedMotion() ? false : { opacity: 0, y: 18 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '0px 0px -40px 0px' }} transition={{ ...soft, delay }}>
      {children}
    </motion.div>
  )
}

/**
 * Animació abstracta de Tallafocs: espurnes que es propaguen des de la base
 * i una línia de contenció que les atura. `active` accelera la propagació.
 */
export function Foc({ active, height = 120, progress = 0 }: { active: boolean; height?: number; progress?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const state = useRef({ active, progress })
  state.current = { active, progress }
  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    const dpr = Math.min(devicePixelRatio || 1, 2)
    let w = 0
    const resize = () => { w = canvas.clientWidth; canvas.width = w * dpr; canvas.height = height * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0) }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    type P = { x: number; y: number; vy: number; vx: number; life: number; size: number }
    const parts: P[] = []
    const still = reducedMotion()
    let raf = 0
    let line = 0
    const draw = () => {
      const { active: on, progress: pr } = state.current
      const fg = getComputedStyle(canvas).color
      ctx.clearRect(0, 0, w, height)
      // Línia de contenció: baixa a mesura que avança la investigació
      line += ((on ? 18 + pr * (height - 44) : height) - line) * 0.06
      const spawn = on ? 3 : 0.35
      for (let i = 0; i < spawn; i++) if (Math.random() < spawn) parts.push({ x: Math.random() * w, y: height, vy: 0.6 + Math.random() * (on ? 2.2 : 0.8), vx: (Math.random() - 0.5) * 0.5, life: 1, size: Math.random() < 0.15 ? 4 : 2 })
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i]
        p.y -= p.vy; p.x += p.vx; p.life -= 0.008
        if (p.y < line + 2) { p.life -= 0.12; p.y = line + 2 } // contenció
        if (p.life <= 0) { parts.splice(i, 1); continue }
        ctx.globalAlpha = Math.max(0, p.life)
        ctx.fillStyle = '#ff4a1c'
        ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size)
      }
      ctx.globalAlpha = 1
      if (on) { ctx.fillStyle = fg; ctx.fillRect(0, Math.round(line), w, 1) }
      if (!still) raf = requestAnimationFrame(draw)
    }
    draw()
    return () => { cancelAnimationFrame(raf); ro.disconnect() }
  }, [height])
  return <canvas ref={ref} className="block w-full text-fg" style={{ height }} aria-hidden />
}

const OUTLETS: Record<string, string> = {
  'nacio digital': 'naciodigital.cat', 'nacio': 'naciodigital.cat', 'diari ara': 'ara.cat', 'ara': 'ara.cat', 'el nacional': 'elnacional.cat', 'vilaweb': 'vilaweb.cat',
  '3cat': '3cat.cat', 'ccma': '3cat.cat', 'el punt avui': 'elpuntavui.cat', 'la vanguardia': 'lavanguardia.com', 'el periodico': 'elperiodico.cat', 'el pais': 'elpais.com',
  'rac1': 'rac1.cat', 'betevé': 'beteve.cat', 'beteve': 'beteve.cat', 'el mon': 'elmon.cat', 'el triangle': 'eltriangle.eu', 'acn': 'acn.cat', 'europa press': 'europapress.es',
  'eldiario.es': 'eldiario.es', 'viquipedia': 'ca.wikipedia.org', 'segre': 'segre.com', 'diari de girona': 'diaridegirona.cat', 'regio7': 'regio7.cat', 'el 9 nou': 'el9nou.cat',
}

/** Logotip (favicon) d'un mitjà; si no carrega, mostra la inicial. */
export function SourceLogo({ domain, url, name, size = 20, className }: { domain?: string; url?: string; name?: string; size?: number; className?: string }) {
  const [failed, setFailed] = useState(false)
  let host = domain ?? ''
  if (!host && url) { try { host = new URL(url).hostname } catch { /* sense domini */ } }
  host = host.replace(/^www\./, '')
  // Resultats de cercadors: el domini és el del cercador; es dedueix el del mitjà pel nom.
  if ((!host || host.includes('news.google.')) && name) {
    const key = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()
    host = OUTLETS[key] ?? (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(key) ? key : '')
  }
  const box = { width: size, height: size }
  if (!host || failed || host.includes('news.google.')) {
    return <span aria-hidden className={cx('grid shrink-0 place-items-center bg-surface text-[10px] font-bold uppercase text-muted', className)} style={box}>{(name ?? host ?? '?').trim().charAt(0) || '?'}</span>
  }
  return <img src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={cx('shrink-0 bg-white object-contain', className)} style={box} />
}
