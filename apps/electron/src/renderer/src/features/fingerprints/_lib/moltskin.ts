import {
  type FingerprintCatalog,
  type FingerprintConfig,
  type FingerprintOs,
  fingerprintScaleFactors,
  desktopOs,
  gpusFor,
  setIn,
  withGpu,
  withResolution,
  type FingerprintDraft,
} from '@solipaw/contracts'

type Source = NonNullable<FingerprintCatalog['moltskin']>
type Device = Source['devices'][number]

// Match profiles/font-tier.mjs and the MIT package gate (catalog/Moltskin-LICENSE).
function mix(x: number) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return (x ^ (x >>> 16)) >>> 0
}
export function packageFonts(fonts: NonNullable<FingerprintConfig['fonts']>, pool: Source['fonts']['macos'], seed?: string) {
  const key = seed ? parseInt(seed.slice(0, 8), 16) : 0
  const ratio = key && mix(key ^ 0x464e5431) % 100 >= 15 ? 20 + mix(key ^ 0x464e5432) % 56 : 0
  const core = new Set([...pool.core, ...(fonts.rules ?? []).map((rule) => rule.family.toLowerCase())])
  const families = fonts.families?.filter((family) => {
    const name = family.toLowerCase()
    const id = pool.optional[name]
    return core.has(name) || (id !== undefined && mix(key ^ Math.imul(id, 0x9e3779b1) ^ 0x464e5433) % 100 < ratio)
  })
  return families?.length ? { ...fonts, families } : undefined
}

/** List every distinct upstream pairing that fits this kernel. Window size is managed by the browser. */
export function deviceChoices(catalog: FingerprintCatalog, os: FingerprintOs) {
  const platform = desktopOs(os)
  const { kernel, moltskin } = catalog
  if (!platform || !moltskin) return []
  const scales = fingerprintScaleFactors(kernel.deviceScaleFactors, os)
  const pool = gpusFor(catalog, os)
  return moltskin.devices.filter((device) => device.platform === os).map((device: Device) => {
    const source = moltskin.gpus.find((item) => item.name === device.gpu)
    const gpu = source && pool.find((item) => item.webgl.renderer === source.renderer && item.webgl.vendor === source.vendor)
    const variants: { description: string; apply(draft: FingerprintDraft): FingerprintDraft }[] = []
    const seen = new Set<string>()
    for (const [cores, screen] of device.variants) {
      const [width, height, depth, scale] = screen.split(/[x@]/).map(Number)
      if (!width || !height || !depth || !scale || (device.gpu && !gpu) ||
          cores > kernel.maxHardwareConcurrency || !scales.includes(scale) || !kernel.colorDepths.includes(depth)) continue
      for (const memory of device.memory) {
        const id = [cores, screen, memory].join('/')
        if (!kernel.deviceMemoryGib.includes(memory) || seen.has(id)) continue
        seen.add(id)
        variants.push({
          description: `${cores} CPU · ${memory} GB · ${width}×${height} @${scale}x`,
          apply(draft: FingerprintDraft) {
            let next = withResolution(draft, platform, width, height, scale)
            next = setIn(next, 'display.color_depth', depth)
            next = setIn(next, 'hardware.hardware_concurrency', cores)
            next = setIn(next, 'hardware.device_memory_gib', memory)
            return gpu ? withGpu(next, catalog, gpu.id) : next
          },
        })
      }
    }
    return { device, variants, ...variants[0] }
  })
}
