import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import type { PluginCommand, PluginEntry } from '@solipaw/api/desktop'
import { Badge } from '@solipaw/ui/components/badge'
import { Button } from '@solipaw/ui/components/button'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@solipaw/ui/components/dialog'
import { usePluginText } from './text'

type Props = {
  entry: PluginEntry
  busy: boolean
  close(): void
  submit(command: PluginCommand): void
}

export function PluginDetails({ entry, busy, close, submit }: Props) {
  const t = usePluginText()
  const { manifest } = entry
  const [permissions, setPermissions] = useState(entry.permissions)

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) close() }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{t(manifest.name)}</DialogTitle>
          <DialogDescription>{t(manifest.description)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {manifest.capabilities.map(({ id, name, description, required }) => (
            <label key={id} className="flex items-start gap-3">
              <Checkbox checked={permissions.includes(id)} disabled={busy || required} className="mt-0.5"
                aria-label={t(name)} data-testid={'grant-' + id}
                onCheckedChange={checked => setPermissions(value => checked ? [...value, id] : value.filter(item => item !== id))} />
              <span>
                <span className="font-medium">{t(name)}</span>
                {required && <Badge variant="secondary" className="ml-2">{t('必选')}</Badge>}
                <span className="text-muted-foreground block text-xs leading-5">{t(description)}</span>
              </span>
            </label>
          ))}
          {manifest.notice && (
            <p className="text-muted-foreground rounded-lg border p-3 text-xs leading-5">
              <ShieldCheck aria-hidden className="mr-1 inline size-4" />
              {t(manifest.notice)}
            </p>
          )}
        </div>
        <p className="text-muted-foreground text-xs">{t('插件变更会停止正在使用插件的任务。')}</p>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>{t('取消')}</Button>
          <Button disabled={busy} onClick={() => submit({ action: 'grant', id: manifest.id, permissions })} data-testid="plugin-confirm">
            {t('保存权限')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
