export type Locale = 'zh-CN' | 'en-US'
export type LocalePreference = 'auto' | Locale

export const localeCookie = 'solipaw-locale'

export function normalizeLocale(value: string | null | undefined): Locale | null {
  if (!value) return null
  const language = value.toLowerCase()
  if (language === 'zh' || language.startsWith('zh-')) return 'zh-CN'
  if (language === 'en' || language.startsWith('en-')) return 'en-US'
  return null
}

function browserLanguage(acceptLanguage: string | null) {
  const preferences = (acceptLanguage ?? '')
    .split(',')
    .map((part, index) => {
      const [language, ...parameters] = part.trim().split(';')
      const qualityValue = parameters.find((parameter) => parameter.trim().startsWith('q='))
      return {
        locale: normalizeLocale(language),
        quality: qualityValue ? Number(qualityValue.trim().slice(2)) : 1,
        index,
      }
    })
    .filter((item) => item.locale && item.quality > 0 && item.quality <= 1)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)
  return preferences[0]?.locale ?? null
}

/**
 * Picks the automatic interface language from the system/browser language list. Chinese when
 * Chinese ranks above English; every other case, including a request without any language
 * signal, uses English.
 */
export function detectLocale(acceptLanguage: string | null): Locale {
  return browserLanguage(acceptLanguage) === 'zh-CN' ? 'zh-CN' : 'en-US'
}

export function preferredLocale(cookie: string | null | undefined, acceptLanguage: string | null): Locale {
  return normalizeLocale(cookie) ?? detectLocale(acceptLanguage)
}

export function resolveLocaleSettings(cookie: string | null | undefined, acceptLanguage: string | null) {
  const preference: LocalePreference = normalizeLocale(cookie) ?? 'auto'
  const browserLocale = detectLocale(acceptLanguage)
  return {
    preference,
    browserLocale,
    locale: preference === 'auto' ? browserLocale : preference,
  }
}

export function formatMessage(message: string, values?: Record<string, string | number>) {
  return values
    ? message.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match))
    : message
}
