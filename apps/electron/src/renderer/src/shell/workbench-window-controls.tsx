import { ArrowLeft, ArrowRight, PanelLeft } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@solipaw/ui/components/button'
import { useSidebar } from '@solipaw/ui/components/sidebar'
import { useLocale } from '@/i18n/locale-provider'

/** 窗口 Navigation API（Chromium）：同源历史记录里能否前进、后退。 */
interface NavigationHistory extends EventTarget {
  canGoBack: boolean
  canGoForward: boolean
}

/** 路由历史能否后退、前进；没有 Navigation API 时两个按钮都保持可用。 */
function useHistoryAvailability() {
  const [availability, setAvailability] = useState({ back: false, forward: false })
  useEffect(() => {
    const navigation = (window as Window & { navigation?: NavigationHistory }).navigation
    if (!navigation) {
      setAvailability({ back: true, forward: true })
      return
    }
    const sync = () => setAvailability({ back: navigation.canGoBack, forward: navigation.canGoForward })
    // 导航事件可能与路由更新同步发生，交给微任务刷新按钮状态。
    const onChange = () => queueMicrotask(sync)
    sync()
    navigation.addEventListener('currententrychange', onChange)
    return () => navigation.removeEventListener('currententrychange', onChange)
  }, [])
  return availability
}

/** 路由后退与前进（桌面端顶栏用；普通浏览器有自己的前进后退）。不依赖侧边栏，设置页也用它。 */
export function HistoryButtons() {
  const { t } = useLocale()
  const { back, forward } = useHistoryAvailability()
  return (
    <>
      <Button size="icon-sm" variant="ghost" className="text-muted-foreground size-7" aria-label={t('后退')} title={t('后退')}
        disabled={!back} onClick={() => window.history.back()}>
        <ArrowLeft aria-hidden="true" />
      </Button>
      <Button size="icon-sm" variant="ghost" className="text-muted-foreground size-7" aria-label={t('前进')} title={t('前进')}
        disabled={!forward} onClick={() => window.history.forward()}>
        <ArrowRight aria-hidden="true" />
      </Button>
    </>
  )
}

/**
 * 顶栏左端的按钮：侧边栏折叠展开、路由后退与前进（`history`，只在桌面端），以及侧栏收起时的搜索（`onSearch`）。
 */
export function WorkbenchWindowControls({ className, history = true }: {
  className?: string
  history?: boolean
}) {
  const { t } = useLocale()
  const { open, isMobile, openMobile, toggleSidebar } = useSidebar()
  const expanded = isMobile ? openMobile : open
  const toggleLabel = t(expanded ? '收起侧边栏' : '展开侧边栏')
  return (
    <div className={className}>
      <Button size="icon-sm" variant="ghost" className="text-muted-foreground size-7" aria-label={toggleLabel} title={toggleLabel}
        aria-controls="workbench-sidebar" aria-expanded={expanded} onClick={toggleSidebar}>
        <PanelLeft aria-hidden="true" />
      </Button>
      {history && <HistoryButtons />}
    </div>
  )
}
