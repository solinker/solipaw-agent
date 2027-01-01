import { z } from 'zod'
import type { FingerprintProfile } from './browser-binding.js'
import { browserKernelMilestoneSchema } from './browser-kernel-release.js'
import { fingerprintRegionFieldSchema } from './fingerprint.js'

/** 内置浏览器的启动页（参考 AdsPower）：Cloud 的 `/start` 页面，配置信息放在地址的 `#` 后面。 */
export const START_PAGE_PATH = '/start'

/**
 * 页面自己读不到、只有配置里有的东西。放在 `#` 后：浏览器不把它发给服务器，服务器日志里没有配置名称和代理地址。
 * 不含代理账号和密码。
 */
export const startPageInfoSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(100),
  remark: z.string().max(500).optional(),
  startedAt: z.number().int().nonnegative(),
  /** 大版本（`m159`）。 */
  kernel: browserKernelMilestoneSchema,
  proxy: z.strictObject({ scheme: z.enum(['http', 'https', 'socks4', 'socks5']), host: z.string().min(1).max(300) }).optional(),
  ipMatch: z.array(fingerprintRegionFieldSchema),
})
export type StartPageInfo = z.infer<typeof startPageInfoSchema>

export function startPageInfo(profile: FingerprintProfile, defaultKernel: string, startedAt: number): StartPageInfo {
  const server = profile.config.proxy?.server
  const url = server ? new URL(server) : undefined
  return {
    id: profile.id,
    name: profile.name,
    ...(profile.remark && { remark: profile.remark }),
    startedAt,
    kernel: profile.kernel ?? defaultKernel,
    ...(url && { proxy: { scheme: url.protocol.slice(0, -1) as 'http' | 'https' | 'socks4' | 'socks5', host: url.host } }),
    ipMatch: profile.ipMatch ?? [],
  }
}

const toBase64Url = (text: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromBase64Url = (value: string) =>
  new TextDecoder().decode(Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0)))

export function startPageUrl(origin: string, info: StartPageInfo): string {
  const url = new URL(START_PAGE_PATH, origin)
  url.hash = toBase64Url(JSON.stringify(info))
  return url.href
}

/** `location.hash` → 配置信息；没有或不是这个格式时为 null。 */
export function parseStartPageHash(hash: string): StartPageInfo | null {
  const value = hash.replace(/^#/, '')
  if (!value) return null
  try {
    const parsed = startPageInfoSchema.safeParse(JSON.parse(fromBase64Url(value)))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
