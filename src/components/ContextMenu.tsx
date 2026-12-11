import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { catName, eventUrl, haptic, share, type FeedEvent } from '../lib/core'
import { hideEvent, isSaved, useBookmarks, useToggleBookmark } from '../lib/data'
import { listen } from '../lib/audio'
import { useStore } from '../lib/store'
import { Icon, Status, spring } from './ui'

type Item = { icon: string; label: string; run: () => void; accent?: boolean; sep?: boolean }

/** Menú contextual flotant (pulsació prolongada, clic dret, teclat o botó d'opcions). */
export default function ContextMenu() {
  const menu = useStore((s) => s.menu)
  return <AnimatePresence>{menu && <Menu key={menu.event.id} event={menu.event} rect={menu.rect} />}</AnimatePresence>
}

function Menu({ event, rect }: { event: FeedEvent; rect: DOMRect }) {
  const s = useStore.getState()
  const { data: bookmarks } = useBookmarks()
  const toggle = useToggleBookmark()
  const saved = isSaved(bookmarks, 'event', event.id)
  const list = useRef<HTMLDivElement>(null)
  const close = () => s.set({ menu: null })
  const act = (fn: () => void) => () => { haptic(); close(); fn() }
  const like = (key: 'moreLike' | 'lessLike') => {
    const cat = event.category_slug
    if (!cat) return
    const other = key === 'moreLike' ? 'lessLike' : 'moreLike'
    const st = useStore.getState()
    st.set({ [key]: [...new Set([...st[key], cat])], [other]: st[other].filter((c) => c !== cat), ...(key === 'moreLike' ? { interests: [...new Set([...st.interests, cat])] } : {}) })
    st.toast(key === 'moreLike' ? `Veuràs més ${catName(cat)}` : `Veuràs menys ${catName(cat)}`)
  }

  const items: Item[] = [
    { icon: 'open', label: 'Obre la notícia', run: act(() => s.openDetail(event.id, { preview: event })) },
    { icon: 'bookmark', label: saved ? 'Elimina de l’arxiu' : 'Guarda a l’arxiu', run: act(() => toggle('event', event.id)) },
    { icon: 'flame', label: event.tallafocs_version > 0 ? 'Consulta Tallafocs' : 'Activa Tallafocs', accent: true, sep: true, run: act(() => s.openDetail(event.id, { preview: event, focus: 'tallafocs' })) },
    ...(event.espurnes_count > 0 ? [{ icon: 'spark', label: `Consulta les ${event.espurnes_count} Espurnes`, run: act(() => s.openDetail(event.id, { preview: event, focus: 'espurnes' })) }] : []),
    { icon: 'agent', label: 'Pregunta a l’Agent', run: act(() => s.askAgent({ eventId: event.id, eventTitle: event.title })) },
    { icon: 'sources', label: 'Consulta les fonts originals', run: act(() => s.openDetail(event.id, { preview: event, focus: 'fonts' })) },
    ...(event.lat != null && event.lng != null ? [{ icon: 'mapa', label: 'Veure al mapa', run: act(() => s.set({ section: 'mapa', mapFocus: { lat: event.lat!, lng: event.lng!, id: event.id } })) }] : []),
    { icon: 'listen', label: 'Escolta la notícia', run: act(() => { void listen(`${event.title}. ${event.summary ?? ''}`) }) },
    { icon: 'share', label: 'Comparteix', sep: true, run: act(() => { void share(event.title, eventUrl(event.id)) }) },
    { icon: 'link', label: 'Copia l’enllaç', run: act(() => { void navigator.clipboard.writeText(eventUrl(event.id)).then(() => s.toast('Enllaç copiat'), () => s.toast('No s’ha pogut copiar l’enllaç')) }) },
    { icon: 'plus', label: 'Mostra més contingut similar', sep: true, run: act(() => like('moreLike')) },
    { icon: 'minus', label: 'Mostra menys contingut similar', run: act(() => like('lessLike')) },
    { icon: 'hide', label: 'Oculta la notícia', run: act(() => hideEvent(event.id)) },
    { icon: 'flag', label: 'Informa d’un error', sep: true, run: act(() => { if (s.needAuth()) s.set({ report: { kind: 'event', id: event.id, version: event.tallafocs_version, label: event.title } }) }) },
  ]

  // Geometria: la previsualització surt de la posició original i el menú s'hi ancora a sota.
  const vw = innerWidth
  const vh = innerHeight
  const width = Math.min(rect.width, 420, vw - 24)
  const left = Math.max(12, Math.min(rect.left + (rect.width - width) / 2, vw - width - 12))
  const previewH = 132
  const menuH = Math.min(items.length * 46 + 8, vh - previewH - 60)
  const top = Math.max(16, Math.min(rect.top, vh - previewH - menuH - 28))

  useEffect(() => {
    const first = list.current?.querySelector('button')
    first?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const buttons = [...(list.current?.querySelectorAll('button') ?? [])]
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
        buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  return (
    <motion.div className="fixed inset-0 z-[70]" initial="hidden" animate="show" exit="hidden">
      <motion.div className="absolute inset-0" style={{ background: 'var(--dim)' }} variants={{ hidden: { opacity: 0 }, show: { opacity: 1 } }} transition={{ duration: 0.18 }}
        onClick={close} onContextMenu={(e) => { e.preventDefault(); close() }} onTouchMove={close} />
      {/* Previsualització elevada */}
      <motion.div className="no-select absolute flex gap-3 overflow-hidden bg-bg p-3" style={{ left, width, height: previewH }}
        variants={{ hidden: { top: rect.top, scale: 0.96, opacity: 0 }, show: { top, scale: 1, opacity: 1 } }} transition={spring}
        onClick={() => { close(); s.openDetail(event.id, { preview: event }) }}>
        {event.image_url && <img src={event.image_url} alt="" className="h-full w-[104px] shrink-0 object-cover" draggable={false} />}
        <div className="flex min-w-0 flex-col justify-between">
          <div>
            <p className="label text-muted">{catName(event.category_slug)} / {event.independent_sources} fonts</p>
            <p className="headline mt-2 line-clamp-3 text-[17px]">{event.title}</p>
          </div>
          <Status event={event} />
        </div>
      </motion.div>
      {/* Accions */}
      <motion.div ref={list} role="menu" aria-label="Accions de la notícia" className="scroll absolute bg-bg py-1" style={{ left, width: Math.min(width, 320), top: top + previewH + 8, maxHeight: menuH, transformOrigin: 'top left' }}
        variants={{ hidden: { opacity: 0, scale: 0.9, y: -10 }, show: { opacity: 1, scale: 1, y: 0, transition: { ...spring, staggerChildren: 0.018, delayChildren: 0.04 } } }} transition={{ duration: 0.12 }}>
        {items.map((it) => (
          <motion.button key={it.label} role="menuitem" onClick={it.run} variants={{ hidden: { opacity: 0, x: -8 }, show: { opacity: 1, x: 0 } }}
            className={`flex h-[46px] w-full items-center justify-between gap-4 px-4 text-left text-[15px] outline-none hover:bg-surface focus-visible:bg-surface ${it.sep ? 'border-t border-line' : ''} ${it.accent ? 'font-bold text-accent' : ''}`}>
            <span className="truncate">{it.label}</span>
            <Icon name={it.icon} size={18} />
          </motion.button>
        ))}
      </motion.div>
    </motion.div>
  )
}
