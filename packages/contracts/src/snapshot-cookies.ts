import { z } from 'zod'
import { FINGERPRINT_COOKIES_PER_DOMAIN, fingerprintCookieKey, fingerprintCookieSchema, fingerprintCookiesSchema } from './fingerprint-cookies.js'

// Chromium 的可序列化分区以带协议的站点和跨站祖先标志共同标识。不能猜测缺失的标志。
const partitionKey = z.strictObject({
  topLevelSite: z.string().refine((site) => {
    const url = URL.parse(site)
    return url && (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === site && !url.port
  }),
  hasCrossSiteAncestor: z.boolean(),
})

const snapshotCookieSchema = fingerprintCookieSchema.safeExtend({ partitionKey: partitionKey.optional() })
  .refine((cookie) => !cookie.partitionKey || cookie.secure)
export type SnapshotCookie = z.infer<typeof snapshotCookieSchema>

export function snapshotCookieKey(cookie: SnapshotCookie): string {
  const partition = cookie.partitionKey
  return JSON.stringify([fingerprintCookieKey(cookie), partition?.topLevelSite, partition?.hasCrossSiteAncestor])
}

// 两个内核的 CookieMonster 都按分区、域名累计名称和值的字节数。
const partitionDomainBytes = 10 * 1024
const encoder = new TextEncoder()

// 手动导入的数量和域名限制适用于普通集合。不同分区的同名条目不共享同一个域名配额。
export const snapshotCookiesSchema = z.array(snapshotCookieSchema).superRefine((cookies, ctx) => {
  const ordinary = cookies.filter((cookie) => !cookie.partitionKey)
  if (!fingerprintCookiesSchema.safeParse(ordinary).success) {
    ctx.addIssue({ code: 'custom', message: '普通 Cookie 集合无效' })
    return
  }
  const keys = new Set<string>()
  const usage = new Map<string, { count: number; bytes: number }>()
  for (const cookie of cookies) {
    if (!cookie.partitionKey) continue
    const key = snapshotCookieKey(cookie)
    if (keys.has(key)) {
      ctx.addIssue({ code: 'custom', message: '同一分区内有重复 Cookie' })
      return
    }
    keys.add(key)
    const { topLevelSite, hasCrossSiteAncestor } = cookie.partitionKey
    const group = JSON.stringify([topLevelSite, hasCrossSiteAncestor, cookie.domain.replace(/^\./, '')])
    const total = usage.get(group) ?? { count: 0, bytes: 0 }
    total.count++
    total.bytes += encoder.encode(cookie.name + cookie.value).length
    if (total.count > FINGERPRINT_COOKIES_PER_DOMAIN || total.bytes > partitionDomainBytes) {
      ctx.addIssue({ code: 'custom', message: '分区 Cookie 超出域名配额' })
      return
    }
    usage.set(group, total)
  }
})
