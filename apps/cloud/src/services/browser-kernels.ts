import { APIError, type Payload } from 'payload'
import {
  browserKernelBuildOf,
  browserKernelManifestSchema,
  browserKernelPlatforms,
  browserKernelReleaseUrl,
  type BrowserKernelPlatform,
} from '@solipaw/contracts'
import type { BrowserKernelVersion } from '@solipaw/api'
import { readReleaseJson } from './github-releases'

const unpublished = () => new APIError('这个系统暂时没有该版本的内置浏览器', 404)

type KernelRow = {
  milestone: string
  engine: BrowserKernelVersion['engine']
  version: string
  macArm64?: boolean | null
  macX64?: boolean | null
  winX64?: boolean | null
  linuxX64?: boolean | null
}
const platformColumns = {
  'mac-arm64': 'macArm64',
  'mac-x64': 'macX64',
  'win-x64': 'winX64',
  'linux-x64': 'linuxX64',
} as const

/** 后台启用的内核版本，大版本从新到旧（按数字排，`m99` 在 `m159` 后面）。 */
export function toKernelVersions(rows: readonly KernelRow[]): BrowserKernelVersion[] {
  return rows
    .map((row) => ({
      milestone: row.milestone,
      engine: row.engine,
      version: row.version,
      platforms: browserKernelPlatforms.filter((platform) => row[platformColumns[platform]]),
    }))
    .sort((a, b) => Number(b.milestone.slice(1)) - Number(a.milestone.slice(1)))
}

export async function listBrowserKernels(payload: Payload): Promise<BrowserKernelVersion[]> {
  const { docs } = await payload.find({
    collection: 'browser-kernels',
    where: { enabled: { equals: true } },
    pagination: false,
    depth: 0,
    overrideAccess: true,
  })
  return toKernelVersions(docs)
}

/** 只有后台启用的版本和平台可以通过工作台安装。 */
export async function resolveBrowserKernel(payload: Payload, milestone: string, platform: BrowserKernelPlatform, request = fetch) {
  const { docs } = await payload.find({
    collection: 'browser-kernels',
    where: {
      milestone: { equals: milestone },
      enabled: { equals: true },
      [platformColumns[platform]]: { equals: true },
    },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  })
  if (!docs.length) throw unpublished()
  const identity = docs[0]!
  try {
    const url = `${browserKernelReleaseUrl(identity)}/version.json`
    const manifest = browserKernelManifestSchema.parse(await readReleaseJson(url, 16 * 1024, request))
    const build = browserKernelBuildOf(manifest, milestone, platform)
    if (!build) throw unpublished()
    if (build.version !== identity.version || build.engine !== identity.engine) throw new Error('内核版本不匹配')
    return build
  } catch (error) {
    if (error instanceof APIError) throw error
    if (error && typeof error === 'object' && 'statusCode' in error && error.statusCode === 404) throw unpublished()
    throw new APIError('内置浏览器下载暂时不可用，请稍后重试', 503)
  }
}
