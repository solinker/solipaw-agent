import { useEffect, useRef, useState } from 'react'
import { CheckIcon, CircleXIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import type { FingerprintLabel, FingerprintLabelKind } from '@solipaw/api'
import { Button } from '@solipaw/ui/components/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@solipaw/ui/components/dropdown-menu'
import { Input } from '@solipaw/ui/components/input'
import { Textarea } from '@solipaw/ui/components/textarea'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@solipaw/ui/components/popover'
import { cn } from '@solipaw/ui/lib/utils'
import { useLocale } from '@/i18n/locale-provider'
import type { FingerprintLabels } from '../_hooks/use-fingerprint-labels'

/** 预设颜色：绿、黄绿、黄、橙、红、粉、紫、蓝、青、灰。 */
export const LABEL_COLORS = ['#22c55e', '#84cc16', '#eab308', '#f97316', '#ef4444', '#ec4899', '#a855f7', '#3b82f6', '#06b6d4', '#94a3b8']
/** 新建时按已有个数轮着取预设颜色。 */
export const nextLabelColor = (count: number) => LABEL_COLORS[count % LABEL_COLORS.length]!
/** 一组常用状态：管理状态里还没有状态时一键加上。 */
const PRESET_STATUSES = [
  { name: '活跃', color: '#22c55e' },
  { name: '养号中', color: '#3b82f6' },
  { name: '待检查', color: '#eab308' },
  { name: '已封禁', color: '#ef4444' },
]
/** 单元格里的小按钮：平时透明，悬停浅灰底。 */
const cellButton =
  'hover:bg-muted focus-visible:ring-ring/50 inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2 disabled:pointer-events-none'

export function LabelDot({ color, className }: { color: string; className?: string }) {
  return <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', className)} style={{ backgroundColor: color }} />
}

/** 标签不分颜色：灰底小块，可带一个删除按钮。 */
function TagChip({ name, onRemove, removeLabel }: { name: string; onRemove?: () => void; removeLabel?: string }) {
  return (
    <span className="bg-muted text-foreground inline-flex h-6 max-w-28 min-w-0 shrink-0 items-center gap-1 rounded-md px-2 text-xs">
      <span className="truncate">{name}</span>
      {onRemove && (
        <button type="button" aria-label={removeLabel} className="text-muted-foreground hover:text-foreground -mr-1 rounded-full outline-none"
          onClick={(event) => {
            event.stopPropagation()
            onRemove()
          }}>
          <CircleXIcon className="size-3.5" />
        </button>
      )}
    </span>
  )
}

/** 选颜色：10 个预设，加系统取色器。 */
function ColorPicker({ value, label, onChange }: { value: string; label: string; onChange(color: string): void }) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button type="button" variant="ghost" size="icon-sm" className="bg-muted/60 shrink-0" aria-label={label} />}>
        <LabelDot color={value} className="size-3" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto gap-1 p-1.5">
        <PopoverTitle className="sr-only">{label}</PopoverTitle>
        <div className="grid grid-cols-5 gap-0.5">
          {LABEL_COLORS.map((color) => (
            <button key={color} type="button" aria-label={color} aria-pressed={color === value}
              className={cn('hover:bg-muted flex size-8 items-center justify-center rounded-md outline-none', color === value && 'bg-muted')}
              onClick={() => {
                onChange(color)
                setOpen(false)
              }}>
              <LabelDot color={color} className="size-3.5" />
            </button>
          ))}
        </div>
        <label className="text-muted-foreground hover:bg-muted flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs">
          <span aria-hidden="true" className="h-3 w-5 rounded-sm" style={{ backgroundColor: value }} />
          {t('自定义颜色')}
          <input type="color" className="sr-only" value={value} onChange={(event) => onChange(event.target.value.toLowerCase())} />
        </label>
      </PopoverContent>
    </Popover>
  )
}

/** 状态列：点开选一个状态或清掉，底部进“管理状态”。 */
export function StatusCell({ name, status, statuses, disabled, onPick, onManage }: {
  name: string
  status: FingerprintLabel | undefined
  statuses: readonly FingerprintLabel[]
  disabled: boolean
  onPick(id: string | null): void
  onManage(): void
}) {
  const { t } = useLocale()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled}
        render={<button type="button" className={cn(cellButton, !status && 'text-muted-foreground opacity-60 group-hover/row:opacity-100 hover:opacity-100')}
          aria-label={t('设置 {name} 的状态', { name })} />}>
        {status ? (
          <>
            <LabelDot color={status.color} />
            <span className="truncate">{status.name}</span>
          </>
        ) : (
          <span className="px-1">—</span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto min-w-44">
        <DropdownMenuItem onClick={() => onPick(null)}>
          <CheckIcon className={cn(status && 'invisible')} />
          {t('无状态')}
        </DropdownMenuItem>
        {statuses.map((label) => (
          <DropdownMenuItem key={label.id} onClick={() => onPick(label.id)}>
            <CheckIcon className={cn(status?.id !== label.id && 'invisible')} />
            <LabelDot color={label.color} />
            <span className="truncate">{label.name}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onManage}>
          <span aria-hidden="true" className="size-4" />
          {t('管理状态…')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** 标签列最多直接显示这么多个，其余的显示成“+N”。 */
const SHOWN_TAGS = 2

/**
 * 标签列：点开是标签输入框（已加的标签可点叉去掉，输入后回车或逗号加上，空着时退格删最后一个），
 * 下面列出还没加的已有标签，点一下加上；底部进“管理标签”改名或删除。输入的名字已有就用已有的，没有就新建。
 */
export function TagsCell({ name, assigned, tags, disabled, onChange, onCreate, onManage }: {
  name: string
  assigned: readonly FingerprintLabel[]
  tags: readonly FingerprintLabel[]
  disabled: boolean
  onChange(tagIds: string[]): void
  onCreate(name: string): Promise<FingerprintLabel | null>
  onManage(): void
}) {
  const { t, locale } = useLocale()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [adding, setAdding] = useState(false)
  const ids = assigned.map((tag) => tag.id)
  const needle = text.trim().toLocaleLowerCase(locale)
  const suggestions = tags.filter((tag) => !ids.includes(tag.id) && tag.name.toLocaleLowerCase(locale).includes(needle))
  const add = async (value: string) => {
    const label = value.trim()
    if (!label || adding) return
    const found = tags.find((tag) => tag.name === label)
    if (found) {
      if (!ids.includes(found.id)) onChange([...ids, found.id])
      return setText('')
    }
    setAdding(true)
    const created = await onCreate(label)
    setAdding(false)
    if (!created) return
    onChange([...ids, created.id])
    setText('')
  }
  return (
    <Popover open={open} onOpenChange={(next) => {
      setOpen(next)
      if (next) setText('')
    }}>
      <PopoverTrigger disabled={disabled}
        render={<button type="button" className={cn(cellButton, 'w-full overflow-hidden px-1', !assigned.length && 'text-muted-foreground')}
          aria-label={t('设置 {name} 的标签', { name })} />}>
        {assigned.length ? (
          <>
            {assigned.slice(0, SHOWN_TAGS).map((tag) => <TagChip key={tag.id} name={tag.name} />)}
            {assigned.length > SHOWN_TAGS && (
              <span className="text-muted-foreground shrink-0 text-xs tabular-nums">+{assigned.length - SHOWN_TAGS}</span>
            )}
          </>
        ) : (
          <span className="px-1">—</span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 max-w-[calc(100vw-2rem)] gap-2 p-2">
        <PopoverTitle className="sr-only">{t('设置 {name} 的标签', { name })}</PopoverTitle>
        <div className="border-input focus-within:border-ring focus-within:ring-ring/50 flex min-h-16 flex-wrap content-start items-center gap-1 rounded-md border p-1.5 focus-within:ring-2">
          {assigned.map((tag) => (
            <TagChip key={tag.id} name={tag.name} removeLabel={t('去掉 {name}', { name: tag.name })}
              onRemove={() => onChange(ids.filter((id) => id !== tag.id))} />
          ))}
          <input autoFocus value={text} maxLength={30} disabled={adding} aria-label={t('添加标签')}
            placeholder={assigned.length ? '' : t('输入后回车添加')}
            className="placeholder:text-muted-foreground h-6 min-w-20 flex-1 bg-transparent px-1 text-sm outline-none"
            onChange={(event) => setText(event.target.value.replace(/[,，]/g, ''))}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
                event.preventDefault()
                void add(text)
              } else if (event.key === 'Backspace' && !text && ids.length) onChange(ids.slice(0, -1))
            }} />
        </div>
        {suggestions.length > 0 && (
          <div className="flex max-h-32 flex-wrap gap-1 overflow-y-auto">
            {suggestions.map((tag) => (
              <button key={tag.id} type="button" onClick={() => onChange([...ids, tag.id])}
                className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex h-6 max-w-28 items-center gap-0.5 rounded-md border border-dashed px-1.5 text-xs">
                <PlusIcon className="size-3 shrink-0" />
                <span className="truncate">{tag.name}</span>
              </button>
            ))}
          </div>
        )}
        <button type="button" className="text-muted-foreground hover:text-foreground self-start px-1 text-xs"
          onClick={() => {
            setOpen(false)
            onManage()
          }}>
          {t('管理标签…')}
        </button>
      </PopoverContent>
    </Popover>
  )
}

/** 备注列：点一下原地改，回车或移开保存，Esc 放弃。空的时候只有悬停备注格本身才显示“添加备注…”。 */
export function RemarkCell({ name, value, disabled, onSave }: {
  name: string
  value: string
  disabled: boolean
  onSave(value: string): Promise<boolean>
}) {
  const { t } = useLocale()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const [saving, setSaving] = useState(false)
  /** 回车提交后禁用控件也会触发失焦，不能重复写入。Esc 退出也不提交。 */
  const finished = useRef(false)
  const commit = async () => {
    if (finished.current || saving) return
    finished.current = true
    const next = draft.trim()
    if (next === value) return setEditing(false)
    setSaving(true)
    const saved = await onSave(next)
    setSaving(false)
    if (saved) setEditing(false)
    else finished.current = false
  }
  if (editing)
    return (
      <Textarea autoFocus rows={2} value={draft} maxLength={500} disabled={saving} placeholder={t('添加备注…')}
        aria-label={t('{name} 的备注', { name })} className="max-h-32 min-h-12 resize-none px-2 py-1"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            void commit()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            finished.current = true
            setEditing(false)
          }
        }} />
    )
  return (
    <button type="button" disabled={disabled} title={value || undefined} aria-label={t('编辑 {name} 的备注', { name })}
      className={cn(cellButton, 'w-full', !value && 'text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:opacity-100 focus-visible:opacity-100')}
      onClick={() => {
        finished.current = false
        setDraft(value)
        setEditing(true)
      }}>
      <span className="truncate">{value || t('添加备注…')}</span>
    </button>
  )
}

/** 管理里的一行：颜色和名字改了就保存（名字在回车或移开时；颜色停手一会儿再存，拖动取色器不会连发）。 */
function LabelRow({ label, labels }: { label: FingerprintLabel; labels: FingerprintLabels }) {
  const { t } = useLocale()
  const [name, setName] = useState(label.name)
  const [color, setColor] = useState(label.color)
  const { saveLabel, removeLabel } = labels
  useEffect(() => setName(label.name), [label.name])
  useEffect(() => {
    if (color === label.color) return
    const timer = setTimeout(() => void saveLabel({ ...label, color }), 400)
    return () => clearTimeout(timer)
  }, [color, label, saveLabel])
  const commitName = async () => {
    const next = name.trim()
    if (!next || next === label.name) return setName(label.name)
    if (!(await saveLabel({ ...label, name: next }))) setName(label.name)
  }
  return (
    <li className="flex items-center gap-2">
      {label.kind === 'status' && <ColorPicker value={color} label={t('{name} 的颜色', { name: label.name })} onChange={setColor} />}
      <Input value={name} maxLength={30} aria-label={t('名称')} className="h-8"
        onChange={(event) => setName(event.target.value)}
        onBlur={() => void commitName()}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur()
        }} />
      <Button type="button" variant="ghost" size="icon-sm" className="text-muted-foreground shrink-0"
        aria-label={t('删除 {name}', { name: label.name })} onClick={() => void removeLabel(label.id)}>
        <Trash2Icon />
      </Button>
    </li>
  )
}

/** 管理状态或标签：改名、改色、删除（从所有配置上一并去掉），底部新建。 */
export function LabelManagerDialog({ kind, labels, onClose }: {
  kind: FingerprintLabelKind
  labels: FingerprintLabels
  onClose(): void
}) {
  const { t } = useLocale()
  const items = kind === 'status' ? labels.statuses : labels.tags
  const [name, setName] = useState('')
  const [color, setColor] = useState(() => nextLabelColor(items.length))
  const [adding, setAdding] = useState(false)
  const add = async () => {
    const text = name.trim()
    if (!text || adding) return
    setAdding(true)
    const saved = await labels.saveLabel({ kind, name: text, color })
    setAdding(false)
    if (!saved) return
    setName('')
    setColor(nextLabelColor(items.length + 1))
  }
  const addPresets = async () => {
    setAdding(true)
    for (const preset of PRESET_STATUSES) if (!(await labels.saveLabel({ kind, name: t(preset.name), color: preset.color }))) break
    setAdding(false)
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader className="pr-8">
          <DialogTitle>{kind === 'status' ? t('管理状态') : t('管理标签')}</DialogTitle>
        </DialogHeader>
        {items.length ? (
          <ul className="flex max-h-80 flex-col gap-1.5 overflow-y-auto">
            {items.map((label) => <LabelRow key={label.id} label={label} labels={labels} />)}
          </ul>
        ) : kind === 'status' ? (
          <div className="bg-muted/60 flex flex-col items-start gap-2 rounded-lg p-3">
            <span className="text-muted-foreground">{t('还没有状态')}</span>
            <Button type="button" variant="secondary" size="sm" disabled={adding} onClick={() => void addPresets()}>
              {t('添加“活跃”“养号中”“待检查”和“已封禁”')}
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground bg-muted/60 rounded-lg p-3">{t('还没有标签')}</p>
        )}
        <form className="flex items-center gap-2" onSubmit={(event) => {
          event.preventDefault()
          void add()
        }}>
          {kind === 'status' && <ColorPicker value={color} label={t('颜色')} onChange={setColor} />}
          <Input value={name} maxLength={30} className="h-8" aria-label={kind === 'status' ? t('状态名称') : t('标签名称')}
            placeholder={kind === 'status' ? t('状态名称') : t('标签名称')} onChange={(event) => setName(event.target.value)} />
          <Button type="submit" size="sm" disabled={!name.trim() || adding}>
            <PlusIcon />
            {t('添加')}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
