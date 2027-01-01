import type { SyncConflict } from '@solipaw/api/desktop'
import { RequestError } from '@solipaw/contracts'
import type { KeyValueRepository } from '../storage/repositories'

const prefix = 'config-sync-conflict:'

/** Decisions are valid for one observed remote revision. The UI receives metadata only. */
export class ConfigConflicts {
  constructor(
    private readonly values: Pick<KeyValueRepository, 'get' | 'set' | 'remove' | 'entries'>,
    private readonly names: () => Promise<{ id: string; name: string }[]>,
  ) {}

  async list() {
    const records = this.values.entries<SyncConflict>(prefix)
    if (!records.length) return []
    const names = new Map((await this.names()).map(({ id, name }) => [id, name]))
    return records.flatMap(({ value }) => {
      const name = names.get(value.id)
      return name === undefined ? [] : [{ ...value, name }]
    })
  }

  clear(id: string) { this.values.remove(prefix + id) }

  observe(id: string, revision: number, updatedAt: number) {
    const current = this.values.get<SyncConflict>(prefix + id)
    if (current?.revision === revision && current.updatedAt === updatedAt) return current.choice
    this.values.set(prefix + id, { id, revision, updatedAt, choice: null })
    return null
  }

  resolve({ id, revision, choice }: Pick<SyncConflict, 'id' | 'revision'> & { choice: 'local' | 'cloud' }) {
    const current = this.values.get<SyncConflict>(prefix + id)
    if (current?.revision !== revision) throw new RequestError('配置版本已变化，请刷新后再选择', 409)
    this.values.set(prefix + id, { ...current, choice })
  }
}
