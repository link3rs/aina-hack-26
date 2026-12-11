import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export const env = {
  supabaseUrl: process.env.SUPABASE_URL ?? '',
  supabaseKey: process.env.SUPABASE_PUBLISHABLE_KEY ?? '',
  backendEmail: process.env.BACKEND_EMAIL ?? '',
  backendPassword: process.env.BACKEND_PASSWORD ?? '',
  ainaKey: process.env.AINA_API_KEY ?? '',
  ainaBase: (process.env.AINA_BASE_URL ?? 'https://api.helmcode.com/v1').replace(/\/$/, ''),
  port: Number(process.env.PORT ?? 8080),
  models: {
    alia: process.env.AINA_MODEL_ALIA ?? 'alia-40b',
    prelude: process.env.AINA_MODEL_PRELUDE ?? 'prelude-9b',
    catdecide: process.env.AINA_MODEL_CATDECIDE ?? 'catdecide-1',
    salamandra: process.env.AINA_MODEL_SALAMANDRA ?? 'salamandra-ta-7b',
    whisper: process.env.AINA_MODEL_WHISPER ?? 'whisper-large-v3-ca',
    matxa: process.env.AINA_MODEL_MATXA ?? 'matxa-tts-ca',
  },
}

let backend: SupabaseClient | null = null
let signedInAt = 0

/** Client amb la identitat de servei del backend (RLS: is_backend()). */
export async function db(): Promise<SupabaseClient> {
  if (!env.supabaseUrl || !env.supabaseKey) throw new Error('Falten SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY')
  if (!backend) {
    backend = createClient(env.supabaseUrl, env.supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: true },
    })
  }
  if (Date.now() - signedInAt > 30 * 60_000) {
    const { error } = await backend.auth.signInWithPassword({ email: env.backendEmail, password: env.backendPassword })
    if (error) throw new Error(`No s'ha pogut autenticar el backend: ${error.message}`)
    signedInAt = Date.now()
  }
  return backend
}

/** Client que actua com l'usuari final: totes les consultes passen per RLS amb el seu JWT. */
export function userDb(token: string): SupabaseClient {
  return createClient(env.supabaseUrl, env.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })
}

export async function userFromToken(token: string | undefined) {
  if (!token) return null
  const c = createClient(env.supabaseUrl, env.supabaseKey, { auth: { persistSession: false } })
  const { data, error } = await c.auth.getUser(token)
  if (error || !data.user) return null
  return data.user
}
