import {
  fingerprintCategoryOfPath,
  fingerprintStartupOf,
  fingerprintSyncOf,
  type FingerprintExtension,
  type FingerprintStartup,
  type FingerprintRegionField,
  type FingerprintSyncItem,
  type ProxyPoolRef,
  sameDraft,
  type FingerprintDraft,
} from '@solipaw/contracts'

/** 编辑器左侧分类栏的顺序。 */
export const fingerprintCategories = [
  'common',
  'device',
  'network',
  'data',
  'extensions',
  'sync',
  'advanced',
] as const
export type FingerprintCategory = (typeof fingerprintCategories)[number]

export const muteArg = '--mute-audio'

/**
 * 配置路径（或名称、备注）所属的分类。代理和地区共用网络页；表单里没有单独入口、
 * 由设备带入的字段（可用区、色深等）归设备。
 */
export const categoryOfPath = fingerprintCategoryOfPath

export type CategoryState = {
  name: string
  remark?: string | undefined
  ipMatch?: readonly FingerprintRegionField[] | undefined
  launchArgs?: readonly string[] | undefined
  kernel?: string | undefined
  /** 同步项；省略时是默认值（`fingerprintSyncOf`）。 */
  sync?: readonly FingerprintSyncItem[] | undefined
  /** 打开时显示什么；省略时是默认值（`fingerprintStartupOf`）。 */
  startup?: FingerprintStartup | undefined
  extensions?: readonly FingerprintExtension[] | undefined
  proxyPool?: ProxyPoolRef | undefined
  config: FingerprintDraft
}

/** 相对已保存内容有改动的分类；填了新的代理密码算代理的改动，粘贴了或清空 Cookie 算 Cookie 的改动。 */
export function changedCategories(
  current: CategoryState,
  baseline: CategoryState,
  proxyPassword = '',
  cookiesEdited = false
): ReadonlySet<FingerprintCategory> {
  const changed = new Set<FingerprintCategory>()
  if (cookiesEdited) changed.add('data')
  if (current.name !== baseline.name || (current.remark ?? '') !== (baseline.remark ?? ''))
    changed.add('common')
  if (!sameDraft(fingerprintStartupOf(current), fingerprintStartupOf(baseline)))
    changed.add('common')
  if (!sameDraft([...fingerprintSyncOf(current)].sort(), [...fingerprintSyncOf(baseline)].sort()))
    changed.add('sync')
  if (proxyPassword || !sameDraft(current.proxyPool, baseline.proxyPool)) changed.add('network')
  if (
    !sameDraft(
      (current.extensions ?? []).map((item) => item.id),
      (baseline.extensions ?? []).map((item) => item.id)
    )
  )
    changed.add('extensions')
  if (!sameDraft([...(current.ipMatch ?? [])].sort(), [...(baseline.ipMatch ?? [])].sort()))
    changed.add('network')
  const args = current.launchArgs ?? []
  const before = baseline.launchArgs ?? []
  if (args.includes(muteArg) !== before.includes(muteArg)) changed.add('common')
  if (
    !sameDraft(
      args.filter((arg) => arg !== muteArg),
      before.filter((arg) => arg !== muteArg)
    )
  )
    changed.add('advanced')
  if ((current.kernel ?? '') !== (baseline.kernel ?? '')) changed.add('common')
  for (const key of new Set([...Object.keys(current.config), ...Object.keys(baseline.config)]))
    if (!sameDraft(current.config[key], baseline.config[key])) changed.add(categoryOfPath(key))
  return changed
}
