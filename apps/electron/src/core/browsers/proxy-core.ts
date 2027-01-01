import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { access, chmod, mkdir, readdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import type { ProxyCoreState } from '@solipaw/api/desktop'
import type { FetchLike } from '../sync/server-client'
import { extractZip } from '../system-tools'

/**
 * 代理内核：mihomo，把节点和链式代理转成本机的 SOCKS5 给浏览器。
 * 固定一个版本和各平台安装包的 SHA-256，第一次用到时下载到 `<数据目录>/proxy-core/<版本>/`。从 GitHub 下载，
 * 连不上时换镜像（内容按 SHA-256 校验，镜像改不了）。开发时可以用环境变量 `SOLIPAW_MIHOMO_EXECUTABLE` 指定程序。
 */
export const MIHOMO_VERSION = 'v1.19.34'
const assets: Record<string, { file: string; sha256: string }> = {
  'win32-x64': { file: `mihomo-windows-amd64-compatible-${MIHOMO_VERSION}.zip`, sha256: 'cd6738d4648cc1a5f48049a1343b697ab510889d648f045c5c780fc1ab443a79' },
  'win32-arm64': { file: `mihomo-windows-arm64-${MIHOMO_VERSION}.zip`, sha256: '076cb04a21377675bcf009b8d1dd83006ce2464aa537e37bce1faf6d3504f554' },
  'darwin-x64': { file: `mihomo-darwin-amd64-compatible-${MIHOMO_VERSION}.gz`, sha256: '703bceaa494732fa456f47e6ac2f06bf0bc5593d4c927d5f61e10f1a31039c37' },
  'darwin-arm64': { file: `mihomo-darwin-arm64-${MIHOMO_VERSION}.gz`, sha256: '1a7a20eca63fbbaec90137717465bfde488d0db2a3a79b8fadebf9b2545b6e4c' },
  'linux-x64': { file: `mihomo-linux-amd64-compatible-${MIHOMO_VERSION}.gz`, sha256: '2763f5b414527f7baf6dc57e3f82f3ab561eedf34bfd7c2f2cde1f7e592efe06' },
  'linux-arm64': { file: `mihomo-linux-arm64-${MIHOMO_VERSION}.gz`, sha256: 'daaf78a6240a282cdfd75bcbf98fe321f6bd52765cc29e79f344191198f0b50f' },
}
const release = `https://github.com/MetaCubeX/mihomo/releases/download/${MIHOMO_VERSION}`
/** 依次试的下载地址：GitHub，再是 GitHub 的公共加速镜像。 */
const mirrors = (file: string) => [`${release}/${file}`, `https://ghfast.top/${release}/${file}`]
/** 这么久没收到数据算断开，换下一个地址。 */
const STALL_TIMEOUT = 30_000
const executableName = process.platform === 'win32' ? 'mihomo.exe' : 'mihomo'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export class ProxyCore {
  private installing: Promise<string> | null = null
  private progress: { received: number; total?: number } | null = null
  private failure: string | null = null

  constructor(
    private readonly dataDirectory: string,
    private readonly fetch: FetchLike,
    private readonly log: (level: 'info' | 'warn', event: string, detail?: string) => void = () => undefined,
    private readonly platform = `${process.platform}-${process.arch}`,
  ) {}

  private get directory() {
    return path.join(this.dataDirectory, 'proxy-core', MIHOMO_VERSION)
  }
  private get executablePath() {
    return process.env.SOLIPAW_MIHOMO_EXECUTABLE || path.join(this.directory, executableName)
  }
  private async installed() {
    return access(this.executablePath).then(() => true, () => false)
  }

  async state(): Promise<ProxyCoreState> {
    const version = MIHOMO_VERSION
    if (this.progress) return { status: 'downloading', version, ...this.progress }
    if (await this.installed()) return { status: 'ready', version }
    if (this.failure) return { status: 'failed', version, error: this.failure }
    return { status: 'missing', version }
  }

  /** 程序的位置；没装时下载（同一时间只下载一次），失败时报错。 */
  async executable(): Promise<string> {
    if (await this.installed()) return this.executablePath
    this.installing ??= this.install().finally(() => {
      this.installing = null
    })
    return this.installing
  }

  private async install() {
    const asset = assets[this.platform]
    if (!asset) throw new Error(`代理内核不支持这台电脑的系统（${this.platform}）`)
    this.failure = null
    this.progress = { received: 0 }
    const staging = path.join(this.dataDirectory, 'proxy-core', `.download-${process.pid}`)
    try {
      await rm(staging, { recursive: true, force: true })
      await mkdir(staging, { recursive: true })
      const archive = path.join(staging, asset.file)
      const failures: string[] = []
      let downloaded = false
      for (const url of mirrors(asset.file)) {
        try {
          await this.download(url, archive, asset.sha256)
          downloaded = true
          break
        } catch (error) {
          failures.push(`${new URL(url).host}: ${messageOf(error)}`)
          this.log('warn', 'proxy_core.download_failed', `${url} ${messageOf(error)}`)
        }
      }
      if (!downloaded) throw new Error(`代理内核下载失败（${failures.join('；')}）`)
      const target = path.join(staging, executableName)
      if (asset.file.endsWith('.zip')) {
        const unpacked = path.join(staging, 'unpacked')
        await extractZip(archive, unpacked, '代理内核解压失败', (detail) => this.log('warn', 'proxy_core.extract_failed', detail))
        const exe = (await readdir(unpacked)).find((name) => /^mihomo.*\.exe$/i.test(name))
        if (!exe) throw new Error('代理内核安装包里没有程序')
        await rename(path.join(unpacked, exe), target)
      } else {
        await pipeline(createReadStream(archive), createGunzip(), createWriteStream(target))
        await chmod(target, 0o755)
      }
      await rm(this.directory, { recursive: true, force: true })
      await mkdir(this.directory, { recursive: true })
      await rename(target, path.join(this.directory, executableName))
      this.log('info', 'proxy_core.installed', MIHOMO_VERSION)
      // 旧版本的目录用不到了。
      for (const name of await readdir(path.dirname(this.directory)).catch(() => []))
        if (name !== MIHOMO_VERSION && !name.startsWith('.download-'))
          await rm(path.join(path.dirname(this.directory), name), { recursive: true, force: true }).catch(() => undefined)
      return path.join(this.directory, executableName)
    } catch (error) {
      this.failure = messageOf(error)
      throw error
    } finally {
      this.progress = null
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** 下载到 `file`，边下边算 SHA-256，对不上时报错。 */
  private async download(url: string, file: string, sha256: string) {
    const controller = new AbortController()
    let stall = setTimeout(() => controller.abort(new Error('下载卡住了')), STALL_TIMEOUT)
    const touch = () => {
      clearTimeout(stall)
      stall = setTimeout(() => controller.abort(new Error('下载卡住了')), STALL_TIMEOUT)
    }
    try {
      const response = await this.fetch(url, { signal: controller.signal, redirect: 'follow' })
      if (!response.ok || !response.body) throw new Error(`返回状态 ${response.status}`)
      const total = Number(response.headers.get('content-length')) || undefined
      this.progress = { received: 0, ...(total && { total }) }
      const hash = createHash('sha256')
      const meter = new Transform({
        transform: (chunk: Buffer, _encoding, done) => {
          touch()
          hash.update(chunk)
          this.progress = { received: (this.progress?.received ?? 0) + chunk.length, ...(total && { total }) }
          done(null, chunk)
        },
      })
      await pipeline(Readable.fromWeb(response.body as never), meter, createWriteStream(file))
      if (hash.digest('hex') !== sha256) throw new Error('校验不通过')
    } finally {
      clearTimeout(stall)
    }
  }
}
