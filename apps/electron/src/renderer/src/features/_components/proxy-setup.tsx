import { Activity, createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, type Location } from 'react-router-dom'
import type { ProxyPoolRef } from '@solipaw/contracts'
import { ProxiesPage } from '../proxies/page'

export type ProxySetupRequest = { kind: ProxyPoolRef['kind']; finish(selection?: ProxyPoolRef): void }
type OpenSetup = (kind: ProxyPoolRef['kind'], select: (selection: ProxyPoolRef) => void) => void
const Context = createContext<OpenSetup | null>(null)

export function useProxySetup() {
  const open = useContext(Context)
  if (!open) throw new Error('ProxySetup is missing')
  return open
}

type Setup = ProxySetupRequest & { id: string; origin: Location }

/** 编辑环境时临时打开代理管理。历史里只存请求编号，回调及未保存的表单都保留在内存。 */
export function ProxySetup({ children }: { children: (location: Location) => ReactNode }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [pending, setPending] = useState<Setup>()
  const active = useRef<Setup | undefined>(undefined)
  const show = !!pending && location.pathname === '/proxies' && location.state?.setup === pending.id
  useEffect(() => {
    if (!show) {
      active.current = undefined
      setPending(undefined)
    }
  }, [show])
  const open = useCallback<OpenSetup>((kind, select) => {
    if (active.current) return
    const request: Setup = {
      id: crypto.randomUUID(), kind, origin: location,
      finish(selection) {
        if (active.current !== request || window.history.state?.usr?.setup !== request.id) return
        active.current = undefined
        if (selection) select(selection)
        navigate(-1)
      },
    }
    active.current = request
    setPending(request)
    navigate('/proxies', { state: { setup: request.id } })
  }, [navigate, location])
  return (
    <Context.Provider value={open}>
      <Activity mode={show ? 'hidden' : 'visible'}>{children(show ? pending.origin : location)}</Activity>
      {show && <ProxiesPage setup={pending} />}
    </Context.Provider>
  )
}
