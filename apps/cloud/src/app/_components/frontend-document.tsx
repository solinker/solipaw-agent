import { TooltipProvider } from '@solipaw/ui/components/tooltip'
import { LegalLinksProvider } from '@/components/legal-links'
import { getVisibleLegalDocuments } from '@/lib/legal-settings'
import { LocaleProvider } from '@/i18n/locale-provider'
import type { resolveLocaleSettings } from '@/i18n/locale'
import { cookies } from 'next/headers'
import { AppearanceProvider } from '@/components/appearance-provider'
import { appBuildId } from '@/lib/app-build'
import {
  appearanceCookie,
  getAppearanceBootstrap,
  getAppearanceTokens,
  parseAppearancePreferences,
  resolveAppearanceMode,
} from '@solipaw/contracts/appearance-preferences'
import '../(frontend)/globals.css'

export async function renderFrontendDocument(
  children: React.ReactNode,
  { locale, preference, browserLocale }: ReturnType<typeof resolveLocaleSettings>
) {
  const appearance = parseAppearancePreferences((await cookies()).get(appearanceCookie)?.value)
  const mode = resolveAppearanceMode(appearance.mode, false)
  return (
    <html
      lang={locale}
      className={mode === 'dark' ? 'dark' : undefined}
      style={{ ...getAppearanceTokens(appearance, mode), colorScheme: mode } as React.CSSProperties}
      data-appearance-mode={mode}
      data-appearance-preset={appearance.preset}
      data-appearance-motion={appearance.motion}
      suppressHydrationWarning={appearance.mode === 'system'}
    >
      <head>
        <meta name="solipaw-build" content={appBuildId()} />
        <script
          id="appearance-init"
          dangerouslySetInnerHTML={{ __html: getAppearanceBootstrap(appearance) }}
        />
      </head>
      <body>
        <LocaleProvider initialPreference={preference} browserLocale={browserLocale}>
          <AppearanceProvider initialPreferences={appearance}>
            <TooltipProvider>
              <LegalLinksProvider documents={getVisibleLegalDocuments()}>
                {children}
              </LegalLinksProvider>
            </TooltipProvider>
          </AppearanceProvider>
        </LocaleProvider>
      </body>
    </html>
  )
}
