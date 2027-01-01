'use client'

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  appearanceChannel,
  appearanceCookie,
  getAppearanceCookieValue,
  getAppearanceTokens,
  maxAppearanceCookieLength,
  parseAppearancePreferences,
  resolveAppearanceMode,
  type AppearanceMode,
  type AppearancePreferences,
} from '@solipaw/contracts/appearance-preferences'

interface AppearanceContextValue {
  resolvedMode: AppearanceMode
  setMode(mode: AppearanceMode): void
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null)

export function AppearanceProvider({
  initialPreferences,
  children,
}: {
  initialPreferences: AppearancePreferences
  children: ReactNode
}) {
  const preferences = useRef(initialPreferences)
  const channel = useRef<BroadcastChannel | null>(null)
  const cookie = useRef<string | undefined>(undefined)
  const [resolvedMode, setResolvedMode] = useState(() =>
    resolveAppearanceMode(initialPreferences.mode, false)
  )

  const apply = useCallback((next: AppearancePreferences) => {
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
    const mode = resolveAppearanceMode(next.mode, dark)
    const root = document.documentElement
    root.classList.toggle('dark', mode === 'dark')
    root.dataset.appearanceMode = mode
    root.dataset.appearancePreset = next.preset
    root.dataset.appearanceMotion = next.motion
    root.style.colorScheme = mode
    for (const [name, value] of Object.entries(getAppearanceTokens(next, mode)))
      root.style.setProperty(name, value)
    preferences.current = next
    setResolvedMode(mode)
  }, [])

  useLayoutEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const changed = () => apply(preferences.current)
    const sync = () => {
      let stored: string | undefined
      try {
        stored = getAppearanceCookieValue(document.cookie)
      } catch {
        return
      }
      if (stored === cookie.current) return
      cookie.current = stored
      apply(parseAppearancePreferences(stored))
    }
    const visible = () => {
      if (document.visibilityState === 'visible') sync()
    }
    changed()
    sync()
    try {
      channel.current = new BroadcastChannel(appearanceChannel)
      channel.current.addEventListener('message', sync)
    } catch {
      // Focus and visibility events still pick up updates from another tab.
    }
    media.addEventListener('change', changed)
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', visible)
    return () => {
      channel.current?.close()
      channel.current = null
      media.removeEventListener('change', changed)
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [apply])

  function setMode(mode: AppearanceMode) {
    // The website toggles light/dark only. Keep the rest of the validated theme intact.
    const next = { ...preferences.current, mode }
    apply(next)
    const encoded = encodeURIComponent(JSON.stringify(next))
    if (encoded.length > maxAppearanceCookieLength) return
    try {
      const secure = window.location.protocol === 'https:' ? '; Secure' : ''
      document.cookie = `${appearanceCookie}=${encoded}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`
      if (getAppearanceCookieValue(document.cookie) !== encoded) return
      cookie.current = encoded
      channel.current?.postMessage({ version: 1 })
    } catch {
      // Keep the current page usable even when the browser blocks cookies.
    }
  }

  return (
    <AppearanceContext.Provider value={{ resolvedMode, setMode }}>
      {children}
    </AppearanceContext.Provider>
  )
}

export function useAppearance() {
  const context = useContext(AppearanceContext)
  if (!context) throw new Error('AppearanceProvider is required')
  return context
}
