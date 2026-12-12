import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ago, catName, CATEGORIES, cx, haptic, queryClient, REPORT_STATUS, REPORT_TYPES, supabase, type FeedEvent } from '../lib/core'
import { useBookmarks, type Bookmark } from '../lib/data'
import { useStore, type NotifyPrefs } from '../lib/store'
import { Button, Icon, IconButton, Loader, Sheet, Status } from '../components/ui'
import { InterestPicker, requestLocation, ThemePicker } from './Onboarding'

function Row({ icon, label, hint, onClick, accent, current }: { icon: string; label: string; hint?: string | number; onClick: () => void; accent?: boolean; current?: boolean }) {
  return (
    <button onClick={() => { haptic(); onClick() }} aria-current={current ? 'page' : undefined} className={cx('flex h-[54px] w-full items-center gap-3.5 border-b border-line text-left text-[16px] font-bold tracking-tight', accent && 'text-accent')}>
      <Icon name={icon} size={20} /><span className="flex-1">{label}</span>
      {hint !== undefined && hint !== 0 && hint !== '' && <span className="num label bg-accent px-1.5 py-1 text-[#0e0e0c]">{hint}</span>}
      {current ? <span className="h-2 w-2 bg-accent" /> : <Icon name="arrow" size={16} className="text-muted" />}
    </button>
  )
}

/** Menú general (hamburguesa de la capçalera). */
function MainMenu() {
  const { section, isAdmin, go, set } = useStore()
  return (
    <div className="px-5 pb-10">
      <div className="border-t border-line">
        <Row icon="noticies" label="Notícies" current={section === 'noticies'} onClick={() => go('noticies')} />
        <Row icon="mapa" label="Mapa" current={section === 'mapa'} onClick={() => go('mapa')} />
        <Row icon="agent" label="Agent" current={section === 'agent'} onClick={() => go('agent')} />
      </div>
      <H>Aparença</H><ThemePicker />
      <div className="mt-8 border-t border-line">
        <Row icon="settings" label="Preferències" onClick={() => set({ panel: 'perfil' })} />
        <Row icon="flag" label="Informa d’un error" onClick={() => set({ panel: null, report: { kind: 'app', label: 'Problema amb l’aplicació' } })} />
        {isAdmin && <Row icon="out" label="Panell d’administració" onClick={() => { location.href = '/admin' }} />}
      </div>
      <p className="label mt-8 text-muted">Punt i Coma / Models AINA · BSC</p>
      <p className="label mt-2 text-muted">Fet per ©Link3rs a l’Aina Hack 2026</p>
    </div>
  )
}

/** Menú personal (botó Perfil de la barra inferior). */
function AccountMenu({ unread }: { unread: number }) {
  const { user, set, go, toast } = useStore()
  const { data: bookmarks } = useBookmarks()
  const auth = (fn: () => void) => () => { if (useStore.getState().needAuth()) fn() }
  return (
    <div className="px-5 pb-10 pt-4">
      {user ? (
        <div className="pb-5"><p className="label text-muted">Compte</p><p className="headline mt-2 break-all text-[22px]">{user.email}</p></div>
      ) : (
        <div className="mb-5 border border-line p-4">
          <p className="text-[15px] leading-snug">Inicia sessió per guardar notícies, investigacions i converses.</p>
          <Button className="mt-3 w-full" onClick={() => set({ panel: 'auth' })}>Inicia sessió o registra’t</Button>
        </div>
      )}
      <div className="border-t border-line">
        <Row icon="bookmark" label="Guardats" hint={user ? bookmarks?.length : undefined} onClick={auth(() => set({ panel: 'arxiu' }))} />
        <Row icon="history" label="Converses" onClick={auth(() => { go('agent'); set({ panel: 'historial' }) })} />
        <Row icon="bell" label="Notificacions" hint={unread} onClick={auth(() => set({ panel: 'notificacions' }))} />
        <Row icon="settings" label="Compte i preferències" onClick={() => set({ panel: 'perfil' })} />
        {user && <Row icon="out" label="Tanca la sessió" onClick={async () => { await supabase.auth.signOut(); toast('Sessió tancada'); set({ panel: null }) }} />}
      </div>
    </div>
  )
}

export default function Panels({ unread = 0 }: { unread?: number }) {
  const panel = useStore((s) => s.panel)
  const set = useStore((s) => s.set)
  const close = () => set({ panel: null })
  return (
    <>
      <Sheet open={panel === 'menu'} onClose={close} title="Menú"><MainMenu /></Sheet>
      <Sheet open={panel === 'compte'} onClose={close} title="Perfil"><AccountMenu unread={unread} /></Sheet>
      <Sheet open={panel === 'auth'} onClose={close} title="Accés" z={75}><Auth /></Sheet>
      <Sheet open={panel === 'arxiu'} onClose={close} title="Arxiu" full><Arxiu /></Sheet>
      <Sheet open={panel === 'perfil'} onClose={close} title="Perfil i configuració" full><Perfil /></Sheet>
      <Sheet open={panel === 'notificacions'} onClose={close} title="Notificacions" full><Notificacions /></Sheet>
    </>
  )
}

const input = 'h-12 w-full border border-line bg-transparent px-3.5 text-[16px] outline-none placeholder:text-muted focus:border-fg'
const AUTH_ERRORS: [RegExp, string][] = [
  [/invalid login/i, 'Correu o contrasenya incorrectes.'], [/not confirmed/i, 'Encara has de verificar el correu electrònic.'],
  [/already registered/i, 'Ja existeix un compte amb aquest correu.'], [/at least|weak/i, 'La contrasenya ha de tenir com a mínim 8 caràcters.'],
  [/rate limit|too many/i, 'Massa intents. Espera uns minuts.'], [/provider is not enabled|unsupported provider/i, 'Aquest proveïdor encara no està activat.'],
]

// ───────────────────────── Autenticació
function Auth() {
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset' | 'newpass'>(() => (sessionStorage.getItem('vdp-recovery') ? 'newpass' : 'signin'))
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok?: boolean; text: string } | null>(null)
  const set = useStore((s) => s.set)
  const fail = (m: string) => setMsg({ text: AUTH_ERRORS.find(([re]) => re.test(m))?.[1] ?? 'No s’ha pogut completar l’operació.' })

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setMsg(null)
    if (mode === 'signin') {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) fail(error.message)
    } else if (mode === 'signup') {
      const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: location.origin } })
      if (error) fail(error.message)
      else if (!data.session) {
        // Els comptes s'aproven sense verificar el correu: s'entra directament
        const r = await supabase.auth.signInWithPassword({ email, password })
        if (r.error) fail(/invalid login/i.test(r.error.message) ? 'Ja hi ha un compte amb aquest correu. Inicia sessió o recupera la contrasenya.' : r.error.message)
      }
    } else if (mode === 'reset') {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin })
      error ? fail(error.message) : setMsg({ ok: true, text: 'Si el correu existeix, rebràs un enllaç per restablir la contrasenya.' })
    } else {
      const { error } = await supabase.auth.updateUser({ password })
      if (error) fail(error.message)
      else { sessionStorage.removeItem('vdp-recovery'); useStore.getState().toast('Contrasenya actualitzada'); set({ panel: null }) }
    }
    setBusy(false)
  }
  // Només es mostren els proveïdors que el projecte de Supabase té realment activats.
  const { data: providers = [] } = useQuery({
    queryKey: ['auth-providers'], staleTime: 300_000,
    queryFn: async () => {
      const r = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY } })
      const ext = ((await r.json()) as { external?: Record<string, boolean> }).external ?? {}
      return (['google', 'apple'] as const).filter((p) => ext[p])
    },
  })
  const oauth = async (provider: 'google' | 'apple') => {
    haptic()
    const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: location.origin } })
    if (error) fail(error.message)
  }
  const title = { signin: 'Inicia sessió', signup: 'Crea un compte', reset: 'Recupera la contrasenya', newpass: 'Nova contrasenya' }[mode]

  return (
    <div className="p-5">
      <h3 className="display text-[40px]">{title}<span className="text-accent">.</span></h3>
      <p className="mt-3 text-[15px] leading-snug text-muted">El compte sincronitza l’arxiu, les converses i les preferències entre dispositius.</p>
      <form onSubmit={submit} className="mt-6 space-y-3">
        {mode !== 'newpass' && <input className={input} type="email" required autoComplete="email" placeholder="Correu electrònic" value={email} onChange={(e) => setEmail(e.target.value)} />}
        {mode !== 'reset' && <input className={input} type="password" required minLength={8} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} placeholder={mode === 'newpass' ? 'Nova contrasenya' : 'Contrasenya'} value={password} onChange={(e) => setPassword(e.target.value)} />}
        {msg && <p className={cx('text-[14px] leading-snug', msg.ok ? 'text-fg' : 'text-accent')} role="alert">{msg.text}</p>}
        <Button type="submit" disabled={busy} className="w-full">{busy ? 'Un moment…' : title}</Button>
      </form>
      {(mode === 'signin' || mode === 'signup') && (
        <>
          {providers.length > 0 && (
            <>
              <div className="label my-5 flex items-center gap-3 text-muted"><span className="h-px flex-1 bg-line" />o<span className="h-px flex-1 bg-line" /></div>
              <div className={cx('grid gap-3', providers.length > 1 && 'grid-cols-2')}>
                {providers.map((p) => <Button key={p} variant="line" onClick={() => oauth(p)}>{p === 'google' ? 'Google' : 'Apple'}</Button>)}
              </div>
            </>
          )}
        </>
      )}
      <div className="mt-6 flex flex-col items-start gap-3 text-[14px]">
        {mode === 'signin' && <><button className="underline underline-offset-4" onClick={() => { setMode('signup'); setMsg(null) }}>No tens compte? Registra’t</button><button className="text-muted underline underline-offset-4" onClick={() => { setMode('reset'); setMsg(null) }}>He oblidat la contrasenya</button></>}
        {(mode === 'signup' || mode === 'reset') && <button className="underline underline-offset-4" onClick={() => { setMode('signin'); setMsg(null) }}>Ja tinc compte</button>}
      </div>
    </div>
  )
}

// ───────────────────────── Arxiu personal
type Tab = 'event' | 'tallafocs' | 'conversation'
function Arxiu() {
  const user = useStore((s) => s.user)
  const { data: bookmarks, isPending } = useBookmarks()
  const [tab, setTab] = useState<Tab>('event')
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [days, setDays] = useState(0)
  const [collection, setCollection] = useState<string | null>(null)
  const collections = useQuery({ queryKey: ['collections', user?.id], enabled: !!user, queryFn: async () => ((await supabase.from('collections').select('*').order('position').order('created_at')).data ?? []) as { id: string; name: string }[] })
  const ids = (k: Tab, col: keyof Bookmark) => (bookmarks ?? []).filter((b) => b.kind === k).map((b) => b[col] as string)
  const items = useQuery({
    queryKey: ['arxiu', bookmarks?.map((b) => b.id).join()], enabled: !!bookmarks,
    queryFn: async () => {
      const [ev, tf, cv] = await Promise.all([
        ids('event', 'event_id').length ? supabase.from('event_feed').select('*').in('id', ids('event', 'event_id')) : { data: [] },
        ids('tallafocs', 'tallafocs_id').length ? supabase.from('tallafocs').select('id,version,conclusion,completed_at,event_id,conversation_id,events(title)').in('id', ids('tallafocs', 'tallafocs_id')) : { data: [] },
        ids('conversation', 'conversation_id').length ? supabase.from('conversations').select('id,title,updated_at').in('id', ids('conversation', 'conversation_id')) : { data: [] },
      ])
      return { event: new Map((ev.data ?? []).map((e: any) => [e.id, e])), tallafocs: new Map((tf.data ?? []).map((e: any) => [e.id, e])), conversation: new Map((cv.data ?? []).map((e: any) => [e.id, e])) }
    },
  })
  const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['bookmarks'] }); void queryClient.invalidateQueries({ queryKey: ['collections'] }) }
  const addCollection = async () => {
    const name = prompt('Nom de la col·lecció')?.trim()
    if (name) { await supabase.from('collections').insert({ name: name.slice(0, 60), position: collections.data?.length ?? 0 }); refresh() }
  }

  const rows = useMemo(() => (bookmarks ?? []).filter((b) => b.kind === tab && (!collection || b.collection_id === collection)).map((b) => {
    const ref = items.data?.[tab].get((b.event_id ?? b.tallafocs_id ?? b.conversation_id)!) as any
    const title: string = tab === 'event' ? ref?.title : tab === 'tallafocs' ? ref?.events?.title ?? 'Investigació de l’Agent' : ref?.title
    return { b, ref, title: title ?? '' }
  }).filter(({ ref, title, b }) => ref && title.toLowerCase().includes(q.toLowerCase())
    && (tab !== 'event' || !cat || ref.category_slug === cat) && (!days || Date.now() - Date.parse(b.created_at) < days * 86400_000)), [bookmarks, items.data, tab, q, cat, days, collection])

  const open = (r: (typeof rows)[number]) => {
    const s = useStore.getState()
    if (tab === 'event') s.openDetail(r.ref.id, { preview: r.ref as FeedEvent })
    else if (tab === 'tallafocs' && r.ref.event_id) s.openDetail(r.ref.event_id, { focus: 'tallafocs' })
    else s.set({ section: 'agent', panel: null, agentSeed: null, detail: null, openConversation: r.ref.conversation_id ?? r.ref.id })
  }

  return (
    <div className="p-5">
      <p className="text-[14px] text-muted">La teva biblioteca personal. És privada i es sincronitza entre dispositius.</p>
      <div className="mt-4 flex h-11 items-center gap-2 border border-line px-3"><Icon name="search" size={17} className="text-muted" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cerca a l’arxiu" className="h-full flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted" /></div>
      <div className="mt-4 grid grid-cols-3 border border-line">
        {([['event', 'Notícies'], ['tallafocs', 'Investigacions'], ['conversation', 'Converses']] as [Tab, string][]).map(([t, l]) => (
          <button key={t} onClick={() => { haptic(); setTab(t) }} className={cx('h-10 text-[13px]', tab === t ? 'bg-fg font-bold text-bg' : '')}>{l}</button>
        ))}
      </div>
      <div className="scroll mt-3 flex gap-2 overflow-x-auto">
        <button onClick={() => setCollection(null)} className={cx('label h-8 shrink-0 border px-2.5', !collection ? 'border-fg' : 'border-line text-muted')}>Tot</button>
        {collections.data?.map((c) => (
          <button key={c.id} onClick={() => setCollection(c.id)} onDoubleClick={async () => { if (confirm(`Eliminar la col·lecció «${c.name}»? Els continguts es conserven.`)) { await supabase.from('collections').delete().eq('id', c.id); setCollection(null); refresh() } }}
            className={cx('label inline-flex h-8 shrink-0 items-center gap-1.5 border px-2.5', collection === c.id ? 'border-fg' : 'border-line text-muted')}><Icon name="folder" size={12} />{c.name}</button>
        ))}
        <button onClick={addCollection} className="label inline-flex h-8 shrink-0 items-center gap-1 border border-dashed border-line px-2.5 text-muted"><Icon name="plus" size={12} />Col·lecció</button>
      </div>
      <div className="mt-3 flex gap-2">
        {tab === 'event' && <select value={cat} onChange={(e) => setCat(e.target.value)} className="label h-8 border border-line bg-bg px-2 text-muted"><option value="">Tots els temes</option>{CATEGORIES.map(([s, n]) => <option key={s} value={s}>{n}</option>)}</select>}
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="label h-8 border border-line bg-bg px-2 text-muted"><option value={0}>Sempre</option><option value={7}>Últims 7 dies</option><option value={30}>Últims 30 dies</option></select>
      </div>

      <ul className="mt-4 border-t border-line">
        {(isPending || items.isPending) && <li className="py-8"><Loader /></li>}
        {!isPending && !items.isPending && rows.length === 0 && <li className="py-10 text-[15px] text-muted">{q || cat || days || collection ? 'Cap resultat amb aquests filtres.' : 'Encara no hi has guardat res.'}</li>}
        {rows.map((r) => (
          <li key={r.b.id} className="border-b border-line py-3.5">
            <button className="block w-full text-left" onClick={() => open(r)}>
              <span className="label text-muted">{tab === 'event' ? `${catName(r.ref.category_slug)} / ${r.ref.independent_sources} fonts` : tab === 'tallafocs' ? `Tallafocs v${r.ref.version}` : 'Conversa'} / guardat {ago(r.b.created_at)}</span>
              <span className="mt-1.5 block text-[16px] font-bold leading-snug tracking-tight">{r.title}</span>
              {tab === 'event' && <Status event={r.ref} className="mt-2" />}
              {tab === 'tallafocs' && r.ref.conclusion && <span className="mt-1.5 line-clamp-2 block text-[14px] leading-snug text-muted">{r.ref.conclusion}</span>}
            </button>
            <div className="mt-2 flex items-center gap-3">
              <select value={r.b.collection_id ?? ''} onChange={async (e) => { await supabase.from('bookmarks').update({ collection_id: e.target.value || null }).eq('id', r.b.id); refresh() }} className="label h-7 max-w-[55%] border border-line bg-bg px-1.5 text-muted" aria-label="Col·lecció">
                <option value="">Sense col·lecció</option>{collections.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <button className="label ml-auto inline-flex items-center gap-1 text-muted" onClick={async () => { haptic(); await supabase.from('bookmarks').delete().eq('id', r.b.id); refresh() }}><Icon name="trash" size={13} />Elimina</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

// ───────────────────────── Perfil i configuració
const NOTIFY: [keyof NotifyPrefs, string][] = [
  ['saved_updates', 'Actualitzacions de notícies guardades'], ['new_espurnes', 'Noves Espurnes detectades'], ['corrections', 'Correccions de notícies'],
  ['tallafocs_done', 'Investigacions de Tallafocs finalitzades'], ['reports', 'Resolució dels meus informes'], ['interests', 'Actualitat dels meus interessos'],
]
function Toggle({ on, onChange, label }: { on: boolean; onChange: () => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} onClick={() => { haptic(); onChange() }} className="flex w-full items-center justify-between gap-4 border-b border-line py-3.5 text-left text-[15px]">
      {label}
      <span className={cx('relative h-5 w-9 shrink-0 border', on ? 'border-fg bg-fg' : 'border-muted')}><span className={cx('absolute top-[3px] h-3 w-3 transition-all', on ? 'left-[19px] bg-accent' : 'left-[3px] bg-muted')} /></span>
    </button>
  )
}
const H = ({ children }: { children: string }) => <h3 className="label mb-3 mt-9 text-muted">{children}</h3>

function Perfil() {
  const { user, isAdmin, notify, locationEnabled, set, toast } = useStore()
  const reports = useQuery({ queryKey: ['reports', user?.id], enabled: !!user, queryFn: async () => (await supabase.from('reports').select('id,type,status,target_kind,resolution_note,created_at').order('created_at', { ascending: false }).limit(30)).data ?? [] })
  const signOut = async () => { await supabase.auth.signOut(); toast('Sessió tancada'); set({ panel: null }) }
  const remove = async () => {
    if (!confirm('Eliminar el compte i totes les teves dades (arxiu, converses, informes)? Aquesta acció no es pot desfer.')) return
    const { error } = await supabase.rpc('delete_my_account')
    if (error) return toast('No s’ha pogut eliminar el compte')
    await supabase.auth.signOut()
    toast('Compte eliminat'); set({ panel: null })
  }
  return (
    <div className="p-5 pb-16">
      {user ? (
        <div><p className="label text-muted">Compte</p><p className="headline mt-2 break-all text-[26px]">{user.email}</p></div>
      ) : (
        <div className="border border-line p-5">
          <p className="headline text-[24px]">Inicia sessió per sincronitzar l’arxiu, les converses i les preferències.</p>
          <Button className="mt-4" onClick={() => set({ panel: 'auth' })}>Inicia sessió o registra’t</Button>
        </div>
      )}
      <H>Aparença</H><ThemePicker />
      <H>Interessos</H><InterestPicker />
      <H>Ubicació</H>
      <Toggle on={locationEnabled} label="Notícies de proximitat al mapa" onChange={() => (locationEnabled ? set({ locationEnabled: false }) : void requestLocation().then((ok) => !ok && toast('No s’ha pogut accedir a la ubicació')))} />
      <H>Notificacions</H>
      <div className="border-t border-line">{NOTIFY.map(([k, l]) => <Toggle key={k} on={notify[k]} label={l} onChange={() => set({ notify: { ...notify, [k]: !notify[k] } })} />)}</div>
      {user && (
        <>
          <H>Els meus informes</H>
          <ul className="border-t border-line">
            {reports.data?.length === 0 && <li className="py-4 text-[14px] text-muted">Encara no has enviat cap informe.</li>}
            {reports.data?.map((r) => (
              <li key={r.id} className="border-b border-line py-3">
                <div className="flex items-center justify-between gap-3"><span className="text-[15px] font-bold">{REPORT_TYPES.find(([v]) => v === r.type)?.[1]}</span><span className={cx('label px-1.5 py-1', r.status === 'resolt' ? 'bg-fg text-bg' : 'border border-line')}>{REPORT_STATUS[r.status]}</span></div>
                <p className="label mt-1.5 text-muted">{ago(r.created_at)}</p>
                {r.resolution_note && <p className="mt-1.5 text-[14px] leading-snug">{r.resolution_note}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
      <H>Ajuda’ns a millorar</H>
      <Button variant="line" className="w-full" onClick={() => set({ report: { kind: 'app', label: 'Problema amb l’aplicació' } })}><Icon name="flag" size={17} />Informa d’un error</Button>
      <H>Privacitat</H>
      <p className="text-[14px] leading-snug text-muted">El teu arxiu, preferències, converses, documents i informes només són accessibles des del teu compte. Les valoracions mai alteren les conclusions de les verificacions.</p>
      <p className="mt-3 text-[14px] leading-snug text-muted">Les fotos que envies a l’Agent es passen a Google (Gemini) perquè les descrigui; Punt i Coma no les desa. El text, la veu i la resta d’anàlisis es fan amb els models AINA del BSC.</p>
      {isAdmin && <a href="/admin" className="mt-6 flex h-12 items-center justify-between border border-fg px-4 text-[15px] font-bold">Panell d’administració<Icon name="out" size={17} /></a>}
      {user && (
        <div className="mt-9 flex flex-col gap-3">
          <Button variant="line" onClick={signOut}>Tanca la sessió</Button>
          <button className="label self-start py-2 text-accent underline underline-offset-4" onClick={remove}>Elimina el compte</button>
        </div>
      )}
      <p className="label mt-10 text-muted">Punt i Coma / Models AINA · BSC</p>
    </div>
  )
}

// ───────────────────────── Notificacions
function Notificacions() {
  const user = useStore((s) => s.user)
  const q = useQuery({ queryKey: ['notifications', user?.id], enabled: !!user, queryFn: async () => (await supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(50)).data ?? [] })
  useEffect(() => {
    if (!q.data?.some((n) => !n.read_at)) return
    void supabase.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null).then(() => queryClient.invalidateQueries({ queryKey: ['unread'] }))
  }, [q.data])
  return (
    <ul className="px-5">
      {q.isPending && <li className="py-8"><Loader /></li>}
      {q.data?.length === 0 && <li className="py-10 text-[15px] text-muted">No tens cap notificació. T’avisarem quan hi hagi novetats a les notícies que segueixes.</li>}
      {q.data?.map((n) => (
        <li key={n.id} className="flex items-start gap-3 border-b border-line py-4">
          <span className={cx('mt-1.5 h-2 w-2 shrink-0', n.read_at ? 'border border-line' : 'bg-accent')} />
          <button className="min-w-0 flex-1 text-left" disabled={!n.event_id} onClick={() => n.event_id && useStore.getState().openDetail(n.event_id)}>
            <span className="block text-[15px] font-bold leading-snug">{n.title}</span>
            {n.body && <span className="mt-1 line-clamp-2 block text-[14px] leading-snug text-muted">{n.body}</span>}
            <span className="label mt-2 block text-muted">{ago(n.created_at)}</span>
          </button>
          <IconButton icon="close" size={15} label="Esborra" onClick={async () => { await supabase.from('notifications').delete().eq('id', n.id); void queryClient.invalidateQueries({ queryKey: ['notifications'] }) }} />
        </li>
      ))}
    </ul>
  )
}
