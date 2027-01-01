import {
  type FingerprintCatalog,
  getIn,
  measuredGraphics,
  selectedGpu,
  webgpuMode,
  type FingerprintDraft,
  browserVersionProblem,
  osName,
  draftOs,
  draftPhone,
  fontsOs,
  osSupport,
  chipFit,
  chipOf,
  coreOptions,
} from '@solipaw/contracts'

/** `message` 是待翻译的原文，`values` 是它的变量；`path` 决定点了以后滚到哪个分类。 */
export type IdentityWarning = { path: string; message: string; values: Record<string, string | number> }

/**
 * 互相对不上、网站能据此认出不是真实设备的设置。内核照样接受，所以只提示，不拦保存。
 * 按推荐设置（换系统、换一台设备）不会出现对不上的设备；声称别的系统时，改不掉的差异也写在这里。
 * 旧配置里的设备对不上声称的系统时不自动改（网站可能已经记住了它），提示用户点“换一台设备”。
 */
export function identityWarnings(draft: FingerprintDraft, catalog: FingerprintCatalog): IdentityWarning[] {
  const { platform, chromiumVersion, maxHardwareConcurrency, deviceMemoryGib, webgpuUnavailable } = catalog.kernel
  const os = draftOs(draft, platform)
  // 手机的显卡跟着机型，不在 GPU 目录里。
  const phone = draftPhone(draft, catalog)
  const gpu = selectedGpu(catalog, draft)
  const customWebgl = catalog.kernel.engine === 'gecko' &&
    (getIn(draft, 'graphics.webgl.metadata') || getIn(draft, 'graphics.webgl.renderer_info') === false)
  const values = { os: osName[os], build: osName[platform], gpu: gpu?.name ?? '' }
  const warnings: IdentityWarning[] = []
  const warn = (path: string, message: string, extra: Record<string, string | number> = {}) =>
    warnings.push({ path, message, values: { ...values, ...extra } })
  const fixable = osSupport(catalog, os).status !== 'unavailable'
  if (os !== platform)
    warn('os', '声称的系统是 {os}，但字体渲染、emoji、滚动条和表单控件仍是 {build} 的。')
  if (phone && getIn(draft, 'graphics.surfaces.webgl2') !== undefined)
    warn('graphics', 'WebGL 的参数上限和渲染结果仍来自这台电脑的显卡，网站拿显卡型号对照能看出差异。')
  else if (gpu && gpu.platform !== os)
    warn(
      'graphics',
      fixable
        ? 'WebGL 显卡 {gpu} 是 {gpuOs} 的型号，和声称的 {os} 不符。点“换一台设备”按 {os} 重新生成。'
        : 'WebGL 显卡 {gpu} 是 {gpuOs} 的型号，和声称的 {os} 不符。',
      { gpuOs: osName[gpu.platform] }
    )
  else if (!gpu && !customWebgl && os !== platform)
    warn(
      'graphics',
      fixable
        ? 'WebGL 显卡是这台电脑的真实型号（{build}），和声称的 {os} 不符。点“换一台设备”按 {os} 重新生成。'
        : 'WebGL 显卡是这台电脑的真实型号（{build}），和声称的 {os} 不符。'
    )
  else if (gpu && os !== platform && catalog.kernel.engine !== 'gecko')
    warn('graphics', 'WebGL 的参数上限和渲染结果仍来自这台电脑的显卡，网站拿显卡型号对照能看出差异。')
  // 下线的型号不再供选择，但配置里已经在用它，网站可能已经记住了；提示换，不自动换。
  if (gpu?.status === 'retired')
    warn('graphics', 'WebGL 显卡 {gpu} 已下线，不再供选择，仍可继续使用；想换时点“换一个 GPU”。')
  // Firefox 设备栏已统一说明 WebGL 和 WebGPU 的本机能力边界。
  const sample = measuredGraphics(catalog, gpu?.webgl.renderer)
  const surface = 'graphics.surfaces.webgpu'
  if (sample && webgpuMode(draft) !== 'disabled') {
    const min = getIn(draft, surface + '.identity.subgroup_min_size')
    const max = getIn(draft, surface + '.identity.subgroup_max_size')
    if (min !== undefined && (min !== sample.subgroup[0] || max !== sample.subgroup[1]))
      warn(surface, '子组范围与同型号实测值 {range} 不符。修改标签不会改变着色器的实际执行宽度。', { range: sample.subgroup.join('–') })
    for (const [key, measured] of Object.entries(sample.limits)) {
      const path = surface + '.limits.' + key
      const value = getIn(draft, path)
      if (typeof value === 'number' && measured !== undefined && value > measured)
        warn(path, '{key} 超过同型号实测值 {measured}，请核对本机能力。', { key, measured })
    }
  }
  if (catalog.kernel.engine !== 'gecko' && os !== platform && webgpuUnavailable && webgpuMode(draft) !== 'disabled')
    warn('graphics.surfaces.webgpu', 'WebGPU 暴露的是这台电脑显卡的能力，声称别的系统时建议禁用。')
  const fontOs = fontsOs(catalog, draft.fonts)
  if (fontOs && fontOs !== os)
    warn(
      'fonts',
      fixable
        ? '字体白名单是 {fontOs} 的，和声称的 {os} 不符。点“换一台设备”按 {os} 重新生成。'
        : '字体白名单是 {fontOs} 的，和声称的 {os} 不符。',
      { fontOs: osName[fontOs] }
    )
  const version = getIn(draft, 'user_agent.version') as string | undefined
  if (version && browserVersionProblem(version, chromiumVersion))
    warn('user_agent.version', '浏览器版本 {version} 与内核 {engine} 不匹配。', { version, engine: chromiumVersion })
  // Apple 芯片只有固定的配置；这台电脑装不下时取最接近的一项，不算对不上。
  const chip = os === 'macos' ? chipOf(gpu) : undefined
  if (chip && os === 'macos') {
    const cores = getIn(draft, 'hardware.hardware_concurrency') as number | undefined
    if (cores !== undefined && !chipFit(coreOptions(os, chip, maxHardwareConcurrency), chip.cores).includes(cores))
      warn('hardware.hardware_concurrency', '{gpu} 没有 {count} 核的配置。', { count: cores })
    const memory = getIn(draft, 'hardware.device_memory_gib') as number | undefined
    if (memory !== undefined && !chipFit(deviceMemoryGib, chip.memoryGib).includes(memory))
      warn('hardware.device_memory_gib', '{gpu} 没有 {memory} GB 内存的配置。', { memory })
  }
  return warnings
}
