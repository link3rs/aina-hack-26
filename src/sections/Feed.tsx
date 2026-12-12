import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useMotionValue, useTransform, animate } from 'motion/react'
import { ago, catName, CATEGORIES, cx, haptic, POSITIVES, today, type FeedEvent } from '../lib/core'
import { isSaved, useBookmarks, useFeed, useHidden, useToggleBookmark } from '../lib/data'
import { useStore } from '../lib/store'
import { Icon, IconButton, Loader, Reveal, Skeleton, Status, soft, spring } from '../components/ui'

const SUBTITLES: Record<string, string> = {
  positives: 'Avenços, èxits i fets esperançadors. Les tria el model CatDecide.',
  tot: 'Només notícies publicades per tres fonts independents o més.',
  'per-a-tu': 'L’actualitat dels temes que has triat.',
  politica: 'Govern, Parlament, partits i institucions.',
  societat: 'Educació, habitatge, drets i vida quotidiana.',
  economia: 'Empreses, treball, preus i comptes públics.',
  internacional: 'El que passa al món, contrastat.',
  cultura: 'Llengua, llibres, música, cinema i escena.',
  esports: 'Competicions, clubs i protagonistes.',
  ciencia: 'Recerca, tecnologia i innovació.',
  'medi-ambient': 'Clima, energia, territori i biodiversitat.',
  salut: 'Sistema sanitari, recerca mèdica i benestar.',
  successos: 'Seguretat, emergències i tribunals.',
}

/** Pulsació prolongada que no interfereix amb l'scroll: es cancel·la en moure el dit. */
function usePress(onTap: () => void, onLong: (rect: DOMRect) => void) {
  const [pressed, setPressed] = useState(false)
  const t = useRef<number>(0)
  const start = useRef<{ x: number; y: number } | null>(null)
  const fired = useRef(false)
  const clear = () => { clearTimeout(t.current); start.current = null; setPressed(false) }
  return {
    pressed,
    handlers: {
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (e.button !== 0) return
        const el = e.currentTarget
        fired.current = false
        start.current = { x: e.clientX, y: e.clientY }
        setPressed(true)
        t.current = window.setTimeout(() => { fired.current = true; setPressed(false); haptic('medium'); onLong(el.getBoundingClientRect()) }, 430)
      },
      onPointerMove: (e: React.PointerEvent) => {
        if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 9) clear()
      },
      onPointerUp: clear,
      onPointerCancel: clear,
      onPointerLeave: clear,
      onClick: (e: React.MouseEvent) => { if (fired.current) { e.preventDefault(); fired.current = false; return } onTap() },
      onContextMenu: (e: React.MouseEvent<HTMLElement>) => { e.preventDefault(); clear(); fired.current = false; onLong(e.currentTarget.getBoundingClientRect()) },
      onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
        if (e.key === 'Enter') onTap()
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); onLong(e.currentTarget.getBoundingClientRect()) }
      },
    },
  }
}

export function Meta({ event, className }: { event: FeedEvent; className?: string }) {
  return (
    <div className={cx('label flex flex-wrap items-center gap-x-2 gap-y-1 text-muted', className)}>
      <span className="text-fg">{catName(event.category_slug)}</span>
      {event.location_name && <><span>/</span><span>{event.location_name}</span></>}
      <span>/</span><time dateTime={event.last_updated_at}>{ago(event.last_updated_at)}</time>
    </div>
  )
}

export function Facts({ event }: { event: FeedEvent }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
      <span className="label num text-fg"><b className="text-[13px]">{event.independent_sources}</b> fonts independents</span>
      <Status event={event} />
    </div>
  )
}

function Picture({ event, className, eager }: { event: FeedEvent; className?: string; eager?: boolean }) {
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading')
  if (!event.image_url || state === 'error') return null
  return (
    <div className={cx('relative overflow-hidden bg-surface', className)}>
      <img src={event.image_url} alt="" loading={eager ? 'eager' : 'lazy'} fetchPriority={eager ? 'high' : 'auto'} decoding="async" draggable={false}
        onLoad={() => setState('ok')} onError={() => setState('error')}
        className={cx('h-full w-full object-cover transition-opacity duration-300', state === 'ok' ? 'opacity-100' : 'opacity-0')} />
    </div>
  )
}

const Card = memo(function Card({ event, index, saved }: { event: FeedEvent; index: number; saved: boolean }) {
  const openDetail = useStore((s) => s.openDetail)
  const set = useStore((s) => s.set)
  const active = useStore((s) => s.menu?.event.id === event.id)
  const toggle = useToggleBookmark()
  const openMenu = (rect: DOMRect) => set({ menu: { event, rect } })
  const { pressed, handlers } = usePress(() => openDetail(event.id, { preview: event }), openMenu)
  const ref = useRef<HTMLElement>(null)
  const variant = index === 0 ? 'hero' : index % 5 === 3 ? 'wide' : 'compact'

  const Wrap = index < 3 ? Fragment : Reveal
  return (
    <Wrap>
      <motion.article ref={ref} tabIndex={0} role="link" aria-label={event.title} {...handlers}
        animate={{ scale: pressed ? 0.975 : 1, opacity: active ? 0 : 1 }} transition={spring}
        className="no-select relative cursor-pointer border-b border-line px-5 py-6 outline-offset-[-2px] md:px-0">
        {variant !== 'compact' && <Picture event={event} eager={index === 0} className={cx('-mx-5 mb-5 md:mx-0', variant === 'hero' ? 'aspect-[4/3] md:aspect-[16/9]' : 'aspect-[16/9]')} />}
        <div className="flex gap-4">
          {variant === 'compact' && <span className="num w-7 shrink-0 pt-0.5 text-[13px] font-bold text-muted">{String(index + 1).padStart(2, '0')}</span>}
          <div className="min-w-0 flex-1">
            <Meta event={event} />
            <h2 className={cx('headline mt-3', variant === 'hero' ? 'text-[34px] md:text-[52px]' : variant === 'wide' ? 'text-[28px] md:text-[36px]' : 'text-[21px] md:text-[26px]')}>{event.title}</h2>
            {event.summary && variant !== 'compact' && <p className="mt-3 line-clamp-3 max-w-[62ch] text-[15px] leading-snug text-muted">{event.summary}</p>}
          </div>
          {variant === 'compact' && <Picture event={event} className="h-[76px] w-[76px] shrink-0 md:h-24 md:w-36" />}
        </div>
        <div className={cx('mt-4 flex items-center justify-between gap-2', variant === 'compact' && 'pl-11')}>
          <Facts event={event} />
          <div className="-mr-2.5 flex shrink-0" onPointerDown={(e) => e.stopPropagation()}>
            <IconButton icon="bookmark" label={saved ? 'Elimina de l’arxiu' : 'Guarda'} active={saved} onClick={() => toggle('event', event.id)} />
            <IconButton icon="more" label="Opcions de la notícia" onClick={() => ref.current && openMenu(ref.current.getBoundingClientRect())} />
          </div>
        </div>
      </motion.article>
    </Wrap>
  )
})

function CardSkeleton({ hero }: { hero?: boolean }) {
  return (
    <div className="border-b border-line px-5 py-6 md:px-0">
      {hero && <Skeleton className="-mx-5 mb-5 aspect-[4/3] md:mx-0 md:aspect-[16/9]" />}
      <Skeleton className="h-2.5 w-40" />
      <Skeleton className={cx('mt-4 w-full', hero ? 'h-9' : 'h-6')} />
      <Skeleton className={cx('mt-2 w-3/4', hero ? 'h-9' : 'h-6')} />
      <Skeleton className="mt-5 h-2.5 w-56" />
    </div>
  )
}

export default function Feed() {
  const [filter, setFilter] = useState('tot')
  const interests = useStore((s) => s.interests)
  const feed = useFeed(filter)
  const hidden = useHidden()
  const { data: bookmarks } = useBookmarks()
  const scroller = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)

  const events = useMemo(() => (feed.data?.pages.flat() ?? []).filter((e) => !hidden.has(e.id)), [feed.data, hidden])
  const tabs: [string, string][] = [['tot', 'Tot'], ...(interests.length ? [['per-a-tu', 'Per a tu'] as [string, string]] : []), POSITIVES, ...CATEGORIES]
  const heading = filter === 'tot' ? 'Notícies' : tabs.find(([slug]) => slug === filter)?.[1] ?? 'Notícies'

  // Scroll infinit
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting && feed.hasNextPage && !feed.isFetchingNextPage) void feed.fetchNextPage() }, { root: scroller.current, rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [feed.hasNextPage, feed.isFetchingNextPage, feed.fetchNextPage])

  // Pull-to-refresh
  const pull = useMotionValue(0)
  const pullHeight = useTransform(pull, (v) => Math.min(v, 84))
  const pullOpacity = useTransform(pull, [0, 60], [0, 1])
  const startY = useRef<number | null>(null)
  const onTouchStart = (e: React.TouchEvent) => { startY.current = scroller.current!.scrollTop <= 0 ? e.touches[0].clientY : null }
  const onTouchMove = (e: React.TouchEvent) => {
    if (startY.current == null) return
    const dy = e.touches[0].clientY - startY.current
    if (dy > 0 && scroller.current!.scrollTop <= 0) pull.set(dy * 0.45)
  }
  const onTouchEnd = () => {
    if (pull.get() > 62) {
      haptic('medium')
      const before = new Set((feed.data?.pages.flat() ?? []).map((e) => e.id))
      animate(pull, 84, { type: 'spring', stiffness: 300, damping: 30 })
      void feed.refetch().then((r) => {
        const fresh = (r.data?.pages.flat() ?? []).filter((e) => !before.has(e.id)).length
        useStore.getState().toast(r.error ? 'No s’ha pogut actualitzar' : fresh ? `${fresh} ${fresh === 1 ? 'notícia nova' : 'notícies noves'}` : 'Ja estàs al dia')
        animate(pull, 0, { type: 'spring', stiffness: 300, damping: 30 })
      })
    } else animate(pull, 0, { type: 'spring', stiffness: 300, damping: 30 })
    startY.current = null
  }

  return (
    <div ref={scroller} className="scroll h-full" onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
      <motion.div style={{ height: pullHeight, opacity: pullOpacity }} className="flex items-end justify-center overflow-hidden pb-3"><Loader label="Actualitzant" /></motion.div>
      <div className="mx-auto max-w-3xl pb-32">
        <nav className="scroll sticky top-0 z-10 flex gap-6 overflow-x-auto border-b border-line bg-bg px-5 md:px-0" aria-label="Categories">
          {tabs.map(([slug, name]) => (
            <button key={slug} onClick={() => { haptic(); setFilter(slug); scroller.current?.scrollTo({ top: 0 }) }} aria-current={filter === slug}
              className={cx('relative h-12 shrink-0 whitespace-nowrap text-[14px] font-bold tracking-tight', slug === 'positives' ? 'text-[#0e0e0c]' : filter === slug ? 'text-fg' : 'text-muted')}>
              {slug === 'positives' ? <span className="positive-chip">{name} <span className="text-accent">:)</span></span> : name}
              {filter === slug && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-accent" />}
            </button>
          ))}
        </nav>

        <header className="overflow-hidden px-5 pb-6 pt-6 md:px-0 md:pt-10">
          <p className="label text-muted first-letter:uppercase">{today()}</p>
          <AnimatePresence mode="wait" initial={false}>
            <motion.h1 key={filter} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={{ ...soft, duration: 0.22 }}
              className={cx('display mt-3 break-words', heading.length > 12 ? 'text-[44px] md:text-[80px]' : 'text-[64px] md:text-[104px]')}>
              {heading}{filter === 'positives' ? <span className="text-accent"> :)</span> : <span className="text-accent">.</span>}
            </motion.h1>
          </AnimatePresence>
          <p className="mt-3 max-w-[40ch] text-[14px] leading-snug text-muted">{SUBTITLES[filter] ?? SUBTITLES.tot}</p>
        </header>

        {feed.isPending && <><CardSkeleton hero /><CardSkeleton /><CardSkeleton /></>}
        {feed.isError && (
          <div className="px-5 py-16 md:px-0">
            <p className="headline text-[26px]">No s’han pogut carregar les notícies.</p>
            <button className="label mt-4 underline underline-offset-4" onClick={() => feed.refetch()}>Torna-ho a provar</button>
          </div>
        )}
        {!feed.isPending && !feed.isError && events.length === 0 && (
          <div className="px-5 py-16 md:px-0">
            <p className="headline text-[26px]">Encara no hi ha notícies en aquesta secció.</p>
            <p className="mt-3 max-w-[44ch] text-muted">Només hi apareixen esdeveniments confirmats per tres fonts independents. Torna-hi d’aquí a una estona.</p>
          </div>
        )}
        {events.map((e, i) => <Card key={e.id} event={e} index={i} saved={isSaved(bookmarks, 'event', e.id)} />)}
        <div ref={sentinel} className="flex h-24 items-center justify-center">{feed.isFetchingNextPage && <Loader />}</div>
      </div>
    </div>
  )
}
