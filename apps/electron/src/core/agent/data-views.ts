import { dataPluginId, type DataView } from '@solipaw/api/desktop'
import type { DataResult } from '@solipaw/data-tools'
import { validateSnapshot, validateTable } from '@solipaw/task-data'
import type { AgentPlugins } from './plugins'
import type { DatasetRegistry, TableOwner } from './dataset-registry'

type Entry = TableOwner & {
  result: DataResult
  expiresAt: number
  timer: NodeJS.Timeout
}

function live(owner: TableOwner, result: DataResult, datasets: DatasetRegistry, plugins: AgentPlugins) {
  return plugins.allowed(owner.scope, dataPluginId, 'read') &&
    plugins.allowed(owner.scope, dataPluginId, result.operation === 'export' ? 'export' : 'analyze') &&
    result.sources.length > 0 && result.sources.every(source =>
      datasets.metadata(owner, source.key)?.expiresAt === source.expiresAt)
}

/** One private output per reply. An output can never outlive any input or become a new input implicitly. */
export class DataViews {
  private readonly entries = new Map<string, Entry>()

  private remove(key: string) {
    const entry = this.entries.get(key)
    if (!entry) return false
    clearTimeout(entry.timer)
    return this.entries.delete(key)
  }

  save(owner: TableOwner, result: DataResult, datasets: DatasetRegistry, plugins: AgentPlugins) {
    if (!live(owner, result, datasets, plugins)) return false
    try {
      if (result.summary) validateTable(result.table)
      else validateSnapshot(result.table)
    } catch { return false }
    const expiresAt = Math.min(...result.sources.map(source => source.expiresAt))
    const lifetime = expiresAt - Date.now()
    if (lifetime <= 0) return false
    this.remove(owner.replyId)
    if (this.entries.size >= 8) this.remove(this.entries.keys().next().value!)
    const timer = setTimeout(() => this.remove(owner.replyId), lifetime)
    timer.unref()
    this.entries.set(owner.replyId, { ...owner, result: structuredClone(result), expiresAt, timer })
    return true
  }

  read(owner: TableOwner, datasets: DatasetRegistry, plugins: AgentPlugins): DataView | null {
    const entry = this.entries.get(owner.replyId)
    if (!entry || entry.scope !== owner.scope || entry.id !== owner.id) return null
    const { result, expiresAt } = entry
    if (expiresAt <= Date.now() || !live(owner, result, datasets, plugins)) {
      this.remove(owner.replyId)
      return null
    }
    const { headers, rows, pageNumbers, rightPageNumbers } = result.table
    return structuredClone({ headers, rows, expiresAt, ...(!result.summary && { pageNumbers, rightPageNumbers }) })
  }

  discard(owner: TableOwner) {
    const entry = this.entries.get(owner.replyId)
    return !!entry && entry.scope === owner.scope && entry.id === owner.id && this.remove(owner.replyId)
  }

  invalidate(datasetId: string) {
    for (const [key, entry] of this.entries)
      if (entry.result.sources.some(s => s.key === datasetId))
        this.remove(key)
  }

  clear(scope?: string, thread?: string) {
    for (const [key, entry] of this.entries)
      if ((!scope || scope === entry.scope) && (!thread || thread === entry.id)) this.remove(key)
  }
}
