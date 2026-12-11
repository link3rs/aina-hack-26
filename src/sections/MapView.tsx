import { useEffect, useRef, useState } from 'react'
import { Map as MlMap, Marker, setWorkerUrl, type GeoJSONSource, type MapLayerMouseEvent, type MapMouseEvent } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
// El worker de MapLibre s'empaqueta amb Vite: la resolució relativa pròpia no sobreviu al bundling.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { AnimatePresence, motion } from 'motion/react'
import { ago, catName, CATEGORIES, cx, haptic, PRECISION, reducedMotion, supabase, type FeedEvent } from '../lib/core'
import { useStore } from '../lib/store'
import { Icon, IconButton, Status, soft, spring } from '../components/ui'

const STYLE = { light: 'https://tiles.openfreemap.org/styles/positron', dark: 'https://tiles.openfreemap.org/styles/dark' }
const INK = { light: { fg: '#0e0e0c', bg: '#f4f2ec' }, dark: { fg: '#edebe4', bg: '#0c0c0b' } }
const ACCENT = '#ff4a1c'
const SCOPES: [string, string, [number, number], number][] = [['local', 'Local', [2.17, 41.39], 10], ['nacional', 'Nacional', [1.75, 41.75], 7.1], ['internacional', 'Internacional', [8, 38], 2.3]]
const PERIODS: [number, string][] = [[24, '24 h'], [72, '3 dies'], [168, '7 dies']]

const isDark = () => document.documentElement.dataset.theme === 'dark'

function install(map: MlMap) {
  if (map.getSource('events')) return
  const ink = INK[isDark() ? 'dark' : 'light']
  map.addSource('events', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, cluster: true, clusterRadius: 44, clusterMaxZoom: 13 })
  map.addLayer({ id: 'clusters', type: 'circle', source: 'events', filter: ['has', 'point_count'], paint: {
    'circle-color': ink.fg, 'circle-radius': ['step', ['get', 'point_count'], 15, 5, 20, 15, 26], 'circle-stroke-width': 2, 'circle-stroke-color': ink.bg,
  } })
  map.addLayer({ id: 'cluster-count', type: 'symbol', source: 'events', filter: ['has', 'point_count'], layout: {
    'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-allow-overlap': true,
  }, paint: { 'text-color': ink.bg } })
  // Ubicacions aproximades (regió/país): anell buit en lloc de punt ple.
  map.addLayer({ id: 'points', type: 'circle', source: 'events', filter: ['!', ['has', 'point_count']], paint: {
    'circle-radius': ['case', ['get', 'approx'], 9, 7],
    'circle-color': ['case', ['>', ['get', 'espurnes'], 0], ACCENT, ink.fg],
    'circle-opacity': ['case', ['get', 'approx'], 0.12, 1],
    'circle-stroke-width': 2,
    'circle-stroke-color': ['case', ['get', 'approx'], ['case', ['>', ['get', 'espurnes'], 0], ACCENT, ink.fg], ink.bg],
  } })
}

setWorkerUrl(workerUrl)

export default function MapView() {
  const el = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MlMap | null>(null)
  const eventsRef = useRef<FeedEvent[]>([])
  const me = useRef<Marker | null>(null)
  const [events, setEvents] = useState<FeedEvent[]>([])
  const [picked, setPicked] = useState<FeedEvent[]>([])
  const [hours, setHours] = useState(72)
  const [cat, setCat] = useState('')
  const [scope, setScope] = useState('nacional')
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
    ;(mapRef.current?.getSource('events') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: list.map((e) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [e.lng!, e.lat!] }, properties: { id: e.id, espurnes: e.espurnes_count, approx: e.location_precision === 'pais' || e.location_precision === 'regio' } })),
    })
  }

  // Actualitza les notícies segons l'àrea visible
  const load = async () => {
    const map = mapRef.current
    if (!map) return
    const b = map.getBounds()
    const { hours, cat } = filters.current
    const { data } = await supabase.rpc('events_in_bbox', {
      min_lng: Math.max(b.getWest(), -180), min_lat: Math.max(b.getSouth(), -85), max_lng: Math.min(b.getEast(), 180), max_lat: Math.min(b.getNorth(), 85),
      cats: cat ? [cat] : null, since: new Date(Date.now() - hours * 3600_000).toISOString(),
    })
    render((data ?? []) as FeedEvent[])
  }

  useEffect(() => {
    const map = new MlMap({ container: el.current!, style: STYLE[isDark() ? 'dark' : 'light'], center: SCOPES[1][2], zoom: SCOPES[1][3], attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, maxZoom: 15 })
    mapRef.current = map
    map.touchZoomRotate.disableRotation()
    let t = 0
    map.on('style.load', () => { install(map); render(eventsRef.current); void load() })
    map.on('moveend', () => { clearTimeout(t); t = window.setTimeout(load, 250) })
    map.on('click', 'points', (e: MapLayerMouseEvent) => {
      const id = e.features?.[0]?.properties?.id
      const ev = eventsRef.current.find((x) => x.id === id)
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
      const coords = new Set(leaves.map((l) => (l.geometry as unknown as { coordinates: number[] }).coordinates.join()))
      // Diverses notícies al mateix punt (mateix municipi): llista-les en lloc d'inventar posicions.
      if (coords.size === 1 || map.getZoom() >= 12.5) {
        const ids = new Set(leaves.map((l) => l.properties!.id))
        setPicked(eventsRef.current.filter((x) => ids.has(x.id)))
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
      setScope('local')
      if (!me.current) {
        const dot = document.createElement('div')
        dot.style.cssText = `width:14px;height:14px;background:${ACCENT};border:2px solid ${INK[isDark() ? 'dark' : 'light'].bg};box-shadow:0 0 0 1px ${ACCENT}`
        me.current = new Marker({ element: dot }).setLngLat(center).addTo(mapRef.current!)
      } else me.current.setLngLat(center)
      mapRef.current?.flyTo({ center, zoom: 10.5, duration: reducedMotion() ? 0 : 1400 })
    }, () => toast('No s’ha pogut obtenir la ubicació'), { timeout: 8000 })
  }
  useEffect(() => { if (locationEnabled && section === 'mapa' && !me.current) locate() }, [section === 'mapa'])

  const search = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!query.trim()) return
    setSearching(true)
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=ca&q=${encodeURIComponent(query)}`)
      const [hit] = (await res.json()) as { boundingbox: string[] }[]
      if (!hit) toast('No s’ha trobat aquesta ubicació')
      else { const [s, n, w, ea] = hit.boundingbox.map(Number); mapRef.current?.fitBounds([[w, s], [ea, n]], { padding: 40, maxZoom: 12, duration: reducedMotion() ? 0 : 1200 }); setScope('') }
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
        <div className="scroll pointer-events-auto mt-2 flex gap-2 overflow-x-auto">
          <div className="flex shrink-0 border border-line bg-bg">
            {SCOPES.map(([id, label, center, zoom]) => (
              <button key={id} onClick={() => { haptic(); setScope(id); mapRef.current?.flyTo({ center: id === 'local' && me.current ? me.current.getLngLat() : center, zoom, duration: reducedMotion() ? 0 : 1300 }) }}
                className={cx('label relative h-9 px-3', scope === id ? 'text-bg' : 'text-fg')}>
                {scope === id && <motion.span layoutId="map-scope" className="absolute inset-0 bg-fg" transition={spring} />}<span className="relative">{label}</span>
              </button>
            ))}
          </div>
          <div className="flex shrink-0 border border-line bg-bg">
            {PERIODS.map(([h, label]) => <button key={h} onClick={() => { haptic(); setHours(h) }} className={cx('label h-9 px-3', hours === h ? 'bg-fg text-bg' : '')}>{label}</button>)}
          </div>
          <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Tema" className="label h-[38px] shrink-0 border border-line bg-bg px-2.5">
            <option value="">Tots els temes</option>{CATEGORIES.map(([s, n]) => <option key={s} value={s}>{n}</option>)}
          </select>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 mx-auto max-w-3xl p-3">
        <AnimatePresence mode="wait">
          {picked.length === 0 ? (
            <motion.p key="count" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="label num inline-block bg-bg px-2.5 py-2">
              {events.length} {events.length === 1 ? 'notícia' : 'notícies'} en aquesta àrea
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
