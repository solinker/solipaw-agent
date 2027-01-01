import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * 右侧悬浮抽屉的统一规范（任务详情、新建任务、配置编辑器）：四周留 0.75rem 边距、圆角、阴影，默认宽 48rem（窄屏占满减去
 * 边距），编辑器用 `EditorSheetContent` 共享定位宽度，独立抽屉用 `cn` 覆盖 `data-[side=right]:sm:max-w-*`；
 * 弹出时从右侧滑入并淡入，收起时反过来，0.3 秒；系统设置了减少动态效果时不动。配合 `SheetContent side="right"`
 * 和 `data-floating`（提示框据此让开底部操作栏，见 packages/ui 的 toast.tsx）使用。
 */
export const floatingSheet = [
  'gap-0 overflow-hidden rounded-xl border shadow-xl duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none',
  'data-[side=right]:inset-y-3 data-[side=right]:top-[calc(var(--window-titlebar-height,0px)+0.75rem)] data-[side=right]:right-3 data-[side=right]:h-auto data-[side=right]:border',
  'data-[side=right]:w-[calc(100%-1.5rem)] data-[side=right]:sm:max-w-3xl',
  'data-[side=right]:data-starting-style:translate-x-[calc(100%+1rem)] data-[side=right]:data-ending-style:translate-x-[calc(100%+1rem)]',
].join(' ')

/**
 * 抽屉的开合：挂载后下一帧才打开（直接以打开状态挂载不播弹出动画）；`close` 先收起，动画播完才调 `onClose`
 * （调用方通常在 `onClose` 里卸载抽屉或离开路由，直接卸载就没有收起动画）。把 `open` 和 `onOpenChangeComplete`
 * 交给 `Sheet`。
 */
export function useAnimatedSheet(onClose: () => void) {
  const [open, setOpen] = useState(false)
  const closing = useRef(false)
  const latest = useRef(onClose)
  latest.current = onClose
  useEffect(() => {
    const frame = requestAnimationFrame(() => setOpen(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  const close = useCallback(() => {
    closing.current = true
    setOpen(false)
  }, [])
  const onOpenChangeComplete = useCallback((next: boolean) => {
    if (!next && closing.current) latest.current()
  }, [])
  return { open, close, onOpenChangeComplete }
}
