import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/site-url'
import { getLegalSettings, legalDocumentKinds } from '@/lib/legal-settings'

// Publication details come from the deployed environment, not the image's build configuration.
export const dynamic = 'force-dynamic'

export default function sitemap(): MetadataRoute.Sitemap {
  const pages: MetadataRoute.Sitemap = []
  for (const kind of legalDocumentKinds) {
    const legal = getLegalSettings(kind)
    if (legal.published && legal.effectiveDate) {
      pages.push({
        url: new URL(`/${kind}`, siteUrl).href,
        lastModified: legal.effectiveDate,
        changeFrequency: 'yearly',
        priority: 0.3,
      })
    }
  }
  return pages
}
