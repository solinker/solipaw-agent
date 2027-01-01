import { z } from 'zod'
import {
  fingerprintConfigSchema,
  fingerprintLaunchArgsSchema,
  fingerprintProxyExitRecordSchema,
  fingerprintProxyExitKey,
  fingerprintProxyServerSchema,
  fingerprintRegionFieldSchema,
  type FingerprintCatalog,
  type FingerprintProxyExit,
  type FingerprintProxyExitRecord,
} from './fingerprint.js'
import { fingerprintCookieChangeSchema, fingerprintCookieJarSchema } from './fingerprint-cookies.js'
import { browserKernelMilestoneSchema, isFirefoxKernel, type KernelFamily } from './browser-kernel-release.js'
import { proxyPoolRefSchema, proxyPoolRefViewSchema } from './proxy-pool.js'

const label = z.string().trim().min(1).max(100)

/**
 * 配置的同步项（`docs/fingerprint-sync-design.md`）：浏览器关掉时上传、打开时下载，换电脑登录状态还在。
 * `cookies` 所有网站的 Cookie；`localStorage` 网站本地存储；`extensions` 扩展自己的数据（`chrome.storage`、
 * 扩展的 IndexedDB 和状态，按 Chrome 扩展 ID 存，扩展文件本身另按账号存）；`history` 历史记录（含地址栏联想、常用网站）；
 * `session` 上次打开的标签页（是否自动恢复由启动设置决定）；`bookmarks` 书签和文件夹。
 */
export const fingerprintSyncItems = ['cookies', 'localStorage', 'bookmarks', 'extensions', 'history', 'session', 'preferences'] as const
export const fingerprintSyncItemSchema = z.enum(fingerprintSyncItems)
export type FingerprintSyncItem = z.infer<typeof fingerprintSyncItemSchema>
export const fingerprintSyncSelectionSchema = z.array(fingerprintSyncItemSchema)
  .max(fingerprintSyncItems.length)
  .refine((items) => new Set(items).size === items.length, '同步项不能重复')

/** 云端已保存的整包仍需准确显示其内容。历史标签不能作为新配置或上传的选项。 */
export const fingerprintSnapshotItems = [...fingerprintSyncItems, 'storage', 'indexedDB'] as const
export const fingerprintSnapshotItemSchema = z.enum(fingerprintSnapshotItems)
export type FingerprintSnapshotItem = z.infer<typeof fingerprintSnapshotItemSchema>
export function snapshotContents(items: readonly FingerprintSnapshotItem[]) {
  return items.flatMap((item) => item === 'storage' ? ['localStorage', 'indexedDB'] as const : [item])
}

export const newFingerprintSync: readonly FingerprintSyncItem[] = ['cookies', 'bookmarks']
/** 没设置过时同步的项：Cookie、网站本地存储和扩展数据，登录状态（含钱包、密码管理这类扩展里的）基本靠它们。 */
export const fingerprintDefaultSync: readonly FingerprintSyncItem[] = ['cookies', 'localStorage', 'extensions']
/** “打开指定网页”最多几个网址。 */
export const MAX_FINGERPRINT_STARTUP_URLS = 20
const startupUrlSchema = z
  .url({ protocol: /^https?$/, error: '请填写 http:// 或 https:// 开头的网址' })
  .max(2048, '网址过长')
export const fingerprintRestoreSchema = z.strictObject({
  mode: z.literal('restore'),
  /** 仅 Firefox：按需加载未选中的普通标签页。省略时沿用 SoliPaw 原有的立即恢复。 */
  firefoxRestoreOnDemand: z.boolean().optional(),
})
/** 打开时显示新标签页、由内核恢复本机会话，或打开指定网页。任务自己打开网页。 */
export const fingerprintStartupSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('blank') }),
  fingerprintRestoreSchema,
  z.strictObject({
    mode: z.literal('urls'),
    urls: z
      .array(startupUrlSchema)
      .min(1, '请至少填一个网址')
      .max(MAX_FINGERPRINT_STARTUP_URLS, `最多 ${MAX_FINGERPRINT_STARTUP_URLS} 个网址`),
  }),
])
export type FingerprintStartup = z.infer<typeof fingerprintStartupSchema>
/** 一个配置最多装几个扩展。 */
export const MAX_FINGERPRINT_EXTENSIONS = 20
/** Chrome 扩展 ID：打包公钥 SHA-256 的前 16 字节，每 4 位写成 a–p。 */
export const chromeExtensionIdSchema = z.string().regex(/^[a-p]{32}$/)
/**
 * 配置装的一个扩展（docs/fingerprint-extensions.md）：包按账号存在服务器，各电脑的扩展库（`<数据目录>/extensions/<id>/`）
 * 是缓存，配置只记引用。`id` 是解开后内容的摘要，一个版本一个；`chromeId` 是 Chrome 扩展 ID，由写进 manifest 的 `key`
 * 决定，同一个扩展的各个版本、在各台电脑上都一样（扩展自己的数据、授权都认它）。名称、版本取自 manifest.json，只用于显示。
 */
export const fingerprintExtensionSchema = z.strictObject({
  id: z.string().regex(/^[a-f0-9]{32}$/),
  chromeId: chromeExtensionIdSchema,
  name: z.string().trim().min(1).max(200),
  version: z.string().trim().min(1).max(50),
})
export type FingerprintExtension = z.infer<typeof fingerprintExtensionSchema>
export const fingerprintExtensionsSchema = z
  .array(fingerprintExtensionSchema)
  .max(MAX_FINGERPRINT_EXTENSIONS, `最多添加 ${MAX_FINGERPRINT_EXTENSIONS} 个扩展`)
  .refine((items) => new Set(items.map((item) => item.id)).size === items.length, '扩展不能重复')
  .refine((items) => new Set(items.map((item) => item.chromeId)).size === items.length, '同一个扩展只能装一个版本')

/**
 * 把新添加的扩展并进配置的列表：同一个扩展（`chromeId` 相同）换成新的那一份、位置不变（升级），其余追加到末尾，
 * 最多 `MAX_FINGERPRINT_EXTENSIONS` 个。`dropped` 是放不下的个数。
 */
export function mergeFingerprintExtensions(current: readonly FingerprintExtension[], added: readonly FingerprintExtension[]) {
  const incoming = new Map<string, FingerprintExtension>()
  for (const item of added) incoming.set(item.chromeId, item)
  const merged = current.map((item) => incoming.get(item.chromeId) ?? item)
  const fresh = [...incoming.values()].filter((item) => !current.some((existing) => existing.chromeId === item.chromeId))
  const room = Math.max(0, MAX_FINGERPRINT_EXTENSIONS - merged.length)
  return { extensions: [...merged, ...fresh.slice(0, room)], dropped: Math.max(0, fresh.length - room) }
}
function restoreProblem(kernel: string | undefined, startup: FingerprintStartup | undefined) {
  if (!isFirefoxKernel(kernel) && startup?.mode === 'restore' && startup.firefoxRestoreOnDemand !== undefined)
    return '仅 Firefox 支持按需恢复标签页'
  return undefined
}

export const fingerprintProfileSchema = z.strictObject({
  id: z.uuid(),
  revision: z.number().int().positive(),
  name: label,
  remark: z.string().trim().max(500).optional(),
  /** 跟随出口 IP 的字段；其余地区字段取 `config` 里的值。 */
  ipMatch: z.array(fingerprintRegionFieldSchema).optional(),
  /** 内核配置之外的启动参数，不写进 `env.json`。 */
  launchArgs: fingerprintLaunchArgsSchema.optional(),
  /** 已保存的标识保留到用户切换内核，未指定时使用 CHROMIUM_KERNEL。 */
  kernel: browserKernelMilestoneSchema.optional(),
  /** 同步哪些数据（`fingerprintSyncItems`）；省略时 Chromium 使用 `fingerprintDefaultSync`，Firefox 只保留本地数据，空数组是都不同步。 */
  sync: fingerprintSyncSelectionSchema.optional(),
  /** 粘贴进来的 Cookie 的引用，内容在 core 的加密参数库里；由 core 维护，保存时页面传来的值不用。 */
  cookies: fingerprintCookieJarSchema.optional(),
  /** 打开时显示什么（`fingerprintStartupSchema`）；省略时见 `fingerprintStartupOf`。 */
  startup: fingerprintStartupSchema.optional(),
  /** 启动时加载的扩展（`fingerprintExtensionSchema`）；省略时不装。 */
  extensions: fingerprintExtensionsSchema.optional(),
  /** 代理来自代理配置（docs/proxy-pool-design.md）：启动时 core 换成那个代理（或分组里挑出的）填进 `config.proxy`。 */
  proxyPool: proxyPoolRefSchema.optional(),
  config: fingerprintConfigSchema,
}).superRefine((profile, ctx) => {
  const problem = restoreProblem(profile.kernel, profile.startup)
  if (problem) ctx.addIssue({ code: 'custom', path: ['startup', 'firefoxRestoreOnDemand'], message: problem })
  const { proxy, webrtc } = profile.config
  if (profile.proxyPool && proxy)
    ctx.addIssue({ code: 'custom', path: ['proxyPool'], message: '代理配置和手动填写的代理只能选一个' })
  if ((webrtc?.mode === 'masked' || webrtc?.mode === 'proxy_udp') && !proxy && !profile.proxyPool)
    ctx.addIssue({ code: 'custom', path: ['config', 'webrtc', 'mode'], message: 'WebRTC 替换和代理 UDP 需要先配置代理' })
})
export type FingerprintProfile = z.infer<typeof fingerprintProfileSchema>
/**
 * 保存、启动前校验。旧 Firefox 记录可能带有 Chromium 设置，读取时仍允许展示，等用户确认移除。
 * 启动也可能直接收到未经过解析的绑定。
 */
export function fingerprintStartupProblem(profile: Pick<FingerprintProfile, 'kernel' | 'startup' | 'sync' | 'launchArgs' | 'extensions'>) {
  if (!isFirefoxKernel(profile.kernel)) return restoreProblem(profile.kernel, profile.startup)
  if (profile.sync?.length) return 'Firefox 只支持本地会话，请关闭 Chromium 配置数据同步'
  if (profile.extensions?.length || profile.launchArgs?.length) return 'Firefox 不支持 Chromium 扩展或附加启动参数'
  return undefined
}

export const fingerprintProfileWriteSchema = fingerprintProfileSchema.superRefine((profile, ctx) => {
  const problem = fingerprintStartupProblem(profile)
  if (problem) ctx.addIssue({ code: 'custom', path: ['kernel'], message: problem })
})
/** 这个配置同步的项。 */
export const fingerprintSyncOf = (profile: { kernel?: string | undefined; sync?: readonly FingerprintSyncItem[] | undefined }): readonly FingerprintSyncItem[] =>
  profile.sync ?? (isFirefoxKernel(profile.kernel) ? [] : fingerprintDefaultSync)
/**
 * 这个配置打开时显示什么。没设置过时是继续上次：恢复的标签页在这台电脑的数据目录里，换电脑要同步“标签页”才接着上次。
 */
export const fingerprintStartupOf = (
  profile: { startup?: FingerprintStartup | undefined; sync?: readonly FingerprintSyncItem[] | undefined }
): FingerprintStartup => profile.startup ?? { mode: 'restore' }
/**
 * 页面里按它记一个配置的出口：手动填的代理按地址加账号（`fingerprintProxyExitKey`，同一代理的配置共用）；代理配置里的代理按
 * `pool:<id>`（池里改了地址也跟着走）；代理配置分组启动时才确定用哪个，没有。
 */
export function profileExitKey(profile: Pick<FingerprintProfile, 'proxyPool' | 'config'>): string | null {
  const pool = profile.proxyPool
  if (pool) return pool.kind === 'proxy' ? `pool:${pool.id}` : null
  return fingerprintProxyExitKey(profile.config.proxy)
}
/**
 * 配置管理里保存的配置：必须写明声称的系统（`config.os`），在哪台电脑、哪个内核上打开都是这个系统。
 * 对话里绑定的指纹沿用 `fingerprintProfileSchema`：默认指纹只有种子，按这台电脑展开。
 */
export const fingerprintSavedProfileSchema = fingerprintProfileSchema.superRefine((profile, ctx) => {
  if (!profile.config.os) ctx.addIssue({ code: 'custom', path: ['config', 'os'], message: '请选择系统' })
})
/**
 * 配置管理里的一条（`docs/fingerprint-storage-design.md`）：配置本身，加序号（同一账号按创建顺序递增，删除后不复用）
 * 和上次查到的出口（同一代理地址和账号共用一条，没查过时为 null）。
 */
export const fingerprintRecordSchema = z.strictObject({
  profile: fingerprintSavedProfileSchema,
  serial: z.number().int().positive(),
  exit: fingerprintProxyExitRecordSchema.nullable(),
  /** 引用代理配置时，引用的是哪个代理或分组；分组的出口启动时才确定，`exit` 为 null。 */
  proxyPool: proxyPoolRefViewSchema.optional(),
  /** 毫秒时间戳。 */
  createdAt: z.number().int(),
  /** 最近一次在配置管理里（或本机接口）打开它的浏览器，毫秒时间戳；没打开过时为 null。 */
  openedAt: z.number().int().nullable(),
  /** 最近一次已提交快照的元数据。尚未上传过时没有这一项。 */
  snapshot: z.strictObject({ revision: z.number().int().positive(), size: z.number().int().positive(), updatedAt: z.number().int(), items: z.array(fingerprintSnapshotItemSchema) }).optional(),
})
export type FingerprintRecord = z.infer<typeof fingerprintRecordSchema>
/** 下拉框和内核分组用的配置摘要。 */
export const fingerprintOptionSchema = z.strictObject({
  id: z.uuid(),
  serial: z.number().int().positive(),
  name: z.string(),
  /** 配置的内核；省略的是没写内核的旧配置（`profileKernelOf`）。 */
  kernel: browserKernelMilestoneSchema.optional(),
})
export type FingerprintOption = z.infer<typeof fingerprintOptionSchema>
/** 配置数据目录里可以单独清空的数据（配置管理的“缓存数据”）。 */
export const fingerprintCacheTypes = ['cookies', 'localStorage', 'indexedDB', 'cache', 'history', 'extensions'] as const
export type FingerprintCacheType = (typeof fingerprintCacheTypes)[number]
export const fingerprintCacheTypeSchema = z.enum(fingerprintCacheTypes)
/** 一类数据在这台电脑上占的空间和最近改动的时间（毫秒时间戳）；没有时 `bytes` 为 0、`updatedAt` 为 null。 */
export interface FingerprintCacheUsage {
  type: FingerprintCacheType
  bytes: number
  updatedAt: number | null
}
export const FINGERPRINT_PAGE_SIZES = [10, 20, 50] as const
export type FingerprintPageSize = (typeof FINGERPRINT_PAGE_SIZES)[number]
export const fingerprintPageSizeSchema = z.union([z.literal(10), z.literal(20), z.literal(50)])
export const fingerprintPageInputShape = {
  page: z.number().int().min(1).max(10000).default(1),
  pageSize: fingerprintPageSizeSchema.default(20),
  /** 匹配名称、备注、代理地址和出口 IP，不分大小写。 */
  query: z.string().trim().max(200).optional(),
}
export interface FingerprintPage {
  items: FingerprintRecord[]
  total: number
}
export const browserSettingsCommandSchema = z.discriminatedUnion('action', [
  /** 返回配置名字和序号。 */
  z.strictObject({ action: z.literal('list') }),
  /** 配置管理的一页（`page`），按序号从小到大。 */
  z.strictObject({ action: z.literal('page'), ...fingerprintPageInputShape }),
  /** 一个配置的完整内容（`fingerprint`）；已删除或不存在时报错。 */
  z.strictObject({ action: z.literal('getFingerprint'), id: z.uuid() }),
  /** 省略 `milestone` 时是没写内核的旧配置（`CHROMIUM_KERNEL`）的能力和设备目录。 */
  z.strictObject({ action: z.literal('catalog'), milestone: browserKernelMilestoneSchema.optional() }),
  /** 编辑指纹时可选的内核版本。 */
  z.strictObject({ action: z.literal('kernels') }),
  z.strictObject({
    action: z.literal('saveFingerprint'),
    /** 换机时在本机沿用当前配置的网站数据，只能由桌面端根据已保存的版本确定来源。 */
    preserveSession: z.literal(true).optional(),
    profile: fingerprintSavedProfileSchema,
    /** 新的代理密码；省略时沿用 `config.proxy.credentialId`。 */
    proxyPassword: z.string().min(1).max(255).optional(),
    /** 对 Cookie 的改动（替换、合并或清空）；省略时不改。 */
    cookies: fingerprintCookieChangeSchema.optional(),
  }),
  /** 按 `saveFingerprint` 保存前的校验查一遍，什么都不保存；不成立时报错。 */
  z.strictObject({
    action: z.literal('validateFingerprint'),
    profile: fingerprintSavedProfileSchema,
    proxyPassword: z.string().min(1).max(255).optional(),
    /** true：完整校验（代理和它的密码，再用内核按规则校验）；false：只查代理在不在、有没有密码，不启动内核。 */
    kernel: z.boolean(),
  }),
  z.strictObject({
    action: z.literal('checkProxy'),
    /** 省略时查这台电脑自己的出口。 */
    server: fingerprintProxyServerSchema.optional(),
    username: z.string().min(1).max(255).optional(),
    password: z.string().min(1).max(255).optional(),
    credentialId: z.uuid().optional(),
    /** 编辑已有配置时它的 id：本机没缓存 `credentialId` 的密码时向服务器取。 */
    fingerprintId: z.uuid().optional(),
    /** 查代理配置里的代理（分组时先挑出能连的那个）；给了它就不用 `server` 等。 */
    pool: proxyPoolRefSchema.optional(),
  }),
  z.strictObject({ action: z.literal('clearFingerprintSnapshot'), id: z.uuid(), revision: z.number().int().positive() }),
  z.strictObject({ action: z.literal('deleteFingerprint'), id: z.uuid() }),
  /** 复制一个配置（名字后加“副本”，代理密码和 Cookie 一起复制），结果在 `fingerprint`。 */
  z.strictObject({ action: z.literal('copyFingerprint'), id: z.uuid(), name: z.string().trim().min(1).max(100) }),
])
export type BrowserSettingsCommand = z.infer<typeof browserSettingsCommandSchema>

/** 本机同步记录只包含时间和枚举，不携带浏览器内容、路径或原始异常。 */
export const fingerprintSyncEventSchema = z.union([
  z.strictObject({
    at: z.number().int().nonnegative(),
    kind: z.enum(['uploaded', 'restored', 'cleared', 'checked']),
    reason: z.null(),
  }),
  z.strictObject({
    at: z.number().int().nonnegative(),
    kind: z.enum(['pending', 'failed']),
    reason: z.enum(['network', 'conflict', 'busy', 'kernel', 'size', 'invalid', 'local', 'unknown']),
  }),
])
export type FingerprintSyncEvent = z.infer<typeof fingerprintSyncEventSchema>

/** 一个可选的内核版本：后台能提供的，加上这台电脑已经安装的（后台停用后照样能用）。 */
export interface BrowserKernelOption {
  /** 仅开发版可用的本机程序覆盖。 */
  local?: boolean
  milestone: string
  chromium: string
  firefoxVersion?: string
  /** 后台有这台电脑系统的安装包，可以下载。 */
  available: boolean
  installed: boolean
}
export interface BrowserSettings {
  /** `list`：全部配置的名字和序号，按序号从小到大。 */
  options?: FingerprintOption[]
  /** `page` 的结果。 */
  page?: FingerprintPage
  /** `getFingerprint`、`saveFingerprint` 的结果。 */
  fingerprint?: FingerprintRecord
  /** 仅 getFingerprint 返回当前设备的状态。 */
  localData?: { fromCache: boolean; initialCookiesAvailable: boolean; pendingUpload: boolean }
  /** getFingerprint、clearFingerprintSnapshot 返回本机最近的记录，按时间从新到旧排列。 */
  syncHistory?: FingerprintSyncEvent[]
  catalog?: FingerprintCatalog
  kernels?: BrowserKernelOption[]
  /** 只读到了部分来源的内核版本，仍可使用已确认的选项。 */
  kernelListIncomplete?: boolean
  localKernelFamilies?: KernelFamily[]
  proxyExit?: FingerprintProxyExit
  /** `checkProxy` 记到服务器上的出口（键是 `fingerprintProxyExitKey`）；记不下来（离线）时没有。 */
  recordedExit?: { key: string; exit: FingerprintProxyExitRecord }
}
