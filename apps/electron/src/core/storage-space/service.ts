import { readdir, rmdir, truncate } from 'node:fs/promises'
import path from 'node:path'
import type { StorageArea, StorageAreaId, StorageItem } from '@solipaw/api/desktop'
import { RequestError } from '@solipaw/contracts'
import { ACCOUNT_KEY, CHROMIUM_CACHE_PATHS, IDENTITY_KEY, classifyEntry } from './catalog'
import { browserRunning, chromiumCachePaths, directories, mtimeOf, removeEntry, sizeOf, sizeOfAll } from './files'

/** 同步开关和已上传的快照分开记录。 */
export type StorageConfig = { id: string; name: string; serial: number; synced: boolean; cookieSnapshotAt?: number }
export interface StorageSpaceOptions {
  dataDirectory: string
  profilesRoot?: string
  logsDirectory: string
  owner(): Promise<string | null>
  /** 账号段、身份段，与内置浏览器的数据目录同一个算法。 */
  accountKey(owner: string): string
  identityKey(dataIdentity: string): string
  /** 整个配置库；离线时报错（这时不判断哪些目录对不上）。 */
  configs(): Promise<StorageConfig[]>
  kernel?: { overview(): Promise<{ bytes: number; stale: { bytes: number } }>; clean(): Promise<void> }
  extensions: { cacheUsage(): Promise<{ count: number; bytes: number }>; clean(): Promise<{ removed: number; bytes: number }> }
  activeBrowsers(): number
  log(level: 'info' | 'warn', event: string, detail?: string): void
}

type ClearResult = { removed: number; bytes: number; skipped: number }
const empty = (): ClearResult => ({ removed: 0, bytes: 0, skipped: 0 })

/** 设置中的浏览器数据、内核、扩展、缓存和日志管理。 */
export class StorageSpace {
  constructor(private readonly options: StorageSpaceOptions) {}

  private at(...parts: string[]) {
    return path.join(this.options.dataDirectory, ...parts)
  }

  async overview(area: StorageAreaId): Promise<StorageArea> {
    switch (area) {
      case 'profiles': return this.profilesArea()
      case 'kernels': {
        const overview = await this.options.kernel?.overview()
        return { id: area, bytes: overview?.bytes ?? 0, reclaimable: overview?.stale.bytes ?? 0 }
      }
      case 'extensions': {
        const usage = await this.options.extensions.cacheUsage()
        return { id: area, bytes: usage.bytes, reclaimable: usage.bytes }
      }
      case 'temporary': {
        const bytes = await sizeOf(this.at('browser-temp'))
        return { id: area, bytes, reclaimable: bytes }
      }
      case 'client': {
        const bytes = await sizeOfAll(await this.clientCachePaths())
        return { id: area, bytes, reclaimable: bytes }
      }
      case 'logs': {
        const bytes = await sizeOfAll(await this.logFiles())
        return { id: area, bytes, reclaimable: bytes }
      }
      case 'legacy':
      case 'other': {
        const items = await this.topEntries(area)
        const bytes = items.reduce((sum, item) => sum + item.bytes, 0)
        return { id: area, bytes, reclaimable: area === 'legacy' ? bytes : 0, items }
      }
    }
  }

  /** 内置浏览器的数据目录：`profiles/<账号>/<身份>/<种子>`。当前账号的逐个对上名字，其他账号的整个算一项。 */
  private async profilesArea(): Promise<StorageArea> {
    const owner = await this.options.owner()
    if (!owner) throw new RequestError('请先登录', 401)
    const mine = this.options.accountKey(owner)
    const root = this.options.profilesRoot ?? this.at('profiles')
    const configs = await this.options.configs().then((list) => list, () => null)
    const configByKey = new Map((configs ?? []).map((config) => [this.options.identityKey(config.id), config]))
    const items: StorageItem[] = []
    for (const account of await directories(root)) {
      if (!ACCOUNT_KEY.test(account)) continue
      if (account !== mine) {
        const scan = await this.scanDirectory(path.join(root, account), 2)
        items.push({ id: account, kind: 'otherAccount', name: '', ...scan })
        continue
      }
      for (const identity of await directories(path.join(root, account))) {
        if (!IDENTITY_KEY.test(identity)) continue
        const scan = await this.scanDirectory(path.join(root, account, identity), 1)
        const config = configByKey.get(identity)
        const base = { id: `${account}/${identity}`, ...scan }
        if (config) items.push({
          ...base, kind: 'config', name: config.serial ? `#${config.serial} ${config.name}` : config.name, synced: config.synced,
          ...(config.cookieSnapshotAt !== undefined && { cookieSnapshotAt: config.cookieSnapshotAt }),
        })
        else items.push({ ...base, kind: 'unknownBrowser', name: '', ...(configs && { orphan: true }) })
      }
    }
    items.sort((a, b) => b.bytes - a.bytes)
    return {
      id: 'profiles',
      bytes: items.reduce((sum, item) => sum + item.bytes, 0),
      reclaimable: items.reduce((sum, item) => sum + (item.inUse ? 0 : item.cacheBytes ?? 0), 0),
      items,
    }
  }

  /** Chromium 数据目录在 `depth` 层以下（身份下是种子，账号下是身份/种子）：合计大小、缓存大小、开着没有、最后用的时间。 */
  private async scanDirectory(dir: string, depth: 1 | 2) {
    const userDataDirs = depth === 1
      ? (await directories(dir)).map((seed) => path.join(dir, seed))
      : (await Promise.all((await directories(dir)).map(async (identity) =>
          (await directories(path.join(dir, identity))).map((seed) => path.join(dir, identity, seed))))).flat()
    let cacheBytes = 0
    let inUse = false
    let at: number | null = null
    for (const userDataDir of userDataDirs) {
      cacheBytes += await sizeOfAll(await chromiumCachePaths(userDataDir))
      if (await browserRunning(userDataDir)) inUse = true
      const used = await mtimeOf(path.join(userDataDir, 'Local State')) ?? await mtimeOf(userDataDir)
      if (used !== null && (at === null || used > at)) at = used
    }
    return { bytes: await sizeOf(dir), cacheBytes, inUse, at }
  }

  /** 旧版本数据或没登记的：数据目录顶层的那几项。 */
  private async topEntries(area: 'legacy' | 'other'): Promise<StorageItem[]> {
    const items: StorageItem[] = []
    for (const entry of await readdir(this.options.dataDirectory, { withFileTypes: true }).catch(() => [])) {
      if (classifyEntry(entry.name, entry.isDirectory()) !== area) continue
      const full = this.at(entry.name)
      items.push({ id: entry.name, kind: 'entry', name: entry.name, bytes: await sizeOf(full), at: await mtimeOf(full), inUse: false })
    }
    return items.sort((a, b) => b.bytes - a.bytes)
  }

  /** Electron 窗口的缓存：数据目录顶层和 `Partitions/<名字>` 里的缓存（`CHROMIUM_CACHE_PATHS`）。 */
  private async clientCachePaths() {
    const partitions = this.at('Partitions')
    const roots = [this.options.dataDirectory, ...(await directories(partitions)).map((name) => path.join(partitions, name))]
    const paths: string[] = []
    for (const root of roots) {
      // Electron 的数据目录不分用户资料目录：缓存直接在顶层。
      paths.push(...CHROMIUM_CACHE_PATHS.profile.map((name) => path.join(root, name)))
      paths.push(...(await chromiumCachePaths(root)).filter((item) => !paths.includes(item)))
    }
    return paths
  }

  private async logFiles() {
    const names = await readdir(this.options.logsDirectory).catch(() => [] as string[])
    return names.filter((name) => !name.startsWith('.')).map((name) => path.join(this.options.logsDirectory, name))
  }

  // ---- 清理 ----

  async clear(input: { area: StorageAreaId; ids?: string[]; mode?: 'cache' | 'remove' }): Promise<ClearResult> {
    const result = await this.clearArea(input)
    this.options.log('info', 'storage.cleared', JSON.stringify({ area: input.area, mode: input.mode, ...result }))
    return result
  }

  private async clearArea({ area, ids, mode }: { area: StorageAreaId; ids?: string[]; mode?: 'cache' | 'remove' }): Promise<ClearResult> {
    switch (area) {
      case 'profiles': return this.clearProfiles(ids, mode ?? 'cache')
      case 'kernels': {
        if (!this.options.kernel) return empty()
        const before = (await this.options.kernel.overview()).stale.bytes
        await this.options.kernel.clean()
        const after = (await this.options.kernel.overview()).stale.bytes
        return { removed: before > after ? 1 : 0, bytes: Math.max(0, before - after), skipped: after > 0 ? 1 : 0 }
      }
      case 'extensions': {
        const result = await this.options.extensions.clean()
        return { ...result, skipped: 0 }
      }
      case 'temporary': {
        if (this.options.activeBrowsers() > 0) throw new RequestError('请先关闭已启动的浏览器再清理临时文件', 409)
        return this.removeChildren([this.at('browser-temp')])
      }
      case 'client': throw new RequestError('客户端缓存由客户端清理', 400)
      case 'logs': {
        const result = empty()
        for (const file of await this.logFiles()) {
          const size = await sizeOf(file)
          // 写日志的一方每次追加时打开文件：清空内容不影响接着写。
          if (await truncate(file, 0).then(() => true, () => false)) {
            result.removed++
            result.bytes += size
          } else result.skipped++
        }
        return result
      }
      case 'legacy': {
        const known = new Set((await this.topEntries('legacy')).map((item) => item.id))
        const result = empty()
        for (const name of ids ?? known) {
          if (!known.has(name)) continue
          const bytes = await removeEntry(this.at(name))
          if (bytes) {
            result.removed++
            result.bytes += bytes
          } else result.skipped++
        }
        return result
      }
      case 'other': throw new RequestError('这些文件不由客户端管理', 400)
    }
  }

  private async removeChildren(roots: string[]): Promise<ClearResult> {
    const result = empty()
    for (const root of roots)
      for (const name of await readdir(root).catch(() => [] as string[])) {
        const bytes = await removeEntry(path.join(root, name))
        if (bytes) {
          result.removed++
          result.bytes += bytes
        } else result.skipped++
      }
    return result
  }

  private async clearProfiles(ids: string[] | undefined, mode: 'cache' | 'remove'): Promise<ClearResult> {
    // 删除只按点名的来，不给“全部删除”。
    if (mode === 'remove' && !ids) throw new RequestError('要删除的浏览器用户目录没有指定', 400)
    const owner = await this.options.owner()
    if (!owner) throw new RequestError('请先登录', 401)
    const root = this.options.profilesRoot ?? this.at('profiles')
    // 要清的身份目录：`<账号>/<身份>`；其他账号的 `<账号>` 展开成它下面的每个身份。
    const targets: string[] = []
    const requested = ids ?? (await directories(root)).filter((account) => ACCOUNT_KEY.test(account))
    for (const id of requested) {
      const [account, identity, extra] = id.split('/')
      if (!account || !ACCOUNT_KEY.test(account) || extra !== undefined) continue
      if (identity !== undefined) {
        if (IDENTITY_KEY.test(identity)) targets.push(path.join(root, account, identity))
        continue
      }
      // 不带身份：整个账号。当前账号只在不给 `ids`（全部清缓存）时展开，删除要逐个点名。
      if (ids && account === this.options.accountKey(owner) && mode === 'remove') continue
      for (const name of await directories(path.join(root, account))) if (IDENTITY_KEY.test(name)) targets.push(path.join(root, account, name))
    }
    const result = empty()
    for (const identityDir of targets) {
      const seeds = (await directories(identityDir)).map((seed) => path.join(identityDir, seed))
      const running = await Promise.all(seeds.map(browserRunning))
      if (mode === 'cache') {
        for (const [index, seed] of seeds.entries()) {
          if (running[index]) {
            result.skipped++
            continue
          }
          let freed = 0
          for (const cache of await chromiumCachePaths(seed)) freed += await removeEntry(cache)
          if (freed) {
            result.removed++
            result.bytes += freed
          }
        }
        continue
      }
      if (running.some(Boolean)) {
        result.skipped++
        continue
      }
      // 没传上去的数据同步快照（`<种子>.sync-pending*`，在种子目录旁边）留着：下次打开时还要上传。
      let freed = 0
      for (const name of await readdir(identityDir).catch(() => [] as string[]))
        if (!name.includes('.sync-pending')) freed += await removeEntry(path.join(identityDir, name))
      await rmdir(identityDir).catch(() => undefined)
      result.removed++
      result.bytes += freed
    }
    // 账号目录空了一起删。
    for (const account of await directories(root)) await rmdir(path.join(root, account)).catch(() => undefined)
    return result
  }
}
