import { createContext, useCallback, useContext, useLayoutEffect, useState, type ReactNode } from 'react'
import { UiTextProvider } from '@solipaw/ui/ui-text'
import { formatMessage, resolveLocaleSettings, type Locale, type LocalePreference } from './locale'
import { englishTranslations } from './english-translations'

type Translate = (source: string, values?: Record<string, string | number>) => string
interface LocaleContextValue {
  locale: Locale
  preference: LocalePreference
  setLocalePreference(preference: LocalePreference): void
  t: Translate
}
const LocaleContext = createContext<LocaleContextValue | null>(null)
const key = 'solipaw.locale'

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState(() => resolveLocaleSettings(localStorage.getItem(key), navigator.language).preference)
  const { locale } = resolveLocaleSettings(preference, navigator.languages.join(','))
  const setLocalePreference = useCallback((next: LocalePreference) => {
    localStorage.setItem(key, next)
    setPreference(next)
  }, [])
  useLayoutEffect(() => { document.documentElement.lang = locale }, [locale])
  const t = useCallback<Translate>((source, values) =>
    formatMessage(locale === 'en-US' ? englishTranslations[source] ?? source : source, values), [locale])
  return (
    <LocaleContext.Provider value={{ locale, preference, setLocalePreference, t }}>
      <UiTextProvider translate={t}>{children}</UiTextProvider>
    </LocaleContext.Provider>
  )
}

export function useLocale() {
  const value = useContext(LocaleContext)
  if (!value) throw new Error('LocaleProvider is required')
  return value
}
