import assert from 'node:assert/strict'
import test from 'node:test'
import { TaskTable, joinTables, isTableNumber, queryLimits, queryTable, summarizeTable } from '../dist/index.js'

const table = (headers, rows) => ({ headers, rows, pageNumbers: rows.map((_, i) => i + 1) })
const sample = table(['Code', 'Zone', 'Units'], [
  ['001', 'Blue', '2'], ['1', 'red', '10'], ['002', 'Blue', '2.00'],
  ['003', 'blue', '-0.50'], ['004', 'Blue', ''], ['005', 'Blue', 'pending'],
])
const numbers = (...values) => table(['Value'], values.map(value => [value]))
const sorted = (column, direction, mode) => ({ column, direction, mode })

test('search and column rules intersect across all records; text equality preserves leading zeros and case', () => {
  const result = queryTable(sample, { search: '  bLUe ', filters: [
    { column: 0, op: 'contains', value: '0' }, { column: 1, op: 'notEquals', value: 'blue' },
    { column: 2, op: 'gte', value: '2.0' }, { column: 2, op: 'lt', value: '3' },
  ] })
  assert.deepEqual(result.pageNumbers, [1, 3])
  const one = (column, op, value) => queryTable(sample, { filters: [{ column, op, value }] }).pageNumbers
  assert.deepEqual(one(0, 'equals', '001'), [1])
  assert.deepEqual(one(1, 'contains', 'RED'), [2])
  assert.deepEqual(one(2, 'gt', '2'), [2])
  assert.deepEqual(one(2, 'lte', ' 2 '), [1, 3, 4])
  assert.deepEqual(one(2, 'empty'), [5])
  assert.deepEqual(one(2, 'notEmpty'), [1, 2, 3, 4, 6])
  assert.deepEqual(one(2, 'contains', ''), sample.pageNumbers)
  assert.deepEqual(queryTable(numbers('', ' ', '1'), { filters: [{ column: 0, op: 'empty' }] }).pageNumbers, [1, 2])
})

test('multi-column orders are stable, put missing keys last, copy all cells and keep both page numbers', () => {
  const input = { ...sample, rightPageNumbers: [70, null, 2, 3, 1, null] }
  const original = globalThis.structuredClone(input)
  const view = queryTable(input, { sort: [sorted(2, 'desc', 'number')] })
  assert.deepEqual(view.pageNumbers, [2, 1, 3, 4, 5, 6])
  assert.deepEqual(view.rightPageNumbers, [null, 70, 2, 3, 1, null])
  assert.deepEqual(queryTable(input, { sort: [sorted(2, 'asc', 'number')] }).pageNumbers, [4, 1, 3, 2, 5, 6])
  assert.deepEqual(queryTable(input, { sort: [sorted(2, 'asc', 'text')] }).pageNumbers, [4, 2, 1, 3, 6, 5])
  assert.deepEqual(queryTable(input, { sort: [
    sorted(2, 'desc', 'number'), sorted(0, 'desc', 'text'),
  ] }).pageNumbers, [2, 3, 1, 4, 6, 5])
  view.rows[1][1] = 'edited'
  view.headers[0] = 'edited'
  view.pageNumbers[2] = 7
  view.rightPageNumbers[0] = 9
  assert.deepEqual(input, original)
})

test('decimal mode ignores blanks, ambiguous IDs, nondecimal literals, formulas and oversized numbers', () => {
  for (const value of ['0', '-0', '  +5 ', '-0.25', '32.000', '1'.repeat(128)]) assert(isTableNumber(value))
  const bad = ['', ' ', '0010', '+01', '.5', '1.', '12%', '0x10', '12V', '1e5', '1,200',
    'NaN', '-Infinity', '=1+2', '1'.repeat(129)]
  for (const value of bad) {
    assert.equal(isTableNumber(value), false)
    assert.throws(() => queryTable(sample, { filters: [{ column: 0, op: 'gt', value }] }), TypeError)
  }
  assert.deepEqual(summarizeTable(numbers(...bad), 0), [{
    group: '', count: bad.length, nonEmpty: bad.length - 2, numeric: 0, distinct: bad.length - 2,
    sum: '', average: '', min: '', max: '',
  }])
})

test('sum, mean, extrema and comparison retain significant decimals and large integers', () => {
  const stats = (...values) => summarizeTable(numbers(...values), 0)[0]
  assert.deepEqual(stats('0.1', '0.2', '0.20', '-0.1', '  ', 'missing'), {
    group: '', count: 6, nonEmpty: 5, numeric: 4, distinct: 5, sum: '0.4', average: '0.1', min: '-0.1', max: '0.2',
  })
  assert.equal(stats('1', '0', '0').average, '0.333333')
  assert.equal(stats('0.000001', '0').average, '0.000001')
  assert.equal(stats('-0.000001', '0').average, '-0.000001')
  assert.equal(stats('0.123456789', '0.123456781').average, '0.123456785')
  assert.equal(stats('-0.0', '0', '1', '-1').average, '0')
  const large = numbers('9007199254740993.01', '9007199254740993', '9007199254740992')
  assert.equal(summarizeTable(large, 0)[0].sum, '27021597764222978.01')
  assert.deepEqual(queryTable(large, { sort: [sorted(0, 'asc', 'number')] }).pageNumbers, [3, 2, 1])
  assert.deepEqual(queryTable(large, { filters: [{ column: 0, op: 'gt', value: '9007199254740993' }] }).pageNumbers, [1])
})

test('group summaries follow the filtered view, use exact group labels and emit no artificial empty records', () => {
  const source = table(['Category', 'Units'], [
    ['  ', '1'], ['__proto__', '-2'], ['', ''], ['Blue', '2'], ['blue', '3'], ['Blue', '2'], ['Blue', '0'],
  ])
  const view = queryTable(source, { filters: [{ column: 1, op: 'notEquals', value: '0' }] })
  assert.deepEqual(summarizeTable(view, 1, 0), [
    { group: '', count: 2, nonEmpty: 1, numeric: 1, distinct: 1, sum: '1', average: '1', min: '1', max: '1' },
    { group: '__proto__', count: 1, nonEmpty: 1, numeric: 1, distinct: 1, sum: '-2', average: '-2', min: '-2', max: '-2' },
    { group: 'Blue', count: 2, nonEmpty: 2, numeric: 2, distinct: 1, sum: '4', average: '2', min: '2', max: '2' },
    { group: 'blue', count: 1, nonEmpty: 1, numeric: 1, distinct: 1, sum: '3', average: '3', min: '3', max: '3' },
  ])
  const empty = queryTable(source, { search: 'nothing here' })
  assert.deepEqual(summarizeTable(empty, 1), [])
  assert.deepEqual(summarizeTable(empty, 1, 0), [])
})

test('invalid and oversized queries fail before processing, including on a valid zero-row view', () => {
  const empty = numbers()
  for (const column of [-1, 1, 0.5, '0', NaN]) {
    assert.throws(() => queryTable(empty, { sort: [sorted(column, 'asc', 'text')] }), TypeError)
    assert.throws(() => queryTable(empty, { filters: [{ column, op: 'empty' }] }), TypeError)
    assert.throws(() => summarizeTable(empty, column), TypeError)
    assert.throws(() => summarizeTable(empty, 0, column), TypeError)
  }
  for (const query of [
    null, [], { search: 1 }, { sort: false }, { sort: [sorted(0, 'forward', 'text')] }, { sort: [sorted(0, 'asc', 'date')] },
    { filters: [null] }, { filters: [{ column: 0, op: 'equals' }] }, { filters: [{ column: 0, op: 'bad', value: '1' }] },
  ]) assert.throws(() => queryTable(empty, query), TypeError)
  assert.throws(() => queryTable(sample, { filters: Array(queryLimits.filters + 1) }), RangeError)
  assert.throws(() => queryTable(sample, { sort: Array(queryLimits.sort + 1) }), RangeError)
  assert.throws(() => queryTable(sample, { search: 'x'.repeat(32_768) }), RangeError)
  assert.throws(() => queryTable({ ...sample, rightPageNumbers: [] }), TypeError)
  assert.throws(() => summarizeTable({ ...sample, rows: [[]] }, 0), TypeError)
})

test('two hundred-page data sets can join, filter, sort and aggregate without losing page associations', () => {
  const left = new TaskTable()
  const right = new TaskTable()
  for (let p = 0; p < 100; p++) {
    const ids = Array.from({ length: 20 }, (_, i) => String(p * 20 + i).padStart(4, '0'))
    assert.equal(left.append({
      headers: ['SKU', 'Value', 'Zone'], rows: ids.map((id, i) => [id, String(i / 10), p % 2 ? 'East' : 'West']),
    }), 'ok')
    assert.equal(right.append({ headers: ['SKU', 'Label'], rows: ids.map(id => [id, 'item-' + id]) }), 'ok')
  }
  const joined = joinTables(left.snapshot(), right.snapshot(), { kind: 'left', leftColumn: 0, rightColumn: 0 })
  const view = queryTable(joined, {
    search: 'item-', filters: [{ column: 1, op: 'gte', value: '1.5' }],
    sort: [sorted(1, 'desc', 'number'), sorted(3, 'asc', 'text')],
  })
  assert.equal(view.rows.length, 500)
  assert.deepEqual(view.pageNumbers, view.rightPageNumbers)
  assert.deepEqual(view.rows[0], ['0019', '1.9', 'West', '0019', 'item-0019'])
  assert.deepEqual(view.rows.at(-1), ['1995', '1.5', 'East', '1995', 'item-1995'])
  assert.deepEqual(summarizeTable(view, 1, 2).map(({ group, count, sum, average }) => [group, count, sum, average]),
    [['West', 250, '425', '1.7'], ['East', 250, '425', '1.7']])
})
