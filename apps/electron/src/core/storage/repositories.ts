import { and, eq, gte, lt } from 'drizzle-orm'
import { fingerprintRecordSchema, type FingerprintRecord } from '@solipaw/contracts'
import { BrowserCredentialsUnavailableError, type BrowserCredentials } from '../browsers/browser-settings-store'
import type { LocalDatabase } from './db/database'
import { keyValues, secrets } from './db/schema'
import type { SecretBox } from './secret-box'

export class KeyValueRepository {
  constructor(private readonly db: LocalDatabase) {}

  get<T>(key: string): T | null {
    return (this.db.select().from(keyValues).where(eq(keyValues.key, key)).get()?.value as T | undefined) ?? null
  }

  set(key: string, value: unknown) {
    this.db.insert(keyValues).values({ key, value }).onConflictDoUpdate({ target: keyValues.key, set: { value } }).run()
  }

  remove(key: string) {
    this.db.delete(keyValues).where(eq(keyValues.key, key)).run()
  }

  transaction<T>(work: () => T): T {
    return this.db.$client.transaction(work)()
  }

  removePrefix(prefix: string) {
    if (!prefix) throw new Error('缺少本机记录前缀')
    this.db.delete(keyValues).where(and(gte(keyValues.key, prefix), lt(keyValues.key, prefix + '\uffff'))).run()
  }

  entries<T>(prefix: string): { key: string; value: T }[] {
    return this.db.select().from(keyValues).where(and(gte(keyValues.key, prefix), lt(keyValues.key, `${prefix}\uffff`))).all()
      .map((row) => ({ key: row.key, value: row.value as T }))
  }
}

export function fingerprintCache(values: KeyValueRepository) {
  const key = (owner: string, id: string) => `fingerprint:${owner}/${id}`
  return {
    get(owner: string, id: string): FingerprintRecord | null {
      const parsed = fingerprintRecordSchema.safeParse(values.get(key(owner, id)))
      return parsed.success ? parsed.data : null
    },
    put(owner: string, record: FingerprintRecord) {
      values.set(key(owner, record.profile.id), record)
    },
    remove(owner: string, id: string) {
      values.remove(key(owner, id))
    },
  }
}

// 槽位字段也参与密文校验，保留已有的持久化标识。
export type SecretSlot = { scope: string; owner: string; name: string }

export class SecretRepository implements BrowserCredentials {
  constructor(
    private readonly db: LocalDatabase,
    private readonly box: SecretBox | null,
    private readonly now = Date.now,
    private readonly scope = 'browserConnection',
  ) {}

  private slot(id: string): SecretSlot { return { scope: this.scope, owner: id, name: 'apiKey' } }

  get available() { return this.box !== null }

  private where({ scope, owner, name }: SecretSlot) {
    return and(eq(secrets.scope, scope), eq(secrets.owner, owner), eq(secrets.name, name))
  }

  put(id: string, value: string) {
    if (!this.box) throw new BrowserCredentialsUnavailableError()
    const key = this.slot(id)
    const ciphertext = this.box.seal(key, value)
    const now = this.now()
    this.db.insert(secrets).values({ ...key, ciphertext, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: [secrets.scope, secrets.owner, secrets.name], set: { ciphertext, updatedAt: now } }).run()
  }

  get(id: string): string | null {
    if (!this.box) return null
    const key = this.slot(id)
    const row = this.db.select({ ciphertext: secrets.ciphertext }).from(secrets).where(this.where(key)).get()
    return row ? this.box.open(key, row.ciphertext) : null
  }

  remove(id: string) {
    this.db.delete(secrets).where(this.where(this.slot(id))).run()
  }
}
