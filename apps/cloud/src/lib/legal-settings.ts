import { z } from 'zod'

const text = z.string().trim().min(1).max(200)
const email = z.email().max(254)
const date = z.iso.date()

function setting(name: string, schema: z.ZodType<string>) {
  const result = schema.safeParse(process.env[name]?.trim())
  return result.success ? result.data : null
}

export const legalDocumentKinds = ['privacy', 'terms'] as const
export type LegalDocumentKind = (typeof legalDocumentKinds)[number]

const effectiveDates: Record<LegalDocumentKind, string> = {
  privacy: 'SITE_PRIVACY_EFFECTIVE_DATE',
  terms: 'SITE_TERMS_EFFECTIVE_DATE',
}

/** Operator details are shared. Each document needs its own approval. */
export function getLegalSettings(kind: LegalDocumentKind) {
  const settings = {
    operatorName: setting('SITE_OPERATOR_NAME', text),
    operatorRegion: setting('SITE_OPERATOR_REGION', text),
    contactEmail: setting('SITE_CONTACT_EMAIL', email),
    effectiveDate: setting(effectiveDates[kind], date),
  }
  const published = Object.values(settings).every(Boolean)
  // Privacy remains accessible for disclosure. Only approved terms are public.
  return { ...settings, published, visible: kind === 'privacy' || published }
}

export function getVisibleLegalDocuments() {
  return legalDocumentKinds.filter((kind) => getLegalSettings(kind).visible)
}
