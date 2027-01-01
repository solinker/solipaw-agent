import { z } from 'zod'

export type EmailConfigurationIssue = {
  setting: 'RESEND_API_KEY' | 'INVITATION_EMAIL_FROM' | 'NEXT_PUBLIC_SERVER_URL'
  reason: 'missing' | 'invalid'
}

/** Shared by product mail, Payload's admin auth mail and the standalone check (`pnpm email:check`). */
export function readEmailConfig() {
  const apiKey = process.env.RESEND_API_KEY?.trim() ?? ''
  const from = process.env.INVITATION_EMAIL_FROM?.trim() ?? ''
  const serverURL = process.env.NEXT_PUBLIC_SERVER_URL?.trim() ?? ''
  const issues: EmailConfigurationIssue[] = []
  if (!apiKey) issues.push({ setting: 'RESEND_API_KEY', reason: 'missing' })
  const mailbox = from.match(/^[^<>]+<([^<>]+)>$/)?.[1]?.trim() ?? from
  if (!from || /[\r\n]/.test(from) || !z.email().safeParse(mailbox).success)
    issues.push({ setting: 'INVITATION_EMAIL_FROM', reason: from ? 'invalid' : 'missing' })
  let origin = ''
  try {
    const url = new URL(serverURL)
    if (
      url.username || url.password ||
      (url.protocol !== 'https:' &&
        !(process.env.NODE_ENV !== 'production' && url.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    ) throw new Error('Invalid site origin')
    origin = url.origin
  } catch {
    issues.push({ setting: 'NEXT_PUBLIC_SERVER_URL', reason: serverURL ? 'invalid' : 'missing' })
  }
  return { issues, config: issues.length ? null : { apiKey, from, replyTo: mailbox, origin } }
}
