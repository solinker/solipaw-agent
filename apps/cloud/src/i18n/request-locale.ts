import { cookies, headers } from 'next/headers'
import { localeCookie, resolveLocaleSettings } from './locale'

export async function getRequestLocale() {
  return (await getRequestLocaleSettings()).locale
}

export async function getRequestLocaleSettings() {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()])
  return resolveLocaleSettings(
    cookieStore.get(localeCookie)?.value,
    requestHeaders.get('accept-language')
  )
}
