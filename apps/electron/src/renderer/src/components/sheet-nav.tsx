import { Fragment, useCallback, useEffect, useRef, useState, type ComponentType } from 'react'
import { Button } from '@solipaw/ui/components/button'
import { cn } from '@solipaw/ui/lib/utils'
import { useLocale } from '@/i18n/locale-provider'

/** 分区标题距滚动区顶部不超过这个值时，视为已经滚到这一区。 */
const ACTIVE_OFFSET = 48
/** 点击分类栏后的滚动期间保持点中的分区高亮，不被途经的分区抢走。 */
const PIN_MS = 700

export type SheetNavItem<T extends string> = {
  id: T
  title: string
  Icon: ComponentType<{ className?: string }>
  /** 右上角的小圆点：红色是有错误，主色是改过还没保存。 */
  mark?: 'invalid' | 'changed' | undefined
}

/**
 * 抽屉编辑器（配置、任务）左侧的分类栏：宽屏是左侧竖栏，窄屏是顶部横条，都是图标加文字。`groups` 之间画一条分隔线
 * （任务详情里“概览、运行记录”和设置分区分开）。
 */
export function SheetNav<T extends string>({ groups, active, onSelect, label = '设置分类', className }: {
  groups: readonly (readonly SheetNavItem<T>[])[]
  active: T | null
  onSelect: (id: T) => void
  label?: string
  className?: string
}) {
  const { t } = useLocale()
  return (
    <nav
      aria-label={t(label)}
      className={cn('flex shrink-0 gap-1 overflow-x-auto border-b px-2 py-1.5 sm:w-18 sm:flex-col sm:overflow-y-auto sm:border-r sm:border-b-0 sm:px-1 sm:py-4', className)}
    >
      {groups.filter((group) => group.length).map((group, index) => (
        <Fragment key={group[0]!.id}>
          {index ? <span aria-hidden className="bg-border mx-1 w-px shrink-0 self-stretch sm:mx-2 sm:my-1 sm:h-px sm:w-auto" /> : null}
          {group.map(({ id, title, Icon, mark }) => (
            <Button
              key={id}
              type="button"
              variant={active === id ? 'secondary' : 'ghost'}
              aria-current={active === id ? 'true' : undefined}
              className="relative h-auto min-w-14 flex-1 flex-col gap-0.5 py-1.5 text-xs sm:min-w-0 sm:flex-none sm:px-0"
              onClick={() => onSelect(id)}
            >
              <Icon className="size-4" />
              <span>{t(title)}</span>
              {mark && (
                <>
                  <span
                    aria-hidden
                    className={cn(
                      'absolute top-1 right-1.5 size-1.5 rounded-full sm:right-1',
                      mark === 'invalid' ? 'bg-destructive' : 'bg-primary'
                    )}
                  />
                  <span className="sr-only">{t(mark === 'invalid' ? '有错误' : '已修改')}</span>
                </>
              )}
            </Button>
          ))}
        </Fragment>
      ))}
    </nav>
  )
}

/**
 * 所有分区在同一个滚动区里：点分类栏滚到对应位置，手动滚动时分类栏跟着高亮。`ids` 是页面上的顺序，`selector` 找到
 * 分区的元素；暂时不显示的分区（找不到元素）跳过。
 */
export function useSectionScroll<T extends string>(ids: readonly T[], selector: (id: T) => string) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const pinned = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [active, setActive] = useState<T>(ids[0]!)
  const key = ids.join()
  const latest = useRef({ ids, selector })
  latest.current = { ids, selector }
  const section = useCallback(
    (id: T) => viewportRef.current?.querySelector<HTMLElement>(latest.current.selector(id)) ?? null,
    []
  )
  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const onScroll = () => {
      if (pinned.current) return
      const top = viewport.getBoundingClientRect().top
      const atEnd = viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 1
      const shown = latest.current.ids.filter((id) => section(id))
      let current = shown[0]
      for (const id of shown)
        if (atEnd && viewport.scrollTop > 0) current = id
        else if (section(id)!.getBoundingClientRect().top - top <= ACTIVE_OFFSET) current = id
      if (current) setActive(current)
    }
    viewport.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      viewport.removeEventListener('scroll', onScroll)
      clearTimeout(pinned.current)
    }
  }, [section, key])
  const scrollTo = useCallback(
    (id: T, behavior?: ScrollBehavior) => {
      const viewport = viewportRef.current
      const target = section(id)
      if (!viewport || !target) return
      clearTimeout(pinned.current)
      pinned.current = setTimeout(() => (pinned.current = undefined), PIN_MS)
      setActive(id)
      const offset = target.getBoundingClientRect().top - viewport.getBoundingClientRect().top
      viewport.scrollTo({
        top: viewport.scrollTop + offset,
        behavior: behavior ?? (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'),
      })
    },
    [section]
  )
  return { viewportRef, active, scrollTo }
}
