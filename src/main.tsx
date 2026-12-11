import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { MotionConfig } from 'motion/react'
import { queryClient } from './lib/core'
import App from './App'
import './index.css'

// El panell d'administració és una aplicació independent sota /admin.
const Admin = lazy(() => import('./sections/Admin'))
const isAdmin = location.pathname.startsWith('/admin')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        {isAdmin ? <Suspense fallback={null}><Admin /></Suspense> : <App />}
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
)
