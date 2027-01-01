import { cpus, totalmem } from 'node:os'
import { CHROMIUM_KERNEL, withCatalogGpus, type FingerprintKernel } from '@solipaw/contracts'
import { loadFingerprintCatalog } from '@solipaw/engine'

/**
 * First-run editor only. These defaults constrain the form to desktop presets available in
 * the bundled catalog. Launch always describes the installed executable independently.
 */
export async function localEditorCatalog() {
  const target = CHROMIUM_KERNEL.slice(1)
  const descriptor: FingerprintKernel = {
    engine: 'chromium', revision: 'draft', chromiumVersion: target + '.0.0.0',
    platform: process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux',
    ...(process.arch === 'arm64' || process.arch === 'x64' ? { arch: process.arch } : {}),
    maxHardwareConcurrency: Math.max(1, cpus().length),
    deviceMemoryGib: [1, 2, 4, 8, 16, 32].filter(value => value * 768 * 1024 ** 2 <= totalmem()),
    deviceScaleFactors: [1, 1.25, 1.5, 1.75, 2], colorDepths: [24, 30],
    webglCompute: true, webglInteger: true, platformAuthenticator: true,
    webrtcModes: ['native', 'block', 'masked', 'proxy_udp'], geolocationPermission: true,
    webgpuUnavailable: true, doNotTrack: true, localNetwork: true, contentBlocking: true,
    developerTools: true, tlsCustom: false, customEmptyPlatformVersion: true, formFactors: ['desktop'],
  }
  const catalog = await loadFingerprintCatalog(descriptor)
  if (catalog.milestone !== CHROMIUM_KERNEL) throw new Error('未找到匹配的离线设备模板')
  const sample = catalog.gpuMeasurements?.find(item => item.version.startsWith(target + '.'))
  if (sample) descriptor.chromiumVersion = sample.version
  return withCatalogGpus(catalog, [])
}
