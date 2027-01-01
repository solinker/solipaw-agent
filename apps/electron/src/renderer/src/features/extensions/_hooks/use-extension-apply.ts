import { useCallback } from 'react'
import type { FingerprintProfile } from '@solipaw/contracts'
import type { BrowserSettingsState } from '../../_hooks/use-browser-settings'
import { eachLimit, type BatchFailure } from '../../fingerprints/_lib/fingerprint-batch'
import { applyExtensionChange, type ExtensionChange } from '../_lib/extension-groups'

export type ApplyResult = { saved: FingerprintProfile[]; unchanged: number; failed: BatchFailure[] }

/**
 * 把扩展的改动（装上、卸下、升级）写进一批配置：经 core 取每个配置的完整内容，改 `extensions` 后照常保存
 * （`saveFingerprint`：代理密码、Cookie 沿用，revision 不对时那一个失败）。没变的跳过；装不下的那个配置整个不改。
 * 正在保存别的东西时返回 `null`。
 */
export function useExtensionApply(state: BrowserSettingsState) {
  return useCallback(async (ids: readonly string[], change: ExtensionChange): Promise<ApplyResult | null> => {
    const failed: BatchFailure[] = []
    const changed: FingerprintProfile[] = []
    let unchanged = 0
    await eachLimit(ids, 4, async (id) => {
      try {
        const { profile } = await state.loadFingerprint(id)
        const next = applyExtensionChange(profile.extensions ?? [], change)
        if (!next) unchanged += 1
        else if ('overflow' in next) failed.push({ name: profile.name, message: '最多添加 20 个扩展' })
        else changed.push({ ...profile, extensions: next.extensions.length ? next.extensions : undefined })
      } catch (cause) {
        failed.push({ name: id, message: cause instanceof Error ? cause.message : '读取配置失败' })
      }
    })
    if (!changed.length) return { saved: [], unchanged, failed }
    const results = await state.commandAll(changed.map((profile) => ({ action: 'saveFingerprint' as const, profile })))
    if (!results) return null
    const saved: FingerprintProfile[] = []
    results.forEach((result, index) => {
      const record = result.ok ? result.result.fingerprint : undefined
      if (record) saved.push(record.profile)
      else failed.push({ name: changed[index]!.name, message: result.ok ? '保存失败' : result.error })
    })
    return { saved, unchanged, failed }
  }, [state])
}
