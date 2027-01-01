import { GoogleVerifyEmail } from '../_components/google-verify-email'
import type { Metadata } from 'next'
import { VerifyEmailContent } from '../_components/verify-email-content'
import { getRequestLocale } from '@/i18n/request-locale'
import { BRAND_NAME } from '@/lib/brand'

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: (await getRequestLocale()) === 'en-US' ? `Activate account · ${BRAND_NAME}` : '激活账号 · 巧狸',
    referrer: 'no-referrer',
    robots: { index: false, follow: false },
  }
}

export default async function VerifyEmailPage({ searchParams }: {
  searchParams: Promise<{ token?: string | string[]; google?: string | string[] }>
}) {
  const { token, google } = await searchParams
  if (typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) && typeof google === 'string' && /^[0-9a-f-]{36}$/.test(google))
    return <GoogleVerifyEmail id={google} token={token} />
  return <VerifyEmailContent token={typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null} />
}
