import { dashboardTranslations } from './dashboard-translations'
import { authTranslations } from './auth-translations'
import { errorTranslations } from './error-translations'
import { uiTranslations } from './ui-translations'
import { legalLinkTranslations } from './legal-translations'
import { startPageTranslations } from './start-page-translations'

/** Registered app dictionary; later sections override earlier ones. */
export const englishTranslations: Record<string, string> = {
  ...legalLinkTranslations,
  // The start page fills gaps only; shared words keep the app's existing translation.
  ...startPageTranslations,
  ...authTranslations,
  ...dashboardTranslations,
  ...errorTranslations,
  ...uiTranslations,
}
