import { ErrorToast } from '@/hooks/use-error-toast'
import { useRef, useState } from 'react'
import { newFingerprintSync, type FingerprintSyncItem } from '@solipaw/contracts'
import { Button } from '@solipaw/ui/components/button'
import { Switch } from '@solipaw/ui/components/switch'
import { useLocale } from '@/i18n/locale-provider'
import { QueryView } from '@/components/page-layout'
import { useCoreQuery, useWorkspace } from '@/providers/desktop-provider'
import { syncGroups, syncHints, syncLabels } from '@/lib/fingerprint-sync'
import { SettingsGroup, SettingsRow } from './settings-row'

export function BrowserSyncDefaults() {
  const workspace = useWorkspace()
  const query = useCoreQuery(() => workspace.fingerprints.syncDefaults())
  return <QueryView query={query}>{(items) => <DefaultsForm initial={items} />}</QueryView>
}

function DefaultsForm({ initial }: { initial: FingerprintSyncItem[] }) {
  const workspace = useWorkspace()
  const { t } = useLocale()
  const [items, setItems] = useState<readonly FingerprintSyncItem[]>(initial)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const save = async (next: readonly FingerprintSyncItem[]) => {
    if (pending.current) return
    pending.current = true
    setSaving(true)
    setError('')
    try {
      setItems(await workspace.fingerprints.setSyncDefaults({ items: [...next] }))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存失败，请重试。')
    } finally {
      setSaving(false)
      pending.current = false
    }
  }
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">{t('仅影响此账号以后手动新建的配置。已有配置和批量导入不受影响。')}</p>
        <Button variant="outline" size="sm" disabled={saving} onClick={() => void save(newFingerprintSync)}>
          {t('恢复推荐设置')}
        </Button>
      </div>
      {error && <ErrorToast message={t(error)} />}
      {syncGroups.map((group) => (
        <SettingsGroup key={group.title} title={t(group.title)}>
          {group.items.map((item) => (
            <SettingsRow key={item} id={`sync-default-${item}`} label={t(syncLabels[item])}
              description={t(syncHints[item] ?? '')}>
              <Switch id={`sync-default-${item}`} checked={items.includes(item)} disabled={saving}
                onCheckedChange={(on) => void save(on ? [...items, item] : items.filter((value) => value !== item))} />
            </SettingsRow>
          ))}
        </SettingsGroup>
      ))}
    </div>
  )
}
