import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export interface InstallerChecksum {
  /** Base64 sha512, the form `latest-*.yml` uses. */
  sha512?: string
  size?: number
}

/**
 * Download an installer to `directory` (the user's Downloads folder). The bytes go to `<name>.part` and are
 * renamed only after the size and checksum from the update manifest match, so a half-finished or corrupt
 * file is never offered to the user as an installer.
 */
export async function downloadInstaller(options: {
  url: string
  directory: string
  /** File name when the server's final URL does not carry one. */
  fallbackName: string
  extension: string
  fetch(url: string): Promise<Response>
  expected?: InstallerChecksum
  onProgress?(percent: number): void
  onVerifying?(): void
}): Promise<string> {
  const response = await options.fetch(options.url)
  if (!response.ok || !response.body) throw new Error(`下载失败（HTTP ${response.status}）`)
  const name = installerName(response.url, options.fallbackName, options.extension)
  await mkdir(options.directory, { recursive: true })
  const target = path.join(options.directory, name)
  const partial = `${target}.part`
  const total = Number(response.headers.get('content-length')) || options.expected?.size || 0
  const hash = createHash('sha512')
  let received = 0
  let lastPercent = -1
  try {
    const source = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0])
    source.on('data', (chunk: Buffer) => {
      hash.update(chunk)
      received += chunk.length
      if (!total) return
      const percent = Math.min(99, Math.floor((received / total) * 100))
      if (percent !== lastPercent) {
        lastPercent = percent
        options.onProgress?.(percent)
      }
    })
    await pipeline(source, createWriteStream(partial))
    options.onVerifying?.()
    const { size } = await stat(partial)
    if (options.expected?.size && size !== options.expected.size) throw new Error('安装包大小与更新清单不符，请重新下载')
    if (options.expected?.sha512 && hash.digest('base64') !== options.expected.sha512) throw new Error('安装包校验失败，请重新下载')
    await rm(target, { force: true })
    await rename(partial, target)
    options.onProgress?.(100)
    return target
  } catch (error) {
    await rm(partial, { force: true }).catch(() => undefined)
    throw error
  }
}

/** Last path segment of the final (post-redirect) URL when it is a plain installer file name. */
function installerName(finalURL: string, fallback: string, extension: string): string {
  try {
    const name = path.basename(decodeURIComponent(new URL(finalURL).pathname))
    if (name.toLowerCase().endsWith(extension) && /^[\w.\- ()+]+$/.test(name) && !name.startsWith('.')) return name
  } catch {
    // fall through
  }
  return fallback
}
