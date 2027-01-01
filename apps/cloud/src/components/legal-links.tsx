'use client'

import Link from 'next/link'
import { createContext, useContext, type ReactNode } from 'react'
import type { LegalDocumentKind } from '@/lib/legal-settings'
import { useLocale } from '@/i18n/locale-provider'
import { cn } from '@solipaw/ui/lib/utils'

const documents = {
  privacy: { href: '/privacy', label: '隐私政策' },
  terms: { href: '/terms', label: '用户服务协议' },
} as const

const VisibleDocuments = createContext<readonly LegalDocumentKind[]>([])

export function useVisibleLegalDocuments() {
  return useContext(VisibleDocuments)
}

export function LegalLinksProvider({
  documents,
  children,
}: {
  documents: readonly LegalDocumentKind[]
  children: ReactNode
}) {
  return <VisibleDocuments.Provider value={documents}>{children}</VisibleDocuments.Provider>
}

export function LegalLinks({ className }: { className?: string }) {
  const { t } = useLocale()
  const visible = useContext(VisibleDocuments)
  if (!visible.length) return null
  const linkClass = 'hover:text-foreground underline-offset-4 hover:underline'
  return (
    <nav
      aria-label={t('法律信息')}
      className={cn('flex flex-wrap justify-center gap-x-5 gap-y-2', className)}
    >
      {visible.map((kind) => {
        const { href, label } = documents[kind]
        return (
          <Link key={href} href={href} className={linkClass}>
            {t(label)}
          </Link>
        )
      })}
    </nav>
  )
}

export function LegalDocumentLink({
  kind,
  variant = 'book',
  className,
}: {
  kind: LegalDocumentKind
  variant?: 'book' | 'dashed'
  className?: string
}) {
  const { t, locale } = useLocale()
  const visible = useContext(VisibleDocuments)
  if (!visible.includes(kind)) return null
  const { href, label } = documents[kind]
  const style =
    variant === 'dashed'
      ? 'text-foreground/85 hover:text-foreground underline decoration-dashed decoration-muted-foreground/60 underline-offset-4 transition-colors'
      : 'hover:text-foreground underline underline-offset-4'
  return (
    <Link
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      prefetch={false}
      onClick={(event) => event.stopPropagation()}
      className={cn(style, className)}
    >
      {variant === 'dashed' || locale === 'en-US' ? t(label) : `《${label}》`}
    </Link>
  )
}
