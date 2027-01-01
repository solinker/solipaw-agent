import { randomBytes } from 'node:crypto'
import type { AgentPlugin, AgentTool, EntryTool } from '@solipaw/agent-core'
import { joinTables, queryTable, summaryTable, validateSnapshot } from '@solipaw/task-data'
import { dataManifest, dataToolPermission, type DataPermission } from './manifest.js'
import type { Call } from './tools.js'
import type { DataResult, DataSource, DataToolsHost } from './types.js'

export { dataManifest, dataToolPermission, type DataPermission }
export type { DataResult, DataSource, DataToolsHost }

type LocalTable = Pick<DataResult, 'sources' | 'table' | 'summary'>
const alias = () => 'd_' + randomBytes(12).toString('base64url')
const expired = () => new Error('表格授权已失效，请重新选择可用的表格。')
const invalid = () => new TypeError('请检查表格编号、列索引和操作参数。')
const maxTables = 8
const clean = (text: string) => text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 80)

function describe(id: string, { table, sources, summary }: LocalTable) {
  return {
    id, rows: table.rows.length, columns: table.headers.length,
    partial: sources.some(source => source.partial), grouped: summary,
  }
}

function aggregate(source: LocalTable, column: number, groupBy?: number) {
  const { statistics: stats, headers, rows } = summaryTable(source.table, column, groupBy)
  return {
    result: { sources: source.sources, summary: true, table: { headers, rows, pageNumbers: [] } },
    summary: stats.slice(0, 10).map(row => ({ ...row, group: clean(row.group) })),
    truncated: stats.length > 10 || stats.some(row => clean(row.group) !== row.group),
  }
}

/** One turn only. Aliases and local derivations are private to this instance. */
export class DataToolsPlugin<Progress = never> implements AgentPlugin<Progress> {
  readonly id = dataManifest.id
  private readonly originals = new Map<string, DataSource>()
  private readonly derived = new Map<string, LocalTable>()
  private readonly used = new Set<DataPermission>()
  private signal?: AbortSignal
  private closed = false

  constructor(private readonly host: DataToolsHost<Progress>) {}

  private allowed(name: string) {
    const permission = dataToolPermission(name)
    if (this.closed || this.signal?.aborted || !permission) return false
    try { return this.host.allowed('read') && (permission === 'read' || this.host.allowed(permission)) }
    catch { return false }
  }

  private current() {
    if (!this.allowed('data_list')) throw expired()
    let live: readonly DataSource[]
    try {
      for (const permission of this.used) if (!this.host.allowed(permission)) throw expired()
      live = this.host.sources()
    } catch { throw expired() }
    const now = Date.now()
    if (!live.length || live.length > maxTables || new Set(live.map(source => source.key)).size !== live.length ||
        live.some(source => !source.key || !Number.isSafeInteger(source.expiresAt) || source.expiresAt <= now ||
          !Number.isSafeInteger(source.ordinal) || source.ordinal < 1 || !Number.isSafeInteger(source.rows) ||
          source.rows < 1 || !Number.isSafeInteger(source.columns) || source.columns < 1 || typeof source.partial !== 'boolean'))
      throw expired()
    for (const previous of this.originals.values()) {
      const source = live.find(item => item.key === previous.key)
      if (!source || source.expiresAt !== previous.expiresAt || source.rows !== previous.rows ||
          source.columns !== previous.columns || source.partial !== previous.partial) throw expired()
    }
    return live
  }

  available(name: string) {
    if (!this.allowed(name)) return false
    if (name !== 'data_list' && !this.originals.size) return false
    if (name === 'data_join' && this.originals.size < 2) return false
    try { this.current(); return true } catch { return false }
  }

  // Always register the inert declaration. The first authorized source can arrive later in this turn.
  async entryTools(): Promise<EntryTool[]> {
    const { definitions } = await import('./tools.js')
    const { name, label, description, parameters } = definitions[0]
    return [{ name, label, description, parameters: structuredClone(parameters) }]
  }

  async open(signal: AbortSignal, publish: (progress: Progress) => void) {
    signal.throwIfAborted()
    if (this.signal || this.closed || !this.available('data_list')) throw expired()
    this.signal = signal
    const { definitions } = await import('./tools.js')
    signal.throwIfAborted()
    const tools = definitions.map(({ name, label, description, parameters, parse }): AgentTool => ({
      name, label, description, parameters: structuredClone(parameters), executionMode: 'sequential', replay: 'never',
      execute: async (_id, input, callSignal) => {
        callSignal?.throwIfAborted()
        signal.throwIfAborted()
        if (!this.available(name)) throw expired()
        try {
          const call = parse(input)
          if (this.host.progress) publish(this.host.progress(label))
          callSignal?.throwIfAborted()
          if (!this.available(name)) throw expired()
          const value = this.execute(call, callSignal)
          callSignal?.throwIfAborted()
          this.current()
          return { content: [{ type: 'text', text: JSON.stringify({ untrusted: true, ...value }) }], details: undefined }
        } catch (error) {
          signal.throwIfAborted()
          callSignal?.throwIfAborted()
          // Host errors can contain page text and private identifiers.
          if (error instanceof RangeError) throw new Error('结果超出表格容量，请先缩小范围。')
          if (error instanceof TypeError) throw invalid()
          throw expired()
        }
      },
    }))
    return { tools }
  }

  private verifySources() {
    try { this.current() } catch { throw this.host.unavailable?.() ?? expired() }
  }

  async beforeRequest() { this.verifySources() }
  async verifyFinal() { this.verifySources() }

  private table(id: string, allowSummary = false): LocalTable {
    const result = this.derived.get(id)
    if (result) {
      if (result.summary && !allowSummary) throw invalid()
      return result
    }
    const source = this.originals.get(id)
    if (!source) throw invalid()
    const table = this.host.read(source.key)
    if (!table) throw expired()
    validateSnapshot(table)
    if (table.rows.length !== source.rows || table.headers.length !== source.columns) throw expired()
    return { table, sources: [source], summary: false }
  }

  private save(operation: DataResult['operation'], result: LocalTable, callSignal?: AbortSignal, id = alias()) {
    callSignal?.throwIfAborted()
    this.current()
    if (!this.allowed('data_' + operation)) throw expired()
    const metadata = describe(id, result)
    this.host.result(structuredClone({ ...result, operation, partial: metadata.partial }))
    if (operation !== 'export') {
      if (this.derived.size === maxTables) this.derived.delete(this.derived.keys().next().value!)
      this.derived.set(id, result)
    }
    return metadata
  }

  private execute(call: Call, callSignal?: AbortSignal) {
    this.used.add(dataToolPermission(call.name)!)
    if (call.name === 'data_list') {
      const tables = this.current().map(source => {
        const id = [...this.originals].find(([, value]) => value.key === source.key)?.[0] ?? alias()
        this.originals.set(id, { ...source })
        const { ordinal, rows, columns, partial } = source
        return { id, ordinal, rows, columns, partial }
      })
      return { tables }
    }
    if (call.name === 'data_join') {
      const { left, right, ...options } = call.args
      const a = this.table(left)
      const b = this.table(right)
      if (a.sources.some(x => b.sources.some(y => y.key === x.key))) throw invalid()
      const table = joinTables(a.table, b.table, options)
      return this.save('join', { table, summary: false, sources: [...a.sources, ...b.sources] }, callSignal)
    }
    const id = call.args.table
    const source = this.table(id, call.name === 'data_describe' || call.name === 'data_export')
    switch (call.name) {
      case 'data_describe': {
        const headers = source.table.headers.map(clean)
        return { ...describe(id, source), headers, truncated: headers.some((name, i) => name !== source.table.headers[i]) }
      }
      case 'data_filter': {
        const { search, filters } = call.args
        if (!search?.trim() && !filters?.length) throw invalid()
        for (const { op, value } of filters ?? [])
          if ((op === 'empty' || op === 'notEmpty') !== (value === undefined)) throw invalid()
        return this.save('filter', { ...source, table: queryTable(source.table, { search, filters }) }, callSignal)
      }
      case 'data_sort':
        return this.save('sort', { ...source, table: queryTable(source.table, { sort: call.args.sort }) }, callSignal)
      case 'data_aggregate': {
        const { result, summary, truncated } = aggregate(source, call.args.column, call.args.groupBy)
        return { ...this.save('aggregate', result, callSignal), summary, truncated }
      }
      case 'data_export':
        return { ...this.save('export', source, callSignal, id), prepared: true, saved: false }
    }
  }

  async close() {
    this.closed = true
    this.originals.clear()
    this.derived.clear()
    this.used.clear()
  }
}
