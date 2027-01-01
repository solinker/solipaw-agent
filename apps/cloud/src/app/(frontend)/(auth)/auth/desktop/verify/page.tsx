import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { humanCheckPublicConfig } from '@/services/human-check'
import { DesktopVerification } from './verification'

export const metadata: Metadata = { referrer: 'no-referrer', robots: { index: false, follow: false } }

export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string; action?: string }> }) {
  const search = await searchParams
  const id = z.uuid().safeParse(search.id)
  if (!id.success || !['link', 'captcha'].includes(search.action ?? '')) return notFound()
  return <DesktopVerification key={id.data} id={id.data} link={search.action === 'link'} config={humanCheckPublicConfig()} />
}
