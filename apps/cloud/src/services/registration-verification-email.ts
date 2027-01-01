import { emailConfig, sendEmail } from './email'
import { emailLayout, escapeHTML, mailDeadline } from './email-template'

export function registrationVerificationEmailTemplate(input: {
  email: string
  token: string
  origin: string
  supportEmail: string
  expiresAt: Date
  googleLoginId?: string
}) {
  const verification = new URL('/verify-email', input.origin)
  verification.searchParams.set('token', input.token)
  if (input.googleLoginId) verification.searchParams.set('google', input.googleLoginId)
  const deadline = mailDeadline(input.expiresAt)
  const subject = '验证你的 巧狸 邮箱'
  const lifetime = input.googleLoginId ? '本次 Google 登录有效期内有效' : '24 小时内有效'
  const action = input.googleLoginId ? '完成 Google 登录' : '完成账号激活'
  const safety = `链接${lifetime}。请勿转发；重新发送后，旧链接失效。`
  const text = [
    subject,
    `请验证 ${input.email}，${action}：\n${verification.toString()}`,
    `${safety}截止 ${deadline}。`,
    `需要帮助？${input.supportEmail}。若非本人操作，请忽略本邮件。`,
  ].join('\n\n')
  const html = emailLayout({
    origin: input.origin, supportEmail: input.supportEmail, title: '验证你的邮箱',
    preheader: `验证你的邮箱，${action}。链接${lifetime}。`,
    intro: `请验证 <strong class="mail-title" style="color:#141413;font-weight:500;word-break:break-all;">${escapeHTML(input.email)}</strong>，${action}。`,
    note: `${lifetime} · 截止 ${deadline}`,
    button: { label: '验证邮箱', url: verification.toString() },
    footer: safety,
  })
  return { subject, text, html }
}

/** Retries reuse the same body and key, so a retry never creates another verification token. */
export async function sendRegistrationVerificationEmail(input: {
  email: string
  token: string
  attemptId: string
  expiresAt: Date
  googleLoginId?: string
}): Promise<string> {
  const config = emailConfig()
  return sendEmail({
    to: [input.email], category: 'registration_verification',
    idempotencyKey: `solipaw-registration-verification/${input.attemptId}`,
    ...registrationVerificationEmailTemplate({ ...input, origin: config.origin, supportEmail: config.replyTo }),
  })
}
