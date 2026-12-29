import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type {
  AppearancePreferences,
  ResolvedTheme,
  ThemePreference,
} from '../types'

interface ThemeContextValue {
  themePreference: ThemePreference
  resolvedTheme: ResolvedTheme
  appearance: AppearancePreferences
  setThemePreference: (next: ThemePreference) => void
  toggleTheme: () => void
  setAppearance: (next: AppearancePreferences) => void
  resetAppearance: () => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)
const STORAGE_KEY = 'hava-theme'
const APPEARANCE_KEY = 'hava-appearance'

const DEFAULT_APPEARANCE: AppearancePreferences = {
  highContrast: 'system',
  accent: 'ice-blue',
  reduceTransparency: false,
  reduceMotion: false,
  fontSize: 'default',
}

function loadAppearance(): AppearancePreferences {
  try {
    const stored = JSON.parse(localStorage.getItem(APPEARANCE_KEY) || 'null')
    if (!stored || typeof stored !== 'object') return DEFAULT_APPEARANCE
    return {
      highContrast:
        stored.highContrast === 'on' || stored.highContrast === 'off'
          ? stored.highContrast
          : 'system',
      accent: stored.accent === 'violet' || stored.accent === 'amber' ? stored.accent : 'ice-blue',
      reduceTransparency: stored.reduceTransparency === true,
      reduceMotion: stored.reduceMotion === true,
      fontSize:
        stored.fontSize === 'small' || stored.fontSize === 'large' ? stored.fontSize : 'default',
    }
  } catch {
    return DEFAULT_APPEARANCE
  }
}

const ACCENT_COLORS: Record<AppearancePreferences['accent'], { light: string; dark: string }> = {
  'ice-blue': { light: '#245c9a', dark: '#78aee8' },
  violet: { light: '#7c5ac7', dark: '#b8a1e8' },
  amber: { light: '#9a671f', dark: '#e6b86a' },
}

function getSystemTheme(): ResolvedTheme {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function getInitialTheme(): ThemePreference {
  const stored = localStorage.getItem(STORAGE_KEY)
  return stored === 'light' || stored === 'dark' ? stored : 'system'
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(getInitialTheme)
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(getSystemTheme)
  const [appearance, setAppearanceState] = useState<AppearancePreferences>(loadAppearance)
  const resolvedTheme = themePreference === 'system' ? systemTheme : themePreference

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const handleChange = () => setSystemTheme(media.matches ? 'dark' : 'light')
    media.addEventListener('change', handleChange)
    return () => media.removeEventListener('change', handleChange)
  }, [])

  useEffect(() => {
    document.body.dataset.theme = resolvedTheme
    document.documentElement.style.colorScheme = resolvedTheme
    localStorage.setItem(STORAGE_KEY, themePreference)
  }, [themePreference, resolvedTheme])

  useEffect(() => {
    const contrastMedia = window.matchMedia('(prefers-contrast: more)')
    const applyContrast = () => {
      const resolvedHighContrast =
        appearance.highContrast === 'on' ||
        (appearance.highContrast === 'system' && contrastMedia.matches)
      document.body.dataset.highContrast = resolvedHighContrast ? 'true' : 'false'
    }
    applyContrast()
    contrastMedia.addEventListener('change', applyContrast)

    const accent = ACCENT_COLORS[appearance.accent][resolvedTheme]
    document.body.style.setProperty('--accent', accent)
    document.body.style.setProperty('--accent-hover', accent)
    document.body.style.setProperty('--accent-soft', `${accent}18`)
    document.body.style.setProperty('--accent-ring', `${accent}32`)
    document.body.dataset.reduceTransparency = String(appearance.reduceTransparency)
    document.body.dataset.reduceMotion = String(appearance.reduceMotion)
    document.body.dataset.fontSize = appearance.fontSize
    document.body.style.removeProperty('--text')

    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(appearance))
    return () => contrastMedia.removeEventListener('change', applyContrast)
  }, [appearance, resolvedTheme])

  const setThemePreference = useCallback((next: ThemePreference) => {
    setThemePreferenceState(next)
  }, [])

  const toggleTheme = useCallback(() => {
    setThemePreferenceState(resolvedTheme === 'dark' ? 'light' : 'dark')
  }, [resolvedTheme])

  const setAppearance = useCallback((next: AppearancePreferences) => {
    setAppearanceState(next)
  }, [])

  const resetAppearance = useCallback(() => {
    setAppearanceState(DEFAULT_APPEARANCE)
    setThemePreferenceState('system')
  }, [])

  const value = useMemo<ThemeContextValue>(
    () => ({
      themePreference,
      resolvedTheme,
      appearance,
      setThemePreference,
      toggleTheme,
      setAppearance,
      resetAppearance,
    }),
    [themePreference, resolvedTheme, appearance, setThemePreference, toggleTheme, setAppearance, resetAppearance],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext)
  if (!context) {
    throw new Error('useTheme must be used within ThemeProvider')
  }
  return context
}
