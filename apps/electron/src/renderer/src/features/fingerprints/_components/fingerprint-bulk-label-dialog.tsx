import { ErrorToast } from '@/hooks/use-error-toast'
import { useRef, useState, type RefObject } from 'react'
import { MinusIcon, PlusIcon } from 'lucide-react'
import type { FingerprintLabelKind } from '@solipaw/api'
import { Button } from '@solipaw/ui/components/button'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@solipaw/ui/components/select'
import { Spinner } from '@solipaw/ui/components/spinner'
import { ToggleGroup, ToggleGroupItem } from '@solipaw/ui/components/toggle-group'
import { toast } from '@solipaw/ui/components/toast'
import { useLocale } from '@/i18n/locale-provider'
import type { FingerprintBulkLabelPatch, FingerprintLabels } from '../_hooks/use-fingerprint-labels'
import { LabelDot } from './fingerprint-labels'

const NO_STATUS = 'no-status'
type TagMode = 'add' | 'remove'

/** One confirmed edit applies only to the IDs captured when the More menu was opened. */
export function FingerprintBulkLabelDialog({ kind, ids, labels, disabled, returnFocus, onClose, onManage }: {
  kind: FingerprintLabelKind
  ids: readonly string[]
  labels: FingerprintLabels
  disabled: boolean
  returnFocus: RefObject<HTMLButtonElement | null>
  onClose(): void
  onManage(): void
}) {
  const { t } = useLocale()
  const tags = kind === 'tag'
  const [operation, setOperation] = useState<TagMode>('add')
  const [selected, setSelected] = useState<string[]>([])
  const [status, setStatus] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const applying = useRef(false)
  const unknown = tags ? selected.some(id => !labels.tags.some(tag => tag.id === id))
    : status !== null && status !== NO_STATUS && !labels.statuses.some(item => item.id === status)
  const canApply = !saving && !disabled && !unknown && labels.loadStatus === 'ready' && (tags ? selected.length > 0 : status !== null)
  const apply = async () => {
    if (!canApply || applying.current) return
    applying.current = true
    setSaving(true)
    setError('')
    const patch: FingerprintBulkLabelPatch = tags
      ? { tagDelta: { add: operation === 'add' ? selected : [], remove: operation === 'remove' ? selected : [] } }
      : { statusId: status === NO_STATUS ? null : status }
    try {
      const result = await labels.annotateBulk(ids, patch)
      if (!result.ok) {
        setError(result.message)
        return
      }
      toast.add({ type: 'success', title: t(tags ? '已更新 {count} 个配置的标签。' : '已更新 {count} 个配置的状态。', { count: ids.length }) })
      onClose()
    } finally {
      applying.current = false
      setSaving(false)
    }
  }

  const statusOptions = [
    { value: NO_STATUS, label: t('无状态') },
    ...labels.statuses.map(item => ({ value: item.id, label: item.name })),
  ]

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !applying.current) onClose() }}>
      <DialogContent data-testid="fingerprint-bulk-label-dialog" className="max-h-[calc(100dvh-3rem)] overflow-y-auto sm:max-w-md" showCloseButton={!saving}
        finalFocus={() => returnFocus.current?.isConnected ? returnFocus.current : null}>
        <DialogHeader className="pr-8">
          <DialogTitle>{t(tags ? '批量编辑标签' : '批量设置状态')}</DialogTitle>
          <DialogDescription>{t('将应用到已选的 {count} 个配置。', { count: ids.length })}</DialogDescription>
        </DialogHeader>
        <form className="flex min-w-0 flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void apply() }}>
          {labels.loadStatus === 'loading' ? (
            <div role="status" className="text-muted-foreground flex items-center gap-2 text-sm"><Spinner />{t('正在加载…')}</div>
          ) : labels.loadStatus === 'error' ? (
            <div className="space-y-2">
              <ErrorToast message={t('无法读取标签和状态，请重试。')} />
              <Button type="button" size="sm" variant="outline" disabled={saving} onClick={labels.reload}>{t('重试')}</Button>
            </div>
          ) : tags ? (
            <div className="space-y-2.5">
              <ToggleGroup aria-label={t('标签操作')} size="sm" value={[operation]} disabled={saving} onValueChange={(value) => {
                const next = value[0]
                if ((next !== 'add' && next !== 'remove') || next === operation) return
                setOperation(next)
                setSelected([])
                setError('')
              }}>
                <ToggleGroupItem type="button" value="add" data-testid="fingerprint-bulk-add-tags"><PlusIcon aria-hidden />{t('添加标签')}</ToggleGroupItem>
                <ToggleGroupItem type="button" value="remove" data-testid="fingerprint-bulk-remove-tags"><MinusIcon aria-hidden />{t('移除标签')}</ToggleGroupItem>
              </ToggleGroup>
              <p className="text-muted-foreground text-sm">{t('未选择的标签和现有状态保持不变。')}</p>
              {labels.tags.length ? (
                <fieldset disabled={saving} className="bg-muted/40 grid max-h-60 min-w-0 gap-1 overflow-y-auto rounded-lg border p-1.5">
                  <legend className="sr-only">{t('标签')}</legend>
                  {labels.tags.map(tag => (
                    <label key={tag.id} className="hover:bg-muted flex min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm">
                      <Checkbox checked={selected.includes(tag.id)} onCheckedChange={(checked) => {
                        setSelected(current => checked ? [...new Set([...current, tag.id])] : current.filter(id => id !== tag.id))
                        setError('')
                      }} />
                      <span className="min-w-0 truncate" title={tag.name}>{tag.name}</span>
                    </label>
                  ))}
                </fieldset>
              ) : (
                <div className="bg-muted/60 flex flex-wrap items-center justify-between gap-2 rounded-lg p-3">
                  <span className="text-muted-foreground text-sm">{t('还没有标签')}</span>
                  <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onManage}>{t('管理标签')}</Button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <p className="text-muted-foreground text-sm">{t('只更新状态，现有标签保持不变。')}</p>
              <Select value={status} items={statusOptions} disabled={saving} onValueChange={(value) => {
                setStatus(value)
                setError('')
              }}>
                <SelectTrigger aria-label={t('选择状态')} className="w-full"><SelectValue placeholder={t('选择状态')} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_STATUS}>{t('无状态')}</SelectItem>
                  {labels.statuses.map(item => (
                    <SelectItem key={item.id} value={item.id}><LabelDot color={item.color} />{item.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!labels.statuses.length ? (
                <div className="bg-muted/60 flex flex-wrap items-center justify-between gap-2 rounded-lg p-3">
                  <span className="text-muted-foreground text-sm">{t('还没有状态')}</span>
                  <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onManage}>{t('管理状态')}</Button>
                </div>
              ) : null}
            </div>
          )}
          {unknown ? (
            <div className="space-y-2">
              <p role="alert" className="text-destructive text-sm">{t('所选标签或状态已不可用，请重新选择。')}</p>
              <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => {
                setSelected([])
                setStatus(null)
                setError('')
              }}>{t('重新选择')}</Button>
            </div>
          ) : null}
          {error ? <ErrorToast message={t(error)} /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={() => { if (!applying.current) onClose() }}>{t('取消')}</Button>
            <Button type="submit" data-testid="fingerprint-bulk-label-apply" disabled={!canApply}>
              {saving ? <><Spinner />{t('正在应用…')}</> : t('应用')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
