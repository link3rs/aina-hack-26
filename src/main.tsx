import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { MotionConfig } from 'motion/react'
import { queryClient } from './lib/core'
import App from './App'
import { Boundary, reloadOnce, reportError } from './components/Boundary'
import './index.css'

// El panell d'administració és una aplicació independent sota /admin.
const Admin = lazy(() => import('./sections/Admin'))
const isAdmin = location.pathname.startsWith('/admin')

// ── Versions noves ─────────────────────────────────────────────────────────────
// Una app instal·lada es queda en memòria dies sencers. Quan hi ha un desplegament, els fitxers de la versió
// antiga deixen d'existir i les seccions que es carreguen sota demanda (Mapa, Agent) fallarien en blanc.
window.addEventListener('vite:preloadError', (e) => { e.preventDefault(); reloadOnce('fitxer d’una versió antiga') })
window.addEventListener('error', (e) => reportError('window', e.error ?? e.message))
window.addEventListener('unhandledrejection', (e) => reportError('promise', e.reason))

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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <Boundary name="app">{isAdmin ? <Suspense fallback={null}><Admin /></Suspense> : <App />}</Boundary>
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
)
