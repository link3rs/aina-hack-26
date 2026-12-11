import { useEffect, useReducer, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { ago, eventUrl, fullDate, haptic, PRECISION, queryClient, share, stream, supabase, type FeedEvent } from '../lib/core'
import { isSaved, useBookmarks, useEvent, useReact, useToggleBookmark } from '../lib/data'
import { listen, stopListening } from '../lib/audio'
import { useStore } from '../lib/store'
import { Button, Icon, IconButton, Loader, Reveal, Skeleton, Status, soft } from '../components/ui'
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
      <div ref={scroller} className="scroll h-full">
        <div className="pt-safe sticky top-0 z-10 flex items-center justify-between bg-bg/95 px-2">
          <IconButton icon="back" label="Torna" onClick={close} className="h-12 w-12" />
          <div className="flex">
            <IconButton icon={playing ? 'stop' : 'listen'} label={playing ? 'Atura' : 'Escolta la notícia'} active={playing} fill={false}
              onClick={() => { if (playing) { stopListening(); setPlaying(false) } else if (event) { setPlaying(true); void listen(`${event.title}. ${event.summary ?? lead?.description ?? ''}`, () => setPlaying(false)).then((ok) => !ok && setPlaying(false)) } }} />
            <IconButton icon="share" label="Comparteix" onClick={() => event && share(event.title, eventUrl(id)).then((r) => r === 'copied' && useStore.getState().toast('Enllaç copiat'))} />
            <IconButton icon="bookmark" label={saved ? 'Elimina de l’arxiu' : 'Guarda'} active={saved} onClick={() => toggle('event', id)} />
          </div>
        </div>

        {error && <p className="headline px-5 py-20 text-[26px]">{(error as Error).message}</p>}

        {event && (
          <article className="mx-auto max-w-3xl pb-40">
            {event.image_url && (
              <figure className="md:px-0">
                <div className="aspect-[4/3] overflow-hidden bg-surface md:aspect-[16/9]">
                  <motion.img layoutId={`img-${id}`} src={event.image_url} alt="" className="h-full w-full object-cover" transition={soft} />
                </div>
                {event.image_credit && <figcaption className="label px-5 pt-2 text-muted md:px-0">Imatge: {event.image_credit}</figcaption>}
              </figure>
            )}
            <motion.div className="px-5 md:px-0" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ ...soft, delay: 0.08 }}>
              <Meta event={event} className="mt-6" />
              <h1 className="headline mt-4 text-[38px] md:text-[64px]">{event.title}</h1>
              <div className="mt-5"><Facts event={event} /></div>
              {event.location_name && event.location_precision && PRECISION[event.location_precision] && (
                <p className="label mt-3 text-muted">{event.location_name} — {PRECISION[event.location_precision]}</p>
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
                <p className="mt-2 text-[14px] text-muted">{event.independent_sources} fonts independents en {event.article_count} articles. Els mitjans d’un mateix grup editor i els teletips d’una mateixa agència compten com una sola font.</p>
                <ul className="mt-4 border-t border-line">
                  {isPending && [0, 1, 2].map((i) => <li key={i} className="border-b border-line py-4"><Skeleton className="h-2.5 w-24" /><Skeleton className="mt-2.5 h-4 w-full" /></li>)}
                  {data?.articles.map((a) => (
                    <li key={a.id} className="border-b border-line">
                      <a href={a.url} target="_blank" rel="noopener noreferrer" className="group flex items-start gap-4 py-4">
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

            <div className="mt-12 flex items-center justify-between border-t border-fg px-5 pt-4 md:px-0">
              <div className="flex items-center gap-1">
                <span className="label mr-2 text-muted">T’ha estat útil?</span>
                <IconButton icon="thumbUp" label="M’ha estat útil" active={value(id) === 1} fill={false} onClick={() => react(id, 1)} />
                <IconButton icon="thumbDown" label="No m’ha estat útil" active={value(id) === -1} fill={false} onClick={() => react(id, -1)} />
              </div>
              <button className="label inline-flex items-center gap-1.5 underline underline-offset-4" onClick={() => useStore.getState().needAuth() && set({ report: { kind: 'event', id, version: event.tallafocs_version, label: event.title } })}>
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
  return (
    <section id="tallafocs" className="scroll-mt-16">
      <div className="flex items-end justify-between gap-4">
        <h3 className="display flex items-center gap-2 text-[30px]"><Icon name="flame" size={26} className="text-accent" />Tallafocs<span className="text-accent">.</span></h3>
        {tf && <span className="label num pb-1.5 text-muted">v{tf.version} / {ago(tf.completed_at ?? tf.created_at)}</span>}
      </div>
      <p className="mt-2 max-w-[56ch] text-[14px] text-muted">Investigació transparent: s’extreuen les afirmacions verificables, es contrasten amb fonts independents i es marquen els punts conflictius. No és una puntuació de veracitat.</p>

      {showLive && <div className="mt-5"><ResearchLive live={live} running={running} /></div>}
      {running && (live.claims.length > 0 || live.espurnes.length > 0) && (
        <ResearchResult claims={live.claims.map((c) => ({ ...c, evidence: resolve(c.evidence, live.sources) }))} espurnes={live.espurnes.map((e) => ({ ...e, evidence: resolve(e.evidence, live.sources) }))} />
      )}
      {running && live.text && <p className="cursor mt-5 text-[17px] leading-snug">{live.text}</p>}
      {error && <p className="mt-5 border border-accent p-4 text-[14px] leading-snug">{error}</p>}

      {!running && tf && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={soft}>
          <div className="mt-5 border-t border-fg pt-4">
            <Status event={event} />
            {tf.conclusion && <p className="mt-3 text-[18px] leading-[1.38]">{tf.conclusion}</p>}
            <p className="label mt-4 text-muted">Última actualització: {fullDate(tf.completed_at ?? tf.created_at)} / {tf.sources_consulted.length} fonts consultades{tf.model ? ` / ${tf.model}` : ''}</p>
          </div>
          <ResearchResult claims={tf.claims} espurnes={tf.espurnes}
            onReportEspurna={(e) => set({ report: { kind: 'espurna', id: e.id, version: tf.version, label: e.claim_text } })} />
          {tf.sources_consulted.length > 0 && (
            <details className="mt-6 border-b border-line pb-3">
              <summary className="label cursor-pointer py-2 text-muted">Fonts consultades durant la investigació ({tf.sources_consulted.length})</summary>
              <ul className="mt-2 space-y-1.5">
                {tf.sources_consulted.map((s) => (
                  <li key={s.n} className="text-[13px] leading-snug"><span className="num text-muted">[{s.n}]</span> <a className="underline underline-offset-4" href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a> <span className="text-muted">— {s.source}</span></li>
                ))}
              </ul>
            </details>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
            <button className="label inline-flex items-center gap-1.5 underline underline-offset-4" onClick={run}><Icon name="redo" size={13} />Torna a analitzar</button>
            <button className="label inline-flex items-center gap-1.5 underline underline-offset-4" onClick={() => toggle('tallafocs', tf.id)}><Icon name="bookmark" size={13} fill={isSaved(bookmarks, 'tallafocs', tf.id)} />{isSaved(bookmarks, 'tallafocs', tf.id) ? 'Investigació guardada' : 'Guarda la investigació'}</button>
            <button className="label inline-flex items-center gap-1.5 underline underline-offset-4" onClick={() => useStore.getState().needAuth() && set({ report: { kind: 'tallafocs', id: tf.id, version: tf.version, label: `Tallafocs v${tf.version}: ${event.title}` } })}><Icon name="flag" size={13} />Informa d’un error</button>
          </div>
        </motion.div>
      )}

      {!running && !tf && (
        <div className="mt-5">
          {event.verification_status === 'en_curs'
            ? <Loader label="Hi ha una investigació en curs" />
            : <Button variant="accent" onClick={run} className="w-full md:w-auto"><Icon name="flame" size={18} />Activa Tallafocs</Button>}
        </div>
      )}
    </section>
  )
}
