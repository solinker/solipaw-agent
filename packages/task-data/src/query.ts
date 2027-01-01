import { taskTableLimits, validateSnapshot, type TaskTableSnapshot } from './snapshot.js'
import { decimal, compareDecimal, decimalSummary, type Decimal } from './numeric.js'

export { isTableNumber } from './numeric.js'

export const queryLimits = Object.freeze({ filters: 16, sort: 8 })

export type TableFilter = {
  column: number
  op: 'contains' | 'equals' | 'notEquals' | 'empty' | 'notEmpty' | 'gt' | 'gte' | 'lt' | 'lte'
  value?: string
}

export type TableSort = { column: number; direction: 'asc' | 'desc'; mode: 'text' | 'number' }

export type TableQuery = {
  search?: string
  filters?: readonly TableFilter[]
  sort?: readonly TableSort[]
}

export type TableSummary = {
  group: string
  count: number
  nonEmpty: number
  numeric: number
  distinct: number
  sum: string
  average: string
  min: string
  max: string
}

function checkColumn(width: number, column: number) {
  if (!Number.isInteger(column) || column < 0 || column >= width) throw new TypeError('Invalid column')
}

function checkText(value: string) {
  if (typeof value !== 'string') throw new TypeError('Invalid filter value')
  if (value.length > taskTableLimits.cellCharacters) throw new RangeError('Filter length limit')
}

function predicate(width: number, { column, op, value }: TableFilter): (row: string[]) => boolean {
  checkColumn(width, column)
  if (value !== undefined) checkText(value)
  if (op === 'empty') return row => !row[column].trim()
  if (op === 'notEmpty') return row => !!row[column].trim()
  if (value === undefined) throw new TypeError('Missing filter value')
  if (op === 'equals') return row => row[column] === value
  if (op === 'notEquals') return row => row[column] !== value
  if (op === 'contains') {
    const part = value.toLowerCase()
    return row => row[column].toLowerCase().includes(part)
  }
  if (op !== 'gt' && op !== 'gte' && op !== 'lt' && op !== 'lte') throw new TypeError('Invalid filter')
  const target = decimal(value)
  if (!target) throw new TypeError('Invalid numeric filter')
  return row => {
    const number = decimal(row[column])
    if (!number) return false
    const order = compareDecimal(number, target)
    switch (op) {
      case 'gt': return order > 0
      case 'gte': return order >= 0
      case 'lt': return order < 0
      case 'lte': return order <= 0
    }
  }
}

function orderBy(source: TaskTableSnapshot, { column, mode, direction }: TableSort) {
  checkColumn(source.headers.length, column)
  if (direction !== 'asc' && direction !== 'desc') throw new TypeError('Invalid sort direction')
  if (mode !== 'text' && mode !== 'number') throw new TypeError('Invalid sort mode')
  const sign = direction === 'asc' ? 1 : -1
  const keys = source.rows.map(row => mode === 'number' ? decimal(row[column]) :
    row[column].trim() ? row[column] : undefined)
  return (left: number, right: number) => {
    const a = keys[left]
    const b = keys[right]
    // Nulls last in either direction. Ties continue to the next sort key.
    if (a === undefined || b === undefined) return Number(a === undefined) - Number(b === undefined)
    if (typeof a === 'string' && typeof b === 'string') return sign * (a < b ? -1 : a > b ? 1 : 0)
    if (typeof a === 'object' && typeof b === 'object') return sign * compareDecimal(a, b)
    throw new TypeError('Inconsistent sort keys')
  }
}

/** All filters apply before sorting. Reorder provenance alongside the raw cells. */
export function queryTable(source: TaskTableSnapshot, options: TableQuery = {}): TaskTableSnapshot {
  validateSnapshot(source)
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('Invalid query')
  const { search = '', filters = [], sort = [] } = options
  checkText(search)
  if (!Array.isArray(filters) || !Array.isArray(sort)) throw new TypeError('Invalid rules')
  if (filters.length > queryLimits.filters || sort.length > queryLimits.sort) throw new RangeError('Query limit')
  const term = search.trim().toLowerCase()
  const tests = Array.from(filters, filter => predicate(source.headers.length, filter))
  const orders = Array.from(sort, rule => orderBy(source, rule))
  const indices: number[] = []
  source.rows.forEach((row, index) => {
    if (term && !row.some(cell => cell.toLowerCase().includes(term))) return
    if (tests.every(test => test(row))) indices.push(index)
  })
  if (orders.length) indices.sort((a, b) => {
    for (const order of orders) {
      const result = order(a, b)
      if (result) return result
    }
    return a - b
  })
  const { headers, rows, pageNumbers, rightPageNumbers } = source
  return {
    headers: headers.slice(),
    rows: indices.map(i => rows[i].slice()),
    pageNumbers: indices.map(i => pageNumbers[i]),
    ...(rightPageNumbers && { rightPageNumbers: indices.map(i => rightPageNumbers[i]) }),
  }
}

/** Group order follows first occurrence in the supplied view. Distinct counts use exact nonblank text. */
export function summarizeTable(source: TaskTableSnapshot, column: number, groupBy?: number): TableSummary[] {
  validateSnapshot(source)
  checkColumn(source.headers.length, column)
  if (groupBy !== undefined) checkColumn(source.headers.length, groupBy)
  const groups = new Map<string, { count: number; nonEmpty: number; values: Set<string>; numbers: Decimal[] }>()
  for (const row of source.rows) {
    const label = groupBy === undefined ? '' : row[groupBy]
    const key = label.trim() ? label : ''
    let group = groups.get(key)
    if (!group) {
      group = { count: 0, nonEmpty: 0, values: new Set(), numbers: [] }
      groups.set(key, group)
    }
    group.count++
    const cell = row[column]
    if (!cell.trim()) continue
    group.nonEmpty++
    group.values.add(cell)
    const number = decimal(cell)
    if (number) group.numbers.push(number)
  }
  return Array.from(groups, ([group, { count, nonEmpty, values, numbers }]) => ({
    group, count, nonEmpty, numeric: numbers.length, distinct: values.size, ...decimalSummary(numbers),
  }))
}
