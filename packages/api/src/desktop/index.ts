import { workspaceContract } from './workspace.js'
import { desktopAuthContract } from './auth.js'
import { modelsContract } from './models.js'
export * from './models.js'
import { chatContract } from './chat.js'
import { pluginsContract } from './plugins.js'
import { externalContract } from './external.js'
import { workflowsContract } from './workflows.js'
export * from './workflows.js'
export * from './plugins.js'
export * from './external.js'
export * from './chat.js'
import { eventIterator, oc } from '@orpc/contract'
import { browserKernelMilestoneSchema, localKernelCommandSchema, browserSettingsCommandSchema, fingerprintCacheTypeSchema, fingerprintExtensionSchema, fingerprintProxyExitSchema, fingerprintProxyServerSchema, proxyPoolQualitySchema, proxyNodeSchema, proxyCheckSettingsSchema, proxyConnectionSchema, nativeProxyTypes, MAX_POOL_SOURCES, proxyPoolRefSchema, MAX_FINGERPRINT_EXTENSIONS, MAX_POOL_PROXIES, googleAuthStateSchema, type BrowserSettings } from '@solipaw/contracts'
import { mirrorSubscribeSchema, mirrorCommandSchema, mirrorStreamEventSchema, mirrorFrameAckSchema, type MirrorControl, type MirrorInputEvent, type MirrorStreamEvent, type MirrorTab, type MirrorCommand } from '@solipaw/browser-mirror'
import { z } from 'zod'
import { sessionUserSchema } from '../server/session.js'
import { fingerprintExtensionRecordSchema } from '../server/fingerprint-extensions.js'
import { fingerprintLeaseListSchema } from '../server/fingerprint-leases.js'
import { syncConflictsContract } from './sync-conflicts.js'
export type { MirrorControl, MirrorInputEvent, MirrorStreamEvent, MirrorTab, MirrorCommand }
export * from './bridge.js'
export * from './sync-conflicts.js'

export const systemInfoSchema = z.strictObject({
  version: z.string(),
  platform: z.enum(['darwin', 'win32', 'linux']),
  arch: z.string(),
  databaseVersion: z.number().int(),
  secretsAvailable: z.boolean(),
  serverOrigin: z.string(),
})

export type SystemInfo = z.infer<typeof systemInfoSchema>

export const storageAreaIds = ['profiles', 'kernels', 'extensions', 'temporary', 'client', 'logs', 'legacy', 'other'] as const

export const storageAreaIdSchema = z.enum(storageAreaIds)

export type StorageAreaId = z.infer<typeof storageAreaIdSchema>

export const storageItemSchema = z.strictObject({
  id: z.string(),
  kind: z.enum(['config', 'unknownBrowser', 'otherAccount', 'entry']),
  name: z.string(),
  bytes: z.number().int().nonnegative(),
  /** 浏览器用户目录里缓存占的（只清缓存能腾出的）。 */
  cacheBytes: z.number().int().nonnegative().optional(),
  /** 最后用到的时间（毫秒）。 */
  at: z.number().nullable(),
  /** 浏览器开着、还在录：删除时跳过（网络记录的等同清空）。 */
  inUse: z.boolean(),
  /** 配置开启了 Cookie 同步，不表示已经成功上传。 */
  synced: z.boolean().optional(),
  /** 最近一次云端快照包含 Cookie 时的上传时间。 */
  cookieSnapshotAt: z.number().int().optional(),
  /** 配置或对话已经不在了（读得到配置库时才判断）。 */
  orphan: z.boolean().optional(),
})

export type StorageItem = z.infer<typeof storageItemSchema>

export const storageAreaSchema = z.strictObject({
  id: storageAreaIdSchema,
  bytes: z.number().int().nonnegative(),
  /** “清理”能腾出多少（内核是旧构建；浏览器用户目录是缓存）。 */
  reclaimable: z.number().int().nonnegative(),
  items: z.array(storageItemSchema).optional(),
})

export type StorageArea = z.infer<typeof storageAreaSchema>

export const storageClearSchema = z.strictObject({
  area: storageAreaIdSchema,
  ids: z.array(z.string().min(1).max(200)).max(2000).optional(),
  mode: z.enum(['cache', 'remove']).optional(),
})

export const storageClearResultSchema = z.strictObject({
  removed: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
})

export const accountUserSchema = sessionUserSchema

export type AccountUser = z.infer<typeof accountUserSchema>

export const accountStateSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('signedIn'), user: accountUserSchema.nullable() }),
  z.strictObject({ status: z.literal('signedOut'), google: googleAuthStateSchema }),
  /** 有已保存的设备凭证但服务器暂时连不上：保留凭证，稍后自动重试。 */
  z.strictObject({ status: z.literal('unavailable'), message: z.string() }),
])

export type AccountState = z.infer<typeof accountStateSchema>

export const browserSettingsSchema = z.custom<BrowserSettings>((value) => typeof value === 'object' && value !== null)

export const fingerprintBrowserActivitySchema = z.strictObject({
  id: z.uuid(),
  phase: z.enum(['starting', 'syncing', 'running', 'closing', 'uploading', 'retry']),
  mirrorName: z.string().optional(),
})

export type FingerprintBrowserActivity = z.infer<typeof fingerprintBrowserActivitySchema>

const kernelRef = browserKernelMilestoneSchema

export const proxyImportParseSchema = z.strictObject({
  items: z.array(z.strictObject({ name: z.string().max(100).optional(), connection: proxyConnectionSchema })),
  invalid: z.array(z.strictObject({ line: z.number().int(), text: z.string(), message: z.string() })),
  duplicates: z.number().int().nonnegative(),
})

export type ProxyImportParseResult = z.infer<typeof proxyImportParseSchema>

const partialSourceSync = {
  updated: z.number().int().nonnegative().optional(),
  missing: z.number().int().nonnegative().optional(),
}

export const proxyCoreStateSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('missing'), version: z.string() }),
  z.strictObject({
    status: z.literal('downloading'),
    version: z.string(),
    received: z.number().int().nonnegative(),
    total: z.number().int().nonnegative().optional(),
  }),
  z.strictObject({ status: z.literal('ready'), version: z.string() }),
  z.strictObject({ status: z.literal('failed'), version: z.string(), error: z.string() }),
])

export type ProxyCoreState = z.infer<typeof proxyCoreStateSchema>

export const browserKernelStateSchema = z.discriminatedUnion('status', [
  z.strictObject({ milestone: kernelRef, status: z.enum(['ready', 'missing']) }),
  z.strictObject({ milestone: kernelRef, status: z.literal('installing'), quiet: z.literal(true).optional() }),
  z.strictObject({
    milestone: kernelRef,
    status: z.literal('downloading'),
    received: z.number().int().min(0),
    total: z.number().int().positive(),
    quiet: z.literal(true).optional(),
  }),
  z.strictObject({ milestone: kernelRef, status: z.literal('failed'), error: z.string().max(400) }),
])

export type BrowserKernelState = z.infer<typeof browserKernelStateSchema>

export const kernelVersionInfoSchema = z.strictObject({
  milestone: kernelRef,
  chromium: z.string(),
  firefoxVersion: z.string().optional(),
  available: z.boolean(),
  /** Can unregister even when the previously selected application has moved. */
  localRegistration: z.literal(true).optional(),
  fileRegistration: z.literal(true).optional(),
  installed: z
    .strictObject({ build: z.string().nullable(), bytes: z.number().int().nonnegative(), managed: z.boolean() })
    .nullable(),
  latest: z.string().nullable(),
  running: z.number().int().nonnegative(),
  /** 最近一次下载或更新失败的原因。 */
  error: z.string().nullable(),
})

export type KernelVersionInfo = z.infer<typeof kernelVersionInfoSchema>

const widevineMode = z.enum(['auto', 'custom', 'off'])

export const kernelOverviewSchema = z.strictObject({
  widevine: z.strictObject({
    supported: z.array(z.string()), mode: widevineMode, arch: z.string(), source: z.string().optional(), version: z.string().optional(),
  }).optional(),
  directory: z.string(),
  bytes: z.number().int().nonnegative(),
  stale: z.strictObject({ count: z.number().int().nonnegative(), bytes: z.number().int().nonnegative() }),
  autoUpdate: z.boolean(),
  checkedAt: z.number().int().nullable(),
  versions: z.array(kernelVersionInfoSchema),
})

export type KernelOverview = z.infer<typeof kernelOverviewSchema>

export const kernelCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.enum(['install', 'update', 'reinstall', 'remove', 'cancel', 'unregisterLocal', 'unregisterFile', 'usePublished']), milestone: browserKernelMilestoneSchema }),
  z.strictObject({ action: z.literal('check') }),
  z.strictObject({ action: z.literal('clean') }),
  z.strictObject({ action: z.literal('reveal'), milestone: kernelRef.optional() }),
  z.strictObject({ action: z.literal('widevine'), mode: widevineMode, directory: z.string().min(1).max(4096).optional() })
    .refine((item) => (item.mode === 'custom') === !!item.directory),
  z.strictObject({ action: z.literal('autoUpdate'), enabled: z.boolean() }),
])

export type KernelCommand = z.infer<typeof kernelCommandSchema>

const kernelConfigSchema = z.strictObject({ id: z.uuid(), serial: z.number().int().positive(), name: z.string() })

export const stagedExtensionSchema = z.strictObject({
  ...fingerprintExtensionSchema.shape,
  source: fingerprintExtensionRecordSchema.shape.source,
  /** 解开后的字节数。 */
  size: z.number().int().nonnegative(),
  icon: fingerprintExtensionRecordSchema.shape.icon,
})

export type StagedExtension = z.infer<typeof stagedExtensionSchema>

export const extensionDownloadProxySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pool'), ref: proxyPoolRefSchema }),
  z.strictObject({
    kind: z.literal('manual'),
    server: fingerprintProxyServerSchema,
    username: z.string().min(1).max(255).optional(),
    password: z.string().min(1).max(255).optional(),
    credentialId: z.uuid().optional(),
    fingerprintId: z.uuid().optional(),
  }),
])

export type ExtensionDownloadProxy = z.infer<typeof extensionDownloadProxySchema>

export const coreContract = {
  workspace: workspaceContract,
  models: modelsContract,
  chat: chatContract,
  plugins: pluginsContract,
  external: externalContract,
  workflows: workflowsContract,
  account: {
    ...desktopAuthContract,
    deviceId: oc.output(z.strictObject({ deviceId: z.string().nullable() })),
    state: oc.output(accountStateSchema),
    /** 在系统浏览器中打开 Google 授权页；完成后由 Core 保存设备会话。 */
    googleStart: oc.output(accountStateSchema),
    googleCancel: oc.output(accountStateSchema),
    /** 桌面窗口里注册账号前调用：返回随注册请求提交的 challenge；邮箱在别处验证后，会话直接发给这台设备。 */
    emailRegistrationStart: oc.output(z.strictObject({ challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })),
  },
  browsers: {
    manage: oc.input(browserSettingsCommandSchema).output(browserSettingsSchema),
    /** 在指纹管理里直接打开指纹的浏览器，由用户自己操作（不经对话）；用这个指纹自己的数据目录。 */
    open: oc.input(z.strictObject({ id: z.uuid() })).output(z.void()),
    close: oc.input(z.strictObject({ id: z.uuid() })).output(z.void()),
    /** 订阅时返回完整状态，之后包括关掉最后一个窗口在内的每次变化都推送最新状态。 */
    activity: oc.output(eventIterator(z.array(fingerprintBrowserActivitySchema))),
    /** 当前桌面端是否可使用中控。旧安装版会返回 false。 */
    mirrorAvailable: oc.output(z.boolean()),
    /** 配置镜像只在本机传输。接管凭据仅对签发它的连接与画面会话有效。 */
    mirrorFrameAck: oc.input(mirrorFrameAckSchema).output(z.void()),
    mirrorPreview: oc.input(mirrorSubscribeSchema).output(eventIterator(mirrorStreamEventSchema)),
    mirrorWatch: oc.input(mirrorSubscribeSchema).output(eventIterator(mirrorStreamEventSchema)),
    mirrorTakeover: oc.input(z.strictObject({ sessionId: z.uuid() })).output(z.strictObject({ takeoverId: z.uuid().nullable() })),
    mirrorCommand: oc.input(mirrorCommandSchema).output(z.strictObject({ ok: z.boolean() })),
    mirrorRelease: oc.input(z.strictObject({ takeoverId: z.uuid() })).output(z.void()),
    /** 订阅建立、设备通道连接状态变化或当前页的配置占用变化时，通知页面重新查询占用。 */
    leaseChanges: oc.input(fingerprintLeaseListSchema).output(eventIterator(z.strictObject({ connected: z.boolean() }))),
    /** 配置自己的数据目录（直接打开用的）里各类数据的大小和更新时间，顺序同 `fingerprintCacheTypes`。 */
    cacheUsage: oc.input(z.strictObject({ id: z.uuid() })).output(z.array(z.strictObject({
      type: fingerprintCacheTypeSchema, bytes: z.number().int().nonnegative(), updatedAt: z.number().int().nullable(),
    }))),
    /** 清空其中一类，启动、运行或关闭期间拒绝。清空 Cookie 保留初始版本记录。 */
    clearCache: oc.input(z.strictObject({ id: z.uuid(), type: fingerprintCacheTypeSchema })).output(z.void()),
    /**
     * 把本机的扩展（.crx 文件或含 manifest.json 的文件夹）复制进扩展库，返回给配置引用的条目（`fingerprintExtensionSchema`）。
     * 逐个处理：读不了的写进 `failed`，不影响其余的。已在库里的同一份内容不再复制。
     */
    importExtensions: oc
      .input(z.strictObject({ paths: z.array(z.string().min(1).max(4096)).min(1).max(MAX_FINGERPRINT_EXTENSIONS) }))
      .output(z.strictObject({
        added: z.array(fingerprintExtensionSchema),
        failed: z.array(z.strictObject({ path: z.string(), message: z.string() })),
      })),
    /**
     * 添加扩展的第一步（docs/fingerprint-extensions.md#添加）：解析本机的 .crx、.zip 或含 manifest.json 的文件夹，放进扩展库，
     * 还不上传；返回给添加弹窗列出来（名称、版本、Chrome 扩展 ID、图标、大小）。逐个处理，读不了的写进 `failed`。
     */
    stageExtensions: oc
      .input(z.strictObject({ paths: z.array(z.string().min(1).max(4096)).min(1).max(MAX_FINGERPRINT_EXTENSIONS) }))
      .output(z.strictObject({
        staged: z.array(stagedExtensionSchema),
        failed: z.array(z.strictObject({ path: z.string(), message: z.string() })),
      })),
    /**
     * 从 Chrome 应用商店下载并解析（还不上传）。`url` 是扩展页面链接或扩展 ID；`proxy` 见
     * `extensionDownloadProxySchema`，省略时直连。失败时报错，原因是给用户看的话。
     */
    stageWebStoreExtension: oc
      .input(z.strictObject({ url: z.string().trim().min(1).max(2048), proxy: extensionDownloadProxySchema.optional() }))
      .output(stagedExtensionSchema),
    /** 添加扩展的第二步：上传解析好的（账号里已有的直接用），返回给配置引用的条目；失败的写进 `failed`。 */
    commitExtensions: oc
      .input(z.strictObject({ ids: z.array(fingerprintExtensionSchema.shape.id).min(1).max(MAX_FINGERPRINT_EXTENSIONS) }))
      .output(z.strictObject({
        added: z.array(fingerprintExtensionSchema),
        failed: z.array(z.strictObject({ id: z.string(), message: z.string() })),
      })),
    /** 扩展在这台电脑上的缓存（`<数据目录>/extensions/`）：几个、多少字节。 */
    extensionCache: oc.output(z.strictObject({ count: z.number().int().nonnegative(), bytes: z.number().int().nonnegative() })),
    /** 清空扩展缓存（这次运行里加载过的除外，浏览器可能开着）；之后用到时再下载。返回删掉几个、多少字节。 */
    clearExtensionCache: oc.output(z.strictObject({ removed: z.number().int().nonnegative(), bytes: z.number().int().nonnegative() })),
    /**
     * 检测代理配置里的这些代理（docs/proxy-pool-design.md）：连通和延迟、出口、IP 质量（按检测设置），结果记到服务器。
     * 顺序同 `ids`，不存在的不返回。节点和链式代理经本机的 mihomo 检测，没装时先下载。
     */
    checkPoolProxies: oc
      .input(z.strictObject({ ids: z.array(z.uuid()).min(1).max(MAX_POOL_PROXIES) }))
      .output(z.array(z.strictObject({ id: z.uuid(), ok: z.boolean(), latencyMs: z.number().int().optional(), error: z.string().optional() }))),
    /**
     * 检测还没保存的代理（添加或修改时填着的）：和 `checkPoolProxies` 一样测，但不记到服务器。`id` 是正在修改的代理：
     * 原生代理没填密码、节点没给内容时用它已保存的。
     */
    testPoolProxy: oc
      .input(z.strictObject({
        id: z.uuid().optional(),
        upstreamId: z.uuid().nullable(),
        connection: z.discriminatedUnion('kind', [
          z.strictObject({
            kind: z.literal('native'),
            server: fingerprintProxyServerSchema,
            username: z.string().min(1).max(255).optional(),
            password: z.string().min(1).max(255).optional(),
          }),
          z.strictObject({ kind: z.literal('node'), node: proxyNodeSchema.optional() }),
        ]),
      }))
      .output(z.strictObject({
        ok: z.boolean(),
        latencyMs: z.number().int().nonnegative().optional(),
        error: z.string().max(300).optional(),
        exit: fingerprintProxyExitSchema.optional(),
        quality: proxyPoolQualitySchema.optional(),
      })),
    /**
     * 解析要导入的文本：每行一个代理（`主机:端口:账号:密码`、`socks5://…`、`vmess://`、`ss://`、`trojan://` 等分享链接），
     * Clash 配置（YAML，取 `proxies`），或 Base64 编码的订阅内容。没写类型的原生代理按 `scheme`。
     */
    parsePoolImport: oc
      .input(z.strictObject({ text: z.string().max(4_000_000), scheme: z.enum(nativeProxyTypes) }))
      .output(proxyImportParseSchema),
    /** 检测设置（这台电脑）：给 `settings` 时改其中给了的几项，返回改完的全部。 */
    poolCheckSettings: oc
      .input(z.strictObject({ settings: proxyCheckSettingsSchema.partial().optional() }))
      .output(proxyCheckSettingsSchema),
    /**
     * 拉取一个订阅地址并解析（经池里的代理 `fetchVia` 或直连），只返回节点、不保存：页面列出来让用户挑，挑中的经服务器
     * `proxyPool.import` 带上 `source` 导入。没起名的节点按位置起名（`节点 N`，和更新时一样，好对齐）。拉不到或一个节点都
     * 没有时报错。
     */
    fetchPoolSource: oc
      .input(z.strictObject({ url: z.string().trim().min(1).max(2048), fetchVia: z.uuid().nullable() }))
      .output(proxyImportParseSchema),
    /**
     * 重新拉取已保存订阅的节点并解析（不直接写入服务器）：页面拿到后与已导入的节点对照，让用户再次勾选新增或取消导入。
     * `fetchVia` 省略时按订阅保存的设置拉取，传入时按本次选择的代理（或直连）拉取。
     */
    fetchSavedPoolSource: oc
      .input(z.strictObject({ id: z.uuid(), fetchVia: z.uuid().nullable().optional() }))
      .output(proxyImportParseSchema),
    /** 现在更新这些订阅：顺序同 `ids`，失败的带原因（也记在订阅上）。 */
    refreshPoolSources: oc
      .input(z.strictObject({ ids: z.array(z.uuid()).min(1).max(MAX_POOL_SOURCES) }))
      .output(z.array(z.strictObject({ id: z.uuid(), ok: z.boolean(), error: z.string().optional(), ...partialSourceSync }))),
    /** 代理内核（mihomo）在这台电脑上的状态：节点和链式代理要用它，没装时第一次用到自动下载。 */
    proxyCore: oc.output(proxyCoreStateSchema),
    /** 下载代理内核（已在下载时等同一次）；失败时报错，原因也会出现在 `proxyCore` 里。 */
    installProxyCore: oc.output(z.void()),
    /** 内置浏览器内核的安装状态：订阅时先发下载中、失败的版本，之后哪个版本变了发哪个。 */
    kernel: oc.output(eventIterator(browserKernelStateSchema)),
    /**
     * 没有这个版本（省略时是没写内核的旧配置用的 `CHROMIUM_KERNEL`）的内核时开始下载，已在下载时等同一次下载；失败时报错，原因也会出现在 `kernel` 里。
     * 调用方取消（signal）只是不再等，下载照常在后台进行（转为 `quiet`）。
     */
    prepareKernel: oc.input(z.strictObject({ milestone: browserKernelMilestoneSchema.optional() }).optional()).output(z.void()),
    /** 设置 → 浏览器：各版本内核的安装情况、占用和更新。 */
    kernelOverview: oc.output(kernelOverviewSchema),
    /** 只能调用本机选择器。返回登记的大版本或 null（取消），路径不经过页面。 */
    localKernel: oc.input(localKernelCommandSchema).output(kernelRef.nullable()),
    kernelCommand: oc.input(kernelCommandSchema).output(z.void()),
    /** 配置库里的配置（没写内核的旧配置算 `CHROMIUM_KERNEL`），按内核大版本分组；要读完整个配置库，离线时报错。 */
    kernelConfigs: oc.output(z.record(z.string(), z.array(kernelConfigSchema))),
  },
  system: {
    info: oc.output(systemInfoSchema),
  },
  storage: {
    ...syncConflictsContract,
    overview: oc.input(z.strictObject({ area: storageAreaIdSchema })).output(storageAreaSchema),
    clear: oc.input(storageClearSchema).output(storageClearResultSchema),
  },
}
export type CoreContract = typeof coreContract
