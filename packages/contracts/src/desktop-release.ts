import { z } from 'zod'

export const solipawRepository = 'solinker/solipaw'
export const solipawWebsite = 'https://solinker.github.io/solipaw/'
export const githubReleases = `https://github.com/${solipawRepository}/releases`
export const desktopCatalogName = 'desktop.json'

/**
 * `installers`：官网可下载的安装格式，第一个是默认格式。Linux 的 deb 给 Ubuntu / Debian 用
 * （不依赖 libfuse2，安装时带 AppArmor 配置），AppImage 适用于其他发行版。
 */
export const desktopReleaseTargets = [
  { id: 'darwin-arm64', platform: 'darwin', arch: 'arm64', manifest: 'latest-mac.yml', installers: ['.dmg'] },
  { id: 'darwin-x64', platform: 'darwin', arch: 'x64', manifest: 'latest-mac.yml', installers: ['.dmg'] },
  { id: 'win32-x64', platform: 'win32', arch: 'x64', manifest: 'latest.yml', installers: ['.exe'] },
  { id: 'linux-x64', platform: 'linux', arch: 'x64', manifest: 'latest-linux.yml', installers: ['.AppImage', '.deb'] },
] as const

export type DesktopReleaseTarget = (typeof desktopReleaseTargets)[number]
export type DesktopReleaseTargetId = DesktopReleaseTarget['id']

export const desktopReleaseVersionSchema = z.string().max(64)
  .regex(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/, '需要精确的稳定版本号')
  .refine((value) => value.split('.').every((part) => Number.isSafeInteger(Number(part))), '版本号超出安全范围')

/** 比较两个精确版本号（`desktopReleaseVersionSchema`）：左边高为 1，低为 -1，相同为 0。 */
export function compareReleaseVersions(left: string, right: string): number {
  const a = left.split('.').map(BigInt)
  const b = right.split('.').map(BigInt)
  for (let index = 0; index < 3; index++) {
    if (a[index] !== b[index]) return a[index]! > b[index]! ? 1 : -1
  }
  return 0
}

export const desktopPolicyPath = '/api/desktop/policy'
/** Public, device-specific policy. No download URLs or rollout membership are persisted. */
export const desktopPolicySchema = z.strictObject({
  minimumVersion: desktopReleaseVersionSchema.nullable(),
  minimumContract: z.number().int().positive(),
  offeredVersion: desktopReleaseVersionSchema.nullable(),
})
export type DesktopPolicy = z.infer<typeof desktopPolicySchema>

export function requiresDesktopUpdate(version: string, contract: number, policy: Pick<DesktopPolicy, 'minimumVersion' | 'minimumContract'>) {
  return contract < policy.minimumContract || Boolean(policy.minimumVersion && compareReleaseVersions(version, policy.minimumVersion) < 0)
}

export const desktopReleaseSigningSchema = z.enum(['signed', 'unsigned', 'adhoc'])
export type DesktopReleaseSigning = z.infer<typeof desktopReleaseSigningSchema>
const targetIdSchema = z.enum(desktopReleaseTargets.map((target) => target.id))
const fileNameSchema = z.string().min(1).max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, '需要安全的文件名')
  .refine((name) => !name.includes('..') && !/[. ]$/.test(name), '文件名不能包含路径或末尾空格')
const byteSizeSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const sha256Schema = z.string().length(64).regex(/^[a-f0-9]{64}$/)
const sha512Schema = z.string().length(88).regex(/^[A-Za-z0-9+/]{85}[AQgw]==$/)

function binaryExtensions(targetId: DesktopReleaseTargetId): readonly string[] {
  return targetId.startsWith('darwin-') ? ['.dmg', '.zip'] : targetId === 'linux-x64' ? ['.AppImage', '.deb'] : ['.exe']
}

/**
 * AppImage 把 blockmap 嵌在文件末尾（更新元数据里的 blockMapSize）；deb 由 electron-updater 整包下载、
 * 交给 dpkg 安装，不生成 blockmap。两者都没有单独的 .blockmap 文件。
 */
export function desktopReleaseHasSeparateBlockmap(name: string): boolean {
  return !name.endsWith('.AppImage') && !name.endsWith('.deb')
}

/** 每个平台允许的签名方式：macOS 可用 ad-hoc，Windows 可不签名，Linux 安装包不签名。 */
export const desktopReleaseSigningByPlatform = {
  darwin: ['signed', 'adhoc'],
  win32: ['signed', 'unsigned'],
  linux: ['unsigned'],
} as const satisfies Record<DesktopReleaseTarget['platform'], readonly DesktopReleaseSigning[]>

export function desktopReleaseTag(version: string) {
  return `desktop-v${desktopReleaseVersionSchema.parse(version)}`
}

/** GitHub Release 的附件共享一个目录。Linux 两种包的架构名称由 electron-builder 决定。 */
export function desktopArtifactName(version: string, id: DesktopReleaseTargetId, extension: string) {
  const target = desktopReleaseTargets.find((item) => item.id === id)
  if (!target || !binaryExtensions(id).includes(extension)) throw new Error('不支持的安装包格式')
  const arch = extension === '.deb' ? 'amd64' : extension === '.AppImage' ? 'x86_64' : target.arch
  return `Solipaw-${desktopReleaseVersionSchema.parse(version)}-${arch}${extension}`
}

export function desktopAssetUrl(version: string, name: string) {
  return `${githubReleases}/download/${desktopReleaseTag(version)}/${fileNameSchema.parse(name)}`
}

export function desktopInstallerUrl(version: string, target: DesktopReleaseTarget) {
  return desktopAssetUrl(version, desktopArtifactName(version, target.id, target.installers[0]))
}

const updateFileSchema = z.strictObject({
  url: fileNameSchema,
  sha512: sha512Schema,
  size: byteSizeSchema,
  blockMapSize: byteSizeSchema.optional(),
  isAdminRightsRequired: z.boolean().optional(),
}).refine((file) => file.blockMapSize === undefined || file.blockMapSize < file.size, {
  message: '内嵌 blockmap 必须小于更新文件', path: ['blockMapSize'],
})

const updateSchema = z.strictObject({
  files: z.array(updateFileSchema).min(1).max(4),
  path: fileNameSchema,
  sha512: sha512Schema,
  releaseDate: z.string().max(64).datetime({ offset: true }).optional(),
  releaseName: z.string().max(500).nullable().optional(),
  releaseNotes: z.union([
    z.string().max(32_000),
    z.array(z.strictObject({
      version: z.string().min(1).max(64),
      note: z.string().max(32_000).nullable(),
    })).max(32),
  ]).nullable().optional(),
  stagingPercentage: z.number().min(0).max(100).optional(),
  minimumSystemVersion: z.string().min(1).max(100).optional(),
})

const targetSchema = z.strictObject({
  id: targetIdSchema,
  signing: desktopReleaseSigningSchema,
  files: z.array(z.strictObject({
    name: fileNameSchema,
    size: byteSizeSchema,
    sha256: sha256Schema,
    sha512: sha512Schema,
  })).min(1).max(8),
  update: updateSchema,
})

/** Uploading this immutable catalog activates exactly its complete, validated targets. */
export const desktopReleaseManifestSchema = z.strictObject({
  schemaVersion: z.literal(2),
  version: desktopReleaseVersionSchema,
  targets: z.array(targetSchema).min(1).max(desktopReleaseTargets.length),
}).superRefine((catalog, context) => {
  if (!desktopReleaseVersionSchema.safeParse(catalog.version).success) return
  const targetIds = new Set<string>()
  for (const [targetIndex, target] of catalog.targets.entries()) {
    const path = ['targets', targetIndex] as const
    const issue = (message: string, field: 'files' | 'update' | 'id' | 'signing' = 'files') => {
      context.addIssue({ code: 'custom', path: [...path, field], message })
    }
    const platform = desktopReleaseTargets.find(({ id }) => id === target.id)!.platform
    if (!(desktopReleaseSigningByPlatform[platform] as readonly string[]).includes(target.signing))
      issue('签名方式与平台不匹配（macOS：signed、adhoc；Windows：signed、unsigned；Linux：unsigned）', 'signing')
    if (targetIds.has(target.id)) issue('发行平台不能重复', 'id')
    targetIds.add(target.id)
    const files = new Map(target.files.map((file) => [file.name, file]))
    if (files.size !== target.files.length) issue('发行文件不能重复')
    const expectedNames = new Set<string>()
    const extensions = binaryExtensions(target.id)
    for (const file of target.update.files) {
      if (expectedNames.has(file.url)) issue('更新文件不能重复', 'update')
      expectedNames.add(file.url)
      if (desktopReleaseHasSeparateBlockmap(file.url)) expectedNames.add(`${file.url}.blockmap`)
      if (!extensions.some((extension) => file.url === desktopArtifactName(catalog.version, target.id, extension)))
        issue('更新文件格式与平台不匹配', 'update')
      const artifact = files.get(file.url)
      if (!artifact || artifact.size !== file.size || artifact.sha512 !== file.sha512)
        issue('更新文件大小与摘要必须和发行文件一致', 'update')
    }
    for (const extension of extensions) {
      if (!target.update.files.some((file) => file.url.endsWith(extension)))
        issue(`缺少 ${extension} 安装文件`, 'update')
    }
    if (expectedNames.size !== files.size || [...expectedNames].some((name) => !files.has(name)))
      issue('发行文件必须恰好包含更新文件及其 blockmap')
    const primary = target.update.files.find((file) => file.url === target.update.path)
    if (!primary || target.update.sha512 !== primary.sha512)
      issue('主更新文件与摘要不匹配', 'update')
  }
})

export type DesktopReleaseManifest = z.infer<typeof desktopReleaseManifestSchema>

/**
 * 设备的更新 ID：electron-updater 存在 userData/.updaterId，每次检查更新作为 `x-user-staging-id` 发送，
 * 服务器按它分灰度组。形状与 electron-updater 的 `UUID.check` 一致，
 * 不看版本位：它认可的文件这里也必须认可，否则同一台设备会有两个 ID。
 */
export const desktopUpdateIdSchema = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, '需要更新 ID')
export const desktopUpdateIdHeader = 'x-user-staging-id'

/** 客户端检查、下载或安装更新失败时上报一次；服务器只写进已登记、更新 ID 相同的设备。 */
export const desktopUpdateFailurePath = '/api/desktop/update-failures'
export const desktopUpdateFailureSchema = z.strictObject({
  updateId: desktopUpdateIdSchema,
  phase: z.enum(['check', 'download', 'install']),
  /** 要装的版本；检查阶段失败时还不知道。 */
  version: desktopReleaseVersionSchema.optional(),
  message: z.string().max(2000),
})
export type DesktopUpdateFailure = z.infer<typeof desktopUpdateFailureSchema>
