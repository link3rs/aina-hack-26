import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useQuery } from '@tanstack/react-query'
import { ago, api, cx, haptic, queryClient, share, stream, supabase, type SourceRef } from '../lib/core'
import { isSaved, useBookmarks, useReact, useToggleBookmark } from '../lib/data'
import { listen, stopListening } from '../lib/audio'
import { useStore } from '../lib/store'
import { createWatch, useWatches, watchAction, type Watch } from '../lib/watches'
import { Icon, IconButton, Loader, Sheet, soft, spring } from '../components/ui'
import { emptyLive, reduceLive, ResearchLive, ResearchResult, resolve, type Live, type LiveClaim, type LiveEspurna } from '../components/Tallafocs'

type Msg = {
  id?: string; role: 'user' | 'assistant'; content: string; citations: SourceRef[]
  research?: { tallafocsId?: string | null; claims: LiveClaim[]; espurnes: LiveEspurna[] } | null
  live?: Live; streaming?: boolean; error?: string; tallafocs?: boolean; verdict?: string; watch?: { text: string; state: 'offer' | 'saving' | 'on' | 'on-silent'; error?: string }; attached?: { filename: string; preview?: string }[]
}
type Attachment = { id: string | null; filename: string; text?: string; preview?: string; key: string }

type Starter = { icon: string; label: string; hint: string; run: 'rumor' | 'photo' | 'voice' | 'link' }
const STARTERS: Starter[] = [
  { icon: 'flame', label: 'Contrasta un rumor', hint: 'Escriu el que has sentit', run: 'rumor' },
  { icon: 'camera', label: 'Fes-li una foto', hint: 'Un titular, una captura', run: 'photo' },
  { icon: 'mic', label: 'Digues-ho en veu alta', hint: 'Et transcric en català', run: 'voice' },
  { icon: 'link', label: 'Enganxa un enllaç', hint: 'Llegeixo la pàgina', run: 'link' },
]
const PHOTO_NOTICE = 'Les fotos s’envien a Google (Gemini) perquè les descrigui. Punt i Coma no les desa.'
const TITLES: [string, string][] = [['Què has sentit', '?'], ['Amb què et puc ajudar', '?'], ['Contrasta qualsevol informació', '.']]
const VERDICT_TEXT: Record<string, { title: string; body: string; alert: boolean }> = {
  'Cap font en parla': { title: 'Cap font ho publica', body: 'No he trobat cap mitjà ni cap font oficial que ho digui. Té l’aparença d’un rumor o d’una notícia falsa.', alert: true },
  'Les fonts ho confirmen': { title: 'Les fonts ho recullen', body: 'Hi ha mitjans que ho publiquen. Obre les fonts per comprovar-ho.', alert: false },
  Inversemblant: { title: 'Inversemblant', body: 'Cap font ho publica i no encaixa amb el que se sap de qui en parla. A sota t’explico per què.', alert: true },
  'Les fonts ho desmenteixen': { title: 'Les fonts ho desmenteixen', body: 'Les fonts donen una dada diferent. A sota tens la correcta.', alert: true },
}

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

const clock = (iso: string) => new Date(iso).toLocaleString('ca', { weekday: 'short', hour: '2-digit', minute: '2-digit' })

/** Un seguiment: pendent (amb l'hora de la propera revisió), resolt (què era, amb fonts) o tancat sense notícies. */
function WatchRow({ w }: { w: Watch }) {
  const [open, setOpen] = useState(false)
  const done = w.status !== 'actiu'
  const fresh = done && !w.seen_at
  return (
    <li className="border-b border-line py-3.5">
      <button type="button" className="flex w-full items-start gap-3 text-left" onClick={() => { haptic(); setOpen(!open); if (fresh) void watchAction(w.id, 'seen') }}>
        <span className={cx('mt-[7px] h-2 w-2 shrink-0', w.status === 'resolt' ? 'bg-accent' : w.status === 'actiu' ? 'border border-fg' : 'bg-[var(--line)]')} />
        <span className="min-w-0 flex-1">
          <span className={cx('block text-[15px] leading-snug', fresh && 'font-bold')}>{w.status === 'resolt' ? w.result_title : w.text}</span>
          <span className="label mt-1 block text-muted">{w.status === 'actiu' ? `Revisió ${w.checks_done + 1} de 5 · ${clock(w.next_check_at)}` : w.status === 'resolt' ? `Ja se sap què era · ${ago(w.resolved_at ?? w.created_at)}` : 'Tancat sense notícies'}</span>
        </span>
        <span className="label mt-1 text-muted">{open ? 'Amaga' : 'Mostra'}</span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden pl-5">
            {done && <p className="mt-3 text-[15px] leading-snug">{w.result_body}</p>}
            <p className="mt-3 text-[13px] leading-snug text-muted">Vas dir: «{w.text}»</p>
            {!!w.result_sources?.length && (
              <ul className="mt-3 space-y-1.5">
                {w.result_sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer" className="text-[14px] leading-snug underline underline-offset-4"><b>{s.source}</b> — {s.title}</a></li>)}
              </ul>
            )}
            <button type="button" className="label mt-3 py-1 text-muted underline underline-offset-4" onClick={() => void watchAction(w.id, 'cancel')}>{done ? 'Treu de la llista' : 'Deixa de seguir-ho'}</button>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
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
  const photoInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const [menu, setMenu] = useState(false)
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

  // La caixa creix fins a tres línies; després el text es desplaça per dins
  useEffect(() => { const el = box.current; if (!el) return; el.style.height = '0px'; el.style.height = `${Math.min(el.scrollHeight, 3 * 24 + 24)}px`; el.classList.toggle('composer-over', el.scrollHeight > 3 * 24 + 24) }, [text, recording])

  // El títol de la pantalla buida va rotant entre les tres variants
  const [title, setTitle] = useState(0)
  const section = useStore((s) => s.section)
  useEffect(() => {
    if (messages.length || section !== 'agent') return
    const t = setInterval(() => setTitle((i) => (i + 1) % TITLES.length), 4200)
    return () => clearInterval(t)
  }, [messages.length === 0, section])

  // Seguiments: el que l'usuari ha vist i encara no és notícia
  const watches = useWatches()
  const follow = async (i: number) => {
    const w = messages[i]?.watch
    if (!w || w.state !== 'offer') return
    haptic('medium')
    const patch = (watch: Msg['watch']) => setMessages((list) => list.map((m, j) => (j === i ? { ...m, watch } : m)))
    patch({ ...w, state: 'saving' })
    try { const r = await createWatch(w.text); patch({ ...w, state: r.notified ? 'on' : 'on-silent' }) }
    catch (e) { patch({ ...w, state: 'offer', error: (e as Error).message }) }
  }

  const patchLast = (fn: (m: Msg) => Msg) => setMessages((list) => list.map((m, i) => (i === list.length - 1 ? fn(m) : m)))

  const send = async (override?: string, regenerate = false) => {
    const message = (override ?? text).trim()
    if ((!message && !attachments.length) || busy || uploading) return
    haptic('medium')
    const mode = tallafocs
    setBusy(true); setText(''); setCited(null)
    setMessages((list) => [...(regenerate ? list.slice(0, -1) : [...list, { role: 'user' as const, content: message, citations: [], attached: attachments.map((a) => ({ filename: a.filename, preview: a.preview })) }]), { role: 'assistant', content: '', citations: [], live: emptyLive(), streaming: true, tallafocs: mode }])
    bottom()
    const ids = attachments.filter((a) => a.id).map((a) => a.id)
    const inline = attachments.filter((a) => !a.id && a.text).map((a) => ({ filename: a.filename, text: a.text }))
    const past = user ? undefined : messages.filter((m) => m.content).slice(-6).map((m) => ({ role: m.role, content: m.content.slice(0, 1500) }))
    setMenu(false)
    setAttachments([])
    abort.current = new AbortController()
    try {
      await stream('/api/agent', { conversationId, message, eventId: context?.eventId, tallafocs: mode, attachmentIds: ids, inline, history: past, regenerate }, (e) => {
        if (e.type === 'meta') setConversationId(e.conversationId)
        else if (e.type === 'done') patchLast((m) => ({ ...m, id: e.messageId, streaming: false, content: typeof e.content === 'string' && e.content ? e.content : m.content, citations: e.citations?.length ? e.citations : m.live?.sources ?? [], research: m.tallafocs && m.live ? { claims: m.live.claims, espurnes: m.live.espurnes } : null }))
        else if (e.type === 'stance') patchLast((m) => ({ ...m, verdict: e.verdict }))
        else if (e.type === 'watch') patchLast((m) => ({ ...m, watch: { text: e.text, state: 'offer' } }))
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
    if (!files?.length) return
    setMenu(false)
    setUploading(true)
    for (const file of [...files].slice(0, 4)) {
      const form = new FormData()
      form.append('file', file)
      const res = await api('/api/attachments', { method: 'POST', body: form })
      const json = await res.json().catch(() => ({}))
      if (res.ok) setAttachments((a) => [...a, { id: json.id ?? null, filename: json.filename, text: json.id ? undefined : json.text, preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined, key: crypto.randomUUID() }])
      else toast(json.error ?? 'No s’ha pogut adjuntar el fitxer')
    }
    setUploading(false)
    for (const el of [fileInput.current, photoInput.current, cameraInput.current]) if (el) el.value = ''
  }

  const dictate = async () => {
    if (recording === 'rec') { recorder.current?.stop(); return }
    if (recording === 'wait') return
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

  const starter = (run: Starter['run']) => {
    haptic()
    if (run === 'photo') cameraInput.current?.click()
    else if (run === 'voice') void dictate()
    else { if (run === 'rumor') setTallafocs(false); setText(run === 'link' ? 'https://' : 'He vist que '); requestAnimationFrame(() => { const el = box.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length) } }) }
  }
  const canSend = (text.trim().length > 0 || attachments.length > 0) && !uploading
  const empty = messages.length === 0
  const saved = conversationId ? isSaved(bookmarks, 'conversation', conversationId) : false

  return (
    <div className="relative flex h-full flex-col">
      <div className="mx-auto flex h-11 w-full max-w-2xl shrink-0 items-center justify-between px-2.5">
        {user ? <button className="label flex h-10 items-center gap-1.5 px-2.5" onClick={() => setHistory(true)}><Icon name="history" size={15} />Converses</button> : <span />}
        <div className="flex">
          {conversationId && <IconButton icon="star" size={18} label={saved ? 'Treu de l’arxiu' : 'Destaca i guarda la conversa'} active={saved} onClick={() => toggleBookmark('conversation', conversationId)} />}
          {!empty && <IconButton icon="plus" size={19} label="Nova conversa" onClick={() => { haptic(); reset() }} />}
        </div>
      </div>

      <div ref={scroller} className="scroll flex-1">
        <div className="mx-auto max-w-2xl px-5 pb-64">
          {empty ? (
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={soft} className="pt-8 md:pt-16">
              <div className="flex min-h-[156px] items-end md:min-h-[240px]">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.h1 key={title} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={{ ...soft, duration: 0.3 }} className="display text-[52px] md:text-[80px]">
                    {TITLES[title][0]}<span className="text-accent">{TITLES[title][1]}</span>
                  </motion.h1>
                </AnimatePresence>
              </div>
              <p className="mt-4 text-[16px] leading-snug text-muted">T’ho contrasto amb fonts.</p>
              <div className="mt-8 grid grid-cols-2 gap-px border border-line bg-[var(--line)]">
                {STARTERS.map((st) => (
                  <motion.button key={st.run} type="button" whileTap={{ scale: 0.97 }} transition={spring} onClick={() => starter(st.run)} className="flex min-h-[112px] flex-col justify-between bg-bg p-3.5 text-left">
                    <Icon name={st.icon} size={22} className={st.run === 'rumor' ? 'text-accent' : ''} />
                    <span>
                      <span className="block text-[15px] font-bold leading-tight">{st.label}</span>
                      <span className="mt-1 block text-[13px] leading-tight text-muted">{st.hint}</span>
                    </span>
                  </motion.button>
                ))}
              </div>
              {!!watches.data?.length && (
                <section className="mt-10">
                  <h2 className="label text-muted">Seguiments</h2>
                  <ul className="mt-3 border-t border-line">
                    {watches.data.map((w) => <WatchRow key={w.id} w={w} />)}
                  </ul>
                </section>
              )}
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
                <motion.div key={i} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="ml-auto w-fit max-w-[88%]">
                  {!!m.attached?.length && <div className="mb-1.5 flex flex-wrap justify-end gap-1.5">{m.attached.map((a, k) => a.preview ? <img key={k} src={a.preview} alt={a.filename} className="h-24 w-24 object-cover" /> : <span key={k} className="label inline-flex items-center gap-1.5 border border-line px-2 py-1.5"><Icon name="doc" size={12} />{a.filename}</span>)}</div>}
                  {m.content && <div className="ml-auto w-fit bg-surface px-4 py-3 text-[16px] leading-snug">{m.content}</div>}
                </motion.div>
              ) : (
                <motion.div key={i} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={soft}>
                  <p className="label mb-3 flex items-center gap-1.5 text-muted"><span className={cx('h-1.5 w-1.5', m.tallafocs || m.research ? 'bg-accent' : 'bg-fg')} />{m.tallafocs || m.research ? 'Agent / Tallafocs' : 'Agent'}</p>
                  {m.tallafocs && m.live && (m.streaming || m.live.steps.length > 0) && <div className="mb-5"><ResearchLive live={m.live} running={!!m.streaming} /></div>}
                  {!m.tallafocs && m.streaming && !m.content && <Loader label={m.live?.steps.at(-1)?.label ?? 'Pensant'} />}
                  {m.verdict && VERDICT_TEXT[m.verdict] && (
                    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={soft} className={cx('mb-4 border-l-2 py-1 pl-3.5', VERDICT_TEXT[m.verdict].alert ? 'border-accent' : 'border-fg')}>
                      <p className="headline text-[22px]">{VERDICT_TEXT[m.verdict].title}</p>
                      <p className="mt-1.5 text-[14px] leading-snug text-muted">{VERDICT_TEXT[m.verdict].body}</p>
                    </motion.div>
                  )}
                  {m.watch && !m.streaming && (
                    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={soft} className="mb-4 border border-fg p-3.5">
                      <p className="label flex items-center gap-1.5"><span className="h-1.5 w-1.5 bg-accent" />Seguiment</p>
                      {m.watch.state === 'on' || m.watch.state === 'on-silent' ? (
                        <p className="mt-2 text-[15px] leading-snug">Seguiment actiu. Ho tornaré a buscar d’aquí a 3, 6, 9, 24 i 48 hores. {m.watch.state === 'on' ? 'T’enviaré un avís quan se sàpiga què era.' : 'Ho veuràs aquí, a l’Agent, quan se sàpiga què era.'}</p>
                      ) : (
                        <>
                          <p className="mt-2 text-[15px] leading-snug">Encara no és notícia. Ho torno a buscar d’aquí a 3, 6, 9, 24 i 48 hores i t’aviso quan se sàpiga què era.</p>
                          <button type="button" disabled={m.watch.state === 'saving'} onClick={() => follow(i)} className="mt-3 flex h-11 w-full items-center justify-center gap-2 bg-fg text-[15px] font-bold text-bg disabled:opacity-60">{m.watch.state === 'saving' ? 'Activant…' : 'Avisa’m quan se sàpiga'}</button>
                          {m.watch.error && <p className="mt-2 text-[13px] text-accent">{m.watch.error}</p>}
                        </>
                      )}
                    </motion.div>
                  )}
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
                      <IconButton icon="share" size={17} label="Comparteix" onClick={() => share('Punt i Coma', location.origin).then(() => navigator.clipboard?.writeText(m.content).catch(() => {}))} />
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

      {/* Caixa d'escriptura flotant: el contingut s'esvaeix per sota amb un degradat */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0">
        <div className="composer-fade h-14" />
        <div className="bg-bg px-3 pb-3">
          <div className="pointer-events-auto relative mx-auto max-w-2xl">
            <AnimatePresence>
              {menu && (
                <motion.div initial={{ opacity: 0, y: 10, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98 }} transition={spring} style={{ transformOrigin: 'bottom left' }}
                  className="absolute bottom-full left-0 z-10 mb-2 w-64 border border-fg bg-bg">
                  {([['camera', 'Fes una foto', () => cameraInput.current?.click()], ['image', 'Tria de la galeria', () => photoInput.current?.click()], ['doc', 'Adjunta un document', () => fileInput.current?.click()]] as [string, string, () => void][]).map(([icon, label, run]) => (
                    <button key={label} type="button" onClick={() => { haptic(); run() }} className="flex h-12 w-full items-center gap-3 border-b border-line px-3.5 text-left text-[15px]"><Icon name={icon} size={19} />{label}</button>
                  ))}
                  <p className="px-3.5 py-2.5 text-[12px] leading-snug text-muted">{PHOTO_NOTICE}</p>
                </motion.div>
              )}
            </AnimatePresence>
            <div className={cx('border bg-bg transition-colors', tallafocs ? 'border-accent' : 'border-fg')}>
              <AnimatePresence initial={false}>
                {(context || attachments.length > 0 || uploading) && (
                  <motion.div initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }} transition={soft} className="overflow-hidden">
                    <div className="flex flex-wrap items-center gap-2 px-3.5 pt-3.5">
                      {context && <span className="label inline-flex max-w-full items-center gap-1.5 border border-line px-2 py-1.5"><Icon name="noticies" size={12} /><span className="truncate">{context.title}</span><button aria-label="Treu el context" onClick={() => setContext(null)}><Icon name="close" size={11} /></button></span>}
                      {attachments.map((a) => a.preview ? (
                        <span key={a.key} className="relative block h-16 w-16">
                          <img src={a.preview} alt={a.filename} className="h-full w-full object-cover" />
                          <button aria-label="Treu la foto" onClick={() => setAttachments((l) => l.filter((x) => x.key !== a.key))} className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center bg-fg text-bg"><Icon name="close" size={10} /></button>
                        </span>
                      ) : (
                        <span key={a.key} className="label inline-flex max-w-full items-center gap-1.5 border border-line px-2 py-1.5"><Icon name="doc" size={12} /><span className="truncate">{a.filename}</span><button aria-label="Treu l’adjunt" onClick={() => setAttachments((l) => l.filter((x) => x.key !== a.key))}><Icon name="close" size={11} /></button></span>
                      ))}
                      {uploading && <Loader label="Llegint" />}
                    </div>
                    {attachments.some((a) => a.preview) && <p className="px-3.5 pt-2 text-[12px] leading-snug text-muted">{PHOTO_NOTICE}</p>}
                  </motion.div>
                )}
              </AnimatePresence>
              <textarea ref={box} value={text} onChange={(e) => setText(e.target.value)} rows={1}
                placeholder={recording === 'rec' ? 'T’escolto…' : recording === 'wait' ? 'Transcrivint…' : tallafocs ? 'Quina afirmació vols investigar a fons?' : 'Pregunta o enganxa un rumor'}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); void send() } }}
                className="composer-text block w-full resize-none bg-transparent px-4 pb-2 pt-4 text-[17px] outline-none placeholder:text-muted" />
              <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-1.5">
                <div className="flex items-center gap-0.5">
                  <input ref={fileInput} type="file" multiple hidden accept=".pdf,.docx,.txt,.md,.csv,text/plain,application/pdf" onChange={(e) => upload(e.target.files)} />
                  <input ref={photoInput} type="file" multiple hidden accept="image/*" onChange={(e) => upload(e.target.files)} />
                  <input ref={cameraInput} type="file" hidden accept="image/*" capture="environment" onChange={(e) => upload(e.target.files)} />
                  <IconButton icon={menu ? 'close' : 'plus'} size={20} label="Afegeix una foto o un document" active={menu} fill={false} onClick={() => { haptic(); setMenu(!menu) }} />
                  <IconButton icon={recording === 'rec' ? 'stop' : 'mic'} size={20} label={recording === 'rec' ? 'Atura el dictat' : 'Dicta'} active={recording !== 'idle'} fill={false} onClick={dictate} className={recording === 'rec' ? 'animate-pulse text-accent' : ''} />
                  <motion.button type="button" aria-pressed={tallafocs} onClick={() => { haptic('medium'); setTallafocs(!tallafocs) }} whileTap={{ scale: 0.94 }} transition={spring}
                    className={cx('label ml-1.5 flex h-9 items-center gap-1.5 border px-3', tallafocs ? 'border-accent bg-accent font-bold text-[#0e0e0c]' : 'border-line text-muted')}>
                    <Icon name="flame" size={15} fill={tallafocs} />Tallafocs
                  </motion.button>
                </div>
                {busy
                  ? <IconButton icon="stop" label="Atura" onClick={() => abort.current?.abort()} className="h-11 w-11 bg-fg !text-bg" />
                  : <IconButton icon="send" label="Envia" onClick={() => send()} className={cx('h-11 w-11 transition-colors', canSend ? 'bg-fg !text-bg' : 'bg-surface !text-muted')} />}
              </div>
            </div>
            <AnimatePresence initial={false}>
              {tallafocs && <motion.p initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="label overflow-hidden text-accent"><span className="block pt-2">Investigació a fons · triga un minut</span></motion.p>}
            </AnimatePresence>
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
