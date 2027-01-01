import type { Metadata } from 'next'
import { CheckEmailContent } from '../_components/check-email-content'
import { getRequestLocale } from '@/i18n/request-locale'
import { BRAND_NAME } from '@/lib/brand'

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: (await getRequestLocale()) === 'en-US' ? `Verify your email · ${BRAND_NAME}` : '验证邮箱 · 巧狸',
    referrer: 'no-referrer',
    robots: { index: false, follow: false },
  }
}

export default async function CheckEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>
}) {
  const params = await searchParams
  return <CheckEmailContent next={typeof params.next === 'string' ? params.next : undefined} />
}
