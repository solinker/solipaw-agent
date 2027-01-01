import { Toaster } from '@solipaw/ui/components/toast'
import type { Metadata } from 'next'
import { getRequestLocale, getRequestLocaleSettings } from '@/i18n/request-locale'
import { BRAND_NAME, brandIcons } from '@/lib/brand'
import { renderFrontendDocument } from '../_components/frontend-document'

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getRequestLocale()
  return locale === 'en-US'
    ? {
        title: `${BRAND_NAME} · Fingerprint Browser`,
        description: 'Manage separate browser profiles, proxies and extensions.',
        icons: brandIcons,
      }
    : {
        title: '巧狸 · 指纹浏览器',
        description: '管理独立的浏览器配置、代理和扩展。',
        icons: brandIcons,
      }
}

export default async function FrontendLayout({ children }: { children: React.ReactNode }) {
  return renderFrontendDocument(<><Toaster />{children}</>, await getRequestLocaleSettings())
}
