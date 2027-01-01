import { useId, type ComponentProps, type ReactNode } from 'react'
import { cn } from '@solipaw/ui/lib/utils'

/**
 * 抽屉编辑器（配置、任务）里的一个分区：主色竖条加标题，右边可以放一个操作，下面是内容。分区之间只有一条细线
 * （同一个容器里的第一个分区不画），分区和行都不套框、行与行之间不画线。`title` 由调用方翻译好。
 * 设置页（页头是 h1）里用 `as="h2"`，抽屉里默认 h3。
 */
export function SheetSection({ title, action, as: Heading = 'h3', className, children, ...props }: {
  title: ReactNode
  action?: ReactNode
  as?: 'h2' | 'h3'
  className?: string
  children: ReactNode
} & Omit<ComponentProps<'section'>, 'title' | 'children' | 'className'>) {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className={cn('space-y-3 border-t pt-4 first:border-t-0 first:pt-0', className)} {...props}>
      <div className="flex min-h-7 items-center justify-between gap-3">
        <Heading id={titleId} className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          <span aria-hidden className="bg-primary h-3.5 w-1 shrink-0 rounded-full" />
          {title}
        </Heading>
        {action}
      </div>
      {children}
    </section>
  )
}

/** 分区里一行设置的排法：左边标签 7rem（放得下 7 个汉字，不折行），右边控件；窄屏时上下排。 */
export const sheetRowGrid = 'grid gap-x-4 gap-y-1.5 sm:grid-cols-[7rem_minmax(0,1fr)]'
