import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '../services/supabase'
import { deleteAccount as apiDeleteAccount, registerApiAuthBridge } from '../services/api'
import { env } from '../config/env'
import type { UserProfile } from '../types'

const TOKEN_REFRESH_WINDOW_MS = 30_000

interface AuthContextValue {
  user: User | null
  session: Session | null
  profile: UserProfile | null
  loading: boolean
  configured: boolean
  authError: string
  clearAuthError: () => void
  signInWithGoogle: () => Promise<void>
  signInWithEmail: (email: string, password: string) => Promise<void>
  signUpWithEmail: (
    fullName: string,
    email: string,
    password: string,
  ) => Promise<{ needsEmailConfirmation: boolean; alreadyExists: boolean }>
  updateProfileName: (name: string) => Promise<void>
  signOut: () => Promise<void>
  deleteAccount: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

function consumeUrlAuthCallback(): string | null {
  const searchParams = new URLSearchParams(window.location.search)
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const errorMessage =
    searchParams.get('error_description') ||
    hashParams.get('error_description') ||
    searchParams.get('error') ||
    hashParams.get('error')

  const hasAuthQuery =
    searchParams.has('code') ||
    searchParams.has('state') ||
    searchParams.has('error') ||
    searchParams.has('error_description')
  const hasAuthHash =
    hashParams.has('access_token') ||
    hashParams.has('refresh_token') ||
    hashParams.has('error') ||
    hashParams.has('error_description')

  if (hasAuthQuery || hasAuthHash) {
    if (hasAuthQuery) {
      ['code', 'state', 'error', 'error_code', 'error_description'].forEach((key) => {
        searchParams.delete(key)
      })
    }
    const nextQuery = searchParams.toString()
    const nextHash = hasAuthHash ? '' : window.location.hash
    const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${nextHash}`
    window.history.replaceState({}, document.title, nextUrl)
  }

  return errorMessage
}

function buildUserProfile(user: User | null): UserProfile | null {
  if (!user) return null
  const metadata = (user.user_metadata || {}) as Record<string, unknown>
  const identityData = (user.identities?.[0]?.identity_data || {}) as Record<string, unknown>
  const name = String(
    metadata.full_name ||
      metadata.name ||
      identityData.full_name ||
      identityData.name ||
      user.email?.split('@')[0] ||
      'Hava user',
  )
  const avatar = String(
    metadata.avatar_url ||
      metadata.picture ||
      identityData.avatar_url ||
      identityData.picture ||
      '',
  )
  const provider = user.app_metadata?.provider
  const providerLabel =
    provider === 'google'
      ? 'Signed in with Google'
      : provider === 'email'
        ? 'Signed in with email and password'
        : 'Signed in with Supabase'

  return {
    name,
    email: user.email || '',
    avatar,
    providerLabel,
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(Boolean(supabase))
  const [authError, setAuthError] = useState(
    supabase
      ? ''
      : env.configError || 'Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to frontend/.env.',
  )
  const sessionRef = useRef<Session | null>(null)
  const refreshPromiseRef = useRef<Promise<string | null> | null>(null)

  const applySession = useCallback((next: Session | null) => {
    sessionRef.current = next
    setSession(next)
  }, [])

  const refreshSession = useCallback(async (): Promise<string | null> => {
    if (!supabase) return null
    if (!refreshPromiseRef.current) {
      refreshPromiseRef.current = (async () => {
        try {
          const { data, error } = await supabase.auth.refreshSession()
          if (error || !data.session?.access_token) {
            return null
          }
          applySession(data.session)
          return data.session.access_token
        } catch {
          return null
        } finally {
          refreshPromiseRef.current = null
        }
      })()
    }
    return refreshPromiseRef.current
  }, [applySession])

  const getValidAccessToken = useCallback(async (): Promise<string | null> => {
    if (!supabase) return null
    let current = sessionRef.current
    if (!current) {
      const { data, error } = await supabase.auth.getSession()
      if (error || !data.session) return null
      current = data.session
      applySession(current)
    }
    const expiresAtMs = current.expires_at ? current.expires_at * 1000 : 0
    const isExpiringSoon = !expiresAtMs || expiresAtMs - Date.now() < TOKEN_REFRESH_WINDOW_MS
    if (isExpiringSoon) {
      const refreshed = await refreshSession()
      if (refreshed) return refreshed
    }
    return current.access_token || null
  }, [applySession, refreshSession])

  const handleSessionExpired = useCallback(
    async (message: string) => {
      if (supabase) {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
      }
      applySession(null)
      setAuthError(message || 'Your session has expired. Please sign in again.')
    },
    [applySession],
  )

  useEffect(() => {
    registerApiAuthBridge({
      getValidAccessToken,
      refreshSession,
      onSessionExpired: handleSessionExpired,
    })
    return () => registerApiAuthBridge(null)
  }, [getValidAccessToken, refreshSession, handleSessionExpired])

  useEffect(() => {
    if (!supabase) {
      consumeUrlAuthCallback()
      return
    }

    let active = true

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        setAuthError('')
        applySession(nextSession)
      } else if (event === 'SIGNED_OUT') {
        applySession(null)
      }
    })

    const init = async () => {
      try {
        const { data, error } = await supabase!.auth.getSession()
        const urlError = consumeUrlAuthCallback()
        if (!active) return

        if (error) {
          await handleSessionExpired(urlError || error.message || 'Could not complete sign-in.')
          return
        }

        applySession(data.session)
        if (!data.session && urlError) {
          setAuthError(urlError)
        }
      } catch (err) {
        consumeUrlAuthCallback()
        if (!active) return
        const msg = err instanceof Error ? err.message : 'Could not restore your session.'
        await handleSessionExpired(msg)
      } finally {
        if (active) setLoading(false)
      }
    }

    void init()

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [applySession, handleSessionExpired])

  const signInWithGoogle = useCallback(async () => {
    if (!supabase) {
      throw new Error('Authentication is not configured.')
    }
    setAuthError('')
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/`,
        queryParams: { prompt: 'select_account' },
      },
    })
    if (error) throw error
  }, [])

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    if (!supabase) {
      throw new Error('Authentication is not configured.')
    }
    setAuthError('')
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw error
  }, [])

  const signUpWithEmail = useCallback(
    async (fullName: string, email: string, password: string) => {
      if (!supabase) {
        throw new Error('Authentication is not configured.')
      }
      setAuthError('')
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: fullName },
          emailRedirectTo: `${window.location.origin}/`,
        },
      })
      if (error) throw error
      const alreadyExists =
        Boolean(data.user) && Array.isArray(data.user?.identities) && data.user.identities.length === 0
      return {
        alreadyExists,
        needsEmailConfirmation: !alreadyExists && !data.session,
      }
    },
    [],
  )

  const signOut = useCallback(async () => {
    if (!supabase) return
    let signOutError: unknown = null
    try {
      const { error } = await supabase.auth.signOut()
      if (error) signOutError = error
    } catch (err) {
      signOutError = err
    }
    if (signOutError) {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
    }
    setAuthError('')
    applySession(null)
  }, [applySession])

  const updateProfileName = useCallback(async (name: string) => {
    if (!supabase) throw new Error('Authentication is not configured.')
    const cleanName = name.trim()
    if (!cleanName || cleanName.length > 80) {
      throw new Error('Enter a profile name between 1 and 80 characters.')
    }
    const { error } = await supabase.auth.updateUser({ data: { full_name: cleanName } })
    if (error) throw error
  }, [])

  const deleteAccount = useCallback(async () => {
    if (!supabase) throw new Error('Authentication is not configured.')
    await apiDeleteAccount()
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    applySession(null)
    if (error) {
      throw new Error(`Account deleted, but the local session could not be cleared: ${error.message}`)
    }
  }, [applySession])

  const user = session?.user ?? null
  const profile = useMemo(() => buildUserProfile(user), [user])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      profile,
      loading,
      configured: isSupabaseConfigured,
      authError,
      clearAuthError: () => setAuthError(''),
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      updateProfileName,
      signOut,
      deleteAccount,
    }),
    [
      user,
      session,
      profile,
      loading,
      authError,
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      updateProfileName,
      signOut,
      deleteAccount,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider')
  }
  return context
}
