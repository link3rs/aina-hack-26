import { useEffect, useReducer, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { ago, cx, eventUrl, fullDate, haptic, PRECISION, queryClient, share, stream, supabase, type FeedEvent } from '../lib/core'
import { isSaved, useBookmarks, useEvent, useReact, useToggleBookmark } from '../lib/data'
import { listen, stopListening } from '../lib/audio'
import { useStore } from '../lib/store'
import { Button, Foc, Icon, IconButton, Loader, Reveal, Skeleton, SourceLogo, Status, soft } from '../components/ui'
import { emptyLive, reduceLive, ResearchLive, ResearchResult, resolve, type Live } from '../components/Tallafocs'
import { Facts, Meta } from './Feed'

const REV_KIND: Record<string, string> = { publicacio: 'Publicació', noves_fonts: 'Noves fonts', verificacio: 'Verificació', correccio: 'Correcció', resum: 'Resum' }

export default function EventDetail({ id, focus, preview }: { id: string; focus?: string; preview?: FeedEvent }) {
  const set = useStore((s) => s.set)
  const { data, isPending, error } = useEvent(id)
  const event = data?.event ?? preview
  const { data: bookmarks } = useBookmarks()
  const toggle = useToggleBookmark()
  const { value, react } = useReact('event')
  const [playing, setPlaying] = useState(false)
  const close = () => { stopListening(); set({ detail: null }) }
  const scroller = useRef<HTMLDivElement>(null)
  const [solid, setSolid] = useState(false)
  const [showSources, setShowSources] = useState(focus === 'fonts')
  const image = event?.image_url ?? null
  // Barra superior: transparent sobre la foto, sòlida quan la foto ja ha passat
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const on = () => { const hero = el.querySelector('.detail-hero') as HTMLElement | null; setSolid(!hero || el.scrollTop > hero.offsetHeight - 64) }
    on(); el.addEventListener('scroll', on, { passive: true })
    return () => el.removeEventListener('scroll', on)
  }, [image])
  const over = !!image && !solid

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !useStore.getState().report && !useStore.getState().panel) close() }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  // Porta l'usuari directament a Tallafocs, Espurnes o fonts si ve del menú contextual
  useEffect(() => {
    if (!focus || !data) return
    const t = setTimeout(() => scroller.current?.querySelector(`#${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 380)
    return () => clearTimeout(t)
  }, [focus, !!data])

  // Actualitzacions en temps real de l'estat de verificació
  useEffect(() => {
    const ch = supabase.channel(`event-${id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'events', filter: `id=eq.${id}` }, () => { void queryClient.invalidateQueries({ queryKey: ['event', id] }) })
      .subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [id])

  const saved = isSaved(bookmarks, 'event', id)
  const lead = data?.articles.find((a) => a.language === 'ca' && a.description) ?? data?.articles.find((a) => a.description)

  return (
    <motion.div className="fixed inset-0 z-40 bg-bg" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.18 } }} transition={{ duration: 0.22 }}>
      <div className={cx('pt-safe absolute inset-x-0 top-0 z-10 flex items-center justify-between px-2 transition-colors duration-200', over ? 'bg-transparent' : 'bg-bg')}>
          <IconButton icon="back" label="Torna" onClick={close} className="h-12 w-12" />
          <div className="flex">
            <IconButton icon={playing ? 'stop' : 'listen'} label={playing ? 'Atura' : 'Escolta la notícia'} active={playing} fill={false}
              onClick={() => { if (playing) { stopListening(); setPlaying(false) } else if (event) { setPlaying(true); void listen(`${event.title}. ${event.summary ?? lead?.description ?? ''}`, () => setPlaying(false)).then((ok) => !ok && setPlaying(false)) } }} />
            <IconButton icon="share" label="Comparteix" onClick={() => event && share(event.title, eventUrl(id)).then((r) => r === 'copied' && useStore.getState().toast('Enllaç copiat'))} />
            <IconButton icon="bookmark" label={saved ? 'Elimina de l’arxiu' : 'Guarda'} active={saved} onClick={() => toggle('event', id)} />
          </div>
      </div>
      <div ref={scroller} className="scroll h-full">
        {!image && <div className="detail-cap" />}

        {error && <p className="headline px-5 py-20 text-[26px]">{(error as Error).message}</p>}

        {event && (
          <article className="mx-auto max-w-3xl pb-40">
            {event.image_url && (
              <figure className="md:px-0">
                {/* La foto ocupa també la franja de la barra superior i es fon cap amunt amb el fons */}
                <div className="detail-hero relative overflow-hidden">
                  <img src={event.image_url} alt="" className="detail-hero-img absolute inset-0 h-full w-full object-cover" />
                </div>
                {event.image_credit && <figcaption className="label px-5 pt-2 text-muted md:px-0">Imatge: {event.image_credit}</figcaption>}
              </figure>
            )}
            <motion.div className="px-5 md:px-0" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ ...soft, delay: 0.08 }}>
              <Meta event={event} className="mt-6" />
              <h1 className="headline mt-4 text-[38px] md:text-[64px]">{event.title}</h1>
              <div className="mt-5"><Facts event={event} /></div>
              {event.location_name && (
                <p className="label mt-3 flex items-center gap-1.5 text-muted"><Icon name="mapa" size={13} />{event.location_name}{event.location_precision && PRECISION[event.location_precision] ? ` — ${PRECISION[event.location_precision]}` : ''}</p>
              )}

              <section className="mt-8 border-t border-fg pt-5">
                {event.summary ? (
                  <>
                    <p className="text-[20px] leading-[1.35] md:text-[23px]">{event.summary}</p>
                    <p className="label mt-4 text-muted">Resum generat a partir de {event.article_count} articles{event.summary_model ? ` amb ${event.summary_model}` : ''}</p>
                  </>
                ) : isPending ? <><Skeleton className="h-5 w-full" /><Skeleton className="mt-2 h-5 w-5/6" /></> : (
                  <>
                    <p className="label text-muted">Resum multi-font pendent de generar. Mentrestant, així ho explica {lead?.sources.name ?? 'una de les fonts'}:</p>
                    {lead?.description && <blockquote className="mt-3 border-l-2 border-fg pl-4 text-[19px] leading-[1.35]">{lead.description}</blockquote>}
                  </>
                )}
              </section>

              <div className="mt-7 flex flex-wrap gap-2.5">
                <Button variant="line" onClick={() => useStore.getState().askAgent({ eventId: id, eventTitle: event.title })}><Icon name="agent" size={18} />Pregunta a l’Agent</Button>
                {event.lat != null && <Button variant="line" onClick={() => set({ section: 'mapa', detail: null, mapFocus: { lat: event.lat!, lng: event.lng!, id } })}><Icon name="mapa" size={18} />Mapa</Button>}
              </div>
            </motion.div>

            {/* Fonts */}
            <Reveal className="mt-12 px-5 md:px-0">
              <section id="fonts" className="scroll-mt-16">
                <h3 className="display text-[30px]">Fonts<span className="text-accent">.</span></h3>
                <p className="mt-2 text-[14px] text-muted">{event.independent_sources} fonts independents en {event.article_count} articles. Mitjans del mateix grup o agència compten com una.</p>
                {!!data?.articles.length && (
                  <button type="button" aria-expanded={showSources} aria-controls="fonts-llista" onClick={() => { haptic(); setShowSources(!showSources) }}
                    className="mt-4 flex w-full items-center gap-3 border-y border-line py-3 text-left">
                    <span className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                      {[...new Map(data.articles.map((a) => [a.sources.domain, a.sources])).values()].map((s) => <SourceLogo key={s.domain} domain={s.domain} name={s.name} size={26} />)}
                    </span>
                    <span className="label flex shrink-0 items-center gap-1.5">
                      {showSources ? 'Amaga' : 'Mostra'}
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" className={cx('transition-transform duration-200', showSources && 'rotate-180')} aria-hidden><path d="M2 4.5 6 8.5l4-4" /></svg>
                    </span>
                  </button>
                )}
                <ul id="fonts-llista" hidden={!showSources && !isPending} className={cx(data?.articles.length ? '' : 'mt-4 border-t border-line')}>
                  {isPending && [0, 1, 2].map((i) => <li key={i} className="border-b border-line py-4"><Skeleton className="h-2.5 w-24" /><Skeleton className="mt-2.5 h-4 w-full" /></li>)}
                  {data?.articles.map((a) => (
                    <li key={a.id} className="border-b border-line">
                      <a href={a.url} target="_blank" rel="noopener noreferrer" className="group flex items-start gap-3.5 py-4">
                        <SourceLogo domain={a.sources.domain} name={a.sources.name} size={30} className="mt-0.5" />
                        <span className="min-w-0 flex-1">
                          <span className="label flex flex-wrap gap-x-2 gap-y-1 text-muted">
                            <span className="text-fg">{a.sources.name}</span>
                            {a.sources.owner_group !== a.sources.name && <span>/ {a.sources.owner_group}</span>}
                            {a.origin_agency && <span className="text-accent">/ Agència {a.origin_agency}</span>}
                            <span>/ {ago(a.published_at)}</span>
                            {a.language !== 'ca' && <span>/ {a.language.toUpperCase()}</span>}
                          </span>
                          <span className="mt-1.5 block text-[16px] font-bold leading-snug tracking-tight group-hover:underline">{a.title}</span>
                        </span>
                        <Icon name="out" size={16} className="mt-1 shrink-0 text-muted" />
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            </Reveal>

            <Reveal className="mt-12 px-5 md:px-0"><TallafocsSection event={event} data={data} /></Reveal>

            {/* Historial públic d'actualitzacions */}
            {!!data?.revisions.length && (
              <Reveal className="mt-12 px-5 md:px-0">
                <h3 className="display text-[30px]">Historial<span className="text-accent">.</span></h3>
                <ol className="mt-4 border-t border-line">
                  {data.revisions.map((r) => (
                    <li key={r.id} className="flex gap-4 border-b border-line py-3">
                      <time className="label num w-24 shrink-0 pt-1 text-muted">{ago(r.created_at)}</time>
                      <p className="text-[14px] leading-snug"><b>{REV_KIND[r.kind] ?? r.kind}.</b> {r.note}</p>
                    </li>
                  ))}
                </ol>
              </Reveal>
            )}

            <div className="mt-12 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-fg px-5 pt-4 md:px-0">
              <div className="flex items-center gap-1">
                <span className="label mr-2 whitespace-nowrap text-muted">T’ha estat útil?</span>
                <IconButton icon="thumbUp" label="M’ha estat útil" active={value(id) === 1} fill={false} onClick={() => react(id, 1)} />
                <IconButton icon="thumbDown" label="No m’ha estat útil" active={value(id) === -1} fill={false} onClick={() => react(id, -1)} />
              </div>
              <button className="label inline-flex items-center gap-1.5 whitespace-nowrap py-2 underline underline-offset-4" onClick={() => set({ report: { kind: 'event', id, version: event.tallafocs_version, label: event.title } })}>
                <Icon name="flag" size={13} />Informa d’un error
              </button>
            </div>
          </article>
        )}
      </div>
    </motion.div>
  )
}

function TallafocsSection({ event, data }: { event: FeedEvent; data: ReturnType<typeof useEvent>['data'] }) {
  const [live, dispatch] = useReducer((l: Live, e: Record<string, any>) => (e.type === 'reset' ? emptyLive() : reduceLive(l, e)), undefined, emptyLive)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = useStore((s) => s.set)
  const { data: bookmarks } = useBookmarks()
  const toggle = useToggleBookmark()
  const tf = data?.tallafocs

  const run = async () => {
    if (!useStore.getState().needAuth()) return
    haptic('medium')
    dispatch({ type: 'reset' }); setError(null); setRunning(true)
    try {
      await stream(`/api/tallafocs/${event.id}`, {}, (e) => {
        if (e.type === 'error') setError(e.message)
        else if (e.type === 'espurna') { haptic(); dispatch(e) }
        else dispatch(e)
      })
    } catch (e) { setError((e as Error).message) }
    setRunning(false)
    await queryClient.invalidateQueries({ queryKey: ['event', event.id] })
    void queryClient.invalidateQueries({ queryKey: ['feed'] })
  }

  const showLive = running || (!!live.steps.length && !tf)
  const claims = tf?.claims ?? []
  const count = (v: string) => claims.filter((c) => c.verdict === v).length
  const stats: [string, number, boolean?][] = tf ? [['Afirmacions', claims.length], [count('confirmada') === 1 ? 'Confirmada' : 'Confirmades', count('confirmada')], ['Sense confirmar', claims.length - count('confirmada') - count('refutada')], [tf.espurnes.length === 1 ? 'Espurna' : 'Espurnes', tf.espurnes.length, tf.espurnes.length > 0]] : []
  const tone = (v?: string) => (v === 'confirmada' ? 'var(--fg)' : v === 'refutada' ? 'var(--accent)' : 'var(--muted)')
  return (
    <section id="tallafocs" className="scroll-mt-16 border border-fg">
      <div className="relative overflow-hidden border-b border-fg">
        <Foc active={running} progress={tf && !running ? 1 : Math.min(live.steps.filter((x) => x.status === 'done').length / 5, 1)} height={84} />
        <div className="absolute inset-0 flex items-end justify-between gap-4 p-4">
          <h3 className="display flex items-center gap-2 text-[32px]"><Icon name="flame" size={27} className="text-accent" />Tallafocs</h3>
          <span className="label num pb-1.5 text-muted">{running ? 'Investigant' : tf ? `v${tf.version} / ${ago(tf.completed_at ?? tf.created_at)}` : 'Sense investigar'}</span>
        </div>
      </div>

      <div className="p-4 md:p-6">
        {!tf && !showLive && <p className="max-w-[52ch] text-[15px] leading-snug text-muted">Contrasta les afirmacions d’aquesta notícia amb fonts independents i marca els punts conflictius. No és una puntuació de veracitat.</p>}

        {showLive && <ResearchLive live={live} running={running} />}
        {running && (live.claims.length > 0 || live.espurnes.length > 0) && (
          <ResearchResult claims={live.claims.map((c) => ({ ...c, evidence: resolve(c.evidence, live.sources) }))} espurnes={live.espurnes.map((e) => ({ ...e, evidence: resolve(e.evidence, live.sources) }))} />
        )}
        {running && live.text && <p className="cursor mt-5 text-[17px] leading-snug">{live.text}</p>}
        {error && <p className="mt-5 border border-accent p-4 text-[14px] leading-snug">{error}</p>}

        {!running && tf && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={soft}>
            <Status event={event} />
            <dl className="mt-3 grid grid-cols-2 border border-line md:grid-cols-4">
              {stats.map(([label, n, hot], i) => (
                <div key={label} className={cx('flex items-baseline gap-2 px-3 py-2.5', i % 2 === 1 && 'border-l border-line', i > 1 && 'border-t border-line md:border-t-0', i === 2 && 'md:border-l')}>
                  <dd className={cx('num text-[26px] font-bold leading-none tracking-tight', hot && 'text-accent')}>{n}</dd>
                  <dt className="label text-muted">{label}</dt>
                </div>
              ))}
            </dl>
            {claims.length > 0 && (
              <div className="mt-3 flex h-1.5 gap-0.5" role="img" aria-label={`${count('confirmada')} de ${claims.length} afirmacions confirmades`}>
                {claims.map((c, i) => <span key={i} className="flex-1" style={{ background: tone(c.verdict), opacity: c.verdict === 'confirmada' || c.verdict === 'refutada' ? 1 : 0.45 }} />)}
              </div>
            )}
            {tf.conclusion && <p className="mt-5 text-[17px] leading-[1.4]">{tf.conclusion}</p>}
            <ResearchResult claims={tf.claims} espurnes={tf.espurnes}
              onReportEspurna={(e) => set({ report: { kind: 'espurna', id: e.id, version: tf.version, label: e.claim_text } })} />
            {tf.sources_consulted.length > 0 && (
              <details className="mt-6 border-y border-line">
                <summary className="flex cursor-pointer items-center gap-3 py-3">
                  <span className="label text-muted">Fonts consultades ({tf.sources_consulted.length})</span>
                  <span className="ml-auto flex -space-x-1">{tf.sources_consulted.slice(0, 7).map((s) => <SourceLogo key={s.n} url={s.url} name={s.source} size={20} className="ring-2 ring-[var(--bg)]" />)}</span>
                </summary>
                <ul className="space-y-2.5 pb-4">
                  {tf.sources_consulted.map((s) => (
                    <li key={s.n} className="flex items-start gap-2.5 text-[13px] leading-snug">
                      <SourceLogo url={s.url} name={s.source} size={18} className="mt-px" />
                      <span className="min-w-0"><a className="underline underline-offset-4" href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a> <span className="text-muted">— {s.source}</span></span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <p className="label mt-4 text-muted">Actualitzat: {fullDate(tf.completed_at ?? tf.created_at)}{tf.model ? ` / ${tf.model}` : ''}</p>
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
              <button className="label inline-flex items-center gap-1.5 underline underline-offset-4" onClick={run}><Icon name="redo" size={13} />Torna a analitzar</button>
              <button className="label inline-flex items-center gap-1.5 underline underline-offset-4" onClick={() => toggle('tallafocs', tf.id)}><Icon name="bookmark" size={13} fill={isSaved(bookmarks, 'tallafocs', tf.id)} />{isSaved(bookmarks, 'tallafocs', tf.id) ? 'Guardada' : 'Guarda'}</button>
              <button className="label inline-flex items-center gap-1.5 underline underline-offset-4" onClick={() => set({ report: { kind: 'tallafocs', id: tf.id, version: tf.version, label: `Tallafocs v${tf.version}: ${event.title}` } })}><Icon name="flag" size={13} />Informa d’un error</button>
            </div>
          </motion.div>
        )}

        {!running && !tf && (
          <div className="mt-5">
            {event.verification_status === 'en_curs'
              ? <Loader label="Hi ha una investigació en curs" />
              : <Button variant="accent" onClick={run} className="w-full"><Icon name="flame" size={18} />Activa Tallafocs</Button>}
          </div>
        )}
      </div>
    </section>
  )
}
