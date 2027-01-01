import type { Metadata } from 'next'
import { getRequestLocale } from '@/i18n/request-locale'
import { DesktopAuthResult } from './_components/desktop-auth-result'
import { BRAND_NAME } from '@/lib/brand'

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: (await getRequestLocale()) === 'en-US' ? `Desktop authorization · ${BRAND_NAME}` : '桌面端授权 · 巧狸',
    referrer: 'no-referrer',
    robots: { index: false, follow: false },
  }
}

/** Shown in the system browser after the desktop app asked this signed-in browser to approve its sign-in. */
export default async function DesktopAuthPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  const { error } = await searchParams
  return <DesktopAuthResult failed={Boolean(error)} />
}
