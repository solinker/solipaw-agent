import { useRef, useState } from 'react'
import { ArrowUpIcon, GripVerticalIcon, PlusIcon, XIcon } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { Input } from '@solipaw/ui/components/input'
import { Tabs, TabsList, TabsTrigger } from '@solipaw/ui/components/tabs'
import { Textarea } from '@solipaw/ui/components/textarea'
import { useLocale } from '@/i18n/locale-provider'
import { splitList } from '@solipaw/contracts'
import { useEditorShell } from './fields'
import { EditPanel, ResetButton } from './settings-panel'

type Check =
  | { success: true }
  | {
      success: false
      error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }
    }

export function ListPanel({
  title,
  label,
  value,
  placeholder,
  onClose,
  onApply,
  check,
  parse = splitList,
  defaults,
  sortable,
}: {
  title: string
  label: string
  value: readonly string[]
  placeholder: string
  onClose(): void
  onApply(items: string[]): void
  check(items: string[]): Check
  parse?(text: string): string[]
  defaults?: readonly string[]
  sortable?: boolean
}) {
  const { t } = useLocale()
  const { disabled } = useEditorShell()
  const [text, setText] = useState(value.join('\n'))
  const [bulk, setBulk] = useState(!!defaults)
  const dragged = useRef<number | null>(null)
  const rows = text.split('\n')
  const items = parse(text)
  const checked = check(items)
  const error = !checked.success && checked.error.issues[0]
  const index = error && error.path.find((key) => typeof key === 'number')
  const move = (from: number, to: number) => {
    if (from === to || from < 0 || from >= rows.length) return
    rows.splice(to, 0, ...rows.splice(from, 1))
    setText(rows.join('\n'))
  }
  const update = (i: number, next: string) => {
    rows[i] = next
    setText(rows.join('\n'))
  }
  return (
    <EditPanel
      title={title}
      locked={disabled}
      dirty={text !== value.join('\n')}
      onClose={onClose}
      valid={checked.success}
      onConfirm={() => onApply(items)}
      footer={
        defaults ? (
          <ResetButton onClick={() => setText(defaults.join('\n'))} />
        ) : (
          t('共 {count} 项', { count: items.length })
        )
      }
    >
      {!defaults && (
        <Tabs value={bulk ? 'bulk' : 'single'} onValueChange={(v) => setBulk(v === 'bulk')}>
          <TabsList className="w-full">
            <TabsTrigger value="single">{t('逐项编辑')}</TabsTrigger>
            <TabsTrigger value="bulk">{t('批量粘贴')}</TabsTrigger>
          </TabsList>
        </Tabs>
      )}
      {bulk ? (
        <Textarea
          value={text}
          aria-label={t(label)}
          aria-invalid={!!error}
          spellCheck={false}
          placeholder={t(placeholder)}
          disabled={disabled}
          className="min-h-56 font-mono text-xs"
          onChange={(e) => setText(e.target.value)}
        />
      ) : (
        <div className="grid min-w-0 gap-2">
          {rows.map((item, i) => (
            <div
              key={i}
              className="flex items-center gap-1"
              onDragOver={(event) => {
                if (dragged.current !== null) event.preventDefault()
              }}
              onDrop={(event) => {
                if (dragged.current !== null) {
                  event.preventDefault()
                  move(dragged.current, i)
                  dragged.current = null
                }
              }}
            >
              {sortable && (
                <span
                  draggable
                  onDragStart={(event) => {
                    dragged.current = i
                    event.dataTransfer.setData('text/plain', String(i))
                  }}
                  onDragEnd={() => {
                    dragged.current = null
                  }}
                  className="text-muted-foreground cursor-grab"
                >
                  <GripVerticalIcon className="size-4" />
                </span>
              )}
              <Input
                aria-label={t(label) + ' ' + (i + 1)}
                value={item}
                aria-invalid={index === i}
                placeholder={t(placeholder)}
                onChange={(e) => update(i, e.target.value)}
                onPaste={(e) => {
                  const input = e.clipboardData.getData('text')
                  if (!/[\r\n]/.test(input)) return
                  e.preventDefault()
                  update(i, input.replaceAll('\r', '').trim())
                }}
              />
              {sortable && i > 0 && (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('上移') + ' ' + (i + 1)}
                  onClick={() => move(i, i - 1)}
                >
                  <ArrowUpIcon />
                </Button>
              )}
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={t('移除') + ' ' + (i + 1)}
                onClick={() => setText(rows.filter((_, idx) => idx !== i).join('\n'))}
              >
                <XIcon />
              </Button>
            </div>
          ))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!rows.at(-1)?.trim()}
            onClick={() => setText(text + '\n')}
          >
            <PlusIcon />
            {t('添加一项')}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {typeof index === 'number' && t('第 {n} 条', { n: index + 1 }) + ' · '}
          {t(error.message)}
        </p>
      )}
    </EditPanel>
  )
}
