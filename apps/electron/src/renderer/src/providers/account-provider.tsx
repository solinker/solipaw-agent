import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type { AccountState, AccountUser } from '@solipaw/api/desktop'
import { Button } from '@solipaw/ui/components/button'
import { Spinner } from '@solipaw/ui/components/spinner'
import { useLocale } from '@/i18n/locale-provider'
import { useCore } from './desktop-provider'

type Location = 'cloud' | 'local'
type Account = {
  account: AccountUser | null
  status: AccountState['status']
  location: Location
  selectLocation(location: Location): Promise<void>
  signOut(): Promise<void>
  refresh(): Promise<void>
}
const Context = createContext<Account | null>(null)

export function AccountProvider({ children }: { children: ReactNode }) {
  const { client, generation } = useCore()
  const navigate = useNavigate()
  const { t } = useLocale()
  const [value, setValue] = useState<Pick<Account, 'account' | 'status' | 'location'>>()
  const [error, setError] = useState(false)
  const request = useRef(0)
  const [switching, setSwitching] = useState(false)
  const refresh = useCallback(async () => {
    const ticket = ++request.current
    try {
      const state = await client.account.state()
      const location = await client.workspace.location()
      if (ticket !== request.current) return
      setValue({ account: state.status === 'signedIn' ? state.user : null, status: state.status, location })
      setError(false)
    } catch {
      if (ticket === request.current) setError(true)
    }
  }, [client])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void (async () => {
      for await (const _location of await client.workspace.changes(undefined, { signal })) {
        if (signal.aborted) break
        void refresh()
      }
    })().catch(() => { if (!signal.aborted) setError(true) })
    const onFocus = () => {
      if (!/^#\/(login|register)/.test(window.location.hash)) void refresh()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      controller.abort()
      request.current++
      window.removeEventListener('focus', onFocus)
    }
  }, [client, refresh])
  const switchWorkspace = useCallback(async (operation: () => Promise<void>) => {
    setSwitching(true)
    request.current++
    try {
      await operation()
      navigate('/fingerprints', { replace: true })
    } finally {
      await refresh()
      setSwitching(false)
    }
  }, [navigate, refresh])
  const selectLocation = useCallback((location: Location) =>
    switchWorkspace(() => client.workspace.select({ location })), [client, switchWorkspace])
  const signOut = useCallback(() => switchWorkspace(() => client.workspace.signOut()), [client, switchWorkspace])

  if (error || !value || switching) return <div className="flex h-full items-center justify-center">
    {error ? <Button onClick={() => void refresh()}>{t('重试')}</Button> : <Spinner />}
  </div>
  return (
    <Context.Provider key={[generation, value.location, value.account?.id].join('/')} value={{ ...value, refresh, selectLocation, signOut }}>
      {(value.status !== 'signedIn' || !value.account) && value.location === 'cloud' ? (
        <div className="flex h-full flex-col items-center justify-center gap-3">
          <span>{t('云端工作空间暂不可用')}</span>
          <Button onClick={() => void selectLocation('local')}>{t('本地工作空间')}</Button>
          <Button variant="outline" onClick={() => void refresh()}>{t('重试')}</Button>
        </div>
      ) : children}
    </Context.Provider>
  )
}

export function useAccount() {
  const value = useContext(Context)
  if (!value) throw new Error('AccountProvider is required')
  return value
}
