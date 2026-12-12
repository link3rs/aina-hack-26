// Seguiments: el que has vist i encara no és notícia. L'Agent ho torna a buscar a les 3, 6, 9, 24 i 48 hores.
import { useQuery } from '@tanstack/react-query'
import { api, queryClient } from './core'

export type Watch = {
  id: string; text: string; status: 'actiu' | 'resolt' | 'caducat'; checks_done: number; next_check_at: string
  result_title: string | null; result_body: string | null; result_sources: { url: string; title: string; source: string }[] | null
  resolved_at: string | null; seen_at: string | null; created_at: string
}

/** Identificador d'aquest dispositiu: permet tenir seguiments sense compte. */
export function deviceId() {
  let id = localStorage.getItem('pic-device')
  if (!id) { id = crypto.randomUUID(); localStorage.setItem('pic-device', id) }
  return id
}
const headers = () => ({ 'Content-Type': 'application/json', 'x-device': deviceId() })

export function useWatches() {
  return useQuery({
    queryKey: ['watches'], refetchInterval: 120_000, refetchOnWindowFocus: true,
    queryFn: async () => ((await (await api('/api/watches', { headers: headers() })).json()).watches ?? []) as Watch[],
  })
}
export const unseen = (list?: Watch[]) => (list ?? []).filter((w) => w.status !== 'actiu' && !w.seen_at).length

/** Demana permís d'avisos i en retorna la subscripció (o null si el dispositiu no ho permet o l'usuari diu que no). */
async function pushSubscription(): Promise<PushSubscriptionJSON | null> {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return null
    if ((await Notification.requestPermission()) !== 'granted') return null
    const { key } = await (await fetch('/api/push-key')).json()
    if (!key) return null
    const reg = await navigator.serviceWorker.ready
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }))
    return sub.toJSON()
  } catch { return null }
}

/** Crea un seguiment. `notified` diu si el dispositiu rebrà un avís o només es veurà dins l'app. */
export async function createWatch(text: string): Promise<{ watch: Watch; notified: boolean }> {
  const push = await Promise.race([pushSubscription(), new Promise<null>((r) => setTimeout(() => r(null), 8000))])
  const res = await api('/api/watches', { method: 'POST', headers: headers(), body: JSON.stringify({ text, push }) })
  const json = await res.json()
  if (!res.ok) throw new Error(json.error ?? 'No s’ha pogut crear el seguiment.')
  void queryClient.invalidateQueries({ queryKey: ['watches'] })
  return { watch: json.watch, notified: !!push }
}
export async function watchAction(id: string, action: 'seen' | 'cancel') {
  await api(`/api/watches/${id}/${action}`, { method: 'POST', headers: headers() })
  void queryClient.invalidateQueries({ queryKey: ['watches'] })
}
