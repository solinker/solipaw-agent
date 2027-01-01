const registrationEmailDomains = new Set([
  'solinker.com',
  'gmail.com', 'googlemail.com',
  'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'icloud.com', 'me.com', 'mac.com',
  'yahoo.com', 'yahoo.co.jp', 'yahoo.co.uk', 'ymail.com',
  'proton.me', 'protonmail.com', 'protonmail.ch', 'pm.me',
  'aol.com', 'gmx.com', 'gmx.de', 'mail.com', 'fastmail.com',
  'qq.com', 'foxmail.com',
  '163.com', '126.com', 'yeah.net',
  'sina.com', 'sina.cn', 'sohu.com', 'aliyun.com', '139.com', '189.cn',
])

export const unsupportedRegistrationEmail = '请使用常见邮箱（如 QQ、163、Gmail、Outlook）或 solinker.com 邮箱注册。'

/** Check the complete domain of a validated address, including addresses supplied by Google. */
export function isRegistrationEmailAllowed(email: string): boolean {
  const domain = email.trim().toLowerCase().split('@')[1]
  return domain !== undefined && registrationEmailDomains.has(domain)
}
