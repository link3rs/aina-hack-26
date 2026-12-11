import { api } from './core'
import { useStore } from './store'

let current: HTMLAudioElement | null = null

export function stopListening() {
  current?.pause()
  current = null
}

/** Llegeix un text amb la veu catalana de Matxa. Retorna false si no ha estat possible. */
export async function listen(text: string, onEnd?: () => void): Promise<boolean> {
  const { needAuth, toast } = useStore.getState()
  if (!needAuth()) return false
  stopListening()
  try {
    const res = await api('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error)
    const audio = new Audio(URL.createObjectURL(await res.blob()))
    current = audio
    audio.onended = () => { current = null; onEnd?.() }
    await audio.play()
    return true
  } catch {
    toast('La veu catalana no està disponible ara mateix')
    onEnd?.()
    return false
  }
}
