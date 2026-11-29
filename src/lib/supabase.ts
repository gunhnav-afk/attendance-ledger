import { createClient } from '@supabase/supabase-js'
import type { ThienBaoDatabase } from '../lib/types'

export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL ||
  import.meta.env.VITE_THIENBAO_SUPABASE_URL ||
  'https://zfawfaqqvfqzydnhrhkq.supabase.co'

export const SUPABASE_ANON_KEY =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  import.meta.env.VITE_THIENBAO_SUPABASE_ANON_KEY ||
  'sb_publishable_YMTCq9DdUV4gFZM6oGcvMA_sGjIEier'

export const tbSupabase = createClient<ThienBaoDatabase>(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storageKey: 'attendance-ledger.auth',
  },
})
