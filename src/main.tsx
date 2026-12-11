import { Component, lazy, StrictMode, Suspense, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { MotionConfig } from 'motion/react'
import { queryClient } from './lib/core'
import App from './App'
import './index.css'

// El panell d'administració és una aplicació independent sota /admin.
const Admin = lazy(() => import('./sections/Admin'))
const isAdmin = location.pathname.startsWith('/admin')

// ── Versions noves ─────────────────────────────────────────────────────────────
// Una app instal·lada es queda en memòria dies sencers. Quan hi ha un desplegament, els fitxers de la versió
// antiga deixen d'existir i les seccions que es carreguen sota demanda (Mapa, Agent) fallarien en blanc.
const reloadOnce = (why: string) => {
  const last = Number(sessionStorage.getItem('vdp-reload') ?? 0)
  if (Date.now() - last < 20_000) return false // evita bucles de recàrrega
  sessionStorage.setItem('vdp-reload', String(Date.now()))
  console.info('[versió] recarregant:', why)
  location.reload()
  return true
}
window.addEventListener('vite:preloadError', (e) => { e.preventDefault(); reloadOnce('fitxer d’una versió antiga') })

const current = [...document.scripts].map((s) => s.src.match(/assets\/index-[\w-]+\.js/)?.[0]).find(Boolean)
let checking = false
async function checkVersion() {
  if (!import.meta.env.PROD || !current || checking || document.visibilityState !== 'visible') return
  checking = true
  try {
    const html = await (await fetch('/', { cache: 'no-store' })).text()
    const live = html.match(/assets\/index-[\w-]+\.js/)?.[0]
    const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName ?? '')
    if (live && live !== current && !typing) reloadOnce('hi ha una versió nova')
  } catch { /* sense xarxa: es torna a provar més tard */ }
  checking = false
}
document.addEventListener('visibilitychange', () => void checkVersion())
setInterval(() => void checkVersion(), 5 * 60_000)

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error) { if (/dynamically imported module|Importing a module script failed|Failed to fetch/i.test(error.message)) reloadOnce('error de càrrega') }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div>
          <p className="display text-[34px]">Alguna cosa ha fallat<span className="text-accent">.</span></p>
          <p className="mx-auto mt-3 max-w-[34ch] text-[15px] leading-snug text-muted">Pot ser que hi hagi una versió nova de l’app. Torna-la a carregar.</p>
          <button className="mt-6 h-12 bg-fg px-6 text-[15px] font-bold text-bg" onClick={() => location.reload()}>Torna a carregar</button>
        </div>
      </div>
    )
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <Boundary>{isAdmin ? <Suspense fallback={null}><Admin /></Suspense> : <App />}</Boundary>
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
)
