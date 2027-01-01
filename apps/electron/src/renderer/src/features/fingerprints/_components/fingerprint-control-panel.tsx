import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Columns2Icon,
  ExpandIcon,
  GlobeIcon,
  Grid2X2Icon,
  LayersIcon,
  Maximize2Icon,
  Minimize2Icon,
  MonitorIcon,
  PlayIcon,
  RefreshCwIcon,
  SquareIcon,
} from 'lucide-react'
import type { FingerprintAnnotation, FingerprintLabel } from '@solipaw/api'
import { MAX_MIRROR_PREVIEWS } from '@solipaw/browser-mirror'
import { MirrorPanel } from '@solipaw/browser-mirror/components/mirror-panel'
import type { FingerprintOption } from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@solipaw/ui/components/select'
import { Sheet, SheetHeader, SheetTitle } from '@solipaw/ui/components/sheet'
import { Spinner } from '@solipaw/ui/components/spinner'
import { cn } from '@solipaw/ui/lib/utils'
import { useAnimatedSheet } from '@/components/floating-sheet'
import { EditorSheetContent } from '@/components/secondary-panel'
import { useLocale } from '@/i18n/locale-provider'
import { useBrowserMirror } from '../_hooks/use-browser-mirror'

type WindowInfo = { id: string; name: string }
type ViewMode = 'grid' | 'focus'
type GridDensity = 'auto' | '2' | '3'

function WindowPreview({
  item,
  current,
  detail,
  compact,
  tagColors,
  initialPage,
  stopping,
  onSelect,
  onZoom,
  onStop,
  onTab,
}: {
  item: WindowInfo
  current: boolean
  detail: boolean
  compact?: boolean | undefined
  tagColors?: readonly string[] | undefined
  initialPage?: string | undefined
  stopping?: boolean | undefined
  onSelect(): void
  onZoom(pageId?: string): void
  onStop?: (() => void) | undefined
  onTab(value: { id: string; pageId: string }): void
}) {
  const { t } = useLocale()
  const view = useBrowserMirror(item.id, !detail, initialPage)
  const { pageId, sessionId } = view
  const host = view.tabs?.find(tab => tab.pageId === pageId)?.title

  useEffect(() => {
    if (current && sessionId && pageId) onTab({ id: item.id, pageId })
  }, [current, sessionId, pageId, item.id, onTab])

  if (detail) {
    return (
      <MirrorPanel
        {...view}
        windows={[{ sourceId: item.id, label: item.name }]}
        activeId={item.id}
        className="min-h-0 gap-2 [&>div.relative]:min-h-0 [&>div.relative]:flex-1"
      />
    )
  }

  const unavailable = view.state === 'unavailable'
  const live = view.state === 'live'
  const stateLabel = live ? t('实时') : unavailable ? t('已断开') : t('同步中')

  return (
    <article
      data-testid={'fingerprint-tile-' + item.id}
      onDoubleClick={() => onZoom(pageId)}
      className={cn(
        'group/tile bg-card/80 relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border transition-all',
        compact && 'h-28 shrink-0 sm:h-30',
        current
          ? 'border-success/75 ring-success/25 shadow-sm ring-1'
          : 'border-border/80 hover:border-foreground/30'
      )}
    >
      <Button
        type="button"
        size="sm"
        variant="ghost"
        data-testid={'fingerprint-select-' + item.id}
        aria-pressed={current}
        title={item.name}
        onClick={onSelect}
        className="h-full min-h-0 w-full flex-col items-stretch justify-start gap-0 rounded-xl p-0! focus-visible:ring-inset"
      >
        <span
          className={cn(
            'flex h-8 shrink-0 items-center gap-1.5 border-b px-2.5 text-xs',
            current ? 'bg-success/10 border-success/25' : 'bg-muted/45 border-border/60'
          )}
        >
          {tagColors?.length ? (
            <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
              {tagColors.slice(0, 2).map((color, idx) => (
                <span key={idx} className="size-1.5 rounded-full" style={{ backgroundColor: color }} />
              ))}
            </span>
          ) : (
            <GlobeIcon className={cn('size-3.5 shrink-0', current ? 'text-success' : 'text-muted-foreground')} />
          )}
          <span className="truncate font-medium">{item.name}</span>
          {!compact && (
            <span className="text-muted-foreground min-w-0 flex-1 truncate text-left font-mono text-[11px] font-normal">
              {host}
            </span>
          )}
          {current && (
            <span className="bg-success/15 text-success ml-auto flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold">
              <span className="size-1.5 rounded-full bg-current" />
              {t('当前')}
            </span>
          )}
        </span>
        <div className="relative flex min-h-0 w-full flex-1 bg-black/90">
          <canvas ref={view.canvasRef} hidden={!live} className="h-full w-full object-contain" />
          {!live && (
            <span className="text-muted-foreground bg-background/60 flex min-h-0 flex-1 items-center justify-center px-4 text-center text-xs font-normal whitespace-normal">
              {view.message ?? t('正在同步浏览器实时画面…')}
            </span>
          )}
        </div>
      </Button>

      {!compact && (
        <div
          onDoubleClick={event => event.stopPropagation()}
          className={cn(
            'pointer-events-none absolute inset-x-2 bottom-2 flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/75 px-2 py-1 text-[11px] text-white backdrop-blur-md transition-opacity',
            current
              ? 'opacity-100'
              : 'opacity-0 group-focus-within/tile:opacity-100 group-hover/tile:opacity-100 pointer-coarse:opacity-100'
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate font-mono text-[10px] text-white/80">
            <span
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                live ? 'bg-success' : unavailable ? 'bg-destructive' : 'bg-muted-foreground'
              )}
            />
            {stateLabel}
          </span>
          <div className="pointer-events-auto flex shrink-0 items-center gap-1">
            {unavailable && (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                className="text-white hover:bg-white/15 hover:text-white"
                aria-label={t('重连')}
                onClick={view.onRefresh}
              >
                <RefreshCwIcon />
              </Button>
            )}
            <Button
              type="button"
              size="icon-xs"
              variant="secondary"
              data-testid={'fingerprint-zoom-' + item.id}
              aria-label={t('放大查看 {name}', { name: item.name })}
              onClick={() => onZoom(pageId)}
              className="bg-white/15 text-white hover:bg-white/25"
            >
              <ExpandIcon />
            </Button>
            {onStop && (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={stopping}
                aria-label={t('停止 {name}', { name: item.name })}
                onClick={onStop}
                className="text-white/80 hover:bg-destructive/80 hover:text-white"
              >
                {stopping ? <Spinner className="size-3" /> : <SquareIcon className="size-3" />}
              </Button>
            )}
          </div>
        </div>
      )}
    </article>
  )
}

export function FingerprintControlPanel({
  windows,
  tags,
  annotations,
  options,
  initialId,
  unsupported,
  pendingIds,
  onLaunch,
  onStop,
  onClose,
  returnFocus,
}: {
  windows: readonly WindowInfo[]
  tags: readonly FingerprintLabel[]
  annotations: Record<string, FingerprintAnnotation>
  options: readonly FingerprintOption[]
  initialId: string | undefined
  unsupported: boolean
  pendingIds?: ReadonlySet<string> | undefined
  onLaunch?: ((id: string) => void) | undefined
  onStop?: ((id: string) => void) | undefined
  onClose(): void
  returnFocus(): HTMLElement | null
}) {
  const { t } = useLocale()
  const sheet = useAnimatedSheet(onClose)
  const heading = useRef<HTMLHeadingElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [viewMode, setViewMode] = useState<ViewMode>('grid')
  const [density, setDensity] = useState<GridDensity>('auto')
  const [group, setGroup] = useState('all')
  const [active, setActive] = useState(initialId ?? windows.at(-1)?.id)
  const [zoom, setZoom] = useState<{ id: string; pageId?: string | undefined }>()
  const [selectedTab, setSelectedTab] = useState<{ id: string; pageId: string }>()

  // 最新打开的窗口排在前面。原目标退出时不静默换绑，等待用户确认其他卡片。
  const ordered = useMemo(() => [...windows].reverse(), [windows])
  const current = windows.find(item => item.id === active)
  const detail = windows.find(item => item.id === zoom?.id)
  const visible = useMemo(
    () => ordered.filter(item => group === 'all' || annotations[item.id]?.tagIds.includes(group)),
    [ordered, group, annotations]
  )
  const tagColorMap = useMemo(() => new Map(tags.map(tag => [tag.id, tag.color])), [tags])
  const colorsOf = (id: string) =>
    (annotations[id]?.tagIds ?? [])
      .map(tagId => tagColorMap.get(tagId))
      .filter((color): color is string => Boolean(color))

  // 窗口清单可能晚于抽屉到达。首次定位跟随目标，用户翻页后保留页码。
  const [page, setPage] = useState<number>()
  const targetPage = Math.floor(visible.findIndex(item => item.id === active) / MAX_MIRROR_PREVIEWS)
  const pages = Math.ceil(visible.length / MAX_MIRROR_PREVIEWS)
  const index = Math.max(0, Math.min(page ?? targetPage, pages - 1))
  const items = detail ? [detail] : visible.slice(index * MAX_MIRROR_PREVIEWS, (index + 1) * MAX_MIRROR_PREVIEWS)
  const inView = items.some(item => item.id === active)
  const groups = [{ value: 'all', label: t('全部分组') }, ...tags.map(tag => ({ value: tag.id, label: tag.name }))]

  // 主副聚焦模式下的主舞台目标：优先展示当前选中配置，否则取当前页第一个。
  const focusTarget = useMemo(() => {
    if (viewMode !== 'focus' || detail || !items.length) return undefined
    return items.find(item => item.id === active) ?? items[0]
  }, [viewMode, detail, items, active])

  const quickLaunchOptions = useMemo(() => {
    if (!onLaunch || !options.length) return []
    const runningSet = new Set(windows.map(w => w.id))
    return options.filter(opt => !runningSet.has(opt.id)).slice(0, 6)
  }, [onLaunch, options, windows])

  useEffect(() => {
    if (selectedTab && !windows.some(item => item.id === selectedTab.id)) setSelectedTab(undefined)
    if (!active && windows.length) setActive(windows.at(-1)?.id)
    if (zoom && !detail) setZoom(undefined)
  }, [active, windows, zoom, detail, selectedTab])

  const back = () => setZoom(undefined)
  const showCurrent = () => {
    back()
    setGroup('all')
    setPage(undefined)
  }

  const gridColsClass = useMemo(() => {
    if (density === '2') return 'sm:grid-cols-2 sm:auto-rows-[minmax(12rem,1fr)]'
    if (density === '3') return 'sm:grid-cols-3 sm:auto-rows-[minmax(10rem,1fr)]'
    if (items.length === 1) return 'sm:grid-cols-1 sm:grid-rows-1'
    if (items.length === 2) return 'sm:grid-cols-2 sm:content-center sm:grid-rows-[minmax(0,68%)]'
    if (items.length <= 4) return 'sm:grid-cols-2 sm:grid-rows-2'
    if (items.length <= 6) return 'sm:grid-cols-3 sm:grid-rows-2'
    return 'sm:grid-cols-3 sm:grid-rows-3'
  }, [density, items.length])

  return (
    <Sheet
      open={sheet.open}
      onOpenChange={next => {
        if (!next) sheet.close()
      }}
      onOpenChangeComplete={sheet.onOpenChangeComplete}
    >
      <EditorSheetContent
        width={expanded ? '120rem' : '60rem'}
        data-testid="fingerprint-control-panel"
        initialFocus={heading}
        finalFocus={returnFocus}
        onKeyDown={event => {
          if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing) return
          if (detail && event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            back()
          } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'j') {
            event.preventDefault()
            sheet.close()
          }
        }}
      >
        <SheetHeader className="bg-muted/20 flex-row items-center gap-2 border-b px-3 py-2.5 pr-12 sm:pl-4">
          <SheetTitle ref={heading} tabIndex={-1} className="flex shrink-0 items-center gap-2 text-sm outline-none">
            <Grid2X2Icon className="hidden size-4 sm:block" />
            {t('配置中控')}
          </SheetTitle>
          <span
            className={cn(
              'hidden items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs sm:inline-flex',
              visible.length
                ? 'bg-success/12 text-success border-success/25'
                : 'bg-muted/50 text-muted-foreground border-border'
            )}
            title={t('预览画面仅在本机显示')}
          >
            <span className={cn('size-1.5 rounded-full', visible.length ? 'bg-success' : 'bg-muted-foreground')} />
            {t('{count} 个配置运行中', { count: visible.length })}
          </span>

          <div className="ml-auto flex min-w-0 items-center gap-1.5">
            {!detail && visible.length > 0 && (
              <div
                role="group"
                aria-label={t('视图模式')}
                className="bg-muted/50 hidden items-center rounded-lg border p-0.5 sm:inline-flex"
              >
                <Button
                  type="button"
                  size="xs"
                  variant={viewMode === 'grid' ? 'secondary' : 'ghost'}
                  className="h-6 gap-1 px-2 text-[11px]"
                  onClick={() => setViewMode('grid')}
                >
                  <Grid2X2Icon className="size-3" />
                  {t('屏幕墙')}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant={viewMode === 'focus' ? 'secondary' : 'ghost'}
                  className="h-6 gap-1 px-2 text-[11px]"
                  onClick={() => setViewMode('focus')}
                >
                  <Columns2Icon className="size-3" />
                  {t('主副聚焦')}
                </Button>
              </div>
            )}

            {!detail && viewMode === 'grid' && visible.length > 1 && (
              <div
                role="group"
                aria-label={t('网格密度')}
                className="bg-muted/50 hidden items-center rounded-lg border p-0.5 md:inline-flex"
              >
                {(['auto', '2', '3'] as const).map(mode => (
                  <Button
                    key={mode}
                    type="button"
                    size="xs"
                    variant={density === mode ? 'secondary' : 'ghost'}
                    className="h-6 px-2 text-[11px]"
                    onClick={() => setDensity(mode)}
                  >
                    {t(mode === 'auto' ? '自动' : mode === '2' ? '2列' : '3列')}
                  </Button>
                ))}
              </div>
            )}

            <Select
              items={groups}
              value={group}
              onValueChange={value => {
                if (value) {
                  setGroup(value)
                  setPage(0)
                  back()
                }
              }}
            >
              <SelectTrigger
                data-testid="fingerprint-groups"
                aria-label={t('按标签分组')}
                className="h-7 max-w-[32vw] gap-1.5 text-xs"
              >
                <LayersIcon className="size-3.5" />
                <SelectValue className="truncate" />
              </SelectTrigger>
              <SelectContent>
                {groups.map(item => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="hidden sm:inline-flex"
              aria-label={t(expanded ? '还原画面' : '放大画面')}
              onClick={() => setExpanded(value => !value)}
            >
              {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
            </Button>
          </div>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-2.5 px-3 py-3 sm:px-4">
          {detail && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="xs" data-testid="fingerprint-back" onClick={back}>
                  <ArrowLeftIcon />
                  {t('返回同屏')}
                </Button>
                {visible.length > 1 && (
                  <Select
                    items={visible.map(w => ({ value: w.id, label: w.name }))}
                    value={detail.id}
                    onValueChange={nextId => {
                      if (nextId) setZoom({ id: nextId })
                    }}
                  >
                    <SelectTrigger aria-label={t('切换窗口')} className="h-7 max-w-48 text-xs">
                      <SelectValue className="truncate" />
                    </SelectTrigger>
                    <SelectContent>
                      {visible.map(w => (
                        <SelectItem key={w.id} value={w.id}>
                          {w.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {detail !== current && (
                  <Button variant="outline" size="xs" onClick={() => setActive(detail.id)}>
                    {t('设为当前配置')}
                  </Button>
                )}
              </div>
            </div>
          )}

          {!items.length ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-5 px-4 text-center">
              <div className="flex flex-col items-center gap-2">
                <div className="bg-muted/50 text-muted-foreground flex size-11 items-center justify-center rounded-xl border">
                  <MonitorIcon className="size-5" />
                </div>
                <p className="text-muted-foreground text-sm">
                  {t(
                    group !== 'all'
                      ? '此分组暂无运行中的配置。'
                      : unsupported
                        ? '当前运行的浏览器暂不支持实时镜像。'
                        : '打开浏览器配置后，实时画面会自动显示在这里。'
                  )}
                </p>
              </div>
              {group === 'all' && !unsupported && quickLaunchOptions.length > 0 && onLaunch && (
                <div className="flex w-full max-w-lg flex-col gap-2">
                  <span className="text-muted-foreground text-xs">{t('快速启动配置')}</span>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {quickLaunchOptions.map(opt => {
                      const launching = pendingIds?.has(opt.id) ?? false
                      return (
                        <div
                          key={opt.id}
                          className="bg-muted/30 hover:border-foreground/25 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors"
                        >
                          <span className="min-w-0 truncate text-xs font-medium" title={opt.name}>
                            <span className="text-muted-foreground mr-1.5 font-mono">#{opt.serial}</span>
                            {opt.name}
                          </span>
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            disabled={launching}
                            className="shrink-0 gap-1"
                            onClick={() => onLaunch(opt.id)}
                          >
                            {launching ? <Spinner className="size-3" /> : <PlayIcon className="size-3" />}
                            {t('启动')}
                          </Button>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : detail ? (
            <div className="min-h-0 flex-1">
              {sheet.open && (
                <WindowPreview
                  key={'detail:' + detail.id}
                  item={detail}
                  current={detail === current}
                  detail
                  initialPage={zoom?.pageId}
                  onTab={setSelectedTab}
                  onSelect={() => setActive(detail.id)}
                  onZoom={pageId => setZoom({ id: detail.id, pageId })}
                />
              )}
            </div>
          ) : viewMode === 'focus' && focusTarget ? (
            <div className="flex min-h-0 flex-1 flex-col gap-2.5 sm:flex-row">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                {sheet.open && (
                  <WindowPreview
                    key={'focus:' + focusTarget.id}
                    item={focusTarget}
                    current={focusTarget === current}
                    detail
                    initialPage={selectedTab?.id === focusTarget.id ? selectedTab.pageId : undefined}
                    onTab={setSelectedTab}
                    onSelect={() => setActive(focusTarget.id)}
                    onZoom={pageId => setZoom({ id: focusTarget.id, pageId })}
                  />
                )}
              </div>
              {items.length > 1 && (
                <div className="flex shrink-0 flex-col gap-2 sm:w-56">
                  <div className="text-muted-foreground flex items-center justify-between px-0.5 text-[11px]">
                    <span>{t('其他运行画面')}</span>
                    <span>{t('点击切屏')}</span>
                  </div>
                  <div className="flex min-h-0 flex-1 gap-2 overflow-auto pb-1 sm:flex-col sm:pb-0">
                    {sheet.open &&
                      items.map(item =>
                        item.id === focusTarget.id ? (
                          <Button
                            variant="ghost"
                            key={'film-active:' + item.id}
                            type="button"
                            onClick={() => setActive(item.id)}
                            className="bg-success/10 border-success/60 flex h-12 shrink-0 items-center justify-between gap-2 rounded-xl border px-3 text-left text-xs transition-colors"
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span className="bg-success size-1.5 shrink-0 rounded-full" />
                              <span className="truncate font-medium">{item.name}</span>
                            </span>
                            <span className="text-success shrink-0 text-[10px] font-semibold">{t('当前')}</span>
                          </Button>
                        ) : (
                          <WindowPreview
                            key={'film:' + item.id}
                            item={item}
                            current={false}
                            detail={false}
                            compact
                            tagColors={colorsOf(item.id)}
                            initialPage={selectedTab?.id === item.id ? selectedTab.pageId : undefined}
                            onTab={setSelectedTab}
                            onSelect={() => setActive(item.id)}
                            onZoom={pageId => setZoom({ id: item.id, pageId })}
                          />
                        )
                      )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div
              data-testid="fingerprint-grid"
              className={cn(
                'grid min-h-0 flex-1 auto-rows-[minmax(10rem,28vh)] gap-2.5 overflow-auto sm:auto-rows-auto',
                gridColsClass
              )}
            >
              {sheet.open &&
                items.map(item => (
                  <WindowPreview
                    key={'tile:' + item.id}
                    item={item}
                    current={item === current}
                    detail={false}
                    tagColors={colorsOf(item.id)}
                    initialPage={selectedTab?.id === item.id ? selectedTab.pageId : undefined}
                    stopping={pendingIds?.has(item.id)}
                    onTab={setSelectedTab}
                    onSelect={() => setActive(item.id)}
                    onZoom={pageId => setZoom({ id: item.id, pageId })}
                    onStop={onStop ? () => onStop(item.id) : undefined}
                  />
                ))}
            </div>
          )}

          {((pages > 1 && !detail) || (current && !inView) || (active && !current && windows.length > 0)) && (
            <div className="text-muted-foreground flex flex-wrap items-center justify-center gap-2 text-xs">
              {current && !inView && (
                <Button size="xs" variant="outline" onClick={showCurrent}>
                  {t('显示当前配置：{name}', { name: current.name })}
                </Button>
              )}
              {!current && t('当前配置已关闭，请选择其他画面。')}
              {pages > 1 && !detail && (
                <>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    disabled={!index}
                    aria-label={t('上一页')}
                    onClick={() => setPage(index - 1)}
                  >
                    <ChevronLeftIcon />
                  </Button>
                  <span className="tabular-nums">
                    {index + 1} / {pages}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    disabled={index + 1 === pages}
                    aria-label={t('下一页')}
                    onClick={() => setPage(index + 1)}
                  >
                    <ChevronRightIcon />
                  </Button>
                </>
              )}
            </div>
          )}
        </div>

      </EditorSheetContent>
    </Sheet>
  )
}
