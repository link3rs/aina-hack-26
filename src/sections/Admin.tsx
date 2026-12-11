// Panell d'administració i moderació (independent de l'aplicació principal, sota /admin).
// L'accés es valida al backend: RLS (is_admin) per a les dades i /api/admin/status per a l'estat dels models.
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Session } from '@supabase/supabase-js'
import { ago, api, catName, cx, queryClient, REPORT_STATUS, REPORT_TYPES, supabase, VERIFICATION } from '../lib/core'
import { applyTheme, useStore } from '../lib/store'
import { Button, Loader } from '../components/ui'

const TABS = ['Estat', 'Fonts', 'Notícies', 'Informes', 'Verificacions'] as const
const cell = 'border-b border-line px-3 py-2.5 text-left align-top text-[13px]'
const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin'] })

export default function Admin() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [tab, setTab] = useState<(typeof TABS)[number]>('Estat')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => {
    applyTheme(useStore.getState().theme)
    document.body.style.overflow = 'auto'
    const { data } = supabase.auth.onAuthStateChange((_, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])
  const admin = useQuery({ queryKey: ['admin', 'is', session?.user.id], enabled: !!session, queryFn: async () => !!(await supabase.rpc('is_admin')).data })

  if (session === undefined || (session && admin.isPending)) return <div className="grid h-full place-items-center"><Loader /></div>
  if (!session) return (
    <form className="mx-auto max-w-sm space-y-3 p-6 pt-24" onSubmit={async (e) => { e.preventDefault(); const { error } = await supabase.auth.signInWithPassword({ email, password }); setErr(error ? 'Credencials incorrectes.' : '') }}>
      <h1 className="display text-[40px]">Administració<span className="text-accent">.</span></h1>
      <input className="h-12 w-full border border-line bg-transparent px-3" type="email" placeholder="Correu" value={email} onChange={(e) => setEmail(e.target.value)} required />
      <input className="h-12 w-full border border-line bg-transparent px-3" type="password" placeholder="Contrasenya" value={password} onChange={(e) => setPassword(e.target.value)} required />
      {err && <p className="text-[14px] text-accent">{err}</p>}
      <Button type="submit" className="w-full">Entra</Button>
    </form>
  )
  if (!admin.data) return <div className="p-6 pt-24"><h1 className="display text-[40px]">Accés restringit.</h1><p className="mt-3 text-muted">Aquest compte no té permisos administratius.</p><a href="/" className="label mt-6 inline-block underline">Torna a l’aplicació</a></div>

  return (
    <div className="scroll h-full">
      <div className="mx-auto max-w-6xl p-5">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-fg pb-4">
          <h1 className="display text-[34px]">Veu del Poble / Admin<span className="text-accent">.</span></h1>
          <div className="flex items-center gap-4"><a href="/" className="label underline">Aplicació</a><button className="label underline" onClick={() => supabase.auth.signOut()}>Surt</button></div>
        </header>
        <nav className="flex gap-5 overflow-x-auto border-b border-line">
          {TABS.map((t) => <button key={t} onClick={() => setTab(t)} className={cx('h-11 shrink-0 text-[14px] font-bold', tab === t ? 'border-b-2 border-accent' : 'text-muted')}>{t}</button>)}
        </nav>
        <div className="overflow-x-auto py-5">
          {tab === 'Estat' && <Estat />}
          {tab === 'Fonts' && <Fonts />}
          {tab === 'Notícies' && <Noticies />}
          {tab === 'Informes' && <Informes />}
          {tab === 'Verificacions' && <Verificacions />}
        </div>
      </div>
    </div>
  )
}

function Stat({ label, value, warn }: { label: string; value: string | number; warn?: boolean }) {
  return <div className="border border-line p-4"><p className="label text-muted">{label}</p><p className={cx('num mt-2 text-[28px] font-bold tracking-tight', warn && 'text-accent')}>{value}</p></div>
}

function Estat() {
  const status = useQuery({ queryKey: ['admin', 'status'], queryFn: async () => (await api('/api/admin/status')).json() })
  const counts = useQuery({ queryKey: ['admin', 'counts'], queryFn: async () => {
    const c = (t: string, f?: (q: any) => any) => { const q = supabase.from(t).select('*', { count: 'exact', head: true }); return (f ? f(q) : q).then((r: any) => r.count ?? 0) }
    const [published, pending, articles, reports, queued] = await Promise.all([
      c('events', (q) => q.eq('status', 'published')), c('events', (q) => q.eq('status', 'pending')), c('articles'),
      c('reports', (q) => q.in('status', ['rebut', 'pendent', 'en_revisio'])), c('verification_jobs', (q) => q.in('status', ['queued', 'running'])),
    ])
    return { published, pending, articles, reports, queued }
  } })
  const jobs = useQuery({ queryKey: ['admin', 'ingest'], queryFn: async () => (await supabase.from('ingestion_jobs').select('*').order('started_at', { ascending: false }).limit(12)).data ?? [] })
  const metrics = useQuery({ queryKey: ['admin', 'metrics'], queryFn: async () => {
    const { data } = await supabase.from('api_metrics').select('model,ok,latency_ms,status,error,created_at').gte('created_at', new Date(Date.now() - 86400_000).toISOString()).order('created_at', { ascending: false }).limit(1000)
    const by = new Map<string, { n: number; errors: number; latency: number; last?: string }>()
    for (const m of data ?? []) { const g = by.get(m.model) ?? { n: 0, errors: 0, latency: 0 }; g.n++; g.latency += m.latency_ms ?? 0; if (!m.ok) { g.errors++; g.last ??= `${m.status}: ${m.error ?? ''}` } by.set(m.model, g) }
    return [...by.entries()]
  } })
  const s = status.data
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Notícies publicades" value={counts.data?.published ?? '—'} />
        <Stat label="Pendents (<3 fonts)" value={counts.data?.pending ?? '—'} />
        <Stat label="Articles indexats" value={counts.data?.articles ?? '—'} />
        <Stat label="Informes oberts" value={counts.data?.reports ?? '—'} warn={!!counts.data?.reports} />
        <Stat label="Verificacions en cua" value={counts.data?.queued ?? '—'} />
      </div>
      <section>
        <h2 className="label mb-3 text-muted">Models AINA</h2>
        {!s ? <Loader /> : (
          <div className="border border-line p-4 text-[14px]">
            <p><b>API:</b> {s.aina ? 'clau configurada' : <span className="text-accent">sense clau (AINA_API_KEY): l’Agent i Tallafocs no poden generar</span>} / servei actiu des de fa {Math.round(s.uptime_s / 60)} min</p>
            <ul className="mt-3 grid gap-1.5 md:grid-cols-2">
              {Object.entries(s.configured as Record<string, string>).map(([k, id]) => (
                <li key={k} className="num flex items-center gap-2"><span className={cx('h-2 w-2', !s.available ? 'border border-muted' : s.available.includes(id) ? 'bg-fg' : 'bg-accent')} />{k}: <code>{id}</code>{s.available && !s.available.includes(id) && <span className="text-accent">no disponible a l’API</span>}</li>
              ))}
            </ul>
            {s.available && <p className="mt-3 text-muted">Models que exposa l’API: {s.available.join(', ') || 'cap'}</p>}
          </div>
        )}
      </section>
      <section>
        <h2 className="label mb-3 text-muted">Consum i errors dels models (24 h)</h2>
        <table className="w-full border-t border-line"><thead><tr>{['Model', 'Crides', 'Errors', 'Latència mitjana', 'Últim error'].map((h) => <th key={h} className={cx(cell, 'label text-muted')}>{h}</th>)}</tr></thead>
          <tbody>{metrics.data?.length ? metrics.data.map(([model, g]) => <tr key={model}><td className={cell}>{model}</td><td className={cx(cell, 'num')}>{g.n}</td><td className={cx(cell, 'num', g.errors > 0 && 'text-accent')}>{g.errors}</td><td className={cx(cell, 'num')}>{Math.round(g.latency / g.n)} ms</td><td className={cell}>{g.last ?? '—'}</td></tr>) : <tr><td className={cell} colSpan={5}>Cap crida registrada.</td></tr>}</tbody></table>
      </section>
      <section>
        <h2 className="label mb-3 text-muted">Indexació</h2>
        <table className="w-full border-t border-line"><thead><tr>{['Inici', 'Estat', 'Feeds', 'Articles nous', 'Esdeveniments', 'Publicats', 'Error'].map((h) => <th key={h} className={cx(cell, 'label text-muted')}>{h}</th>)}</tr></thead>
          <tbody>{jobs.data?.map((j) => <tr key={j.id}><td className={cell}>{ago(j.started_at)}</td><td className={cx(cell, j.status === 'error' && 'text-accent')}>{j.status}</td><td className={cx(cell, 'num')}>{j.stats.feeds_ok ?? 0} ok / {j.stats.feeds_error ?? 0} err</td><td className={cx(cell, 'num')}>{j.stats.articles_new ?? 0}</td><td className={cx(cell, 'num')}>{j.stats.events_new ?? 0} nous / {j.stats.events_updated ?? 0} act.</td><td className={cx(cell, 'num')}>{j.stats.events_published ?? 0}</td><td className={cell}>{j.error ?? '—'}</td></tr>)}</tbody></table>
      </section>
    </div>
  )
}

function Fonts() {
  const q = useQuery({ queryKey: ['admin', 'sources'], queryFn: async () => (await supabase.from('sources').select('*').order('name')).data ?? [] })
  return (
    <table className="w-full border-t border-line"><thead><tr>{['Font', 'Grup editor', 'Idioma', 'Última lectura', 'Error', 'Activa'].map((h) => <th key={h} className={cx(cell, 'label text-muted')}>{h}</th>)}</tr></thead>
      <tbody>{q.data?.map((s) => (
        <tr key={s.id} className={s.active ? '' : 'text-muted'}>
          <td className={cell}><b>{s.name}</b><br /><span className="text-muted">{s.domain}</span></td><td className={cell}>{s.owner_group}</td><td className={cell}>{s.language}</td>
          <td className={cell}>{s.last_fetched_at ? ago(s.last_fetched_at) : '—'}</td><td className={cx(cell, 'text-accent')}>{s.last_error ?? ''}</td>
          <td className={cell}><button className="label underline" onClick={async () => { await supabase.from('sources').update({ active: !s.active }).eq('id', s.id); void refresh() }}>{s.active ? 'Desactiva' : 'Activa'}</button></td>
        </tr>
      ))}</tbody></table>
  )
}

function Noticies() {
  const [status, setStatus] = useState('published')
  const q = useQuery({ queryKey: ['admin', 'events', status], queryFn: async () => (await supabase.from('events').select('id,title,status,category_slug,independent_sources,article_count,verification_status,espurnes_count,last_updated_at').eq('status', status).order('last_updated_at', { ascending: false }).limit(80)).data ?? [] })
  const update = async (id: string, patch: Record<string, unknown>, note?: string) => {
    await supabase.from('events').update(patch).eq('id', id)
    if (note) await supabase.from('revisions').insert({ event_id: id, kind: 'correccio', note })
    void refresh()
  }
  return (
    <>
      <div className="mb-3 flex gap-2">{[['published', 'Publicades'], ['pending', 'Pendents'], ['hidden', 'Retirades']].map(([v, l]) => <button key={v} onClick={() => setStatus(v)} className={cx('label h-8 border px-3', status === v ? 'border-fg bg-fg text-bg' : 'border-line')}>{l}</button>)}</div>
      <table className="w-full border-t border-line"><thead><tr>{['Notícia', 'Tema', 'Fonts', 'Verificació', 'Actualitzada', 'Accions'].map((h) => <th key={h} className={cx(cell, 'label text-muted')}>{h}</th>)}</tr></thead>
        <tbody>{q.data?.map((e) => (
          <tr key={e.id}>
            <td className={cx(cell, 'max-w-md')}><a className="font-bold hover:underline" href={`/?n=${e.id}`} target="_blank" rel="noreferrer">{e.title}</a></td>
            <td className={cell}>{catName(e.category_slug)}</td><td className={cx(cell, 'num')}>{e.independent_sources} / {e.article_count} art.</td>
            <td className={cell}>{VERIFICATION[e.verification_status as keyof typeof VERIFICATION]}{e.espurnes_count ? ` (${e.espurnes_count})` : ''}</td><td className={cell}>{ago(e.last_updated_at)}</td>
            <td className={cx(cell, 'space-x-3 whitespace-nowrap')}>
              <button className="label underline" onClick={() => { const t = prompt('Titular corregit', e.title); if (t && t !== e.title) void update(e.id, { title: t }, 'Titular corregit per l’equip editorial.') }}>Edita</button>
              {e.status === 'hidden' ? <button className="label underline" onClick={() => update(e.id, { status: 'published' })}>Restaura</button> : <button className="label text-accent underline" onClick={() => confirm('Retirar aquesta notícia del feed?') && update(e.id, { status: 'hidden' })}>Retira</button>}
              <button className="label underline" onClick={async () => { await supabase.from('verification_jobs').insert({ event_id: e.id, trigger: 'admin' }); alert('Verificació encuada.') }}>Verifica</button>
            </td>
          </tr>
        ))}</tbody></table>
    </>
  )
}

function Informes() {
  const q = useQuery({ queryKey: ['admin', 'reports'], queryFn: async () => (await supabase.from('reports').select('*').order('created_at', { ascending: false }).limit(100)).data ?? [] })
  const setStatus = async (r: any, status: string) => {
    const note = ['resolt', 'descartat'].includes(status) ? prompt('Nota de resolució per a l’usuari (opcional)') ?? null : r.resolution_note
    await supabase.from('reports').update({ status, resolution_note: note }).eq('id', r.id)
    // Una correcció rellevant queda reflectida públicament a l'historial de la notícia.
    if (status === 'resolt' && r.target_kind === 'event' && r.target_id && note && confirm('Publicar la correcció a l’historial de la notícia?')) {
      await supabase.from('revisions').insert({ event_id: r.target_id, kind: 'correccio', note })
      await supabase.rpc('notify_event_savers', { p_event: r.target_id, p_pref: 'corrections', p_title: 'Correcció d’una notícia guardada', p_body: note })
    }
    void refresh()
  }
  return (
    <table className="w-full border-t border-line"><thead><tr>{['Rebut', 'Tipus', 'Objecte', 'Explicació', 'Enllaços', 'Estat'].map((h) => <th key={h} className={cx(cell, 'label text-muted')}>{h}</th>)}</tr></thead>
      <tbody>{q.data?.length === 0 && <tr><td className={cell} colSpan={6}>Cap informe.</td></tr>}{q.data?.map((r) => (
        <tr key={r.id}>
          <td className={cell}>{ago(r.created_at)}</td><td className={cell}>{REPORT_TYPES.find(([v]) => v === r.type)?.[1]}</td>
          <td className={cell}>{r.target_kind}{r.target_version ? ` v${r.target_version}` : ''}{r.target_kind === 'event' && r.target_id && <> · <a className="underline" href={`/?n=${r.target_id}`} target="_blank" rel="noreferrer">obre</a></>}</td>
          <td className={cx(cell, 'max-w-sm')}>{r.explanation || '—'}</td>
          <td className={cell}>{(r.links as string[]).map((l) => <a key={l} href={l} target="_blank" rel="noreferrer" className="block max-w-[180px] truncate underline">{l}</a>)}</td>
          <td className={cell}><select value={r.status} onChange={(e) => setStatus(r, e.target.value)} className="border border-line bg-bg p-1">{Object.entries(REPORT_STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></td>
        </tr>
      ))}</tbody></table>
  )
}

function Verificacions() {
  const q = useQuery({ queryKey: ['admin', 'jobs'], refetchInterval: 10_000, queryFn: async () => (await supabase.from('verification_jobs').select('*,events(title)').order('created_at', { ascending: false }).limit(60)).data ?? [] })
  return (
    <table className="w-full border-t border-line"><thead><tr>{['Creada', 'Notícia', 'Origen', 'Estat', 'Error'].map((h) => <th key={h} className={cx(cell, 'label text-muted')}>{h}</th>)}</tr></thead>
      <tbody>{q.data?.length === 0 && <tr><td className={cell} colSpan={5}>Cap verificació.</td></tr>}{q.data?.map((j) => (
        <tr key={j.id}><td className={cell}>{ago(j.created_at)}</td><td className={cx(cell, 'max-w-md')}>{(j.events as { title: string } | null)?.title}</td><td className={cell}>{j.trigger}</td><td className={cx(cell, j.status === 'error' && 'text-accent')}>{j.status}</td><td className={cell}>{j.error ?? '—'}</td></tr>
      ))}</tbody></table>
  )
}
