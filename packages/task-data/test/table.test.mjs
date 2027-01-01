import assert from 'node:assert/strict'
import test from 'node:test'
import { TaskTable, taskTableLimits as limits } from '../dist/index.js'

test('100 pages preserve row order and provenance, including repeated rows within and across pages', () => {
  const table = new TaskTable()
  const headers = ['Code', 'Shelf', 'Note']
  for (let page = 1; page <= 100; page++) {
    const rows = Array.from({ length: 18 }, (_, i) => [
      String((page - 1) * 18 + i).padStart(4, '0'), 'A', '',
    ])
    rows.push(['Shared', 'B', ''], ['Shared', 'B', ''])
    assert.equal(table.append({ headers, rows }), 'ok')
  }
  assert.deepEqual(table.stats, { pages: 100, rows: 2000, duplicates: 199, columns: 3 })
  const raw = table.snapshot()
  const unique = table.snapshot(true)
  assert.equal(raw.rows.length, 2000)
  assert.equal(unique.rows.length, 1801)
  assert.deepEqual(unique.rows[18], ['Shared', 'B', ''])
  assert.equal(unique.pageNumbers[18], 1)
  assert.deepEqual(unique.rows[19], ['0018', 'A', ''])
  assert.equal(unique.pageNumbers[19], 2)
  assert.deepEqual(unique.rows.at(-1), ['1799', 'A', ''])
  assert.equal(unique.pageNumbers.at(-1), 100)
  assert.deepEqual(raw.pageNumbers, raw.rows.map((_, i) => Math.floor(i / 20) + 1))
  assert.deepEqual(table.snapshot(), raw)
})

test('exact equality ignores no column and never interprets numbers, formulas or delimiters', () => {
  const table = new TaskTable()
  const headers = ['ID', 'ID']
  const rows = [
    ['1', ''], ['01', ''], [' 1', ''], ['1', ' '], ['', ''], ['', '1'], ['a,b', 'c'], ['a', 'b,c'],
    ['x\ny', 'z'], ['x', 'y\nz'], ['=B1', 'A'], ['=B1', 'a'], ['__proto__', '“text”'],
  ]
  assert.equal(table.append({ headers, rows }), 'ok')
  assert.equal(table.stats.duplicates, 0)
  assert.equal(table.append({ headers, rows }), 'ok')
  assert.equal(table.stats.duplicates, rows.length)
  assert.deepEqual(table.snapshot(true), { headers, rows, pageNumbers: rows.map(() => 1) })
})

test('snapshots and stats cannot change the source, and raw cells never appear in serialized progress', () => {
  const table = new TaskTable()
  assert.deepEqual(table.stats, { pages: 0, rows: 0, duplicates: 0, columns: 0 })
  assert.deepEqual(table.snapshot(), { headers: [], rows: [], pageNumbers: [] })
  const page = { headers: ['Private heading'], rows: [['Private fixture']] }
  assert.equal(table.append(page), 'ok')
  page.headers[0] = 'new'
  page.rows[0][0] = 'new'
  const snapshot = table.snapshot()
  snapshot.headers[0] = 'new'
  snapshot.rows[0][0] = 'new'
  snapshot.pageNumbers[0] = 100
  table.stats.rows = 0
  assert.deepEqual(table.snapshot(), { headers: ['Private heading'], rows: [['Private fixture']], pageNumbers: [1] })
  assert.equal(table.stats.rows, 1)
  assert.equal(JSON.stringify(table), '{}')
  assert.doesNotMatch(JSON.stringify(table.stats), /Private/)
})

test('empty, malformed and inconsistent pages do not consume a page number or leak a partial row', () => {
  const table = new TaskTable()
  const headers = ['SKU', 'Stock']
  assert.equal(table.append({ headers: ['Other'], rows: [] }), 'empty')
  for (const titles of [[], [null, 'x'], [' ', ''], Array(2)]) {
    assert.equal(table.append({ headers: titles, rows: [['a', 'b']] }), 'schema')
  }
  assert.equal(table.append({ headers, rows: [['0', '2']] }), 'ok')
  const expected = table.snapshot()
  for (const invalid of [
    null, {}, { headers, rows: 'x' }, { headers: ['Stock', 'SKU'], rows: [['a', 'b']] },
    { headers: ['SKU'], rows: [['a']] }, { headers: ['SKU ', 'Stock'], rows: [['1', '7']] },
    ...[[], null, ['x'], ['x', 'y', 'z'], ['x', 3], ['x', undefined], Array(2)]
      .map(row => ({ headers, rows: [['1', '7'], row] })),
  ]) {
    assert.equal(table.append(invalid), 'schema')
    assert.deepEqual(table.snapshot(), expected)
  }
  assert.equal(table.append({ headers, rows: [['1', '7']] }), 'ok')
  assert.deepEqual(table.snapshot().pageNumbers, [1, 2])
  assert.equal(table.stats.duplicates, 0)
})

test('row and cell counts include one header only, even across pages', () => {
  for (const width of [1, 4, 5, 128]) {
    const table = new TaskTable()
    const headers = Array.from({ length: width }, (_, i) => String(i))
    const rows = Array(Math.min(limits.rows, Math.floor(limits.cells / width)) - 1).fill(Array(width).fill(''))
    assert.equal(table.append({ headers, rows: rows.slice(0, 2) }), 'ok')
    assert.equal(table.append({ headers, rows: rows.slice(2) }), 'ok')
    assert.equal(table.append({ headers, rows: [rows[0]] }), 'limit')
    assert.deepEqual(table.stats, { pages: 2, columns: width, rows: rows.length, duplicates: rows.length - 1 })
  }
  const tooWide = Array(limits.columns + 1).fill('title')
  assert.equal(new TaskTable().append({ headers: tooWide, rows: [tooWide] }), 'limit')
})

test('per-cell and UTF-16 budgets reject whole pages and leave room for a smaller page', () => {
  const table = new TaskTable()
  const value = 'x'.repeat(limits.cellCharacters)
  assert.equal(table.append({ headers: [value + 'x'], rows: [['']] }), 'limit')
  const headers = [value]
  const rows = Array(14).fill([value])
  assert.equal(table.append({ headers, rows }), 'ok')
  const remaining = limits.characters - 15 * value.length
  assert.equal(table.append({ headers, rows: [['ok'], [value + 'x']] }), 'limit')
  assert.equal(table.append({ headers, rows: [['ok'], ['x'.repeat(remaining - 3) + '🐾']] }), 'limit')
  assert.equal(table.append({ headers, rows: [['ok'], ['x'.repeat(remaining - 4) + '🐾']] }), 'ok')
  assert.equal(table.append({ headers, rows: [['x']] }), 'limit')
  assert.deepEqual(table.stats, { pages: 2, columns: 1, rows: 16, duplicates: 13 })
})
