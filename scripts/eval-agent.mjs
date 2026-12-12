// Avaluació de l'Agent amb casos de resposta coneguda.  ús: node scripts/eval-agent.mjs [url] [filtre]
const BASE = process.argv[2] || 'http://localhost:5174'
const only = process.argv[3]
const CASES = [
  { id: 'trump-edat', q: 'Trump té 103 anys?', verdict: 'desmenteixen', has: /\b80 anys/ },
  { id: 'llach', q: 'És veritat que Lluís Llach debutarà al Barça a primera divisió?', verdict: 'inversemblant', has: /cantautor|músic/ },
  { id: 'sagrada', q: 'Diuen que la Sagrada Família la va dissenyar Picasso', verdict: 'desmenteixen', has: /Gaudí/ },
  { id: 'puigdemont', q: 'És veritat que Puigdemont ha tornat a Catalunya?', verdict: 'confirmen' },
  { id: 'franco', q: "L'Audiència Nacional ha dissolt definitivament la Fundació Francisco Franco", verdict: 'desmenteixen', has: /cautelar/ },
  { id: 'invasio', q: 'És veritat que Trump vol envair Barcelona?', verdict: ['cap', 'inversemblant', '-'] },
  { id: 'australia', q: "Diuen que la capital d'Austràlia és Sydney", verdict: 'desmenteixen', has: /Canberra/ },
  { id: 'champions', q: 'El Barça va guanyar la Champions el 2015?', verdict: 'confirmen', has: /2015/ },
  { id: 'messi', q: 'Messi té 25 anys?', verdict: 'desmenteixen', has: /\b39 anys/ },
  { id: 'habitants', q: "Diuen que Catalunya té 20 milions d'habitants", verdict: 'desmenteixen', has: /\b[78][.,]\d|8 milions|vuit milions/ },
  { id: 'eiffel', q: 'La Torre Eiffel és a Londres?', verdict: 'desmenteixen', has: /París/ },
  { id: 'ainahack', q: "És veritat que el premi de l'Aina Hack 2026 és d'1 milió d'euros?", verdict: 'cap' },
  { id: 'info', q: 'Què ha passat amb Puigdemont aquesta setmana?', minSources: 3 },
  { id: 'xat', q: 'Hola, què pots fer?', maxSources: 0 },
  // Contrast amb notícies indexades: afirmacions certes, capgirades o amb la xifra canviada
  { id: 'n-city', q: 'El Barça va perdre contra el Manchester City a la Champions?', verdict: 'desmenteixen', has: /2-1|guany|derrot|victòria/ },
  { id: 'n-fed', q: "Diuen que la Fed ha baixat els tipus d'interès aquesta setmana", verdict: 'desmenteixen', has: /puj|0,25/ },
  { id: 'n-israel', q: "Netanyahu segueix sent el primer ministre d'Israel?", verdict: 'desmenteixen', has: /Eisenkot/ },
  { id: 'n-vdl', q: 'És veritat que Von der Leyen es presentarà a un tercer mandat?', verdict: 'desmenteixen', has: /no optarà|renunci|no es presentarà|descart/ },
  { id: 'n-spotify', q: 'Spotify acomiadarà el 50% de la plantilla?', verdict: 'desmenteixen', has: /5\s?%/ },
  { id: 'n-alves', q: 'El Suprem ha condemnat Dani Alves per agressió sexual?', verdict: 'desmenteixen', has: /absol/ },
  { id: 'n-zapo', q: "L'atac rus contra un autobús a Zaporíjia va causar 5 morts?", verdict: 'desmenteixen', has: /\b2[05]\b|vint/ },
  { id: 'n-bauhaus', q: 'Bauhaus ha obert la seva primera botiga a Barcelona?', verdict: 'desmenteixen', has: /segon/ },
  { id: 'n-uk', q: 'És veritat que el Regne Unit prohibirà les xarxes socials als menors de 16 anys?', verdict: 'confirmen' },
  { id: 'n-rae', q: 'Inés Fernández-Ordóñez és la nova directora de la RAE?', verdict: 'confirmen' },
  { id: 'n-ford', q: 'Ford negocia un ERTO per a 4.200 treballadors a Almussafes?', verdict: 'confirmen' },
  { id: 'n-caterham', q: 'Ha mort Ethel Caterham, la persona més vella del món?', verdict: 'confirmen' },
  { id: 'seguit', q: 'i quants anys té?', history: [{ role: 'user', content: 'Qui és Lluís Llach?' }, { role: 'assistant', content: 'Lluís Llach i Grande és un músic, cantautor, escriptor i polític català, nascut a Girona.' }], has: /\b78 anys/ },
  { id: 'seguit2', q: 'i on va néixer?', history: [{ role: 'user', content: 'Qui és Rosalía?' }, { role: 'assistant', content: 'Rosalía Vila Tobella és una cantant i compositora catalana.' }], has: /Sant Esteve Sesrovires|Sant Cugat/ },
]
const short = (v) => (/Invers/.test(v) ? 'inversemblant' : /desment/.test(v) ? 'desmenteixen' : /confirm/.test(v) ? 'confirmen' : /Cap|parla/.test(v) ? 'cap' : v || '-')
let ok = 0, n = 0
for (const c of CASES.filter((x) => !only || x.id.includes(only))) {
  const t0 = Date.now()
  let text = '', stance = '', sources = 0, cited = 0, err = ''
  try {
    const res = await fetch(`${BASE}/api/agent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-device': '99999999-9999-4999-8999-999999999999' }, body: JSON.stringify({ message: c.q, history: c.history }) })
    if (!res.ok) err = `HTTP ${res.status}`
    for (const line of (await res.text()).split('\n')) {
      if (!line.startsWith('data:')) continue
      let e; try { e = JSON.parse(line.slice(5)) } catch { continue }
      if (e.type === 'token') text += e.text
      else if (e.type === 'source') sources++
      else if (e.type === 'stance') stance = e.verdict
      else if (e.type === 'error') err = e.message
      else if (e.type === 'done') { cited = e.citations?.length ?? 0; if (e.content) text = e.content }
    }
  } catch (e) { err = String(e.message) }
  const fails = []
  if (err) fails.push(err)
  if (c.verdict && ![c.verdict].flat().includes(short(stance))) fails.push(`veredicte ${short(stance)} (esperat ${c.verdict})`)
  if (c.has && !c.has.test(text)) fails.push(`no diu ${c.has}`)
  if (c.minSources && cited < c.minSources) fails.push(`${cited} fonts citades`)
  if (c.maxSources !== undefined && sources > c.maxSources) fails.push(`${sources} fonts`)
  n++; if (!fails.length) ok++
  console.log(`${fails.length ? '✗' : '✓'} ${c.id.padEnd(11)} ${String(Math.round((Date.now() - t0) / 1000)).padStart(3)}s · ${short(stance).padEnd(12)} · ${cited}/${sources} fonts${fails.length ? ' · ' + fails.join('; ') : ''}`)
  console.log('    ' + text.replace(/\s+/g, ' ').slice(0, 260))
}
console.log(`\n${ok}/${n} casos correctes`)
