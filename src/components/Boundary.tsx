import { Component, type ReactNode } from 'react'

/** Envia l'error al servidor (només missatge, traça i navegador) per poder diagnosticar fallades en dispositius reals. */
export function reportError(where: string, error: unknown) {
  try {
    const e = error as { message?: string; stack?: string }
    const body = JSON.stringify({ where, message: String(e?.message ?? error).slice(0, 500), stack: String(e?.stack ?? '').slice(0, 1500), ua: navigator.userAgent, standalone: matchMedia('(display-mode: standalone)').matches })
    if (!navigator.sendBeacon?.('/api/client-error', new Blob([body], { type: 'application/json' }))) void fetch('/api/client-error', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true })
  } catch { /* res a fer */ }
}

const STALE = /dynamically imported module|Importing a module script failed|error loading dynamically|Failed to fetch|Unable to preload/i

/** Recarrega un sol cop (mai en bucle) quan falla la càrrega d'un fitxer d'una versió antiga. */
export function reloadOnce(why: string) {
  const last = Number(sessionStorage.getItem('vdp-reload') ?? 0)
  if (Date.now() - last < 20_000) return false
  sessionStorage.setItem('vdp-reload', String(Date.now()))
  console.info('[versió] recarregant:', why)
  location.reload()
  return true
}

/** Conté els errors d'una part de l'app perquè la resta segueixi funcionant, en lloc de deixar la pantalla en blanc. */
export class Boundary extends Component<{ children: ReactNode; name: string; compact?: boolean }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error) {
    reportError(this.props.name, error)
    if (STALE.test(error.message)) reloadOnce('error de càrrega')
  }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div>
          <p className={this.props.compact ? 'headline text-[24px]' : 'display text-[34px]'}>{this.props.compact ? 'Aquesta secció no s’ha pogut carregar' : 'Alguna cosa ha fallat'}<span className="text-accent">.</span></p>
          <p className="mx-auto mt-3 max-w-[34ch] text-[14px] leading-snug text-muted">{error.message.slice(0, 160)}</p>
          <div className="mt-6 flex justify-center gap-3">
            <button className="h-11 border border-fg px-5 text-[14px] font-bold" onClick={() => this.setState({ error: null })}>Torna-ho a provar</button>
            <button className="h-11 bg-fg px-5 text-[14px] font-bold text-bg" onClick={() => location.reload()}>Recarrega</button>
          </div>
        </div>
      </div>
    )
  }
}
