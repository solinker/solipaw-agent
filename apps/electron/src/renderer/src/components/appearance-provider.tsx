import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  appearanceSchema, defaultAppearancePreferences, getAppearanceTokens, resolveAppearanceMode, validateCustomColors,
  type AppearanceMode, type AppearancePatch, type AppearancePreferences,
} from '@solipaw/contracts/appearance-preferences'

interface AppearanceContextValue {
  preferences: AppearancePreferences
  resolvedMode: AppearanceMode
  update(patch: AppearancePatch): boolean
  reset(): boolean
  persisted: boolean
  error: string | null
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null)

function applyAppearance(preferences: AppearancePreferences, mode: AppearanceMode) {
  const root = document.documentElement
  root.classList.toggle('dark', mode === 'dark')
  root.dataset.appearanceMode = mode
  root.dataset.appearancePreset = preferences.preset
  root.dataset.appearanceMotion = preferences.motion
  root.style.colorScheme = mode
  for (const [name, value] of Object.entries(getAppearanceTokens(preferences, mode)))
    root.style.setProperty(name, value)
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState(defaultAppearancePreferences)
  const current = useRef(preferences)
  const [media] = useState(() => matchMedia('(prefers-color-scheme: dark)'))
  const [dark, setDark] = useState(media.matches)
  const [error, setError] = useState<string | null>(null)
  const [persisted, setPersisted] = useState(true)
  const resolvedMode = resolveAppearanceMode(preferences.mode, dark)
  useLayoutEffect(() => applyAppearance(preferences, resolvedMode), [preferences, resolvedMode])
  useEffect(() => {
    const change = () => setDark(media.matches)
    media.addEventListener('change', change)
    let active = true
    void window.solipaw.appearance.readPreferences().then(value => {
      if (!active || current.current !== defaultAppearancePreferences) return
      current.current = value
      setPreferences(value)
    }).catch(() => setError('无法读取外观设置'))
    return () => { active = false; media.removeEventListener('change', change) }
  }, [media])

  const update = useCallback((patch: AppearancePatch) => {
    const result = appearanceSchema.safeParse({ ...current.current, ...patch })
    if (!result.success) {
      setError('外观设置包含无效的选项或数值。')
      return false
    }
    const validation = validateCustomColors(result.data)
    if (!validation.valid) {
      setError(validation.errors[0].message)
      return false
    }
    const next = result.data
    current.current = next
    setPreferences(next)
    setPersisted(false)
    setError(null)
    void window.solipaw.appearance.savePreferences(next).then(() => {
      if (current.current === next) setPersisted(true)
    }, () => {
      if (current.current === next) setError('无法保存设备外观设置，当前外观仅在本页面生效。')
    })
    return true
  }, [])
  const reset = useCallback(() => update(structuredClone(defaultAppearancePreferences)), [update])

  return (
    <AppearanceContext.Provider value={{ preferences, resolvedMode, update, reset, persisted, error }}>
      {children}
    </AppearanceContext.Provider>
  )
}

export function useOptionalAppearance(): AppearanceContextValue | null {
  return useContext(AppearanceContext)
}

export function useResolvedAppearance(): AppearanceMode {
  return useOptionalAppearance()?.resolvedMode ?? 'light'
}

export function useAppearance(): AppearanceContextValue {
  const context = useOptionalAppearance()
  if (!context) throw new Error('AppearanceProvider is required')
  return context
}
