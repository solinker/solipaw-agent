import type { Metadata } from 'next'
import type { Locale } from '@/i18n/locale'
import { getLegalSettings, legalDocumentKinds, type LegalDocumentKind } from '@/lib/legal-settings'
import { siteUrl } from '@/lib/site-url'
import { privacy } from './privacy'
import { terms } from './terms'
import type { LegalSource } from './legal-source'
import { BRAND_NAME } from '@/lib/brand'

const sources: Record<LegalDocumentKind, LegalSource> = { privacy, terms }

export function getLegalDocument(kind: LegalDocumentKind, locale: Locale) {
  const pick = (text: { zh: string; en: string }) => (locale === 'en-US' ? text.en : text.zh)
  const source = sources[kind]
  const visibleLink = ({ href }: { href: string }) => {
    if (href === '/refund') return false
    const target = legalDocumentKinds.find((name) => href === `/${name}`)
    return !target || getLegalSettings(target).visible
  }
  return {
    title: pick(source.title),
    description: pick(source.description),
    sections: source.sections.map((section) => ({
      id: section.id,
      title: pick(section.title),
      paragraphs: section.paragraphs.map(pick),
      items: section.items?.map(pick),
      after: section.after?.map(pick),
      links: section.links
        ?.filter(visibleLink)
        .map((link) => ({ href: link.href, label: pick(link.label) })),
    })),
  }
}

export function legalMetadata(kind: LegalDocumentKind, locale: Locale): Metadata {
  const settings = getLegalSettings(kind)
  if (!settings.visible) return { robots: { index: false, follow: false } }
  const document = getLegalDocument(kind, locale)
  return {
    metadataBase: siteUrl,
    title: `${document.title} · ${BRAND_NAME}`,
    description: document.description,
    alternates: { canonical: `/${kind}` },
    robots: { index: settings.published, follow: true },
    openGraph: { title: document.title, description: document.description, url: `/${kind}` },
  }
}
