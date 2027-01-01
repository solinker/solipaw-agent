import type { FingerprintProfile } from '@solipaw/contracts'
import type { BrowserSettingsState } from '../../_hooks/use-browser-settings'
import type { CoreClient } from '@/providers/desktop-provider'
import { normalizedName } from './profile-import'

export type ImportItem = { profile: FingerprintProfile; tags: string[] }
export type ImportFailure = ImportItem & { message: string; saved: boolean }

type ImportServer = {
  fingerprints: Pick<CoreClient['workspace']['fingerprints'], 'options' | 'capacity'>
  fingerprintLabels: Pick<CoreClient['workspace']['fingerprintLabels'], 'list' | 'save' | 'annotations' | 'annotate'>
}

/** 新建和写标签是两个独立步骤。重试前按这批新配置自己的 UUID 确认落库结果，绝不用名称去更新已有配置。 */
export async function saveImport(
  items: readonly ImportItem[],
  server: ImportServer,
  commandAll: BrowserSettingsState['commandAll'],
  color: (index: number) => string,
  progress: (count: number) => void,
) {
  const [known, { remaining, limiting }, labels] = await Promise.all([
    server.fingerprints.options(), server.fingerprints.capacity(), server.fingerprintLabels.list(),
  ])
  const names = new Set(known.map(({ name }) => normalizedName(name)))
  const byId = new Map(known.map((option) => [option.id, option.name]))
  const failed: ImportFailure[] = []
  const pending: ImportItem[] = []
  const saved: ImportItem[] = []
  for (const item of items) {
    const { id, name } = item.profile
    if (byId.get(id) === name) saved.push(item)
    else if (byId.has(id) || names.has(normalizedName(name))) failed.push({ ...item, saved: false, message: '配置列表有变化，请重新预览。' })
    else if (remaining !== null && pending.length >= remaining) failed.push({
      ...item, saved: false, message: limiting === 'paused' ? '当前账号已暂停新建配置'
        : limiting === 'daily' ? '今日可新建的配置名额不足。' : '配置数量已达上限，请先删除不用的配置。',
    })
    else {
      pending.push(item)
      names.add(normalizedName(name))
    }
  }
  if (pending.length) {
    const results = await commandAll(pending.map(({ profile }) => ({ action: 'saveFingerprint', profile })), progress)
    if (!results) throw new Error('请确认桌面端连接后重试。')
    pending.forEach((item, index) => {
      const result = results[index]
      if (result?.ok && result.result.fingerprint?.profile.id === item.profile.id) saved.push(item)
      else failed.push({ ...item, saved: false, message: result && !result.ok ? result.error : '未能确认保存结果，请刷新配置列表' })
    })
  }
  const api = server.fingerprintLabels
  const tagIds = new Map(labels.filter((label) => label.kind === 'tag').map((label) => [label.name, label.id]))
  const tagged = saved.filter((item) => item.tags.length)
  // 服务端每批最多读取 100 个配置的标签。重试时保留另一个窗口刚加的标签。
  for (let offset = 0; offset < tagged.length; offset += 100) {
    const chunk = tagged.slice(offset, offset + 100)
    let existing: Map<string, string[]>
    try {
      const records = await api.annotations({ ids: chunk.map((item) => item.profile.id) })
      existing = new Map(records.map(({ id, tagIds }) => [id, tagIds]))
    } catch {
      failed.push(...chunk.map((item) => ({ ...item, saved: true, message: '配置已创建，标签未保存。' })))
      continue
    }
    for (const item of chunk) {
      try {
        const id = item.profile.id
        const previous = existing.get(id)
        if (!previous) throw new Error('配置不存在或已被删除')
        const merged = new Set(previous)
        for (const name of item.tags) {
          let tagId = tagIds.get(name)
          if (!tagId) {
            const tag = await api.save({ kind: 'tag', name, color: color(tagIds.size) })
            tagIds.set(name, tag.id)
            tagId = tag.id
          }
          merged.add(tagId)
        }
        if (merged.size > previous.length) await api.annotate({ ids: [id], tagIds: [...merged] })
      } catch {
        failed.push({ ...item, saved: true, message: '配置已创建，标签未保存。' })
      }
    }
  }
  return failed
}
