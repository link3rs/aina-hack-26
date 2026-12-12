// Investigació de l'Agent: ALIA escriu les cerques, es busca a la premsa (català i castellà), a les notícies indexades
// i a la Viquipèdia, es llegeix el text dels articles més propers i CatDecide descarta el que no ve al cas.
import { env } from './db'
import { chat, decide } from './aina'
import { keywords, readArticle, resolveGoogleNews, searchIndexed, searchNews, searchWiki, type Found } from './search'

export type Plan = { ca: string; es: string; names: string }

/** ALIA converteix el missatge en tres cerques curtes: en català, en castellà i només amb els noms propis. */
export async function planQueries(text: string): Promise<Plan> {
  const fallback = { ca: keywords(text, 6), es: keywords(text, 6), names: [...new Set(text.match(/\p{Lu}[\p{L}\d'’·-]{2,}/gu) ?? [])].slice(0, 4).join(' ') }
  const out = await chat([
    { role: 'system', content: 'Converteixes un missatge en cerques de notícies. Respon només amb tres línies, sense res més:\nCA: cerca en català (de 2 a 6 paraules: qui, què i on)\nES: la mateixa cerca en castellà\nNOMS: només els noms propis i el concepte clau (de 2 a 4 paraules)\nSense verbs de relleno («és veritat», «he sentit»), sense cometes i sense signes de puntuació.' },
    { role: 'user', content: 'Bones, saps si és veritat que el Barça fitxarà Haaland aquest estiu per 200 milions?' },
    { role: 'assistant', content: 'CA: Barça fitxatge Haaland 200 milions\nES: Barça fichaje Haaland 200 millones\nNOMS: Barça Haaland' },
    { role: 'user', content: text.slice(0, 500) },
  ], { model: env.models.alia, temperature: 0, maxTokens: 70 }).catch(() => '')
  const line = (k: string) => out.match(new RegExp(`^\\s*${k}:\\s*(.+)$`, 'mi'))?.[1]?.replace(/["«»“”.?¿!]/g, '').trim().slice(0, 80)
  const ca = line('CA'), es = line('ES'), names = line('NOMS')
  return { ca: ca && ca.split(' ').length >= 2 ? ca : fallback.ca, es: es && es.split(' ').length >= 2 ? es : fallback.es, names: names || fallback.names }
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const tokens = (s: string) => new Set(norm(s).split(/[^a-z0-9]+/).filter((w) => w.length > 3))

/** Cerca amb totes les consultes alhora i ordena pel que més s'assembla a la consulta. */
export async function gather(plan: Plan, o: { recent?: boolean; wiki?: boolean } = {}): Promise<Found[]> {
  const when = o.recent ? ' when:2d' : ''
  const distinct = plan.names && norm(plan.names) !== norm(plan.ca)
  const lists = await Promise.all([
    searchIndexed(plan.ca, 5), searchNews(plan.ca + when, 'ca', 6), searchNews(plan.es + when, 'es', 6),
    distinct ? searchIndexed(plan.names, 4) : [], distinct ? searchNews(plan.names + when, 'ca', 5) : [], distinct ? searchNews(plan.names + when, 'es', 4) : [],
    o.wiki === false ? [] : searchWiki(plan.names || plan.ca, 1),
  ])
  const want = tokens(`${plan.ca} ${plan.es} ${plan.names}`)
  const seen = new Set<string>()
  const all = lists.flat().filter((f) => { const k = norm(f.title).slice(0, 70); if (seen.has(k)) return false; seen.add(k); return true })
  const score = (f: Found) => { let n = 0; for (const t of tokens(f.title)) if (want.has(t)) n++; return n + (f.kind === 'article' ? 0.5 : 0) }
  return all.map((f) => ({ f, s: score(f) })).sort((a, b) => b.s - a.s).map((x) => x.f)
}

/** CatDecide: el titular parla del tema de la consulta (encara que en digui una cosa diferent)? Es queda només amb els que sí.
 *  El tema són els noms propis de la cerca: mesurat amb titulars de resposta coneguda, és la formulació que millor separa. */
export async function relevant(plan: Plan, found: Found[], max = 10): Promise<Found[]> {
  const topic = plan.names.split(' ').length >= 2 ? plan.names : plan.ca
  const head = found.slice(0, max)
  const verdicts = await Promise.all(head.map((f) => f.kind === 'wiki' || f.kind === 'document' ? null
    : decide(`Tema: ${topic}\nTitular: ${f.title}`, 'El titular parla d\'aquest tema (encara que en digui una cosa diferent)?', ['Sí, parla del tema', 'No, parla d\'una altra cosa'])))
  // La Viquipèdia només serveix de context si l'article és d'algun dels noms de la consulta
  const want = tokens(`${plan.names} ${plan.ca}`)
  const wikiFits = (f: Found) => [...tokens(f.title)].some((t) => want.has(t))
  return head.filter((f, i) => f.kind === 'document' || (f.kind === 'wiki' ? wikiFits(f) : verdicts[i]?.choice.startsWith('Sí') === true && verdicts[i]!.p >= 0.65))
}

/** Llegeix el text dels primers articles (els enllaços de Google Notícies es converteixen en l'adreça del mitjà). */
export async function deepen(found: Found[], n = 4): Promise<Found[]> {
  let left = n
  return Promise.all(found.map(async (f) => {
    if (f.kind !== 'web' || f.snippet.length > f.title.length + 80 || left-- <= 0) return f
    try {
      const url = /news\.google\.com/.test(f.url) ? await resolveGoogleNews(f.url) : f.url
      const a = url ? await Promise.race([readArticle(url), new Promise<null>((r) => setTimeout(() => r(null), 9000))]) : null
      const text = a ? `${a.description} ${a.text}`.trim() : ''
      return text.length > 200 ? { ...f, url: a!.url, snippet: text.slice(0, 2200) } : f
    } catch { return f }
  }))
}
