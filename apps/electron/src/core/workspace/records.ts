import type { FingerprintRecord, FingerprintProxyExitRecord, ProxyPoolEntry, ProxyPoolSource } from '@solipaw/contracts'
import type { FingerprintAnnotation, FingerprintExtensionRecord, FingerprintLabel } from '@solipaw/api'
import type { KeyValueRepository, SecretRepository } from '../storage/repositories'
import type { LocalDatabase } from '../storage/db/database'

/** Local records are authoritative, unlike fingerprint:* cache rows. One SQLite row per item. */
class Collection<T> {
  constructor(private readonly values: KeyValueRepository, private readonly prefix: string) {}
  get(id: string) { return this.values.get<T>(this.prefix + id) }
  require(id: string) {
    const item = this.get(id)
    if (!item) throw new Error('本机记录已删除，请刷新列表')
    return item
  }
  all() { return this.values.entries<T>(this.prefix).map(({ value }) => value) }
  put(id: string, value: T) { this.values.set(this.prefix + id, value) }
  remove(id: string) { this.values.remove(this.prefix + id) }
}

export type ProxyRow = Omit<ProxyPoolEntry, 'usedBy' | 'chainedBy' | 'exit'> & {
  key: string
  sourceName?: string
}
export type SourceRow = Omit<ProxyPoolSource, 'count' | 'missing'>

export class LocalRecords {
  readonly profiles: Collection<FingerprintRecord>
  readonly labels: Collection<FingerprintLabel>
  readonly annotations: Collection<FingerprintAnnotation>
  readonly proxies: Collection<ProxyRow>
  readonly sources: Collection<SourceRow>
  readonly exits: Collection<FingerprintProxyExitRecord>
  readonly extensions: Collection<FingerprintExtensionRecord>

  constructor(private db: LocalDatabase, readonly values: KeyValueRepository, readonly secrets: SecretRepository) {
    this.profiles = new Collection(values, 'local:profile:')
    this.labels = new Collection(values, 'local:label:')
    this.annotations = new Collection(values, 'local:annotation:')
    this.proxies = new Collection(values, 'local:proxy:')
    this.sources = new Collection(values, 'local:source:')
    this.exits = new Collection(values, 'local:exit:')
    this.extensions = new Collection(values, 'local:extension:')
  }

  /** Mutations, including encrypted credentials, must commit or roll back together. */
  write<T>(action: () => T): T { return this.db.$client.transaction(action)() }
}
