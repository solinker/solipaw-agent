#!/usr/bin/env node
// Projects solibrowser's device templates, pairing rules and cross-platform rules for one milestone into catalog/<milestone>.json:
//   node scripts/sync-fingerprint-catalog.mjs <solibrowser>/versions/m157
// Keeps only what an environment needs; `automation` and `feature_set` are fixed by the launcher.
// Templates of the systems the editor can generate a device for: macOS, Windows and Linux desktops, Android phones and
// iPhones (when the kernel repository has them; pool `mobile`). The WSL2 sample is left out: it was measured under
// WSLg on Windows (`measured.environment`), not on a Linux desktop, yet its pool is `desktop`. The Ubuntu template brings the system's fonts, voices, keyboard and audio, while its GPU, CPU,
// memory and screen are replaced per device like a Windows build (its virgl label and VM screen are never used).
// Except for the version's MIT reference supplement, GPUs are not projected: the database table `fingerprint-gpus` (admin "指纹 GPU") is their only source. The models of
// webgl-gpu-catalog.json are read here only to tell which platforms a capability profile belongs to.
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'

const version = process.argv[2]
if (!version) throw new Error('Usage: sync-fingerprint-catalog.mjs <solibrowser>/versions/<milestone>')
const milestone = basename(version)
const read = async (file) => JSON.parse(await readFile(join(version, file), 'utf8'))
const manifest = await read('manifest.json')
if (manifest.milestone !== milestone || `m${manifest.full_version.split('.')[0]}` !== milestone)
  throw new Error('Device catalog directory and Chromium manifest do not match')
const optional = (file) => read(file).catch((error) => {
  if (error.code !== 'ENOENT') throw error
  return undefined
})
const merge = (base, over) => {
  const result = { ...base }
  for (const [key, value] of Object.entries(over)) {
    const objects = [value, base[key]].every((item) => item && typeof item === 'object' && !Array.isArray(item))
    result[key] = objects ? merge(base[key], value) : value
  }
  return result
}
async function load(id) {
  const template = await read(`profiles/templates/${id}.json`)
  if (!template.extends) return template
  const parent = await load(template.extends)
  return {
    ...parent,
    ...template,
    fingerprint: merge(parent.fingerprint, template.fingerprint),
    variants: template.variants ?? parent.variants,
  }
}
// Kernel builds: their capability files decide what a cross-platform claim has to hide.
const platforms = { 'macos-arm64': 'macos', 'windows-x64': 'windows', 'linux-x64': 'linux' }
const supported = new Set(['macos', 'windows', 'linux', 'android', 'ios'])
const names = (await readdir(join(version, 'profiles/templates'))).filter((name) => name.endsWith('.json'))
const wsl = new Set()
const templates = (
  await Promise.all(
    names.sort().map(async (name) => {
      const template = await load(name.slice(0, -5))
      if (/^WSL/i.test(template.measured?.environment ?? '')) wsl.add(template.template_id)
      const { automation: _automation, feature_set: _featureSet, coherence: _coherence, ...device } = template.fingerprint
      // 在虚拟机里采的模板（Ubuntu 的是 KVM + virgl）：虚拟显卡和虚拟屏幕本身就是检测信号，去掉，
      // 由编辑器按显卡目录和常见屏幕生成；默认指纹没有显卡目录，保持本机真实的显卡和屏幕。
      const renderer = device.graphics?.surfaces?.webgl2?.identity?.renderer_label ?? ''
      if (/\b(virgl|llvmpipe|SwiftShader)\b/i.test(renderer)) {
        delete device.graphics
        delete device.display
      }
      return {
        id: template.template_id,
        platform: template.platform,
        pool: template.pool,
        provenance: template.provenance,
        knownMismatch: template.known_mismatch ?? [],
        device,
        variants: template.variants ?? {},
      }
    })
  )
).filter((template) => supported.has(template.platform) && !wsl.has(template.id))
/**
 * 手机：solibrowser 的机型表（开发者工具的设备预设，`profiles/mobile-devices.json`）里真机上见过显卡字符串的机型，
 * 整台转成 `mobile` 池的模板：身份（Android 的精简 UA 和 UA-CH、iPhone 不发 UA-CH）、屏幕、触控点、显卡、CPU、内存、
 * 字体白名单（`profiles/mobile-fonts.json`）和 Safari 没有的接口一起带入。WebGPU 不在模板里：上限是这台电脑的，
 * 编辑器按跨系统的规则禁用。没有见过显卡字符串的机型不带入，编辑器里就不能选。
 */
const phoneTemplates = await (async () => {
  const devices = await read('profiles/mobile-devices.json').catch(() => null)
  const fonts = await read('profiles/mobile-fonts.json').catch(() => null)
  if (!devices || !fonts) return []
  return devices.phones
    .filter((phone) => phone.gpu)
    .map((phone) => {
      const identity = { mode: 'alias', vendor_label: phone.gpu.vendor, renderer_label: phone.gpu.renderer }
      return {
        id: phone.id,
        platform: phone.os,
        pool: 'mobile',
        provenance: 'devtools-preset',
        knownMismatch: [],
        device: {
          form_factor: 'mobile',
          display: phone.display,
          hardware: { ...devices.common.hardware, ...phone.hardware },
          // Android 的 Chrome 品牌和 UA-CH 一起报；iPhone 不发 UA-CH，不能写品牌。
          user_agent: { ...(phone.os === 'android' && { brand: 'Google Chrome' }), custom: phone.user_agent.custom },
          ...(phone.hide_apis && { hide_apis: phone.hide_apis }),
          graphics: { mode: 'profile', surfaces: { webgl1: { identity }, webgl2: { identity } } },
          fonts: { mode: 'generic_native_v1', families: fonts[phone.os] },
          ...(phone.os === 'android' && { network_info: { effective_type: '4g' } }),
        },
        variants: {},
      }
    })
})()
/**
 * 各系统的 Chrome 默认有哪些网页接口（`profiles/platform-features.json`，从运行时开关表生成）：声称别的系统时，
 * engine 关掉这台电脑多出来的（`--disable-blink-features`）。
 */
const platformFeatures = (await read('profiles/platform-features.json').catch(() => null))?.features ?? {}
const catalog = await read('profiles/webgl-gpu-catalog.json')
const models = catalog.vendors.flatMap((vendor) => vendor.models.map((model) => ({ vendor, model })))
// 整机搭配：按性能档给核数和内存，按形态决定电池（经验规则，见目录的 pairing_rules）。
const rules = catalog.pairing_rules ?? { by_performance_tier: {}, by_segment: {} }
const pairing = {
  tiers: Object.fromEntries(
    Object.entries(rules.by_performance_tier).map(([tier, rule]) => [tier, { cores: rule.cores, memoryGib: rule.memory_gib }])
  ),
  segments: Object.fromEntries(Object.entries(rules.by_segment).map(([segment, rule]) => [segment, { battery: rule.battery }])),
}
/**
 * 声称别的系统的 GPU 时，内核所在系统的后端多出来、目标系统真机没有的扩展和特性：内核只能在原生能力内
 * `deny`（名单是能力清单的 `webgl_common_extension_names`、`webgpu_feature_names`），加不出目标系统多的那些。
 * 各平台的能力取目录里实测过的后端（`capability_profiles`），按用这个后端的型号归到平台。
 */
const profiles = Object.entries(catalog.capability_profiles ?? {}).filter(([, profile]) => profile?.measured)
const profilePlatforms = (id) =>
  new Set(models.filter(({ model }) => model.capability_profile === id).flatMap(({ model }) => Object.keys(model.webgl).map((key) => platforms[key])))
const native = (platform, key) =>
  new Set(
    profiles
      .filter(([id]) => profilePlatforms(id).has(platform))
      .flatMap(([, profile]) => (profile[key] ?? []).map((name) => name.toLowerCase()))
  )
const capabilities = Object.fromEntries(
  await Promise.all(
    Object.entries(platforms).map(async ([file, platform]) => [platform, await read(`capabilities.${file}.json`).catch(() => null)])
  )
)
const crossPlatform = Object.values(platforms).flatMap((build) =>
  Object.values(platforms)
    .filter((gpu) => gpu !== build && capabilities[build])
    .map((gpu) => {
      const deny = (key, deniable) => {
        const target = native(gpu, key)
        const own = native(build, key)
        return target.size && own.size ? deniable.filter((name) => own.has(name) && !target.has(name)).sort() : []
      }
      const graphics = capabilities[build].graphics ?? {}
      return {
        build,
        gpu,
        webglExtensions: deny('webgl_extensions', graphics.webgl_common_extension_names ?? []),
        webgpuFeatures: deny('webgpu_features', graphics.webgpu_feature_names ?? []),
      }
    })
)
// Only exact observations are used in the editor. Other models in the same
// family are not observations, even if the manufacturer is identical.
const observations = await optional('profiles/webgl-family-params.json')
const measurements = Object.values(observations?.families ?? {})
  .filter((family) => family.measured && family.sample?.version === manifest.full_version)
  .map(({ sample, webgpu }) => ({
    renderer: sample.renderer, version: sample.version, subgroup: [webgpu.subgroup_min, webgpu.subgroup_max],
    limits: webgpu.configurable_limits,
  }))
const gpuMeasurements = measurements.length ? measurements : undefined
// Moltskin-Browser MIT data. Keep provenance and license with the offline catalog.
const reference = await optional('profiles/moltskin/graphics.json')
const moltskin = reference && { ...reference, fonts: await read('profiles/moltskin/fonts.json') }
if (moltskin) await writeFile(new URL('../catalog/Moltskin-LICENSE', import.meta.url), await readFile(join(version, 'profiles/moltskin/LICENSE')))
const output = new URL(`../catalog/${milestone}.json`, import.meta.url)
await writeFile(output, JSON.stringify({ milestone, templates: [...templates, ...phoneTemplates], pairing, crossPlatform, platformFeatures, gpuMeasurements, moltskin }, null, 1) + '\n')
console.log(`${milestone}: ${templates.length} templates, ${phoneTemplates.length} phones, ${Object.keys(platformFeatures).length} platform features, cross-platform ${JSON.stringify(crossPlatform)}`)
