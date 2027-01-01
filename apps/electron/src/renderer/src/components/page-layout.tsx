import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeftIcon } from 'lucide-react'
import { useErrorToast } from '@/hooks/use-error-toast'
import { Button } from '@solipaw/ui/components/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@solipaw/ui/components/empty'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import { Skeleton } from '@solipaw/ui/components/skeleton'
import { cn } from '@solipaw/ui/lib/utils'
import { useLocale } from '@/i18n/locale-provider'

/**
 * 工作台业务页面统一布局：p-4 sm:p-6、宽度占满内容区（不设最大宽度）、text-2xl 标题（docs/frontend-ui.md）。
 * 页头（`data-page-header`）在滚动区外面，不跟着内容滚走；macOS 外壳上方已有工具行，页头上边距收小（globals.css）。
 * 页头下边距让 4px 给滚动区的 pt-1：滚动视口会裁掉溢出，第一个控件（搜索框）的聚焦光圈要留在内容里面。
 */
export function Page({ title, titleMeta, description, meta, actions, notice, back, fill, children }: {
  title: ReactNode
  /** 标题右侧的轻量状态胶囊（总数、运行中数量等），不进入 h1 的可访问名称。 */
  titleMeta?: ReactNode
  description?: string
  /** 标题下面的状态行（例如任务详情的运行状态），和说明一样贴着标题。 */
  meta?: ReactNode
  actions?: ReactNode
  /** 页面顶部的提示条（例如普通浏览器里的“在桌面端打开”）。 */
  notice?: ReactNode
  /** 标题上方的返回链接。 */
  back?: { href: string; label: string }
  /** 列表页：正文填满剩余高度，由列表自己滚动，页头和筛选不动。 */
  fill?: boolean
  children: ReactNode
}) {
  const { t } = useLocale()
  return (
    <div className="flex h-full min-h-0 flex-col">
      {notice}
      <header data-page-header className="shrink-0 px-4 pt-4 pb-4 sm:px-6 sm:pt-6">
        <div className="flex w-full flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              {back ? (
                <Link to={back.href} className="text-muted-foreground hover:text-foreground -ml-1 flex w-fit items-center gap-0.5 text-sm">
                  <ChevronLeftIcon className="size-4" />{t(back.label)}
                </Link>
              ) : null}
              <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                <h1 className="font-display truncate text-2xl font-semibold tracking-[-0.01em]">{typeof title === 'string' ? t(title) : title}</h1>
                {titleMeta}
              </div>
              {description ? <p className="text-muted-foreground text-sm">{t(description)}</p> : null}
              {meta}
            </div>
            {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      </header>
      <ScrollArea className="min-h-0 flex-1" contentClassName={cn('px-4 pt-1 pb-4 sm:px-6 sm:pb-6', fill && 'flex h-full min-h-0 flex-col')}>
        <div className={cn('flex w-full flex-col gap-5', fill && 'min-h-0 flex-1')}>
          {children}
        </div>
      </ScrollArea>
    </div>
  )
}

export type Query<T> =
  | { status: 'loading'; data?: undefined; error?: undefined; refresh(): void }
  | { status: 'error'; data?: undefined; error: string; refresh(): void }
  | { status: 'ready'; data: T; error?: undefined; refresh(): void }

/** 统一的加载、错误与重试展示。 */
export function QueryView<T>({ query, children }: { query: Query<T>; children: (data: T) => ReactNode }) {
  const { t } = useLocale()
  useErrorToast(query.error ?? '')
  if (query.status === 'loading') return <Skeleton className="h-24 w-full" data-testid="loading" />
  if (query.status === 'error')
    return <Button variant="outline" size="sm" className="self-start" onClick={query.refresh}>{t('重试')}</Button>
  return <>{children(query.data)}</>
}

export function Placeholder({ icon, title, description, children }: { icon: ReactNode; title: string; description: string; children?: ReactNode }) {
  const { t } = useLocale()
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon}</EmptyMedia>
        <EmptyTitle>{t(title)}</EmptyTitle>
        <EmptyDescription>{t(description)}</EmptyDescription>
      </EmptyHeader>
      {children}
    </Empty>
  )
}
