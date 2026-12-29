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
  preset: 'hava',
  accent: 'default',
  background: '#000000',
  foreground: '#ededed',
}

function loadAppearance(): AppearancePreferences {
  try {
    const stored = JSON.parse(localStorage.getItem(APPEARANCE_KEY) || 'null')
    if (!stored || typeof stored !== 'object') return DEFAULT_APPEARANCE
    return { ...DEFAULT_APPEARANCE, ...stored }
  } catch {
    return DEFAULT_APPEARANCE
  }
}

const ACCENT_COLORS: Record<AppearancePreferences['accent'], { light: string; dark: string }> = {
  default: { light: '#1f6b53', dark: '#73cfa6' },
  blue: { light: '#245c9a', dark: '#78aee8' },
  violet: { light: '#7c5ac7', dark: '#b8a1e8' },
  amber: { light: '#9a671f', dark: '#e6b86a' },
}

function getSystemTheme(): ResolvedTheme {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function getInitialTheme(): { theme: ThemePreference; hasExplicitPreference: boolean } {
  const stored = localStorage.getItem(STORAGE_KEY)
  if (stored === 'light' || stored === 'dark') {
    return { theme: stored, hasExplicitPreference: true }
  }
  return { theme: getSystemTheme(), hasExplicitPreference: false }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [initial] = useState(getInitialTheme)
  const [theme, setTheme] = useState<ThemePreference>(initial.theme)
  const [hasExplicitPreference, setHasExplicitPreference] = useState(initial.hasExplicitPreference)
  const [appearance, setAppearanceState] = useState<AppearancePreferences>(loadAppearance)

  useEffect(() => {
    if (hasExplicitPreference) return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const handleChange = () => setTheme(media.matches ? 'dark' : 'light')
    media.addEventListener('change', handleChange)
    return () => media.removeEventListener('change', handleChange)
  }, [hasExplicitPreference])

  useEffect(() => {
    document.body.dataset.theme = theme
    document.documentElement.style.colorScheme = theme
    if (hasExplicitPreference) {
      localStorage.setItem(STORAGE_KEY, theme)
    }
  }, [theme, hasExplicitPreference])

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

    const accent = ACCENT_COLORS[appearance.accent][theme]
    document.body.style.setProperty('--accent', accent)
    document.body.style.setProperty('--accent-hover', accent)
    document.body.style.setProperty('--accent-soft', `${accent}18`)
    document.body.style.setProperty('--accent-ring', `${accent}32`)

    if (/^#[0-9a-f]{6}$/i.test(appearance.background) && appearance.background !== DEFAULT_APPEARANCE.background) {
      document.body.style.setProperty('--canvas', appearance.background)
    } else {
      document.body.style.removeProperty('--canvas')
    }
    if (/^#[0-9a-f]{6}$/i.test(appearance.foreground) && appearance.foreground !== DEFAULT_APPEARANCE.foreground) {
      document.body.style.setProperty('--text', appearance.foreground)
    } else {
      document.body.style.removeProperty('--text')
    }

    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(appearance))
    return () => contrastMedia.removeEventListener('change', applyContrast)
  }, [appearance, theme])

  const setThemePreference = useCallback((next: ThemePreference) => {
    setHasExplicitPreference(true)
    setTheme(next)
  }, [])

  const toggleTheme = useCallback(() => {
    setHasExplicitPreference(true)
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
  }, [])

  const setAppearance = useCallback((next: AppearancePreferences) => {
    setAppearanceState(next)
  }, [])

  const resetAppearance = useCallback(() => {
    setAppearanceState(DEFAULT_APPEARANCE)
  }, [])

  const value = useMemo<ThemeContextValue>(
    () => ({
      themePreference: theme,
      resolvedTheme: theme,
      appearance,
      setThemePreference,
      toggleTheme,
      setAppearance,
      resetAppearance,
    }),
    [theme, appearance, setThemePreference, toggleTheme, setAppearance, resetAppearance],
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
