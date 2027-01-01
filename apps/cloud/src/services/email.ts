import { APIError } from 'payload'
import { setTimeout as delay } from 'node:timers/promises'
import { readEmailConfig } from './email-config'

export class EmailError extends APIError {}

export function emailConfig() {
  const { config } = readEmailConfig()
  if (!config) throw new EmailError('邮件服务尚未配置，请联系管理员', 503)
  return config
}

export interface Email {
  to: string[]
  subject: string
  html?: string
  text?: string
  cc?: string[]
  bcc?: string[]
  replyTo?: string[]
  /** Resend tag, so the dashboard can tell verification mail from password resets. */
  category: string
  /** With a key, transient failures retry the identical body; without one a retry could send twice. */
  idempotencyKey?: string
}

function retryAfterMs(value: string | null): number | undefined {
  if (!value) return undefined
  const wait = /^\d+(\.\d+)?$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(wait) ? wait : undefined
}

/**
 * Sends through Resend's HTTPS API and returns the provider's message ID. Network errors, timeouts, 408, 429 and 5xx
 * retry up to three times (0.5 s, 1 s) when the mail has an idempotency key; a provider wait over 2 s is left to the
 * user. Provider bodies and transport errors never surface: they may contain secret links or credentials.
 */
export async function sendEmail(email: Email): Promise<string> {
  const config = emailConfig()
  const body = JSON.stringify({
    from: config.from, reply_to: email.replyTo ?? config.replyTo, to: email.to, cc: email.cc, bcc: email.bcc,
    subject: email.subject, html: email.html, text: email.text, tags: [{ name: 'category', value: email.category }],
  })
  const attempts = email.idempotencyKey ? 3 : 1
  for (let attempt = 0; ; attempt++) {
    let retryDelay = 500 * 2 ** attempt
    let retryable = true
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
          ...(email.idempotencyKey ? { 'Idempotency-Key': email.idempotencyKey } : {}),
        },
        body,
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      })
      if (response.ok) {
        const result: unknown = await response.json()
        if (result && typeof result === 'object' && 'id' in result &&
            typeof result.id === 'string' && /^[A-Za-z0-9-]{1,128}$/.test(result.id))
          return result.id
      } else {
        await response.body?.cancel()
        retryDelay = Math.max(retryDelay, retryAfterMs(response.headers.get('Retry-After')) ?? 0)
        retryable = response.status === 408 || response.status === 429 || response.status >= 500
      }
    } catch {
      /* Network failure or timeout: retried below. */
    }
    if (!retryable || attempt + 1 >= attempts || retryDelay > 2000)
      throw new EmailError('邮件发送失败，请稍后重试', 502)
    await delay(retryDelay)
  }
}
