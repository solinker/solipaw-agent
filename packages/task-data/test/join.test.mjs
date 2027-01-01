import assert from 'node:assert/strict'
import test from 'node:test'
import { joinTables, taskTableLimits as limits } from '../dist/index.js'

const table = (headers, rows, pageNumbers = rows.map(() => 1)) => ({ headers, rows, pageNumbers })
const left = { kind: 'left', leftColumn: 0, rightColumn: 0 }
const inner = { ...left, kind: 'inner' }

test('left and inner joins preserve pair order, both key columns, repetitions and source pages', () => {
  const a = table(['Code', 'Station'], [['12', 'A'], ['10', 'B'], ['12', 'C']], [3, 5, 9])
  const b = table(['Zone', 'Code'], [['West', '12'], ['East', '11'], ['North', '12'], ['West', '12']], [2, 4, 6, 7])
  const expected = {
    headers: ['Code', 'Station', 'Zone', 'B · Code'],
    rows: [
      ['12', 'A', 'West', '12'], ['12', 'A', 'North', '12'], ['12', 'A', 'West', '12'],
      ['10', 'B', '', ''],
      ['12', 'C', 'West', '12'], ['12', 'C', 'North', '12'], ['12', 'C', 'West', '12'],
    ],
    pageNumbers: [3, 3, 3, 5, 9, 9, 9],
    rightPageNumbers: [2, 6, 7, null, 2, 6, 7],
  }
  const joined = joinTables(a, b, { ...left, rightColumn: 1 })
  assert.deepEqual(joined, expected)
  for (const key of ['rows', 'pageNumbers', 'rightPageNumbers']) expected[key].splice(3, 1)
  assert.deepEqual(joinTables(a, b, { ...inner, rightColumn: 1 }), expected)
  joined.headers[0] = joined.rows[0][0] = joined.rows[0][2] = 'edited'
  joined.pageNumbers[0] = joined.rightPageNumbers[0] = 22
  assert.deepEqual(joinTables(a, b, { ...inner, rightColumn: 1 }), expected)
})

test('keys use exact unmodified text, including spaces and case, but blank keys never match', () => {
  const keys = ['', '  ', '\n', '\u3000', '01', '1', ' 1', 'a', 'A', 'a ', '__proto__', 'constructor', '=1+1', '4.5']
  const a = table(['a'], keys.map(key => [key]))
  const b = table(['b'], keys.map(key => [key]).reverse())
  const result = joinTables(a, b, inner)
  assert.deepEqual(result.rows, keys.slice(4).map(key => [key, key]))
  assert.deepEqual(joinTables(a, b, left).rightPageNumbers.slice(0, 4), [null, null, null, null])
})

test('header aliases leave original names available and empty inputs retain a complete schema', () => {
  const a = table(['ID', 'B · ID (2)'], [['00', 'a']])
  const b = table(['ID', 'ID', 'B · ID'], [])
  const headers = ['ID', 'B · ID (2)', 'B · ID (3)', 'B · ID (4)', 'B · ID']
  assert.deepEqual(joinTables(a, b, inner), { headers, rows: [], pageNumbers: [], rightPageNumbers: [] })
  assert.deepEqual(joinTables(a, b, left), {
    headers, rows: [['00', 'a', '', '', '']], pageNumbers: [1], rightPageNumbers: [null],
  })
  assert.deepEqual(joinTables(b, a, left).rows, [])
})

test('rejects invalid keys, modes, incomplete metadata, mismatched shapes and chained joins', () => {
  const a = table(['ID'], [['1']])
  for (const invalid of [-1, 1, 0.1, NaN, Infinity, '0', undefined]) {
    assert.throws(() => joinTables(a, a, { ...inner, leftColumn: invalid }), TypeError)
    assert.throws(() => joinTables(a, a, { ...inner, rightColumn: invalid }), TypeError)
  }
  for (const options of [null, undefined, {}, { ...inner, kind: 'outer' }])
    assert.throws(() => joinTables(a, a, options), TypeError)
  for (const invalid of [
    null, {}, table(['ID'], [['1', '2']]), table(['ID'], [[42]]), table(['ID'], [['1']], []),
    table(['ID'], [['1']], [0]), table(['ID'], [['1']], [NaN]), joinTables(a, a, inner),
  ]) {
    assert.throws(() => joinTables(invalid, a, inner), TypeError)
    assert.throws(() => joinTables(a, invalid, inner), TypeError)
  }
})

test('bounds a duplicate-key expansion before materializing it, including header row, width and cells', () => {
  const one = table(['ID'], [['1']])
  const full = table(['ID'], Array(limits.rows - 1).fill(['1']))
  assert.equal(joinTables(full, one, inner).rows.length, limits.rows - 1)
  assert.throws(() => joinTables(full, full, inner), RangeError)
  const wide = table(Array(limits.columns).fill('ID'), [])
  assert.throws(() => joinTables(one, wide, inner), RangeError)
  const four = table(['a', 'b', 'c', 'd'], [['1', '', '', '']])
  const count = limits.cells / 5 - 1
  assert.equal(joinTables(table(['ID'], full.rows.slice(0, count)), four, left).rows.length, count)
  assert.throws(() => joinTables(table(['ID'], full.rows.slice(0, count + 1)), four, left), RangeError)
})

test('counts repeated and UTF-16 values as well as generated header text in the export budget', () => {
  const wide = table(['x'.repeat(limits.cellCharacters)], [])
  assert.throws(() => joinTables(wide, wide, inner), RangeError)
  const b = table(['b', 'c'], [['x', 'y'.repeat(31997)]])
  const a = table(['k', 'v'], Array.from({ length: 16 }, () => ['x', '']))
  const spare = limits.characters - 4 - 16 * (2 + 31997)
  a.rows[0][1] = '🐾'.repeat(spare / 2)
  assert.equal(joinTables(a, b, inner).rows.length, 16)
  a.rows[0][1] += 'x'
  assert.throws(() => joinTables(a, b, inner), RangeError)
})
