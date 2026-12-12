import { useEffect, useRef, useState } from 'react'
import { Map as MlMap, setWorkerUrl, type GeoJSONSource, type MapLayerMouseEvent, type MapMouseEvent } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
// El worker de MapLibre s'empaqueta amb Vite: la resolució relativa pròpia no sobreviu al bundling.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { AnimatePresence, motion } from 'motion/react'
import { ago, catName, CATEGORIES, cx, haptic, PRECISION, reducedMotion, supabase, type FeedEvent } from '../lib/core'
import { useStore } from '../lib/store'
import { reportError } from '../components/Boundary'
import { Icon, IconButton, Status, soft, spring } from '../components/ui'

const STYLE = { light: 'https://tiles.openfreemap.org/styles/positron', dark: 'https://tiles.openfreemap.org/styles/dark' }
const INK = { light: { fg: '#0e0e0c', bg: '#f4f2ec' }, dark: { fg: '#edebe4', bg: '#0c0c0b' } }
const ACCENT = '#ff4a1c'
const HOME: { center: [number, number]; zoom: number } = { center: [1.75, 41.75], zoom: 7.1 }
const PERIODS: [number, string][] = [[24, '24 h'], [72, '3 dies'], [168, '7 dies']]

const isDark = () => document.documentElement.dataset.theme === 'dark'

/** Les notícies que comparteixen exactament el mateix punt (mateix municipi o territori) es reparteixen
 *  en espiral al voltant, perquè es vegin totes. La primera es queda al punt real. */
type Placed = { e: FeedEvent; lng: number; lat: number; n: number }
function spread(list: FeedEvent[]): Placed[] {
  // L'ordre dins de cada punt és fix (per identificador): cada notícia surt sempre al mateix lloc,
  // sigui quina sigui l'àrea visible o l'ordre en què arribin les dades.
  const sorted = [...list].sort((a, b) => (a.id < b.id ? -1 : 1))
  const total = new Map<string, number>()
  for (const e of sorted) total.set(`${e.lng},${e.lat}`, (total.get(`${e.lng},${e.lat}`) ?? 0) + 1)
  const seen = new Map<string, number>()
  const out: Placed[] = []
  for (const e of sorted) {
    const key = `${e.lng},${e.lat}`
    const i = seen.get(key) ?? 0
    seen.set(key, i + 1)
    // Lloc exacte (un edifici, una plaça): totes les notícies són realment allà → un sol cercle amb el nombre.
    if (e.location_precision === 'exacta') { if (!i) out.push({ e, lng: e.lng!, lat: e.lat!, n: total.get(key)! }); continue }
    if (!i) { out.push({ e, lng: e.lng!, lat: e.lat!, n: 1 }); continue }
    const wide = e.location_precision === 'pais' || e.location_precision === 'regio' ? 6 : e.location_precision === 'comarca' ? 2.5 : 1
    // Dins d'un municipi el repartiment es queda a menys d'un quilòmetre del centre: més enllà, en ciutats de costa,
    // els punts acabaven dibuixats al mar. Les ubicacions de regió o país sí que es reparteixen àmpliament.
    const r = wide === 1 ? Math.min(0.0028 * Math.sqrt(i), 0.008) : 0.011 * wide * Math.sqrt(i), a = i * 2.39996
    out.push({ e, lng: e.lng! + (r * Math.cos(a)) / Math.cos((e.lat! * Math.PI) / 180), lat: e.lat! + r * Math.sin(a), n: 1 })
  }
  return out
}

const ME_BLUE = '#1a73ff'
let meAt: [number, number] | null = null
const meData = () => ({ type: 'FeatureCollection' as const, features: meAt ? [{ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: meAt }, properties: {} }] : [] })

function install(map: MlMap) {
  if (map.getSource('events')) return
  const ink = INK[isDark() ? 'dark' : 'light']
  map.addSource('events', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, cluster: true, clusterRadius: 14, clusterMinPoints: 12, clusterMaxZoom: 17, clusterProperties: { total: ['+', ['get', 'n']] } })
  // La teva ubicació: rodona blava, per sota de les notícies perquè no en tapi cap
  map.addSource('me', { type: 'geojson', data: meData() })
  map.addLayer({ id: 'me-halo', type: 'circle', source: 'me', paint: { 'circle-radius': 20, 'circle-color': ME_BLUE, 'circle-opacity': 0.18 } })
  map.addLayer({ id: 'me-dot', type: 'circle', source: 'me', paint: { 'circle-radius': 7, 'circle-color': ME_BLUE, 'circle-stroke-width': 2.5, 'circle-stroke-color': '#ffffff' } })
  map.addLayer({ id: 'points', type: 'circle', source: 'events', filter: ['!', ['has', 'point_count']], layout: { 'circle-sort-key': ['get', 'n'] }, paint: {
    // El zoom ha d'anar a dalt de tot de l'expressió (norma de MapLibre)
    'circle-radius': ['interpolate', ['linear'], ['zoom'],
      5, ['case', ['>', ['get', 'n'], 1], ['step', ['get', 'n'], 11, 5, 14, 10, 17], 4],
      10, ['case', ['>', ['get', 'n'], 1], ['step', ['get', 'n'], 12, 5, 15, 10, 18], 7]],
    'circle-color': ['case', ['>', ['get', 'n'], 1], ink.fg, ['>', ['get', 'espurnes'], 0], ACCENT, ink.fg],
    'circle-stroke-width': 2,
    'circle-stroke-color': ink.bg,
  } })
  // Diverses notícies al mateix lloc exacte: el nombre dins del cercle
  map.addLayer({ id: 'stack-count', type: 'symbol', source: 'events', filter: ['all', ['!', ['has', 'point_count']], ['>', ['get', 'n'], 1]], layout: {
    'text-field': ['to-string', ['get', 'n']], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-allow-overlap': true,
  }, paint: { 'text-color': ink.bg } })
  // Els grups van per sobre dels punts solts: el cercle gran sempre queda davant
  map.addLayer({ id: 'clusters', type: 'circle', source: 'events', filter: ['has', 'point_count'], paint: {
    'circle-color': ink.fg, 'circle-radius': ['step', ['get', 'total'], 15, 5, 20, 15, 26], 'circle-stroke-width': 2, 'circle-stroke-color': ink.bg,
  } })
  map.addLayer({ id: 'cluster-count', type: 'symbol', source: 'events', filter: ['has', 'point_count'], layout: {
    'text-field': ['to-string', ['get', 'total']], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-allow-overlap': true,
  }, paint: { 'text-color': ink.bg } })
}

setWorkerUrl(workerUrl)

export default function MapView() {
  const el = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MlMap | null>(null)
  const eventsRef = useRef<FeedEvent[]>([])
  const cache = useRef<{ key: string; byId: Map<string, FeedEvent> }>({ key: '', byId: new Map() })
  const [events, setEvents] = useState<FeedEvent[]>([])
  const [picked, setPicked] = useState<FeedEvent[]>([])
  const [inView, setInView] = useState(0)
  const [hours, setHours] = useState(168)
  const [cat, setCat] = useState('')
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const filters = useRef({ hours, cat })
  filters.current = { hours, cat }
  const section = useStore((s) => s.section)
  const theme = useStore((s) => s.theme)
  const mapFocus = useStore((s) => s.mapFocus)
  const locationEnabled = useStore((s) => s.locationEnabled)
  const { openDetail, toast, set } = useStore.getState()

  const render = (list: FeedEvent[]) => {
    eventsRef.current = list
    setEvents(list)
    const placed = spread(list)
    const vb = mapRef.current?.getBounds()
    setInView(vb ? placed.filter((p) => vb.contains([p.lng, p.lat])).reduce((sum, p) => sum + p.n, 0) : list.length)
    ;(mapRef.current?.getSource('events') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: placed.map(({ e, lng, lat, n }) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lng, lat] }, properties: { id: e.id, k: `${e.lng},${e.lat}`, n, espurnes: e.espurnes_count, approx: e.location_precision === 'pais' || e.location_precision === 'regio' } })),
    })
  }

  // Actualitza les notícies segons l'àrea visible
  const load = async () => {
    const map = mapRef.current
    if (!map) return
    const b = map.getBounds()
    const { hours, cat } = filters.current
    const key = `${hours}|${cat}`
    // Es demana una àrea més gran que la visible: els punts repartits al voltant d'un municipi
    // es dibuixen una mica lluny de la seva coordenada real i no han de desaparèixer en acostar-s'hi.
    const padX = (b.getEast() - b.getWest()) * 0.5 + 0.6, padY = (b.getNorth() - b.getSouth()) * 0.5 + 0.6
    const { data, error } = await supabase.rpc('events_in_bbox', {
      min_lng: Math.max(b.getWest() - padX, -180), min_lat: Math.max(b.getSouth() - padY, -85), max_lng: Math.min(b.getEast() + padX, 180), max_lat: Math.min(b.getNorth() + padY, 85),
      cats: cat ? [cat] : null, since: new Date(Date.now() - hours * 3600_000).toISOString(),
    })
    if (error || key !== `${filters.current.hours}|${filters.current.cat}`) return
    // Les notícies ja carregades es conserven: moure o ampliar el mapa només n'afegeix.
    if (cache.current.key !== key) cache.current = { key, byId: new Map() }
    for (const e of (data ?? []) as FeedEvent[]) cache.current.byId.set(e.id, e)
    render([...cache.current.byId.values()])
  }

  useEffect(() => {
    const map = new MlMap({ container: el.current!, style: STYLE[isDark() ? 'dark' : 'light'], center: HOME.center, zoom: HOME.zoom, attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, maxZoom: 15, pixelRatio: Math.min(devicePixelRatio || 1, 2), fadeDuration: 0 })
    mapRef.current = map
    map.on('error', (e) => reportError('mapa', e.error ?? e))
    map.getCanvas().addEventListener('webglcontextlost', () => reportError('mapa', new Error('webglcontextlost')))
    map.touchZoomRotate.disableRotation()
    let t = 0
    map.on('style.load', () => { install(map); render(eventsRef.current); void load() })
    map.on('moveend', () => { clearTimeout(t); t = window.setTimeout(load, 250) })
    map.on('click', 'points', (e: MapLayerMouseEvent) => {
      const props = e.features?.[0]?.properties
      const id = props?.id
      const ev = eventsRef.current.find((x) => x.id === id)
      // Diverses notícies al mateix lloc exacte: es llisten totes
      const same = ev && props?.n > 1 ? eventsRef.current.filter((x) => x.location_precision === 'exacta' && `${x.lng},${x.lat}` === props!.k) : null
      if (ev && same) { haptic(); setPicked(same); map.easeTo({ center: [ev.lng!, ev.lat!], offset: [0, -90], duration: reducedMotion() ? 0 : 500 }); return }
      if (ev) { haptic(); setPicked([ev]); map.easeTo({ center: [ev.lng!, ev.lat!], offset: [0, -90], duration: reducedMotion() ? 0 : 500 }) }
    })
    map.on('click', 'clusters', async (e: MapLayerMouseEvent) => {
      const f = e.features?.[0]
      if (!f) return
      haptic()
      const src = map.getSource('events') as GeoJSONSource
      const clusterId = f.properties!.cluster_id as number
      const center = (f.geometry as unknown as { coordinates: [number, number] }).coordinates
      const leaves = await src.getClusterLeaves(clusterId, 40, 0)
      const coords = new Set(leaves.map((l) => l.properties!.k as string))
      // Diverses notícies del mateix lloc: es llisten totes.
      if (coords.size === 1 || map.getZoom() >= 12.5) {
        const ids = new Set(leaves.map((l) => l.properties!.id))
        const stacks = new Set(leaves.filter((l) => l.properties!.n > 1).map((l) => l.properties!.k as string))
        setPicked(eventsRef.current.filter((x) => ids.has(x.id) || (x.location_precision === 'exacta' && stacks.has(`${x.lng},${x.lat}`))))
        map.easeTo({ center, offset: [0, -90], duration: reducedMotion() ? 0 : 500 })
      } else {
        const zoom = await src.getClusterExpansionZoom(clusterId)
        map.easeTo({ center, zoom: Math.min(zoom + 0.4, 14), duration: reducedMotion() ? 0 : 650 })
      }
    })
    map.on('click', (e: MapMouseEvent) => { if (!map.queryRenderedFeatures(e.point, { layers: ['points', 'clusters'] }).length) setPicked([]) })
    for (const layer of ['points', 'clusters']) {
      map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer' })
      map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = '' })
    }
    return () => { clearTimeout(t); map.remove(); mapRef.current = null }
  }, [])

  useEffect(() => { void load() }, [hours, cat])
  useEffect(() => { if (section === 'mapa') mapRef.current?.resize() }, [section])
  // Canvi de tema: la cartografia segueix el mode clar/fosc (després que l'App l'hagi aplicat)
  const styleDark = useRef(isDark())
  useEffect(() => {
    const sync = () => {
      const dark = isDark()
      if (!mapRef.current || dark === styleDark.current) return
      styleDark.current = dark
      mapRef.current.setStyle(STYLE[dark ? 'dark' : 'light'])
    }
    const t = setTimeout(sync, 60)
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const later = () => setTimeout(sync, 60)
    mq.addEventListener('change', later)
    return () => { clearTimeout(t); mq.removeEventListener('change', later) }
  }, [theme])

  // Enfoca una notícia concreta («Veure al mapa»)
  useEffect(() => {
    const map = mapRef.current
    if (!mapFocus || !map) return
    map.flyTo({ center: [mapFocus.lng, mapFocus.lat], zoom: 9.5, offset: [0, -90], duration: reducedMotion() ? 0 : 1400 })
    void supabase.from('event_feed').select('*').eq('id', mapFocus.id).maybeSingle().then(({ data }) => { if (data) setPicked([data as FeedEvent]) })
    set({ mapFocus: null })
  }, [mapFocus])

  const locate = () => {
    haptic()
    if (!navigator.geolocation) return toast('Aquest dispositiu no ofereix ubicació')
    navigator.geolocation.getCurrentPosition((p) => {
      const center: [number, number] = [p.coords.longitude, p.coords.latitude]
      set({ locationEnabled: true })
      meAt = center
      ;(mapRef.current?.getSource('me') as GeoJSONSource | undefined)?.setData(meData())
      mapRef.current?.flyTo({ center, zoom: 10.5, duration: reducedMotion() ? 0 : 1400 })
    }, () => toast('No s’ha pogut obtenir la ubicació'), { timeout: 8000 })
  }
  useEffect(() => { if (locationEnabled && section === 'mapa' && !meAt) locate() }, [section === 'mapa'])

  const search = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!query.trim()) return
    setSearching(true)
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=ca&q=${encodeURIComponent(query)}`)
      const [hit] = (await res.json()) as { boundingbox: string[] }[]
      if (!hit) toast('No s’ha trobat aquesta ubicació')
      else { const [s, n, w, ea] = hit.boundingbox.map(Number); mapRef.current?.fitBounds([[w, s], [ea, n]], { padding: 40, maxZoom: 12, duration: reducedMotion() ? 0 : 1200 }) }
    } catch { toast('La cerca d’ubicacions no està disponible') }
    setSearching(false)
  }

  return (
    <div className="relative h-full">
      <div ref={el} style={{ position: 'absolute', inset: 0 }} />
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 mx-auto max-w-3xl p-3">
        <form onSubmit={search} className="pointer-events-auto flex h-12 items-center border border-line bg-bg pl-3.5">
          <Icon name="search" size={18} className={cx('text-muted', searching && 'animate-pulse')} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cerca una ubicació" enterKeyHint="search" className="h-full min-w-0 flex-1 bg-transparent px-3 text-[16px] outline-none placeholder:text-muted" />
          <IconButton icon="locate" label="Notícies a prop meu" onClick={locate} className="h-12 w-12 border-l border-line" />
        </form>
        <div className="pointer-events-auto mt-2 flex gap-2">
          <div className="flex h-10 shrink-0 border border-line bg-bg">
            {PERIODS.map(([h, label]) => <button key={h} onClick={() => { haptic(); setHours(h) }} aria-pressed={hours === h} className={cx('label h-full whitespace-nowrap px-3', hours === h ? 'bg-fg text-bg' : '')}>{label}</button>)}
          </div>
          <label className="relative block h-10 min-w-0 flex-1 border border-line bg-bg">
            <select value={cat} onChange={(e) => { haptic(); setCat(e.target.value) }} aria-label="Tema" className="label h-full w-full appearance-none truncate bg-transparent pl-3 pr-9 outline-none">
              <option value="">Tots els temes</option>{CATEGORIES.map(([s, n]) => <option key={s} value={s}>{n}</option>)}
            </select>
            <svg aria-hidden viewBox="0 0 12 12" className="pointer-events-none absolute right-3 top-1/2 h-3 w-3 -translate-y-1/2" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 4.5 6 8.5l4-4" /></svg>
          </label>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 mx-auto max-w-3xl p-3">
        <AnimatePresence mode="wait">
          {picked.length === 0 ? (
            <motion.p key="count" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="label num inline-block bg-bg px-2.5 py-2">
              {inView} {inView === 1 ? 'notícia' : 'notícies'} en aquesta àrea
            </motion.p>
          ) : (
            <motion.div key={picked.map((p) => p.id).join()} initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 30, opacity: 0 }} transition={soft} className="pointer-events-auto border border-line bg-bg">
              <div className="flex items-center justify-between border-b border-line pl-4">
                <p className="label text-muted">{picked[0].location_name}{picked.length > 1 ? ` / ${picked.length} notícies` : ''}{picked[0].location_precision && PRECISION[picked[0].location_precision] ? ` / ${PRECISION[picked[0].location_precision]}` : ''}</p>
                <IconButton icon="close" size={16} label="Tanca" onClick={() => setPicked([])} />
              </div>
              <ul className="scroll max-h-[42vh]">
                {picked.map((ev) => (
                  <li key={ev.id} className="border-b border-line last:border-0">
                    <div className="flex gap-3 p-4">
                      {ev.image_url && <img src={ev.image_url} alt="" loading="lazy" className="h-[72px] w-[72px] shrink-0 object-cover" />}
                      <button className="min-w-0 flex-1 text-left" onClick={() => openDetail(ev.id, { preview: ev })}>
                        <span className="label text-muted">{catName(ev.category_slug)} / {ev.independent_sources} fonts / {ago(ev.last_updated_at)}</span>
                        <span className="headline mt-1.5 line-clamp-3 block text-[17px]">{ev.title}</span>
                        <Status event={ev} className="mt-2" />
                      </button>
                    </div>
                    <div className="grid grid-cols-2 border-t border-line">
                      <button className="label flex h-10 items-center justify-center gap-1.5 border-r border-line" onClick={() => openDetail(ev.id, { preview: ev })}><Icon name="open" size={14} />Obre</button>
                      <button className="label flex h-10 items-center justify-center gap-1.5 text-accent" onClick={() => openDetail(ev.id, { preview: ev, focus: 'tallafocs' })}><Icon name="flame" size={14} />Tallafocs</button>
                    </div>
                  </li>
                ))}
              </ul>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}
