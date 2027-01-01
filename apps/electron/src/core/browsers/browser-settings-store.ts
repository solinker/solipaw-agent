import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import {
  CHROMIUM_KERNEL,
  isFirefoxKernel,
  browserSettingsCommandSchema,
  fingerprintConflictMessage,
  fingerprintStartupProblem,
  fingerprintSyncOf,
  fingerprintProxyExitKey,
  matchFingerprintRegion,
  fingerprintCookieJar,
  fingerprintCookiesSchema,
  mergeFingerprintCookies,
  type FingerprintCookie,
  type FingerprintCookieChange,
  type FingerprintCookieJar,
  type BrowserSettings,
  type BrowserSettingsCommand,
  type FingerprintProfile,
  type BrowserKernelOption,
  type KernelFamily,
  type FingerprintCatalog,
  type FingerprintConfig,
  type FingerprintGpu,
  type FingerprintProxyExit,
  type FingerprintRegionField,
  type FingerprintRecord,
  type FingerprintOption,
  profileKernelOf,
} from '@solipaw/contracts'
import type { ProxyPool } from './proxy-pool'
import { offline, type FingerprintLibrary } from './fingerprint-library'
import { saveWithDeviceSession } from './device-session'
import { hasPendingUpload } from './config-snapshots'
import type { StorageConfig } from '../storage-space/service'
import type { ConfigSyncHistory } from '../sync/config-sync-history'

/** 种子哈希：`profile_id`（`<dataKey>.<种子哈希>`）用的是完整 16 位，内核按它绑定目录，不能改。 */
const seedKeyOf = (seed: string) => createHash('sha256').update(seed).digest('hex').slice(0, 16)
/** 账号段：账号哈希的前 8 位。 */
export const accountKeyOf = (owner: string) => createHash('sha256').update(owner).digest('hex').slice(0, 8)
/** 数据身份段：配置 ID 去掉横线后的前 12 位。 */
export const identityKeyOf = (dataIdentity: string) => dataIdentity.replace(/-/g, '').slice(0, 12)
/**
 * 内置浏览器的数据目录：`profiles/<账号8位>/<身份12位>/<种子8位>`，三个平台相同。
 * Windows 内核要求 user-data-dir 不超过 128 个字符（FP_STORAGE_PATH_BUDGET），
 * `C:\Users\Administrator\AppData\Roaming\solipaw` 下这个目录是 92 个字符。
 */
export function builtinDataRoot(root: string, owner: string, dataIdentity: string) {
  return path.join(root, 'profiles', accountKeyOf(owner), identityKeyOf(dataIdentity))
}
export function builtinDataDir(root: string, owner: string, dataIdentity: string, seedKey: string, kernel?: string) {
  // 同一份配置切换引擎时，两种浏览器不能共用配置目录；切回来仍可恢复各自的本地会话。
  const folder = isFirefoxKernel(kernel) ? `firefox-${seedKey.slice(0, 8)}` : seedKey.slice(0, 8)
  return path.join(builtinDataRoot(root, owner, dataIdentity), folder)
}

/** 本机加密 Cookie 与代理密码存储。 */
export interface BrowserCredentials {
  put(id: string, value: string): void
  get(id: string): string | null
  remove(id: string): void
}

export class BrowserCredentialsUnavailableError extends Error {
  constructor(message = '系统加密不可用，无法加密保存浏览器凭据') {
    super(message)
  }
}

/** `milestone` 是内核的大版本（`m159`）；省略时是没写内核的旧配置（`CHROMIUM_KERNEL`）。 */
export interface BrowserKernelPort {
  widevinePath?(): Promise<string | undefined>
  /** 本机不存在登记时才可使用离线编辑模板。 */
  unregistered(milestone?: string): Promise<boolean>
  /** 没装时下载并等它装好；`signal` 取消时只是不再等。 */
  executable(milestone?: string, options?: { signal?: AbortSignal }): Promise<string>
  catalog(milestone?: string): Promise<FingerprintCatalog>
  /** 开发版允许通过本机文件选择器登记的类型。 */
  readonly localKernelFamilies?: KernelFamily[]
  kernels(onIncomplete?: () => void): Promise<BrowserKernelOption[]>
  /** 配置声称别的系统时才返回 GPU 目录（启动和校验要用），其余返回 undefined；读不到时抛出。 */
  gpusFor(config: FingerprintConfig): Promise<FingerprintGpu[] | undefined>
  /** 内核拒绝时抛出的错误信息可直接显示给用户。 */
  validate(config: FingerprintConfig, proxyPassword?: string, milestone?: string, launchArgs?: readonly string[]): Promise<void>
  /** 不传代理时查这台电脑的出口。 */
  checkProxy(proxy?: { server: string; username?: string; password?: string }): Promise<FingerprintProxyExit>
}

/** 配置在服务器上取不到（离线）时用的本机缓存：每次从服务器拿到就记下，服务器说已删除就删掉。 */
export interface FingerprintCache {
  get(owner: string, id: string): FingerprintRecord | null
  put(owner: string, record: FingerprintRecord): void
  remove(owner: string, id: string): void
}

export class BrowserSettingsStore {
  constructor(
    private readonly dataDirectory: string,
    private readonly keys: BrowserCredentials,
    private readonly kernel: BrowserKernelPort,
    private readonly library: FingerprintLibrary,
    private readonly cache: FingerprintCache | null,
    private readonly pool: ProxyPool,
    private readonly history: ConfigSyncHistory | null,
    private readonly draftCatalog?: () => Promise<FingerprintCatalog>,
  ) {}

  private async uninstalledDraft(milestone?: string) {
    if (!this.draftCatalog || !await this.kernel.unregistered(milestone)) return false
    if (profileKernelOf(milestone) !== CHROMIUM_KERNEL) throw new Error('此内核未安装，无法使用离线设备模板')
    return true
  }
  /** 按内核大版本分组，只取配置摘要，离线时报错。 */
  async fingerprintsByKernel(): Promise<Record<string, FingerprintOption[]>> {
    const groups: Record<string, FingerprintOption[]> = {}
    for (const { id, serial, name, kernel } of await this.library.options())
      (groups[profileKernelOf(kernel)] ??= []).push({ id, serial, name })
    return groups
  }
  /** 整个配置库的名字和登录状态是否随数据同步（设置 → 存储空间）；离线时报错。 */
  async fingerprintNames(): Promise<StorageConfig[]> {
    const list: StorageConfig[] = []
    const pageSize = 50
    for (let page = 1; ; page++) {
      const result = await this.library.page({ page, pageSize })
      for (const { profile, serial, snapshot } of result.items)
        list.push({
          id: profile.id, name: profile.name, serial, synced: fingerprintSyncOf(profile).includes('cookies'),
          ...(snapshot?.items.includes('cookies') && { cookieSnapshotAt: snapshot.updatedAt }),
        })
      if (!result.items.length || page * pageSize >= result.total) break
    }
    return list
  }
  /** 配置库里的一个配置；已删除或不存在时为 null。服务器连不上时用本机缓存的。 */
  async fingerprint(owner: string, id: string): Promise<FingerprintProfile | null> {
    return (await this.fingerprintRecord(owner, id))?.profile ?? null
  }
  async fingerprintRecord(owner: string, id: string): Promise<FingerprintRecord | null> {
    return (await this.loadRecord(owner, id)).record
  }
  private async loadRecord(owner: string, id: string) {
    let record: FingerprintRecord | undefined
    try {
      [record] = await this.library.get([id])
    } catch (error) {
      if (offline(error) && this.cache) return { record: this.cache.get(owner, id) ?? null, fromCache: true }
      throw error
    }
    if (record) this.cache?.put(owner, record)
    else this.cache?.remove(owner, id)
    return { record: record ?? null, fromCache: false }
  }
  /**
   * 编辑器里的代理换成能连的：密码没重填时用已保存的——本机缓存，或（编辑已有配置时，给了 `fingerprintId`）服务器上的。
   * 检测出口和从 Chrome 应用商店下载扩展都用它。
   */
  async resolveProxy(input: {
    server: string; username?: string | undefined; password?: string | undefined; credentialId?: string | undefined; fingerprintId?: string | undefined
  }): Promise<{ server: string; username?: string; password?: string }> {
    const { server, username, password: typed, credentialId, fingerprintId } = input
    const password = typed ?? (!credentialId ? null
      : fingerprintId ? await this.proxyPassword(fingerprintId, credentialId) : this.keys.get(credentialId))
    return { server, ...(username && { username, ...(password && { password }) }) }
  }

  async command(owner: string, command: BrowserSettingsCommand): Promise<BrowserSettings> {
    command = browserSettingsCommandSchema.parse(command)
    const result: BrowserSettings = {}
    if (command.action === 'list') {
      result.options = await this.library.options()
    } else if (command.action === 'page') {
      result.page = await this.library.page({ page: command.page, pageSize: command.pageSize, ...(command.query ? { query: command.query } : {}) })
    } else if (command.action === 'getFingerprint') {
      const { record, fromCache } = await this.loadRecord(owner, command.id)
      if (!record) throw new Error('配置不存在或已被删除')
      result.fingerprint = record
      result.syncHistory = this.history?.list(command.id) ?? []
      result.localData = {
        fromCache,
        initialCookiesAvailable: !!record.profile.cookies && !!this.readCookies(record.profile.cookies.id),
        pendingUpload: await hasPendingUpload(this.fingerprintDataDir(owner, record.profile)),
      }
    } else if (command.action === 'saveFingerprint') {
      result.fingerprint = await this.saveFingerprint(owner, command)
    } else if (command.action === 'validateFingerprint') {
      const { cookies: _cookies, ...input } = command.profile
      await this.validateProxy(input, command.proxyPassword, command.kernel)
    } else if (command.action === 'catalog') {
      result.catalog = this.draftCatalog && await this.uninstalledDraft(command.milestone)
        ? await this.draftCatalog() : await this.kernel.catalog(command.milestone)
    } else if (command.action === 'kernels') {
      result.kernels = await this.kernel.kernels(() => { result.kernelListIncomplete = true })
      if (this.draftCatalog && !result.kernels.some(row => row.milestone === CHROMIUM_KERNEL)
          && await this.uninstalledDraft(CHROMIUM_KERNEL))
        result.kernels.push({ milestone: CHROMIUM_KERNEL, chromium: '', available: false, installed: false })
      if (this.kernel.localKernelFamilies?.length) result.localKernelFamilies = this.kernel.localKernelFamilies
    } else if (command.action === 'checkProxy' && command.pool) {
      const resolved = await this.pool.resolve(command.pool)
      try {
        result.proxyExit = await this.kernel.checkProxy({ ...resolved.proxy, ...(resolved.password && { password: resolved.password }) })
      } finally {
        resolved.release?.()
      }
      // 经本机桥接的地址是临时的，出口由代理配置的检测记下。
      const recorded = resolved.bridged ? undefined : await this.recordExit(resolved.proxy, result.proxyExit)
      if (recorded) result.recordedExit = recorded
    } else if (command.action === 'checkProxy') {
      const { server, username, password, credentialId, fingerprintId } = command
      const proxy = server ? { server, ...(username && { username }) } : undefined
      result.proxyExit = await this.kernel.checkProxy(server ? await this.resolveProxy({ server, username, password, credentialId, fingerprintId }) : undefined)
      const recorded = await this.recordExit(proxy, result.proxyExit)
      if (recorded) result.recordedExit = recorded
    } else if (command.action === 'copyFingerprint') {
      result.fingerprint = await this.copyFingerprint(owner, command.id, command.name)
    } else if (command.action === 'clearFingerprintSnapshot') {
      await this.library.clearSnapshot(command.id, command.revision)
      this.history?.success(command.id, 'cleared')
      result.syncHistory = this.history?.list(command.id) ?? []
      const cached = this.cache?.get(owner, command.id)
      if (cached?.snapshot?.revision === command.revision) {
        const { snapshot: _snapshot, ...record } = cached
        this.cache?.put(owner, record)
      }
    } else if (command.action === 'deleteFingerprint') {
      const [old] = await this.library.get([command.id])
      await this.library.remove(command.id)
      this.history?.remove(command.id)
      this.cache?.remove(owner, command.id)
      if (old?.profile.cookies) this.releaseCookies(old.profile.cookies.id)
    }
    return result
  }

  /**
   * 保存一个配置：内核校验在这里做，版本号、上限和代理密码由服务器检查。新填的代理密码随保存发给服务器加密保存，
   * 明文按服务器给的 `credentialId` 缓存在本机。Cookie 内容存在本机，配置上只有引用。
   */
  private async saveFingerprint(owner: string, command: Extract<BrowserSettingsCommand, { action: 'saveFingerprint' }>) {
    const [old] = await this.library.get([command.profile.id])
    const nextCookies = this.nextCookies(old?.profile.cookies, command.cookies)
    const { cookies: _fromPage, ...input } = command.profile
    await this.validateProxy(input, command.proxyPassword, true)
    const save = async () => {
      const cookies = nextCookies === undefined ? old?.profile.cookies : nextCookies.length ? this.storeCookies(nextCookies) : undefined
      try {
        return await this.library.save({ ...input, ...(cookies && { cookies }) }, command.proxyPassword)
      } catch (error) {
        if (cookies && cookies.id !== old?.profile.cookies?.id) this.releaseCookies(cookies.id)
        throw error
      }
    }
    let record: FingerprintRecord
    if (command.preserveSession) {
      const previous = old?.profile
      if (!previous || previous.id !== input.id || previous.revision !== input.revision ||
        previous.config.seed === input.config.seed || isFirefoxKernel(previous.kernel) !== isFirefoxKernel(input.kernel))
        throw new Error(fingerprintConflictMessage)
      const location = (profile: FingerprintProfile) => ({
        dir: this.fingerprintDataDir(owner, profile),
        profileId: `${profile.id}.${seedKeyOf(profile.config.seed)}`,
      })
      record = await saveWithDeviceSession(location(previous), location(input), isFirefoxKernel(input.kernel), save,
        async () => (await this.library.get([input.id]))[0]?.profile.revision === previous.revision)
    } else record = await save()
    const credentialId = record.profile.config.proxy?.credentialId
    if (command.proxyPassword && credentialId) this.cacheProxyPassword(credentialId, command.proxyPassword)
    if (old?.profile.cookies && old.profile.cookies.id !== record.profile.cookies?.id) this.releaseCookies(old.profile.cookies.id)
    this.cache?.put(owner, record)
    return record
  }
  /**
   * 复制一个配置：设备参数、代理（连同密码）和 Cookie 都复制，种子换新的，免得两个配置在网站看来是同一台设备；
   * 数据目录按新 id 另起，登录状态不带过去。
   */
  private async copyFingerprint(owner: string, id: string, name: string) {
    const source = await this.fingerprintRecord(owner, id)
    if (!source) throw new Error('配置不存在或已被删除')
    const { cookies: jar, ...profile } = source.profile
    const { proxy } = profile.config
    const password = proxy?.username && proxy.credentialId ? await this.proxyPassword(profile.id, proxy.credentialId) : null
    if (proxy?.username && !password) throw new Error('未能读取原配置的代理密码，无法复制')
    const cookies = jar ? this.readCookies(jar.id) : null
    if (jar && !cookies) throw new Error('未能读取原配置的 Cookie，无法复制')
    return this.saveFingerprint(owner, {
      action: 'saveFingerprint',
      profile: { ...profile, id: randomUUID(), revision: 1, name, config: { ...profile.config, seed: randomBytes(32).toString('hex') } },
      ...(password && { proxyPassword: password }),
      ...(cookies?.length && { cookies: { replace: true, cookies } }),
    })
  }
  /** 记下在配置管理里打开了它的浏览器；记不下来只是列表里的时间不更新。 */
  async markOpened(id: string) {
    await this.library.markOpened(id).catch(() => undefined)
  }
  /** 打包前就失败时还没有待传文件，仍需在列表中提示重试。 */
  syncFailed(id: string) {
    return this.history?.list(id)[0]?.kind === 'failed'
  }
  /** 配置自己的数据目录：按种子分开，当前种子的那个。 */
  fingerprintDataDir(owner: string, profile: FingerprintProfile) {
    return builtinDataDir(this.dataDirectory, owner, z.uuid().parse(profile.id), seedKeyOf(profile.config.seed), profile.kernel)
  }
  /** 记下查到的出口（服务器上，配置列表里显示）；记不下来（离线）时返回 undefined，不影响查询和启动。 */
  private async recordExit(proxy: { server: string; username?: string } | undefined, exit: FingerprintProxyExit) {
    try {
      return await this.library.recordExit(fingerprintProxyExitKey(proxy), exit)
    } catch {
      return undefined
    }
  }
  /** 跟随 IP 的字段在启动时确定，代理换了出口也不会和地区对不上；查到的出口顺便记下。
   * 有代理却查不到时不启动：带着不匹配的地区上网比启动失败更糟。没有代理时查不到（查询服务偶尔限流、超时）就用上次记下的
   * 本机出口（`recorded`）；从没记下过才用内核的原生值（这台电脑的系统设置），否则地区会悄悄变成这台电脑的。 */
  private async withExitRegion(
    config: FingerprintConfig,
    fields: readonly FingerprintRegionField[],
    proxyPassword: string | null,
    recorded?: () => Promise<FingerprintProxyExit | null>,
    /** 代理地址是本机桥接的（临时的）时不按它记出口。 */
    record = true
  ) {
    // WebRTC 掩码的公网地址也是出口，没有跟随字段时同样要查。
    if (!fields.length && config.webrtc?.mode !== 'masked') return config
    const { proxy } = config
    try {
      const exit = await this.kernel.checkProxy(
        proxy && { server: proxy.server, ...(proxy.username && { username: proxy.username, ...(proxyPassword && { password: proxyPassword }) }) }
      )
      // 只是列表里的显示：记不下来不影响启动。
      if (record) await this.recordExit(proxy && { server: proxy.server, ...(proxy.username && { username: proxy.username }) }, exit)
      return matchFingerprintRegion(config, fields, exit)
    } catch (error) {
      if (!proxy) {
        const last = await recorded?.().catch(() => null)
        return last ? matchFingerprintRegion(config, fields, last) : config
      }
      throw new Error(`无法获取代理出口 IP（${error instanceof Error ? error.message : String(error)}），已取消启动。请检查代理，或在配置中将时区、语言和地理位置设为自定义。`)
    }
  }
  /** 已保存的 Cookie；读不到（系统加密不可用、快照来自别的电脑）时为 null。 */
  private readCookies(id: string): FingerprintCookie[] | null {
    const text = this.keys.get(id)
    if (!text) return null
    try {
      const parsed = fingerprintCookiesSchema.safeParse(JSON.parse(text))
      return parsed.success ? parsed.data : null
    } catch {
      return null
    }
  }
  /** 保存后的 Cookie：省略改动时为 undefined（不改），空数组表示清空。合并时同名的用新的。 */
  private nextCookies(jar: FingerprintCookieJar | undefined, change: FingerprintCookieChange | undefined) {
    if (!change) return undefined
    let base: FingerprintCookie[] = []
    if (!change.replace && jar) {
      const saved = this.readCookies(jar.id)
      if (!saved) throw new Error('无法读取已保存的 Cookie，请先移除初始 Cookie 再粘贴')
      base = saved
    }
    const merged = fingerprintCookiesSchema.safeParse(mergeFingerprintCookies(base, change.cookies).cookies)
    if (!merged.success) throw new Error(merged.error.issues[0]?.message ?? 'Cookie 无效')
    return merged.data
  }
  /** 每次改动换一个新 ID：已写过旧 ID 的数据目录会写入新内容，引用旧 ID 的快照照旧。 */
  private storeCookies(cookies: FingerprintCookie[]): FingerprintCookieJar {
    const id = randomUUID()
    try {
      this.keys.put(id, JSON.stringify(cookies))
    } catch (error) {
      if (error instanceof BrowserCredentialsUnavailableError)
        throw new BrowserCredentialsUnavailableError('系统加密不可用，无法加密保存 Cookie')
      throw new Error('Cookie 保存失败')
    }
    return fingerprintCookieJar(id, cookies)
  }
  /** 每次改动使用新的引用，旧库的 Cookie 密文从本机移除。 */
  private releaseCookies(id: string) {
    try {
      this.keys.remove(id)
    } catch {
      // 下次换掉或删除时不会再试；内容仍是密文。
    }
  }
  /**
   * 保存前的校验。有代理账号时要有密码：新填的，或已保存的（本机缓存或服务器上的）；用代理配置时池里的代理要在、
   * 有密码。`kernel` 为 false 时只查到这里，不启动内核按规则校验。
   */
  private async validateProxy(input: FingerprintProfile, proxyPassword: string | undefined, kernel: boolean) {
    const problem = fingerprintStartupProblem(input)
    if (problem) throw new Error(problem)
    // Saving the offline template still validates the schema, credentials and references.
    const needKernel = kernel && !await this.uninstalledDraft(input.kernel)
    const validate = (config: FingerprintProfile['config'], password?: string) =>
      needKernel ? this.kernel.validate(config, password, input.kernel, input.launchArgs) : undefined
    if (input.proxyPool) {
      // 用代理配置时按池里的那个（分组时按组里的第一个）校验：WebRTC 代理 UDP 要 SOCKS5 这类规则要看到代理。
      const sample = await this.pool.sample(input.proxyPool)
      return validate({ ...input.config, proxy: sample.proxy }, sample.password)
    }
    const { proxy } = input.config
    if (!proxy?.username) return validate(input.config)
    const password = proxyPassword ?? (proxy.credentialId ? await this.proxyPassword(input.id, proxy.credentialId) : null)
    if (!password) throw new Error('请填写代理密码')
    await validate(input.config, password)
  }
  /**
   * `credentialId` 的代理密码：先看本机缓存，没有时向服务器取这个配置当前的密码，引用一致才用，取到后缓存。
   */
  private async proxyPassword(fingerprintId: string, credentialId: string): Promise<string | null> {
    const cached = this.keys.get(credentialId)
    if (cached) return cached
    let stored: Awaited<ReturnType<FingerprintLibrary['proxyPassword']>>
    try {
      stored = await this.library.proxyPassword(fingerprintId)
    } catch {
      return null
    }
    if (stored?.credentialId !== credentialId) return null
    this.cacheProxyPassword(credentialId, stored.password)
    return stored.password
  }
  private cacheProxyPassword(credentialId: string, password: string) {
    try {
      this.keys.put(credentialId, password)
    } catch {
      // 系统加密不可用：不缓存，下次再向服务器取。
    }
  }
  async removeData(owner: string, id: string) {
    await rm(builtinDataRoot(this.dataDirectory, owner, z.uuid().parse(id)), { recursive: true, force: true })
  }

  /** 解析本次启动的代理、环境参数和本机 Cookie。代理桥由启动方在窗口关闭时释放。 */
  async resolve(owner: string, profile: FingerprintProfile) {
    const problem = fingerprintStartupProblem(profile)
    if (problem) throw new Error(problem)
    const resolved = profile.proxyPool ? await this.pool.resolve(profile.proxyPool) : undefined
    try {
      const proxy = profile.config.proxy
      const config = resolved ? { ...profile.config, proxy: resolved.proxy } : profile.config
      const proxyPassword = resolved
        ? resolved.password
        : proxy?.credentialId ? await this.proxyPassword(profile.id, proxy.credentialId) : undefined
      const list = profile.cookies && this.readCookies(profile.cookies.id)
      const fingerprint = await this.withExitRegion(
        config, profile.ipMatch ?? [], proxyPassword ?? null,
        async () => (await this.library.get([profile.id]))[0]?.exit ?? null,
        !resolved?.bridged
      )
      return {
        userDataDir: this.fingerprintDataDir(owner, profile),
        profileId: `${profile.id}.${seedKeyOf(profile.config.seed)}`,
        fingerprint,
        ...(proxyPassword && { proxyPassword }),
        ...(profile.cookies && list && { cookies: { id: profile.cookies.id, list } }),
        ...(resolved?.release && { release: resolved.release }),
      }
    } catch (error) {
      resolved?.release?.()
      throw error
    }
  }
}
