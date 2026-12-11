import { useEffect, useState } from 'react'
import { cx, haptic, REPORT_TYPES } from '../lib/core'
import { useSubmitReport } from '../lib/data'
import { useStore } from '../lib/store'
import { Button, Icon, Sheet } from './ui'

const TARGET: Record<string, string> = { event: 'Notícia', tallafocs: 'Informe Tallafocs', espurna: 'Espurna', message: 'Resposta de l’Agent', app: 'Aplicació' }

/** Sistema transversal d'informes d'error. */
export default function ReportSheet() {
  const report = useStore((s) => s.report)
  const set = useStore((s) => s.set)
  const toast = useStore((s) => s.toast)
  const submit = useSubmitReport()
  const user = useStore((s) => s.user)
  const [type, setType] = useState('')
  const [explanation, setExplanation] = useState('')
  const [links, setLinks] = useState('')
  const [files, setFiles] = useState<File[]>([])
  useEffect(() => { if (report) { setType(report.kind === 'app' ? 'tecnic' : ''); setExplanation(''); setLinks(''); setFiles([]); submit.reset() } }, [report])

  const send = async () => {
    if (!report || !type) return
    const urls = links.split(/\s+/).filter((l) => /^https?:\/\//.test(l)).slice(0, 6)
    try {
      await submit.mutateAsync({ target_kind: report.kind, target_id: report.id, target_version: report.version, type, explanation: explanation.trim(), links: urls, files })
      haptic('medium')
      toast(user ? 'Informe enviat. El pots seguir des del teu perfil.' : 'Informe enviat. Gràcies per avisar.')
      set({ report: null })
    } catch { /* l'error es mostra a sota */ }
  }

  return (
    <Sheet open={!!report} onClose={() => set({ report: null })} title="Informa d’un error" z={80}>
      {report && (
        <div className="space-y-6 p-5">
          <div className="border-l-2 border-accent pl-3">
            <p className="label text-muted">{TARGET[report.kind]}{report.version ? ` / versió ${report.version}` : ''}</p>
            <p className="mt-1 line-clamp-2 text-[15px] font-bold leading-snug">{report.label}</p>
          </div>
          <fieldset>
            <legend className="label mb-3 text-muted">Tipus d’error</legend>
            <div className="flex flex-wrap gap-2">
              {REPORT_TYPES.map(([v, l]) => (
                <button key={v} type="button" aria-pressed={type === v} onClick={() => { haptic(); setType(v) }}
                  className={cx('h-9 border px-3 text-[13px]', type === v ? 'border-fg bg-fg font-bold text-bg' : 'border-line')}>{l}</button>
              ))}
            </div>
          </fieldset>
          <label className="block">
            <span className="label mb-2 block text-muted">Explicació</span>
            <textarea value={explanation} onChange={(e) => setExplanation(e.target.value)} rows={4} maxLength={2000} placeholder="Què és incorrecte i per què?"
              className="w-full resize-none border border-line bg-transparent p-3 text-[15px] outline-none placeholder:text-muted focus:border-fg" />
          </label>
          <label className="block">
            <span className="label mb-2 block text-muted">Enllaços a fonts alternatives</span>
            <textarea value={links} onChange={(e) => setLinks(e.target.value)} rows={2} placeholder="https://… (un per línia)" inputMode="url"
              className="w-full resize-none border border-line bg-transparent p-3 text-[15px] outline-none placeholder:text-muted focus:border-fg" />
          </label>
          <div hidden={!user}>
            <span className="label mb-2 block text-muted">Evidències adjuntes</span>
            <label className="flex h-12 cursor-pointer items-center gap-2 border border-dashed border-line px-3 text-[14px]">
              <Icon name="clip" size={17} />{files.length ? files.map((f) => f.name).join(', ') : 'Afegeix fitxers (màxim 4)'}
              <input type="file" multiple className="hidden" accept="image/*,.pdf,.docx,.txt" onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, 4))} />
            </label>
          </div>
          {submit.isError && <p className="text-[14px] text-accent">{(submit.error as Error)?.message || 'No s’ha pogut enviar l’informe.'} Torna-ho a provar.</p>}
          <p className="text-[13px] leading-snug text-muted">Els informes poden provocar una nova verificació, però no modifiquen les conclusions sense una revisió de les evidències.</p>
          <Button onClick={send} disabled={!type || submit.isPending} className="w-full">{submit.isPending ? 'Enviant…' : 'Envia l’informe'}</Button>
        </div>
      )}
    </Sheet>
  )
}
