import {
  fingerprintMemoryOptions,
  type FingerprintDesktopOs,
  type FingerprintGpu,
  type FingerprintOs,
  type FingerprintPairing,
} from './fingerprint.js'
import { setIn, type FingerprintDraft } from './fingerprint-draft.js'

/** 一块 GPU 所属的整机能有的 CPU 核数和内存（按 `navigator.deviceMemory` 的口径：向下取 2 的幂，内核上限 32）。 */
export type ChipSpec = { cores: readonly number[]; memoryGib: readonly number[] }

/**
 * Apple 芯片只有固定的几种核数和内存配置：M2 配 10 核、M1 配 32 GB 这类组合在真机上不存在。
 * WebGL 渲染器字符串里写的是芯片名，所以选 GPU 就决定了 CPU 和内存能选什么。
 * 配置跟着 GPU 存在数据库里（`FingerprintGpu.chip`，后台启用 Apple 型号时必填），加新芯片不用改代码。
 * Windows 的显卡可以搭任何 CPU，不做限制。
 */
export const chipOf = (gpu: FingerprintGpu | undefined): ChipSpec | undefined =>
  gpu?.platform === 'macos' ? gpu.chip : undefined
/**
 * 组装机的显卡不限定 CPU 和内存，但整机有常见的搭配：入门卡配 4 到 8 核、8 到 16 GB，高端卡配 8 到 32 核
 * （目录的 `pairing.tiers`，经验规则，不是人群测量）。随机生成设备和换 GPU 时按它取值，不算对不上。
 */
export const pairingOf = (gpu: FingerprintGpu | undefined, pairing: FingerprintPairing): ChipSpec | undefined =>
  gpu && !(gpu.platform === 'macos' && gpu.vendor === 'Apple') ? pairing.tiers[gpu.tier] : undefined
/** 声称这个系统时 GPU 所属整机的配置：Apple 芯片的 Mac 看芯片，其余（含 Intel Mac，核显和 Radeon Pro 按性能档）看搭配。 */
export const hardwareSpec = (gpu: FingerprintGpu | undefined, pairing: FingerprintPairing, os: FingerprintOs) =>
  os === 'macos' ? (chipOf(gpu) ?? pairingOf(gpu, pairing)) : pairingOf(gpu, pairing)

const nearest = (values: readonly number[], target: number) =>
  values.reduce(
    (best, value) => (Math.abs(value - target) < Math.abs(best - target) ? value : best),
    values[0]!
  )

/** 常见的逻辑处理器数；macOS 包括 Intel 机型的 4、6、12 线程，Windows 和 Linux 的台式机、笔记本从 2 到 32 都有。 */
const commonCores: Record<FingerprintDesktopOs, readonly number[]> = {
  macos: [4, 6, 8, 10, 12, 14, 16, 20, 24],
  windows: [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 28, 32],
  linux: [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 28, 32],
}
/** 常见核数加上芯片的配置，不超过这台电脑（strict 下内核拒绝更大的值）；都超过时只剩这台电脑的核数。 */
export function coreOptions(
  platform: FingerprintDesktopOs,
  chip: ChipSpec | undefined,
  maxProcessors: number
) {
  const fitting = [...new Set([...commonCores[platform], ...(chip?.cores ?? [])])]
    .filter((value) => value <= maxProcessors)
    .sort((a, b) => a - b)
  return fitting.length ? fitting : [maxProcessors]
}
/**
 * 选项里芯片真实存在的配置，页面上标出来，换 GPU 时调到这里面。
 * 没有芯片限制时都算；这台电脑装不下芯片的配置时取最接近的一项。
 */
export function chipFit(options: readonly number[], chipValues: readonly number[] | undefined) {
  if (!chipValues || !options.length) return [...options]
  const fitting = options.filter((value) => chipValues.includes(value))
  return fitting.length ? fitting : [nearest(options, Math.min(...chipValues))]
}
/** 换了 GPU 之后把 CPU 和内存调到这块 GPU 的整机有的取值；已经合法的值保持不变。 */
export function withChipHardware(
  draft: FingerprintDraft,
  chip: ChipSpec | undefined,
  kernel: { maxHardwareConcurrency: number; deviceMemoryGib: readonly number[] },
  os: FingerprintDesktopOs
): FingerprintDraft {
  if (!chip) return draft
  const hardware = (draft.hardware ?? {}) as {
    hardware_concurrency?: number
    device_memory_gib?: number
  }
  const cores = chipFit(coreOptions(os, chip, kernel.maxHardwareConcurrency), chip.cores)
  const memory = chipFit(fingerprintMemoryOptions(kernel.deviceMemoryGib, os), chip.memoryGib)
  let next = draft
  const { hardware_concurrency: currentCores, device_memory_gib: currentMemory } = hardware
  if (currentCores !== undefined && !cores.includes(currentCores))
    next = setIn(next, 'hardware.hardware_concurrency', nearest(cores, currentCores))
  if (currentMemory !== undefined && !memory.includes(currentMemory) && memory.length)
    next = setIn(next, 'hardware.device_memory_gib', nearest(memory, currentMemory))
  return next
}
