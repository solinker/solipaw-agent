import { isFirefoxKernel, pickInstalledBrowserKernel, type KernelFamily } from './browser-kernel-release.js'
import type { BrowserKernelOption } from './browser-binding.js'
import {
  fingerprintIsDesktopOs,
  fingerprintUserAgentString,
  type FingerprintCatalog,
  type FingerprintDesktopOs,
  type FingerprintOs,
} from './fingerprint.js'
import { randomItem } from './fingerprint-draft.js'

export const osName: Record<FingerprintOs, string> = {
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
  android: 'Android',
  ios: 'iOS',
}

/**
 * UA-CH 的系统版本（`Sec-CH-UA-Platform-Version`）。macOS 报真实的系统版本，strict 下不低于 13；
 * Windows 只报 `<大版本>.0.0`：Windows 10 是 10.0.0，Windows 11 按功能更新报 13 到 19；
 * Linux 的 Chrome 报空字符串，没有可选的版本（Linux 内核 strict 下写了非空值会拒绝）。
 * 手机的系统版本跟着身份一起在手机配置里给出。
 */
export const platformVersions: Record<FingerprintDesktopOs, readonly { value: string; label: string }[]> = {
  macos: [
    { value: '26.5.0', label: 'macOS Tahoe 26.5' },
    { value: '26.4.0', label: 'macOS Tahoe 26.4' },
    { value: '26.3.0', label: 'macOS Tahoe 26.3' },
    { value: '26.2.0', label: 'macOS Tahoe 26.2' },
    { value: '26.1.0', label: 'macOS Tahoe 26.1' },
    { value: '15.7.0', label: 'macOS Sequoia 15.7' },
    { value: '15.6.1', label: 'macOS Sequoia 15.6' },
    { value: '15.5.0', label: 'macOS Sequoia 15.5' },
    { value: '14.7.0', label: 'macOS Sonoma 14.7' },
    { value: '14.6.1', label: 'macOS Sonoma 14.6' },
    { value: '13.7.0', label: 'macOS Ventura 13.7' },
  ],
  windows: [
    { value: '19.0.0', label: 'Windows 11 24H2' },
    { value: '15.0.0', label: 'Windows 11 23H2' },
    { value: '14.0.0', label: 'Windows 11 22H2' },
    { value: '13.0.0', label: 'Windows 11 21H2' },
    { value: '10.0.0', label: 'Windows 10' },
  ],
  linux: [],
}

/** 四段版本号拆成数字；格式不对时为 undefined。 */
const parts = (version: string) =>
  /^\d+\.\d+\.\d+\.\d+$/.test(version) ? version.split('.').map(Number) : undefined
export const majorOf = (version: string) => version.split('.')[0] ?? ''
/** 能力清单对应的内核大版本（`m159`）。 */
export const milestoneOf = ({ kernel }: Pick<FingerprintCatalog, 'kernel'>) =>
  kernel.engine === 'gecko' ? kernel.revision : `m${majorOf(kernel.chromiumVersion)}`
export const kernelLabel = (milestone: string) =>
  isFirefoxKernel(milestone) ? 'Firefox' : `Chrome ${milestone.slice(1)}`
/** 配置管理要区分同一内核的多个大版本。 */
export const kernelVersionLabel = (milestone: string) =>
  isFirefoxKernel(milestone) ? `Firefox ${milestone.slice(1)}` : `Chromium ${milestone.slice(1)}`

/** 仅支持 Gecko 的桌面开发版会经本机 Core 声明 Firefox 选择能力。 */
export const offersFirefoxInEditor = (localFamilies: readonly KernelFamily[]) =>
  localFamilies.includes('firefox')

/** 筛选新建配置的默认候选；已保存的里程碑不参与此筛选。 */
export function pickNewFingerprintKernel(
  kernels: readonly BrowserKernelOption[],
  localFamilies: readonly KernelFamily[],
  requireCdp: boolean,
) {
  const offersFirefox = !requireCdp && offersFirefoxInEditor(localFamilies)
  return pickInstalledBrowserKernel(offersFirefox ? kernels : kernels.filter(({ milestone }) => !isFirefoxKernel(milestone)))
    ?? (requireCdp ? undefined : localFamilies[0])
}

/** strict 下 `user_agent.version` 的规则：大版本等于内核，第二段为 0，build 在 1 到内核的 build 之间。 */
export function browserVersionProblem(version: string, engine: string): string | undefined {
  const value = parts(version)
  const kernel = parts(engine)
  if (!value) return '版本格式为四段数字，如 {example}'
  if (!kernel) return undefined
  if (value[0] !== kernel[0]) return '大版本必须和内核一致（{major}）'
  if (value[1] !== 0) return '第二段必须是 0'
  if (!value[2] || value[2] > kernel[2]!) return '第三段不能高于内核的 {build}'
  return undefined
}

/**
 * 随机一个合规的浏览器版本：大版本和 build 用内核的（同一个大版本的正式版共用 build），
 * 补丁号取内核之前的一段，不声称还没发布的版本。
 */
export function browserVersionOptions(engine: string, current = engine) {
  const kernel = parts(engine)
  if (!kernel) return []
  const [major, , build, patch] = kernel as [number, number, number, number]
  const low = Math.max(1, patch - 60)
  return Array.from({ length: patch - low + 1 }, (_, index) => `${major}.0.${build}.${low + index}`)
    .filter((version) => version !== current)
}

export function randomBrowserVersion(engine: string, current = engine) {
  const options = browserVersionOptions(engine, current)
  return options.length ? randomItem(options) : engine
}

/** 页面读到的 User-Agent（`fingerprintUserAgentString`）。 */
export const userAgentString = fingerprintUserAgentString

export type UserAgent = {
  version?: string
  platform_version?: string
  brand?: string
  custom?: {
    string: string
    navigator_platform: string
    client_hints?: 'none'
    hints?: { platform?: string; platform_version?: string; mobile?: boolean; model?: string }
  }
}

/** 系统版本写在哪：桌面系统按原生写法存在 `user_agent` 上（启动时再按内核换算），手机在机型带来的自定义身份里。 */
export const platformVersionPath = (os: FingerprintOs) =>
  fingerprintIsDesktopOs(os) ? 'user_agent.platform_version' : 'user_agent.custom.hints.platform_version'

/**
 * 换成一个桌面系统的身份：按原生写法存，不写自定义身份，和哪台电脑、哪个内核无关；在别的系统的内核上启动时
 * 由 `fingerprintCrossIdentity` 换成自定义身份。架构、位数由设备模板带来。Linux 的 Chrome 报空的系统版本，不写。
 */
export function withOs(
  userAgent: UserAgent | undefined,
  os: FingerprintDesktopOs,
  platformVersion = platformVersions[os][0]?.value ?? ''
): UserAgent {
  const { version, brand } = userAgent ?? {}
  return { ...(brand && { brand }), ...(version && { version }), ...(platformVersion && { platform_version: platformVersion }) }
}

/** 换一个系统版本，尽量和现在的不同；Linux 没有系统版本，保持原样。 */
export function randomPlatformVersion(os: FingerprintDesktopOs, current: string | undefined) {
  if (!platformVersions[os].length) return current
  const others = platformVersions[os].filter((item) => item.value !== current)
  return randomItem(others.length ? others : platformVersions[os]).value
}

/** 主动换 UA 时回到桌面版本配置，不能把版本叠加到显式身份上。 */
export function randomDesktopUserAgent(userAgent: UserAgent | undefined, os: FingerprintDesktopOs, engine: string): UserAgent {
  const platform = randomPlatformVersion(os, userAgent?.platform_version)
  return {
    ...(userAgent?.custom ? {} : userAgent),
    ...(platform && { platform_version: platform }),
    version: randomBrowserVersion(engine, userAgent?.version),
  }
}

/** 桌面显式身份由用户指定。换内核时只更新机型带来的 UA 和原生版本设置。 */
export function withEngine(draft: Record<string, unknown>, engine: string): Record<string, unknown> {
  const userAgent = draft.user_agent as UserAgent | undefined
  if (!userAgent || !engine) return draft
  if (userAgent.custom && !userAgent.custom.hints && draft.os && fingerprintIsDesktopOs(draft.os as FingerprintOs)) return draft
  const { version, ...rest } = userAgent
  const next: UserAgent = version && majorOf(version) !== majorOf(engine) ? rest : userAgent
  return {
    ...draft,
    user_agent: next.custom
      ? {
          ...next,
          custom: { ...next.custom, string: next.custom.string.replace(/Chrome\/\d+\./, `Chrome/${majorOf(engine)}.`) },
        }
      : next,
  }
}
