import {
  applyFingerprintTemplate,
  fingerprintGpuGraphics,
  fingerprintGraphicsHasOverrides,
  fingerprintGpuIsIntelMac,
  fingerprintScreenArea,
  type FingerprintCatalog,
  type FingerprintConfig,
  type FingerprintKernel,
  type FingerprintPlatform,
  type FingerprintTemplate,
} from './fingerprint.js'

/** 编辑中的配置：形状与 `FingerprintConfig` 相同，JSON 字段没写完时暂存原文，保存时才校验。 */
export type FingerprintDraft = Record<string, unknown>

export function getIn(draft: FingerprintDraft, path: string): unknown {
  return path.split('.').reduce<unknown>(
    (node, key) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[key] : undefined),
    draft
  )
}
const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
/** 省略即原生，所以清空一个字段时也清掉因此变空的上级。 */
export function setIn(draft: FingerprintDraft, path: string, value: unknown): FingerprintDraft {
  const [key, ...rest] = path.split('.') as [string, ...string[]]
  const next = { ...draft }
  const child = rest.length ? setIn(isObject(draft[key]) ? draft[key] : {}, rest.join('.'), value) : value
  if (child === undefined || (isObject(child) && !Object.keys(child).length)) delete next[key]
  else next[key] = child
  return next
}

/** 改过图形上限或身份时，内核要求 `mode: profile`。 */
export function normalizeDraft(draft: FingerprintDraft): FingerprintDraft {
  const graphics = draft.graphics
  if (!isObject(graphics)) return draft
  if (fingerprintGraphicsHasOverrides(graphics)) return setIn(draft, 'graphics.mode', 'profile')
  if (graphics.mode === 'native') return draft
  // 仅保留原生精度时可省略 mode。清除最后一个覆盖项时同步清理空 profile。
  const implicit = graphics.precision === 'native' && !graphics.surfaces
  const empty = Object.keys(graphics).every((key) => key === 'mode')
  return setIn(draft, 'graphics.mode', implicit || empty ? undefined : 'native')
}
const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : isObject(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, canonical(value[key])])
        )
      : value
export const sameDraft = (first: unknown, second: unknown) =>
  JSON.stringify(canonical(first)) === JSON.stringify(canonical(second))

export function randomFingerprintSeed() {
  return [...crypto.getRandomValues(new Uint8Array(32))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}
export const randomItem = <Item>(items: readonly Item[]) =>
  items[crypto.getRandomValues(new Uint32Array(1))[0]! % items.length]!

export function hostLocale(language: string, timezone: string): NonNullable<FingerprintConfig['locale']> {
  const base = language.split('-')[0]!
  return { languages: base === language ? [language] : [language, base], timezone }
}
/**
 * 只替换设备，种子、代理、地区、WebRTC 和隐私设置属于这个环境；“浏览器与系统”里选的系统、系统版本和浏览器版本也保留，
 * 其余 UA 字段（架构、品牌）跟设备走。
 */
export function applyTemplate(
  draft: FingerprintDraft,
  template: FingerprintTemplate,
  kernel: FingerprintKernel
): FingerprintDraft {
  const { seed, proxy, locale, geolocation, webrtc, privacy, local_network, content_blocking, developer_tools, tls, user_agent } =
    draft as FingerprintConfig
  const applied = applyFingerprintTemplate(
    template,
    {
      seed,
      ...(proxy && { proxy }),
      ...(locale && { locale }),
      ...(geolocation && { geolocation }),
      ...(webrtc && { webrtc }),
      ...(privacy && { privacy }),
      ...(local_network && { local_network }),
      ...(content_blocking && { content_blocking }),
      ...(developer_tools && { developer_tools }),
      ...(tls && { tls }),
    },
    randomItem,
    kernel
  )
  // 声称的系统不跟着模板走（没有这个系统的数据时设备取自内核所在的系统，见 `deviceOs`）。
  const os = (draft as FingerprintConfig).os ?? applied.os
  // 手机的机型带着自己的身份（型号、系统版本、是否发 UA-CH），换机型就换身份。
  if (template.device.user_agent?.custom) return { ...applied, os }
  if (!user_agent?.version && !user_agent?.platform_version) return { ...applied, os }
  // 桌面的身份按原生写法存：用户选的浏览器版本和系统版本盖过模板带来的。
  return {
    ...applied,
    os,
    user_agent: {
      ...applied.user_agent,
      ...(user_agent.version && { version: user_agent.version }),
      ...(user_agent.platform_version && { platform_version: user_agent.platform_version }),
    },
  }
}
export const deviceSummary = ({ hardware, display }: Pick<FingerprintConfig, 'hardware' | 'display'>) =>
  [
    hardware?.hardware_concurrency && `${hardware.hardware_concurrency}C`,
    hardware?.device_memory_gib && `${hardware.device_memory_gib}G`,
    display?.width && `${display.width}×${display.height}`,
  ]
    .filter(Boolean)
    .join(' · ')
/**
 * 分辨率、缩放比和可用区一起写：宽高是 CSS 像素，物理分辨率是宽高乘缩放比，只有成对才是真实存在的屏幕；
 * 可用区不是用户的设置。宽高都没有时回到真实屏幕，整个 `display` 去掉：留着缩放比、色域会和真实屏幕矛盾。
 * 宽高没填完时不写可用区。
 */
export function withResolution(
  draft: FingerprintDraft,
  platform: FingerprintPlatform,
  width?: number,
  height?: number,
  scale?: number
): FingerprintDraft {
  if (!width && !height) return setIn(draft, 'display', undefined)
  const kept = Object.entries((draft.display ?? {}) as object).filter(
    ([key]) => !/^(width|height|avail_)/.test(key) && (scale === undefined || key !== 'device_scale_factor')
  )
  return setIn(draft, 'display', {
    ...Object.fromEntries(kept),
    ...(scale !== undefined && { device_scale_factor: scale }),
    ...(width && { width }),
    ...(height && { height }),
    ...(width && height && width >= 320 && height >= 200 && fingerprintScreenArea(platform, width, height)),
  })
}
export function selectedGpu(catalog: FingerprintCatalog, draft: FingerprintDraft) {
  if (catalog.kernel.engine === 'gecko') {
    const selection = draft.gpu_selection as FingerprintConfig['gpu_selection']
    const os = draft.os ?? catalog.kernel.platform
    return selection?.engine === 'gecko' && selection.platform === os
      ? catalog.gpus.find((gpu) => gpu.platform === os && gpu.id === selection.gpuId)
      : undefined
  }
  const renderer = getIn(draft, 'graphics.surfaces.webgl2.identity.renderer_label')
  return renderer ? catalog.gpus.find((gpu) => gpu.webgl.renderer === renderer) : undefined
}
// 内置样本只对应采集时的完整版本和渲染器，同家族的其它型号不能套用。
export function measuredGraphics(catalog: FingerprintCatalog, renderer: string | undefined) {
  return catalog.gpuMeasurements?.find((item) =>
    item.version === catalog.kernel.chromiumVersion && item.renderer === renderer)
}

export type WebgpuMode = 'webgl' | 'native' | 'disabled'
export function webgpuMode(draft: FingerprintDraft): WebgpuMode {
  const webgpu = getIn(draft, 'graphics.surfaces.webgpu')
  if (webgpu === 'unavailable') return 'disabled'
  return getIn(draft, 'graphics.surfaces.webgpu.identity.mode') === 'alias' ? 'webgl' : 'native'
}
/** “基于 WebGL”取选中 GPU 在目录里的 WebGPU 身份；没有选 GPU 时没有可跟随的身份。 */
export function withWebgpu(draft: FingerprintDraft, catalog: FingerprintCatalog, mode: WebgpuMode): FingerprintDraft {
  if (mode === 'disabled') return setIn(draft, 'graphics.surfaces.webgpu', 'unavailable')
  if (mode === webgpuMode(draft)) return draft
  const gpu = mode === 'webgl' && selectedGpu(catalog, draft)
  const identity = gpu ? getIn(fingerprintGpuGraphics(gpu), 'surfaces.webgpu.identity') : undefined
  return normalizeDraft(setIn(draft, 'graphics.surfaces.webgpu.identity', identity))
}
/** 选 GPU 只替换身份：手动设置的上限和 WebGPU 的取值方式保留，第一次选 GPU 时 WebGPU 跟随 WebGL。 */
export function withGpu(draft: FingerprintDraft, catalog: FingerprintCatalog, id: string): FingerprintDraft {
  const gpu = catalog.gpus.find((item) => item.id === id)
  const replacement = gpu ? fingerprintGpuGraphics(gpu) : {}
  const follow =
    webgpuMode(draft) === 'webgl' || (getIn(draft, 'graphics.surfaces.webgpu') === undefined && !selectedGpu(catalog, draft))
  let graphics = draft
  for (const api of ['webgl1', 'webgl2', ...(follow ? ['webgpu'] : [])]) {
    const path = `surfaces.${api}.identity`
    if (gpu || getIn(draft, `graphics.${path}.mode`) === 'alias')
      graphics = setIn(graphics, `graphics.${path}`, getIn(replacement, path))
  }
  // Intel Mac 的 UA-CH 架构是 x86，Apple 芯片是 arm（内核 macOS x64 的 strict 按它检查 GPU）；只在需要变的时候写。
  const intelMac = Boolean(gpu && fingerprintGpuIsIntelMac(gpu))
  const architecture = getIn(graphics, 'user_agent.architecture')
  const chosen =
    gpu?.platform === 'macos' && !getIn(graphics, 'user_agent.custom') && (intelMac ? architecture !== 'x86' : architecture === 'x86')
      ? setIn(graphics, 'user_agent.architecture', intelMac ? 'x86' : 'arm')
      : graphics
  return normalizeDraft(chosen)
}

export type ProxyFields = { scheme: string; host: string; port: string }
/** 按文本拆开而不是用 `URL`：`URL` 会吞掉默认端口（`http://host:80` 的端口读出来是空的）。 */
export function proxyFields(server: string | undefined): ProxyFields {
  if (!server) return { scheme: 'none', host: '', port: '' }
  const match = /^([a-z][a-z0-9+.-]*):\/\/(\[[^\]]*\]|[^:/]*)(?::(\d*))?/i.exec(server.trim())
  return match
    ? { scheme: match[1]!.toLowerCase(), host: match[2]!, port: match[3] ?? '' }
    : { scheme: 'http', host: '', port: '' }
}
export const proxyServer = ({ scheme, host, port }: ProxyFields) =>
  host.trim() ? `${scheme}://${host.trim()}${port ? `:${port}` : ''}` : ''

/**
 * WebRTC 替换和代理 UDP 对代理的要求，和契约校验同一条规则：还缺代理（`proxy`）或缺 SOCKS5（`socks5`），满足时为空。
 * 用代理配置（`pooled`）时有代理，是不是 SOCKS5 要到保存（池里的代理）或启动（分组）时才知道。
 */
export function webrtcProxyNeed(mode: string | undefined, server: string | undefined, pooled = false): 'proxy' | 'socks5' | undefined {
  if ((mode !== 'masked' && mode !== 'proxy_udp') || pooled) return undefined
  if (!proxyFields(server).host.trim()) return 'proxy'
  return mode === 'proxy_udp' && !server?.trim().startsWith('socks5:') ? 'socks5' : undefined
}

/** 逗号或换行分隔的名单。 */
export const splitList = (text: string) =>
  text
    .split(/[,，\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
export const fieldId = (path: string) => `fp-${path.replaceAll('.', '-')}`
/** 校验错误的路径 → 文案；表单、JSON 字段都按字段路径显示，名单里某一项的错误算到整个名单上。 */
export function issuesByPath(issues: readonly { path: readonly PropertyKey[]; message: string }[]) {
  return Object.fromEntries(
    issues.map((issue) => [
      issue.path.filter((key) => key !== 'config' && typeof key !== 'number').map(String).join('.'),
      issue.message,
    ])
  )
}
/** 一次校验的结果：`values` 是当时的表单内容。 */
export type CheckedFields = { issues: Record<string, string>; values: FingerprintDraft }
/** 这些错误牵涉一组字段，改其中任何一个都算处理过。 */
const issueScope = (path: string) =>
  path.startsWith('display.') ? 'display' : path === 'proxy.password' ? 'proxy' : path
/** 还没处理的错误：字段改了，它的错误才消失，其他字段的标记留到下次校验。 */
export function openIssues({ issues, values }: CheckedFields, current: FingerprintDraft) {
  return Object.fromEntries(
    Object.entries(issues).filter(([path]) =>
      sameDraft(getIn(values, issueScope(path)), getIn(current, issueScope(path)))
    )
  )
}

/** 真实存在的屏幕：宽高是 CSS 像素，物理分辨率 = 宽高 × 缩放比。单独换分辨率不换缩放比会得到不存在的组合。 */
export type ScreenPreset = { width: number; height: number; scale: number; extended?: boolean }
export const screenPresets: Record<FingerprintPlatform, readonly ScreenPreset[]> = {
  macos: [
    { width: 1440, height: 900, scale: 2 },
    { width: 1470, height: 956, scale: 2, extended: true },
    { width: 1512, height: 982, scale: 2 },
    { width: 1710, height: 1107, scale: 2, extended: true },
    { width: 1728, height: 1117, scale: 2, extended: true },
    { width: 2240, height: 1260, scale: 2, extended: true },
    { width: 1920, height: 1080, scale: 1 },
    { width: 1920, height: 1080, scale: 2 },
    { width: 2560, height: 1440, scale: 1 },
    { width: 2560, height: 1440, scale: 2 },
    { width: 3440, height: 1440, scale: 1 },
  ],
  windows: [
    { width: 1366, height: 768, scale: 1 },
    { width: 1536, height: 864, scale: 1.25 },
    { width: 1920, height: 1080, scale: 1 },
    { width: 1280, height: 720, scale: 1.5 },
    { width: 2048, height: 1152, scale: 1.25 },
    { width: 2560, height: 1440, scale: 1 },
    { width: 1920, height: 1080, scale: 2 },
    { width: 2560, height: 1440, scale: 1.5 },
  ],
  // GNOME 在 Wayland 上默认 100%，4K 屏常用 200%，笔记本和 4K 也有人开分数缩放（125%、150%）；
  // Chrome 走原生 Wayland，devicePixelRatio 就是这个缩放比。
  linux: [
    { width: 1920, height: 1080, scale: 1 },
    { width: 2560, height: 1440, scale: 1 },
    { width: 1366, height: 768, scale: 1 },
    { width: 3440, height: 1440, scale: 1 },
    { width: 1536, height: 864, scale: 1.25 },
    { width: 1920, height: 1080, scale: 2 },
    { width: 2560, height: 1440, scale: 1.5 },
  ],
}
export const presetKey = ({ width, height, scale }: ScreenPreset) => `${width}×${height}@${scale}`
/** 缩放比要在内核允许的范围内（macOS 只有 1 和 2）。 */
export const presetsFor = (platform: FingerprintPlatform, scales: readonly number[]) =>
  screenPresets[platform].filter((preset) => scales.includes(preset.scale))
export const physicalSize = ({ width, height, scale }: ScreenPreset) =>
  `${Math.round(width * scale)}×${Math.round(height * scale)}`
const pixelCount = ({ width, height, scale }: ScreenPreset) => width * height * scale ** 2
/** 只对菜单排序，保留各系统的首选预设。同一像素尺寸按缩放比升序排列。 */
export const compareScreenSize = (a: ScreenPreset, b: ScreenPreset) =>
  pixelCount(a) - pixelCount(b) || a.width * a.scale - b.width * b.scale || a.scale - b.scale

// 额外的显示模式只供手选，不改变新建设备或随机换机时的屏幕分布。
const manualScreens: readonly ScreenPreset[] = [
  { width: 1280, height: 720, scale: 1 },
  { width: 1280, height: 800, scale: 1, extended: true },
  { width: 1366, height: 768, scale: 1 },
  { width: 1440, height: 900, scale: 1 },
  { width: 1600, height: 900, scale: 1 },
  { width: 1680, height: 1050, scale: 1, extended: true },
  { width: 1920, height: 1200, scale: 1 },
  { width: 3440, height: 1440, scale: 1 },
  { width: 3840, height: 2160, scale: 1, extended: true },
]

export function resolutionOptions(platform: FingerprintPlatform, scales: readonly number[]) {
  const options = presetsFor(platform, scales)
  const keys = new Set(options.map(presetKey))
  if (scales.includes(1)) options.push(...manualScreens.filter((item) => !keys.has(presetKey(item))))
  return options
}
/** Chrome 的 ClientHello 里的顺序，内核写什么顺序就发什么顺序。 */
export const tlsCiphers = [
  { id: 4865, version: '13', name: 'TLS_AES_128_GCM_SHA256' },
  { id: 4866, version: '13', name: 'TLS_AES_256_GCM_SHA384' },
  { id: 4867, version: '13', name: 'TLS_CHACHA20_POLY1305_SHA256' },
  { id: 49195, version: '12', name: 'ECDHE_ECDSA_AES_128_GCM_SHA256' },
  { id: 49199, version: '12', name: 'ECDHE_RSA_AES_128_GCM_SHA256' },
  { id: 49196, version: '12', name: 'ECDHE_ECDSA_AES_256_GCM_SHA384' },
  { id: 49200, version: '12', name: 'ECDHE_RSA_AES_256_GCM_SHA384' },
  { id: 52393, version: '12', name: 'ECDHE_ECDSA_CHACHA20_POLY1305' },
  { id: 52392, version: '12', name: 'ECDHE_RSA_CHACHA20_POLY1305' },
  { id: 49171, version: '12', name: 'ECDHE_RSA_AES_128_CBC_SHA' },
  { id: 49172, version: '12', name: 'ECDHE_RSA_AES_256_CBC_SHA' },
  { id: 156, version: '12', name: 'RSA_AES_128_GCM_SHA256' },
  { id: 157, version: '12', name: 'RSA_AES_256_GCM_SHA384' },
  { id: 47, version: '12', name: 'RSA_AES_128_CBC_SHA' },
  { id: 53, version: '12', name: 'RSA_AES_256_CBC_SHA' },
] as const
/** 开启后全部保留，用户再逐项禁用。 */
export const allTlsCiphers = {
  mode: 'custom',
  ciphers13: tlsCiphers.filter((item) => item.version === '13').map((item) => item.id),
  ciphers12: tlsCiphers.filter((item) => item.version === '12').map((item) => item.id),
}
/** 禁用或恢复一个密码套件，保持 Chrome 的顺序。内核拒绝空列表，调用方保证每组至少留一项。 */
export function withTlsCipher(kept: readonly number[], version: '12' | '13', id: number, enabled: boolean) {
  return tlsCiphers
    .filter((item) => item.version === version && (item.id === id ? enabled : kept.includes(item.id)))
    .map((item) => item.id)
}
/**
 * 基于 IP 加“始终允许”：内核要求 `allow` 配固定坐标，配置又要始终是内核接受的形状，所以先放占位坐标，
 * 启动时 `matchFingerprintRegion` 换成出口的坐标。查不到出口时读到的是占位坐标，不会暴露真实位置。
 */
export const ipAllowGeolocation = { mode: 'fixed', latitude: 0, longitude: 0, accuracy: 1000, permission: 'allow' }
export const languagePresets = [
  { value: 'zh-CN,zh', label: '简体中文 · zh-CN' },
  { value: 'zh-TW,zh', label: '繁體中文 · zh-TW' },
  { value: 'en-US,en', label: 'English (US) · en-US' },
  { value: 'en-GB,en', label: 'English (UK) · en-GB' },
  { value: 'ja-JP,ja', label: '日本語 · ja-JP' },
  { value: 'ko-KR,ko', label: '한국어 · ko-KR' },
  { value: 'de-DE,de', label: 'Deutsch · de-DE' },
  { value: 'fr-FR,fr', label: 'Français · fr-FR' },
  { value: 'es-ES,es', label: 'Español · es-ES' },
  { value: 'pt-BR,pt', label: 'Português · pt-BR' },
  { value: 'it-IT,it', label: 'Italiano · it-IT' },
  { value: 'nl-NL,nl', label: 'Nederlands · nl-NL' },
  { value: 'pl-PL,pl', label: 'Polski · pl-PL' },
  { value: 'ru-RU,ru', label: 'Русский · ru-RU' },
  { value: 'tr-TR,tr', label: 'Türkçe · tr-TR' },
  { value: 'ar-SA,ar', label: 'العربية · ar-SA' },
  { value: 'hi-IN,hi', label: 'हिन्दी · hi-IN' },
  { value: 'th-TH,th', label: 'ไทย · th-TH' },
  { value: 'vi-VN,vi', label: 'Tiếng Việt · vi-VN' },
  { value: 'id-ID,id', label: 'Bahasa Indonesia · id-ID' },
  { value: 'ms-MY,ms', label: 'Bahasa Melayu · ms-MY' },
]
export const timezones = ['UTC', ...Intl.supportedValuesOf('timeZone')].map((value) => ({ value, label: value }))
