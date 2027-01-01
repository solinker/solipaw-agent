import type { Metadata } from 'next'
import { z } from 'zod'
import { getRequestLocale } from '@/i18n/request-locale'
import { humanCheckPublicConfig } from '@/services/human-check'
import { GoogleAuthResult } from './_components/google-auth-result'
import { BRAND_NAME } from '@/lib/brand'
import { unsupportedRegistrationEmail } from '@/lib/registration-email-domain'

export async function generateMetadata(): Promise<Metadata> {
  return {
    title:
      (await getRequestLocale()) === 'en-US'
        ? `Google authorization · ${BRAND_NAME}`
        : 'Google 授权结果 · 巧狸',
    robots: { index: false, follow: false },
  }
}

export default async function GoogleAuthPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string | string[]; error?: string | string[] }>
}) {
  const params = await searchParams
  const parsed = z.uuid().safeParse(params.id)
  const id = !params.error && parsed.success ? parsed.data : null
  return <GoogleAuthResult
    key={id}
    id={id}
    callbackError={params.error === 'email-domain' ? unsupportedRegistrationEmail : undefined}
    humanCheck={humanCheckPublicConfig()}
  />
}
