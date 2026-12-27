export interface FrontendEnv {
  readonly apiBaseUrl: string
  readonly supabaseUrl: string
  readonly supabasePublishableKey: string
  readonly isApiConfigured: boolean
  readonly isSupabaseConfigured: boolean
  readonly missingKeys: readonly string[]
  readonly invalidKeys: readonly string[]
  readonly configError: string
}

function normalizeUrl(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/\/+$/, '')
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function readFrontendEnv(): FrontendEnv {
  const apiBaseUrl = normalizeUrl(import.meta.env.VITE_API_BASE_URL)
  const supabaseUrl = normalizeUrl(import.meta.env.VITE_SUPABASE_URL)
  const supabasePublishableKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim()

  const missingKeys: string[] = []
  const invalidKeys: string[] = []

  if (!apiBaseUrl) {
    missingKeys.push('VITE_API_BASE_URL')
  } else if (!isValidHttpUrl(apiBaseUrl)) {
    invalidKeys.push('VITE_API_BASE_URL')
  }

  if (!supabaseUrl) {
    missingKeys.push('VITE_SUPABASE_URL')
  } else if (!isValidHttpUrl(supabaseUrl)) {
    invalidKeys.push('VITE_SUPABASE_URL')
  }

  if (!supabasePublishableKey) {
    missingKeys.push('VITE_SUPABASE_PUBLISHABLE_KEY')
  }

  const messages: string[] = []
  if (missingKeys.length > 0) {
    messages.push(`Missing required environment variable(s): ${missingKeys.join(', ')}.`)
  }
  if (invalidKeys.length > 0) {
    messages.push(`Invalid URL in environment variable(s): ${invalidKeys.join(', ')}. Expected an http:// or https:// URL.`)
  }

  const configError =
    messages.length > 0
      ? `${messages.join(' ')} Set them in frontend/.env for local development or in your Vercel project environment variables for production.`
      : ''

  if (configError) {
    console.error(`[Hava Config] ${configError}`)
  }

  return Object.freeze({
    apiBaseUrl,
    supabaseUrl,
    supabasePublishableKey,
    isApiConfigured: Boolean(apiBaseUrl) && isValidHttpUrl(apiBaseUrl),
    isSupabaseConfigured:
      Boolean(supabaseUrl) && isValidHttpUrl(supabaseUrl) && Boolean(supabasePublishableKey),
    missingKeys: Object.freeze(missingKeys),
    invalidKeys: Object.freeze(invalidKeys),
    configError,
  })
}

export const env: FrontendEnv = readFrontendEnv()

export function assertApiBaseUrl(): string {
  if (!env.isApiConfigured) {
    throw new Error(
      'Missing or invalid VITE_API_BASE_URL. Set it in frontend/.env (local) or Vercel project environment variables (production).',
    )
  }
  return env.apiBaseUrl
}
