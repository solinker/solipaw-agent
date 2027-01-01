import {
  desktopAssetUrl,
  desktopCatalogName,
  desktopReleaseManifestSchema,
  desktopReleaseVersionSchema,
  githubReleases,
  type DesktopReleaseManifest,
  type DesktopReleaseTargetId,
} from '@solipaw/contracts/desktop-release'
import { readReleaseJson } from './github-releases'

export class DesktopReleaseError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

export interface DesktopOffer {
  stable?: string
  candidate?: string
}

/** GitHub resolves "latest" once. Every file in the feed then uses the exact tag from the validated catalog. */
export class DesktopReleaseService {
  private readonly cache = new Map<
    string,
    { expires: number; result: Promise<DesktopReleaseManifest> }
  >()

  constructor(
    private readonly request = fetch,
    private readonly now = Date.now
  ) {}

  private async read(version?: string): Promise<DesktopReleaseManifest> {
    const url = version
      ? desktopAssetUrl(version, desktopCatalogName)
      : `${githubReleases}/latest/download/${desktopCatalogName}`
    try {
      const manifest = desktopReleaseManifestSchema.parse(
        await readReleaseJson(url, 256 * 1024, this.request)
      )
      if (version && manifest.version !== version) throw new Error('发布版本不匹配')
      return manifest
    } catch (error) {
      if (error && typeof error === 'object' && 'statusCode' in error && error.statusCode === 404)
        throw new DesktopReleaseError('此版本尚未发布', 404)
      throw new DesktopReleaseError('桌面发布目录暂时不可用', 503)
    }
  }

  private cached(version?: string) {
    const key = version ?? 'latest'
    const cached = this.cache.get(key)
    if (cached && cached.expires > this.now()) return cached.result
    if (this.cache.size >= 16) this.cache.clear()
    const result = this.read(version)
    this.cache.set(key, { expires: this.now() + 60_000, result })
    void result.catch(() => {
      if (this.cache.get(key)?.result === result) this.cache.delete(key)
    })
    return result
  }

  async version(version: string) {
    if (!desktopReleaseVersionSchema.safeParse(version).success)
      throw new DesktopReleaseError('版本号不正确', 400)
    return this.cached(version)
  }

  async latest() {
    try {
      return await this.cached()
    } catch (error) {
      if (error instanceof DesktopReleaseError && error.status === 404) return null
      throw error
    }
  }

  async offered(targetId: DesktopReleaseTargetId, offer: DesktopOffer) {
    if (offer.candidate) {
      const candidate = await this.version(offer.candidate)
      if (candidate.targets.some(({ id }) => id === targetId)) return candidate
    }
    const stable = offer.stable ? await this.version(offer.stable) : await this.latest()
    return stable?.targets.some(({ id }) => id === targetId) ? stable : null
  }
}

export const desktopReleaseService = new DesktopReleaseService()
