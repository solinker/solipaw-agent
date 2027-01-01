import { useRef, useState, type ReactNode } from 'react'
import { ChevronRightIcon } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { SecondaryPanel } from '@/components/secondary-panel'
import { useLocale } from '@/i18n/locale-provider'
import { getIn, sameDraft, setIn, type FingerprintDraft } from '@solipaw/contracts'
import { EditorProvider, FieldMessage, useEditorShell } from './fields'

export function PanelSummary({
  summary,
  action,
  paths,
  label,
  onOpen,
}: {
  summary: string
  action: string
  label?: string
  paths: readonly string[]
  onOpen(): void
}) {
  const { t } = useLocale()
  const { errors, disabled } = useEditorShell()
  const issues = Object.keys(errors).filter((key) =>
    paths.some((path) => key === path || key.startsWith(path + '.'))
  )
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="text-muted-foreground min-w-0 text-xs wrap-anywhere tabular-nums">{summary}</span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          aria-haspopup="dialog"
          aria-label={label ? t(label) : undefined}
          data-issue-paths={issues.join(' ')}
          aria-invalid={!!issues.length}
          onClick={onOpen}
        >
          {t(action)} <ChevronRightIcon className="size-3.5" />
        </Button>
      </div>
      <FieldMessage paths={issues} />
    </>
  )
}

// 复用主表单字段，但面板内的所有写入只修改局部草稿。关闭动画结束后再卸载。
export function SettingsPanel({
  title,
  onClose,
  initial,
  children,
  footer,
  changed,
  valid,
  onApply,
}: {
  title: string
  onClose(): void
  initial?: FingerprintDraft
  children: ReactNode
  footer?: ReactNode
  changed?: boolean
  valid?: (draft: FingerprintDraft) => boolean
  onApply: (draft: FingerprintDraft) => void
}) {
  const parent = useEditorShell()
  const [start] = useState(initial ?? parent.draft)
  const [draft, replace] = useState(start)
  const errors = Object.fromEntries(
    Object.entries(parent.errors).filter(([path]) =>
      sameDraft(getIn(parent.draft, path), getIn(draft, path))
    )
  )

  return (
    <EditorProvider
      value={{
        ...parent,
        draft,
        errors,
        replace,
        set: (path, value) => replace((current) => setIn(current, path, value)),
      }}
    >
      <EditPanel
        title={title}
        dirty={changed || !sameDraft(start, draft)}
        locked={parent.disabled}
        onClose={onClose}
        footer={footer}
        valid={!valid || valid(draft)}
        onConfirm={() => {
          if (changed || !sameDraft(parent.draft, draft)) onApply(draft)
        }}
      >
        {children}
      </EditPanel>
    </EditorProvider>
  )
}

export function ResetButton({ onClick }: { onClick(): void }) {
  const { t } = useLocale()
  return (
    <Button type="button" variant="ghost" size="sm" onClick={onClick}>
      {t('恢复默认')}
    </Button>
  )
}

export function EditPanel({
  title,
  dirty,
  locked,
  onClose,
  onConfirm,
  valid = true,
  footer,
  children,
}: {
  title: string
  dirty?: boolean
  locked?: boolean
  onClose(): void
  onConfirm(): void
  valid?: boolean
  footer?: ReactNode
  children: ReactNode
}) {
  const { t } = useLocale()
  const body = useRef<HTMLDivElement>(null)
  return (
    <SecondaryPanel
      initialFocus={() =>
        body.current?.querySelector<HTMLElement>('[aria-invalid="true"]:not(:disabled)') ?? true
      }
      title={t(title)}
      dirty={dirty}
      locked={locked}
      onClose={onClose}
      footer={({ requestClose, close }) => (
        <>
          <div className="text-muted-foreground mr-auto text-xs tabular-nums">{footer}</div>
          <Button type="button" variant="ghost" disabled={locked} onClick={requestClose}>
            {t('取消')}
          </Button>
          <Button
            type="button"
            disabled={locked || !valid}
            onClick={() => {
              onConfirm()
              close()
            }}
          >
            {t('确定')}
          </Button>
        </>
      )}
    >
      <div
        ref={body}
        className="flex min-w-0 flex-col gap-4 **:data-editor-row:grid-cols-1"
        onKeyDown={(event) => {
          if (
            event.key === 'Enter' &&
            event.target instanceof HTMLInputElement &&
            !event.nativeEvent.isComposing
          )
            event.preventDefault()
        }}
      >
        {children}
      </div>
    </SecondaryPanel>
  )
}
