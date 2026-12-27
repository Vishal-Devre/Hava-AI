import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { env } from '../config/env'

export const isSupabaseConfigured = env.isSupabaseConfigured

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(env.supabaseUrl, env.supabasePublishableKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
      },
    })
  : null
