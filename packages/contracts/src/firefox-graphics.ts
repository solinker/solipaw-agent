import {
  fingerprintGpuSampleFor,
  firefoxGpuLabels,
  firefoxSampleWebgl,
  firefoxSampleWebgpu,
  type FingerprintCatalog,
  type FingerprintConfig,
  type FingerprintGpu,
} from './fingerprint.js'
import { getIn, normalizeDraft, selectedGpu, setIn, type FingerprintDraft } from './fingerprint-draft.js'
import { hardwareSpec, withChipHardware } from './fingerprint-hardware.js'

export const webgl = 'graphics.webgl.metadata'
export const webgpu = 'graphics.webgpu.metadata'
export const adapter = 'graphics.surfaces.webgpu'
const renderer = 'graphics.webgl.renderer_info'
export type FirefoxWebglMode = 'native' | 'hidden' | 'custom' | 'hardware' | 'sample'
export type FirefoxWebgpuMode = 'native' | 'disabled' | 'custom' | 'webgl' | 'sample'

/** 显式引用才代表硬件或样本。旧配置即使标签相同也仍是自定义，不因目录刷新而改写。 */
export function firefoxGraphics(draft: FingerprintDraft, catalog: FingerprintCatalog) {
  const selection = draft.gpu_selection as FingerprintConfig['gpu_selection']
  const gpu = selectedGpu(catalog, draft)
  // 重新打开配置时应用当时选用的样本版本，不借用更新补丁版本的标签。
  const sample = gpu && fingerprintGpuSampleFor(selection?.version
    ? { ...gpu, samples: gpu.samples?.filter((item) => item.version === selection.version) }
    : gpu, catalog.kernel)
  const labels = getIn(draft, webgl)
  const info = getIn(draft, webgpu)
  const glMode: FirefoxWebglMode = getIn(draft, renderer) === false ? 'hidden'
    : labels ? selection?.webgl ?? 'custom' : 'native'
  const gpuMode: FirefoxWebgpuMode = getIn(draft, adapter) === 'unavailable' ? 'disabled'
    : info === 'webgl' ? 'webgl' : info ? selection?.webgpu ?? 'custom' : 'native'
  return { gpu, sample, glMode, gpuMode, selection }
}

type GraphicsChange =
  | { type: 'model' | 'device'; gpu: FingerprintGpu | undefined }
  | { type: 'webgl'; mode: FirefoxWebglMode }
  | { type: 'webgpu'; mode: FirefoxWebgpuMode }

/** 一次更新绑定和实际标签。WebGPU 只在显式选择关联或样本时跟随机型。 */
export function withFirefoxGraphics(draft: FingerprintDraft, catalog: FingerprintCatalog, change: GraphicsChange) {
  const current = firefoxGraphics(draft, catalog)
  const choosing = 'gpu' in change
  const gpu = choosing ? change.gpu : current.gpu
  if (gpu?.platform === 'android') return draft
  const sample = choosing ? gpu && fingerprintGpuSampleFor(gpu, catalog.kernel) : current.sample
  const glSample = sample && firefoxSampleWebgl(sample)
  const gpuSample = sample && firefoxSampleWebgpu(sample)
  let glMode = current.glMode
  let gpuMode = current.gpuMode
  let next = draft
  if (choosing) {
    // 已明确选过本机或隐藏时，换硬件也不重新公开 WebGL 标签。
    if (glMode !== 'hidden' && !(current.selection && glMode === 'native'))
      glMode = !gpu ? 'native' : glSample && glMode !== 'hardware' ? 'sample' : 'hardware'
    if ((gpuMode === 'sample' && !gpuSample) || (change.type === 'device' && gpuMode === 'custom')) gpuMode = 'native'
  } else if (change.type === 'webgl') glMode = change.mode
  else gpuMode = change.mode

  if (change.type !== 'webgpu') {
    const labels = glMode === 'custom' ? getIn(draft, webgl) ?? { vendor: '', renderer: '' }
      : glMode === 'sample' ? glSample : glMode === 'hardware' && gpu ? firefoxGpuLabels(gpu) : undefined
    next = setIn(next, renderer, glMode === 'hidden' ? false : undefined)
    next = setIn(next, webgl, labels)
    if (!labels && gpuMode === 'webgl') gpuMode = 'native'
  }
  if (change.type === 'webgpu' || current.gpuMode !== gpuMode || (choosing && gpuMode === 'sample')) {
    if (gpuMode === 'disabled') {
      next = setIn(next, adapter, 'unavailable')
      next = setIn(next, 'graphics.webgpu', undefined)
    } else {
      if (current.gpuMode === 'disabled') next = setIn(next, adapter, undefined)
      const info = gpuMode === 'sample' ? gpuSample : gpuMode === 'webgl' ? 'webgl'
        : gpuMode === 'custom' ? current.gpuMode === 'sample' ? getIn(draft, webgpu) : {
          vendor: getIn(next, webgl + '.vendor') ?? '',
          description: getIn(next, webgl + '.renderer') ?? '',
        } : undefined
      next = setIn(next, webgpu, info)
    }
  }
  const sampled = glMode === 'sample' || gpuMode === 'sample'
  const selection: FingerprintConfig['gpu_selection'] = gpu && (sampled || glMode !== 'custom') ? {
    gpuId: gpu.id, platform: gpu.platform, engine: 'gecko',
    ...(glMode === 'hardware' || glMode === 'sample' ? { webgl: glMode } : {}),
    ...(gpuMode === 'sample' && { webgpu: gpuMode }),
    ...(sampled && { version: sample?.version ?? current.selection?.version }),
  } : undefined
  next = normalizeDraft(setIn(next, 'gpu_selection', selection))
  return choosing && gpu
    ? withChipHardware(next, hardwareSpec(gpu, catalog.pairing, gpu.platform), catalog.kernel, gpu.platform)
    : next
}
