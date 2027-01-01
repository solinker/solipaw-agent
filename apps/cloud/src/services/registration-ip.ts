import { createHmac } from 'node:crypto'
import { isIP, SocketAddress } from 'node:net'
import { APIError } from 'payload'

export function normalizeRegistrationIP(value: string): string {
  const input = value.trim()
  const family = isIP(input)
  if (!family || input.length > 64 || input.includes('%'))
    throw new APIError('服务无法确认请求来源，请联系管理员', 503)
  const normalized = new SocketAddress({ address: input, family: family === 6 ? 'ipv6' : 'ipv4' })
    .address
  const mapped = normalized.startsWith('::ffff:') ? normalized.slice(7) : ''
  return isIP(mapped) === 4 ? mapped : normalized
}

/** Public account forms that keep a per-IP attempt bucket (registration-limits.ts). */
export type IPScope = 'registration' | 'login' | 'password-reset' | 'desktop-email' | 'desktop-github' | 'browser-key'

export function registrationIPKey(request: Request): string {
  return clientIPKey(request, 'registration')
}

/** A keyed digest of the trusted client IP; each scope gets unrelated keys, so buckets never mix. */
export function clientIPKey(request: Request, scope: IPScope): string {
  const secret = process.env.PAYLOAD_SECRET
  if (!secret) throw new APIError('服务尚未完成配置', 503)
  const header = process.env.TRUSTED_CLIENT_IP_HEADER?.trim()
  let address: string
  if (!header) {
    if (process.env.NODE_ENV === 'production')
      throw new APIError('服务尚未配置可信请求来源，请联系管理员', 503)
    // Next Request does not expose the socket peer. Never trust arbitrary forwarding headers.
    address = 'development-shared'
  } else {
    if (!/^[a-zA-Z][a-zA-Z0-9-]{0,127}$/.test(header))
      throw new APIError('服务的请求来源配置无效，请联系管理员', 503)
    const value = request.headers.get(header)
    if (!value) throw new APIError('服务无法确认请求来源，请联系管理员', 503)
    address = normalizeRegistrationIP(value)
  }
  return createHmac('sha256', secret).update(`${scope}-ip:v1:${address}`).digest('hex')
}
