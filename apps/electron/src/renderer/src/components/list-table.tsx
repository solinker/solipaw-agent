import { createContext, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDownIcon, InfoIcon, PlayIcon, SquareIcon, XIcon } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@solipaw/ui/components/dropdown-menu'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import { Spinner } from '@solipaw/ui/components/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@solipaw/ui/components/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@solipaw/ui/components/tooltip'
import { cn } from '@solipaw/ui/lib/utils'
import { useLocale } from '@/i18n/locale-provider'

/*
 * 列表表格的统一规范（配置管理、我的任务、设置里的各个列表、只读的记录表）：
 *
 * - 没有行分隔线和外框；表头是浅灰圆角底，悬停、选中时整行是圆角浅底。
 * - 不出现横向滚动条：列按表格区域的宽度（容器查询）逐步隐藏，核心列（名称、编辑/详情图标）一直在。
 *   各列用 `hide` 里的断点，越不重要的断点越大。
 * - 能操作的列表：第一列勾选，第二列是启动/停止这类主操作（圆形图标），最后一列是 info 图标（编辑或详情）。
 *   其余操作都在勾选后浮在底部的工具栏里，次要的收进“更多”。点行的空白处切换勾选，Esc 取消。
 * - 工具栏的位置：整页列表（`ListFrame fill`）浮在表格区域底部，也就是窗口底部；
 *   卡片里的列表（设置页）挂到外层 `ToolbarDock` 的底部，跟整页列表一样贴着内容区底部，不撑高卡片。
 *   同一个停靠区里只显示一个工具栏：在另一个列表里勾选时，先前那个列表的勾选被清掉。
 */

type Dock = {
  slot: HTMLElement | null
  /** 工具栏出现时占用停靠区；已有别的工具栏就调用它的取消选择。 */
  claim(id: symbol, clear: () => void): void
  release(id: symbol): void
}

const DockContext = createContext<Dock | null>(null)

/**
 * 工具栏停靠区：放在可滚动内容区的外面（父元素要 `relative`），卡片里列表的工具栏挂到它底部居中。
 * 有工具栏时带 `data-docked`，内容区用 `group-data-docked/dock:` 在底部留出空位，免得最后一行被挡住。
 */
export function ToolbarDock({ className, children }: { className?: string; children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [docked, setDocked] = useState(false)
  const owner = useRef<{ id: symbol; clear(): void } | null>(null)
  const dock = useMemo<Dock>(() => ({
    slot,
    claim(id, clear) {
      const previous = owner.current
      owner.current = { id, clear }
      setDocked(true)
      if (previous && previous.id !== id) previous.clear()
    },
    release(id) {
      if (owner.current?.id !== id) return
      owner.current = null
      setDocked(false)
    },
  }), [slot])
  return (
    <div className={cn('group/dock relative flex min-h-0 flex-1 flex-col', className)} data-docked={docked || undefined}>
      <DockContext.Provider value={dock}>{children}</DockContext.Provider>
      <div ref={setSlot} className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-3 *:pointer-events-auto" />
    </div>
  )
}

/** 列在表格区域宽于这个断点时才显示（`@container` 在 `ListFrame` 上）。 */
export const hide = {
  sm: 'hidden @sm:table-cell',
  md: 'hidden @md:table-cell',
  lg: 'hidden @lg:table-cell',
  xl: 'hidden @xl:table-cell',
  '2xl': 'hidden @2xl:table-cell',
  '3xl': 'hidden @3xl:table-cell',
  '4xl': 'hidden @4xl:table-cell',
  '5xl': 'hidden @5xl:table-cell',
  '6xl': 'hidden @6xl:table-cell',
  '7xl': 'hidden @7xl:table-cell',
} as const

/**
 * 表格区域：容器查询的容器，勾选后的工具栏浮在底部（出现和消失都不挪动表格）。
 * `fill` 时撑满剩余高度并在里面竖向滚动（整页的列表），否则高度随内容（设置卡片里的列表）。
 */
export function ListFrame({ toolbar, fill, empty, className, children }: {
  toolbar?: ReactNode
  fill?: boolean
  /** 没有行：空状态撑满表格区域。 */
  empty?: boolean
  className?: string
  children: ReactNode
}) {
  const dock = useContext(DockContext)
  const frame = (
    <div className={cn('group/frame @container relative flex min-h-0 flex-col', fill && 'flex-1 overflow-hidden', className)}
      data-list-empty={(fill && empty) || undefined}>
      {toolbar}
      {fill ? (
        <ScrollArea
          className={cn('w-full flex-1 [&_[data-slot=table-container]]:overflow-visible', empty && '[&_[data-slot=table-container]]:h-full',
            toolbar && '[&_[data-slot=scroll-area-content]]:pb-14')}
          {...(empty ? { contentClassName: 'h-full' } : {})}
        >
          {children}
        </ScrollArea>
      ) : (
        // 卡片里的表格：列藏到只剩核心列仍放不下时（手机宽度），在表格里左右滚动，不撑宽页面。
        <div className={cn(toolbar && !dock && 'pb-14')}>{children}</div>
      )}
    </div>
  )
  // 整页列表的工具栏总在自己底部，不挂到外面的停靠区。
  return fill && dock ? <DockContext.Provider value={null}>{frame}</DockContext.Provider> : frame
}

/** 表格：用 separate 才能让单元格的圆角生效。 */
export function ListTable({ className, ...props }: ComponentProps<typeof Table>) {
  return <Table className={cn('border-separate border-spacing-0', className)} {...props} />
}

/** 表头：浅灰圆角底；`sticky` 时滚动中固定在顶部（`ListFrame fill` 里用）。 */
export function ListTableHeader({ sticky, className, ...props }: ComponentProps<typeof TableHeader> & { sticky?: boolean }) {
  return <TableHeader className={cn('[&_tr]:h-10 [&_tr]:border-0', sticky && 'bg-background sticky top-0 z-10', className)} {...props} />
}

/** 表头那一行：单元格浅灰底，两端圆角。 */
export function ListHeaderRow({ className, ...props }: ComponentProps<typeof TableRow>) {
  return (
    <TableRow
      className={cn('hover:bg-transparent [&>th]:bg-muted/60 [&>th]:text-muted-foreground [&>th]:font-normal [&>th:first-child]:rounded-l-lg [&>th:last-child]:rounded-r-lg', className)}
      {...props}
    />
  )
}

export function ListHeader({ sticky, children }: { sticky?: boolean; children: ReactNode }) {
  return (
    <ListTableHeader sticky={sticky}>
      <ListHeaderRow>{children}</ListHeaderRow>
    </ListTableHeader>
  )
}

export { TableBody as ListBody, TableCell as ListCell, TableHead as ListHead }

const rowClass =
  'group/row border-0 hover:bg-transparent has-aria-expanded:bg-transparent data-[state=selected]:bg-transparent [&>td]:transition-colors hover:[&>td]:bg-muted/50 data-[state=selected]:[&>td]:bg-muted [&>td:first-child]:rounded-l-lg [&>td:last-child]:rounded-r-lg'

/**
 * 一行：没有分隔线，悬停、选中的底色画在单元格上。传了 `onToggle` 时点行的空白处切换勾选
 * （按钮、链接、复选框各做各的；Portal 里的菜单经 React 冒泡过来时不算）。
 */
export function ListRow({ selected, onToggle, className, onClick, ...props }: ComponentProps<typeof TableRow> & {
  selected?: boolean
  onToggle?(): void
}) {
  const click = (event: MouseEvent<HTMLTableRowElement>) => {
    onClick?.(event)
    const target = event.target as HTMLElement
    if (!onToggle || !event.currentTarget.contains(target) || target.closest('a,button,input,label,[role=checkbox],[role=menuitem]')) return
    onToggle()
  }
  return (
    <TableRow className={cn(rowClass, onToggle && 'cursor-default', className)} onClick={click}
      {...(selected ? { 'data-state': 'selected' } : {})} {...props} />
  )
}

/**
 * 没有行时的提示：占满整行。整页列表（`ListFrame fill empty`）里这一行脱离表格的列网格，铺在表头下方的剩余区域居中：
 * 否则 `colSpan` 覆盖到按宽度藏起来的列，浏览器会为它补出看不见的列，把名称列挤窄、表头只画到一半。
 */
export function ListEmpty({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <TableRow className="border-0 hover:bg-transparent group-data-[list-empty]/frame:absolute group-data-[list-empty]/frame:inset-x-0 group-data-[list-empty]/frame:top-10 group-data-[list-empty]/frame:bottom-0 group-data-[list-empty]/frame:flex group-data-[list-empty]/frame:items-center group-data-[list-empty]/frame:justify-center">
      <TableCell colSpan={colSpan} className="text-muted-foreground text-center whitespace-normal">{children}</TableCell>
    </TableRow>
  )
}

/** 图标按钮：名字放在提示和无障碍名称里；`tip` 可以和名字不同（比如下载进度）。 */
export function RowIconButton({ label, tip, children, ...props }: { label: string; tip?: string; children: ReactNode } & Omit<ComponentProps<typeof Button>, 'children'>) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button size="icon-sm" variant="ghost" aria-label={label} {...props} />}>
        {children}
      </TooltipTrigger>
      <TooltipContent>{tip || label}</TooltipContent>
    </Tooltip>
  )
}

/** 第二列的主操作：没运行时是灰底播放，运行中是红底方块，切换中转圈。 */
export function RunToggle({ running, pending, label, tip, disabled, onClick }: {
  running: boolean
  pending?: boolean
  label: string
  tip?: string
  disabled?: boolean
  onClick: NonNullable<ComponentProps<typeof Button>['onClick']>
}) {
  return (
    <RowIconButton label={label} tip={tip} variant={running ? 'destructive' : 'ghost'}
      className={cn('rounded-full', !running && 'bg-muted')} disabled={disabled || pending} aria-busy={pending} onClick={onClick}>
      {pending ? <Spinner /> : running ? <SquareIcon className="size-3 fill-current" /> : <PlayIcon />}
    </RowIconButton>
  )
}

/** 最后一列：info 图标，打开编辑或详情。 */
export function InfoButton({ label, busy, ...props }: { label: string; busy?: boolean } & Omit<ComponentProps<typeof Button>, 'children'>) {
  return (
    <RowIconButton label={label} aria-busy={busy} {...props}>
      {busy ? <Spinner /> : <InfoIcon />}
    </RowIconButton>
  )
}

export function HeadCheckbox({ label, all, some, disabled, onChange }: { label: string; all: boolean; some: boolean; disabled?: boolean; onChange(checked: boolean): void }) {
  return <Checkbox aria-label={label} checked={all} indeterminate={some && !all} disabled={disabled} onCheckedChange={(checked) => onChange(Boolean(checked))} />
}

export function RowCheckbox({ label, checked, onChange }: { label: string; checked: boolean; onChange(checked: boolean): void }) {
  return <Checkbox aria-label={label} checked={checked} onCheckedChange={(next) => onChange(Boolean(next))} />
}

/**
 * 勾选状态：只对当前看得见的行（`ids`），`resetKey` 变了（换页、搜索）就清空。Esc 取消选择，
 * 输入框、弹窗和菜单里的按键不受影响。
 */
export function useListSelection(ids: readonly string[], resetKey?: unknown) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  // Activity 恢复时会重新执行 effect，只有列表范围真的变了才清空勾选。
  const previousKey = useRef(resetKey)
  useEffect(() => {
    if (Object.is(previousKey.current, resetKey)) return
    previousKey.current = resetKey
    setSelected(new Set())
  }, [resetKey])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (event.key !== 'Escape' || target.closest('input,textarea,[contenteditable],[role=dialog],[role=alertdialog],[role=menu]')) return
      setSelected((current) => (current.size ? new Set() : current))
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  const select = (targets: readonly string[], checked: boolean) =>
    setSelected((current) => {
      const next = new Set(current)
      for (const id of targets) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return next
    })
  const chosen = ids.filter((id) => selected.has(id))
  return {
    has: (id: string) => selected.has(id),
    chosen,
    all: ids.length > 0 && chosen.length === ids.length,
    some: chosen.length > 0,
    select,
    toggle: (id: string) => select([id], !selected.has(id)),
    clear: () => setSelected(new Set()),
  }
}

/** 工具栏按钮：图标 + 名字，`count` 是能作用的个数（比如可启动的几个）。 */
export function ToolbarButton({ icon, label, count, destructive, className, ...props }: {
  icon: ReactNode
  label: string
  count?: number
  destructive?: boolean
} & Omit<ComponentProps<typeof Button>, 'children'>) {
  return (
    <Button size="sm" variant="ghost" className={cn(destructive && 'text-destructive hover:text-destructive', className)} {...props}>
      {icon}
      {label}
      {count !== undefined ? <span className="text-muted-foreground tabular-nums">{count}</span> : null}
    </Button>
  )
}

/**
 * 勾选后浮在表格底部的工具栏：已选几个、取消选择、常用操作（`children`），次要的收进“更多”（`more`，放菜单项）。
 * `moreRef` 指向“更多”按钮：从菜单里打开的确认框关掉后焦点回到它。
 */
export function SelectionToolbar({ label, onClear, children, more, moreDisabled, moreRef }: {
  label: string
  onClear(): void
  children?: ReactNode
  more?: ReactNode
  moreDisabled?: boolean
  moreRef?: RefObject<HTMLButtonElement | null>
}) {
  const { t } = useLocale()
  const own = useRef<HTMLButtonElement | null>(null)
  const trigger = moreRef ?? own
  const dock = useContext(DockContext)
  const clear = useRef(onClear)
  clear.current = onClear
  useEffect(() => {
    if (!dock) return
    const id = Symbol('selection-toolbar')
    dock.claim(id, () => clear.current())
    return () => dock.release(id)
    // 只在出现和消失时占用、释放；slot 变了 dock 也会变。
  }, [dock])
  const bar = (
    <div
      role="toolbar"
      aria-label={t('批量操作')}
      className={cn('bg-popover text-popover-foreground flex w-fit flex-wrap items-center gap-1 rounded-xl border px-2 py-1.5 text-sm shadow-lg',
        dock ? 'max-w-full' : 'absolute inset-x-0 bottom-3 z-20 mx-auto max-w-[calc(100%-1.5rem)]')}
    >
      <span className="pl-2 tabular-nums">{label}</span>
      <Button size="icon-sm" variant="ghost" aria-label={t('取消选择')} title={t('取消选择')} onClick={onClear}>
        <XIcon />
      </Button>
      {children || more ? <span aria-hidden="true" className="bg-border mx-1 h-4 w-px" /> : null}
      {children}
      {more ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button ref={trigger} size="sm" variant="secondary" />}
            disabled={moreDisabled}
          >
            {t('更多')}
            <ChevronDownIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top" className="min-w-40">
            {more}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
  if (!dock) return bar
  return dock.slot ? createPortal(bar, dock.slot) : null
}
