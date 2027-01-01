import { randomUUID } from 'node:crypto'
import {
  MAX_FINGERPRINT_LABELS, MAX_FINGERPRINT_TAGS, type ServerInputs, type FingerprintLabel, type FingerprintAnnotation,
} from '@solipaw/api'
import {
  fingerprintConflictMessage, fingerprintProxyExitKey, fingerprintRecordSchema, type FingerprintProfile,
  type FingerprintProxyExit, type FingerprintRecord,
} from '@solipaw/contracts'
import type { FingerprintLibrary } from '../browsers/fingerprint-library'
import type { LocalRecords } from './records'

type Labels = ServerInputs['fingerprintLabels']
const emptyAnnotation = (id: string): FingerprintAnnotation => ({ id, statusId: null, tagIds: [] })

export class LocalProfiles implements FingerprintLibrary {
  constructor(private readonly db: LocalRecords) {}

  private view(row: FingerprintRecord): FingerprintRecord {
    const { proxyPool, config } = row.profile
    if (proxyPool?.kind === 'group') {
      const size = this.db.proxies.all().filter(proxy => proxy.group === proxyPool.group).length
      return { ...row, proxyPool: { ...proxyPool, size } }
    }
    if (proxyPool?.kind === 'proxy') {
      const { name, server, check, key } = this.db.proxies.require(proxyPool.id)
      return { ...row, proxyPool: { ...proxyPool, name, server, check }, exit: this.db.exits.get(key) }
    }
    return { ...row, exit: this.db.exits.get(fingerprintProxyExitKey(config.proxy)) }
  }
  async page({ page, pageSize, query }: Parameters<FingerprintLibrary['page']>[0]) {
    const needle = query?.toLowerCase()
    const rows = this.db.profiles.all().sort((a, b) => a.serial - b.serial)
    const matches = needle ? rows.map(row => this.view(row)).filter(({ profile, proxyPool, exit }) =>
      [profile.name, profile.remark, profile.config.proxy?.server, proxyPool?.kind === 'proxy' && proxyPool.server, exit?.ip]
        .some(value => value && value.toLowerCase().includes(needle))) : rows
    const items = matches.slice((page - 1) * pageSize, page * pageSize)
    return { items: needle ? items : items.map(row => this.view(row)), total: matches.length }
  }
  async options() {
    return this.db.profiles.all().sort((a, b) => a.serial - b.serial)
      .map(({ profile: { id, name, kernel }, serial }) => ({ id, name, serial, kernel }))
  }
  async get(ids: string[]) {
    return ids.flatMap(id => {
      const row = this.db.profiles.get(id)
      return row ? [this.view(row)] : []
    })
  }
  async save(input: FingerprintProfile, password?: string) {
    const db = this.db
    return db.write(() => {
      const { id } = input
      const previous = db.profiles.get(id)
      if (db.values.get('local:deleted:' + id)) throw new Error('配置已删除，请刷新列表')
      if (previous && previous.profile.revision !== input.revision) throw new Error(fingerprintConflictMessage)
      if (input.proxyPool?.kind === 'proxy') db.proxies.require(input.proxyPool.id)
      for (const item of input.extensions ?? []) {
        const actual = db.extensions.require(item.id)
        if (actual.chromeId !== item.chromeId || actual.name !== item.name || actual.version !== item.version)
          throw new Error('扩展版本不一致，请重新选择')
      }
      const old = previous?.profile.config.proxy
      const proxy = input.config.proxy
      let credentialId: string | undefined
      if (proxy?.username) {
        if (password) {
          credentialId = randomUUID()
          db.secrets.put(credentialId, password)
        } else if (old?.credentialId && old.credentialId === proxy.credentialId && old.username === proxy.username && old.server === proxy.server) {
          credentialId = old.credentialId
        } else throw new Error('请填写代理密码')
      }
      if (old?.credentialId && old.credentialId !== credentialId) db.secrets.remove(old.credentialId)
      const config = { ...input.config }
      if (proxy) config.proxy = { server: proxy.server, ...(proxy.username && { username: proxy.username, credentialId }) }
      const serial = previous?.serial ?? (db.values.get<number>('local:serial') ?? 0) + 1
      if (!previous) db.values.set('local:serial', serial)
      const row = fingerprintRecordSchema.parse({
        profile: { ...input, sync: [], config, revision: (previous?.profile.revision ?? 0) + 1 },
        serial, createdAt: previous?.createdAt ?? Date.now(), openedAt: previous?.openedAt ?? null, exit: null,
      })
      db.profiles.put(id, row)
      return this.view(row)
    })
  }
  async remove(id: string) {
    const db = this.db
    db.write(() => {
      const row = db.profiles.require(id)
      const credential = row.profile.config.proxy?.credentialId
      if (credential) db.secrets.remove(credential)
      db.annotations.remove(id)
      db.profiles.remove(id)
      db.values.set('local:deleted:' + id, true)
    })
  }
  async clearSnapshot(): Promise<void> { throw new Error('本地配置没有云端快照') }
  async markOpened(id: string) {
    const record = this.db.profiles.require(id)
    this.db.profiles.put(id, { ...record, openedAt: Date.now() })
  }
  async proxyPassword(id: string) {
    const credentialId = this.db.profiles.require(id).profile.config.proxy?.credentialId
    const password = credentialId && this.db.secrets.get(credentialId)
    return credentialId && password ? { credentialId, password } : null
  }
  async recordExit(key: string, value: FingerprintProxyExit) {
    const exit = { ...value, checkedAt: Date.now() }
    this.db.exits.put(key, exit)
    return { key, exit }
  }

  labels() { return this.db.labels.all().sort((a, b) => a.kind.localeCompare(b.kind)) }
  saveLabel(input: Labels['save']) {
    const labels = this.db.labels
    const sameKind = labels.all().filter(row => row.kind === input.kind)
    if (input.id && labels.require(input.id).kind !== input.kind) throw new Error('不能修改标签类型')
    if (!input.id && sameKind.length >= MAX_FINGERPRINT_LABELS) throw new Error('标签数量已达上限')
    if (sameKind.some(label => label.id !== input.id && label.name === input.name)) throw new Error('名称已存在')
    const record: FingerprintLabel = { ...input, id: input.id ?? randomUUID(), color: input.color.toLowerCase() }
    labels.put(record.id, record)
    return record
  }
  removeLabel({ id }: Labels['remove']) {
    return this.db.write(() => {
      this.db.labels.remove(id)
      for (const entry of this.db.annotations.all()) {
        if (entry.statusId !== id && !entry.tagIds.includes(id)) continue
        this.db.annotations.put(entry.id, {
          ...entry, statusId: entry.statusId === id ? null : entry.statusId, tagIds: entry.tagIds.filter(tagId => tagId !== id),
        })
      }
      return { removed: true as const }
    })
  }
  annotations({ ids }: Labels['annotations']) {
    return ids.filter(id => this.db.profiles.get(id)).map(id => this.db.annotations.get(id) ?? emptyAnnotation(id))
  }
  annotate(input: Labels['annotate']) {
    const db = this.db
    return db.write(() => input.ids.map(id => {
      const row = db.profiles.require(id)
      const old = db.annotations.get(id) ?? emptyAnnotation(id)
      const statusId = input.statusId === undefined ? old.statusId : input.statusId
      const tags = new Set(input.tagIds ?? old.tagIds)
      for (const key of input.tagDelta?.remove ?? []) tags.delete(key)
      for (const key of input.tagDelta?.add ?? []) tags.add(key)
      if (tags.size > MAX_FINGERPRINT_TAGS) throw new Error('该配置的标签数量已达上限')
      if (statusId && db.labels.require(statusId).kind !== 'status') throw new Error('请重新选择状态')
      for (const tag of tags) if (db.labels.require(tag).kind !== 'tag') throw new Error('请重新选择标签')
      if (input.remark !== undefined && input.remark !== (row.profile.remark ?? '')) {
        db.profiles.put(id, { ...row, profile: { ...row.profile, remark: input.remark, revision: row.profile.revision + 1 } })
      }
      const annotation = { id, statusId, tagIds: [...tags] }
      db.annotations.put(id, annotation)
      return annotation
    }))
  }
}
