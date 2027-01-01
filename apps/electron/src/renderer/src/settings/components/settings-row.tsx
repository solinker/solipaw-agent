import type { ReactNode } from 'react'
import { Label } from '@solipaw/ui/components/label'

/** 一行设置：左边标签（可带一句说明），右边控件；窄屏上下排。 */
export function SettingsRow({ id, label, description, children }: { id: string; label: string; description?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-1.5">
        <Label htmlFor={id}>{label}</Label>
        {description ? <p id={`${id}-description`} className="text-muted-foreground text-sm">{description}</p> : null}
      </div>
      {children}
    </div>
  )
}

/** 设置里的一组（对话、任务）：组名加分隔线。 */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-6" aria-label={title}>
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  )
}
