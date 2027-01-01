import { useCallback, useEffect, useRef, useState } from 'react'
import type { BrowserKernelState } from '@solipaw/api/desktop'
import {
  CHROMIUM_KERNEL,
  pickBrowserKernel,
  profileKernelOf,
  type BrowserKernelOption,
  type KernelFamily,
  pickNewFingerprintKernel,
} from '@solipaw/contracts'
import type { useLocale } from '@/i18n/locale-provider'
import type { BrowserSettingsState } from '../../_hooks/use-browser-settings'
import { useAccount } from '@/providers/account-provider'
import { useBrowserKernel } from '@/hooks/use-browser-kernel'

/** 有人在等的下载或安装：按钮上的进度文字；没有（或是没人等的预下载）时为空。 */
export function kernelProgressLabel(state: BrowserKernelState | undefined, t: ReturnType<typeof useLocale>['t']) {
  if (state?.status === 'downloading' && !state.quiet)
    return t('下载内核 {percent}%', { percent: Math.floor((state.received * 100) / state.total) })
  if (state?.status === 'installing' && !state.quiet) return t('安装内核…')
  return ''
}

type KernelInfo = { localKernelFamilies: KernelFamily[]; kernels: readonly BrowserKernelOption[]; installed: ReadonlySet<string> }

/**
 * 可选的内核版本和哪些已经装好（没写内核的旧配置按 `profileKernelOf` 算）。版本列表来自 core（后台列出的加上已安装的）：
 * `eager` 时打开页面就读、有版本装好时重读，否则第一次用到时才读（对话输入框里每次挂载都读一遍不值得）。
 * 这里不下载任何内核：下载只在编辑器里由用户点“下载内核”（或者启动浏览器时由 core 等它装好）。
 */
export function useKernelOptions(state: BrowserSettingsState, { eager = false }: { eager?: boolean } = {}) {
  const { states } = useBrowserKernel()
  const local = useAccount().location === 'local'
  const { loadKernels, available } = state
  const [info, setInfo] = useState<KernelInfo | null>(null)
  /** 读到过版本列表：之后有版本装好时重读。 */
  const loaded = useRef(false)
  // 下载完成后重读，让它变成已安装。
  const ready = Object.values(states)
    .filter((item) => item.status === 'ready')
    .map((item) => item.milestone)
    .sort()
    .join()
  const load = useCallback(async (): Promise<KernelInfo> => {
    const { kernels, localKernelFamilies = [] } = await loadKernels()
    loaded.current = true
    return { kernels, localKernelFamilies, installed: new Set(kernels.filter((kernel) => kernel.installed).map((kernel) => kernel.milestone)) }
  }, [loadKernels])
  useEffect(() => {
    if (!available || (!eager && !loaded.current)) return
    let current = true
    load().then(
      (next) => current && setInfo(next),
      () => undefined
    )
    return () => {
      current = false
    }
  }, [available, eager, load, ready, state.localKernelRevision])
  /** 重读版本列表（后台刚启用的版本也算）；读不到（离线、core 不可用）时返回 null。 */
  const refresh = useCallback(
    () => load().then((next) => (setInfo(next), next), () => null),
    [load]
  )
  /** 读到的列表里这个版本装好了没有（读到之前一律算没装）。 */
  const installed = useCallback(
    (milestone?: string) => {
      const resolved = profileKernelOf(milestone)
      // 手动安装的应用可能已被移走。旧的 ready 事件不能覆盖最新的本机检查。
      return info ? info.installed.has(resolved) : states[resolved]?.status === 'ready'
    },
    [info, states]
  )
  const pick = useCallback(async () => {
    const next = await refresh()
    return next && pickBrowserKernel(next.kernels)
  }, [refresh])
  /**
   * 打开编辑器用的内核和它装好了没有，先重读版本列表。已有配置传它的版本；新配置省略，先选中一个
   * （优先使用已安装的可选内核）。读不到列表、没有可选的版本时为 null。
   * 没装的不在这里下载，也不能去读它的能力（读能力会让 core 先下载它）：编辑器里由用户决定下载还是换版本。
   */
  const forEditor = useCallback(
    async (milestone?: string, requireCdp = false) => {
      const next = await refresh()
      const offline = local && !requireCdp && next?.kernels.some(row => row.milestone === CHROMIUM_KERNEL && !row.installed && !row.local)
      const target = next && (milestone ?? (offline && !next.installed.size ? CHROMIUM_KERNEL :
        pickNewFingerprintKernel(next.kernels, next.localKernelFamilies, requireCdp)))
      return next && target
        ? { milestone: target, draft: Boolean(offline && target === CHROMIUM_KERNEL), installed: next.installed.has(target), local: next.kernels.some((item) => item.milestone === target && item.local) }
        : null
    },
    [local, refresh]
  )
  return { states, info, installed, refresh, pick, forEditor }
}
