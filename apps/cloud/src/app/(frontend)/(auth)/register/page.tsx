import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { loginReturnPath } from '@/lib/auth-navigation'
import { getCurrentUser } from '@/services/session'
import { AuthPageForm } from '@/app/(frontend)/(auth)/_components/auth-page-form'
import { getRequestLocale } from '@/i18n/request-locale'
import { googleAuthAvailable } from '@/services/google-oauth'
import { humanCheckPublicConfig } from '@/services/human-check'
import { BRAND_NAME } from '@/lib/brand'

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: (await getRequestLocale()) === 'en-US' ? `Register · ${BRAND_NAME}` : '注册 · 巧狸',
    referrer: 'no-referrer',
    robots: { index: false, follow: false },
  }
}

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>
}) {
  const params = await searchParams
  if (await getCurrentUser()) redirect(loginReturnPath(params.next))
  return (
    <AuthPageForm
      mode="register"
      googleEnabled={googleAuthAvailable()}
      humanCheck={humanCheckPublicConfig()}
      next={typeof params.next === 'string' ? params.next : undefined}
    />
  )
}
