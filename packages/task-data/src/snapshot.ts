// Match the workbook limits. Source page numbers are metadata, outside the exported cells.
export const taskTableLimits = Object.freeze({
  rows: 5_000,
  columns: 128,
  cells: 20_000,
  characters: 512_000,
  cellCharacters: 32_767,
})

export interface TaskPage {
  headers: readonly string[]
  rows: readonly (readonly string[])[]
}

export interface TaskTableStats {
  pages: number
  rows: number
  duplicates: number
  columns: number
}

export interface TaskTableSnapshot {
  headers: string[]
  rows: string[][]
  pageNumbers: number[]
  rightPageNumbers?: (number | null)[]
}

/** Apply the same shape and export budget to both source data and derived summaries. */
export function validateTable(source: TaskPage): void {
  const limits = taskTableLimits
  if (!source || !Array.isArray(source.headers) || !source.headers.length || !Array.isArray(source.rows))
    throw new TypeError('Invalid table')
  if (source.headers.length > limits.columns || source.rows.length + 1 > limits.rows ||
      (source.rows.length + 1) * source.headers.length > limits.cells) throw new RangeError('Table limit')
  let chars = 0
  const check = (values: readonly string[]) => {
    if (!Array.isArray(values) || values.length !== source.headers.length) throw new TypeError('Invalid row')
    for (const value of values) {
      if (typeof value !== 'string') throw new TypeError('Invalid cell')
      chars += value.length
      if (value.length > limits.cellCharacters || chars > limits.characters) throw new RangeError('Cell limit')
    }
  }
  check(source.headers)
  if (!source.headers.some(h => h.trim())) throw new TypeError('Missing header')
  for (const row of source.rows) check(row)
}

export function validateSnapshot(source: TaskTableSnapshot): void {
  validateTable(source)
  const { pageNumbers, rightPageNumbers, rows } = source
  if (!Array.isArray(pageNumbers) || pageNumbers.length !== rows.length || (rightPageNumbers !== undefined &&
      (!Array.isArray(rightPageNumbers) || rightPageNumbers.length !== rows.length))) throw new TypeError('Invalid snapshot')
  const validPage = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
  for (const n of pageNumbers) if (!validPage(n)) throw new TypeError('Invalid source page')
  for (const n of rightPageNumbers ?? []) if (n !== null && !validPage(n)) throw new TypeError('Invalid related page')
}

export type TaskAppendResult = 'ok' | 'schema' | 'limit' | 'empty'
