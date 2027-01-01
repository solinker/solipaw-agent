import { createHash, randomUUID } from 'node:crypto'
import type { ServerInputs } from '@solipaw/api'
import {
  chainProblem, connectionKey, connectionServer, connectionType, defaultPoolProxyName, MAX_POOL_PROXIES, MAX_POOL_SOURCES,
  proxyConnectionSchema, proxyPoolEntrySchema, proxyPoolSourceSchema, type ProxyConnection, type ProxyPoolEntry,
} from '@solipaw/contracts'
import type { PoolCheckResult, ProxyPoolPort } from '../browsers/proxy-pool'
import type { LocalRecords, ProxyRow, SourceRow } from './records'

type Input = ServerInputs['proxyPool']
type Sources = Input['sources']
const sourceSlot = (id: string) => 'local:source:' + id
const proxySlot = (id: string) => 'local:proxy:' + id
const identity = (input: ProxyConnection) => input.kind === 'node'
  ? 'node:' + createHash('sha256').update(connectionKey(input)).digest('hex')
  : input.server.startsWith('socks4:') ? input.server + '#' : connectionKey(input)

export class LocalProxies implements ProxyPoolPort {
  constructor(private readonly db: LocalRecords) {}

  private entries() {
    const used = new Map<string, number>()
    const chained = new Map<string, number>()
    for (const { profile: { proxyPool } } of this.db.profiles.all()) {
      if (proxyPool?.kind === 'proxy') used.set(proxyPool.id, (used.get(proxyPool.id) ?? 0) + 1)
    }
    const records = this.db.proxies.all()
    for (const { upstreamId } of records) if (upstreamId) chained.set(upstreamId, (chained.get(upstreamId) ?? 0) + 1)
    return records.sort((a, b) => a.createdAt - b.createdAt).map(({ key, sourceName: _, ...row }) =>
      proxyPoolEntrySchema.parse({
        ...row, usedBy: used.get(row.id) ?? 0, chainedBy: chained.get(row.id) ?? 0, exit: this.db.exits.get(key),
      }))
  }
  async list() { return this.entries() }

  private connection(row: ProxyRow): ProxyConnection {
    if (!row.credentialId) return { kind: 'native', server: row.server }
    const content = this.db.secrets.get(proxySlot(row.credentialId))
    if (!content) throw new Error('无法读取本地代理凭据，请重新填写')
    return proxyConnectionSchema.parse(JSON.parse(content))
  }
  async secrets(ids: string[]) {
    return ids.flatMap(id => {
      const row = this.db.proxies.get(id)
      return row ? [{ id, name: row.name, type: row.type, upstreamId: row.upstreamId, connection: this.connection(row) }] : []
    })
  }
  async recordChecks(results: PoolCheckResult[]) {
    this.db.write(() => {
      for (const { id, check, quality, exit } of results) {
        const row = this.db.proxies.get(id)
        if (!row) continue
        if (exit) this.db.exits.put(row.key, { ...exit, checkedAt: check.checkedAt })
        this.db.proxies.put(id, { ...row, check, quality: quality ?? row.quality })
      }
    })
  }

  private checkChains() {
    const rows = this.db.proxies.all()
    if (rows.length > MAX_POOL_PROXIES) throw new Error('代理配置数量已达上限')
    const links = new Map(rows.map(row => [row.id, row.upstreamId]))
    const keys = new Set<string>()
    for (const row of rows) {
      const problem = chainProblem(row.id, row.upstreamId, links)
      if (problem) throw new Error(problem)
      if (keys.has(row.key)) throw new Error('代理配置里已有同样的代理')
      keys.add(row.key)
    }
  }

  private put(input: Input['save'], sourceId?: string, sourceName?: string) {
    const old = input.id ? this.db.proxies.require(input.id) : null
    const raw = input.connection
    const previous = () => {
      if (!old?.credentialId || raw.credentialId !== old.credentialId) throw new Error('请重新填写代理凭据')
      return this.connection(old)
    }
    let connection: ProxyConnection
    if (raw.kind === 'node') {
      connection = raw.node ? { kind: 'node', node: raw.node } : previous()
      if (connection.kind !== 'node') throw new Error('请填写节点内容')
    } else {
      const username = raw.server.startsWith('socks4:') ? undefined : raw.username
      let password = raw.password
      if (username && !password) {
        const saved = previous()
        if (saved.kind !== 'native' || saved.username !== username || saved.server !== raw.server) throw new Error('请重新填写代理密码')
        password = saved.password
      }
      if (username && !password) throw new Error('请填写代理密码')
      connection = { kind: 'native', server: raw.server, ...(username && { username, password }) }
    }
    const key = identity(connection)
    const server = connectionServer(connection)
    const id = input.id ?? randomUUID()
    const username = connection.kind === 'native' ? connection.username : undefined
    const credentialId = username || connection.kind === 'node' ? randomUUID() : undefined
    if (credentialId) this.db.secrets.put(proxySlot(credentialId), JSON.stringify(connection))
    if (old?.credentialId) this.db.secrets.remove(proxySlot(old.credentialId))
    const unchanged = old?.key === key && old.upstreamId === input.upstreamId
    const entry: ProxyRow = {
      key, id, server, username, credentialId, type: connectionType(connection),
      name: input.name ?? defaultPoolProxyName(server).slice(0, 100), remark: input.remark || undefined, group: input.group,
      upstreamId: input.upstreamId, createdAt: old?.createdAt ?? Date.now(),
      check: unchanged ? old.check : null, quality: unchanged ? old.quality : null,
      source: sourceId ? { id: sourceId, missing: false } : old?.source ?? null, sourceName: sourceName ?? old?.sourceName,
    }
    proxyPoolEntrySchema.parse({ ...this.publicRow(entry), usedBy: 0, chainedBy: 0, exit: null })
    this.db.proxies.put(id, entry)
    return id
  }
  private publicRow({ key: _, sourceName: _name, ...row }: ProxyRow) { return row }
  save(input: Input['save']): ProxyPoolEntry {
    return this.db.write(() => {
      const id = this.put(input)
      this.checkChains()
      return this.entries().find(item => item.id === id)!
    })
  }

  import(input: Input['import']) {
    return this.db.write(() => {
      const source = input.source && this.saveSource({ ...input.source, group: input.group }, true)
      const keys = new Set(this.db.proxies.all().map(row => row.key))
      let added = 0
      for (const item of input.items) {
        const key = identity(item.connection)
        if (keys.has(key)) continue
        this.put({ ...item, group: input.group, upstreamId: input.upstreamId }, source?.id, item.name)
        keys.add(key)
        added++
      }
      this.checkChains()
      return { added, skipped: input.items.length - added }
    })
  }
  move({ ids, group }: Input['move']) {
    return this.db.write(() => {
      const target = new Set(ids)
      for (const id of target) this.db.proxies.put(id, { ...this.db.proxies.require(id), group })
      return { moved: target.size }
    })
  }
  chain({ ids, upstreamId }: Input['chain']) {
    return this.db.write(() => {
      const target = new Set(ids)
      for (const id of target) this.db.proxies.put(id, { ...this.db.proxies.require(id), upstreamId, check: null, quality: null })
      this.checkChains()
      return { updated: target.size }
    })
  }

  private protectedIds(candidates: Set<string>) {
    const preserve = new Set<string>()
    const links = new Map(this.db.proxies.all().map(row => [row.id, row.upstreamId]))
    const keep = (id: string | null) => {
      while (id && !preserve.has(id)) {
        preserve.add(id)
        id = links.get(id) ?? null
      }
    }
    for (const { profile: { proxyPool } } of this.db.profiles.all()) if (proxyPool?.kind === 'proxy') keep(proxyPool.id)
    for (const id of links.keys()) if (!candidates.has(id)) keep(id)
    for (const source of this.db.sources.all()) keep(source.fetchVia)
    return preserve
  }
  remove({ ids }: Input['remove']) {
    return this.db.write(() => {
      const selected = new Set(ids)
      const preserved = this.protectedIds(selected)
      let removed = 0
      for (const id of selected) {
        if (preserved.has(id)) throw new Error('配置、代理链或订阅正在使用该代理，请先解除关联')
        const row = this.db.proxies.get(id)
        if (!row) continue
        if (row.credentialId) this.db.secrets.remove(proxySlot(row.credentialId))
        this.db.proxies.remove(id)
        removed++
      }
      return { removed }
    })
  }

  private sourceView(row: SourceRow) {
    const proxies = this.db.proxies.all().filter(proxy => proxy.source?.id === row.id)
    return proxyPoolSourceSchema.parse({ ...row, count: proxies.length, missing: proxies.filter(proxy => proxy.source?.missing).length })
  }
  private sourceUrl(id: string) {
    const url = this.db.secrets.get(sourceSlot(id))
    if (!url) throw new Error('无法读取本地订阅地址')
    return url
  }
  saveSource(input: Sources['save'], adopt = false) {
    return this.db.write(() => {
      const sources = this.db.sources
      const existing = input.id ? sources.require(input.id) : undefined
      const url = input.url ?? (existing ? this.sourceUrl(existing.id) : undefined)
      if (!url) throw new Error('请填写订阅地址')
      const duplicate = sources.all().find(source => this.sourceUrl(source.id) === url && source.id !== input.id)
      if (duplicate && !adopt) throw new Error('订阅地址重复')
      if (input.fetchVia) this.db.proxies.require(input.fetchVia)
      const current = existing ?? duplicate
      if (!current && sources.all().length >= MAX_POOL_SOURCES) throw new Error('订阅数量已达上限')
      const id = current?.id ?? randomUUID()
      this.db.secrets.put(sourceSlot(id), url)
      const row: SourceRow = {
        id, host: new URL(url).hostname, group: input.group, name: input.name, autoRefresh: input.autoRefresh,
        intervalMinutes: input.intervalMinutes, fetchVia: input.fetchVia, error: adopt ? null : current?.error ?? null,
        refreshedAt: adopt ? Date.now() : current?.refreshedAt ?? null,
      }
      sources.put(id, row)
      return this.sourceView(row)
    })
  }
  removeSource({ id }: Sources['remove']) {
    return this.db.write(() => {
      this.db.sources.require(id)
      this.db.sources.remove(id)
      this.db.secrets.remove(sourceSlot(id))
      const rows = this.db.proxies.all().filter(row => row.source?.id === id)
      const preserve = this.protectedIds(new Set(rows.map(row => row.id)))
      for (const row of rows) if (preserve.has(row.id)) this.db.proxies.put(row.id, { ...row, source: null, sourceName: undefined })
      const { removed } = this.remove({ ids: rows.filter(row => !preserve.has(row.id)).map(row => row.id) })
      return { removed, kept: rows.length - removed }
    })
  }
  match({ id, items }: Sources['match']) {
    this.db.sources.require(id)
    const all = this.db.proxies.all()
    const remaining = new Map(all.filter(row => row.source?.id === id).map(row => [row.id, row]))
    const other = new Set(all.filter(row => row.source?.id !== id).map(row => row.key))
    const matches = items.map(item => ({ entryId: null as string | null, inOther: other.has(identity(item.connection)), changed: false }))
    for (const field of ['key', 'sourceName', 'server'] as const) {
      for (const [index, item] of items.entries()) {
        const match = matches[index]!
        if (match.entryId || match.inOther) continue
        const key = identity(item.connection)
        const value = field === 'key' ? key : field === 'server' ? connectionServer(item.connection) : item.name
        for (const row of remaining.values()) if (row[field] === value) {
          match.entryId = row.id
          match.changed = row.key !== key
          remaining.delete(row.id)
          break
        }
      }
    }
    return { matches, missingIds: [...remaining.keys()] }
  }
  apply(input: Sources['apply']) {
    return this.db.write(() => {
      const { id, name, autoRefresh, group, intervalMinutes, fetchVia } = input
      const source = this.db.sources.require(id)
      if (fetchVia) this.db.proxies.require(fetchVia)
      this.db.sources.put(id, { ...source, name, autoRefresh, group, intervalMinutes, fetchVia, error: null, refreshedAt: Date.now() })
      const owned = (key: string) => {
        const row = this.db.proxies.require(key)
        if (row.source?.id !== id) throw new Error('订阅内容已经变化，请重新拉取')
        return row
      }
      input.removeIds.forEach(owned)
      const { removed } = this.remove({ ids: input.removeIds })
      const known = new Set(this.db.proxies.all().map(row => row.key))
      let updated = 0
      let added = 0
      for (const item of input.selected) {
        const old = item.entryId ? owned(item.entryId) : undefined
        const key = identity(item.connection)
        if (known.has(key) && old?.key !== key) continue
        const itemName = old && old.sourceName && old.sourceName !== old.name ? old.name : item.name
        this.put({
          id: old?.id, connection: item.connection, name: itemName, group: old ? old.group : group,
          upstreamId: old ? old.upstreamId : input.upstreamId, remark: old?.remark,
        }, id, item.name)
        if (old) { updated++; known.delete(old.key) } else added++
        known.add(key)
      }
      for (const key of input.missingIds) {
        const row = owned(key)
        this.db.proxies.put(key, { ...row, source: { id, missing: true } })
      }
      this.checkChains()
      return { added, updated, removed, skipped: input.selected.length - updated - added }
    })
  }
  readonly sources: ProxyPoolPort['sources'] = {
    list: async () => this.db.sources.all().map(row => this.sourceView(row)),
    secret: async id => ({ url: this.sourceUrl(id), fetchVia: this.db.sources.require(id).fetchVia }),
    sync: async (id, result) => {
      const source = this.db.sources.require(id)
      if (!result.ok) {
        this.db.sources.put(id, { ...source, error: result.error })
        return { updated: 0, missing: 0 }
      }
      const { matches, missingIds } = this.match({ id, items: result.items })
      const selected = result.items.flatMap((item, index) => {
        const entryId = matches[index]?.entryId
        return entryId ? [{ ...item, entryId }] : []
      })
      const { updated } = this.apply({ ...source, selected, removeIds: [], missingIds, upstreamId: null })
      return { updated, missing: missingIds.length }
    },
  }
}
