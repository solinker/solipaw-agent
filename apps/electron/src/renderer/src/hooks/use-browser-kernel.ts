import { useCallback, useEffect, useState } from 'react'
import type { BrowserKernelState } from '@solipaw/api/desktop'
import { useCore } from '@/providers/desktop-provider'

/** 等一个版本下载、装好的结果：失败时带原因（取消等待时也是失败，调用方自己知道是它取消的）。 */
export type KernelPrepareResult = { ok: true } | { ok: false; error: string }

/**
 * 各个大版本内核的安装状态，由 core 推送，哪个版本变了推哪个；不在桌面客户端里时为空。
 * 带 `quiet` 的下载是没有人在等的预下载，页面不显示。
 */
export function useBrowserKernel() {
  const { client, generation } = useCore()
  const [states, setStates] = useState<Readonly<Record<string, BrowserKernelState>>>({})
  useEffect(() => {
    setStates({})
    if (!client) return
    const abort = new AbortController()
    void (async () => {
      try {
        for await (const next of await client.browsers.kernel(undefined, { signal: abort.signal }))
          setStates((current) => ({ ...current, [next.milestone]: next }))
      } catch {
        // 端口更换或页面离开时结束；新的端口会重新订阅。
      }
    })()
    return () => abort.abort()
  }, [client, generation])
  /**
   * 下载这个版本并等它装好。失败时返回原因：下载、校验、安装失败的原因同时会随状态推送过来（全局提示里可以重试），
   * 下载不了的（手动指定的位置失效、没有下载来源）只在这里，调用方要自己显示。
   * `signal` 取消时只是不再等，下载在后台继续，进度也不再显示。
   */
  const prepare = useCallback(
    async (milestone: string, signal?: AbortSignal): Promise<KernelPrepareResult> => {
      if (!client) return { ok: false, error: '尚未连接到桌面端' }
      return client.browsers.prepareKernel({ milestone }, signal ? { signal } : {}).then(
        () => ({ ok: true }) as const,
        (cause: unknown) => ({ ok: false, error: cause instanceof Error && cause.message ? cause.message : '下载内置浏览器失败，请稍后重试' }) as const
      )
    },
    [client]
  )
  /** 停下这个版本正在进行的下载（同设置里的“取消”）：已下载的部分留着，下次接着下。 */
  const cancel = useCallback(
    async (milestone: string) => {
      await client?.browsers.kernelCommand({ action: 'cancel', milestone }).catch(() => undefined)
    },
    [client]
  )
  return { states, prepare, cancel }
}
