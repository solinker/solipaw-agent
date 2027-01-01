import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fingerprintCookieDomains, snapshotCookieKey, type FingerprintCookie, type SnapshotCookie } from '@solipaw/contracts'
import type { BrowserContext } from 'playwright-core'

/** 配置带的 Cookie：引用 ID 同时是版本。 */
export type ProfileCookies = { id: string; list: readonly FingerprintCookie[] }
export const PROFILE_COOKIES_MARKER = 'solipaw-cookies.json'

export async function appliedCookieId(userDataDir: string): Promise<string | undefined> {
  try {
    const value: unknown = JSON.parse(await readFile(path.join(userDataDir, PROFILE_COOKIES_MARKER), 'utf8'))
    if (value && typeof value === 'object' && 'applied' in value && typeof value.applied === 'string') return value.applied
    throw new Error('无法识别初始 Cookie 的应用记录')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

async function markApplied(userDataDir: string, applied: string | undefined) {
  const file = path.join(userDataDir, PROFILE_COOKIES_MARKER)
  if (applied === undefined) return rm(file, { force: true })
  await writeFile(file + '.tmp', JSON.stringify({ applied }), { mode: 0o600 })
  await rename(file + '.tmp', file)
}

type BrowserCookie = Awaited<ReturnType<BrowserContext['cookies']>>[number]

// 固定版本的 Playwright 把 Chromium 分区拆成站点和内部布尔字段。只在引擎边界转换。
type ChromiumCookie = BrowserCookie & { _crHasCrossSiteAncestor?: boolean; _crPartitionKeyOpaque?: boolean }
export class UnsupportedCookiePartition extends Error {}

function fromBrowser(cookie: ChromiumCookie): SnapshotCookie {
  const { partitionKey: site, _crHasCrossSiteAncestor: ancestor } = cookie
  if (cookie._crPartitionKeyOpaque || (site === undefined) !== (ancestor === undefined))
    throw new UnsupportedCookiePartition('浏览器未提供完整的 Cookie 分区信息')
  return {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
    path: cookie.path,
    ...(cookie.expires > 0 && { expires: cookie.expires }),
    httpOnly: cookie.httpOnly,
    secure: cookie.secure,
    sameSite: cookie.sameSite,
    ...(site !== undefined && ancestor !== undefined && { partitionKey: { topLevelSite: site, hasCrossSiteAncestor: ancestor } }),
  }
}

function toBrowser({ partitionKey, ...cookie }: SnapshotCookie) {
  return {
    ...cookie, expires: cookie.expires ?? -1,
    ...(partitionKey && { partitionKey: partitionKey.topLevelSite, _crHasCrossSiteAncestor: partitionKey.hasCrossSiteAncestor }),
  }
}

/** 浏览器可能静默拒收、改写作用域或裁剪属性。 */
function matches(expected: SnapshotCookie, actual: SnapshotCookie | undefined): boolean {
  return !!actual && actual.value === expected.value && actual.httpOnly === expected.httpOnly &&
    actual.secure === expected.secure && (!expected.sameSite || actual.sameSite === expected.sameSite) &&
    (expected.expires === undefined ? actual.expires === undefined : actual.expires !== undefined && Math.abs(expected.expires - actual.expires) < 1)
}

const live = <T extends FingerprintCookie>(list: readonly T[], now: number) =>
  list.filter((cookie) => cookie.expires === undefined || cookie.expires > now / 1000)

type CookieUpdate = {
  synced?: readonly SnapshotCookie[]
  syncedInitialId?: string
  initial?: ProfileCookies
}
type CookiePlan = CookieUpdate & { previousId?: string }

/** 先确定本次实际会写哪些数据，启动参数和写入使用同一个决定。 */
export async function planCookieUpdate(userDataDir: string, input: CookieUpdate, now = Date.now()): Promise<CookiePlan> {
  const { initial, synced, syncedInitialId } = input
  if (!initial && !synced) return {}
  const applied = await appliedCookieId(userDataDir)
  const update: CookiePlan = applied === undefined ? {} : { previousId: applied }
  if (synced) {
    update.synced = synced
    if (syncedInitialId) update.syncedInitialId = syncedInitialId
  }
  if (initial && initial.id !== applied && initial.id !== syncedInitialId) {
    const list = live(initial.list, now)
    if (list.length) update.initial = { id: initial.id, list }
  }
  return update
}

/**
 * 同步快照是整份替换，新导入的初始数据只替换涉及的域。合成最终结果后一次写入并核验。
 * 失败时用本次启动前的内存副本回滚，不向日志或错误传递浏览器返回的原始值。
 */
export async function writeCookieUpdate(context: BrowserContext, userDataDir: string, update: CookiePlan, now = Date.now()) {
  const { synced, initial, syncedInitialId } = update
  // 启动内核可能耗时数秒，期间过期的条目不能再决定清理范围。
  const incoming = live(initial?.list ?? [], now)
  if (!synced && !incoming.length) return
  const domains = fingerprintCookieDomains(incoming)
  const covered = (cookie: { domain: string }) =>
    domains.some((domain) => cookie.domain === domain || cookie.domain.endsWith('.' + domain))
  const list = [...live(synced ?? [], now).filter((cookie) => !covered(cookie)), ...incoming]
  const failure = synced ? '同步的 Cookie 未能完整恢复，已停止启动' : '配置的 Cookie 未能写入浏览器，已停止启动'
  // Firefox's privileged BiDi storage API accepts invalid prefix attributes.
  // Check the complete incoming set before clearing any native cookies.
  if (list.some(cookie =>
    (cookie.name.startsWith('__Host-') && (!cookie.secure || cookie.domain.startsWith('.') || cookie.path !== '/')) ||
    (cookie.name.startsWith('__Secure-') && !cookie.secure)
  )) throw new Error(failure + '。请检查 Cookie 前缀和安全属性后重试')
  const before = await context.cookies()
  // 不可序列化的分区也不能参与回滚，必须在清除本机数据之前停下。
  const previous = (synced ? before : before.filter(covered)).map(fromBrowser)
  const clear = async () => {
    if (synced) return context.clearCookies()
    for (const domain of domains)
      await context.clearCookies({ domain: new RegExp('(^|\\.)' + domain.replaceAll('.', '\\.') + '$') })
  }
  const applied = incoming.length ? initial?.id : syncedInitialId
  let marked = false
  const rollback = async () => {
    try {
      if (marked) await markApplied(userDataDir, update.previousId)
      await clear()
      if (previous.length) await context.addCookies(previous.map(toBrowser))
    } catch {
      throw new Error(failure + '。未能恢复本机原有 Cookie，请检查浏览器数据')
    }
  }
  try {
    await clear()
    if (list.length) await context.addCookies(list.map(toBrowser))
    const current = (await context.cookies()).filter((cookie) => synced || covered(cookie)).map(fromBrowser)
    const present = new Map(current.map((cookie) => [snapshotCookieKey(cookie), cookie]))
    if (current.length !== list.length || present.size !== list.length || list.some((cookie) => !matches(cookie, present.get(snapshotCookieKey(cookie)))))
      throw new Error(failure)
  } catch {
    await rollback()
    throw new Error(failure + '。请检查 Cookie 后重试')
  }
  return {
    rollback,
    commit: async () => {
      if (!applied || applied === update.previousId) return
      try {
        await markApplied(userDataDir, applied)
        marked = true
      } catch {
        throw new Error('无法记录 Cookie 应用版本，请检查本机存储空间后重试')
      }
    },
  }
}

/** 排序包含完整分区，浏览器返回顺序变化不应生成新版本。 */
export async function readBrowserCookies(context: BrowserContext): Promise<SnapshotCookie[]> {
  return (await context.cookies()).map(fromBrowser)
    .sort((a, b) => snapshotCookieKey(a).localeCompare(snapshotCookieKey(b)))
}
