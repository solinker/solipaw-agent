import { createContext, useContext, useCallback, useEffect, useRef, type ReactNode } from 'react'
import { useLocale } from '@/i18n/locale-provider'

/** 协调外观与模型服务的未保存修改。设置页不请求个人资料。 */
function useSettingsState() {
  const { t } = useLocale()
  const dirty = useRef(false)
  const blocked = useRef(false)
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!dirty.current && !blocked.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])
  const setDirty = useCallback((value: boolean) => { dirty.current = value }, [])
  const setNavigationBlocked = useCallback((value: boolean) => { blocked.current = value }, [])
  return {
    setDirty,
    setNavigationBlocked,
    confirmNavigation: () => !blocked.current && (!dirty.current || window.confirm(t('有尚未保存的修改，确定离开吗？'))),
  }
}

const SettingsContext = createContext<ReturnType<typeof useSettingsState> | null>(null)

export function SettingsProvider({ children }: { children: ReactNode }) {
  const state = useSettingsState()
  return <SettingsContext.Provider value={state}>{children}</SettingsContext.Provider>
}

export function useSettings() {
  const state = useContext(SettingsContext)
  if (!state) throw new Error('SettingsProvider is required')
  return state
}
