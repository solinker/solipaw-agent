import type { PayloadEmailAdapter, SendEmailOptions } from 'payload'
import { APIError } from 'payload'
import { sendEmail } from './email'

type MailAddress = string | { name?: string; address: string }

function addresses(value: SendEmailOptions['to']): string[] | undefined {
  if (value === undefined) return undefined
  return ((Array.isArray(value) ? value : [value]) as MailAddress[]).map((address) =>
    typeof address === 'string' ? address : address.name ? `${address.name} <${address.address}>` : address.address)
}

/** Payload's own auth mail (admin password reset) uses the same provider and verified sender as product mail. */
export const payloadEmailAdapter: PayloadEmailAdapter<{ id: string }> = () => {
  const from = process.env.INVITATION_EMAIL_FROM?.trim() ?? ''
  const sender = from.match(/^([^<>]+)<([^<>]+)>$/)
  return {
    name: 'solipaw-resend',
    defaultFromName: sender?.[1]?.trim() ?? 'SoliPaw',
    defaultFromAddress: sender?.[2]?.trim() ?? from,
    async sendEmail(message) {
      // Auth emails contain strings. Reject other transports rather than silently losing content.
      if (message.attachments?.length ||
          (message.html !== undefined && typeof message.html !== 'string') ||
          (message.text !== undefined && typeof message.text !== 'string'))
        throw new APIError('邮件包含不支持的内容', 400)
      return { id: await sendEmail({
        to: addresses(message.to) ?? [], cc: addresses(message.cc), bcc: addresses(message.bcc),
        replyTo: addresses(message.replyTo), subject: message.subject ?? '',
        html: message.html as string | undefined, text: message.text as string | undefined, category: 'payload_auth',
      }) }
    },
  }
}
