import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { CATEGORIES, cx, haptic, POSITIVES } from '../lib/core'
import { useStore, type Theme } from '../lib/store'
import { Button, Foc, Icon, soft, spring } from '../components/ui'

export const THEMES: [Theme, string][] = [['auto', 'Automàtic'], ['light', 'Clar'], ['dark', 'Fosc']]

export function InterestPicker() {
  const interests = useStore((s) => s.interests)
  const set = useStore((s) => s.set)
  return (
    <div className="flex flex-wrap gap-2">
      {[...CATEGORIES, POSITIVES].map(([slug, name]) => {
        const on = interests.includes(slug)
        return (
          <motion.button key={slug} type="button" aria-pressed={on} whileTap={{ scale: 0.94 }} transition={spring}
            onClick={() => { haptic(); set({ interests: on ? interests.filter((i) => i !== slug) : [...interests, slug] }) }}
            className={cx('h-10 border px-3.5 text-[14px]', slug === 'positives' ? cx('positive-block font-bold', on ? 'ring-2 ring-fg ring-offset-2 ring-offset-[var(--bg)]' : 'opacity-80') : on ? 'border-fg bg-fg font-bold text-bg' : 'border-line')}>{name}{slug === 'positives' && <span className="text-accent"> :)</span>}</motion.button>
        )
      })}
    </div>
  )
}

export function ThemePicker() {
  const theme = useStore((s) => s.theme)
  const set = useStore((s) => s.set)
  return (
    <div className="grid grid-cols-3 border border-line">
      {THEMES.map(([t, label]) => (
        <button key={t} type="button" aria-pressed={theme === t} onClick={() => { haptic(); set({ theme: t }) }}
          className={cx('relative h-11 text-[14px]', theme === t ? 'font-bold text-bg' : 'text-fg')}>
          {theme === t && <motion.span layoutId="theme-pick" className="absolute inset-0 bg-fg" transition={spring} />}
          <span className="relative">{label}</span>
        </button>
      ))}
    </div>
  )
}

export function requestLocation(): Promise<boolean> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(false)
    navigator.geolocation.getCurrentPosition(() => { useStore.getState().set({ locationEnabled: true }); resolve(true) }, () => { useStore.getState().set({ locationEnabled: false }); resolve(false) }, { timeout: 8000 })
  })
}

export default function Onboarding() {
  const [step, setStep] = useState(0)
  const set = useStore((s) => s.set)
  const locationEnabled = useStore((s) => s.locationEnabled)
  const finish = () => { haptic('medium'); set({ onboarded: true }) }
  const next = () => { haptic(); step === 2 ? finish() : setStep(step + 1) }

  const steps = [
    <div key="0">
      <p className="label">Punt i Coma<span className="text-accent"> ;</span></p>
      <h1 className="display mt-4 text-[56px] md:text-[84px]">La informació, a prova de foc<span className="text-accent">.</span></h1>
      <p className="mt-6 max-w-[40ch] text-[17px] leading-snug text-muted">Notícies agrupades per esdeveniment, publicades per un mínim de tres fonts independents i contrastades amb els models AINA.</p>
      <ul className="mt-8 space-y-3 text-[15px]">
        <li className="flex items-center gap-3"><Icon name="flame" size={18} className="text-accent" /><span><b>Tallafocs</b> investiga cada afirmació.</span></li>
        <li className="flex items-center gap-3"><Icon name="spark" size={18} className="text-accent" /><span>Les <b>Espurnes</b> marquen els punts conflictius.</span></li>
        <li className="flex items-center gap-3"><Icon name="agent" size={18} className="text-accent" /><span>L’<b>Agent</b> t’ajuda a investigar pel teu compte.</span></li>
      </ul>
    </div>,
    <div key="1">
      <p className="label text-muted">01 / Interessos</p>
      <h2 className="display mt-4 text-[44px]">Què vols seguir?</h2>
      <p className="mb-7 mt-4 max-w-[40ch] text-[15px] leading-snug text-muted">La personalització afecta la selecció temàtica. Mai altera les conclusions de les verificacions.</p>
      <InterestPicker />
    </div>,
    <div key="2">
      <p className="label text-muted">02 / Experiència</p>
      <h2 className="display mt-4 text-[44px]">Al teu gust.</h2>
      <p className="label mb-3 mt-8 text-muted">Aparença</p>
      <ThemePicker />
      <p className="label mb-3 mt-8 text-muted">Ubicació (opcional)</p>
      <button type="button" onClick={() => { haptic(); void requestLocation() }} className={cx('flex h-12 w-full items-center justify-between border px-4 text-[15px]', locationEnabled ? 'border-fg bg-fg font-bold text-bg' : 'border-line')}>
        {locationEnabled ? 'Ubicació activada' : 'Mostra’m notícies de proximitat'}<Icon name={locationEnabled ? 'check' : 'locate'} size={18} />
      </button>
      <p className="mt-3 text-[13px] leading-snug text-muted">La ubicació només s’utilitza al teu dispositiu per centrar el mapa. La pots desactivar quan vulguis.</p>
    </div>,
  ]

  return (
    <motion.div className="fixed inset-0 z-[100] flex flex-col bg-bg" initial={{ opacity: 1 }} exit={{ opacity: 0, y: -24 }} transition={soft}>
      <div className="pt-safe"><Foc active={step === 0} progress={step / 2} height={110} /></div>
      <div className="scroll flex-1 px-6 pt-6">
        <div className="mx-auto max-w-xl">
          <AnimatePresence mode="wait">
            <motion.div key={step} initial={{ opacity: 0, x: 32 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -32 }} transition={soft}>{steps[step]}</motion.div>
          </AnimatePresence>
        </div>
      </div>
      <div className="pb-safe px-6">
        <div className="mx-auto flex max-w-xl items-center gap-4 py-5">
          <div className="flex gap-1.5">{[0, 1, 2].map((i) => <motion.span key={i} animate={{ width: i === step ? 28 : 8, backgroundColor: i === step ? 'var(--accent)' : 'var(--line)' }} className="h-[3px]" transition={spring} />)}</div>
          <button className="label ml-auto py-3 text-muted" onClick={finish}>Omet</button>
          <Button onClick={next}>{step === 2 ? 'Comença' : 'Continua'}<Icon name="arrow" size={18} /></Button>
        </div>
      </div>
    </motion.div>
  )
}
