import type { ReactNode } from 'react'
import { SettingsHeaderPortal } from './settings-frame'

/** 设置分区的页头：画到内容卡片顶上的固定位置（不跟着内容滚走，macOS 上可拖动窗口）。 */

export function SettingsPageHeader({
  title,
  description,
  id = 'settings-heading',
  actions,
  children,
}: {
  title: string
  description: string
  id?: string
  actions?: ReactNode
  children?: ReactNode
}) {
  return (
    <SettingsHeaderPortal>
    <header className="flex w-full flex-col gap-3 pb-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 flex-1 space-y-1">
        <h1 id={id} className="font-display text-2xl font-semibold tracking-[-0.01em]">
          {title}
        </h1>
        <p className="text-muted-foreground min-h-5 text-sm">{description}</p>
        {children}
      </div>
      {actions}
    </header>
    </SettingsHeaderPortal>
  )
}
