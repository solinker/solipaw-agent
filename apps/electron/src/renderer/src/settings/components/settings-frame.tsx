import { Link, useLocation } from 'react-router-dom'
import { ArrowLeftIcon, SearchIcon } from 'lucide-react'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { buttonVariants } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { Label } from '@solipaw/ui/components/label'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import { cn } from '@solipaw/ui/lib/utils'
import { ToolbarDock } from '@/components/list-table'
import { useLocale } from '@/i18n/locale-provider'
import { useCoreQuery, useDesktop } from '@/providers/desktop-provider'
import { filterPresets } from '../lib/provider-presets'
import { settingsGroups, settingsSectionOf, settingsSections } from '../lib/settings-sections'
import { useSettings } from './settings-provider'

/**
 * 设置页的内容（两个外壳共用）：左侧设置导航，右侧圆角内容卡片。外框由外壳决定：`navClassName` 给导航顶部留位
 * （macOS 让出红绿灯那一行），`surfaceClassName` 是内容卡片的额外边距（macOS 没有顶栏，上面也留 8px）。
 */
/** 内容卡片顶上、滚动区外面的页头位置；`SettingsPageHeader` 画到这里，不跟着内容滚走。 */
const SettingsHeaderSlot = createContext<HTMLElement | null | undefined>(undefined)

/** 分区页的页头放进卡片顶上的固定位置；不在设置外壳里时就地画。 */
export function SettingsHeaderPortal({ children }: { children: ReactNode }) {
  const slot = useContext(SettingsHeaderSlot)
  if (slot === undefined) return <>{children}</>
  return slot ? createPortal(children, slot) : null
}

export function SettingsFrame({ navClassName, surfaceClassName, surfaceTop, children }: {
  navClassName: string
  surfaceClassName?: string
  /** 内容卡片最上面的一块（macOS 的工具行）。 */
  surfaceTop?: ReactNode
  children: ReactNode
}) {
  const { pathname, state } = useLocation()
  // 仅允许工作台内部的对话及分组路由作为返回目标。
  const returnTo = state?.returnTo
  const chat = typeof returnTo === 'string' && /^\/chat(?:\/[a-f0-9-]{36})?(?:\?group=[a-f0-9-]{36})?$/i.test(returnTo)
    ? returnTo : null
  const { confirmNavigation } = useSettings()
  const { t } = useLocale()
  const [search, setSearch] = useState('')
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null)
  const { bridge } = useDesktop()
  const current = settingsSectionOf(pathname)
  const searching = !!search.trim()
  const directory = useCoreQuery(async core => searching ? (await core.models.directory()).catalog.providers : [], [searching])
  const filtered = settingsSections.filter(item => {
    if ('desktopOnly' in item && !bridge) return false
    if (item.href === '/settings/models' && searching && filterPresets(directory.data ?? [], '全部', search).length) return true
    return `${t(item.label)} ${item.label} ${item.keywords}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  })

  return (
    <div className="relative flex min-h-0 flex-1 flex-col md:flex-row">
      <aside
        className="bg-sidebar flex shrink-0 flex-col border-b md:w-64 md:border-b-0"
        aria-label={t('设置导航')}
      >
        <ScrollArea className="flex-1" contentClassName={cn('p-4 md:p-5', navClassName)} scrollbarClassName="p-0.5 [&>*]:bg-foreground/15 [&>*:hover]:bg-foreground/30">
        <Link to={chat ?? '/fingerprints'} data-testid={chat ? 'return-to-chat' : undefined} onClick={(event) => { if (!confirmNavigation()) event.preventDefault() }} className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'mb-3 -ml-2' })}>
          <ArrowLeftIcon aria-hidden="true" /> {t(chat ? '返回对话' : '返回工作台')}
        </Link>
        <div className="relative mb-4">
          <Label className="sr-only" htmlFor="settings-search">
            {t('搜索设置')}
          </Label>
          <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input
            id="settings-search"
            type="search"
            placeholder={t('搜索设置')}
            className="pl-8"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <nav className="space-y-4">
          {settingsGroups.map((group) => {
            const items = filtered.filter((item) => item.group === group.id)
            if (!items.length) return null
            return (
              <div key={group.id} role="group" aria-labelledby={`settings-group-${group.id}`}>
                <p id={`settings-group-${group.id}`} className="text-muted-foreground mb-1 px-2 text-xs font-medium">
                  {t(group.label)}
                </p>
                <div className="grid grid-cols-2 gap-1 md:flex md:flex-col">
                  {items.map((item) => (
                    <Link
                      key={item.href}
                      className={buttonVariants({
                        variant: current === item ? 'secondary' : 'ghost',
                        className: 'min-w-0 justify-start',
                      })}
                      to={item.href}
                      state={chat ? { returnTo: chat } : undefined}
                      aria-current={current === item ? 'page' : undefined}
                      onClick={(event) => {
                        if (pathname !== item.href && !confirmNavigation()) event.preventDefault()
                      }}
                    >
                      <item.icon aria-hidden="true" /> <span className="truncate">{t(item.label)}</span>
                    </Link>
                  ))}
                </div>
              </div>
            )
          })}
        </nav>
        {!filtered.length && (
          <p className="text-muted-foreground px-2 py-3 text-sm" role="status">
            {t('没有匹配的设置')}
          </p>
        )}
        </ScrollArea>
      </aside>
      {/* 内容区做成与工作台一致的圆角卡片，右、下留边距。 */}
      <main className={cn('bg-background flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:mr-2 md:mb-2 md:rounded-xl md:border', surfaceClassName)}>
        {surfaceTop}
        {/* 页头位置（`data-page-header`）：不滚动。没有页头的分区这里只是上边距。 */}
        <div ref={setHeaderSlot} data-page-header className="shrink-0 px-4 pt-4 sm:px-6 sm:pt-6" />
        {/* 卡片里列表勾选后的工具栏停靠在内容区底部，跟整页列表一样。 */}
        <ToolbarDock>
          <ScrollArea
            className="flex-1"
            contentClassName="px-4 pt-1 pb-4 sm:px-6 sm:pb-6 group-data-docked/dock:pb-20"
            scrollbarClassName="data-vertical:w-3 p-[3px] opacity-0 transition-opacity data-[hovering]:opacity-100 data-[scrolling]:opacity-100 [&>*]:bg-foreground/20 [&>*:hover]:bg-foreground/35"
          >
            <SettingsHeaderSlot.Provider value={headerSlot}>
              <div className="w-full">{children}</div>
            </SettingsHeaderSlot.Provider>
          </ScrollArea>
        </ToolbarDock>
      </main>
    </div>
  )
}
