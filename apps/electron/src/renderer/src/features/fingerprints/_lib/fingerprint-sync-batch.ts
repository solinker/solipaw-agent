import {
  fingerprintSyncItems,
  fingerprintSyncOf,
  type FingerprintProfile,
  type FingerprintSyncItem,
} from '@solipaw/contracts'
import type { BrowserSettingsBatchResult } from '../../_hooks/use-browser-settings'

export type SyncEdits = Partial<Record<FingerprintSyncItem, 'keep' | 'on' | 'off'>>

/** 预览和提交共用这份变更。保留打开弹窗时的版本号，避免覆盖另一台设备后续保存的更改。 */
export function planSyncChanges(profiles: readonly FingerprintProfile[], edits: SyncEdits) {
  const affected = new Map<FingerprintSyncItem, string[]>()
  const changed: FingerprintProfile[] = []
  for (const profile of profiles) {
    const current = fingerprintSyncOf(profile)
    let modified = false
    const sync = fingerprintSyncItems.filter((item) => {
      const edit = edits[item]
      const enabled = current.includes(item)
      if (!edit || edit === 'keep' || (edit === 'on') === enabled) return enabled
      modified = true
      const names = affected.get(item)
      if (names) names.push(profile.name)
      else affected.set(item, [profile.name])
      return !enabled
    })
    if (modified) changed.push({ ...profile, sync })
  }
  const added = fingerprintSyncItems.filter((item) => edits[item] === 'on' && affected.has(item))
  return { changed, affected, added }
}

export function syncSaveFailures(profiles: readonly FingerprintProfile[], results: readonly BrowserSettingsBatchResult[] | null) {
  return profiles.flatMap(({ id, name }, index) => {
    const result = results?.[index]
    if (result?.ok && result.result.fingerprint?.profile.id === id) return []
    const message = result && !result.ok ? result.error : '未能确认保存结果，请刷新配置列表'
    return [{ id, name, message }]
  })
}
