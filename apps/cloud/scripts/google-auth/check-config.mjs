import { loadCloudEnvironment } from '../lib/cloud-environment.mjs'
import { getLegalSettings } from '../../src/lib/legal-settings.ts'
import { googleOAuthConfig } from '../../src/services/google-oauth.ts'
import { humanCheckConfig } from '../../src/services/human-check.ts'

const args = process.argv.slice(2)
if (args.some((arg) => arg !== '--production')) {
  console.error('Usage: pnpm --filter @solipaw/cloud google:check [--production]')
  process.exit(1)
}
const production = args.includes('--production')
loadCloudEnvironment(production ? 'production' : 'development')
let failures = 0
function check(label, test) {
  try {
    if (!test()) throw new Error('Not configured')
    console.log(`PASS ${label}`)
  } catch {
    failures++
    console.error(`MISSING/INVALID ${label}`)
  }
}

console.log(`Google sign-in configuration (${production ? 'production' : 'development'})`)
check('GOOGLE_AUTH_ENABLED, GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET', () => {
  googleOAuthConfig()
  return true
})
check('GOOGLE_REGISTRATION_ENABLED=true', () => process.env.GOOGLE_REGISTRATION_ENABLED === 'true')
check('NEXT_PUBLIC_SERVER_URL uses the expected secure origin', () => {
  const url = new URL(process.env.NEXT_PUBLIC_SERVER_URL || '')
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return false
  return production
    ? url.protocol === 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    : url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
})
const legal = getLegalSettings('privacy')
for (const [name, value] of [
  ['SITE_OPERATOR_NAME', legal.operatorName],
  ['SITE_OPERATOR_REGION', legal.operatorRegion],
  ['SITE_CONTACT_EMAIL', legal.contactEmail],
  ['SITE_PRIVACY_EFFECTIVE_DATE (approved privacy policy)', legal.effectiveDate],
  [
    'SITE_TERMS_EFFECTIVE_DATE (approved terms of service)',
    getLegalSettings('terms').effectiveDate,
  ],
])
  check(name, () => Boolean(value))
check('Alibaba Cloud captcha settings match this environment', () => {
  const config = humanCheckConfig()
  return !production || config !== null
})
if (production) {
  check('TRUSTED_CLIENT_IP_HEADER is configured', () =>
    Boolean(process.env.TRUSTED_CLIENT_IP_HEADER?.trim())
  )
  check('RESEND_API_KEY and INVITATION_EMAIL_FROM are configured', () =>
    Boolean(process.env.RESEND_API_KEY?.trim() && process.env.INVITATION_EMAIL_FROM?.trim())
  )
}
console.log(
  'This checks local configuration only; it does not publish the app, contact Google or verify live proxy, DNS, mail delivery or HTTPS.'
)
process.exitCode = failures ? 1 : 0
