import type { Metadata } from 'next'
import { getRequestLocale } from '@/i18n/request-locale'
import { humanCheckPublicConfig } from '@/services/human-check'
import { ForgotPasswordContent } from './_components/forgot-password-content'
import { BRAND_NAME } from '@/lib/brand'

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: (await getRequestLocale()) === 'en-US' ? `Forgot password · ${BRAND_NAME}` : '找回密码 · 巧狸',
    referrer: 'no-referrer',
    robots: { index: false, follow: false },
  }
}

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>
}) {
  const params = await searchParams
  return (
    <ForgotPasswordContent
      humanCheck={humanCheckPublicConfig()}
      next={typeof params.next === 'string' ? params.next : undefined}
    />
  )
}
