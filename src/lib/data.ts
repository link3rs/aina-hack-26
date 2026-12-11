import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query'
import { haptic, queryClient, supabase, type Article, type Claim, type Espurna, type Evidence, type FeedEvent, type Revision, type Tallafocs } from './core'
import { useStore } from './store'

const PAGE = 12

export function useFeed(filter: string) {
  const interests = useStore((s) => s.interests)
  const lessLike = useStore((s) => s.lessLike)
  return useInfiniteQuery({
    queryKey: ['feed', filter, filter === 'per-a-tu' ? interests.join() : '', lessLike.join()],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      let q = supabase.from('event_feed').select('*').eq('status', 'published')
        .order('last_updated_at', { ascending: false }).range(pageParam, pageParam + PAGE - 1)
      const cats = interests.filter((i) => i !== 'positives')
      if (filter === 'positives') q = q.eq('is_positive', true)
      else if (filter === 'per-a-tu' && interests.length) {
        if (!interests.includes('positives')) q = q.in('category_slug', cats)
        else if (cats.length) q = q.or(`category_slug.in.(${cats.join(',')}),is_positive.eq.true`)
        else q = q.eq('is_positive', true)
      }
      else if (filter !== 'tot' && filter !== 'per-a-tu') q = q.eq('category_slug', filter)
      if (filter === 'tot' && lessLike.length) q = q.not('category_slug', 'in', `(${lessLike.join(',')})`)
      const { data, error } = await q
      if (error) throw error
      return data as FeedEvent[]
    },
    getNextPageParam: (last, all) => (last.length === PAGE ? all.length * PAGE : undefined),
    // El feed es manté viu: es torna a demanar cada minut i en tornar a l'app.
    refetchInterval: 60_000, refetchOnWindowFocus: true, refetchOnReconnect: true, staleTime: 30_000,
  })
}

export function useEvent(id: string | undefined) {
  return useQuery({
    queryKey: ['event', id],
    enabled: !!id,
    queryFn: async () => {
      const [ev, arts, revs, tf] = await Promise.all([
        supabase.from('event_feed').select('*').eq('id', id!).maybeSingle(),
        supabase.from('event_articles').select('articles(id,url,title,description,language,origin_agency,published_at,sources(name,domain,owner_group))').eq('event_id', id!),
        supabase.from('revisions').select('id,kind,note,created_at').eq('event_id', id!).order('created_at', { ascending: false }).limit(20),
        supabase.from('tallafocs').select('*').eq('event_id', id!).eq('status', 'completat').order('version', { ascending: false }).limit(1).maybeSingle(),
      ])
      if (ev.error) throw ev.error
      if (!ev.data) throw new Error('Aquesta notícia ja no està disponible.')
      const articles = ((arts.data ?? []).map((r) => r.articles as unknown as Article)).filter(Boolean).sort((a, b) => a.published_at.localeCompare(b.published_at))
      return { event: ev.data as FeedEvent, articles, revisions: (revs.data ?? []) as Revision[], tallafocs: tf.data ? await loadTallafocs(tf.data) : null }
    },
  })
}

export async function loadTallafocs(row: Record<string, any>): Promise<Tallafocs> {
  const [claims, espurnes] = await Promise.all([
    supabase.from('claims').select('*').eq('tallafocs_id', row.id).order('position'),
    supabase.from('espurnes').select('*').eq('tallafocs_id', row.id).order('created_at'),
  ])
  const claimIds = (claims.data ?? []).map((c) => c.id)
  const espIds = (espurnes.data ?? []).map((e) => e.id)
  const [evC, evE] = await Promise.all([
    claimIds.length ? supabase.from('evidence').select('*').in('claim_id', claimIds) : Promise.resolve({ data: [] as any[] }),
    espIds.length ? supabase.from('evidence').select('*').in('espurna_id', espIds) : Promise.resolve({ data: [] as any[] }),
  ])
  return {
    ...(row as Tallafocs),
    sources_consulted: row.sources_consulted ?? [],
    claims: (claims.data ?? []).map((c) => ({ ...c, evidence: (evC.data ?? []).filter((e: any) => e.claim_id === c.id) as Evidence[] })) as Claim[],
    espurnes: (espurnes.data ?? []).map((e) => ({ ...e, evidence: (evE.data ?? []).filter((x: any) => x.espurna_id === e.id) as Evidence[] })) as Espurna[],
  }
}

// ───────────────────────── Arxiu
export type Bookmark = { id: string; kind: string; event_id: string | null; tallafocs_id: string | null; conversation_id: string | null; collection_id: string | null; created_at: string }

export function useBookmarks() {
  const user = useStore((s) => s.user)
  return useQuery({
    queryKey: ['bookmarks', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from('bookmarks').select('*').order('created_at', { ascending: false })
      if (error) throw error
      return data as Bookmark[]
    },
  })
}

export function useToggleBookmark() {
  const { needAuth, toast } = useStore.getState()
  const { data } = useBookmarks()
  return (kind: 'event' | 'tallafocs' | 'conversation', id: string) => {
    if (!needAuth()) return
    const col: string = `${kind}_id`
    const existing = data?.find((b) => b.kind === kind && (b as unknown as Record<string, unknown>)[col] === id)
    haptic('medium')
    const uid = useStore.getState().user!.id
    const run = existing
      ? supabase.from('bookmarks').delete().eq('id', existing.id)
      : supabase.from('bookmarks').insert({ kind, [col]: id })
    queryClient.setQueryData<Bookmark[]>(['bookmarks', uid], (old = []) =>
      existing ? old.filter((b) => b.id !== existing.id) : [{ id: `tmp-${id}`, kind, event_id: null, tallafocs_id: null, conversation_id: null, collection_id: null, created_at: new Date().toISOString(), [col]: id } as Bookmark, ...old])
    toast(existing ? 'Eliminat de l’arxiu' : 'Guardat a l’arxiu')
    void run.then(() => queryClient.invalidateQueries({ queryKey: ['bookmarks'] }))
  }
}
export const isSaved = (list: Bookmark[] | undefined, kind: string, id: string) => !!list?.some((b) => b.kind === kind && (b.event_id === id || b.tallafocs_id === id || b.conversation_id === id))

// ───────────────────────── Valoracions i notícies ocultes
export function useReactions(kind: string) {
  const user = useStore((s) => s.user)
  return useQuery({
    queryKey: ['reactions', kind, user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase.from('reactions').select('target_id,value').eq('target_kind', kind)
      return new Map((data ?? []).map((r) => [r.target_id as string, r.value as number]))
    },
  })
}
export function useReact(kind: 'event' | 'message' | 'tallafocs' | 'espurna') {
  const { data } = useReactions(kind)
  const react = (id: string, value: 1 | -1) => {
    if (!useStore.getState().needAuth()) return
    haptic()
    const current = data?.get(id)
    const run = current === value
      ? supabase.from('reactions').delete().eq('target_kind', kind).eq('target_id', id)
      : supabase.from('reactions').upsert({ target_kind: kind, target_id: id, value })
    void run.then(() => queryClient.invalidateQueries({ queryKey: ['reactions', kind] }))
  }
  return { value: (id: string) => data?.get(id) ?? 0, react }
}

export function useHidden() {
  const user = useStore((s) => s.user)
  const local = useStore((s) => s.hiddenLocal)
  const q = useQuery({
    queryKey: ['hidden', user?.id],
    enabled: !!user,
    queryFn: async () => ((await supabase.from('hidden_events').select('event_id')).data ?? []).map((r) => r.event_id as string),
  })
  return new Set([...(q.data ?? []), ...local])
}
export function hideEvent(id: string) {
  const s = useStore.getState()
  s.set({ hiddenLocal: [...s.hiddenLocal, id].slice(-200) })
  if (s.user) void supabase.from('hidden_events').upsert({ event_id: id }).then(() => queryClient.invalidateQueries({ queryKey: ['hidden'] }))
  s.toast('Notícia ocultada')
}

// ───────────────────────── Informes
export function useSubmitReport() {
  return useMutation({
    mutationFn: async (r: { target_kind: string; target_id?: string; target_version?: number; type: string; explanation: string; links: string[]; files: File[] }) => {
      const uid = useStore.getState().user?.id
      const { files, ...row } = r
      if (!uid) {
        // Sense compte: l'informe el desa el servidor (sense fitxers adjunts)
        const res = await fetch('/api/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(row) })
        const out = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(out.error ?? 'No s’ha pogut enviar')
        return out.id as string
      }
      const { data, error } = await supabase.from('reports').insert(row).select('id').single()
      if (error) throw error
      for (const f of files.slice(0, 4)) {
        const path = `${uid}/${data.id}/${crypto.randomUUID()}-${f.name.replace(/[^\w.-]+/g, '_').slice(-60)}`
        const up = await supabase.storage.from('report-evidence').upload(path, f)
        if (!up.error) await supabase.from('report_evidence').insert({ report_id: data.id, storage_path: path, filename: f.name, mime: f.type })
      }
      return data.id as string
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['reports'] }),
  })
}
