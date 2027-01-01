import { getRequestLocale } from '@/i18n/request-locale'
import { LegalDocument } from '../_components/legal-document'
import { legalMetadata } from '../_lib/legal-documents'

export async function generateMetadata() {
  return legalMetadata('terms', await getRequestLocale())
}

export default function TermsPage() {
  return <LegalDocument kind="terms" />
}
