import { solipawWebsite } from '@solipaw/contracts/desktop-release'
import { LegalLinks } from '@/components/legal-links'
import { AuthWindowBar } from '../_components/auth-window-bar'
import { getRequestLocale } from '@/i18n/request-locale'
import { legalText } from '@/i18n/legal-translations'

export default async function LegalLayout({ children }: { children: React.ReactNode }) {
  const t = legalText(await getRequestLocale())
  return (
    <div className="bg-background flex min-h-dvh flex-col">
      <AuthWindowBar className="border-border border-b" />
      <main className="mx-auto w-full max-w-3xl flex-1 px-5 py-8 sm:px-8 sm:py-12">
        <a
          href={solipawWebsite}
          className="text-muted-foreground hover:text-foreground mb-8 inline-block text-sm underline-offset-4 hover:underline"
        >
          ← {t('返回首页')}
        </a>
        {children}
      </main>
      <footer className="text-muted-foreground border-border border-t px-5 py-6 text-xs">
        <LegalLinks />
      </footer>
    </div>
  )
}
