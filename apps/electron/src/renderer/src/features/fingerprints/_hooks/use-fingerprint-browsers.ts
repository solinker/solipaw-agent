import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FingerprintBrowserActivity } from '@solipaw/api/desktop'
import { toast } from '@solipaw/ui/components/toast'
import { useLocale } from '@/i18n/locale-provider'
import { useCore, useCoreQuery } from '@/providers/desktop-provider'
import { createBrowserOpenQueue, eachLimit, type BatchFailure } from '../_lib/fingerprint-batch'
import { errorToast } from '@/hooks/use-error-toast'

/**
 * 以 core 推送的状态为准。请求尚未送达时先禁用按钮，批量失败汇总为一条提示。
 */
export function useFingerprintBrowsers() {
  const { t } = useLocale()
  const { client, generation } = useCore()
  const [activity, setActivity] = useState<readonly FingerprintBrowserActivity[] | null>(null)
  const openQueue = useRef<ReturnType<typeof createBrowserOpenQueue> | null>(null)
  const [opening, setOpening] = useState<string[]>([])
  const [closing, setClosing] = useState<ReadonlySet<string>>(new Set())
  const [restart, setRestart] = useState<ReadonlySet<string>>(new Set())
  const { running, pending, queued, phases, runningKey, retryKey } = useMemo(() => {
    const running = new Set<string>()
    const pending = new Set([...closing, ...opening])
    const queued = new Set(opening.slice(1))
    const phases = new Map<string, FingerprintBrowserActivity['phase']>()
    const active: string[] = []
    const retries: string[] = []
    for (const { id, phase } of activity ?? []) {
      phases.set(id, phase)
      if (phase === 'running') running.add(id)
      else if (phase === 'retry') retries.push(id)
      else pending.add(id)
      // 上传完成后才释放占用。
      if (phase === 'running' || phase === 'closing' || phase === 'uploading') active.push(id)
    }
    return { running, pending, queued, phases, runningKey: active.sort().join(), retryKey: retries.sort().join() }
  }, [activity, closing, opening])
  // 启动或上传失败也可能产生新的同步冲突。
  const conflicts = useCoreQuery((core) => core.storage.conflicts(), [runningKey, retryKey])
  useEffect(() => {
    setActivity(null)
    setOpening([])
    setClosing(new Set())
    setRestart(new Set())
    if (!client) return
    const abort = new AbortController()
    openQueue.current = createBrowserOpenQueue((id) => client.browsers.open({ id }), setOpening, abort.signal)
    void (async () => {
      try {
        for await (const items of await client.browsers.activity(undefined, { signal: abort.signal })) {
          if (abort.signal.aborted) return
          const open = new Set(items.filter(({ phase }) => phase === 'running').map(({ id }) => id))
          setActivity(items)
          setRestart((previous) => new Set([...previous].filter((id) => open.has(id))))
        }
      } catch {
        // 旧客户端缺少订阅时由工作台提示更新。不能把未知状态当作已关闭。
        if (!abort.signal.aborted) setActivity(null)
      }
    })()
    return () => {
      abort.abort()
      openQueue.current = null
    }
  }, [client, generation])
  /** 启动整批入队，等待中的配置也不能重复提交。关闭仍可并行。 */
  const run = useCallback(
    async (profiles: readonly { id: string; name: string }[], action: 'open' | 'close'): Promise<BatchFailure[]> => {
      if (!client) return []
      if (action === 'open') return openQueue.current?.(profiles) ?? []
      const failures: BatchFailure[] = []
      setClosing((current) => new Set([...current, ...profiles.map(({ id }) => id)]))
      await eachLimit(profiles, 6, async ({ id, name }) => {
        try {
          await client.browsers.close({ id })
        } catch (cause) {
          failures.push({ name, message: cause instanceof Error ? cause.message : '本机服务暂时不可用' })
        } finally {
          setClosing((current) => {
            const next = new Set(current)
            next.delete(id)
            return next
          })
        }
      })
      return failures
    },
    [client]
  )
  const act = useCallback(
    async (id: string, action: 'open' | 'close') => {
      const [error] = await run([{ id, name: '' }], action)
      if (error)
        toast.add({
          ...errorToast,
          title: t(action === 'open' ? '浏览器没有打开' : '浏览器没有关闭'),
          description: t(error.message),
        })
    },
    [run, t]
  )
  const actMany = useCallback(
    async (profiles: readonly { id: string; name: string }[], action: 'open' | 'close') => {
      const failures = await run(profiles, action)
      const [first] = failures
      if (first)
        toast.add({
          ...errorToast,
          title: t(action === 'open' ? '{count} 个浏览器没有打开' : '{count} 个浏览器没有关闭', { count: failures.length }),
          description: `${first.name}：${t(first.message)}`,
        })
    },
    [run, t]
  )
  return {
    available: activity !== null,
    mirrorWindows: activity?.flatMap(({ id, phase, mirrorName }) =>
      phase === 'running' && mirrorName !== undefined ? [{ id, name: mirrorName }] : []) ?? [],
    running,
    phases,
    runningKey,
    pending,
    queued,
    restart,
    conflicts,
    markEdited(profiles: readonly { id: string }[]) {
      setRestart((previous) => new Set([...previous, ...profiles.filter((profile) => running.has(profile.id)).map((profile) => profile.id)]))
    },
    open: useCallback((id: string) => act(id, 'open'), [act]),
    close: useCallback((id: string) => act(id, 'close'), [act]),
    openMany: useCallback((profiles: readonly { id: string; name: string }[]) => actMany(profiles, 'open'), [actMany]),
    closeMany: useCallback((profiles: readonly { id: string; name: string }[]) => actMany(profiles, 'close'), [actMany]),
  }
}
