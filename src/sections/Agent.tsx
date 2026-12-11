import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useQuery } from '@tanstack/react-query'
import { ago, api, cx, haptic, queryClient, share, stream, supabase, type SourceRef } from '../lib/core'
import { isSaved, useBookmarks, useReact, useToggleBookmark } from '../lib/data'
import { listen, stopListening } from '../lib/audio'
import { useStore } from '../lib/store'
import { Icon, IconButton, Loader, Sheet, soft, spring } from '../components/ui'
import { emptyLive, reduceLive, ResearchLive, ResearchResult, resolve, type Live, type LiveClaim, type LiveEspurna } from '../components/Tallafocs'

type Msg = {
  id?: string; role: 'user' | 'assistant'; content: string; citations: SourceRef[]
  research?: { tallafocsId?: string | null; claims: LiveClaim[]; espurnes: LiveEspurna[] } | null
  live?: Live; streaming?: boolean; error?: string; tallafocs?: boolean
}
type Attachment = { id: string; filename: string }

const SUGGESTIONS = ['Què se sap de l’última notícia destacada d’avui?', 'Contrasta un rumor que he vist a les xarxes', 'Analitza aquesta pàgina: enganxa-hi una URL']

/** Text amb negretes, llistes i citacions [n] accessibles. */
function Rich({ text, onCite }: { text: string; onCite: (n: number) => void }) {
  const inline = (line: string, key: number): ReactNode =>
    line.split(/(\*\*[^*]+\*\*|\[\d+\])/g).map((part, i) => {
      const cite = part.match(/^\[(\d+)\]$/)
      if (cite) return <button key={`${key}-${i}`} onClick={() => onCite(Number(cite[1]))} className="num mx-0.5 inline-grid h-[18px] min-w-[18px] -translate-y-0.5 place-items-center border border-fg px-1 text-[11px] font-bold leading-none hover:bg-fg hover:text-bg" aria-label={`Font ${cite[1]}`}>{cite[1]}</button>
      if (part.startsWith('**')) return <b key={`${key}-${i}`}>{part.slice(2, -2)}</b>
      return part
    })
  return (
    <>
      {text.split(/\n{2,}/).map((block, b) => {
        const lines = block.split('\n').filter(Boolean)
        if (lines.length && lines.every((l) => /^\s*([-*•]|\d+\.)\s+/.test(l)))
          return <ul key={b} className="my-3 space-y-1.5">{lines.map((l, i) => <li key={i} className="flex gap-2.5"><span className="mt-[9px] h-1.5 w-1.5 shrink-0 bg-accent" /><span>{inline(l.replace(/^\s*([-*•]|\d+\.)\s+/, ''), i)}</span></li>)}</ul>
        return <p key={b} className="my-3 first:mt-0 last:mb-0">{lines.map((l, i) => <span key={i}>{i > 0 && <br />}{inline(l.replace(/^#+\s*/, ''), i)}</span>)}</p>
      })}
    </>
  )
}

export default function Agent() {
  const user = useStore((s) => s.user)
  const seed = useStore((s) => s.agentSeed)
  const openConversation = useStore((s) => s.openConversation)
  const set = useStore((s) => s.set)
  const toast = useStore((s) => s.toast)
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [context, setContext] = useState<{ eventId: string; title: string } | null>(null)
  const [messages, setMessages] = useState<Msg[]>([])
  const [text, setText] = useState('')
  const [tallafocs, setTallafocs] = useState(false)
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [recording, setRecording] = useState<'idle' | 'rec' | 'wait'>('idle')
  const [history, setHistory] = useState(false)
  const [speaking, setSpeaking] = useState<number | null>(null)
  const [cited, setCited] = useState<{ msg: number; n: number } | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const abort = useRef<AbortController | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const { data: bookmarks } = useBookmarks()
  const toggleBookmark = useToggleBookmark()
  const { value: reaction, react } = useReact('message')

  const conversations = useQuery({
    queryKey: ['conversations', user?.id], enabled: !!user,
    queryFn: async () => (await supabase.from('conversations').select('id,title,updated_at,event_id').order('updated_at', { ascending: false }).limit(60)).data ?? [],
  })

  const reset = () => { abort.current?.abort(); setConversationId(null); setMessages([]); setContext(null); setAttachments([]); setTallafocs(false); setBusy(false) }
  const bottom = (smooth = true) => requestAnimationFrame(() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }))

  // Conversa iniciada des d'una notícia
  useEffect(() => {
    if (!seed) return
    reset()
    if (seed.eventId) setContext({ eventId: seed.eventId, title: seed.eventTitle ?? 'Notícia' })
    if (seed.text) setText(seed.text)
    if (seed.tallafocs) setTallafocs(true)
    set({ agentSeed: null })
  }, [seed])

  const loadConversation = async (id: string) => {
    reset()
    setHistory(false)
    const [{ data: conv }, { data: rows }] = await Promise.all([
      supabase.from('conversations').select('id,event_id,events(title)').eq('id', id).maybeSingle(),
      supabase.from('messages').select('*').eq('conversation_id', id).order('created_at'),
    ])
    if (!conv) return toast('No s’ha trobat la conversa')
    setConversationId(id)
    if (conv.event_id) setContext({ eventId: conv.event_id, title: (conv.events as unknown as { title: string } | null)?.title ?? 'Notícia' })
    setMessages((rows ?? []).map((m) => ({ id: m.id, role: m.role, content: m.content, citations: m.citations ?? [], research: m.research })))
    bottom(false)
  }
  useEffect(() => { if (openConversation) { void loadConversation(openConversation); set({ openConversation: null }) } }, [openConversation])
  useEffect(() => { if (!user) reset() }, [user?.id])
  const panel = useStore((s) => s.panel)
  useEffect(() => { if (panel === 'historial') { setHistory(true); set({ panel: null }) } }, [panel])

  const patchLast = (fn: (m: Msg) => Msg) => setMessages((list) => list.map((m, i) => (i === list.length - 1 ? fn(m) : m)))

  const send = async (override?: string, regenerate = false) => {
    const message = (override ?? text).trim()
    if (!message || busy || !useStore.getState().needAuth()) return
    haptic('medium')
    const mode = tallafocs
    setBusy(true); setText(''); setCited(null)
    setMessages((list) => [...(regenerate ? list.slice(0, -1) : [...list, { role: 'user' as const, content: message, citations: [] }]), { role: 'assistant', content: '', citations: [], live: emptyLive(), streaming: true, tallafocs: mode }])
    bottom()
    const ids = attachments.map((a) => a.id)
    setAttachments([])
    abort.current = new AbortController()
    try {
      await stream('/api/agent', { conversationId, message, eventId: context?.eventId, tallafocs: mode, attachmentIds: ids, regenerate }, (e) => {
        if (e.type === 'meta') setConversationId(e.conversationId)
        else if (e.type === 'done') patchLast((m) => ({ ...m, id: e.messageId, streaming: false, citations: m.live?.sources ?? [], research: m.tallafocs && m.live ? { claims: m.live.claims, espurnes: m.live.espurnes } : null }))
        else if (e.type === 'error') patchLast((m) => ({ ...m, streaming: false, error: e.message }))
        else {
          if (e.type === 'espurna') haptic()
          patchLast((m) => ({ ...m, live: reduceLive(m.live ?? emptyLive(), e), content: e.type === 'token' ? m.content + e.text : m.content }))
          if (e.type === 'token') bottom(false)
        }
      }, abort.current.signal)
    } catch (e) {
      if ((e as Error).name !== 'AbortError') patchLast((m) => ({ ...m, error: (e as Error).message }))
    }
    patchLast((m) => ({ ...m, streaming: false }))
    setBusy(false)
    void queryClient.invalidateQueries({ queryKey: ['conversations'] })
  }

  const regenerate = async () => {
    const last = messages[messages.length - 1]
    const prompt = [...messages].reverse().find((m) => m.role === 'user')
    if (!prompt || busy) return
    if (last?.id) await supabase.from('messages').delete().eq('id', last.id)
    void send(prompt.content, true)
  }

  const upload = async (files: FileList | null) => {
    if (!files?.length || !useStore.getState().needAuth()) return
    setUploading(true)
    for (const file of [...files].slice(0, 4)) {
      const form = new FormData()
      form.append('file', file)
      const res = await api('/api/attachments', { method: 'POST', body: form })
      const json = await res.json().catch(() => ({}))
      if (res.ok) setAttachments((a) => [...a, { id: json.id, filename: json.filename }])
      else toast(json.error ?? 'No s’ha pogut adjuntar el fitxer')
    }
    setUploading(false)
    if (fileInput.current) fileInput.current.value = ''
  }

  const dictate = async () => {
    if (recording === 'rec') { recorder.current?.stop(); return }
    if (!useStore.getState().needAuth()) return
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true })
      const rec = new MediaRecorder(media)
      const chunks: Blob[] = []
      rec.ondataavailable = (e) => chunks.push(e.data)
      rec.onstop = async () => {
        media.getTracks().forEach((t) => t.stop())
        setRecording('wait')
        const form = new FormData()
        form.append('file', new Blob(chunks, { type: rec.mimeType }), rec.mimeType.includes('mp4') ? 'dictat.m4a' : 'dictat.webm')
        const res = await api('/api/stt', { method: 'POST', body: form })
        const json = await res.json().catch(() => ({}))
        if (res.ok && json.text) setText((t) => (t ? `${t} ` : '') + json.text)
        else toast(res.ok ? 'No s’ha entès l’àudio' : 'La transcripció en català no està disponible ara mateix')
        setRecording('idle')
      }
      recorder.current = rec
      rec.start()
      haptic('medium')
      setRecording('rec')
    } catch { toast('Cal permís per fer servir el micròfon') }
  }

  const empty = messages.length === 0
  const saved = conversationId ? isSaved(bookmarks, 'conversation', conversationId) : false

  return (
    <div className="relative flex h-full flex-col">
      <div className="mx-auto flex h-11 w-full max-w-2xl shrink-0 items-center justify-between px-2.5">
        <button className="label flex h-10 items-center gap-1.5 px-2.5" onClick={() => useStore.getState().needAuth() && setHistory(true)}><Icon name="history" size={15} />Converses</button>
        <div className="flex">
          {conversationId && <IconButton icon="star" size={18} label={saved ? 'Treu de l’arxiu' : 'Destaca i guarda la conversa'} active={saved} onClick={() => toggleBookmark('conversation', conversationId)} />}
          {!empty && <IconButton icon="plus" size={19} label="Nova conversa" onClick={() => { haptic(); reset() }} />}
        </div>
      </div>

      <div ref={scroller} className="scroll flex-1">
        <div className="mx-auto max-w-2xl px-5 pb-56">
          {empty ? (
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={soft} className="pt-8 md:pt-16">
              <p className="label text-muted">Agent d’investigació</p>
              <h1 className="display mt-3 text-[52px] md:text-[80px]">Què vols investigar<span className="text-accent">?</span></h1>
              <p className="mt-5 max-w-[44ch] text-[15px] leading-snug text-muted">Pregunta sobre l’actualitat, enganxa una URL, adjunta un document o dicta la consulta. Activa Tallafocs per a una investigació amb contrast de fonts.</p>
              <div className="mt-8 border-t border-line">
                {SUGGESTIONS.map((s) => (
                  <button key={s} onClick={() => { haptic(); setText(s.includes('URL') ? 'Analitza aquesta pàgina: ' : s) }} className="flex w-full items-center justify-between gap-4 border-b border-line py-3.5 text-left text-[15px]">{s}<Icon name="arrow" size={16} className="shrink-0 text-muted" /></button>
                ))}
              </div>
              {!!conversations.data?.length && (
                <section className="mt-10">
                  <div className="flex items-end justify-between">
                    <h2 className="label text-muted">Les teves converses</h2>
                    {conversations.data.length > 5 && <button className="label underline underline-offset-4" onClick={() => setHistory(true)}>Totes ({conversations.data.length})</button>}
                  </div>
                  <ul className="mt-3 border-t border-line">
                    {conversations.data.slice(0, 5).map((c) => (
                      <li key={c.id} className="border-b border-line">
                        <button className="flex w-full items-center gap-3 py-3.5 text-left" onClick={() => { haptic(); void loadConversation(c.id) }}>
                          <Icon name="history" size={16} className="shrink-0 text-muted" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[15px] font-bold">{c.title}</span>
                            <span className="label mt-1 block text-muted">{ago(c.updated_at)}{c.event_id ? ' / sobre una notícia' : ''}</span>
                          </span>
                          <Icon name="arrow" size={15} className="shrink-0 text-muted" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </motion.div>
          ) : (
            <div className="space-y-8 pt-4">
              {messages.map((m, i) => m.role === 'user' ? (
                <motion.div key={i} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="ml-auto w-fit max-w-[88%] bg-surface px-4 py-3 text-[16px] leading-snug">{m.content}</motion.div>
              ) : (
                <motion.div key={i} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={soft}>
                  <p className="label mb-3 flex items-center gap-1.5 text-muted"><span className={cx('h-1.5 w-1.5', m.tallafocs || m.research ? 'bg-accent' : 'bg-fg')} />{m.tallafocs || m.research ? 'Agent / Tallafocs' : 'Agent'}</p>
                  {m.tallafocs && m.live && (m.streaming || m.live.steps.length > 0) && <div className="mb-5"><ResearchLive live={m.live} running={!!m.streaming} /></div>}
                  {!m.tallafocs && m.streaming && !m.content && <Loader label={m.live?.steps.at(-1)?.label ?? 'Pensant'} />}
                  {m.content && <div className={cx('text-[17px] leading-[1.45]', m.streaming && 'cursor')}><Rich text={m.content} onCite={(n) => setCited(cited?.msg === i && cited.n === n ? null : { msg: i, n })} /></div>}
                  {m.error && <p className="mt-3 border border-accent p-3 text-[14px] leading-snug">{m.error}</p>}
                  {(() => {
                    const sources = m.citations.length ? m.citations : m.live?.sources ?? []
                    const research = m.research ?? (m.tallafocs && m.live ? { claims: m.live.claims, espurnes: m.live.espurnes } : null)
                    return (
                      <>
                        {research && (research.claims.length > 0 || research.espurnes.length > 0) && (
                          <ResearchResult claims={research.claims.map((c) => ({ ...c, evidence: resolve(c.evidence, sources) }))} espurnes={research.espurnes.map((e) => ({ ...e, evidence: resolve(e.evidence, sources) }))} />
                        )}
                        {sources.length > 0 && !m.streaming && (
                          <details className="mt-4 border-y border-line" open={cited?.msg === i}>
                            <summary className="label cursor-pointer py-3 text-muted">Fonts ({sources.length})</summary>
                            <ol className="space-y-2 pb-3">
                              {sources.map((s) => (
                                <li key={s.n} className={cx('flex gap-2.5 text-[14px] leading-snug', cited?.msg === i && cited.n === s.n && 'bg-surface outline outline-4 outline-[var(--surface)]')}>
                                  <span className="num w-5 shrink-0 font-bold">{s.n}</span>
                                  {s.url.startsWith('attachment:') ? <span>{s.title} <span className="text-muted">— {s.source}</span></span>
                                    : <a href={s.url} target="_blank" rel="noopener noreferrer" className="min-w-0"><span className="underline underline-offset-4">{s.title}</span> <span className="text-muted">— {s.source}</span></a>}
                                </li>
                              ))}
                            </ol>
                          </details>
                        )}
                      </>
                    )
                  })()}
                  {!m.streaming && (m.content || m.error) && (
                    <div className="-ml-2.5 mt-2 flex items-center">
                      <IconButton icon="copy" size={17} label="Copia" onClick={() => navigator.clipboard.writeText(m.content).then(() => toast('Resposta copiada'))} />
                      <IconButton icon="share" size={17} label="Comparteix" onClick={() => share('Veu del Poble', location.origin).then(() => navigator.clipboard?.writeText(m.content).catch(() => {}))} />
                      <IconButton icon={speaking === i ? 'stop' : 'listen'} size={17} label={speaking === i ? 'Atura' : 'Escolta'} active={speaking === i} fill={false}
                        onClick={() => { if (speaking === i) { stopListening(); setSpeaking(null) } else { setSpeaking(i); void listen(m.content.replace(/\[\d+\]/g, ''), () => setSpeaking(null)).then((ok) => !ok && setSpeaking(null)) } }} />
                      {i === messages.length - 1 && <IconButton icon="redo" size={17} label="Regenera" onClick={regenerate} />}
                      {m.id && <>
                        <IconButton icon="thumbUp" size={17} label="Bona resposta" active={reaction(m.id) === 1} fill={false} onClick={() => react(m.id!, 1)} />
                        <IconButton icon="thumbDown" size={17} label="Mala resposta" active={reaction(m.id) === -1} fill={false} onClick={() => react(m.id!, -1)} />
                        <IconButton icon="flag" size={17} label="Informa d’un error" onClick={() => set({ report: { kind: 'message', id: m.id, label: m.content.slice(0, 120) } })} />
                        {m.research?.tallafocsId && <IconButton icon="bookmark" size={17} label="Guarda la investigació" active={isSaved(bookmarks, 'tallafocs', m.research.tallafocsId)} onClick={() => toggleBookmark('tallafocs', m.research!.tallafocsId!)} />}
                      </>}
                    </div>
                  )}
                </motion.div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Caixa d'escriptura flotant */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 px-3 pb-3">
        <div className="pointer-events-auto mx-auto max-w-2xl border border-fg bg-bg">
          <AnimatePresence initial={false}>
            {(context || attachments.length > 0 || uploading) && (
              <motion.div initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }} transition={soft} className="overflow-hidden">
                <div className="flex flex-wrap gap-2 border-b border-line p-2.5">
                  {context && <span className="label inline-flex max-w-full items-center gap-1.5 border border-line px-2 py-1.5"><Icon name="noticies" size={12} /><span className="truncate">{context.title}</span><button aria-label="Treu el context" onClick={() => setContext(null)}><Icon name="close" size={11} /></button></span>}
                  {attachments.map((a) => <span key={a.id} className="label inline-flex max-w-full items-center gap-1.5 border border-line px-2 py-1.5"><Icon name="clip" size={12} /><span className="truncate">{a.filename}</span><button aria-label="Treu l’adjunt" onClick={() => setAttachments((l) => l.filter((x) => x.id !== a.id))}><Icon name="close" size={11} /></button></span>)}
                  {uploading && <Loader label="Llegint el document" />}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={1} placeholder={tallafocs ? 'Quina afirmació vols contrastar?' : 'Escriu una pregunta o enganxa una URL'}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); void send() } }}
            ref={(el) => { if (el) { el.style.height = '0px'; el.style.height = `${Math.min(el.scrollHeight, 140)}px` } }}
            className="block max-h-[140px] w-full resize-none bg-transparent px-3.5 pt-3.5 text-[16px] leading-snug outline-none placeholder:text-muted" />
          <div className="flex items-center justify-between p-1.5">
            <div className="flex items-center">
              <input ref={fileInput} type="file" multiple hidden accept=".pdf,.docx,.txt,.md,.csv,text/plain,application/pdf" onChange={(e) => upload(e.target.files)} />
              <IconButton icon="clip" size={19} label="Adjunta un document" onClick={() => fileInput.current?.click()} />
              <IconButton icon={recording === 'rec' ? 'stop' : 'mic'} size={19} label={recording === 'rec' ? 'Atura el dictat' : 'Dicta'} active={recording !== 'idle'} fill={false} onClick={dictate} className={recording === 'rec' ? 'animate-pulse' : ''} />
              <motion.button type="button" aria-pressed={tallafocs} onClick={() => { haptic('medium'); setTallafocs(!tallafocs) }} whileTap={{ scale: 0.94 }} transition={spring}
                className={cx('label ml-1 flex h-8 items-center gap-1.5 border px-2.5', tallafocs ? 'border-accent bg-accent font-bold text-[#0e0e0c]' : 'border-line text-muted')}>
                <Icon name="flame" size={14} fill={tallafocs} />Tallafocs
              </motion.button>
            </div>
            {busy
              ? <IconButton icon="stop" label="Atura" onClick={() => abort.current?.abort()} className="bg-fg !text-bg" />
              : <IconButton icon="send" label="Envia" onClick={() => send()} className={cx('transition-colors', text.trim() ? 'bg-fg !text-bg' : 'bg-surface !text-muted')} />}
          </div>
        </div>
      </div>

      <Sheet open={history} onClose={() => setHistory(false)} title="Historial de converses" full>
        <ul className="px-5">
          {conversations.isPending && <li className="py-8"><Loader /></li>}
          {conversations.data?.length === 0 && <li className="py-10 text-[15px] text-muted">Encara no tens cap conversa.</li>}
          {conversations.data?.map((c) => (
            <li key={c.id} className="flex items-center gap-2 border-b border-line">
              <button className="min-w-0 flex-1 py-3.5 text-left" onClick={() => loadConversation(c.id)}>
                <span className="block truncate text-[15px] font-bold">{c.title}</span>
                <span className="label mt-1.5 block text-muted">{ago(c.updated_at)}{c.event_id ? ' / sobre una notícia' : ''}</span>
              </button>
              <IconButton icon="trash" size={16} label="Elimina la conversa" onClick={async () => { await supabase.from('conversations').delete().eq('id', c.id); if (c.id === conversationId) reset(); void queryClient.invalidateQueries({ queryKey: ['conversations'] }) }} />
            </li>
          ))}
        </ul>
      </Sheet>
    </div>
  )
}
