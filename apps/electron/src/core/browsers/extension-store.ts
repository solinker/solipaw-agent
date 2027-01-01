import { createHash, createPublicKey, generateKeyPair, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { gunzip as gunzipCallback, gzip as gzipCallback } from 'node:zlib'
import { FINGERPRINT_EXTENSION_ICON_MAX, FINGERPRINT_EXTENSION_MAX_BYTES, type FingerprintExtensionRecord } from '@solipaw/api'
import type { FingerprintExtension } from '@solipaw/contracts'
import { extractZip } from '../system-tools'
import type { ServerApi } from '../sync/server-api'
import { downloadWebStoreCrx, webStoreId, type WebStoreOptions } from './extension-webstore'

const gzip = promisify(gzipCallback)
const gunzip = promisify(gunzipCallback)

/** 上传时带的：记录里除了服务器算的（`chromeId`、大小、时间）都由桌面端给。 */
export type ExtensionUpload = Omit<FingerprintExtensionRecord, 'chromeId' | 'size' | 'createdAt'> & { content: Uint8Array }

/** 服务器上按账号存的扩展（`serverContract.fingerprintExtensions`）；测试换成替身。 */
export interface ExtensionServerPort {
  get(ids: string[]): Promise<FingerprintExtensionRecord[]>
  list(): Promise<FingerprintExtensionRecord[]>
  upload(input: ExtensionUpload): Promise<FingerprintExtensionRecord>
  download(id: string): Promise<Uint8Array>
}

export const serverExtensions = (server: Pick<ServerApi, 'call'>): ExtensionServerPort => ({
  get: (ids) => server.call((client, options) => client.fingerprintExtensions.get({ ids }, options)),
  list: () => server.call((client, options) => client.fingerprintExtensions.list(undefined, options)),
  upload: ({ content, ...input }) =>
    server.call((client, options) =>
      client.fingerprintExtensions.upload(
        { ...input, content: new File([new Uint8Array(content)], 'extension.bin', { type: 'application/octet-stream' }) },
        options
      )
    ),
  download: async (id) => {
    const file = await server.call((client, options) => client.fingerprintExtensions.download({ id }, options))
    return new Uint8Array(await file.arrayBuffer())
  },
})
/** 添加时的来源：本机 .crx、.zip、解压后的文件夹，或 Chrome 应用商店。 */
export type ExtensionSource = FingerprintExtensionRecord['source']
/** 解析好、放进本机缓存但还没上传的扩展（添加弹窗的“待添加”一行）。服务器上已有同一份内容时就是那一条。 */
export type StagedExtension = FingerprintExtension & {
  source: ExtensionSource
  /** 解开后的字节数。 */
  size: number
  icon?: string
}
/** 还没上传的：上传时要的详情；`at` 是解析的时间（同名扩展取最新的 key）。 */
type StagedUpload = { upload: Omit<ExtensionUpload, 'content' | 'sha256'>; at: number }
type Log = (level: 'info' | 'warn' | 'error', event: string, detail?: string) => void

/** 扩展库目录名，在数据目录下。 */
export const EXTENSIONS_DIRECTORY = 'extensions'
/** 一个扩展最多多大、多少个文件：比 Chrome 网上应用店里最大的扩展还宽，挡住选错的大文件夹。 */
const MAX_BYTES = 300 * 1024 * 1024
const MAX_FILES = 20_000
/** 本机缓存里多久没用到的扩展自动删掉（`clean`，core 启动后跑一次）；要用时再下载。 */
export const EXTENSION_CACHE_TTL = 30 * 24 * 60 * 60 * 1000
/** 缓存目录里记着每个扩展最近一次用到（启动时加载、添加）的时间。 */
const USAGE_FILE = '.usage.json'
/** 导入、下载中途留下的临时目录，超过这么久没动当垃圾删。 */
const STAGING_GRACE = 60 * 60 * 1000
const CACHED = /^[a-f0-9]{32}$/
/** 文件夹里这些不复制：版本库和系统生成的文件，扩展用不到。 */
const SKIPPED = new Set(['.git', '.svn', '.hg', '.DS_Store', 'Thumbs.db', '__MACOSX'])

type Manifest = {
  manifest_version?: unknown; name?: unknown; version?: unknown; default_locale?: unknown; key?: unknown
  description?: unknown; icons?: unknown
}

const generateKeyPairAsync = promisify(generateKeyPair)

/**
 * 扩展：服务器按账号存一份（私有桶里的包 + 数据库记录），这台电脑的
 * `<数据目录>/extensions/<id>/` 是解开的缓存。`id` 是解开后内容的摘要（不含加进去的 `key`），同一份扩展只存一份。
 * 添加分两步：`stage`（本机文件）/ `stageFromWebStore`（应用商店）解析进缓存，弹窗列出来给用户确认；确认后 `commit` 上传。
 * 取消的只留在本机缓存里。启动时 `ensure` 找目录，缓存里没有的（在别的电脑添加的）先下载。缓存不随配置删除。
 *
 * 每个扩展的 manifest 都带 `key`：解压扩展没有 `key` 时 Chrome 按目录的绝对路径算 ID，换电脑、换版本都会变，
 * 扩展自己的数据和授权就对不上了。`key` 依次取：服务器上同一份内容的、manifest 自带的、`.crx` 的打包公钥、
 * 这个账号里同名扩展的（新版本沿用旧版本的 ID）、新生成一把。
 */
export class ExtensionStore {
  readonly root: string
  /** 同一个扩展同时只下载一次。 */
  private readonly pending = new Map<string, Promise<string>>()
  /** 解析好还没上传的，按 `id`；core 重启后没了，要重新添加。 */
  private readonly staged = new Map<string, StagedUpload>()
  /** 这次运行里加载、添加过的扩展：浏览器可能还开着在用，清理时不删。 */
  private readonly active = new Set<string>()
  private usageLoaded?: Promise<Record<string, number>>
  private usageWrite: Promise<void> = Promise.resolve()
  constructor(
    dataDirectory: string,
    private readonly server: ExtensionServerPort,
    private readonly log: Log = () => undefined,
    private readonly now: () => number = Date.now,
  ) {
    this.root = path.join(dataDirectory, EXTENSIONS_DIRECTORY)
  }

  /** 本机缓存：有几个扩展、占多少字节。 */
  async cacheUsage(): Promise<{ count: number; bytes: number }> {
    let count = 0
    let bytes = 0
    for (const name of await readdir(this.root).catch(() => [] as string[])) {
      if (!CACHED.test(name)) continue
      count += 1
      bytes += await directorySize(path.join(this.root, name)).catch(() => 0)
    }
    return { count, bytes }
  }

  /**
   * 清理本机缓存：`unusedFor` 给了时只删这么久没用到的（没记过时间的看目录的修改时间），不给时全删。这次运行里用过的、
   * 正在下载的都不删（浏览器可能开着）。删掉的扩展下次启动用到时再下载。顺带删掉中途留下的临时目录。
   */
  async clean(options: { unusedFor?: number } = {}): Promise<{ removed: number; bytes: number }> {
    const usage = await this.loadUsage()
    const now = this.now()
    let removed = 0
    let bytes = 0
    for (const name of await readdir(this.root).catch(() => [] as string[])) {
      const full = path.join(this.root, name)
      if (name.startsWith('.staging-') || name.startsWith('.download-')) {
        const info = await stat(full).catch(() => null)
        if (info && now - info.mtimeMs > STAGING_GRACE) await rm(full, { recursive: true, force: true }).catch(() => undefined)
        continue
      }
      if (!CACHED.test(name) || this.active.has(name) || this.pending.has(name)) continue
      if (options.unusedFor !== undefined) {
        const last = usage[name] ?? (await stat(full).catch(() => null))?.mtimeMs ?? now
        if (now - last < options.unusedFor) continue
      }
      const size = await directorySize(full).catch(() => 0)
      try {
        await rm(full, { recursive: true, force: true })
      } catch (error) {
        this.log('warn', 'extension.clean_failed', `${name} ${error instanceof Error ? error.message : String(error)}`)
        continue
      }
      delete usage[name]
      removed += 1
      bytes += size
    }
    if (removed) {
      await this.saveUsage()
      this.log('info', 'extension.cleaned', `${removed} ${bytes}B`)
    }
    return { removed, bytes }
  }

  private loadUsage() {
    this.usageLoaded ??= readFile(path.join(this.root, USAGE_FILE), 'utf8')
      .then((text) => {
        const value = JSON.parse(text) as unknown
        return value && typeof value === 'object' ? (value as Record<string, number>) : {}
      })
      .catch(() => ({}))
    return this.usageLoaded
  }

  /** 记下这些扩展这次用到了（写失败只是清理时按目录时间算）。 */
  private async touch(ids: readonly string[]) {
    for (const id of ids) this.active.add(id)
    const usage = await this.loadUsage()
    const at = this.now()
    for (const id of ids) usage[id] = at
    await this.saveUsage()
  }

  /** 排队写：先写临时文件再改名，不留下半个文件。 */
  private saveUsage() {
    this.usageWrite = this.usageWrite.then(async () => {
      const usage = await this.loadUsage()
      const file = path.join(this.root, USAGE_FILE)
      const temporary = `${file}.${randomBytes(4).toString('hex')}`
      try {
        await mkdir(this.root, { recursive: true })
        await writeFile(temporary, JSON.stringify(usage))
        await rename(temporary, file)
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => undefined)
        this.log('warn', 'extension.usage_write_failed', error instanceof Error ? error.message : String(error))
      }
    })
    return this.usageWrite
  }

  /**
   * 配置里的扩展在这台电脑上的目录，顺序同 `extensions`。缓存里没有的从服务器下载；有下载失败的就报错，不启动：
   * 扩展下载失败时取消本次启动，以便用户确认配置完整性。
   */
  async ensure(extensions: readonly string[]): Promise<string[]> {
    const results = await Promise.allSettled(extensions.map((id) => this.ensureOne(id)))
    const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected')
    if (failures.length) {
      const reason = failures[0]!.reason instanceof Error ? failures[0]!.reason.message : String(failures[0]!.reason)
      throw new Error(`${failures.length} 个扩展下载失败（${reason}），请检查网络后重试`)
    }
    await this.touch(extensions)
    return results.map((result) => (result as PromiseFulfilledResult<string>).value)
  }

  private ensureOne(id: string): Promise<string> {
    const target = path.join(this.root, id)
    if (existsSync(path.join(target, 'manifest.json'))) return Promise.resolve(target)
    const running = this.pending.get(id)
    if (running) return running
    const task = this.download(id, target)
      .catch((error: unknown) => {
        this.log('warn', 'extension.download_failed', `${id} ${error instanceof Error ? error.message : String(error)}`)
        throw error
      })
      .finally(() => this.pending.delete(id))
    this.pending.set(id, task)
    return task
  }

  private async download(id: string, target: string) {
    const bytes = await this.server.download(id)
    const staging = path.join(this.root, `.staging-${randomBytes(6).toString('hex')}`)
    try {
      await mkdir(this.root, { recursive: true })
      await unpackExtension(Buffer.from(bytes), staging)
      await readManifest(staging)
      await rm(target, { recursive: true, force: true })
      await rename(staging, target)
    } finally {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    }
    this.log('info', 'extension.downloaded', `${id} ${bytes.byteLength}B`)
    return target
  }

  /** 逐个解析进本机缓存，还不上传；失败的写进 `failed`（原因是给用户看的话），不影响其余的。 */
  async stage(paths: readonly string[]) {
    const staged: StagedExtension[] = []
    const failed: { path: string; message: string }[] = []
    const lineage = this.lineage()
    for (const source of paths) {
      try {
        const extension = await this.stageOne(source, lineage)
        if (!staged.some((item) => item.id === extension.id)) staged.push(extension)
      } catch (error) {
        failed.push({ path: source, message: error instanceof Error ? error.message : '读取扩展失败' })
      }
    }
    return { staged, failed }
  }

  /** 从 Chrome 应用商店下载并解析，还不上传。`input` 是扩展页面链接或扩展 ID。 */
  async stageFromWebStore(input: string, options: WebStoreOptions): Promise<StagedExtension> {
    const id = webStoreId(input)
    if (!id) throw new Error('不是 Chrome 应用商店的扩展链接或扩展 ID')
    const bytes = await downloadWebStoreCrx(id, { ...options, maxBytes: MAX_BYTES })
    await mkdir(this.root, { recursive: true })
    const file = path.join(this.root, `.download-${randomBytes(6).toString('hex')}.crx`)
    try {
      await writeFile(file, bytes)
      const extension = await this.stageOne(file, this.lineage(), 'store')
      this.log('info', 'extension.webstore_downloaded', `${id} ${bytes.byteLength}B`)
      return extension
    } finally {
      await rm(file, { force: true }).catch(() => undefined)
    }
  }

  /** 上传解析好的（服务器上已有的直接用），返回给配置引用的条目；失败的写进 `failed`。 */
  async commit(ids: readonly string[]) {
    const unique = [...new Set(ids)]
    const added: FingerprintExtension[] = []
    const failed: { id: string; message: string }[] = []
    const existing = new Map((await this.server.get(unique)).map((record) => [record.id, record]))
    for (const id of unique) {
      try {
        const record = existing.get(id) ?? (await this.uploadStaged(id))
        added.push({ id: record.id, chromeId: record.chromeId, name: record.name, version: record.version })
      } catch (error) {
        failed.push({ id, message: error instanceof Error ? error.message : '上传扩展失败' })
      }
    }
    return { added, failed }
  }

  /** 解析并上传，一步完成（旧页面的 `importExtensions`）。 */
  async import(paths: readonly string[]) {
    const { staged, failed } = await this.stage(paths)
    const committed = staged.length ? await this.commit(staged.map((item) => item.id)) : { added: [], failed: [] }
    const nameOf = (id: string) => staged.find((item) => item.id === id)?.name ?? id
    return { added: committed.added, failed: [...failed, ...committed.failed.map(({ id, message }) => ({ path: nameOf(id), message }))] }
  }

  private lineage() {
    return new Lineage(() => this.server.list(), () => [...this.staged.values()].map(({ upload, at }) => ({ name: upload.name, key: upload.key, createdAt: at })))
  }

  private async uploadStaged(id: string) {
    const staged = this.staged.get(id)
    const directory = path.join(this.root, id)
    if (!staged || !existsSync(path.join(directory, 'manifest.json'))) throw new Error('请重新添加此扩展')
    const record = await this.upload(directory, staged.upload)
    this.staged.delete(id)
    return record
  }

  private async stageOne(source: string, lineage: Lineage, from?: 'store'): Promise<StagedExtension> {
    if (!path.isAbsolute(source)) throw new Error('路径无效')
    const info = await stat(source).catch(() => null)
    if (!info) throw new Error('找不到此文件或文件夹')
    const staging = path.join(this.root, `.staging-${randomBytes(6).toString('hex')}`)
    try {
      await mkdir(this.root, { recursive: true })
      let crxKey: string | undefined
      let kind: ExtensionSource
      const lower = source.toLowerCase()
      if (info.isDirectory()) {
        await copyFolder(source, staging)
        kind = 'folder'
      } else if (info.isFile() && lower.endsWith('.crx')) {
        crxKey = await unpackCrx(source, staging)
        kind = 'crx'
      } else if (info.isFile() && lower.endsWith('.zip')) {
        await unpackZip(source, staging)
        kind = 'zip'
      } else throw new Error('只支持 .crx、.zip 文件或含 manifest.json 的文件夹')
      if (from) kind = from
      const manifest = await readManifest(staging)
      const id = await contentDigest(staging)
      const [existing] = await this.server.get([id])
      const name = existing?.name ?? (await localized(staging, manifest, manifest.name, 200))
      const ownKey = typeof manifest.key === 'string' && manifest.key.trim() ? manifest.key.replace(/\s+/g, '') : undefined
      // 同一份内容已解析过（还没上传）的沿用那次的 key 和来源。
      const pending = existing ? undefined : this.staged.get(id)
      const key = existing?.key ?? pending?.upload.key ?? ownKey ?? crxKey ?? (await lineage.keyFor(name)) ?? (await generateKey())
      if (manifest.key === undefined) await writeManifest(staging, { ...manifest, key })
      const target = path.join(this.root, id)
      // 缓存里已有的、key 一样就留着；没有或 key 不同（旧版本留下的）换成这次的。
      if ((await readManifest(target).catch(() => null))?.key !== (manifest.key === undefined ? key : manifest.key)) {
        await rm(target, { recursive: true, force: true })
        await rename(staging, target)
      }
      const version = existing?.version ?? String(manifest.version).trim().slice(0, 50)
      const icon = existing ? existing.icon : await iconOf(target, manifest)
      const chromeId = existing?.chromeId ?? chromeExtensionId(key)
      if (!existing && !pending)
        this.staged.set(id, {
          at: Date.now(),
          upload: {
            id, name, version, key, source: kind,
            ...optional('description', await localized(target, manifest, manifest.description, 500)),
            ...optional('icon', icon),
          },
        })
      lineage.remember({ name, key, createdAt: Date.now() })
      // 解析好、还没确认的也算用到：清理缓存时不删。
      await this.touch([id])
      return { id, chromeId, name, version, source: existing?.source ?? pending?.upload.source ?? kind, size: await directorySize(target), ...(icon && { icon }) }
    } finally {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** 打包缓存目录里的扩展并上传。 */
  private async upload(directory: string, details: Omit<ExtensionUpload, 'content' | 'sha256'>) {
    const content = await packExtension(directory)
    if (content.length > FINGERPRINT_EXTENSION_MAX_BYTES)
      throw new Error(`扩展压缩后超过 ${FINGERPRINT_EXTENSION_MAX_BYTES / 1024 / 1024} MB`)
    return this.server.upload({ ...details, sha256: createHash('sha256').update(content).digest('hex'), content })
  }
}

type KeyRecord = Pick<FingerprintExtensionRecord, 'name' | 'key' | 'createdAt'>
/**
 * 一次解析里查同名扩展的 key：账号的扩展列表只取一次；解析好还没上传的（`pending`）和这次解析的也算进去，
 * 免得同一个扩展的两个版本在确认前各生成一把 key。
 */
class Lineage {
  private records?: Promise<KeyRecord[]>
  private readonly added: KeyRecord[] = []
  constructor(private readonly load: () => Promise<KeyRecord[]>, private readonly pending: () => KeyRecord[]) {}
  async keyFor(name: string) {
    this.records ??= this.load()
    const all = [...this.added, ...this.pending(), ...(await this.records)].filter((record) => record.name === name)
    return all.sort((a, b) => b.createdAt - a.createdAt)[0]?.key
  }
  remember(record: KeyRecord) {
    this.added.push(record)
  }
}

/** Chrome 扩展 ID：公钥（DER）SHA-256 的前 16 字节，每 4 位写成 a–p；和服务器 `chromeExtensionId` 一样。 */
export function chromeExtensionId(key: string): string {
  const der = Buffer.from(key, 'base64')
  try {
    createPublicKey({ key: der, format: 'der', type: 'spki' })
  } catch {
    throw new Error('扩展的 key 不是有效的公钥')
  }
  return [...createHash('sha256').update(der).digest('hex').slice(0, 32)]
    .map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join('')
}

const optional = <K extends string>(name: K, value: string | undefined) =>
  (value ? { [name]: value } : {}) as Partial<Record<K, string>>

/** 新的打包公钥（RSA 2048，DER 的 SubjectPublicKeyInfo），和网上应用店的扩展一样；解压扩展不用私钥。 */
async function generateKey() {
  const { publicKey } = await generateKeyPairAsync('rsa', { modulusLength: 2048 })
  return publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
}

const ICON_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }
/** manifest `icons` 里取一个当 data URL：优先不小于 48 的最小那个，其次最大的；太大的跳过。没有时不给。 */
async function iconOf(directory: string, manifest: Manifest): Promise<string | undefined> {
  if (!manifest.icons || typeof manifest.icons !== 'object') return undefined
  const entries = Object.entries(manifest.icons as Record<string, unknown>)
    .map(([size, file]) => ({ size: Number(size), file }))
    .filter((entry): entry is { size: number; file: string } => Number.isFinite(entry.size) && typeof entry.file === 'string')
  const preferred = [
    ...entries.filter((entry) => entry.size >= 48).sort((a, b) => a.size - b.size),
    ...entries.filter((entry) => entry.size < 48).sort((a, b) => b.size - a.size),
  ]
  for (const { file } of preferred) {
    const relative = file.replace(/^\/+/, '')
    const type = ICON_TYPES[path.extname(relative).toLowerCase()]
    const full = path.resolve(directory, relative)
    if (!type || !full.startsWith(directory + path.sep)) continue
    const data = await readFile(full).catch(() => null)
    if (!data) continue
    const url = `data:${type};base64,${data.toString('base64')}`
    if (url.length <= FINGERPRINT_EXTENSION_ICON_MAX) return url
  }
  return undefined
}

const PACK_MAGIC = 'SOEXT1\n'
type PackHeader = { files: { path: string; size: number }[] }

/** 包：`SOEXT1` + 文件清单（JSON 一行）+ 依次拼接的内容，整体 gzip。路径排序，同样的目录得到同样的字节。 */
export async function packExtension(directory: string): Promise<Buffer> {
  const files: PackHeader['files'] = []
  const contents: Buffer[] = []
  for (const relative of await listFiles(directory)) {
    const data = await readFile(path.join(directory, relative))
    files.push({ path: relative, size: data.length })
    contents.push(data)
  }
  return gzip(Buffer.concat([Buffer.from(PACK_MAGIC + JSON.stringify({ files } satisfies PackHeader) + '\n'), ...contents]))
}

/** 解包到 `target`。路径只能在目录里面（不能是绝对路径、不能有 `..`），大小和清单对得上。 */
export async function unpackExtension(bytes: Buffer, target: string) {
  const invalid = new Error('扩展包格式无效')
  const plain = await gunzip(bytes, { maxOutputLength: MAX_BYTES + 1024 * 1024 }).catch(() => {
    throw invalid
  })
  if (plain.subarray(0, PACK_MAGIC.length).toString() !== PACK_MAGIC) throw invalid
  const end = plain.indexOf(10, PACK_MAGIC.length)
  if (end < 0) throw invalid
  const header = JSON.parse(plain.subarray(PACK_MAGIC.length, end).toString()) as PackHeader
  let offset = end + 1
  for (const file of header.files) {
    const parts = file.path.split('/')
    if (!file.path || path.isAbsolute(file.path) || file.path.includes('\\') || parts.some((part) => !part || part === '.' || part === '..'))
      throw invalid
    if (!Number.isInteger(file.size) || file.size < 0 || offset + file.size > plain.length) throw invalid
    const destination = path.join(target, ...parts)
    await mkdir(path.dirname(destination), { recursive: true })
    await writeFile(destination, plain.subarray(offset, offset + file.size))
    offset += file.size
  }
  if (offset !== plain.length) throw invalid
}

/** 目录下全部文件的相对路径（`/` 分隔），排好序；符号链接不跟。 */
async function listFiles(directory: string): Promise<string[]> {
  const files: string[] = []
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile()) files.push(path.relative(directory, full).split(path.sep).join('/'))
    }
  }
  await walk(directory)
  return files.sort()
}

async function copyFolder(source: string, target: string) {
  if (!existsSync(path.join(source, 'manifest.json'))) throw new Error('文件夹中缺少 manifest.json，请选择解压后的扩展文件夹')
  let files = 0
  let bytes = 0
  // 先数一遍再复制：选错了大文件夹时不先拷一半。
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (SKIPPED.has(entry.name)) continue
      const full = path.join(directory, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile()) {
        files += 1
        bytes += (await stat(full)).size
        if (files > MAX_FILES || bytes > MAX_BYTES) throw new Error('文件夹过大，不是有效的扩展')
      }
    }
  }
  await walk(source)
  await cp(source, target, { recursive: true, filter: (file) => !SKIPPED.has(path.basename(file)) })
}

/**
 * 解开 .crx：去掉文件头，剩下的是 zip。CRX3 的头是 protobuf（`CrxFileHeader`），CRX2 直接放公钥和签名。
 * 返回打包用的公钥（base64，写进 manifest 的 `key`），读不到时为空。不验签名：文件是用户自己选的。
 */
async function unpackCrx(file: string, target: string): Promise<string | undefined> {
  const info = await stat(file)
  if (info.size > MAX_BYTES) throw new Error('文件过大，不是有效的扩展')
  const bytes = await readFile(file)
  const { zipStart, key } = parseCrx(bytes)
  const archive = `${target}.zip`
  try {
    await writeFile(archive, bytes.subarray(zipStart))
    await extractZip(archive, target, '解压扩展失败，请检查磁盘空间后重试')
  } finally {
    await rm(archive, { force: true }).catch(() => undefined)
  }
  return key
}

/**
 * 解开 .zip：根目录有 manifest.json 的直接用；打包时多包了一层文件夹（根目录只有一个文件夹，里面有 manifest.json）的
 * 把那一层去掉。macOS 压缩带的 `__MACOSX` 删掉。
 */
async function unpackZip(file: string, target: string) {
  if ((await stat(file)).size > MAX_BYTES) throw new Error('文件过大，不是有效的扩展')
  await extractZip(file, target, '解压扩展失败，请确认是 .zip 文件')
  await rm(path.join(target, '__MACOSX'), { recursive: true, force: true })
  if (existsSync(path.join(target, 'manifest.json'))) return
  const entries = (await readdir(target, { withFileTypes: true })).filter((entry) => !SKIPPED.has(entry.name))
  const only = entries.length === 1 && entries[0]!.isDirectory() ? path.join(target, entries[0]!.name) : null
  if (!only || !existsSync(path.join(only, 'manifest.json'))) throw new Error('压缩包中缺少 manifest.json')
  const hoisted = `${target}.hoist`
  await rename(only, hoisted)
  await rm(target, { recursive: true, force: true })
  await rename(hoisted, target)
}

/** 目录下全部文件的字节数。 */
async function directorySize(directory: string) {
  let total = 0
  for (const file of await listFiles(directory)) total += (await stat(path.join(directory, file))).size
  return total
}

export function parseCrx(bytes: Buffer): { zipStart: number; key?: string } {
  const invalid = new Error('不是有效的 .crx 文件')
  if (bytes.length < 16 || bytes.toString('latin1', 0, 4) !== 'Cr24') throw invalid
  const version = bytes.readUInt32LE(4)
  let zipStart: number
  let key: Buffer | undefined
  if (version === 3) {
    const headerSize = bytes.readUInt32LE(8)
    zipStart = 12 + headerSize
    if (zipStart > bytes.length) throw invalid
    key = crx3Key(bytes.subarray(12, zipStart))
  } else if (version === 2) {
    const keySize = bytes.readUInt32LE(8)
    zipStart = 16 + keySize + bytes.readUInt32LE(12)
    if (zipStart > bytes.length) throw invalid
    key = bytes.subarray(16, 16 + keySize)
  } else throw invalid
  if (bytes.toString('latin1', zipStart, zipStart + 4) !== 'PK\u0003\u0004') throw invalid
  return { zipStart, ...(key?.length ? { key: key.toString('base64') } : {}) }
}

/**
 * CRX3 头里的公钥：`sha256_with_rsa`（2）和 `sha256_with_ecdsa`（3）是 `AsymmetricKeyProof { public_key = 1 }`，
 * `signed_header_data`（10000）是 `SignedData { crx_id = 1 }`。取 SHA-256 前 16 字节等于 `crx_id` 的那把（扩展 ID 由它来）。
 */
function crx3Key(header: Buffer): Buffer | undefined {
  const fields = protobufFields(header)
  const keys = fields
    .filter((field) => field.number === 2 || field.number === 3)
    .flatMap((field) => protobufFields(field.value).filter((inner) => inner.number === 1).map((inner) => inner.value))
  const signed = fields.find((field) => field.number === 10000)
  const crxId = signed && protobufFields(signed.value).find((field) => field.number === 1)?.value
  if (!crxId) return keys[0]
  return keys.find((key) => createHash('sha256').update(key).digest().subarray(0, 16).equals(crxId))
}

/** 只读长度分隔的字段（类型 2）；其余类型跳过。格式不对时返回读到的部分。 */
function protobufFields(data: Buffer): { number: number; value: Buffer }[] {
  const fields: { number: number; value: Buffer }[] = []
  let offset = 0
  const varint = () => {
    let result = 0
    let shift = 0
    for (;;) {
      if (offset >= data.length || shift > 35) throw new Error('varint')
      const byte = data[offset++]!
      result += (byte & 0x7f) * 2 ** shift
      if (!(byte & 0x80)) return result
      shift += 7
    }
  }
  try {
    while (offset < data.length) {
      const tag = varint()
      const type = tag & 7
      const number = Math.floor(tag / 8)
      if (type === 2) {
        const length = varint()
        if (offset + length > data.length) break
        fields.push({ number, value: data.subarray(offset, offset + length) })
        offset += length
      } else if (type === 0) varint()
      else if (type === 1) offset += 8
      else if (type === 5) offset += 4
      else break
    }
  } catch {
    // 截断的头：用已经读到的字段。
  }
  return fields
}

async function readManifest(directory: string): Promise<Manifest> {
  const text = await readFile(path.join(directory, 'manifest.json'), 'utf8').catch(() => {
    throw new Error('扩展中缺少 manifest.json')
  })
  let manifest: Manifest
  try {
    manifest = JSON.parse(text.replace(/^\uFEFF/, '')) as Manifest
  } catch {
    throw new Error('manifest.json 不是有效的 JSON')
  }
  if (!manifest || typeof manifest !== 'object') throw new Error('manifest.json 不是有效的 JSON')
  if (manifest.manifest_version !== 2 && manifest.manifest_version !== 3) throw new Error('manifest.json 缺少 manifest_version')
  if (typeof manifest.name !== 'string' || !manifest.name.trim()) throw new Error('manifest.json 缺少 name')
  if (typeof manifest.version !== 'string' || !manifest.version.trim()) throw new Error('manifest.json 缺少 version')
  return manifest
}

const writeManifest = (directory: string, manifest: Manifest) =>
  writeFile(path.join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2))

/** `__MSG_appName__` 这样的文字按 `default_locale` 的语言包换掉；找不到时用原文。不是字符串时返回空串。 */
async function localized(directory: string, manifest: Manifest, value: unknown, max: number): Promise<string> {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  const match = /^__MSG_(\w+)__$/.exec(text)
  const fallback = text.slice(0, max)
  if (!match || typeof manifest.default_locale !== 'string' || !/^[\w-]+$/.test(manifest.default_locale)) return fallback
  try {
    const file = path.join(directory, '_locales', manifest.default_locale, 'messages.json')
    const messages = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')) as Record<string, { message?: unknown }>
    const wanted = match[1]!.toLowerCase()
    const entry = Object.entries(messages).find(([key]) => key.toLowerCase() === wanted)?.[1]
    const message = typeof entry?.message === 'string' ? entry.message.trim() : ''
    return message ? message.slice(0, max) : fallback
  } catch {
    return fallback
  }
}

/** 按相对路径排序后，路径和内容一起算 SHA-256，取前 32 位十六进制。 */
async function contentDigest(directory: string): Promise<string> {
  const hash = createHash('sha256')
  for (const file of await listFiles(directory)) {
    hash.update(file).update('\0')
    hash.update(createHash('sha256').update(await readFile(path.join(directory, file))).digest())
  }
  return hash.digest('hex').slice(0, 32)
}
