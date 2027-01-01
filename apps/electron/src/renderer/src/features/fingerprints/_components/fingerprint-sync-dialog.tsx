import { useState } from 'react'
import type { FingerprintProfile } from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@solipaw/ui/components/dialog'
import { Spinner } from '@solipaw/ui/components/spinner'
import { toast } from '@solipaw/ui/components/toast'
import { ToggleGroup, ToggleGroupItem } from '@solipaw/ui/components/toggle-group'
import { SheetSection } from '@/components/sheet-section'
import { useLocale } from '@/i18n/locale-provider'
import { syncGroups, syncLabels } from '@/lib/fingerprint-sync'
import type { BrowserSettingsState } from '../../_hooks/use-browser-settings'
import { planSyncChanges, syncSaveFailures, type SyncEdits } from '../_lib/fingerprint-sync-batch'

const modes = [
  { value: 'keep', label: '保持不变' },
  { value: 'on', label: '开启' },
  { value: 'off', label: '关闭' },
] as const

export function FingerprintSyncDialog({ profiles, state, occupied, onClose, onDone }: {
  profiles: readonly FingerprintProfile[]
  state: BrowserSettingsState
  occupied: (id: string) => boolean
  onClose: () => void
  onDone: (failedIds: ReadonlySet<string>) => void
}) {
  const { t } = useLocale()
  const [edits, setEdits] = useState<SyncEdits>({})
  const [progress, setProgress] = useState<number | null>(null)
  const [failures, setFailures] = useState<ReturnType<typeof syncSaveFailures>>([])
  const { changed, affected } = planSyncChanges(profiles, edits)
  const saving = progress !== null
  const disabled = saving || state.busy || !state.available
  const inUse = changed.filter(({ id }) => occupied(id)).length
  const canSave = !disabled && !inUse && changed.length > 0
  const save = async () => {
    if (!canSave) return
    setProgress(0)
    const results = await state.commandAll(
      changed.map((profile) => ({ action: 'saveFingerprint' as const, profile })),
      setProgress,
    )
    setProgress(null)
    const failed = syncSaveFailures(changed, results)
    onDone(new Set(failed.map(({ id }) => id)))
    if (failed.length) return setFailures(failed)
    toast.add({ type: 'success', title: t('已修改 {count} 个配置的同步项。', { count: changed.length }) })
    onClose()
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-xl" showCloseButton={!saving && !failures.length}>
        <DialogHeader className="pr-8">
          <DialogTitle>{t('批量修改同步项')}</DialogTitle>
          <DialogDescription>
            {failures.length
              ? t('已保存 {saved} 个，未能确认保存 {failed} 个。请检查以下配置。', {
                  saved: changed.length - failures.length, failed: failures.length,
                })
              : t('已选 {count} 个配置。只修改指定的同步项，关闭同步不会删除已有云端快照。', { count: profiles.length })}
          </DialogDescription>
        </DialogHeader>
        {failures.length ? (
          <>
            <ul role="alert" className="min-h-0 space-y-2 overflow-y-auto wrap-anywhere">
              {failures.map(({ id, name, message }) => (
                <li key={id}><strong>{name}</strong><p className="text-destructive text-xs">{t(message)}</p></li>
              ))}
            </ul>
            <DialogFooter>
              <Button onClick={onClose}>{t('关闭')}</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <div className="-mx-1 min-h-0 space-y-3 overflow-y-auto p-1">
              {syncGroups.map(({ title, items }) => (
                <SheetSection key={title} title={t(title)} className="space-y-2">
                  {items.map((item) => (
                    <div key={item} className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{t(syncLabels[item])}</span>
                        {edits[item] && edits[item] !== 'keep' && (
                          <span className="text-muted-foreground text-xs">
                            {t('影响 {count} 个配置', { count: affected.get(item)?.length ?? 0 })}
                          </span>
                        )}
                      </div>
                      <ToggleGroup
                        aria-label={t(syncLabels[item])} size="sm" spacing={1} value={[edits[item] ?? 'keep']}
                        disabled={disabled} className="bg-muted-hover max-w-full flex-wrap p-0.5"
                        onValueChange={([next]) => {
                          const mode = modes.find(({ value }) => value === next)
                          if (mode) setEdits({ ...edits, [item]: mode.value })
                        }}
                      >
                        {modes.map(({ value, label }) => (
                          <ToggleGroupItem key={value} value={value}
                            className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground px-3 aria-pressed:shadow-sm">
                            {t(label)}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>
                    </div>
                  ))}
                </SheetSection>
              ))}
            </div>
            <p role="status" className="text-muted-foreground text-xs">
              {inUse
                ? t('其中 {count} 个配置正在使用，请先关闭对应浏览器再保存。', { count: inUse })
                : t('将修改 {count} 个配置，其余 {unchanged} 个保持不变。', {
                    count: changed.length, unchanged: profiles.length - changed.length,
                  })}
            </p>
            <DialogFooter>
              <Button variant="outline" disabled={saving} onClick={onClose}>{t('取消')}</Button>
              <Button disabled={!canSave} onClick={() => void save()}>
                {saving && <Spinner />}
                {saving ? t('正在保存 {done}/{total}', { done: progress!, total: changed.length }) : t('保存')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
