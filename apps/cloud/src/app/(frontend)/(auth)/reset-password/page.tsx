import type { Metadata } from 'next'
import { getRequestLocale } from '@/i18n/request-locale'
import { ResetPasswordContent } from './_components/reset-password-content'
import { BRAND_NAME } from '@/lib/brand'

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: (await getRequestLocale()) === 'en-US' ? `Reset password · ${BRAND_NAME}` : '重设密码 · 巧狸',
    // The link carries a one-time secret: never leak it through the Referer header or search engines.
    referrer: 'no-referrer',
    robots: { index: false, follow: false },
  }
}

/** Opened from the password reset email: `?token=` is the 43-character base64url secret, valid for one hour. */
export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams
  return <ResetPasswordContent token={typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null} />
}
