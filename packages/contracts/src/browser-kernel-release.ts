import { z } from 'zod'
import { githubReleases } from './desktop-release.js'

export const browserKernelPlatforms = ['mac-arm64', 'mac-x64', 'win-x64', 'linux-x64'] as const
export const browserKernelPlatformSchema = z.enum(browserKernelPlatforms)
export type BrowserKernelPlatform = z.infer<typeof browserKernelPlatformSchema>

// 线上和本机使用相同的标识。可下载的版本由已发布的清单和当前平台决定。
export const browserKernelMilestoneSchema = z.string().regex(/^[mf]\d{2,4}$/, '内核标识格式不正确')
export type BrowserKernelMilestone = z.infer<typeof browserKernelMilestoneSchema>

export const kernelFamilySchema = z.enum(['chromium', 'firefox'])
export type KernelFamily = z.infer<typeof kernelFamilySchema>
export const localKernelCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('choose'), family: kernelFamilySchema }),
  z.strictObject({ action: z.literal('reset'), milestone: browserKernelMilestoneSchema }),
])
export type LocalKernelCommand = z.infer<typeof localKernelCommandSchema>
export const isFirefoxKernel = (milestone?: string) => milestone?.startsWith('f') === true

/** 未保存里程碑的配置使用的兼容值。可下载的版本由发行记录决定。 */
export const CHROMIUM_KERNEL = 'm159'
export const profileKernelOf = (kernel: string | undefined | null) => kernel ?? CHROMIUM_KERNEL

type KernelChoice = { milestone: string; available: boolean; installed: boolean }

/** 对话和任务需要 CDP。优先从后台在当前平台启用的 Chromium 版本中挑选。 */
export function pickBrowserKernel(options: readonly KernelChoice[], random = Math.random): string | undefined {
  const chromium = options.filter(({ milestone }) => !isFirefoxKernel(milestone))
  const enabled = chromium.filter(({ available }) => available)
  const pool = enabled.length ? enabled : chromium.filter(({ installed }) => installed)
  return pool[Math.floor(random() * pool.length)]?.milestone
}

/** 配置管理优先使用已安装的内核，未安装时交给用户下载。 */
export function pickInstalledBrowserKernel(options: readonly KernelChoice[], random = Math.random): string | undefined {
  const installed = options.filter(({ installed }) => installed)
  return pickBrowserKernel(installed, random)
    ?? installed.find(({ milestone }) => isFirefoxKernel(milestone))?.milestone
    ?? pickBrowserKernel(options, random)
    ?? options.find(({ milestone, available }) => available && isFirefoxKernel(milestone))?.milestone
}

/** 这台电脑对应的发行平台；没有对应构建的系统返回 `undefined`。 */
export function browserKernelPlatformOf(platform: string, arch: string): BrowserKernelPlatform | undefined {
  const id = `${platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : platform}-${arch}`
  return browserKernelPlatforms.find((candidate) => candidate === id)
}

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/)
const chromiumSchema = z.string().regex(/^\d+\.0\.\d+\.\d+$/)

/** 清单里一个平台的条目。 */
export const browserKernelManifestEntrySchema = z.object({
  file: z.string().max(80),
  size: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  sha256: sha256Schema,
  /** 相对解压目录的程序路径，用 `/` 分隔。 */
  executable: z.string().max(200),
  updated: z.string().max(40).optional(),
})

export const browserKernelIdentityFields = {
  milestone: browserKernelMilestoneSchema,
  engine: z.enum(['chromium', 'gecko']),
  version: z.string().max(50),
}

type Identity = z.infer<z.ZodObject<typeof browserKernelIdentityFields>>
export function checkBrowserKernelIdentity(value: Identity, context: z.RefinementCtx) {
  const gecko = value.engine === 'gecko'
  if (!(gecko ? /^\d{2,4}\.0(?:\.\d+)?$/.test(value.version) : chromiumSchema.safeParse(value.version).success) ||
    (gecko ? 'f' : 'm') + value.version.split('.')[0] !== value.milestone)
    context.addIssue({ code: 'custom', path: ['version'], message: '内核类型、大版本与详细版本不一致' })
}
export const browserKernelIdentitySchema = z.object(browserKernelIdentityFields).superRefine(checkBrowserKernelIdentity)

const platforms = z.record(z.string(), browserKernelManifestEntrySchema)
/** Chromium 发布清单沿用 chromium 字段，Firefox 直接提供内核类型和完整版本。 */
export const browserKernelManifestSchema = z.union([
  z.object({ milestone: z.string().regex(/^m\d{2,4}$/), chromium: chromiumSchema, platforms })
    .transform(({ chromium, ...data }) => ({ ...data, engine: 'chromium' as const, version: chromium })),
  z.object({ ...browserKernelIdentityFields, engine: z.literal('gecko'), platforms }).superRefine(checkBrowserKernelIdentity),
])
export type BrowserKernelManifest = z.infer<typeof browserKernelManifestSchema>

/** Gecko 构建号以 f 开头，避免和相同大版本的 Chromium 共用更新或清理目录。 */
export const browserKernelBuildSchema = z.string().max(80).regex(/^(?:\d+\.0\.\d+\.\d+|f\d{2,4}\.0(?:\.\d+)?)-[A-Za-z0-9][A-Za-z0-9.+-]*$/, '构建号格式不正确')

export const browserKernelBuildFields = {
  ...browserKernelIdentityFields,
  build: browserKernelBuildSchema,
  platform: browserKernelPlatformSchema,
  file: z.string().max(80),
  size: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  sha256: sha256Schema,
  /** 相对解压目录的程序路径，用 `/` 分隔。 */
  executable: z.string().max(200),
}

type KernelFields = Pick<z.infer<z.ZodObject<typeof browserKernelBuildFields>>, 'milestone' | 'build' | 'platform' | 'engine' | 'version' | 'file' | 'executable'>
/** 字段之间必须互相一致：安装器会按这些字段解压并启动程序，路径不能越出解压目录。 */
export function checkBrowserKernel(value: KernelFields, context: z.RefinementCtx) {
  const issue = (path: string, message: string) => context.addIssue({ code: 'custom', path: [path], message })
  if (value.file !== `solibrowser-${value.platform}.zip`) issue('file', '文件名与平台不一致')
  checkBrowserKernelIdentity(value, context)
  if (!value.build.startsWith((value.engine === 'gecko' ? 'f' : '') + value.version + '-'))
    issue('build', '构建号与内核版本不一致')
  if (value.engine === 'gecko' && (value.platform !== 'mac-arm64' ||
    value.executable !== 'solibrowser-mac-arm64/SoliBrowser.app/Contents/MacOS/firefox'))
    issue('executable', 'Firefox 发布平台或程序路径不正确')
  const parts = value.executable.split('/')
  if (parts[0] !== `solibrowser-${value.platform}` || parts.length < 2 || parts.some((part) => part === '' || part === '.' || part === '..' || part.includes('\\')))
    issue('executable', '程序路径必须在平台目录之内')
}

export const browserKernelBuildInfoSchema = z.strictObject(browserKernelBuildFields).superRefine(checkBrowserKernel)
export type BrowserKernelBuild = z.infer<typeof browserKernelBuildInfoSchema>

/**
 * 清单里这个平台的构建；清单不是这个里程碑的、没有这个平台、或者字段互相矛盾时返回 `undefined`（平台缺失）或抛错（清单损坏）。
 */
export function browserKernelBuildOf(manifest: BrowserKernelManifest, milestone: string, platform: BrowserKernelPlatform): BrowserKernelBuild | undefined {
  if (manifest.milestone !== milestone) throw new Error('清单不是这个里程碑的')
  const entry = manifest.platforms[platform]
  if (!entry) return undefined
  return browserKernelBuildInfoSchema.parse({
    milestone,
    build: `${manifest.engine === 'gecko' ? 'f' : ''}${manifest.version}-${entry.sha256.slice(0, 12)}`,
    platform,
    engine: manifest.engine,
    version: manifest.version,
    file: entry.file,
    size: entry.size,
    sha256: entry.sha256,
    executable: entry.executable,
  })
}

// 每个内核版本使用独立的预发布标签，避免影响桌面端的 releases/latest。
export function browserKernelReleaseUrl(identity: Identity) {
  const { milestone, version } = browserKernelIdentitySchema.parse(identity)
  return `${githubReleases}/download/browser-${milestone}-${version}`
}
