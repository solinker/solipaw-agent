import { createORPCClient } from '@orpc/client'
import { RPCLink } from '@orpc/client/message-port'
import type { ContractRouterClient } from '@orpc/contract'
import type { CoreContract } from '@solipaw/api/desktop'
import { CORE_PORT_MESSAGE, type DesktopBridge, type ShellState } from '@solipaw/api/desktop/bridge'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { installWindowErrorReporting } from '@/lib/client-error'
import { Button } from '@solipaw/ui/components/button'
import { Spinner } from '@solipaw/ui/components/spinner'
import { useLocale } from '@/i18n/locale-provider'

export type CoreClient = ContractRouterClient<CoreContract>
type DesktopState = {
  bridge: DesktopBridge
  client: CoreClient
  generation: number
  shell: ShellState
  ready: boolean
  platform: ShellState['platform']
}
const DesktopContext = createContext<DesktopState | null>(null)

/** 仅挂载已经完成握手的工作台。主进程在 Core 重启时会主动移交新的端口。 */
export function DesktopProvider({ children }: { children: ReactNode }) {
  const { t } = useLocale()
  const bridge = window.solipaw
  const navigate = useNavigate()
  const route = useRef(navigate)
  route.current = navigate
  const [shell, setShell] = useState<ShellState>()
  const [connection, setConnection] = useState<{ client: CoreClient; generation: number }>()
  const [failed, setFailed] = useState(false)
  useEffect(() => installWindowErrorReporting(), [])
  useEffect(() => {
    let live = true
    let port: MessagePort | undefined
    let received = false
    const stop = bridge.shell.onState(state => { received = true; setShell(state) })
    const stopNavigation = bridge.onNavigate(path => route.current(path))
    const connect = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin ||
          event.data?.type !== CORE_PORT_MESSAGE || !event.ports[0]) return
      port?.close()
      port = event.ports[0]
      const client: CoreClient = createORPCClient(new RPCLink({ port }))
      port.start()
      setConnection(previous => ({ client, generation: (previous?.generation ?? 0) + 1 }))
      setFailed(false)
    }
    window.addEventListener('message', connect)
    bridge.connectCore()
    void bridge.shell.getState().then(value => {
      if (live && !received) setShell(value)
    }, () => { if (live) setFailed(true) })
    const timeout = window.setTimeout(() => { if (!port) setFailed(true) }, 12_000)
    return () => {
      live = false
      clearTimeout(timeout)
      window.removeEventListener('message', connect)
      stopNavigation()
      stop()
      port?.close()
    }
  }, [bridge])

  if (!shell || !connection) return (
    <main className="desktop-drag-region flex h-full items-center justify-center gap-3">
      {failed ? <Button onClick={() => window.location.reload()}>{t('本机服务暂时不可用')} · {t('重试')}</Button> : <Spinner />}
    </main>
  )
  return <DesktopContext.Provider value={{ ...connection, bridge, shell, platform: shell.platform, ready: true }}>
    {children}
  </DesktopContext.Provider>
}

export function useDesktop() {
  const value = useContext(DesktopContext)
  if (!value) throw new Error('DesktopProvider is required')
  return value
}

export function useWindowChrome() {
  const { shell } = useDesktop()
  const mac = shell.platform === 'darwin'
  return { mac, trafficLights: mac && !shell.fullscreen, titlebar: !mac }
}

export function useCore() {
  const { client, generation } = useDesktop()
  return { client, generation }
}

export function useWorkspace() {
  return useDesktop().client.workspace
}
type QueryState<T> =
  | { status: 'loading'; data?: undefined; error?: undefined }
  | { status: 'error'; data?: undefined; error: string }
  | { status: 'ready'; data: T; error?: undefined }

/** 读取 core 数据；端口更换后自动重新读取。 */
export function useCoreQuery<T>(load: (client: CoreClient) => Promise<T>, deps: unknown[] = []) {
  const { client, generation } = useCore()
  const [state, setState] = useState<QueryState<T>>({ status: 'loading' })
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((value) => value + 1), [])
  /** 不重新读取，直接改已有的数据：core 主动推来的更新用它。 */
  const mutate = useCallback((update: (data: T) => T) => setState((previous) => (previous.status === 'ready' ? { status: 'ready', data: update(previous.data) } : previous)), [])
  useEffect(() => {
    if (!client) return
    let active = true
    setState((previous) => (previous.status === 'ready' ? previous : { status: 'loading' }))
    load(client).then(
      (data) => active && setState({ status: 'ready', data }),
      (error: unknown) => active && setState({ status: 'error', error: error instanceof Error ? error.message : '本机服务暂时不可用' })
    )
    return () => {
      active = false
    }
  }, [client, generation, revision, ...deps])
  return { ...state, refresh, mutate }
}
