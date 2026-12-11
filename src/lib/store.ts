import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { User } from '@supabase/supabase-js'
import type { FeedEvent, ReportTarget } from './core'

export type Section = 'noticies' | 'mapa' | 'agent'
export type Panel = 'arxiu' | 'perfil' | 'notificacions' | 'auth' | 'historial' | 'menu' | 'compte' | null
export type Theme = 'auto' | 'light' | 'dark'
export type NotifyPrefs = Record<'saved_updates' | 'new_espurnes' | 'corrections' | 'tallafocs_done' | 'reports' | 'interests', boolean>
export type AgentSeed = { eventId?: string; eventTitle?: string; text?: string; tallafocs?: boolean }

type State = {
  // Navegació (no es persisteix; cada secció conserva el seu estat perquè mai es desmunta)
  section: Section
  detail: { id: string; focus?: 'tallafocs' | 'espurnes' | 'fonts'; preview?: FeedEvent } | null
  panel: Panel
  report: ReportTarget | null
  menu: { event: FeedEvent; rect: DOMRect } | null
  agentSeed: AgentSeed | null
  openConversation: string | null
  mapFocus: { lat: number; lng: number; id: string } | null
  toasts: { id: number; text: string }[]
  user: User | null
  isAdmin: boolean
  authReady: boolean
  // Preferències (persistides localment i sincronitzades amb Supabase)
  theme: Theme
  interests: string[]
  onboarded: boolean
  locationEnabled: boolean
  notify: NotifyPrefs
  moreLike: string[]
  lessLike: string[]
  hiddenLocal: string[]
  set: (p: Partial<State>) => void
  go: (s: Section) => void
  openDetail: (id: string, opts?: { focus?: 'tallafocs' | 'espurnes' | 'fonts'; preview?: FeedEvent }) => void
  askAgent: (seed: AgentSeed) => void
  toast: (text: string) => void
  /** Retorna true si hi ha sessió; si no, obre l'accés. */
  needAuth: () => boolean
}

let toastId = 0

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      section: 'noticies', detail: null, panel: null, report: null, menu: null, agentSeed: null, openConversation: null, mapFocus: null,
      toasts: [], user: null, isAdmin: false, authReady: false,
      theme: 'auto', interests: [], onboarded: false, locationEnabled: false,
      notify: { saved_updates: true, new_espurnes: true, corrections: true, tallafocs_done: true, reports: true, interests: false },
      moreLike: [], lessLike: [], hiddenLocal: [],
      set: (p) => set(p),
      go: (section) => set({ section, detail: null, panel: null, menu: null }),
      openDetail: (id, opts) => set({ detail: { id, ...opts }, menu: null, panel: null }),
      askAgent: (agentSeed) => set({ agentSeed, section: 'agent', detail: null, panel: null, menu: null }),
      toast: (text) => {
        const id = ++toastId
        set({ toasts: [...get().toasts, { id, text }] })
        setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== id) }), 2600)
      },
      needAuth: () => {
        if (get().user) return true
        set({ panel: 'auth', menu: null })
        return false
      },
    }),
    {
      name: 'vdp',
      partialize: (s) => ({ theme: s.theme, interests: s.interests, onboarded: s.onboarded, locationEnabled: s.locationEnabled, notify: s.notify, moreLike: s.moreLike, lessLike: s.lessLike, hiddenLocal: s.hiddenLocal }),
    },
  ),
)

export function applyTheme(theme: Theme) {
  const dark = theme === 'dark' || (theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', dark ? '#0C0C0B' : '#F4F2EC'))
  return dark
}
