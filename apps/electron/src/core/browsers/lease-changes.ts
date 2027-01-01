/** 每个窗口只关心当前页。慢订阅合并通知，不积累历史，页面收到后读取最新占用。 */
export class LeaseChanges {
  private readonly listeners = new Set<(id?: string) => void>()

  constructor(private readonly connected: () => boolean) {}

  /** 通道建立或断开时，所有窗口都要校准。 */
  invalidate(id?: string) {
    for (const listener of this.listeners) listener(id)
  }

  async *watch(ids: readonly string[], signal?: AbortSignal) {
    let dirty = true
    let wake: (() => void) | undefined
    const notify = (id?: string) => {
      if (id && !ids.includes(id)) return
      dirty = true
      wake?.()
    }
    const abort = () => wake?.()
    this.listeners.add(notify)
    signal?.addEventListener('abort', abort)
    try {
      while (!signal?.aborted) {
        if (!dirty) await new Promise<void>(resolve => { wake = resolve })
        if (signal?.aborted) return
        dirty = false
        yield { connected: this.connected() }
      }
    } finally {
      this.listeners.delete(notify)
      signal?.removeEventListener('abort', abort)
    }
  }
}
