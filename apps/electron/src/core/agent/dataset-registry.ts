import { randomUUID } from 'node:crypto'
import { pluginIdSchema, pluginPermissionsSchema, type DatasetSource, type TaskTableSource } from '@solipaw/api/desktop'
import { validateSnapshot, type TaskTable } from '@solipaw/task-data'

export type TableOwner = { scope: string; id: string; replyId: string }
type Thread = Pick<TableOwner, 'scope' | 'id'>
type Entry = {
  owner: Thread & { replyId?: string }
  source: DatasetSource
  snapshot: ReturnType<TaskTable['capture']>
  timer: NodeJS.Timeout
}
const lifetime = 30 * 60_000
const capacity = 8

/** Only a trusted desktop binding gets this handle. It cannot choose a different source policy. */
export interface DatasetPublisher {
  allowed(scope: string): boolean
  publish(owner: TableOwner, table: TaskTable, partial: boolean): DatasetSource
}

/** In-memory, immutable inputs. Producer identity, source access and consumer grants are independent. */
export class DatasetRegistry {
  private readonly permissions = new Map<string, { permission: string; turn: boolean }>()
  private readonly entries = new Map<string, Entry>()
  private readonly ordinals = new Map<string, Map<string, number>>()

  constructor(
    private readonly authorized: (scope: string, pluginId: string, permission: string) => boolean,
    private readonly dropped?: (datasetId: string) => void,
    private readonly now = Date.now,
  ) {}

  private define(pluginId: string, permission: string, turn: boolean) {
    pluginIdSchema.parse(pluginId)
    pluginPermissionsSchema.parse([permission])
    if (this.permissions.has(pluginId)) throw new Error('数据来源已注册。')
    this.permissions.set(pluginId, { permission, turn })
  }

  /** User imports belong directly to a thread and cannot satisfy a grant for a future reply. */
  registerLocal(pluginId: string, permission: string) {
    this.define(pluginId, permission, false)
    return Object.freeze({
      publish: ({ scope, id }: Thread, table: TaskTable) => this.publish(pluginId, { scope, id }, table, false),
    })
  }

  register(pluginId: string, permission: string): DatasetPublisher {
    this.define(pluginId, permission, true)
    return Object.freeze({
      allowed: (scope: string) => this.allowed(scope, pluginId),
      publish: (owner: TableOwner, table: TaskTable, partial: boolean) => this.publish(pluginId, owner, table, partial),
    })
  }

  allowed(scope: string, pluginId: string) {
    const permission = this.permissions.get(pluginId)?.permission
    if (!permission) return false
    try { return this.authorized(scope, pluginId, permission) === true } catch { return false }
  }

  allowsCurrent(scope: string, pluginId: string) {
    return !!this.permissions.get(pluginId)?.turn && this.allowed(scope, pluginId)
  }

  private publish(pluginId: string, { scope, id, replyId }: Entry['owner'], table: TaskTable, partial: boolean) {
    const owner = { scope, id, replyId }
    if (!scope || !id || (!replyId && this.permissions.get(pluginId)?.turn) || !this.allowed(scope, pluginId)) throw new Error('无权发布数据。')
    if (replyId && this.current({ scope, id, replyId }, pluginId)) throw new Error('本次回复已发布该来源的数据。')
    const snapshot = table.capture()
    const data = snapshot()
    validateSnapshot(data)
    if (!data.rows.length || data.rightPageNumbers || typeof partial !== 'boolean') throw new Error('无效的数据表。')
    const updatedAt = this.now()
    const datasetId = randomUUID()
    const threadCounters = this.ordinals.get(scope) ?? new Map<string, number>()
    const ordinal = (threadCounters.get(id) ?? 0) + 1
    threadCounters.set(id, ordinal)
    this.ordinals.set(scope, threadCounters)
    const source = {
      datasetId, pluginId, ordinal, partial, rows: data.rows.length, columns: data.headers.length,
      updatedAt, expiresAt: updatedAt + lifetime,
    }
    if (this.entries.size >= capacity) this.remove(this.entries.keys().next().value!)
    const timer = setTimeout(() => this.remove(datasetId), lifetime)
    timer.unref()
    this.entries.set(datasetId, { owner, source, snapshot, timer })
    return { ...source }
  }

  private remove(key: string) {
    const entry = this.entries.get(key)
    if (!entry) return false
    clearTimeout(entry.timer)
    this.entries.delete(key)
    this.dropped?.(key)
    return true
  }

  private find({ scope, id }: Thread, key: string) {
    const entry = this.entries.get(key)
    if (!entry || entry.owner.scope !== scope || entry.owner.id !== id) return
    if (entry.source.expiresAt <= this.now() || !this.allowed(scope, entry.source.pluginId)) {
      this.remove(key)
      return
    }
    return entry
  }

  metadata(thread: Thread, datasetId: string) {
    const entry = this.find(thread, datasetId)
    return entry && { ...entry.source }
  }

  current(owner: TableOwner, pluginId: string) {
    for (const [key, entry] of this.entries)
      if (entry.owner.replyId === owner.replyId && entry.source.pluginId === pluginId &&
          entry.owner.scope === owner.scope && entry.owner.id === owner.id) return this.metadata(owner, key)
  }

  list(thread: Thread, runningReplyId?: string) {
    const result: DatasetSource[] = []
    for (const [key, entry] of this.entries)
      if ((!runningReplyId || entry.owner.replyId !== runningReplyId) && this.find(thread, key)) result.push({ ...entry.source })
    return result.reverse()
  }

  /** Manual table previews use the producer's reply handle and can only join its own siblings. */
  siblings(owner: TableOwner, pluginId: string, runningReplyId?: string) {
    const result: TaskTableSource[] = []
    if (owner.replyId === runningReplyId || !this.current(owner, pluginId)) return result
    for (const [key, entry] of this.entries) {
      const { replyId } = entry.owner
      if (!replyId || replyId === runningReplyId || replyId === owner.replyId || entry.source.pluginId !== pluginId || !this.find(owner, key)) continue
      const { ordinal, partial, rows, columns, updatedAt, expiresAt } = entry.source
      result.push({ replyId, ordinal, partial, rows, columns, updatedAt, expiresAt })
    }
    return result.reverse()
  }

  read(thread: Thread, datasetId: string, unique = false) {
    const entry = this.find(thread, datasetId)
    if (!entry) return null
    return { ...entry.snapshot(unique), expiresAt: entry.source.expiresAt }
  }

  discard(thread: Thread, datasetId: string) {
    return !!this.find(thread, datasetId) && this.remove(datasetId)
  }

  revoke(scope: string, pluginId: string) {
    for (const [key, entry] of this.entries)
      if (entry.owner.scope === scope && entry.source.pluginId === pluginId) this.remove(key)
  }

  clear(scope?: string, thread?: string) {
    for (const [key, entry] of this.entries)
      if ((scope === undefined || scope === entry.owner.scope) && (thread === undefined || thread === entry.owner.id))
        this.remove(key)
    if (scope === undefined) this.ordinals.clear()
    else if (thread === undefined) this.ordinals.delete(scope)
    else this.ordinals.get(scope)?.delete(thread)
  }
}
