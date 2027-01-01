import { taskTableLimits, type TaskPage, type TaskAppendResult, type TaskTableSnapshot, type TaskTableStats } from './snapshot.js'

export * from './snapshot.js'
export * from './query.js'
export { summaryTable } from './summary.js'
export { joinTables, type JoinOptions } from './join.js'

type RecordRow = { cells: string[]; page: number; duplicate: boolean }

/** One bounded, append-only data set per task. Neither progress nor JSON serialization exposes its contents. */
export class TaskTable {
  #headers: string[] = []
  #records: RecordRow[] = []
  #seen = new Set<string>()
  #characters = 0
  #pages = 0

  get stats(): TaskTableStats {
    return {
      pages: this.#pages,
      rows: this.#records.length,
      duplicates: this.#records.length - this.#seen.size,
      columns: this.#headers.length,
    }
  }

  append(page: TaskPage): TaskAppendResult {
    if (!page || !Array.isArray(page.headers) || !Array.isArray(page.rows)) return 'schema'
    const { headers, rows } = page
    if (!rows.length) return 'empty'
    const width = headers.length
    if (!width || (this.#pages && width !== this.#headers.length)) return 'schema'
    const total = 1 + this.#records.length + rows.length
    const limits = taskTableLimits
    if (width > limits.columns || total > limits.rows || width * total > limits.cells) return 'limit'

    // Copy and validate the entire incoming page before advancing counters or touching duplicate keys.
    let characters = this.#characters
    const titles = [...headers]
    for (const [index, title] of titles.entries()) {
      if (typeof title !== 'string' || (this.#pages && title !== this.#headers[index])) return 'schema'
      if (title.length > limits.cellCharacters) return 'limit'
      if (!this.#pages) characters += title.length
    }
    if (!titles.some(title => title.trim())) return 'schema'
    const staged: string[][] = []
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== width) return 'schema'
      const cells: string[] = []
      for (const value of row) {
        if (typeof value !== 'string') return 'schema'
        characters += value.length
        if (value.length > limits.cellCharacters || characters > limits.characters) return 'limit'
        cells.push(value)
      }
      staged.push(cells)
    }

    if (!this.#pages) this.#headers = titles
    this.#pages++
    this.#characters = characters
    for (const cells of staged) {
      // A JSON array of strings preserves cell boundaries, empty values and embedded delimiters.
      const key = JSON.stringify(cells)
      this.#records.push({ cells, page: this.#pages, duplicate: this.#seen.has(key) })
      this.#seen.add(key)
    }
    return 'ok'
  }

  snapshot(unique = false): TaskTableSnapshot {
    return snapshot(this.#headers, this.#records, unique)
  }

  /** Pin the current pages. Later appends and edits to returned copies cannot affect this reader. */
  capture() {
    const headers = this.#headers
    const records = this.#records.slice()
    return (unique = false) => snapshot(headers, records, unique)
  }
}

function snapshot(headers: string[], records: RecordRow[], unique: boolean): TaskTableSnapshot {
  const rows: string[][] = []
  const pageNumbers: number[] = []
  for (const record of records) {
    if (unique && record.duplicate) continue
    rows.push(record.cells.slice())
    pageNumbers.push(record.page)
  }
  return { headers: headers.slice(), rows, pageNumbers }
}
