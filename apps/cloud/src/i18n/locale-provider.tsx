'use client'

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { UiTextProvider } from '@solipaw/ui/ui-text'
import { formatMessage, localeCookie, type Locale, type LocalePreference } from './locale'
import { englishTranslations as english } from './english-translations'

type Translate = (source: string, values?: Record<string, string | number>) => string
interface LocaleContextValue {
  locale: Locale
  preference: LocalePreference
  setLocalePreference: (preference: LocalePreference) => void
  t: Translate
}

const LocaleContext = createContext<LocaleContextValue | null>(null)

export function saveLocalePreference(next: LocalePreference) {
  document.cookie =
    next === 'auto'
      ? `${localeCookie}=; Path=/; Max-Age=0; SameSite=Lax`
      : `${localeCookie}=${next}; Path=/; Max-Age=31536000; SameSite=Lax`
}

export function LocaleProvider({
  initialPreference,
  browserLocale,
  children,
}: {
  initialPreference: LocalePreference
  browserLocale: Locale
  children: ReactNode
}) {
  const [preference, setPreference] = useState(initialPreference)
  const locale = preference === 'auto' ? browserLocale : preference
  const router = useRouter()
  const setLocalePreference = useCallback(
    (next: LocalePreference) => {
      if (next === preference) return
      saveLocalePreference(next)
      document.documentElement.lang = next === 'auto' ? browserLocale : next
      setPreference(next)
      router.refresh()
    },
    [preference, browserLocale, router]
  )
  const t = useCallback<Translate>(
    (source, values) =>
      formatMessage(locale === 'en-US' ? (english[source] ?? source) : source, values),
    [locale]
  )
  return (
    <LocaleContext.Provider value={{ locale, preference, setLocalePreference, t }}>
      <UiTextProvider translate={t}>{children}</UiTextProvider>
    </LocaleContext.Provider>
  )
}

export function useLocale(): LocaleContextValue {
  const context = useContext(LocaleContext)
  if (!context) throw new Error('LocaleProvider is required')
  return context
}
