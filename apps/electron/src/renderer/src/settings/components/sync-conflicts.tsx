import { useState } from 'react'
import type { SyncConflict } from '@solipaw/api/desktop'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@solipaw/ui/components/alert-dialog'
import { Button } from '@solipaw/ui/components/button'
import { Card, CardContent, CardHeader, CardTitle } from '@solipaw/ui/components/card'
import { toast } from '@solipaw/ui/components/toast'
import { useLocale } from '@/i18n/locale-provider'
import { useCore, useCoreQuery } from '@/providers/desktop-provider'

type Choice = { id: string; name: string; revision: number; choice: NonNullable<SyncConflict['choice']> }

export function SyncConflicts() {
  const { t, locale } = useLocale()
  const { client } = useCore()
  const query = useCoreQuery((core) => core.storage.conflicts())
  const [selected, setSelected] = useState<Choice>()
  const [busy, setBusy] = useState(false)
  const confirm = async () => {
    if (!client || !selected) return
    const { id, revision, choice } = selected
    setBusy(true)
    try {
      await client.storage.resolve({ id, revision, choice })
      toast.add({ type: 'success', title: t('下次打开配置时应用选择') })
    } catch (cause) {
      toast.add({ type: 'error', title: t(cause instanceof Error ? cause.message : '操作失败') })
    } finally {
      setBusy(false)
      setSelected(undefined)
      query.refresh()
    }
  }
  if (query.status === 'error') return (
    <Button type="button" variant="outline" onClick={query.refresh}>{t('重新检查版本冲突')}</Button>
  )
  if (!query.data?.length) return null
  return (
    <Card>
      <CardHeader><CardTitle>{t('配置版本冲突')}</CardTitle></CardHeader>
      <CardContent>
        <ul className="divide-y text-sm">
          {query.data.map(({ id, name, updatedAt, revision, choice }) => (
            <li key={id} className="flex flex-wrap items-center gap-2 py-2">
              <div className="min-w-0 flex-1 basis-48">
                <p className="truncate font-medium">{name}</p>
                <p className="text-muted-foreground text-xs">
                  {choice ? t('下次打开配置时应用选择') : t('云端更新于 {time}', { time: new Date(updatedAt).toLocaleString(locale) })}
                </p>
              </div>
              {(['local', 'cloud'] as const).map((side) => (
                <Button type="button" key={side} size="sm" disabled={busy || side === choice} variant={side === choice ? 'secondary' : 'outline'}
                  onClick={() => setSelected({ id, name, revision, choice: side })}>
                  {t(side === 'local' ? '保留本机版本' : '使用云端版本')}
                </Button>
              ))}
            </li>
          ))}
        </ul>
      </CardContent>
      <AlertDialog open={!!selected} onOpenChange={(open) => { if (!open) setSelected(undefined) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{selected?.name}</AlertDialogTitle>
            <AlertDialogDescription>{t(selected?.choice === 'local'
              ? '下次打开时保留本机版本，关闭后将用本机的同步项替换云端版本。'
              : '下次打开时将从云端恢复已选同步项，放弃本机尚未上传的改动。')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('取消')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirm()} disabled={busy}>{t('确认选择')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
