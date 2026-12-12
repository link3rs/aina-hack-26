import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useQuery } from '@tanstack/react-query'
import { cx, haptic, queryClient, supabase } from './lib/core'
import { Boundary } from './components/Boundary'
import { applyTheme, useStore, type Section } from './lib/store'
import { unseen, useWatches } from './lib/watches'
import { Icon, IconButton, Loader, Toasts, soft, spring } from './components/ui'
import ContextMenu from './components/ContextMenu'
import ReportSheet from './components/ReportSheet'
import Feed from './sections/Feed'
import EventDetail from './sections/EventDetail'
import Onboarding from './sections/Onboarding'
import Panels from './sections/Panels'

const MapView = lazy(() => import('./sections/MapView'))
const Agent = lazy(() => import('./sections/Agent'))

const NAV: [Section, string, string][] = [['noticies', 'Notícies', 'noticies'], ['mapa', 'Mapa', 'mapa'], ['agent', 'Agent', 'agent']]
const PREF_KEYS = ['theme', 'interests', 'locationEnabled', 'notify', 'moreLike', 'lessLike'] as const

function useSession() {
  useEffect(() => {
    const load = async (uid: string) => {
      const [{ data: profile }, { data: prefs }] = await Promise.all([
        supabase.from('profiles').select('is_admin,onboarded').eq('id', uid).maybeSingle(),
        supabase.from('preferences').select('*').eq('user_id', uid).maybeSingle(),
      ])
      const s = useStore.getState()
      const remoteSet = prefs && (prefs.interests?.length || profile?.onboarded)
      s.set({
        isAdmin: !!profile?.is_admin,
        ...(remoteSet ? { theme: prefs.theme, interests: prefs.interests, locationEnabled: prefs.location_enabled, notify: { ...s.notify, ...prefs.notify }, moreLike: prefs.more_like, lessLike: prefs.less_like, onboarded: true } : {}),
      })
      if (!remoteSet && s.onboarded) void pushPrefs()
    }
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      const prev = useStore.getState().user
      useStore.getState().set({ user: session?.user ?? null, authReady: true, ...(session ? {} : { isAdmin: false }) })
      if (event === 'PASSWORD_RECOVERY') { sessionStorage.setItem('vdp-recovery', '1'); useStore.getState().set({ panel: 'auth' }) }
      if (session?.user && session.user.id !== prev?.id) {
        setTimeout(() => void load(session.user.id), 0)
        if (useStore.getState().panel === 'auth' && event === 'SIGNED_IN') useStore.getState().set({ panel: null })
      }
      if (!session && prev) queryClient.clear()
    })
    return () => data.subscription.unsubscribe()
  }, [])

  // Sincronitza preferències locals → Supabase
  useEffect(() => {
    let t = 0
    return useStore.subscribe((s, p) => {
      if (!s.user || !PREF_KEYS.some((k) => s[k] !== p[k])) return
      clearTimeout(t)
      t = window.setTimeout(pushPrefs, 800)
    })
  }, [])
}

async function pushPrefs() {
  const s = useStore.getState()
  if (!s.user) return
  await supabase.from('preferences').upsert({ user_id: s.user.id, theme: s.theme, interests: s.interests, location_enabled: s.locationEnabled, notify: s.notify, more_like: s.moreLike, less_like: s.lessLike, updated_at: new Date().toISOString() })
  await supabase.from('profiles').update({ onboarded: true }).eq('id', s.user.id)
}

function useUnread() {
  const user = useStore((s) => s.user)
  const q = useQuery({
    queryKey: ['unread', user?.id], enabled: !!user,
    queryFn: async () => (await supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)).count ?? 0,
  })
  useEffect(() => {
    if (!user) return
    const ch = supabase.channel(`notif-${user.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, (p) => {
        useStore.getState().toast(String((p.new as { title: string }).title))
        void queryClient.invalidateQueries({ queryKey: ['unread'] })
        void queryClient.invalidateQueries({ queryKey: ['notifications'] })
      }).subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [user?.id])
  return user ? q.data ?? 0 : 0
}

export default function App() {
  useSession()
  const section = useStore((s) => s.section)
  const detail = useStore((s) => s.detail)
  const theme = useStore((s) => s.theme)
  const onboarded = useStore((s) => s.onboarded)
  const go = useStore((s) => s.go)
  const set = useStore((s) => s.set)
  const unread = useUnread()
  const solved = unseen(useWatches().data)
  const [visited, setVisited] = useState<Set<Section>>(new Set(['noticies']))
  const prev = useRef(0)

  useEffect(() => { setVisited((v) => (v.has(section) ? v : new Set(v).add(section))) }, [section])
  useEffect(() => {
    applyTheme(theme)
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const on = () => applyTheme(useStore.getState().theme)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [theme])
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('n')
    if (id && /^[0-9a-f-]{36}$/.test(id)) { useStore.getState().openDetail(id); history.replaceState(null, '', '/') }
    if (new URLSearchParams(location.search).get('s') === 'agent') { useStore.getState().set({ section: 'agent' }); history.replaceState(null, '', '/') }
    if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js')
    // En tocar un avís d'un seguiment, s'obre l'Agent
    navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.type === 'open-agent') { useStore.getState().set({ section: 'agent' }); void queryClient.invalidateQueries({ queryKey: ['watches'] }) } })
  }, [])

  const index = NAV.findIndex(([s]) => s === section)
  const dir = index >= prev.current ? 1 : -1
  useEffect(() => { prev.current = index }, [index])

  const nav = (className: string, id: string) => (
    <nav className={className} aria-label="Seccions">
      {NAV.map(([s, label, icon]) => (
        <button key={s} onClick={() => { haptic(); go(s) }} aria-current={section === s ? 'page' : undefined}
          className={cx('relative flex h-full flex-1 flex-col items-center justify-center gap-1 md:flex-none md:flex-row md:gap-2 md:px-4', section === s ? 'text-fg' : 'text-muted')}>
          {section === s && <span className="absolute inset-x-6 top-0 h-[2px] bg-accent md:inset-x-4 md:bottom-0 md:top-auto" />}
          <motion.span animate={{ y: section === s ? -1 : 0, scale: section === s ? 1.06 : 1 }} transition={spring}><Icon name={icon} size={21} /></motion.span>
          <span className="text-[11px] font-bold tracking-tight md:text-[14px]">{label}</span>
          {s === 'agent' && solved > 0 && <span className="absolute right-[30%] top-2 h-2 w-2 bg-accent md:right-1 md:top-3" />}
        </button>
      ))}
      {id === 'nav-bottom' && (
        <button onClick={() => { haptic(); set({ panel: 'compte' }) }} aria-haspopup="dialog" className="relative flex h-full flex-1 flex-col items-center justify-center gap-1 text-muted">
          <span className="relative"><Icon name="user" size={21} />{unread > 0 && <span className="absolute -right-1.5 -top-0.5 h-2 w-2 bg-accent" />}</span>
          <span className="text-[11px] font-bold tracking-tight">Perfil</span>
        </button>
      )}
    </nav>
  )

  return (
    <>
      <div className="flex h-full flex-col">
        <header className="pt-safe z-20 shrink-0 bg-bg">
          <div className="mx-auto flex h-[52px] max-w-6xl items-center justify-between pl-5 pr-2.5">
            <button className="flex items-baseline gap-1.5 text-[19px] font-bold tracking-[-0.04em]" onClick={() => go('noticies')} aria-label="Punt i Coma, inici">
              Punt i Coma<span className="text-accent">;</span>
            </button>
            {nav('hidden h-[52px] md:flex', 'nav-top')}
            <div className="flex items-center">
              <button onClick={() => { haptic(); set({ panel: 'compte' }) }} className="relative hidden h-[52px] items-center gap-2 px-4 text-[14px] font-bold tracking-tight text-muted md:flex">
                <Icon name="user" size={21} />Perfil{unread > 0 && <span className="absolute right-2 top-3.5 h-2 w-2 bg-accent" />}
              </button>
              <IconButton icon="menu" label="Menú" onClick={() => { haptic(); set({ panel: 'menu' }) }} />
            </div>
          </div>
        </header>

        <main className="relative flex-1 overflow-hidden">
          {NAV.map(([s], i) => visited.has(s) && (
            <section key={s} aria-hidden={section !== s} className={cx('tab-pane absolute inset-0', section === s ? 'is-active' : i < index ? 'is-before' : 'is-after')}>
              <Boundary name={s} compact>
                <Suspense fallback={<div className="grid h-full place-items-center"><Loader /></div>}>
                  {s === 'noticies' ? <Feed /> : s === 'mapa' ? <MapView /> : <Agent />}
                </Suspense>
              </Boundary>
            </section>
          ))}
        </main>

        {nav('pb-nav z-20 flex shrink-0 border-t border-line bg-bg md:hidden [&>button]:h-[54px]', 'nav-bottom')}
      </div>

      <AnimatePresence>{detail && <EventDetail key={detail.id} id={detail.id} focus={detail.focus} preview={detail.preview} />}</AnimatePresence>
      <Panels unread={unread} />
      <ContextMenu />
      <ReportSheet />
      <Toasts />
      <AnimatePresence>{!onboarded && <Onboarding />}</AnimatePresence>
    </>
  )
}
