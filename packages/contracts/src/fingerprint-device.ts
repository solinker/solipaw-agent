import { CHROMIUM_KERNEL, isFirefoxKernel } from './browser-kernel-release.js'
import { newFingerprintSync, type FingerprintProfile } from './browser-binding.js'
import {
  chromiumGraphicsProblem,
  fingerprintClaimProblem,
  fingerprintClaimedOs,
  fingerprintConfigGpu,
  fingerprintConfigSchema,
  fingerprintDefaultLaunchArgs,
  fingerprintDevicePool,
  fingerprintFormFactorOf,
  fingerprintGpuIsIntelMac,
  fingerprintGpuProblem,
  fingerprintGpuUsable,
  fingerprintIsDesktopOs,
  fingerprintKernelConfig,
  fingerprintKernelFormFactors,
  fingerprintKernelIos,
  fingerprintKernelLinux,
  fingerprintMemoryOptions,
  fingerprintOsHints,
  fingerprintOses,
  fingerprintOsesOf,
  fingerprintPlatformSchema,
  fingerprintRegionFields,
  fingerprintScaleFactors,
  fingerprintScreenArea,
  firefoxDesktopTargets,
  firefoxRenderingDefaults,
  profileBadgeSwitches,
  type FingerprintCatalog,
  type FingerprintConfig,
  type FingerprintDesktopOs,
  type FingerprintGpu,
  type FingerprintOs,
  type FingerprintPlatform,
  type FingerprintTemplate,
} from './fingerprint.js'
import { milestoneOf, platformVersions, withEngine, withOs, type UserAgent } from './fingerprint-browser.js'
import {
  applyTemplate,
  getIn,
  presetsFor,
  randomFingerprintSeed,
  randomItem,
  sameDraft,
  selectedGpu,
  setIn,
  withGpu,
  withResolution,
  withWebgpu,
  type FingerprintDraft,
} from './fingerprint-draft.js'
import { withFirefoxGraphics } from './firefox-graphics.js'
import { chipFit, coreOptions, hardwareSpec } from './fingerprint-hardware.js'

/**
 * 草稿声称的系统（`config.os`，还没校验，形状按配置读）。保存的配置都写着它，换电脑、换内核都不变；
 * 只有还没生成设备的新草稿没有，按这台电脑的内核算。
 */
export const draftOs = (draft: FingerprintDraft, build: FingerprintPlatform) =>
  fingerprintClaimedOs(draft as { os?: FingerprintOs }, build)

/** 配置路径所属的编辑器分类；跨平台更新时只替换设备类字段，网络和其余设置沿用原值。 */
export type FingerprintFieldCategory = 'common' | 'device' | 'network' | 'data' | 'extensions' | 'sync' | 'advanced'
const advancedRoots = new Set([
  'launchArgs',
  ...Object.values(profileBadgeSwitches),
  'privacy',
  'local_network',
  'content_blocking',
  'developer_tools',
  'tls',
])
export function fingerprintCategoryOfPath(path: string): FingerprintFieldCategory {
  const root = path.split('.')[0]
  if (root === 'name' || root === 'remark' || root === 'startup' || root === 'kernel')
    return 'common'
  if (root === 'sync') return 'sync'
  if (root === 'cookies') return 'data'
  if (root === 'extensions') return 'extensions'
  if (root === 'seed' || root === 'os' || root === 'user_agent') return 'device'
  if (root === 'proxy' || root === 'proxyPool' || root === 'webrtc') return 'network'
  if (root === 'locale' || root === 'geolocation' || root === 'ipMatch' || root === 'network_info')
    return 'network'
  if (root && advancedRoots.has(root)) return 'advanced'
  return 'device'
}
/** 只取设备类字段，供换平台、换设备和撤销时合并到现有配置。 */
export function deviceFields(draft: FingerprintDraft) {
  return Object.fromEntries(
    Object.entries(draft).filter(([key]) => fingerprintCategoryOfPath(key) === 'device')
  )
}
export function replaceDevice(draft: FingerprintDraft, device: FingerprintDraft) {
  const kept = Object.entries(draft).filter(([key]) => fingerprintCategoryOfPath(key) !== 'device')
  return { ...Object.fromEntries(kept), ...deviceFields(device) }
}

// Firefox 只提供桌面身份。快捷设置和设备页使用同一组目标系统。
export const deviceOses = (catalog: FingerprintCatalog) =>
  catalog.kernel.engine === 'gecko' ? fingerprintOsesOf('desktop') : fingerprintOses

/** 一个系统不能选时缺的是哪一条，文案见 `osMissingReasons`。 */
export type OsMissing = 'desktop-identity' | 'mobile-kernel' | 'ios-identity' | 'linux-identity' | 'template' | 'gpu' | 'memory'
export const osMissingReasons: Record<OsMissing, string> = {
  'mobile-kernel': '内核不支持手机模式',
  'desktop-identity': '该内核仅支持本机桌面系统',
  'ios-identity': '内核版本过低，无法声称 iPhone',
  'linux-identity': '内核版本过低，无法声称 Linux',
  template: '没有可用的机型',
  gpu: '没有可用的显卡数据',
  memory: '本机不支持 Mac 模板要求的至少 8 GB 内存',
}
/**
 * 声称一个系统能做到什么程度。内核所在的系统是原生的（`native`）。别的桌面系统要目录里有它的设备模板、
 * 数据库里有它启用的 GPU，才能生成一台各项对得上的设备，但字体渲染、显卡参数和滚动条仍来自这台电脑（`cross`）。
 * 手机（`mobile`）要内核能原生模拟手机形态、目录里有这个系统的机型（整机模板，显卡跟着机型，不查数据库）；
 * iPhone 再要内核能不发 UA-CH、能隐藏 Safari 没有的接口；Linux 要内核能报空的系统版本（`fingerprintKernelLinux`）。
 * 这些是内核和数据真的做不到，缺任何一条都不能选（`unavailable`），`missing` 是按“内核 → 目录 → 数据库”的顺序
 * 第一条缺的。能选的跨系统和手机都可能被识别，编辑器在选项下面写明（`osRisk`）。
 */
export type OsSupport =
  | { status: 'native' | 'cross' | 'mobile' }
  | { status: 'unavailable'; missing: OsMissing }
export function osSupport(catalog: FingerprintCatalog, os: FingerprintOs): OsSupport {
  const { kernel } = catalog
  if (os === kernel.platform) return { status: 'native' }
  const mobile = fingerprintFormFactorOf(os) === 'mobile'
  if (kernel.engine === 'gecko') {
    // Firefox 按目标系统生成桌面身份，不使用 Chromium 的 UA-CH、手机模式和整机模板。
    if (mobile) return { status: 'unavailable', missing: 'mobile-kernel' }
    if (!firefoxDesktopTargets(kernel)) return { status: 'unavailable', missing: 'desktop-identity' }
    return { status: 'cross' }
  }
  if (os === 'macos' && !fingerprintMemoryOptions(kernel.deviceMemoryGib, os).length)
    return { status: 'unavailable', missing: 'memory' }
  const missing: OsMissing | undefined =
    mobile && !fingerprintKernelFormFactors(kernel).includes('mobile')
      ? 'mobile-kernel'
      : os === 'ios' && !fingerprintKernelIos(kernel)
        ? 'ios-identity'
        : os === 'linux' && !fingerprintKernelLinux(kernel)
          ? 'linux-identity'
          : !fingerprintDevicePool(catalog.templates, os).length
          ? 'template'
          : !mobile && !catalog.gpus.some((gpu) => gpu.status === 'active' && gpu.platform === os)
            ? 'gpu'
            : undefined
  return missing ? { status: 'unavailable', missing } : { status: mobile ? 'mobile' : 'cross' }
}
const isPlatform = (os: FingerprintOs): os is FingerprintPlatform =>
  (fingerprintPlatformSchema.options as readonly string[]).includes(os)
/**
 * 桌面设备的数据取自哪个系统：能跨系统声称的系统用它自己的，没有数据的（旧配置里声称的 Linux）用内核所在的系统。
 * 手机的设备由机型整台带入，不经过这里。
 */
export const deviceOs = (catalog: FingerprintCatalog, os: FingerprintOs): FingerprintPlatform =>
  isPlatform(os) && (catalog.kernel.engine === 'gecko' || osSupport(catalog, os).status === 'cross')
    ? os : catalog.kernel.platform
/**
 * 选了这个系统后写在选项下面的风险（琥珀色）。内核所在的系统没有；别的桌面系统的字体渲染、显卡参数和滚动条
 * 来自这台电脑；Android 手机由内核按开发者工具的设备模式模拟，中等可信；iPhone 的引擎仍是 Chromium，低可信。
 */
export function osRisk(catalog: FingerprintCatalog, os: FingerprintOs): string | undefined {
  const status = osSupport(catalog, os).status
  if (status === 'native' || status === 'unavailable') return undefined
  if (os === 'ios') return '容易被识别：内核是 Chromium，CSS、脚本引擎和网络特征都不是 Safari 的。'
  if (os === 'android') return '可能被识别：中等可信。屏幕、触控和身份按机型，字体渲染和显卡参数仍来自 {build}。'
  return '可能被识别：只改网页读到的身份和设备，字体渲染、显卡参数和滚动条仍来自 {build}。'
}
/** 桌面系统的身份和设备表（UA 系统段、系统版本、CPU 和内存的常见取值）；手机由机型整台带入，不经过这里。 */
export function desktopOs(os: FingerprintOs): FingerprintDesktopOs | undefined {
  return fingerprintIsDesktopOs(os) ? os : undefined
}
/** 保存的是设备参数。同参数的型号共用一个选项，重载时不会误报为其中某一款。 */
export function phonesFor(catalog: FingerprintCatalog, os: FingerprintOs) {
  const groups: (FingerprintTemplate & { modelIds: string[] })[] = []
  if (fingerprintFormFactorOf(os) !== 'mobile') return groups
  for (const phone of fingerprintDevicePool(catalog.templates, os)) {
    const match = groups.find((item) =>
      sameDraft(item.device, phone.device) && sameDraft(item.variants, phone.variants))
    if (match) match.modelIds.push(phone.id)
    else groups.push({ ...phone, modelIds: [phone.id] })
  }
  return groups
}
export function draftPhone(draft: FingerprintDraft, catalog: FingerprintCatalog) {
  const os = draftOs(draft, catalog.kernel.platform)
  const { user_agent, display } = draft as { user_agent?: { custom?: unknown }; display?: unknown }
  return phonesFor(catalog, os).find(
    (phone) => sameDraft(phone.device.display, display) &&
      sameDraft(getIn(withEngine(phone.device, catalog.kernel.chromiumVersion), 'user_agent.custom'), user_agent?.custom)
  )
}
/**
 * 声称这个系统时能选的 GPU：只有启用的。已下线的不再供选择，但仍在 `catalog.gpus` 里，
 * 因为已保存的配置引用着它们的字符串（`selectedGpu` 和声称别的系统时的检查都按全部查）。
 */
export function gpusFor(catalog: FingerprintCatalog, os: FingerprintOs) {
  const target = deviceOs(catalog, os)
  return catalog.gpus.filter((gpu) => gpu.status === 'active' && gpu.platform === target &&
    (catalog.kernel.engine === 'gecko' || fingerprintGpuUsable(gpu, catalog.kernel)))
}

/** 按网页采样的份额加权。整个池子没有份额，或 Mac 目录缺少全部 Apple 份额时等概率。 */
export function weightedGpu(pool: readonly FingerprintGpu[]): FingerprintGpu | undefined {
  if (!pool.length) return undefined
  const weighted = pool.filter((gpu) => gpu.share)
  if (!weighted.length || (pool.some((gpu) => gpu.chip) && !weighted.some((gpu) => gpu.chip))) return randomItem(pool)
  const total = weighted.reduce((sum, gpu) => sum + gpu.share!, 0)
  let point = (crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32) * total
  return weighted.find((gpu) => (point -= gpu.share!) < 0) ?? weighted.at(-1)
}

function anotherValue(values: readonly number[], current: unknown) {
  const others = values.filter((value) => value !== current)
  return randomItem(others.length ? others : values)
}

/** 按 GPU 的性能档随机取一组常见的 CPU 和内存，不超过这台电脑。 */
function withPairedHardware(
  draft: FingerprintDraft,
  catalog: FingerprintCatalog,
  gpu: FingerprintGpu | undefined,
  os: FingerprintDesktopOs,
  previous?: FingerprintDraft
): FingerprintDraft {
  const { kernel } = catalog
  const spec = hardwareSpec(gpu, catalog.pairing, os)
  if (kernel.engine === 'gecko' && !kernel.supportedFields.includes('hardware')) return draft
  if (!spec && !previous) return draft
  const cores = chipFit(coreOptions(os, spec, kernel.maxHardwareConcurrency), spec?.cores)
  const memory = chipFit(fingerprintMemoryOptions(kernel.deviceMemoryGib, os), spec?.memoryGib)
  const next = setIn(draft, 'hardware.hardware_concurrency',
    anotherValue(cores, previous && getIn(previous, 'hardware.hardware_concurrency')))
  return memory.length ? setIn(next, 'hardware.device_memory_gib',
    anotherValue(memory, previous && getIn(previous, 'hardware.device_memory_gib'))) : next
}

/** 笔记本的电池：一半插着电、充满，一半在用电池（目录的 `pairing.segments`）；台式机保持模板的插着电、满电。 */
function withBattery(draft: FingerprintDraft, catalog: FingerprintCatalog, gpu: FingerprintGpu): FingerprintDraft {
  if (catalog.pairing.segments[gpu.segment]?.battery !== 'configured') return draft
  const [plugged, level, time] = crypto.getRandomValues(new Uint32Array(3))
  return setIn(
    draft,
    'battery',
    plugged! % 2
      ? { charging: true, level: 1 }
      : { charging: false, level: (40 + (level! % 56)) / 100, discharging_time: 3600 + (time! % 14400) }
  )
}

/** 这个系统常见的屏幕：分辨率、缩放比和可用区（菜单栏、任务栏）一起换。 */
function withScreen(
  draft: FingerprintDraft,
  catalog: FingerprintCatalog,
  os: FingerprintPlatform,
  previous?: FingerprintDraft
): FingerprintDraft {
  const presets = presetsFor(os, fingerprintScaleFactors(catalog.kernel.deviceScaleFactors, os))
  if (!presets.length) return draft
  const display = previous?.display as { width?: number; height?: number; device_scale_factor?: number } | undefined
  const others = presets.filter(({ width, height, scale }) =>
    width !== display?.width || height !== display.height || scale !== display.device_scale_factor)
  const preset = randomItem(others.length ? others : presets)
  return withResolution(draft, os, preset.width, preset.height, preset.scale)
}

/** 同系统换机只改设备参数和种子。保留用户选择的噪声、字体、媒体、UA 和网络策略。 */
export function randomDevice(draft: FingerprintDraft, catalog: FingerprintCatalog): FingerprintDraft {
  const { kernel } = catalog
  const os = draftOs(draft, kernel.platform)
  let next: FingerprintDraft = { ...draft, os, seed: randomFingerprintSeed() }
  if (!fingerprintIsDesktopOs(os)) {
    const phones = phonesFor(catalog, os)
    if (!phones.length) return draft
    const current = draftPhone(draft, catalog)
    const others = phones.filter((phone) => phone.id !== current?.id)
    const phone = randomItem(others.length ? others : phones)
    // 手机的 UA、触控、显卡和屏幕由同一机型决定。沿用本轮配置里的电池状态和噪声开关。
    const device = withEngine(applyTemplate(next, phone, kernel), kernel.chromiumVersion)
    for (const key of ['form_factor', 'user_agent', 'hardware', 'display', 'graphics', 'hide_apis'])
      next = setIn(next, key, device[key])
    return kernel.webgpuUnavailable ? withWebgpu(next, catalog, 'disabled') : next
  }

  const platform = deviceOs(catalog, os)
  const firefox = kernel.engine === 'gecko'
  const current = selectedGpu(catalog, draft)
  const pool = gpusFor(catalog, os).filter((item) => firefox || platform !== 'macos' || item.chip)
  const others = pool.filter((item) => item.id !== current?.id)
  const gpu = firefox && !kernel.webglMetadata ? undefined : weightedGpu(others.length ? others : pool)
  if (gpu) {
    next = firefox ? withFirefoxGraphics(next, catalog, { type: 'model', gpu }) : withGpu(next, catalog, gpu.id)
    // 从笔记本换到台式机后不能保留放电状态。
    if (!firefox && draft.battery && catalog.pairing.segments[gpu.segment]?.battery === 'native')
      next = setIn(next, 'battery', { charging: true, level: 1 })
  }
  next = withPairedHardware(next, catalog, gpu ?? current, platform, draft)
  if (!firefox || kernel.supportedFields.includes('display')) next = withScreen(next, catalog, platform, draft)
  // 修复旧配置中明确属于其他系统的模板，不覆盖自定义字体。
  if (!firefox) {
    const source = fontsOs(catalog, draft.fonts)
    if (source && source !== platform) next = setIn(next, 'fonts', deviceFonts(catalog, os))
    if (current && current.platform !== os && os !== kernel.platform && kernel.webgpuUnavailable)
      next = withWebgpu(next, catalog, 'disabled')
  }
  return next
}

/** 已有 Chromium 设备中，字段缺省也表示用户选择跟随原生。只有首次生成才采用模板开关。 */
function keepDevicePreferences(draft: FingerprintDraft, generated: FingerprintDraft) {
  if (!draftHasDevice(draft)) return generated
  let next = generated
  for (const key of ['canvas', 'webgl_image', 'audio', 'text_metrics', 'media'])
    next = setIn(next, key, draft[key])
  return next
}

/** 新建和切换系统才套用整机模板，保留环境的种子。 */
function generateDevice(
  draft: FingerprintDraft,
  catalog: FingerprintCatalog,
  os: FingerprintOs
): FingerprintDraft {
  const claimed = setIn(draft, 'os', os)
  if (catalog.kernel.engine === 'gecko') {
    if (osSupport(catalog, os).status === 'unavailable') return draft
    const switching = os !== draftOs(draft, catalog.kernel.platform)
    const target = switching ? setIn(claimed, 'user_agent', undefined) : claimed
    if (!catalog.kernel.webglMetadata || !draft.gpu_selection) return target
    return withFirefoxGraphics(target, catalog, { type: 'device', gpu: weightedGpu(gpusFor(catalog, os)) })
  }
  if (fingerprintFormFactorOf(os) === 'mobile') return withPhone(draft, catalog, randomItem(phonesFor(catalog, os)))
  const platform = deviceOs(catalog, os)
  const template = randomItem(fingerprintDevicePool(catalog.templates, platform))
  let next = keepDevicePreferences(draft, applyTemplate(claimed, template, catalog.kernel))
  // 只有首次生成设备时采用模板连接类型。已有设备省略此字段表示用户选择跟随本机。
  if (draftHasDevice(draft) || draft.network_info) next = setIn(next, 'network_info', draft.network_info)
  if (platform !== 'macos') {
    const gpu = weightedGpu(gpusFor(catalog, platform))
    if (gpu)
      next = withBattery(withPairedHardware(withGpu(next, catalog, gpu.id), catalog, gpu, platform), catalog, gpu)
    next = withScreen(next, catalog, platform)
  }
  return os !== catalog.kernel.platform && catalog.kernel.webgpuUnavailable
    ? withWebgpu(next, catalog, 'disabled')
    : next
}

/**
 * 换成一台手机：机型（整机模板）带来身份、屏幕、触控点、显卡、CPU、内存、字体和 Safari 没有的接口，
 * 种子、代理和地区保留（`applyTemplate`）。WebGPU 禁用：上限是这台电脑显卡的。Android 有电池接口，
 * 一半插着电、充满，一半在用电池；iPhone 的电池接口被隐藏。
 */
export function withPhone(draft: FingerprintDraft, catalog: FingerprintCatalog, phone: FingerprintTemplate | undefined) {
  if (!phone) return draft
  const target = setIn(setIn(draft, 'os', phone.platform), 'user_agent', undefined)
  const applied = keepDevicePreferences(draft, applyTemplate(target, phone, catalog.kernel))
  let next = withEngine(setIn(applied, 'network_info', draft.network_info), catalog.kernel.chromiumVersion)
  if (phone.platform === 'android') {
    const [plugged, level, time] = crypto.getRandomValues(new Uint32Array(3))
    next = setIn(
      next,
      'battery',
      plugged! % 2
        ? { charging: true, level: 1 }
        : { charging: false, level: (30 + (level! % 66)) / 100, discharging_time: 3600 + (time! % 28800) }
    )
  }
  return catalog.kernel.webgpuUnavailable ? withWebgpu(next, catalog, 'disabled') : next
}

/** 换系统：身份（UA、navigator.platform、UA-CH）和整台设备一起换成这个系统的，网页读到的各项才对得上。 */
export function withOsDevice(draft: FingerprintDraft, catalog: FingerprintCatalog, os: FingerprintOs) {
  if (osSupport(catalog, os).status === 'unavailable') return draft
  if (catalog.kernel.engine !== 'gecko' && !fingerprintDevicePool(catalog.templates, os).length) return draft
  const desktop = desktopOs(os)
  if (!desktop || catalog.kernel.engine === 'gecko') return generateDevice(draft, catalog, os)
  // 从手机换回桌面：手机的身份和形态整个不要（iPhone 不发 UA-CH，不能带品牌和版本）。
  const current = draft.user_agent as UserAgent | undefined
  const phone = Boolean(current?.custom)
  const identity = setIn(
    phone ? setIn(draft, 'form_factor', undefined) : draft,
    'user_agent',
    withOs(phone ? undefined : current, desktop)
  )
  return generateDevice(identity, catalog, os)
}

// 文件快照与这组启动参数只适用于 Chromium；Firefox 会话保存在本机。
export const newKernelOptions = (kernel?: string) => isFirefoxKernel(kernel)
  ? { sync: [], launchArgs: [], ipMatch: [] }
  : { sync: [...newFingerprintSync], launchArgs: [...fingerprintDefaultLaunchArgs], ipMatch: [...fingerprintRegionFields] }

/** Firefox 新配置只启用该构建支持的渲染设置，不复用 Chromium 身份和启动开关。 */
function initialDevice(draft: FingerprintDraft, catalog: FingerprintCatalog): FingerprintDraft {
  return catalog.kernel.engine === 'gecko'
    ? { ...firefoxRenderingDefaults(catalog.kernel), ...draft, os: catalog.kernel.platform }
    : generateDevice(draft, catalog, catalog.kernel.platform)
}

/**
 * 新配置：Chromium 使用本机系统的设备模板、地区默认跟随出口 IP；Firefox 使用原生设备与地区。
 * `kernel` 是建的时候挑好的内核（`pickBrowserKernel`），`catalog` 要是它的能力。
 */
export function createFingerprintDraft(name: (seed: string) => string, catalog?: FingerprintCatalog, kernel?: string): FingerprintProfile {
  const seed = randomFingerprintSeed()
  const milestone = kernel ?? (catalog ? milestoneOf(catalog) : CHROMIUM_KERNEL)
  return {
    id: crypto.randomUUID(),
    revision: 1,
    name: name(seed.slice(0, 6)),
    kernel: milestone,
    ...newKernelOptions(milestone),
    // 新建的配置默认关闭端口扫描保护（写明 native）；内核省略时是保护，已有配置省略的不变。
    config: {
      ...(catalog ? initialDevice({ seed }, catalog) : { seed }),
      local_network: { mode: 'native' },
    } as FingerprintProfile['config'],
  }
}

/** 草稿里有没有设备：新建时内核还没装，还没生成设备的草稿没有 `os`。 */
export const draftHasDevice = (draft: FingerprintDraft) => (draft as { os?: unknown }).os !== undefined

/**
 * 新建时内核还没装、还没有设备的草稿，内核装好读到能力后补上一台这个内核所在系统的设备（同 `createFingerprintDraft`），
 * 种子和别的设置保留；已经有设备的原样返回。
 */
export function withInitialDevice(draft: FingerprintDraft, catalog: FingerprintCatalog, previousDefaults?: FingerprintDraft): FingerprintDraft {
  if (!previousDefaults) return draftHasDevice(draft) ? draft : initialDevice(draft, catalog)
  // 新草稿跨引擎时替换原模板，保留种子、代理和已手动改过的连接类型。
  const generated = initialDevice({ seed: draft.seed }, catalog)
  const network = sameDraft(draft.network_info, previousDefaults.network_info) ? generated.network_info : draft.network_info
  return setIn(replaceDevice(draft, generated), 'network_info', network)
}

/** 这个系统的设备模板的字体白名单（“默认”）；同一系统的模板用同一份。 */
export const deviceFonts = (catalog: FingerprintCatalog, os: FingerprintOs) =>
  catalog.templates.find((template) => template.platform === deviceOs(catalog, os))?.device.fonts
/** 字体白名单是哪个系统的模板的；改过的白名单不属于任何系统。 */
export const fontsOs = (catalog: FingerprintCatalog, fonts: unknown) =>
  catalog.templates.find((template) => template.device.fonts && sameDraft(template.device.fonts, fonts))?.platform

/** 别的系统常见、网页拿来区分系统的字体；只用来举例说明白名单加不出来的字体。 */
const telltaleFonts = [
  'Segoe UI',
  'Microsoft YaHei',
  'SimSun',
  'Calibri',
  'Consolas',
  'PingFang SC',
  'Helvetica Neue',
  'Menlo',
  'Apple Color Emoji',
]
/**
 * 声称别的系统时白名单能做到的：只能隐藏，不能加出这台电脑没有的字体。两份模板都有的字体才能出现，
 * 其余那个系统的字体网页查不到。按这台电脑所在系统的模板估算，没算用户自己装的字体。
 */
export function fontCoverage(catalog: FingerprintCatalog, os: FingerprintOs) {
  if (osSupport(catalog, os).status !== 'cross') return undefined
  const claimed = deviceFonts(catalog, os)?.families ?? []
  const own = new Set(deviceFonts(catalog, catalog.kernel.platform)?.families ?? [])
  const missing = claimed.filter((family) => !own.has(family))
  const examples = telltaleFonts.filter((family) => missing.includes(family))
  return {
    total: claimed.length,
    shared: claimed.length - missing.length,
    examples: (examples.length ? examples : missing).slice(0, 3),
  }
}

type SurfaceIdentity = { mode?: string; vendor_label?: string; renderer_label?: string; architecture_label?: string }
const surfaceIdentityOf = (surface: unknown): SurfaceIdentity | undefined =>
  surface && typeof surface === 'object' ? (surface as { identity?: SurfaceIdentity }).identity : undefined
const profileDeviceError = (platform: FingerprintPlatform, message: string) =>
  new Error(`无法生成 ${platform} 平台配置：${message}`)

/** 校验生成结果和编辑器生成规则一致，并补上内核 strict 对同系统配置的检查。 */
function profileDeviceProblem(config: FingerprintConfig, catalog: FingerprintCatalog, platform: FingerprintPlatform): string | undefined {
  if (config.os !== platform) return '声称的系统与目标平台不一致'
  const parsed = fingerprintConfigSchema.safeParse(config)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return issue ? `${issue.path.join('.') || 'config'}：${issue.message}` : '配置校验失败'
  }
  const value = parsed.data
  if (catalog.kernel.engine === 'gecko') {
    const problem = fingerprintClaimProblem(value, catalog)
    return problem?.message
  }
  if (value.form_factor === 'mobile' || value.hide_apis) return '桌面设备的形态或接口与目标平台不一致'
  const userAgent = value.user_agent
  if (!userAgent || userAgent.custom) return '桌面设备需要原生的浏览器身份'
  if (platform === 'linux' ? userAgent.platform_version !== undefined : !userAgent.platform_version)
    return '浏览器身份的系统版本与目标平台不匹配'
  if (platform !== 'linux' && !platformVersions[platform].some(({ value: version }) => version === userAgent.platform_version))
    return '浏览器身份的系统版本不属于目标平台'
  const gpu = selectedGpu(catalog, value)
  if (!gpu) return osMissingReasons.gpu
  if (gpu.platform !== platform) return '显卡不属于目标平台'
  if (!fingerprintGpuUsable(gpu, catalog.kernel)) return '当前内核不能使用这块显卡'
  const gpuProblem = fingerprintGpuProblem({
    platform: gpu.platform,
    ...(gpu.chip && { chip: gpu.chip }),
    webglVendor: gpu.webgl.vendor,
    webglRenderer: gpu.webgl.renderer,
    ...(gpu.webgpu && { webgpuVendor: gpu.webgpu.vendor, webgpuArchitecture: gpu.webgpu.architecture }),
  })
  if (gpuProblem) return gpuProblem
  const configGpu = fingerprintConfigGpu(value, catalog.gpus)
  if (!configGpu || configGpu.id !== gpu.id) return '图形身份与目录中的显卡不一致'
  const expectedArchitecture = platform === 'macos' && !fingerprintGpuIsIntelMac(gpu) ? 'arm' : 'x86'
  if (userAgent.architecture !== expectedArchitecture) return '浏览器身份的架构与 GPU 或目标平台不匹配'
  const surfaces = value.graphics?.surfaces
  const webglIdentities = [surfaces?.webgl1, surfaces?.webgl2].map(surfaceIdentityOf)
  const aliased = webglIdentities.filter((identity) => identity?.mode === 'alias')
  if (
    aliased.length !== 2 ||
    aliased.some((identity) =>
      identity!.vendor_label !== gpu.webgl.vendor || identity!.renderer_label !== gpu.webgl.renderer)
  )
    return 'WebGL 1 和 WebGL 2 必须使用目录中同一块显卡的标签'
  const webgpuIdentity = surfaceIdentityOf(surfaces?.webgpu)
  if (
    webgpuIdentity?.mode === 'alias' &&
    (!gpu.webgpu ||
      webgpuIdentity.vendor_label !== gpu.webgpu.vendor ||
      webgpuIdentity.renderer_label !== gpu.webgpu.vendor ||
      webgpuIdentity.architecture_label !== gpu.webgpu.architecture)
  )
    return 'WebGPU 身份与目录中的显卡不一致'
  const display = value.display
  if (!display?.width || !display.height) return '缺少完整的屏幕参数'
  if (display.device_scale_factor !== undefined && !fingerprintScaleFactors([display.device_scale_factor], platform).length)
    return '屏幕缩放比与目标平台不匹配'
  const area = fingerprintScreenArea(platform, display.width, display.height)
  if (
    (display.avail_left !== undefined && display.avail_left !== area.avail_left) ||
    (display.avail_top !== undefined && display.avail_top !== area.avail_top) ||
    (display.avail_width !== undefined && display.avail_width !== area.avail_width) ||
    (display.avail_height !== undefined && display.avail_height !== area.avail_height)
  )
    return '屏幕可用区域与目标平台不匹配'
  const hardware = value.hardware
  if (!hardware?.hardware_concurrency || !hardware.device_memory_gib) return '缺少完整的硬件参数'
  if (hardware.hardware_concurrency > catalog.kernel.maxHardwareConcurrency) return 'CPU 核数超过本机上限'
  if (!catalog.kernel.deviceMemoryGib.includes(hardware.device_memory_gib)) return '内存超过本机可声明的上限'
  if (!fingerprintMemoryOptions([hardware.device_memory_gib], platform).length) return '内存与目标平台不匹配'
  if (!value.fonts) return '缺少目标平台的字体配置'
  const problem = fingerprintClaimProblem(value, catalog)
  if (problem) return problem.message
  const graphicsProblem = chromiumGraphicsProblem(value, catalog.kernel)
  if (graphicsProblem) return graphicsProblem.message
  const launch = fingerprintKernelConfig(value, catalog)
  if (platform !== catalog.kernel.platform && fingerprintIsDesktopOs(platform)) {
    const hints = launch.user_agent?.custom?.hints
    if (!hints || hints.platform !== fingerprintOsHints[platform] || hints.architecture !== expectedArchitecture)
      return '跨系统浏览器身份与目标平台不匹配'
  }
  return undefined
}

/** 把重新生成的设备字段写回现有配置，保留代理、地区、隐私和高级设置。 */
export function replaceProfileDeviceConfig(
  current: Pick<FingerprintProfile, 'config' | 'kernel'>,
  generated: FingerprintConfig,
  targetKernel: FingerprintProfile['kernel']
): FingerprintConfig {
  // 换内核时使用目标内核支持的模板，避免把另一引擎或版本的专有字段带过去。
  const device = current.kernel === targetKernel && !isFirefoxKernel(targetKernel)
    ? keepDevicePreferences(current.config, generated)
    : generated
  return replaceDevice(current.config, device) as FingerprintConfig
}

/**
 * 为指定桌面平台生成一份完整、自洽的配置。复用编辑器的设备模板、GPU、硬件搭配、屏幕和字体生成规则，
 * 并像保存前一样校验内核平台支持、显卡格式和浏览器身份。目标平台不可用或生成结果不完整时明确失败。
 */
export function generateProfileDevice(catalog: FingerprintCatalog, platform: FingerprintPlatform): FingerprintConfig {
  const support = osSupport(catalog, platform)
  if (support.status === 'unavailable') throw profileDeviceError(platform, osMissingReasons[support.missing])
  const gecko = catalog.kernel.engine === 'gecko'
  if (!gecko) {
    if (!fingerprintDevicePool(catalog.templates, platform).length)
      throw profileDeviceError(platform, osMissingReasons.template)
    if (!gpusFor(catalog, platform).length)
      throw profileDeviceError(platform, osMissingReasons.gpu)
  }
  const generated = withOsDevice({
    seed: randomFingerprintSeed(),
    ...(gecko ? firefoxRenderingDefaults(catalog.kernel) : {}),
  }, catalog, platform) as FingerprintConfig
  const problem = profileDeviceProblem(generated, catalog, platform)
  if (problem) throw profileDeviceError(platform, problem)
  return fingerprintConfigSchema.parse(generated)
}
