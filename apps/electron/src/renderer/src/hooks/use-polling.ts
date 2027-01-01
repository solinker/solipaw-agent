import { useEffect } from 'react'

/** 按间隔刷新；页面在后台时暂停，回到前台时立刻刷新一次。 */
export function usePolling(refresh: () => void, intervalMs: number, enabled = true) {
  useEffect(() => {
    if (!enabled) return
    const timer = setInterval(() => { if (!document.hidden) refresh() }, intervalMs)
    const onVisible = () => { if (!document.hidden) refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh, intervalMs, enabled])
}
