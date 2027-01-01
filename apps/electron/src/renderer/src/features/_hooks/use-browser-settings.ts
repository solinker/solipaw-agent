import { useCallback, useEffect, useRef, useState } from 'react'
import { ORPCError } from '@orpc/client'
import type {
  LocalKernelCommand,
  KernelFamily,
  BrowserKernelOption,
  BrowserSettings,
  BrowserSettingsCommand,
  FingerprintCatalog,
  FingerprintConfig,
  FingerprintPage,
  FingerprintPageSize,
  FingerprintProxyExitRecord,
  FingerprintRecord,
  ProxyPoolRef,
} from '@solipaw/contracts'
import { fingerprintProxyExitKey, profileExitKey } from '@solipaw/contracts'
import { useCore } from '@/providers/desktop-provider'

/**
 * 通过 Core 读写专用浏览器配置。
 * `data.options` 只有配置的名字和序号，完整内容用 `loadPage`、`loadFingerprint` 取。
 */
export function useBrowserSettings() {
  const { client, generation: coreGeneration } = useCore()
  const [signedOut, setSignedOut] = useState(false)
  const status: 'signed-out' | 'connecting' | 'ready' = !client ? 'connecting' : signedOut ? 'signed-out' : 'ready'
  const available = status === 'ready'
  const [data, setData] = useState<BrowserSettings | null>(null)
  /** 查到的出口，键是 `fingerprintProxyExitKey`：取列表时带回来的，加上 `checkExit` 刚查的。 */
  const [exits, setExits] = useState<Record<string, FingerprintProxyExitRecord>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lastError = useRef('')
  const pending = useRef(false)
  const generation = useRef(0)
  /** 记下查到的出口；同一个键留时间新的。 */
  const remember = useCallback((found: Record<string, FingerprintProxyExitRecord>) => {
    setExits((known) => {
      const next = { ...known }
      for (const [key, exit] of Object.entries(found)) if (!next[key] || next[key]!.checkedAt < exit.checkedAt) next[key] = exit
      return next
    })
  }, [])
  /** `checkProxy` 的结果：服务器记下的出口；离线记不下来时照样显示这次查到的。 */
  const rememberChecked = useCallback(
    (proxy: { server?: string | undefined; username?: string | undefined } | undefined, result: Pick<BrowserSettings, 'proxyExit' | 'recordedExit'>) => {
      if (result.recordedExit) remember({ [result.recordedExit.key]: result.recordedExit.exit })
      else if (result.proxyExit) {
        const key = fingerprintProxyExitKey(proxy?.server ? { server: proxy.server, ...(proxy.username && { username: proxy.username }) } : undefined)
        remember({ [key]: { ...result.proxyExit, checkedAt: Date.now() } })
      }
    },
    [remember]
  )
  const command = useCallback(
    async (input: BrowserSettingsCommand) => {
      if (!client || pending.current) return null
      const current = generation.current
      pending.current = true
      setBusy(true)
      setError('')
      lastError.current = ''
      try {
        const next = await client.browsers.manage(input)
        // 配置增删后下拉框里的名字跟着变。
        const options = input.action === 'saveFingerprint' || input.action === 'deleteFingerprint'
          ? (await client.browsers.manage({ action: 'list' })).options : next.options
        if (generation.current !== current) return null
        setSignedOut(false)
        setData((data) => ({



          options: options ?? data?.options ?? [],
        }))
        const record = next.fingerprint
        const key = record && profileExitKey(record.profile)
        if (record?.exit && key) remember({ [key]: record.exit })
        if (input.action === 'checkProxy') rememberChecked(input, next)
        return next
      } catch (cause) {
        if (generation.current === current) {
          if (cause instanceof ORPCError && cause.code === 'UNAUTHORIZED') setSignedOut(true)
          else {
            lastError.current = cause instanceof Error ? cause.message : '读取浏览器配置失败'
            setError(lastError.current)
          }
        }
        return null
      } finally {
        if (generation.current === current) {
          pending.current = false
          setBusy(false)
        }
      }
    },
    [client, remember, rememberChecked]
  )
  /**
   * 逐条执行一批命令（配置管理的删除、修改代理，单个也走这里）：整批占用一次忙碌状态，一条失败不影响后面的；
   * 错误不进 `error`（不逐条弹出），按顺序返回每条的结果或原因，由调用方汇总。结束后刷新一次配置名单。
   * 登录失效时停下，没执行的记为同一个原因。已经在执行别的命令时返回空。
   */
  const commandAll = useCallback(
    async (inputs: readonly BrowserSettingsCommand[], progress?: (completed: number) => void): Promise<BrowserSettingsBatchResult[] | null> => {
      if (!client || pending.current) return null
      const current = generation.current
      pending.current = true
      setBusy(true)
      setError('')
      lastError.current = ''
      const results: BrowserSettingsBatchResult[] = []
      try {
        for (const input of inputs) {
          try {
            const result = await client.browsers.manage(input)
            const record = result.fingerprint
            const key = record && profileExitKey(record.profile)
            if (record?.exit && key) remember({ [key]: record.exit })
            results.push({ ok: true, result })
          } catch (cause) {
            const message = cause instanceof Error ? cause.message : '操作失败'
            if (cause instanceof ORPCError && cause.code === 'UNAUTHORIZED') {
              setSignedOut(true)
              while (results.length < inputs.length) results.push({ ok: false, error: message })
              return results
            }
            results.push({ ok: false, error: message })
          }
          if (generation.current !== current) return null
          progress?.(results.length)
        }
        const listed = await client.browsers.manage({ action: 'list' }).catch(() => null)
        if (listed && generation.current === current)
          setData((data) => ({



            options: listed.options ?? data?.options ?? [],
          }))
        return results
      } finally {
        if (generation.current === current) {
          pending.current = false
          setBusy(false)
        }
      }
    },
    [client, remember]
  )
  /** 配置管理的一页（最新建的在前），只读，不占用 `command` 的忙碌状态。失败时抛出。 */
  const loadPage = useCallback(
    async (input: { page: number; pageSize: FingerprintPageSize; query?: string }): Promise<FingerprintPage> => {
      if (!client) throw new Error('尚未连接到桌面端')
      try {
        const { page } = await client.browsers.manage({ action: 'page', ...input })
        if (!page) throw new Error('读取配置列表失败')
        remember(Object.fromEntries(page.items.flatMap((item) => {
          const key = profileExitKey(item.profile)
          return item.exit && key ? [[key, item.exit]] : []
        })))
        return page
      } catch (cause) {
        if (cause instanceof ORPCError && cause.code === 'UNAUTHORIZED') setSignedOut(true)
        throw cause
      }
    },
    [client, remember]
  )
  /** 一个配置的完整内容（下拉框里选中时），只读。已删除或不存在时抛出。 */
  const loadFingerprint = useCallback(
    async (id: string): Promise<FingerprintRecord & { localData: BrowserSettings['localData']; syncHistory: BrowserSettings['syncHistory'] }> => {
      if (!client) throw new Error('尚未连接到桌面端')
      try {
        const { fingerprint, localData, syncHistory } = await client.browsers.manage({ action: 'getFingerprint', id })
        if (!fingerprint) throw new Error('配置不存在或已被删除')
        return { ...fingerprint, localData, syncHistory }
      } catch (cause) {
        if (cause instanceof ORPCError && cause.code === 'UNAUTHORIZED') setSignedOut(true)
        throw cause
      }
    },
    [client]
  )
  /**
   * 读内核能力（省略 `milestone` 时是没写内核的旧配置用的 `CHROMIUM_KERNEL`）：只读且不改列表，不占用 `command` 的忙碌状态，
   * 页面不会因此整体变灰或转圈。失败时抛出。
   */
  const loadCatalog = useCallback(
    async (milestone?: string): Promise<FingerprintCatalog> => {
      if (!client) throw new Error('尚未连接到桌面端')
      try {
        const { catalog } = await client.browsers.manage({ action: 'catalog', ...(milestone && { milestone }) })
        if (!catalog) throw new Error('读取内核能力失败')
        return catalog
      } catch (cause) {
        if (cause instanceof ORPCError && cause.code === 'UNAUTHORIZED') setSignedOut(true)
        throw cause
      }
    },
    [client]
  )
  /**
   * 查一个代理的出口（省略时查这台电脑），记下的结果并入 `exits`。和 `loadCatalog` 一样不占用
   * `command` 的忙碌状态，列表里每一行可以各自查，编辑时查也不锁表单。失败时抛出。
   * `password` 是刚填、还没保存的密码；不填时用 `credentialId` 指向的已保存密码（`fingerprintId` 让 core 向服务器取）。
   */
  const checkExit = useCallback(
    async (
      proxy: FingerprintConfig['proxy'],
      { fingerprintId, password, pool }: { fingerprintId?: string | undefined; password?: string | undefined; pool?: ProxyPoolRef | undefined } = {}
    ) => {
      if (!client) throw new Error('尚未连接到桌面端')
      const current = generation.current
      try {
        if (pool) {
          // 代理配置里的代理：出口记在 `pool:<id>` 下（`profileExitKey`），分组的不记。
          const result = await client.browsers.manage({ action: 'checkProxy', pool })
          const exit = result.recordedExit?.exit ?? (result.proxyExit && { ...result.proxyExit, checkedAt: Date.now() })
          if (generation.current === current && exit && pool.kind === 'proxy') remember({ [`pool:${pool.id}`]: exit })
          return
        }
        const result = await client.browsers.manage({
          action: 'checkProxy',
          ...(proxy && {
            server: proxy.server,
            ...(proxy.username && { username: proxy.username }),
            ...(proxy.username && password && { password }),
            ...(proxy.credentialId && { credentialId: proxy.credentialId, ...(fingerprintId && { fingerprintId }) }),
          }),
        })
        if (generation.current === current) rememberChecked(proxy, result)
      } catch (cause) {
        if (cause instanceof ORPCError && cause.code === 'UNAUTHORIZED') setSignedOut(true)
        throw cause
      }
    },
    [client, remember, rememberChecked]
  )
  const [localKernelRevision, setLocalKernelRevision] = useState(0)
  const localKernel = useCallback(async (command: LocalKernelCommand) => {
    if (!client) throw new Error('尚未连接到桌面端')
    const milestone = await client.browsers.localKernel(command)
    if (milestone) setLocalKernelRevision((revision) => revision + 1)
    return milestone
  }, [client])
  /** 编辑配置时可选的内核版本，和 `loadCatalog` 一样只读。 */
  const loadKernels = useCallback(async (): Promise<{
    kernels: BrowserKernelOption[]
    localKernelFamilies?: KernelFamily[]
    kernelListIncomplete?: boolean
  }> => {
    if (!client) throw new Error('尚未连接到桌面端')
    const { kernels, localKernelFamilies, kernelListIncomplete } = await client.browsers.manage({ action: 'kernels' })
    return { kernels: kernels ?? [], ...(localKernelFamilies && { localKernelFamilies }), ...(kernelListIncomplete && { kernelListIncomplete }) }
  }, [client])
  useEffect(() => {
    generation.current++
    pending.current = false
    setData(null)
    setExits({})
    setError('')
    setBusy(false)
    if (client) void command({ action: 'list' })
    return () => {
      generation.current++
    }
  }, [client, coreGeneration, command])
  return {
    status,
    data,
    busy,
    error,
    available,
    command,
    commandAll,
    exits,
    loadPage,
    loadFingerprint,
    loadCatalog,
    loadKernels,
    localKernel,
    localKernelRevision,
    checkExit,
    clearError: () => setError(''),
    /** 上一条命令的错误；`error` 会被编辑清空，要留在字段旁边的错误从这里取。 */
    lastError: () => lastError.current,
  }
}
export type BrowserSettingsState = ReturnType<typeof useBrowserSettings>
/** `commandAll` 里一条命令的结果。 */
export type BrowserSettingsBatchResult = { ok: true; result: BrowserSettings } | { ok: false; error: string }
