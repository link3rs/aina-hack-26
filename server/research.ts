// Investigació de l'Agent: ALIA escriu les cerques, es busca a la premsa (català i castellà), a les notícies indexades
// i a la Viquipèdia, es llegeix el text dels articles més propers i CatDecide descarta el que no ve al cas.
import { env } from './db'
import { chat, chatJson, decide } from './aina'
import { keywords, readArticle, resolveGoogleNews, searchIndexed, searchNews, searchWeb, wikiArticle, type Found } from './search'

export type Plan = { ca: string; es: string; names: string; entity: string; fact: string }

/** ALIA converteix el missatge en cerques: què diu el rumor (català, castellà, noms propis) i on és la dada correcta
 *  (l'entitat principal, per mirar-la a la Viquipèdia, i la pregunta de fons). */
export async function planQueries(text: string): Promise<Plan> {
  const names0 = [...new Set(text.match(/\p{Lu}[\p{L}\d'’·-]{2,}/gu) ?? [])].slice(0, 4).join(' ')
  const fallback = { ca: keywords(text, 6), es: keywords(text, 6), names: names0, entity: names0, fact: keywords(text, 5) }
  const out = await chat([
    { role: 'system', content: 'Converteixes un missatge en cerques. Respon només amb cinc línies, sense res més:\nCA: cerca de notícies en català (de 2 a 6 paraules: qui, què i on)\nES: la mateixa cerca en castellà\nNOMS: només els noms propis i el concepte clau (de 2 a 4 paraules)\nENTITAT: el nom complet de la persona, organització o esdeveniment principal, tal com sortiria a una enciclopèdia\nDADA: la cerca que trobaria la dada correcta, sense la xifra o el fet que es vol comprovar (de 2 a 5 paraules)\nSense verbs de farciment («és veritat», «he sentit»), sense cometes i sense signes de puntuació.' },
    { role: 'user', content: 'Bones, saps si és veritat que el Barça fitxarà Haaland aquest estiu per 200 milions?' },
    { role: 'assistant', content: 'CA: Barça fitxatge Haaland 200 milions\nES: Barça fichaje Haaland 200 millones\nNOMS: Barça Haaland\nENTITAT: Erling Haaland\nDADA: Haaland fitxatge Barça' },
    { role: 'user', content: 'el papa té 45 anys?' },
    { role: 'assistant', content: 'CA: papa edat 45 anys\nES: papa edad 45 años\nNOMS: papa edat\nENTITAT: Papa de Roma\nDADA: edat del papa' },
    { role: 'user', content: text.slice(0, 500) },
  ], { model: env.models.alia, temperature: 0, maxTokens: 110 }).catch(() => '')
  const line = (k: string) => out.match(new RegExp(`^\\s*${k}:\\s*(.+)$`, 'mi'))?.[1]?.replace(/["«»“”.?¿!]/g, '').trim().slice(0, 80)
  const ca = line('CA'), es = line('ES'), names = line('NOMS'), entity = line('ENTITAT'), fact = line('DADA')
  return { ca: ca && ca.split(' ').length >= 2 ? ca : fallback.ca, es: es && es.split(' ').length >= 2 ? es : fallback.es, names: names || fallback.names, entity: entity || names || fallback.entity, fact: fact || ca || fallback.fact }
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
    // La dada correcta: l'article de la Viquipèdia de l'entitat i una cerca sense la xifra del rumor
    o.wiki === false || !plan.entity ? [] : wikiArticle(plan.entity).then((w) => (w ? [w] : [])),
    plan.fact && norm(plan.fact) !== norm(plan.ca) ? searchNews(plan.fact + when, 'ca', 4) : [],
    // Web general: pàgines oficials i de referència que la premsa no recull
    o.recent ? [] : searchWeb(plan.fact || plan.ca, 4),
  ])
  const want = tokens(`${plan.ca} ${plan.es} ${plan.names} ${plan.fact}`)
  const seen = new Set<string>()
  const all = lists.flat().filter((f) => { const k = norm(f.title).slice(0, 70); if (seen.has(k)) return false; seen.add(k); return true })
  const score = (f: Found) => { let n = 0; for (const t of tokens(f.title)) if (want.has(t)) n++; return n + (f.kind === 'article' ? 0.5 : 0) }
  // La Viquipèdia de l'entitat sempre va primer: és d'on surten les dades de fons
  return all.map((f) => ({ f, s: f.kind === 'wiki' ? 99 : score(f) })).sort((a, b) => b.s - a.s).map((x) => x.f)
}

/** CatDecide: el titular parla del tema de la consulta (encara que en digui una cosa diferent)? Es queda només amb els que sí.
 *  El tema són els noms propis de la cerca: mesurat amb titulars de resposta coneguda, és la formulació que millor separa. */
export async function relevant(plan: Plan, found: Found[], max = 10): Promise<Found[]> {
  const topic = plan.names.split(' ').length >= 2 ? plan.names : plan.entity.split(' ').length >= 2 ? plan.entity : plan.ca
  const head = found.slice(0, max)
  const verdicts = await Promise.all(head.map((f) => f.kind === 'wiki' || f.kind === 'document' ? null
    : decide(`Tema: ${topic}\nTitular: ${f.title}`, 'El titular parla d\'aquest tema (encara que en digui una cosa diferent)?', ['Sí, parla del tema', 'No, parla d\'una altra cosa'])))
  // La Viquipèdia només serveix de context si l'article és d'algun dels noms de la consulta
  const want = tokens(`${plan.names} ${plan.ca} ${plan.entity}`)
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

/** Una pregunta de seguiment («i quants anys té?») s'entén sola: ALIA hi posa el que falta a partir de la conversa. */
export async function standalone(message: string, history: { role: string; content: string }[]): Promise<string> {
  const last = history.slice(-4).map((m) => `${m.role === 'user' ? 'Usuari' : 'Agent'}: ${m.content.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n')
  const out = await chat([
    { role: 'system', content: "Reescrius l'últim missatge d'una conversa perquè s'entengui sol, substituint pronoms i referències («ell», «això», «allà», «i quants…») pel nom concret que surt als missatges anteriors. No hi afegeixis res més ni responguis la pregunta. Si ja s'entén sol o canvia de tema, torna'l exactament igual. Respon només amb el missatge reescrit." },
    { role: 'user', content: 'Conversa:\nUsuari: Qui és Pep Guardiola?\nAgent: Pep Guardiola és un entrenador de futbol català.\n\nÚltim missatge: i on entrena ara?' },
    { role: 'assistant', content: 'On entrena ara Pep Guardiola?' },
    { role: 'user', content: 'Conversa:\nUsuari: És veritat que apugen el preu del metro?\nAgent: Les fonts ho confirmen: la T-usual puja a partir del gener.\n\nÚltim missatge: Què ha passat avui a Ucraïna?' },
    { role: 'assistant', content: 'Què ha passat avui a Ucraïna?' },
    { role: 'user', content: `Conversa:\n${last}\n\nÚltim missatge: ${message.slice(0, 400)}` },
  ], { model: env.models.alia, temperature: 0, maxTokens: 90 }).catch(() => '')
  const clean = out.split('\n')[0].replace(/^["«“]|["»”]$/g, '').trim()
  return clean.length >= 6 && clean.length < 420 ? clean : message
}

/** El tros d'un text que més té a veure amb una afirmació (no sempre és el començament). */
export function excerpt(text: string, claim: string, max: number): string {
  if (text.length <= max) return text
  const want = tokens(claim)
  const parts = text.split(/(?<=[.!?»”])\s+/)
  let best = 0, bestScore = -1
  for (let i = 0; i < parts.length; i++) {
    let n = 0
    for (const t of tokens(parts[i])) if (want.has(t)) n++
    if (/\d/.test(parts[i]) && /\d/.test(claim)) n += 0.5
    if (n > bestScore) { bestScore = n; best = i }
  }
  if (bestScore <= 0) return text.slice(0, max)
  let out = parts[best], lo = best, hi = best
  while (out.length < max && (lo > 0 || hi < parts.length - 1)) {
    if (hi < parts.length - 1) out = `${out} ${parts[++hi]}`
    if (out.length < max && lo > 0) out = `${parts[--lo]} ${out}`
  }
  return out.slice(0, max)
}


/** ALIA: què diu cada font sobre l'afirmació, una crida per font. Primer reescriu la consulta com a frase afirmativa
 *  i després compara dada amb dada. Mesurat amb 32 parelles de resposta coneguda (textos reals inclosos): 30 encerts.
 *  Els «no» es comproven amb una segona pregunta (27 de 28 en un segon joc de parelles; sense, 21).
 *  Demanar-li «confirma o contradiu» en fa 25 (diu «confirma» quan la font confirma una altra dada), CatDecide en fa 6 de 20,
 *  i totes les fonts en una sola crida ho fa molt pitjor. */
export async function contrast(claim: string, sources: { source: string; text: string }[]): Promise<{ confirm: number; contradict: number; says: string[] } | null> {
  const outs = await Promise.all(sources.map((x) => chatJson<{ afirmacio?: string; el_text_diu?: string; coincideixen?: string }>([
    { role: 'system', content: "Ets un verificador. Compares una afirmació amb el que diu un text i dius si el text la confirma, la contradiu o no en parla. Fixa't en negacions, xifres, dates i en qui fa què." },
    { role: 'user', content: `Consulta de l'usuari: ${claim.slice(0, 300)}\nText: ${x.text}\n\nPrimer escriu l'afirmació que es vol comprovar com una frase afirmativa (sense «és veritat que», «diuen que» ni interrogant). Després digues què diu el text sobre aquella dada concreta i compara-les.\nRetorna NOMÉS un JSON: {"afirmacio": "frase afirmativa", "el_text_diu": "la dada que dona el text sobre això, o «res»", "coincideixen": "si | no | el_text_no_ho_diu"}\n- si: el text dona la mateixa dada que l'afirmació.\n- no: el text dona una dada diferent (una altra xifra, el resultat contrari, una negació, una altra persona, un altre lloc o una altra data).\n- el_text_no_ho_diu: el text tracta d'una altra cosa o no dona aquesta dada.` },
  ], { model: env.models.alia, maxTokens: 160, temperature: 0 }).catch(() => null)))
  if (sources.length && outs.every((o) => !o)) return null
  // Segona comprovació dels «no»: ALIA tendeix a dir «no» quan el text parla d'una altra cosa. Només compta si, preguntat
  // d'una altra manera, diu que el text parla de la dada (la confirmi o la contradigui).
  const onTopic = await Promise.all(outs.map((o, i) => (o?.coincideixen ?? '').trim().toLowerCase() !== 'no' ? true
    : chatJson<{ relacio?: string }>([
      { role: 'system', content: "Ets un verificador. Compares una afirmació amb el que diu un text i dius si el text la confirma, la contradiu o no en parla. Fixa't en negacions, xifres, dates i en qui fa què." },
      { role: 'user', content: `Afirmació: ${claim.slice(0, 300)}\nText: ${sources[i].text}\n\nRetorna NOMÉS un JSON: {"el_text_diu": "què diu el text sobre això, en una frase", "relacio": "confirma | contradiu | no_en_parla"}\n- confirma: el text diu el mateix que l'afirmació.\n- contradiu: el text dona una dada diferent (una altra xifra, el resultat contrari, una negació, una altra persona o una altra data).\n- no_en_parla: el text tracta d'una altra cosa o no permet saber-ho.` },
    ], { model: env.models.alia, maxTokens: 120, temperature: 0 }).then((r) => /contrad|confirm/.test(r?.relacio ?? '')).catch(() => false)))
  if (process.env.DEBUG_CONTRAST) console.log('[contrast]', claim.slice(0, 80), outs.map((o, i) => `\n   ${o?.coincideixen ?? '?'} · ${sources[i].source}: ${sources[i].text.slice(0, 110)} → ${o?.el_text_diu?.slice(0, 90)}`).join(''))
  let confirm = 0, contradict = 0; const says: string[] = []
  outs.forEach((o, i) => {
    const r = (o?.coincideixen ?? '').trim().toLowerCase()
    if (r === 'no' && onTopic[i]) contradict++; else if (r === 'si' || r === 'sí') confirm++; else return
    if (o?.el_text_diu && !/^«?res»?\.?$/i.test(o.el_text_diu.trim())) says.push(`${sources[i].source}: ${o.el_text_diu}`)
  })
  return { confirm, contradict, says: says.slice(0, 4) }
}
