import { useCallback, useEffect, useRef } from 'react'
import { type FingerprintCatalog, milestoneOf } from '@solipaw/contracts'
import { toast } from '@solipaw/ui/components/toast'
import { useLocale } from '@/i18n/locale-provider'
import type { BrowserSettingsState } from '../../_hooks/use-browser-settings'
import { errorToast } from '@/hooks/use-error-toast'

/**
 * 内核支持的字段、设备模板和 GPU 目录，按内核大版本各读各的；由 core 读自那个内核，读不到时不能编辑。
 * 打开编辑器之前先取到：取不到就只提示，不打开一个马上又关掉的侧边栏。
 */
export function useFingerprintCatalog(state: BrowserSettingsState) {
  const { t } = useLocale()
  const { loadCatalog } = state
  const inflight = useRef(new Map<string, Promise<FingerprintCatalog>>())
  // 换了账号或重新连接 core 后，旧的结果作废。
  useEffect(
    () => () => {
      inflight.current = new Map()
    },
    [loadCatalog, state.localKernelRevision]
  )
  /** 忘掉读过的（内核路径改过、刷新列表时），下次重新读。 */
  const reset = useCallback(() => {
    inflight.current = new Map()
  }, [])
  /**
   * 用户点了“新建/编辑”：读到就返回（只合并并发读取），读不到弹一次提示并返回 null。
   * 只读已经装好的内核：没装的读能力时 core 会先下载它，调用方先用 `useKernelOptions.forEditor` 看装没装，没装的交给编辑器由用户下载。
   */
  const ensure = useCallback(
    async (kernel: string) => {
      const pending = inflight.current
      let request = pending.get(kernel)
      if (!request) {
        request = loadCatalog(kernel).finally(() => pending.delete(kernel))
        pending.set(kernel, request)
      }
      try {
        const result = await request
        if (milestoneOf(result) !== kernel) throw new Error('设备目录与内核版本不一致')
        return result
      } catch (cause) {
        toast.add({
          ...errorToast,
          title: t('无法读取内置浏览器内核或 GPU 目录，请稍后重试。'),
          description: t(cause instanceof Error ? cause.message : '读取内核能力失败'),
        })
        return null
      }
    },
    [loadCatalog, t]
  )
  return { ensure, reset }
}
