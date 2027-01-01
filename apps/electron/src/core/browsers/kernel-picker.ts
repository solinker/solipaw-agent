import type { KernelFamily } from '@solipaw/contracts'
import { randomUUID } from 'node:crypto'

/** 不排队打开多个原生面板。超时、关机或进程重启后忽略旧面板迟到的答复。 */
export function createKernelPicker<T = KernelFamily, Selection = string>(request: (id: string, family: T) => void) {
  let pending: { id: string; resolve: (selection: Selection | null) => void } | undefined
  const cancel = () => pending?.resolve(null)
  return {
    cancel,
    choose: (family: T, signal?: AbortSignal) => new Promise<Selection | null>((resolve, reject) => {
      if (pending || signal?.aborted) return resolve(null)
      const id = randomUUID()
      const timer = setTimeout(cancel, 3 * 60 * 1000)
      timer.unref()
      pending = { id, resolve: (selection) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
        pending = undefined
        resolve(selection)
      } }
      signal?.addEventListener('abort', cancel, { once: true })
      try {
        request(id, family)
      } catch {
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
        pending = undefined
        reject(new Error('打开文件选择器失败，请重试'))
      }
    }),
    receive(id: string, selection: Selection | null) {
      if (pending?.id === id) pending.resolve(selection)
    },
  }
}
