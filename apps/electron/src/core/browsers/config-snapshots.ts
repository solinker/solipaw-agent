import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { gunzip as gunzipCallback, gzip as gzipCallback } from 'node:zlib'
import { z } from 'zod'
import { FINGERPRINT_SNAPSHOT_MAX_BYTES, type FingerprintSnapshot } from '@solipaw/api'
import { appliedCookieId, type BrowserSync, type CookieReadResult } from '@solipaw/engine'
import { fingerprintSnapshotItemSchema, fingerprintSyncSelectionSchema, RequestError, snapshotContents, snapshotCookiesSchema, type FingerprintSyncItem, type SnapshotCookie } from '@solipaw/contracts'
import { retryable, type ServerApi } from '../sync/server-api'
import { storageDigest } from './storage-digest'
import { displayPreferences, restoreDisplayPreferences, displaySchema } from './sync-preferences'
import type { ConfigConflicts } from '../sync/config-conflicts'
import type { ConfigSyncHistory, SyncIssue } from '../sync/config-sync-history'

const gzip = promisify(gzipCallback)
const gunzip = promisify(gunzipCallback)

/** 服务器上的快照（`serverContract.fingerprintSnapshots`）；测试换成替身。 */
export interface ConfigSnapshotPort {
  open(id: string): Promise<{ key: string; clearedRevision: number; snapshot: FingerprintSnapshot | null }>
  download(id: string, revision: number): Promise<Uint8Array>
  upload(input: {
    id: string
    deviceId: string
    baseRevision: number
    sha256: string
    chromium: string
    items: FingerprintSyncItem[]
    content: Uint8Array
  }): Promise<FingerprintSnapshot>
}

export const serverConfigSnapshots = (server: Pick<ServerApi, 'call'>): ConfigSnapshotPort => ({
  open: (id) => server.call((client, options) => client.fingerprintSnapshots.open({ id }, options)),
  download: async (id, revision) => {
    const file = await server.call((client, options) => client.fingerprintSnapshots.download({ id, revision }, options))
    return new Uint8Array(await file.arrayBuffer())
  },
  upload: ({ content, ...input }) =>
    server.call((client, options) =>
      client.fingerprintSnapshots.upload(
        { ...input, content: new File([new Uint8Array(content)], 'snapshot.bin', { type: 'application/octet-stream' }) },
        options
      )
    ),
})

/**
 * 每项对应数据目录里的文件。Cookie 不在这里：磁盘上的 `Cookies` 用本机系统的钥匙加密，
 * 从浏览器读出来放进快照头里。以 `*` 结尾的是前缀：目录里以它开头的那些（扩展的 IndexedDB 和网站的放在同一个目录里）。
 * 扩展 IndexedDB 与网站数据库独立处理。扩展的 localStorage 和网站的在同一个库里，只随本地存储同步。
 */
const bookmarkFile = 'Default/Bookmarks'
const itemFiles: Record<Exclude<FingerprintSyncItem, 'cookies' | 'preferences'>, readonly string[]> = {
  localStorage: ['Default/Local Storage'],
  extensions: [
    'Default/Local Extension Settings', 'Default/Sync Extension Settings', 'Default/Managed Extension Settings',
    'Default/Extension State', 'Default/Extension Rules', 'Default/Extension Scripts', 'Default/IndexedDB/chrome-extension_*',
  ],
  history: [
    'Default/History', 'Default/History-journal', 'Default/Visited Links', 'Default/Top Sites', 'Default/Top Sites-journal',
    'Default/Shortcuts', 'Default/Shortcuts-journal', 'Default/Favicons', 'Default/Favicons-journal',
  ],
  bookmarks: [bookmarkFile],
  session: ['Default/Sessions', 'Default/Session Storage'],
}
const fileItems = Object.keys(itemFiles) as (keyof typeof itemFiles)[]
/** 解包前的明文上限：压缩后还要不超过 `FINGERPRINT_SNAPSHOT_MAX_BYTES`，明文太大的不打包，免得占满内存。 */
const MAX_PLAIN_BYTES = 400 * 1024 * 1024
const MAGIC = 'SOSYNC1\n'
/** 数据目录里记着写回或上传过的版本和内容（本机比较用摘要），删掉数据目录时一起没了。 */
export const SYNC_MARKER = 'solipaw-sync.json'
/** 本机已清空或上次没勾选 Cookie 时，需要单独恢复它，不回滚同版本的其他文件。 */
export const COOKIE_REFRESH = 'solipaw-refresh-cookies'

const pendingFiles = (dir: string) => ({ content: `${dir}.sync-pending`, meta: `${dir}.sync-pending.json` })
export async function hasPendingUpload(dir: string) {
  try {
    const text = await readFile(pendingFiles(dir).meta, 'utf8').catch(missing)
    if (text === undefined) return false
    return !snapshotContents(pendingIndex.parse(JSON.parse(text)).items).includes('indexedDB')
  } catch {
    return true
  }
}

const chromiumVersion = z.string().regex(/^\d+\.\d+\.\d+\.\d+$/)
const digest = z.hash('sha256')
const headerSchema = z.strictObject({
  version: z.literal(1),
  chromium: chromiumVersion,
  items: z.array(fingerprintSnapshotItemSchema),
  files: z.array(z.strictObject({ path: z.string(), size: z.int().nonnegative() })),
  cookies: snapshotCookiesSchema.optional(),
  preferences: displaySchema.optional(),
  initialCookieId: z.string().optional(),
})
type Header = z.infer<typeof headerSchema>
const markerSchema = z.strictObject({ revision: z.int().nonnegative(), sha256: digest.optional() })
type Marker = z.infer<typeof markerSchema>
const pendingIndex = z.object({
  baseRevision: z.int().nonnegative(), sha256: z.string(), items: z.array(fingerprintSnapshotItemSchema),
})
const pendingSchema = pendingIndex.extend({
  sha256: digest, plain: digest, chromium: chromiumVersion, items: fingerprintSyncSelectionSchema,
})
type Pending = z.infer<typeof pendingSchema>
type Log = (level: 'info' | 'warn' | 'error', event: string, detail?: string) => void

/** 这次打开的同步：写回时带来的 Cookie，开着时记下读到的 Cookie，浏览器退出后 `finish` 打包上传。 */
export interface SnapshotSession extends BrowserSync {
  noteCookies: NonNullable<BrowserSync['noteCookies']>
}

const cookieFailures = {
  partition: { issue: 'kernel', message: '浏览器未提供完整的 Cookie 分区信息。' },
  read: { issue: 'local', message: '未能读取浏览器 Cookie。' },
  invalid: { issue: 'invalid', message: 'Cookie 格式无效。' },
} as const

function missing(error: NodeJS.ErrnoException) {
  if (error.code !== 'ENOENT') throw error
  return undefined
}

const safePath = (name: string) => name.startsWith('Default/') && !/[\\:\0]/.test(name) &&
  name.split('/').every(part => part && part !== '.' && part !== '..')

const major = (version: string) => Number(version.split('.')[0])
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const stale = (error: unknown) =>
  error instanceof RequestError && (error.data as { reason?: unknown } | undefined)?.reason === 'stale_snapshot'

class SyncBlockedError extends RequestError {
  constructor(readonly reason: SyncIssue, message: string) { super(message, 409) }
}

class SyncFailure extends Error {
  constructor(readonly reason: SyncIssue, message: string) { super(message) }
}

function issueOf(error: unknown): SyncIssue {
  if (error instanceof SyncBlockedError || error instanceof SyncFailure) return error.reason
  if (error instanceof SnapshotTooLargeError) return 'size'
  if (stale(error)) return 'conflict'
  if (error instanceof RequestError && retryable(error)) return 'network'
  if (error instanceof SyntaxError || error instanceof z.ZodError) return 'invalid'
  if (error instanceof Error && 'syscall' in error) return 'local'
  return 'unknown'
}

function encrypt(key: Buffer, plain: Uint8Array) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  return Buffer.concat([nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()])
}
function decrypt(key: Buffer, data: Uint8Array) {
  const bytes = Buffer.from(data)
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
  decipher.setAuthTag(bytes.subarray(bytes.length - 16))
  return Buffer.concat([decipher.update(bytes.subarray(12, bytes.length - 16)), decipher.final()])
}

/** `itemFiles` 的一项展开成数据目录里实际有的路径：前缀（`…/name*`）换成目录里以它开头的那些。 */
async function expand(root: string, entry: string): Promise<string[]> {
  if (!entry.endsWith('*')) return [entry]
  const parent = path.posix.dirname(entry)
  const dir = path.join(root, parent)
  const info = await lstat(dir).catch(missing)
  if (!info) return []
  if (!info.isDirectory()) throw new Error('无法读取浏览器数据库目录')
  return (await readdir(dir)).sort().map((name) => `${parent}/${name}`).filter((relative) => covers(entry, relative))
}
/** 一个路径属于这一项：等于它、在它下面，或匹配它的前缀。 */
const covers = (entry: string, relative: string) => entry.endsWith('*')
  ? relative.startsWith(entry.slice(0, -1))
  : relative === entry || relative.startsWith(`${entry}/`)

/** 一个文件或目录下的全部文件（相对数据目录，`/` 分隔），排好序；符号链接和不存在的跳过。 */
async function filesOf(root: string, relative: string): Promise<string[]> {
  const info = await lstat(path.join(root, relative)).catch(missing)
  if (!info || info.isSymbolicLink()) return []
  if (info.isFile()) return [relative]
  if (!info.isDirectory()) return []
  const names = (await readdir(path.join(root, relative))).sort()
  const nested = await Promise.all(names.map((name) => filesOf(root, `${relative}/${name}`)))
  return nested.flat()
}

/** 打包时保留原始文件，本机单独计算摘要以跳过只更新了访问时间的上传。 */
export async function packSnapshot(userDataDir: string, chromium: string, items: readonly FingerprintSyncItem[], cookies?: SnapshotCookie[]) {
  const selection = fingerprintSyncSelectionSchema.parse(items)
  await checkProfileDirectory(userDataDir)
  const preferences = items.includes('preferences') ? await displayPreferences(userDataDir) : undefined
  const entries = (await Promise.all(fileItems.filter((item) => selection.includes(item)).flatMap((item) => itemFiles[item].map((entry) => expand(userDataDir, entry))))).flat()
  const paths = [...new Set((await Promise.all(entries.map((entry) => filesOf(userDataDir, entry)))).flat())].sort()
  const contents: Buffer[] = []
  const files: Header['files'] = []
  let total = 0
  for (const relative of paths) {
    if (!safePath(relative)) throw new SyncFailure('local', '无法读取配置文件')
    const data = await readFile(path.join(userDataDir, relative))
    if (relative === bookmarkFile && !data.length) continue
    total += data.length
    if (total > MAX_PLAIN_BYTES) throw new SnapshotTooLargeError()
    files.push({ path: relative, size: data.length })
    contents.push(data)
  }
  // Chromium 在第一次保存书签前可能没有这个文件，不能用缺失的文件清空另一台电脑的书签。
  const included = selection.filter((item) => {
    if (item === 'preferences') return preferences !== undefined
    if (item === 'bookmarks') return files.some((file) => file.path === bookmarkFile && file.size > 0)
    return item !== 'cookies' || cookies
  })
  const header: Header = { version: 1, chromium, items: included, files, ...(cookies && items.includes('cookies') && { cookies }) }
  if (preferences) header.preferences = preferences
  if (header.cookies) {
    const initialCookieId = await appliedCookieId(userDataDir)
    if (initialCookieId) header.initialCookieId = initialCookieId
  }
  const prefix = Buffer.from(MAGIC + JSON.stringify(header) + '\n')
  if (prefix.length + total > MAX_PLAIN_BYTES) throw new SnapshotTooLargeError()
  const plain = Buffer.concat([prefix, ...contents])
  return { items: included, plain, digest: snapshotDigest(header, plain.subarray(prefix.length), plain) }
}

// 纯 Cookie 快照没有依赖内核版本的文件。设备交替打开时，版本号本身不是数据变更。
function snapshotDigest(header: Header, body: Buffer, plain: Buffer) {
  if (header.items.length === 1 && header.items[0] === 'cookies' && !header.files.length && !body.length)
    return sha(Buffer.from(JSON.stringify({ ...header, chromium: undefined })))
  return storageDigest(header, body) ?? sha(plain)
}

/** 在写入本机目录之前检查整份包，避免把损坏的清单当成“清空本机数据”。 */
async function decodeSnapshot(key: Buffer, content: Uint8Array, source: Pick<Header, 'chromium' | 'items'>) {
  try {
    const plain = await gunzip(decrypt(key, content), { maxOutputLength: MAX_PLAIN_BYTES })
    const end = plain.indexOf(10, MAGIC.length)
    if (end < 0 || plain.subarray(0, MAGIC.length).toString() !== MAGIC) throw new Error()
    const header = headerSchema.parse(JSON.parse(plain.subarray(MAGIC.length, end).toString()))
    const body = plain.subarray(end + 1)
    if (header.chromium !== source.chromium || header.items.length !== source.items.length ||
        header.items.some(item => !source.items.includes(item)) || new Set(header.items).size !== header.items.length ||
        header.items.includes('cookies') !== Boolean(header.cookies) ||
        header.items.includes('preferences') !== Boolean(header.preferences)) throw new Error()
    const incoming = snapshotContents(header.items)
    const entries = fileItems.filter(item => incoming.includes(item)).flatMap(item => itemFiles[item])
    const paths = new Set<string>()
    let length = 0
    for (const file of header.files) {
      if (!safePath(file.path) || paths.has(file.path)) throw new Error()
      // 已停用的数据库条目仅参与偏移计算，恢复时仍按用户本次选择过滤。
      if (!incoming.includes('indexedDB') && !entries.some(entry => covers(entry, file.path))) throw new Error()
      paths.add(file.path)
      length += file.size
    }
    if (length !== body.length || (header.items.includes('bookmarks') && !header.files.some(file =>
      file.path === bookmarkFile && file.size > 0))) throw new Error()
    return { plain, header, body }
  } catch {
    throw new SyncFailure('invalid', '无法验证配置快照，已停止恢复')
  }
}

/** 写回文件：快照里有、这次又勾选的项，先删掉本机对应的文件再写。 */
async function restoreFiles(userDataDir: string, header: Header, body: Buffer, items: readonly (keyof typeof itemFiles)[]) {
  const entries = items.flatMap(item => itemFiles[item])
  const targets = await Promise.all(entries.map(entry => expand(userDataDir, entry)))
  for (const found of targets.flat()) await rm(path.join(userDataDir, found), { recursive: true, force: true })
  const owned = (relative: string) => entries.some(entry => covers(entry, relative))
  let offset = 0
  for (const file of header.files) {
    const data = body.subarray(offset, offset + file.size)
    offset += file.size
    // 快照只来自自己的客户端，路径仍按白名单核对，不写到数据目录以外。
    if (!owned(file.path)) continue
    const target = path.join(userDataDir, ...file.path.split('/'))
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, data, { mode: 0o600 })
  }
}

export class SnapshotTooLargeError extends Error {
  constructor() {
    super('此配置的同步数据超过 50 MB，本次未上传，请在配置管理中清理其缓存数据')
  }
}

/**
 * 配置的数据同步。打开前 `prepare`：先补传上次没传上去的，服务器有更新的版本就下载写回；
 * 浏览器退出后 `finish`：按勾选的项打包，内容变了才加密上传。上传要求这台电脑正占着这个配置，所以由调用方在释放占用之前调用。
 * 同一个配置的 `finish` 排队执行。网络故障时保留待传包，版本冲突需先解决。
 */
export class ConfigSnapshots {
  private readonly queue = new Map<string, Promise<void>>()
  constructor(
    private readonly options: {
      port: ConfigSnapshotPort
      conflicts?: ConfigConflicts
      history?: ConfigSyncHistory
      deviceId: () => Promise<string | null>
      log?: Log
      /** 关闭浏览器之后发生的问题通过系统通知提示。 */
      notify?: (title: string, body: string) => void
    }
  ) {}

  async prepare(id: string, userDataDir: string, items: readonly FingerprintSyncItem[], chromium: string): Promise<SnapshotSession> {
    const idle: SnapshotSession = { ready: async () => undefined, noteCookies: () => undefined, finish: async () => undefined }
    if (!items.length) return idle
    fingerprintSyncSelectionSchema.parse(items)
    try {
      return await this.prepareEnabled(id, userDataDir, items, chromium)
    } catch (error) {
      const issue = issueOf(error)
      this.options.history?.issue(id, 'failed', issue)
      if (!(error instanceof SyncFailure || error instanceof SyncBlockedError)) {
        if (issue === 'local') throw new SyncFailure(issue, '无法读写本机数据，请检查磁盘空间和权限。')
        if (error instanceof SyntaxError || error instanceof z.ZodError)
          throw new SyncFailure('invalid', '无法验证同步数据，请检查配置后重试。')
      }
      throw error
    }
  }

  /** 先确定采用哪份数据，再恢复文件。云端和本机都只以已经确认的版本作为下一次上传的基础。 */
  private async resolveSnapshot(id: string, dir: string, items: readonly FingerprintSyncItem[], hasLocalProfile: boolean) {
    let opened: Awaited<ReturnType<ConfigSnapshotPort['open']>>
    try {
      opened = await this.options.port.open(id)
    } catch (error) {
      this.options.log?.('warn', 'fingerprint_sync.unavailable', `${id}: ${issueOf(error)}`)
      throw new SyncFailure(issueOf(error), '无法读取云端快照，请稍后重试')
    }
    const key = Buffer.from(opened.key, 'base64')
    let marker = await this.readMarker(dir)
    let remote = opened.snapshot
    const pending = await this.readPending(dir, items, opened.clearedRevision)
    if (pending === 'cleared') {
      this.options.history?.success(id, 'cleared')
    } else if (pending) {
      const revision = remote?.revision ?? opened.clearedRevision
      // 需要重新打包时只采用本机数据，避免恢复旧的云端版本或补传已取消的项目。
      const keepLocal = (mode: 'local' | 'repack') => ({
        mode, key, restore: !hasLocalProfile,
        source: pending.content ? { ...pending.meta, revision, content: pending.content } : null,
        commit: { revision },
      })
      const acknowledged = remote?.sha256 === pending.meta.sha256
      if (!acknowledged && revision !== pending.meta.baseRevision) {
        const choice = this.options.conflicts?.observe(id, revision, remote?.updatedAt ?? 0)
        if (!choice) throw new SyncBlockedError('conflict', '本机与云端配置有冲突，请在设置的存储空间中选择版本')
        if (choice === 'local') return keepLocal('local')
        if (!remote) throw new RequestError('暂时无法应用云端版本，请稍后重试', 409)
        return { mode: 'cloud' as const, key, source: remote, restore: true, commit: undefined }
      }
      if (!acknowledged && pending.content) {
        if (!pending.meta.items.every(item => items.includes(item))) {
          if (pending.meta.items.some(item => items.includes(item))) return keepLocal('repack')
          await this.clearPending(dir)
        } else {
          try {
            remote = await this.upload(id, pending.meta, pending.content)
          } catch (error) {
            const issue = issueOf(error)
            this.options.log?.('warn', 'fingerprint_sync.upload_failed', `${id}: ${issue}`)
            throw new SyncFailure(issue, '本机待上传的更改尚未同步，请稍后重试')
          }
        }
      }
      if (remote && remote.sha256 === pending.meta.sha256) {
        // 应答丢失和本次补传成功共用确认逻辑。目录已清理时必须完整恢复。
        if (hasLocalProfile) {
          marker = { revision: remote.revision, ...(pending.content && { sha256: pending.meta.plain }) }
          await this.writeMarker(dir, marker)
        } else marker = { revision: 0 }
        await this.clearPending(dir)
        this.options.history?.success(id, 'uploaded')
      }
    }
    this.options.conflicts?.clear(id)
    return {
      mode: 'normal' as const, key, source: remote,
      restore: Boolean(remote && remote.revision > marker.revision),
      commit: !remote && opened.clearedRevision > marker.revision ? { revision: opened.clearedRevision } : undefined,
    }
  }

  private async prepareEnabled(id: string, userDataDir: string, items: readonly FingerprintSyncItem[], chromium: string): Promise<SnapshotSession> {
    await this.queue.get(id)
    if (await chromiumProfileInUse(userDataDir)) throw new SyncBlockedError('busy', '浏览器数据目录仍在使用中，请关闭后重试')
    const hasLocalProfile = await checkProfileDirectory(userDataDir)
    const { key, mode, source, restore, commit } = await this.resolveSnapshot(id, userDataDir, items, hasLocalProfile)
    let cookies: SnapshotCookie[] | undefined
    let initialCookieId: string | undefined
    let restored = false
    let downloaded: Marker | undefined = commit
    const refresh = path.join(userDataDir, COOKIE_REFRESH)
    let needsCookies = items.includes('cookies') && Boolean(await lstat(refresh).catch(missing))
    const refreshCookies = needsCookies && source?.items.includes('cookies')
    // 本次没有要恢复的项目时，只确认版本，不下载未选择的数据。
    const available = source && snapshotContents(source.items)
    if (source && available && restore && !items.some(item => available.includes(item))) {
      downloaded = { revision: source.revision }
    } else if (source && (restore || refreshCookies)) {
      const content = 'content' in source ? source.content : await this.download(id, source)
      const { plain, header, body } = await decodeSnapshot(key, content, source)
      if (items.includes('cookies') && source.items.includes('cookies')) {
        cookies = header.cookies
        initialCookieId = header.initialCookieId
      }
      const incoming = snapshotContents(header.items)
      const wanted = restore
        ? fileItems.filter((item) => items.includes(item) && incoming.includes(item))
        : []
      if (wanted.length && major(header.chromium) > major(chromium)) {
        this.options.log?.('warn', 'fingerprint_sync.older_kernel', `${id}: ${header.chromium} > ${chromium}`)
        throw new SyncBlockedError('kernel', '请先更新内核再应用云端版本')
      }
      if ('content' in source && restore && cookies && !needsCookies) {
        // 写文件会创建 Default。若内核随后启动失败，重试仍要恢复尚未确认的 Cookie。
        await mkdir(userDataDir, { recursive: true })
        await writeFile(refresh, '', { mode: 0o600 })
        needsCookies = true
      }
      const preferences = restore && items.includes('preferences') && incoming.includes('preferences')
      if (preferences) await restoreDisplayPreferences(userDataDir, header.preferences)
      if (wanted.length) {
        await mkdir(userDataDir, { recursive: true })
        await restoreFiles(userDataDir, header, body, wanted)
      }
      // 混合快照只恢复仍启用的内容，不解析网站数据库。下次正常上传时替换原包。
      downloaded = 'content' in source || incoming.includes('indexedDB')
        ? { revision: source.revision }
        : { revision: source.revision, sha256: snapshotDigest(header, body, plain) }
      restored = Boolean(cookies || wanted.length || preferences)
    }
    let ready = false
    let latest: CookieReadResult = 'read'
    return {
      ...(cookies && { cookies }),
      ...(initialCookieId && { initialCookieId }),
      ready: async () => {
        try {
          if (downloaded) {
            if (source?.items.includes('cookies') && !items.includes('cookies')) {
              await mkdir(userDataDir, { recursive: true })
              await writeFile(refresh, '', { mode: 0o600 })
            }
            await this.writeMarker(userDataDir, downloaded)
          }
        } catch {
          this.options.history?.issue(id, 'failed', 'local')
          throw new SyncFailure('local', '无法读写本机数据，请检查磁盘空间和权限。')
        }
        // 版本落盘即完成确认。清理失败不能让引擎撤销已经确认的本机数据。
        ready = true
        if (mode === 'cloud' || mode === 'normal') this.options.history?.success(id, restored ? 'restored' : 'checked')
        try {
          if (mode === 'cloud') {
            await this.clearPending(userDataDir)
            this.options.conflicts?.clear(id)
          }
          if (needsCookies) await rm(refresh, { force: true })
        } catch {
          this.options.log?.('warn', 'fingerprint_sync.cleanup_failed', id)
        }
      },
      noteCookies: (result) => {
        latest = result
      },
      finish: async () => {
        // 启动失败也会释放占用，但不能把未恢复的目录或未采集的 Cookie 上传为新快照。
        if (!ready) return
        let cookies: SnapshotCookie[] | undefined
        if (items.includes('cookies')) {
          // 用恢复端相同的约束检查整份读数，避免上传其他设备无法打开的快照。
          const parsed = snapshotCookiesSchema.safeParse(latest)
          if (!parsed.success) {
            const { issue, message } = cookieFailures[Array.isArray(latest) ? 'invalid' : latest]
            this.options.history?.issue(id, 'failed', issue)
            this.options.notify?.('同步', message + '本次未上传快照。')
            return
          }
          cookies = parsed.data
        }
        await this.enqueue(id, () => this.save(id, userDataDir, items, chromium, key, cookies))
      },
    }
  }

  /** 退出、换账号前：等还在打包上传的做完（最多 `timeoutMs`），之后才释放占用；没传完的留到下次打开时补传。 */
  async flush(timeoutMs = 20_000) {
    const all = Promise.allSettled([...this.queue.values()])
    await Promise.race([all, new Promise((resolve) => setTimeout(resolve, timeoutMs).unref?.())])
  }

  private enqueue(id: string, task: () => Promise<void>) {
    const next = (this.queue.get(id) ?? Promise.resolve()).then(task).catch((error: unknown) => {
      this.options.notify?.('同步', error instanceof SnapshotTooLargeError ? error.message : '未能保存配置快照，请检查本机存储空间和网络连接。')
      const issue = issueOf(error)
      this.options.history?.issue(id, 'failed', issue)
      this.options.log?.('warn', 'fingerprint_sync.save_failed', `${id}: ${issue}`)
    })
    this.queue.set(id, next)
    void next.finally(() => {
      if (this.queue.get(id) === next) this.queue.delete(id)
    })
    return next
  }

  private async save(id: string, userDataDir: string, items: readonly FingerprintSyncItem[], chromium: string, key: Buffer, cookies?: SnapshotCookie[]) {
    await waitUnlocked(userDataDir)
    const packed = await packSnapshot(userDataDir, chromium, items, cookies)
    if (!packed.items.length) return
    const marker = await this.readMarker(userDataDir)
    const plain = packed.digest
    if (marker.sha256 === plain) return
    const content = encrypt(key, await gzip(packed.plain))
    if (content.length > FINGERPRINT_SNAPSHOT_MAX_BYTES) throw new SnapshotTooLargeError()
    const meta: Pending = { baseRevision: marker.revision, sha256: sha(content), plain, chromium, items: packed.items }
    // 上传途中进程也可能退出。先持久化加密内容，下次根据云端摘要判断是否需要补传。
    await this.writePending(userDataDir, meta, content)
    this.options.conflicts?.clear(id)
    try {
      const uploaded = await this.upload(id, meta, content)
      await this.writeMarker(userDataDir, { revision: uploaded.revision, sha256: plain })
      await this.clearPending(userDataDir)
      this.options.history?.success(id, 'uploaded')
    } catch (error) {
      if (!retryable(error) && !stale(error)) throw error
      if (stale(error)) {
        const latest = await this.options.port.open(id).catch(() => null)
        if (latest?.snapshot) this.options.conflicts?.observe(id, latest.snapshot.revision, latest.snapshot.updatedAt)
        this.options.notify?.('同步', '本机与云端配置有冲突，请在设置的存储空间中选择版本')
      } else this.options.notify?.('同步', '快照暂未上传，已保留在本机，下次打开配置时会重试。')
      const issue = issueOf(error)
      this.options.history?.issue(id, 'pending', issue)
      this.options.log?.('warn', 'fingerprint_sync.pending', `${id}: ${issue}`)
    }
  }

  private async upload(id: string, meta: Pending, content: Uint8Array) {
    const deviceId = await this.options.deviceId()
    if (!deviceId) throw new RequestError('这台电脑还没有登记', 0)
    return this.options.port.upload({ id, deviceId, baseRevision: meta.baseRevision, sha256: meta.sha256, chromium: meta.chromium, items: meta.items, content })
  }

  private async download(id: string, source: FingerprintSnapshot) {
    let content: Uint8Array
    try {
      content = await this.options.port.download(id, source.revision)
    } catch (error) {
      // 下载期间版本变化时没有本地冲突要用户处理，重新打开即可获取新版。
      const changed = stale(error)
      const issue = changed ? 'unknown' : issueOf(error)
      const status = error instanceof RequestError ? error.status : undefined
      this.options.log?.('warn', 'fingerprint_sync.download_failed', JSON.stringify({ issue, status, revision: source.revision }))
      throw new SyncFailure(issue, changed ? '云端快照已更新，请重新打开配置' : '未能下载配置快照，请稍后重试')
    }
    if (content.byteLength !== source.size || content.byteLength > FINGERPRINT_SNAPSHOT_MAX_BYTES || sha(content) !== source.sha256)
      throw new SyncFailure('invalid', '同步快照下载不完整，请重试')
    return content
  }

  private async readMarker(userDataDir: string): Promise<Marker> {
    const text = await readFile(path.join(userDataDir, SYNC_MARKER), 'utf8').catch(missing)
    if (text === undefined) return { revision: 0 }
    try {
      return markerSchema.parse(JSON.parse(text))
    } catch {
      throw new SyncFailure('local', '无法读取本机同步版本，已停止恢复')
    }
  }
  private async writeMarker(userDataDir: string, marker: Marker) {
    await mkdir(userDataDir, { recursive: true })
    const file = path.join(userDataDir, SYNC_MARKER)
    await writeFile(file + '.tmp', JSON.stringify(marker), { mode: 0o600 })
    await rename(file + '.tmp', file)
  }

  /** 元数据是提交点。若上次退出发生在两次重命名之间，用摘要找回已写好的新密文。 */
  private async readPending(userDataDir: string, items: readonly FingerprintSyncItem[], clearedRevision: number) {
    const files = pendingFiles(userDataDir)
    const text = await readFile(files.meta, 'utf8').catch(missing)
    if (text === undefined) return
    try {
      const value = JSON.parse(text)
      const index = pendingIndex.parse(value)
      if (index.baseRevision < clearedRevision) {
        await this.clearPending(userDataDir)
        return 'cleared' as const
      }
      const contents = snapshotContents(index.items)
      if (contents.includes('indexedDB')) {
        // 已停用的数据库不补传，仅用元数据检查仍勾选项目的版本冲突。
        return items.some(item => contents.includes(item)) ? { meta: index, content: null } as const : undefined
      }
      const meta = pendingSchema.parse(value)
      let content = await readFile(files.content).catch(missing)
      if (!content || sha(content) !== meta.sha256) {
        content = await readFile(files.content + '.tmp')
        if (sha(content) !== meta.sha256) throw new Error()
        await rename(files.content + '.tmp', files.content)
      }
      return { meta, content } as const
    } catch {
      throw new SyncFailure('local', '无法验证本机待上传的配置快照，已停止同步以保留本机数据')
    }
  }
  private async writePending(userDataDir: string, meta: Pending, content: Uint8Array) {
    const files = pendingFiles(userDataDir)
    await writeFile(files.content + '.tmp', content, { mode: 0o600 })
    await writeFile(files.meta + '.tmp', JSON.stringify(meta), { mode: 0o600 })
    await rename(files.meta + '.tmp', files.meta)
    await rename(files.content + '.tmp', files.content)
  }
  private async clearPending(userDataDir: string) {
    const files = pendingFiles(userDataDir)
    await rm(files.meta, { force: true })
    await Promise.all([files.content, files.content + '.tmp', files.meta + '.tmp'].map(file => rm(file, { force: true })))
  }
}

async function checkProfileDirectory(userDataDir: string) {
  const profile = await lstat(path.join(userDataDir, 'Default')).catch(missing)
  if (profile && !profile.isDirectory()) throw new SyncFailure('local', '无法读取浏览器数据目录，已停止同步')
  return Boolean(profile)
}

/**
 * 数据目录有没有浏览器开着：macOS、Linux 上是 `SingletonLock`（退出时删掉）；Windows 上是浏览器独占打开的 `lockfile`，
 * 删得掉就没人用（留下的旧文件删了也无妨）。
 */
export async function chromiumProfileInUse(userDataDir: string) {
  if (process.platform !== 'win32') return Boolean(await lstat(path.join(userDataDir, 'SingletonLock')).catch(missing))
  return rm(path.join(userDataDir, 'lockfile'), { force: true }).then(() => false, () => true)
}

/** 浏览器退出后锁放开才读文件；Windows 上进程退出后文件还可能被占一会儿。最多等 10 秒。 */
async function waitUnlocked(userDataDir: string, timeoutMs = 10_000) {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (!(await chromiumProfileInUse(userDataDir))) return
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new SyncFailure('busy', '浏览器数据目录仍在使用中，本次未上传')
}
