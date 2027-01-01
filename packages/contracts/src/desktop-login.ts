import { z } from 'zod'
import { deviceIdentitySchema } from './device-identity.js'

/**
 * 桌面端登录交接：桌面端发起的邮箱注册与 Google 登录在浏览器里完成后，以及已登录的网页把会话交给桌面端。
 * 凭证只有桌面端自己持有的 verifier，经 HTTPS 兑换；`solipaw://` 链接里没有会话和密钥。
 */
export const DESKTOP_SCHEME = 'solipaw'
const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
export const desktopChallengeSchema = secret
export const desktopLoginClaimSchema = z.strictObject({ id: z.uuid(), code: secret, challenge: secret })
export const desktopLoginCompleteSchema = z.strictObject({
  verifier: secret,
  deviceToken: z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/),
  device: deviceIdentitySchema,
})
export const desktopLoginCancelSchema = z.strictObject({ verifier: secret })

/** 浏览器里的步骤已完成（邮箱已验证、Google 已授权）：只用来唤起桌面端去兑换，不带任何凭证。 */
export const DESKTOP_READY_URL = `${DESKTOP_SCHEME}://auth/ready`

export type DesktopCallback = { kind: 'ready' } | { kind: 'handoff'; id: string; code: string }

export function desktopHandoffURL(input: { id: string; code: string }): string {
  const value = z.strictObject({ id: z.uuid(), code: secret }).parse(input)
  return `${DESKTOP_SCHEME}://auth/handoff?${new URLSearchParams(value).toString()}`
}

export function parseDesktopCallback(value: string): DesktopCallback | null {
  try {
    const url = new URL(value)
    if (url.protocol !== `${DESKTOP_SCHEME}:` || url.hostname !== 'auth' || url.username || url.password || url.port || url.hash)
      return null
    const keys: string[] = []
    url.searchParams.forEach((_value, key) => keys.push(key))
    if (url.pathname === '/ready') return keys.length === 0 ? { kind: 'ready' } : null
    if (url.pathname !== '/handoff' || keys.length !== 2 || url.searchParams.getAll('id').length !== 1 || url.searchParams.getAll('code').length !== 1)
      return null
    const parsed = z.strictObject({ id: z.uuid(), code: secret }).safeParse({
      id: url.searchParams.get('id'), code: url.searchParams.get('code'),
    })
    return parsed.success ? { kind: 'handoff', ...parsed.data } : null
  } catch {
    return null
  }
}
