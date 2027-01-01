import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { cpus, platform, tmpdir, totalmem } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { serializePayload } from './attestation.js'
import {
  fingerprintLaunchArgsSchema,
  isProfileBadgeArg,
  profileBadgeSwitches,
  applyFingerprintTemplate,
  chromiumGraphicsProblem,
  chromiumWebgpuLimits,
  sharedWebgpuLimitNames,
  compareReleaseVersions,
  desktopReleaseVersionSchema,
  fingerprintCatalogDataSchema,
  withCatalogGpus,
  fingerprintClaimedOs,
  fingerprintCrossPlatformFileSchema,
  fingerprintClaimProblem,
  fingerprintClaimSwitches,
  fingerprintDevicePool,
  fingerprintFormFactors,
  fingerprintGraphicsHasOverrides,
  firefoxRenderingDefaults,
  fingerprintHideApis,
  fingerprintKernelConfig,
  fingerprintKernelSchema,
  type FingerprintConfig,
  type FingerprintDeviceCatalog,
  type FingerprintGpu,
  type FingerprintKernel,
  type FingerprintKernelConfig,
} from '@solipaw/contracts'
import { resolveBrowserExecutable } from './executable.js'

const execute = promisify(execFile)

// Never inherit a previous launch credential or Cloud-only secrets, including
// in the short-lived capability and validation processes.
export function browserChildEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^SOLIBROWSER_(KEY|DEV_AUTH_.*)$/i.test(key) &&
    !/^(PAYLOAD_SECRET|DATABASE_URL|LAUNCH_SIGNING_.*|BROWSER_(GUEST|LEASE)_SIGNING_.*)$/i.test(key)))
}

/** 构建输出目录里的程序；配置里可以写目录，也可以写程序本身。 */
const programs: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'SoliBrowser.app/Contents/MacOS/SoliBrowser',
  win32: 'chrome.exe',
  linux: 'chrome',
}
export async function resolveFingerprintExecutable(configured: string) {
  const directory = (await stat(configured).catch(() => null))?.isDirectory()
  if (directory && process.platform === 'darwin' && configured.endsWith('.app')) {
    const macOS = path.join(configured, 'Contents', 'MacOS')
    const program = (await stat(path.join(macOS, 'firefox')).catch(() => null))?.isFile() ? 'firefox' : 'SoliBrowser'
    return resolveBrowserExecutable(path.join(macOS, program))
  }
  const program = programs[process.platform]
  if (directory && !program) throw new Error('当前系统不支持内置浏览器内核')
  return resolveBrowserExecutable(directory ? path.join(configured, program!) : configured)
}

const reasons: Record<string, string> = {
  FP_KEY_REQUIRED: '当前内核需要浏览器启动授权',
  FP_KEY_INVALID: '浏览器启动授权已失效，请重新启动浏览器或联系管理员',
  FP_KEY_QUOTA: '当前设备的浏览器并发名额已用完，请先关闭其他浏览器或增加并发授权',
  FP_AUTH_UNAVAILABLE: '无法连接浏览器并发授权服务，请检查网络后重试',
  FP_LEASE_INVALID: '无法验证浏览器授权签名或授权与当前设备、配置不匹配，请检查内核和授权服务',
  FP_LEASE_EXPIRED: '浏览器并发授权续期失败，请检查网络后重新打开',
  SOLI_FP_CONFIG_INVALID: 'Firefox 拒绝了指纹配置或启动票据',
  SOLI_FP_PROFILE_LOCK_FAILED: '此配置的 Firefox 数据目录已被占用',
  SOLI_FP_STARTUP_INVALID: 'Firefox 会话恢复协议错误',
  FP_DEFER_STARTUP: '无法在恢复标签页前完成准备，请检查内置浏览器配置和调试权限',
  FP_PROFILE_RUNNING: '此配置的浏览器已在运行，请先将其关闭',
  FP_PROFILE_OTHER_HOST: '此配置的数据目录已被另一台电脑锁定',
  FP_PROFILE_BINDING: '此数据目录属于另一个配置，无法用当前配置打开',
  FP_WEBRTC_PROXY_REQUIRED: 'WebRTC 替换和代理 UDP 需要先配置代理',
  FP_INCOHERENT_VERSION: '浏览器版本或系统版本与内核不一致',
  FP_INCOHERENT_GRAPHICS: 'GPU 标签不符合当前平台的格式',
  FP_INCOHERENT_DISPLAY: '设备像素比不符合当前平台的规则',
  FP_INCOHERENT_HARDWARE: '硬件配置不符合当前平台的规则',
  config_form_factor: '手机配置不完整：需包含屏幕尺寸、触控点数和手机身份',
  config_hide_apis: '要隐藏的接口无效',
  config_fonts_family: '字体规则中的字体未在本机安装',
  config_local_network: '端口扫描保护的放行地址无效，仅支持 localhost 或私网 IP（可带端口）',
  config_network_fingerprint: 'TLS 配置无效，每一组至少保留一项',
  config_content_blocking: '内容拦截无效：主机名须为小写 ASCII 域名，最多 200 个',
  config_developer_tools: '开发者工具的设置无效',
}
function configErrorMessage(code: string, detail: string) {
  // CPU、内存上限和 Mac 内存下限共用一个内核错误码。
  if (code === 'FP_INCOHERENT_HARDWARE') {
    if (detail.startsWith('hardware_concurrency is above ')) return 'CPU 核数不能超过这台电脑'
    if (detail.startsWith('device_memory_gib is above ')) return '内存不能超过这台电脑能声明的大小'
    if (detail.startsWith('Apple silicon Macs report at least 8 GiB')) return 'Mac 的内存至少 8 GB'
  }
  return reasons[code] ?? `内核拒绝了这份配置（${code}）：${detail}`
}
/** 内核拒绝了配置：`code` 是它在 stderr 给出的错误码，含义见 solibrowser 的 config-spec。 */
export class FingerprintConfigError extends Error {
  override name = 'FingerprintConfigError'
  constructor(
    readonly code: string,
    detail: string
  ) {
    super(configErrorMessage(code, detail))
  }
}
/**
 * Linux 上内核建不起沙箱：Ubuntu 23.10 起 AppArmor 默认不让普通程序建用户命名空间，内核就退回 SUID 的
 * `chrome-sandbox`，而下载到用户目录的它不归 root，内核拒绝在没有沙箱的情况下运行。deb 安装时放入的
 * AppArmor 配置（`apps/electron/build/linux/apparmor-browser-kernel`）放行下载的内核；AppImage 和开发环境没有
 * 安装步骤。不加 `--no-sandbox` 兜底：内置浏览器会打开任意网站，没有沙箱时网页里的漏洞能直接碰到这台电脑。
 */
export class KernelSandboxError extends Error {
  override name = 'KernelSandboxError'
  constructor() {
    super('系统限制了浏览器沙箱，内置浏览器无法启动。请安装 deb 版本的客户端。')
  }
}
const sandboxFailure = /SUID sandbox helper binary was found, but is not configured correctly|No usable sandbox/
/** 内核启动失败时 stderr 里能认出的原因：拒绝了配置，或建不起沙箱。 */
export function fingerprintFailure(output: string): FingerprintConfigError | KernelSandboxError | undefined {
  if (sandboxFailure.test(output)) return new KernelSandboxError()
  const gecko = /(?:^|\[err\]\s+)(FP_PROFILE_BINDING|SOLI_FP_(?:CONFIG_INVALID|PROFILE_LOCK_FAILED|STARTUP_INVALID)):/m.exec(output)
  if (gecko) return new FingerprintConfigError(gecko[1]!, 'Firefox 启动校验失败')
  const match = /Fingerprint configuration: ([A-Za-z0-9_]+): (.*)/.exec(output)
  return match ? new FingerprintConfigError(match[1]!, match[2]!) : undefined
}

type GeckoCapabilities = {
  engine: 'gecko'
  version: string
  firefox_version: string
  schema_version: number
  platform: string
  supported_top_level_fields: string[]
  display_color_depths: number[]
  speech_fields?: string[]
  font_fields?: string[]
  font_rule_generics?: string[]
  font_rule_scripts?: string[]
  font_family_limit?: number
  speech_language_max_length?: number
  canvas_fields?: string[]
  graphics_webgl_fields?: string[]
  graphics_webgpu_metadata?: string[]
  webrtc_modes?: string[]
  graphics_webgpu_shared_stage_limit?: boolean
  hardware_fields?: string[]
  platform_authenticator_values?: boolean[]
  local_network_fields?: string[]
  privacy_fields?: string[]
  developer_tools?: string[]
  hide_apis?: string[]
  tls?: { cipher_policy?: string }
  feature_set?: string[]
  graphics_webgpu_unavailable: boolean
  config_switches: { profile_alias: string }
  deferred_startup?: { switch: string; transport: string; fd: number; ready: string; resume: string }
  bidi_startup?: { switch: string; command: string }
  launch_attestation?: { algorithm: string; format: string; required: boolean }
}

type Capabilities = GeckoCapabilities | {
  engine?: 'chromium'
  launch_auth?: {
    protocol_version: number
    key_env: string
    online_concurrency_lease: boolean
    required: boolean
    scope: string
    single_use_key: boolean
    signed_grant: string
    payload_binding: string
  }
  chromium_version: string
  configuration_schema_version: number
  profile_badge?: {
    label_switch: string
    dock_switch: string
    color_switch: string
    label_max_code_points: number
    dock_max_code_points: number
  }
  fingerprint_revision: string
  deferred_startup?: { switch: string; command_id: string }
  target_platform: string
  hardware: { device_memory_gib: { allowed_values: number[] }; platform_authenticator?: unknown }
  display: { device_scale_factors: number[]; color_depth: string }
  /** 较旧的构建没有 `compute`、`integer`。 */
  media?: { widevine_cdm_path_switch?: string }
  text_metrics?: { rect_precision?: string }
  webgl_image?: { compute?: unknown; integer?: unknown }
  geolocation?: { permission?: unknown }
  /** `client_hints` 是 0.26.0 加的：可以完全不发 UA-CH。`form_factor` 是 UA-CH 报的形态，见下面 `form_factors`。 */
  user_agent?: { client_hints?: unknown; form_factor?: string; custom_platform_version?: string }
  graphics?: {
    webgpu_surface?: string
    webgl_max_texture_size?: number | number[]
    webgl1_max_vertex_attribs?: number | number[]
    webgpu_max_texture_dimension_2d?: number | number[]
    webgpu_limit_names?: string[]
  }
  privacy?: unknown
  local_network?: unknown
  /** 0.28.0 加的。 */
  content_blocking?: unknown
  developer_tools?: unknown
  network_fingerprint?: { tls_modes?: string }
  /** 分号前是模式，如 `native-masked-proxy_udp-block-disabled`。 */
  webrtc_ip_scope?: string
  /**
   * 能原生模拟的形态（如 `["desktop","mobile"]`）和能隐藏的接口；0.26.0 之前的内核没有这两项。
   * 不要和 `user_agent.form_factor` 混淆：那是 UA-CH 报的 `formFactors`，不是内核支持哪些形态。
   */
  form_factors?: string[]
  hide_apis?: string[]
}
function chromiumMilestone(version: string) {
  const match = /^(\d{2,4})\.0\.\d+\.\d+$/.exec(version)
  if (!match) throw new Error('无法识别 Chromium 内核版本')
  return `m${match[1]}`
}

export function projectCapabilities(
  capabilities: Capabilities,
  host = { processors: cpus().length, memoryMib: totalmem() / 1024 ** 2 }
): FingerprintKernel {
  if (capabilities.engine === 'gecko') {
    const { firefox_version: version, supported_top_level_fields: fields } = capabilities
    // 本机应用按协议判定兼容性。大版本只用于核对登记标识，下载包另按发布清单校验。
    const major = /^(\d{2,4})\.\d/.exec(version)?.[1]
    if (!major || capabilities.version !== `f${major}` || capabilities.schema_version !== 1 ||
      capabilities.platform !== 'macos-arm64' || capabilities.config_switches?.profile_alias !== 'user-data-dir' ||
      !Array.isArray(fields))
      throw new Error('不支持这个 Firefox 内核或启动协议')
    return fingerprintKernelSchema.parse({
      engine: 'gecko', firefoxVersion: version, chromiumVersion: '', revision: capabilities.version,
      platform: 'macos', arch: 'arm64',
      supportedFields: fields.filter((field) => {
        if (field === 'speech') return capabilities.speech_fields?.includes('voices')
        if (field === 'feature_set') return capabilities.feature_set?.includes('stable')
        return true
      }),
      deviceMemoryGib: [], maxHardwareConcurrency: host.processors, deviceScaleFactors: [1, 2],
      colorDepths: capabilities.display_color_depths, webglCompute: false, webglInteger: false,
      // Gecko can opt out of the platform service but cannot promise its availability.
      platformAuthenticator: false,
      maxTouchPoints: fields.includes('hardware') && capabilities.hardware_fields?.includes('max_touch_points') === true,
      disablePlatformAuthenticator: fields.includes('hardware') &&
        capabilities.hardware_fields?.includes('platform_authenticator') === true &&
        capabilities.platform_authenticator_values?.includes(false) === true,
      localNetworkAllow: fields.includes('local_network') && capabilities.local_network_fields?.includes('allow') === true,
      webrtcModes: fields.includes('webrtc') ? (capabilities.webrtc_modes ?? ['native', 'block', 'disabled']) : [],
      geolocationPermission: fields.includes('geolocation'), webgpuUnavailable: capabilities.graphics_webgpu_unavailable,
      doNotTrack: fields.includes('privacy'), localNetwork: fields.includes('local_network'),
      globalPrivacyControl: fields.includes('privacy') && capabilities.privacy_fields?.includes('global_privacy_control') === true,
      fontRuleGenerics: capabilities.font_rule_generics,
      fontRuleScripts: capabilities.font_rule_scripts,
      fontFamilyLimit: capabilities.font_family_limit,
      speechLanguageMaxLength: capabilities.speech_language_max_length,
      canvasPathAntialias: fields.includes('canvas') && capabilities.canvas_fields?.includes('path_antialias') === true,
      webglAntialias: fields.includes('graphics') && capabilities.graphics_webgl_fields?.includes('antialias') === true,
      canvasCoverage: fields.includes('canvas') && capabilities.canvas_fields?.includes('coverage') === true,
      webglSamples: fields.includes('graphics') && capabilities.graphics_webgl_fields?.includes('image') === true,
      webglMetadata: fields.includes('graphics') && capabilities.graphics_webgl_fields?.includes('metadata') === true,
      webgpuMetadata: fields.includes('graphics') && capabilities.graphics_webgpu_metadata?.includes('custom') === true,
      webgpuSharedStageLimit: capabilities.graphics_webgpu_shared_stage_limit,
      fontRules: fields.includes('fonts') && capabilities.font_fields?.includes('rules') === true,
      speechList: fields.includes('speech') && capabilities.speech_fields?.includes('list') === true,
      contentBlocking: fields.includes('content_blocking'),
      developerTools: fields.includes('developer_tools') && capabilities.developer_tools?.includes('disabled') === true,
      tlsCustom: fields.includes('tls') && capabilities.tls?.cipher_policy === 'native-order-allowlist',
      formFactors: ['desktop'], clientHintsNone: fields.includes('user_agent'),
      hideApis: fields.includes('hide_apis') ? fingerprintHideApis.filter((name) => capabilities.hide_apis?.includes(name)) : [],
    })
  }
  if ((capabilities.engine && capabilities.engine !== 'chromium') || typeof capabilities.target_platform !== 'string')
    throw new Error('无法识别内核能力清单')
  if (capabilities.configuration_schema_version !== 1)
    throw new Error('不支持此 Chromium 指纹配置格式')
  const { target_platform: target, hardware, display, graphics, profile_badge: badge } = capabilities
  const choices = (value?: number | number[]) => typeof value === 'number' ? [value] : value ?? []
  // `macos-arm64`、`windows-x64`、`linux-x64-desktop`：前缀是系统。
  const platform = (['macos', 'windows', 'linux'] as const).find((name) => target.startsWith(`${name}-`))
  if (!platform) throw new Error(`内核平台不受支持：${target}`)
  // 不超过本机是内核 strict 的规则（见 config-spec 的“一致性校验”），声称别的系统时 engine 照样检查；
  // 各系统真机的取值（Mac 的缩放比只有 1 和 2）按声称的系统收窄，见 `fingerprintScaleFactors`。
  return fingerprintKernelSchema.parse({
    engine: 'chromium', platform,
    ...(/-(arm64|x64)/.test(target) && { arch: /-(arm64|x64)/.exec(target)![1] }),
    chromiumVersion: capabilities.chromium_version,
    revision: capabilities.fingerprint_revision,
    ...(badge && badge.label_max_code_points === 32 && badge.dock_max_code_points === 8 &&
      '--' + badge.label_switch === profileBadgeSwitches.label &&
      '--' + badge.dock_switch === profileBadgeSwitches.dock &&
      '--' + badge.color_switch === profileBadgeSwitches.color && { profileBadge: true }),
    // deviceMemory 向最近的 2 的幂取整，所以内核允许比本机最多高 4/3。
    deviceMemoryGib: hardware.device_memory_gib.allowed_values.filter((value) => value * 768 <= host.memoryMib),
    maxHardwareConcurrency: host.processors,
    deviceScaleFactors: display.device_scale_factors,
    colorDepths: (display.color_depth.match(/\d+/g) ?? []).map(Number),
    webglCompute: capabilities.webgl_image?.compute !== undefined,
    webglInteger: capabilities.webgl_image?.integer !== undefined,
    platformAuthenticator: hardware.platform_authenticator !== undefined,
    webrtcModes: (capabilities.webrtc_ip_scope?.split(';')[0] ?? '').split('-').filter(Boolean),
    geolocationPermission: capabilities.geolocation?.permission !== undefined,
    ...(capabilities.text_metrics?.rect_precision === 'seeded_v1' && { rectPrecision: true }),
    ...(graphics?.webgpu_limit_names && { graphicsCaps: {
      textures: choices(graphics.webgl_max_texture_size),
      attributes: choices(graphics.webgl1_max_vertex_attribs),
      dimensions: choices(graphics.webgpu_max_texture_dimension_2d),
      limits: graphics.webgpu_limit_names.filter((key) => chromiumWebgpuLimits.includes(key)),
    } }),
    webgpuUnavailable: capabilities.graphics?.webgpu_surface?.includes('unavailable') ?? false,
    doNotTrack: capabilities.privacy !== undefined,
    localNetwork: capabilities.local_network !== undefined,
    contentBlocking: capabilities.content_blocking !== undefined,
    developerTools: capabilities.developer_tools !== undefined,
    tlsCustom: capabilities.network_fingerprint?.tls_modes?.includes('custom') ?? false,
    // 没有这些项的内核只有桌面，编辑器里的 Android、iOS 因此置灰。
    formFactors: fingerprintFormFactors.filter(
      (form) => form === 'desktop' || capabilities.form_factors?.includes(form)
    ),
    clientHintsNone: capabilities.user_agent?.client_hints !== undefined,
    hideApis: fingerprintHideApis.filter((name) => capabilities.hide_apis?.includes(name)),
    customEmptyPlatformVersion: capabilities.user_agent?.custom_platform_version?.includes('empty') ?? false,
  })
}
// The startup protocol stays local to the engine. Only the device capabilities go to the editor.
type LaunchProtocol = { deferredStartup: boolean } & (
  | { engine: 'chromium'; widevinePath: boolean; onlineLease: boolean }
  | { engine: 'gecko'; bidiStartup: boolean; attestation: 'required' | 'optional' | 'unsupported' }
)
const described = new Map<string, { stamp: string; result: Promise<{ kernel: FingerprintKernel } & LaunchProtocol> }>()
async function describeExecutable(executable: string) {
  const info = await stat(executable)
  let stamp = `${info.ino}:${info.size}:${info.mtimeMs}`
  // Chromium 的 macOS 增量构建可能只换 Framework，启动程序本身保持不变。
  if (executable.endsWith('/Contents/MacOS/SoliBrowser')) {
    const framework = await stat(path.resolve(path.dirname(executable),
      '../Frameworks/SoliBrowser Framework.framework/SoliBrowser Framework'))
    stamp += `/${framework.ino}:${framework.size}:${framework.mtimeMs}`
  }
  const cached = described.get(executable)
  if (cached?.stamp === stamp) return cached.result
  const result = temporaryDirectory<{ kernel: FingerprintKernel } & LaunchProtocol>(async (directory) => {
    const file = path.join(directory, 'capabilities.json')
    await execute(executable, [`--fingerprint-describe=${file}`, `--user-data-dir=${path.join(directory, 'profile')}`], {
      timeout: 30_000, env: browserChildEnvironment(),
    })
    const caps = JSON.parse(await readFile(file, 'utf8')) as Capabilities
    const kernel = projectCapabilities(caps)
    if (caps.engine === 'gecko') {
      const startup = caps.deferred_startup
      const signing = caps.launch_attestation
      if (signing && (signing.algorithm !== 'EdDSA' || signing.format !== 'compact-jws' || typeof signing.required !== 'boolean'))
        throw new Error('不支持这个 Firefox 内核的启动签名协议')
      return {
        engine: 'gecko', kernel,
        bidiStartup: caps.bidi_startup?.switch === 'fingerprint-bidi' &&
          caps.bidi_startup.command === 'browser.resumeFingerprintStartup',
        attestation: !signing ? 'unsupported' : signing.required ? 'required' : 'optional',
        deferredStartup: startup?.switch === 'fingerprint-defer-startup' &&
          startup.transport === 'inherited-unix-socket' && startup.fd === 3 && startup.ready === 'R' && startup.resume === 'C',
      }
    }
    const auth = caps.launch_auth
    if (auth !== undefined && (!auth || auth.protocol_version !== 2 || auth.key_env !== 'SOLIBROWSER_KEY' ||
      auth.required !== true || auth.online_concurrency_lease !== true || auth.scope !== 'browser_process' ||
      auth.single_use_key !== true || auth.signed_grant !== 'Ed25519' || auth.payload_binding !== 'sha256'))
      throw new Error('浏览器授权协议不兼容，请更新内核和客户端')
    return {
      engine: 'chromium', kernel, onlineLease: auth !== undefined,
      widevinePath: caps.media?.widevine_cdm_path_switch === 'solibrowser-widevine-cdm-path',
      deferredStartup: caps.deferred_startup?.switch === 'fingerprint-defer-startup' &&
        caps.deferred_startup.command_id === 'resumeFingerprintStartup',
    }
  })
  described.set(executable, { stamp, result })
  result.catch(() => described.delete(executable))
  return result
}
export async function supportsSharedWidevine(executable: string) {
  const info = await describeExecutable(executable)
  return info.engine === 'chromium' && info.widevinePath
}

/** 内核自己报告的能力，文件更换后重新读取。 */
export async function describeFingerprintBrowser(executable: string, options?: { requireSignedFirefox: boolean }): Promise<FingerprintKernel> {
  const info = await describeExecutable(executable)
  if (options?.requireSignedFirefox && (info.engine !== 'gecko' || !info.bidiStartup || !info.deferredStartup || info.attestation !== 'required'))
    throw new Error('下载的 Firefox 内核缺少正式启动签名或会话恢复协议')
  return info.kernel
}
/** 忘掉这个程序读过的能力，下次重新读：开发中的内核构建可能在同一个位置重新打包。 */
export function forgetFingerprintBrowser(executable: string) {
  described.delete(executable)
}

async function temporaryDirectory<T>(use: (directory: string) => Promise<T>): Promise<T> {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'solipaw-fingerprint-')))
  try {
    return await use(directory)
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}

/**
 * 设备模板、搭配规则和跨系统规则随大版本走。各个系统的都在里面：声称别的系统时用那个系统的字体和屏幕，
 * 由调用方按声称的系统选；默认指纹只用这个内核所在系统的模板。GPU 不在这里：它们在数据库里，由调用方读取后传入。
 */
export async function loadFingerprintCatalog(kernel: FingerprintKernel): Promise<FingerprintDeviceCatalog> {
  if (kernel.engine === 'gecko') {
    // Gecko 的目标系统和 GPU 单独选择。设备模板只描述本机，不生成 Chromium 设备内存或 UA-CH。
    // 跨系统扩展规则由离线采集生成（catalog/f162.json）；没有该文件或没有规则时不隐藏任何扩展。
    const crossText = await readFile(new URL(`../../catalog/${kernel.revision}.json`, import.meta.url), 'utf8').catch(() => undefined)
    const crossPlatform = crossText
      ? fingerprintCrossPlatformFileSchema.parse(JSON.parse(crossText)).crossPlatform : []
    return {
      kernel, milestone: kernel.revision, pairing: { tiers: {}, segments: {} }, crossPlatform,
      templates: [{
        id: 'firefox-macos-native', platform: kernel.platform, pool: 'desktop',
        provenance: 'Firefox macOS arm64', knownMismatch: [], variants: {},
        device: {
          ...firefoxRenderingDefaults(kernel),
          ...(kernel.supportedFields.includes('audio') && { audio: { mode: 'seeded_graph_v1', analysis: 'seeded_input_v1' } }),
          ...(kernel.supportedFields.includes('media') && { media: { mode: 'seeded_ids' } }),
        },
      }],
    }
  }
  const milestone = chromiumMilestone(kernel.chromiumVersion)
  const directory = new URL('../../catalog/', import.meta.url)
  const major = Number(milestone.slice(1))
  // 新发布的内核可使用不高于自身版本的最新设备模板，能力仍由实际内核报告。
  const candidates = (await readdir(directory)).filter((file) => /^m\d{2,4}\.json$/.test(file))
    .map((file) => Number(file.slice(1, -5))).filter((version) => version <= major)
  if (!candidates.length) throw new Error(`没有 ${milestone} 内核的设备目录`)
  const source = `m${Math.max(...candidates)}`
  const text = await readFile(new URL(`${source}.json`, directory), 'utf8')
  const data = fingerprintCatalogDataSchema.parse(JSON.parse(text))
  if (data.milestone !== source || !data.templates.some((template) => template.platform === kernel.platform))
    throw new Error(`${source} 设备目录的版本或平台不匹配`)
  if (source !== milestone) {
    delete data.moltskin
    delete data.gpuMeasurements
  }
  return { ...data, kernel }
}

/** 这台电脑的语言和时区，默认指纹没有代理，出口就在这里。 */
export function hostRegion() {
  const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions()
  const base = locale.split('-')[0]!
  return { languages: base === locale ? [locale] : [locale, base], timezone: timeZone }
}

/** 默认指纹：由种子确定地选这个内核所在系统的模板，同一种子总是同一台设备；内核平台都是桌面，所以默认配置是桌面。 */
export function defaultFingerprintConfig(catalog: FingerprintDeviceCatalog, seed: string): FingerprintConfig {
  const pool = fingerprintDevicePool(catalog.templates, catalog.kernel.platform)
  const template = pool[Number.parseInt(seed.slice(0, 8), 16) % pool.length]
  if (!template) throw new Error('没有可用的设备模板')
  return applyFingerprintTemplate(
    template,
    { seed, locale: hostRegion() },
    (values) => values[Number.parseInt(seed.slice(8, 16), 16) % values.length]!,
    catalog.kernel
  )
}

// 0.29.0 起内核才支持当前启动信封。Chromium 大版本和延迟启动能力都不能代表该协议。
const minimumLaunchRevision = '0.29.0'

type GeckoKernel = Extract<FingerprintKernel, { engine: 'gecko' }>

/** f162 NSS 策略内启用的 TLS 套件（与内核 config-spec 的白名单一致）；白名单之外的编号内核会拒绝整个配置。 */
const firefoxTls12Ciphers = [49195, 49196, 49199, 49200, 52392, 52393, 49171, 49172, 156, 157, 47, 53]
const firefoxTls13Ciphers = [4865, 4866, 4867]

const validGeckoGpuPair = (vendor: string, renderer: string): boolean => {
  if (!renderer.endsWith(', or similar')) return false
  const google = /^Google Inc\. \(([^)]+)\)$/.exec(vendor)
  const angle = /^ANGLE \(([^,)]+)/.exec(renderer)
  if (google && !angle) return false
  if (google && angle && angle[1] !== google[1] && !angle[1]!.startsWith(google[1]! + ' ')) return false
  return true
}

/**
 * 保存格式是引擎中立的（Chromium 参数全集），UI 不为 Firefox 加分支：
 * 确认配置时在这里一次性过滤/转换成当前 Gecko 内核能接受的形态——不支持的字段删除，
 * 能等价转换的转换（canvas.mode 的 Chromium 名、webrtc masked/proxy_udp、CPU 核数钳制等）。
 * 过滤后原有的能力检查退化为兜底断言。返回新对象，不改传入配置。
 */
export function filterFingerprintConfigForGecko(
  input: FingerprintConfig, kernel: GeckoKernel,
): FingerprintConfig {
  const config: FingerprintConfig = structuredClone(input)

  // Firefox 原生不存在的页面面：删除整模块，而不是伪造 API。
  delete config.text_metrics
  delete config.webgl_image
  delete config.network_info
  delete config.battery
  delete config.keyboard

  if (config.form_factor === 'mobile') delete config.form_factor

  if (config.hardware) {
    const hardware = config.hardware
    delete hardware.device_memory_gib
    if (hardware.platform_authenticator === true) delete hardware.platform_authenticator
    if (hardware.max_touch_points !== undefined && !kernel.maxTouchPoints) delete hardware.max_touch_points
    if (hardware.hardware_concurrency !== undefined && hardware.hardware_concurrency > kernel.maxHardwareConcurrency)
      hardware.hardware_concurrency = kernel.maxHardwareConcurrency
  }

  if (config.user_agent) {
    const custom = config.user_agent.custom
    for (const field of Object.keys(config.user_agent)) {
      if (field !== 'custom') delete (config.user_agent as Record<string, unknown>)[field]
    }
    if (custom) {
      delete custom.hints
      delete custom.client_hints
      if (custom.string !== undefined) {
        const major = kernel.firefoxVersion.split('.')[0]
        const shape = `; rv:${major}.0) Gecko/20100101 Firefox/${major}.0`
        if (!custom.string.startsWith('Mozilla/5.0 (') || !custom.string.endsWith(shape))
          delete (custom as { string?: string }).string
      }
      if (Object.keys(custom).length === 0) delete config.user_agent.custom
    }
    if (Object.keys(config.user_agent).length === 0) delete config.user_agent
  }

  if (config.hide_apis) {
    const allowed = new Set<string>(kernel.hideApis ?? [])
    config.hide_apis = config.hide_apis.filter((name) => allowed.has(name))
    if (config.hide_apis.length === 0) delete config.hide_apis
  }

  if (config.display) {
    const display = config.display
    if (display.color_gamut === 'p3') delete display.color_gamut
    if (display.color_depth !== undefined && !kernel.colorDepths.includes(display.color_depth))
      delete display.color_depth
    if (display.device_scale_factor !== undefined) {
      const accepted = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4]
      const strictAngles = config.coherence !== 'off'
      if (!accepted.includes(display.device_scale_factor) ||
        (strictAngles && display.device_scale_factor !== 1 && display.device_scale_factor !== 2))
        delete display.device_scale_factor
    }
  }

  if (config.fonts) {
    const fonts = config.fonts
    if (fonts.families && kernel.fontFamilyLimit) fonts.families = fonts.families.slice(0, kernel.fontFamilyLimit)
    if (fonts.rules) {
      if (!kernel.fontRules) {
        delete fonts.rules
      } else {
        fonts.rules = fonts.rules.filter((rule) =>
          (!kernel.fontRuleGenerics || kernel.fontRuleGenerics.includes(rule.generic)) &&
          (!kernel.fontRuleScripts || kernel.fontRuleScripts.includes(rule.script)))
        if (fonts.rules.length === 0) delete fonts.rules
      }
    }
    if (!fonts.rules && !fonts.families && fonts.mode !== 'native') delete config.fonts
  }

  if (config.canvas) {
    const canvas = config.canvas
    if (canvas.mode === 'seeded') canvas.mode = 'seeded_text_raster_v1'
    if (canvas.coverage !== undefined && !kernel.canvasCoverage) delete canvas.coverage
    if (canvas.path_antialias !== undefined && !kernel.canvasPathAntialias) delete canvas.path_antialias
    if (Object.keys(canvas).length === 0) delete config.canvas
  }

  if (config.graphics) {
    const graphics = config.graphics
    delete graphics.identity
    delete graphics.precision
    if (graphics.webgl) {
      const webgl = graphics.webgl
      if (webgl.max_texture_size !== 4096) delete webgl.max_texture_size
      if (webgl.max_vertex_attribs_webgl1 !== 8) delete webgl.max_vertex_attribs_webgl1
      if (webgl.image !== undefined && !kernel.webglSamples) delete webgl.image
      if (webgl.antialias !== undefined && kernel.webglAntialias === false) delete webgl.antialias
      if (webgl.metadata) {
        const { vendor, renderer } = webgl.metadata
        if (!kernel.webglMetadata || webgl.renderer_info === false || !validGeckoGpuPair(vendor, renderer))
          delete webgl.metadata
      }
      if (Object.keys(webgl).length === 0) delete graphics.webgl
    }
    if (graphics.webgpu) {
      const webgpu = graphics.webgpu
      if (webgpu.max_texture_dimension_2d !== 8192) delete webgpu.max_texture_dimension_2d
      if (!kernel.webgpuMetadata) delete webgpu.metadata
      if (Object.keys(webgpu).length === 0) delete graphics.webgpu
    }
    if (graphics.surfaces) {
      const surfaces = graphics.surfaces
      const objectSurface = <T extends object>(surface: T | string | undefined): T | undefined =>
        typeof surface === 'object' ? surface : undefined
      for (const api of ['webgl1', 'webgl2'] as const) {
        const surface = objectSurface(surfaces[api])
        if (!surface) continue
        delete surface.identity
        if (Object.keys(surface).length === 0) delete surfaces[api]
      }
      const webgpu = objectSurface(surfaces.webgpu)
      if (webgpu) {
        delete webgpu.identity
        if (webgpu.limits) {
          for (const key of Object.keys(webgpu.limits) as (keyof typeof webgpu.limits)[])
            if (!sharedWebgpuLimitNames.includes(key)) delete webgpu.limits[key]
          if (Object.keys(webgpu.limits).length === 0) delete webgpu.limits
        }
        if (webgpu.limits && !kernel.webgpuSharedStageLimit) {
          const limits = webgpu.limits
          const aliases = [limits.maxStorageBuffersInVertexStage, limits.maxStorageBuffersInFragmentStage]
          if (limits.maxStorageBuffersPerShaderStage === undefined) {
            const present = aliases.filter((value) => value !== undefined)
            if (present.length > 0 && present.every((value) => value === present[0]))
              limits.maxStorageBuffersPerShaderStage = present[0]
          }
          delete limits.maxStorageBuffersInVertexStage
          delete limits.maxStorageBuffersInFragmentStage
          if (Object.keys(limits).length === 0) delete webgpu.limits
        }
        if (Object.keys(webgpu).length === 0) delete surfaces.webgpu
      }
      if (Object.keys(surfaces).length === 0) delete graphics.surfaces
    }
    if (Object.keys(graphics).length > 0) {
      if (fingerprintGraphicsHasOverrides(graphics)) graphics.mode = 'profile'
      else if (graphics.mode === 'profile') delete graphics.mode
    }
    if (Object.keys(graphics).length === 0) delete config.graphics
  }

  if (config.audio?.context) {
    delete config.audio.context.base_latency
    if (Object.keys(config.audio.context).length === 0) delete config.audio.context
  }

  if (config.speech) {
    if (config.speech.google) {
      delete config.speech
    } else {
      if (config.speech.list && !kernel.speechList) delete config.speech.list
      if (config.speech.list) {
        const maxLength = kernel.speechLanguageMaxLength ?? 35
        config.speech.list = config.speech.list
          .filter((voice) => voice.lang.length <= maxLength)
          .map((voice) => {
            if (voice.local === false) {
              const { local: _local, ...rest } = voice
              return rest
            }
            return voice
          })
        if (config.speech.list.length === 0) delete config.speech.list
      }
      if (config.speech && Object.keys(config.speech).length === 0) delete config.speech
    }
  }

  // 内核声明的 WebRTC 模式原样保留；不支持的 masked / proxy_udp 等安全降级为 block。
  if (config.webrtc && config.webrtc.mode !== 'native' && config.webrtc.mode !== 'block' &&
    config.webrtc.mode !== 'disabled' && !kernel.webrtcModes.includes(config.webrtc.mode))
    config.webrtc = { mode: 'block' }
  if (config.webrtc && !kernel.webrtcModes.includes(config.webrtc.mode)) delete config.webrtc

  if (config.tls) {
    if (!kernel.tlsCustom) {
      delete config.tls
    } else {
      const tls = config.tls
      delete tls.groups
      delete tls.key_shares
      delete tls.signatures
      if (tls.extension_order !== undefined && tls.extension_order !== 'native') delete tls.extension_order
      if (tls.alpn && !(tls.alpn.length === 1 && tls.alpn[0] === 'http/1.1') &&
        !(tls.alpn.length === 2 && tls.alpn[0] === 'h2' && tls.alpn[1] === 'http/1.1'))
        delete tls.alpn
      if (tls.ciphers12) {
        tls.ciphers12 = tls.ciphers12.filter((id) => firefoxTls12Ciphers.includes(id))
        if (tls.ciphers12.length === 0) delete tls.ciphers12
      }
      if (tls.ciphers13) {
        tls.ciphers13 = tls.ciphers13.filter((id) => firefoxTls13Ciphers.includes(id))
        if (tls.ciphers13.length === 0) delete tls.ciphers13
      }
    }
  }

  if (config.privacy?.global_privacy_control !== undefined && !kernel.globalPrivacyControl) {
    delete config.privacy.global_privacy_control
    if (Object.keys(config.privacy).length === 0) delete config.privacy
  }

  if (config.local_network?.mode === 'block' && config.local_network.allow && !kernel.localNetworkAllow)
    delete config.local_network.allow

  if (config.developer_tools && !kernel.developerTools) delete config.developer_tools

  // 能力清单之外的顶层字段一律删除（os、gpu_selection 是保存格式字段，由投影剥离）。
  for (const field of Object.keys(config)) {
    if (field !== 'os' && field !== 'gpu_selection' && !kernel.supportedFields.includes(field))
      delete (config as Record<string, unknown>)[field]
  }
  return config
}

/**
 * 签名前按实际内核检查配置并去除管理端字段。跨系统身份由 `fingerprintKernelConfig` 按引擎生成，
 * 仅 Chromium 使用额外的启动参数。内核能力按可执行文件的版本缓存（`describeFingerprintBrowser`）。
 */
export async function kernelFingerprintConfig(
  executable: string,
  config: FingerprintConfig,
  gpus?: readonly FingerprintGpu[],
  launchArgs: readonly string[] = []
): Promise<{
  config: FingerprintKernelConfig & { feature_set?: { profile: 'stable' } }
  switches: string[]
} & LaunchProtocol> {
  const { kernel, ...protocol } = await describeExecutable(executable)
  const unsupported = (field: string): never => {
    const name = kernel.engine === 'gecko' ? 'Firefox' : 'Chromium'
    throw new FingerprintConfigError('unsupported_field', `${name} 不支持配置项 ${field}`)
  }
  if (launchArgs.some(isProfileBadgeArg)) {
    if (kernel.engine === 'gecko' || !kernel.profileBadge) unsupported('profile_badge')
    fingerprintLaunchArgsSchema.parse(launchArgs.filter(isProfileBadgeArg))
  }
  // 保存参数保持 Chromium 形状不变；确认时一次性过滤成 Gecko 能接受的配置，
  // 下面的能力检查只剩兜底（过滤漏掉的字段仍会明确失败）。
  const graphicsProblem = chromiumGraphicsProblem(config, kernel)
  if (graphicsProblem) throw new FingerprintConfigError('unsupported_field', graphicsProblem.message)
  if (kernel.engine === 'gecko') config = filterFingerprintConfigForGecko(config, kernel)
  if (config.canvas?.coverage && (kernel.engine !== 'gecko' || !kernel.canvasCoverage)) unsupported('canvas.coverage')
  if (config.text_metrics?.rect_precision && (kernel.engine === 'gecko' || !kernel.rectPrecision)) unsupported('text_metrics.rect_precision')
  if (config.graphics?.webgl?.image && (kernel.engine !== 'gecko' || !kernel.webglSamples)) unsupported('graphics.webgl.image')
  if (config.graphics?.webgl?.metadata && (kernel.engine !== 'gecko' || !kernel.webglMetadata)) unsupported('graphics.webgl.metadata')
  if (config.graphics?.webgpu?.metadata && (kernel.engine !== 'gecko' || !kernel.webgpuMetadata)) unsupported('graphics.webgpu.metadata')
  if (config.canvas?.path_antialias !== undefined && (kernel.engine !== 'gecko' || !kernel.canvasPathAntialias))
    unsupported('canvas.path_antialias')
  if (config.graphics?.webgl?.antialias !== undefined && (kernel.engine !== 'gecko' || !kernel.webglAntialias))
    unsupported('graphics.webgl.antialias')
  if (config.privacy?.global_privacy_control !== undefined && (kernel.engine !== 'gecko' || !kernel.globalPrivacyControl))
    unsupported('privacy.global_privacy_control')
  // 声称别的系统时要读目录：Chromium 按 GPU 目录选跨系统策略，Gecko 读随包的跨系统规则（catalog/f162.json）。
  // 同系统不需读文件；Gecko 仍不依赖远程 GPU 采样库，GPU 标签由保存时确定。
  const claim = fingerprintClaimedOs(config, kernel.platform) !== kernel.platform
  const chromiumClaim = kernel.engine !== 'gecko' && claim
  if (kernel.engine !== 'gecko') {
    chromiumMilestone(kernel.chromiumVersion)
    // 同系统 Chromium 始终采用严格模式，跨系统仍只允许由目录策略选择一致性设置。
    if (config.coherence === 'off' || (config.coherence === 'strict' && chromiumClaim)) unsupported('coherence')
    if (config.webgl_image?.compute && !kernel.webglCompute) unsupported('webgl_image.compute')
    if (config.webgl_image?.integer && !kernel.webglInteger) unsupported('webgl_image.integer')
    if (config.canvas?.mode === 'seeded_text_raster_v1') unsupported('canvas.mode')
    if (config.graphics?.webgl?.renderer_info !== undefined) unsupported('graphics.webgl.renderer_info')
    if (config.user_agent?.custom?.app_version !== undefined) unsupported('user_agent.custom.app_version')
    if (config.user_agent?.custom?.oscpu !== undefined) unsupported('user_agent.custom.oscpu')
    const revision = desktopReleaseVersionSchema.safeParse(kernel.revision)
    if (revision.success && compareReleaseVersions(revision.data, minimumLaunchRevision) < 0) {
      // 原路径更新或重新构建后，下一次启动应重新读取修订号。
      forgetFingerprintBrowser(executable)
      throw new Error('内置浏览器版本过旧，请更新内核后重试。')
    }
    if (chromiumClaim && !gpus) throw new Error('无法读取 GPU 目录，无法启动模拟其他系统的配置')
  } else {
    for (const field of Object.keys(config.user_agent ?? {})) {
      if (field !== 'custom') unsupported('user_agent.' + field)
    }
    if (config.user_agent?.custom?.hints) unsupported('user_agent.custom.hints')
    if (config.user_agent?.custom?.client_hints) unsupported('user_agent.custom.client_hints')
  }
  const catalog = claim
    ? withCatalogGpus(await loadFingerprintCatalog(kernel), gpus ?? [])
    : { kernel, templates: [], crossPlatform: [], gpus: gpus ?? [] }
  const problem = fingerprintClaimProblem(config, catalog)
  if (problem) throw new FingerprintConfigError('unsupported_field', `${problem.path} · ${problem.message}`)
  const native = fingerprintKernelConfig(config, catalog)
  if (kernel.engine === 'gecko') {
    if (native.form_factor === 'mobile') unsupported('form_factor')
    for (const [field, value] of Object.entries(native)) {
      if (value !== undefined && !kernel.supportedFields.includes(field)) unsupported(field)
    }
    const hardware = native.hardware
    if (hardware?.device_memory_gib !== undefined) unsupported('hardware.device_memory_gib')
    if (hardware?.max_touch_points !== undefined && !kernel.maxTouchPoints) unsupported('hardware.max_touch_points')
    if (hardware?.platform_authenticator !== undefined && (hardware.platform_authenticator || !kernel.disablePlatformAuthenticator))
      unsupported('hardware.platform_authenticator')
    if (native.speech?.google) unsupported('speech.google')
    if (native.speech?.list) {
      if (!kernel.speechList) unsupported('speech.list')
      if (native.speech.list.some((voice) => voice.lang.length > (kernel.speechLanguageMaxLength ?? 35)))
        unsupported('speech.list.lang')
      if (native.speech.list.some((voice) => voice.local === false)) unsupported('speech.list.local')
    }
    if (native.webrtc && !kernel.webrtcModes.includes(native.webrtc.mode)) unsupported('webrtc.mode')
    if (native.developer_tools && !kernel.developerTools) unsupported('developer_tools')
    if (native.hide_apis?.some((api) => !kernel.hideApis?.includes(api))) unsupported('hide_apis')
    if (native.tls) {
      if (!kernel.tlsCustom) unsupported('tls')
      for (const option of ['groups', 'key_shares', 'signatures'] as const) {
        if (native.tls[option]) unsupported('tls.' + option)
      }
      const { extension_order, alpn } = native.tls
      if (extension_order && extension_order !== 'native') unsupported('tls.extension_order')
      if (alpn && !(alpn.length === 1 && alpn[0] === 'http/1.1') &&
        !(alpn.length === 2 && alpn[0] === 'h2' && alpn[1] === 'http/1.1')) unsupported('tls.alpn')
    }
    const depth = native.display?.color_depth
    if (depth !== undefined && !kernel.colorDepths.includes(depth)) unsupported('display.color_depth')
    if (native.fonts?.families && native.fonts.families.length > (kernel.fontFamilyLimit ?? 64)) unsupported('fonts.families')
    if (native.fonts?.rules) {
      if (!kernel.fontRules) unsupported('fonts.rules')
      for (const { generic, script } of native.fonts.rules) {
        if (!kernel.fontRuleGenerics?.includes(generic)) unsupported('fonts.rules.generic')
        if (!kernel.fontRuleScripts?.includes(script)) unsupported('fonts.rules.script')
      }
    }
    if (native.graphics?.identity) unsupported('graphics.identity')
    if (native.graphics?.precision) unsupported('graphics.precision')
    for (const [api, surface] of Object.entries(native.graphics?.surfaces ?? {})) {
      if (typeof surface === 'object' && surface.identity) unsupported('graphics.surfaces.' + api + '.identity')
    }
    const gpu = native.graphics?.surfaces?.webgpu
    if (!kernel.webgpuSharedStageLimit && typeof gpu === 'object' && gpu.limits) {
      const limits = gpu.limits
      if (limits.maxStorageBuffersPerShaderStage === undefined &&
        (limits.maxStorageBuffersInVertexStage !== undefined || limits.maxStorageBuffersInFragmentStage !== undefined))
        unsupported('graphics.surfaces.webgpu.limits.maxStorageBuffersPerShaderStage')
    }
    if (native.canvas?.mode === 'seeded') unsupported('canvas.mode')
    if (native.local_network?.mode === 'block' && native.local_network.allow && !kernel.localNetworkAllow) unsupported('local_network.allow')
    const projected = kernel.supportedFields.includes('feature_set')
      ? { ...native, feature_set: { profile: 'stable' as const } } : native
    return { ...protocol, config: projected, switches: [] }
  }
  return { ...protocol, config: native, switches: fingerprintClaimSwitches(config, catalog) }
}

/** 生成待签名的环境。仅 Chromium 使用其内核专有的默认策略。 */
export function fingerprintEnvironment(
  config: FingerprintKernelConfig, profileId: string, proxyPassword?: string,
  engine: LaunchProtocol['engine'] = 'chromium'
) {
  const { proxy, ...rest } = config
  if (proxy?.username && !proxyPassword) throw new Error('代理密码缺失，请在配置里重新填写')
  return {
    schema_version: 1,
    profile_id: profileId,
    ...rest,
    ...(proxy && {
      proxy: { server: proxy.server, ...(proxy.username && { username: proxy.username, password: proxyPassword }) },
    }),
    ...(engine === 'chromium' && {
      automation: { mode: 'concealed' },
      feature_set: { profile: 'stable' },
    }),
  }
}

/** 内核的配置文件：含代理密码，只有当前用户可读，内核启动时读一次，之后删除。 */
export async function withEnvironmentFile<T>(
  directory: string,
  profileId: string,
  payload: string,
  ticket: string | undefined,
  use: (file: string) => Promise<T>
): Promise<T> {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const file = path.join(directory, `${profileId}.env.json`)
  // Write exactly the UTF-8 bytes whose digest was authorized. Only kernels
  // using the separate configuration ticket need a signed envelope.
  await writeFile(file, ticket === undefined ? payload : JSON.stringify({ payload, ticket }), { mode: 0o600 })
  try {
    return await use(file)
  } finally {
    await rm(file, { force: true })
  }
}

/**
 * 掩码的公网地址留空时启动才会取出口；校验只看形状，借一个公网地址让内核通过这一项，
 * 真正的值在启动时由 `matchFingerprintRegion` 写入。
 */
function withValidationExit(config: FingerprintKernelConfig): FingerprintKernelConfig {
  const { webrtc } = config
  return webrtc?.mode === 'masked' && !webrtc.public_ip
    ? { ...config, webrtc: { ...webrtc, public_ip: '8.8.4.4' } }
    : config
}

/**
 * 用内核校验配置：字体是否安装、标签是否符合平台，只有内核说了算。
 * `--fingerprint-validate` 跑完内核全部启动检查后以 0 退出，不开浏览会话，
 * 所以读的是不带票据的普通配置，release 内核也不验签（docs/launch-attestation.md）。
 */
export function validateFingerprintConfig(
  executable: string,
  config: FingerprintConfig,
  proxyPassword?: string,
  gpus?: readonly FingerprintGpu[],
  launchArgs: readonly string[] = []
): Promise<void> {
  return temporaryDirectory(async (directory) => {
    const profile = path.join(directory, 'profile')
    await mkdir(profile)
    const kernel = await kernelFingerprintConfig(executable, config, gpus, launchArgs)
    const environment = fingerprintEnvironment(withValidationExit(kernel.config), 'validate', proxyPassword, kernel.engine)
    const file = path.join(directory, 'validate.env.json')
    await writeFile(file, serializePayload(environment), { mode: 0o600 })
    // Linux m159 的无头启动会自动禁用 GPU。桌面预检在打开窗口前就退出，
    // 应按桌面模式校验，避免把无头模式附加的开关误报成用户配置冲突。
    const chromiumArgs = ['--no-first-run', '--no-default-browser-check']
    if (platform() !== 'linux') chromiumArgs.unshift('--headless=new')
    const child = spawn(
      executable,
      [
        `--fingerprint-config=${file}`,
        '--fingerprint-validate',
        ...launchArgs.filter(isProfileBadgeArg),
        `--user-data-dir=${profile}`,
        ...(kernel.engine === 'gecko' ? ['--headless'] : chromiumArgs),
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], env: browserChildEnvironment() }
    )
    let output = ''
    child.stderr.on('data', (chunk) => (output += String(chunk)))
    const timer = setTimeout(() => child.kill('SIGKILL'), 15_000)
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', resolve)
    }).finally(() => clearTimeout(timer))
    if (code === 0) return
    const failure = fingerprintFailure(output)
    if (failure) throw failure
    if (child.killed) throw new Error('内核校验超时，无法校验配置')
    throw new Error(`内核退出（${child.signalCode ?? code}），无法校验配置`)
  })
}
