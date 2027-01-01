import type { FingerprintExtensionListItem, FingerprintExtensionUsage } from '@solipaw/api'
import { mergeFingerprintExtensions, type FingerprintExtension } from '@solipaw/contracts'

/** 一个配置装着这个扩展的哪个版本。 */
export type ExtensionConfigUse = { fingerprintId: string; serial: number; name: string; extensionId: string; outdated: boolean }

/**
 * 扩展中心页的一行：Chrome 扩展 ID 相同的各版本算一个扩展（docs/fingerprint-extensions.md）。`latest` 是最新上传的
 * 版本，名称、图标、描述取自它；`configs` 是装着它任一版本的配置，`outdated` 的装的不是 `latest`。
 */
export type ExtensionGroup = {
  chromeId: string
  latest: FingerprintExtensionListItem
  /** 新上传的在前。 */
  versions: FingerprintExtensionListItem[]
  configs: ExtensionConfigUse[]
  outdated: number
}

export function groupExtensions(
  items: readonly FingerprintExtensionListItem[],
  usage: readonly FingerprintExtensionUsage[]
): ExtensionGroup[] {
  const groups = new Map<string, FingerprintExtensionListItem[]>()
  for (const item of items) groups.set(item.chromeId, [...(groups.get(item.chromeId) ?? []), item])
  const byVersion = new Map(items.map((item) => [item.id, item.chromeId]))
  return [...groups.entries()].map(([chromeId, versions]) => {
    const sorted = [...versions].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
    const latest = sorted[0]!
    const configs = usage
      .filter((row) => byVersion.get(row.extensionId) === chromeId)
      .map((row) => ({ ...row, outdated: row.extensionId !== latest.id }))
    return { chromeId, latest, versions: sorted, configs, outdated: configs.filter((row) => row.outdated).length }
  }).sort((a, b) => b.latest.createdAt - a.latest.createdAt)
}

/** 配置里引用一个版本的条目。 */
export const extensionRef = ({ id, chromeId, name, version }: FingerprintExtensionListItem): FingerprintExtension =>
  ({ id, chromeId, name, version })

/** 对一个配置的扩展列表做的改动：装上（同一扩展的别的版本换掉）或卸下（按 Chrome 扩展 ID）。 */
export type ExtensionChange =
  | { kind: 'install'; extensions: readonly FingerprintExtension[] }
  | { kind: 'uninstall'; chromeIds: readonly string[] }

/**
 * 改动后的列表；没变时返回 `null`（不用保存）。装不下（超过上限）时返回 `{ overflow: true }`，整个配置不改，
 * 免得只装上一部分。
 */
export function applyExtensionChange(current: readonly FingerprintExtension[], change: ExtensionChange) {
  const next = change.kind === 'install'
    ? mergeFingerprintExtensions(current, change.extensions)
    : { extensions: current.filter((item) => !change.chromeIds.includes(item.chromeId)), dropped: 0 }
  if (next.dropped) return { overflow: true as const }
  const same = next.extensions.length === current.length && next.extensions.every((item, index) => item.id === current[index]?.id)
  return same ? null : { extensions: next.extensions }
}
