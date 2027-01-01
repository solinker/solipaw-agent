import { useId, useState } from 'react'
import { proxyPoolGroupSchema, type ProxyPoolEntry } from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import { FieldError } from '@solipaw/ui/components/field'
import { Label } from '@solipaw/ui/components/label'
import { useLocale } from '@/i18n/locale-provider'
import { GroupInput, PoolProxySelect } from './proxy-form-parts'

/** 分组随代理保存。新建时选一个已有代理，或将组名带入添加代理抽屉。 */
export function ProxyGroupDialog({ ids, entries, groups, busy, onMove, onAddProxy, onClose }: {
  ids: string[] | 'new'
  entries: readonly ProxyPoolEntry[]
  groups: readonly string[]
  busy: boolean
  onMove(ids: string[], group: string | null): void
  onAddProxy(group: string): void
  onClose(): void
}) {
  const { t } = useLocale()
  const id = useId()
  const creating = ids === 'new'
  const [proxy, setProxy] = useState<string | null>(null)
  const [group, setGroup] = useState('')
  const [error, setError] = useState('')
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{creating ? t('添加分组') : t('把 {count} 个代理移到分组', { count: ids.length })}</DialogTitle>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={(event) => {
          event.preventDefault()
          if (!creating && !group.trim()) return onMove(ids, null)
          const checked = proxyPoolGroupSchema.safeParse(group)
          if (!checked.success) return setError(checked.error.issues[0]?.message ?? '分组名无效')
          if (!creating) return onMove(ids, checked.data)
          if (proxy) onMove([proxy], checked.data)
          else onAddProxy(checked.data)
        }}>
          {creating && <Label htmlFor={id}>{t('分组名称')}</Label>}
          <GroupInput id={id} required={creating} value={group} groups={groups} disabled={busy} onChange={(value) => {
            setGroup(value)
            setError('')
          }} />
          <FieldError className="text-xs">{error && t(error)}</FieldError>
          {creating && entries.length > 0 && (
            <>
              <Label htmlFor={id + '-proxy'}>{t('代理')}</Label>
              <PoolProxySelect id={id + '-proxy'} entries={entries} value={proxy} noneLabel="添加新代理" disabled={busy} onChange={setProxy} />
            </>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('取消')}</Button>
            <Button type="submit" disabled={busy || (creating && !group.trim())}>
              {creating ? t(proxy ? '添加分组' : '下一步：添加代理') : t(group.trim() ? '移动' : '移出分组')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
