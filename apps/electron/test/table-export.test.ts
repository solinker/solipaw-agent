import { test } from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { tableWorkbook } from '../src/renderer/src/chat/table-export'

test('local XLSX round-trip preserves displayed text including formulas, URLs and leading zeroes', async () => {
  const rows = [
    ['编号', 'Description', 'Link'],
    ['00073', '=2+2', 'https://example.invalid/'],
    ['+123', '@SUM(A1:A2)', '猫 & <Dog>'],
    ['-20', '=HYPERLINK("https://example.invalid/")', 'Line 1\nLine 2'],
  ]
  const bytes = await tableWorkbook(rows)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(bytes.buffer)
  assert.equal(workbook.worksheets.length, 1)
  const sheet = workbook.getWorksheet('Table')!
  assert.equal(sheet.rowCount, rows.length)
  assert.equal(sheet.columnCount, 3)
  assert.equal(sheet.views[0]?.state, 'frozen')
  rows.forEach((row, i) => row.forEach((text, j) => {
    const cell = sheet.getCell(i + 1, j + 1)
    assert.equal(cell.value, text)
    assert.equal(cell.type, ExcelJS.ValueType.String)
    assert.equal(cell.numFmt, '@')
    assert(!cell.formula && !cell.hyperlink)
  }))
})

test('oversized tables and cells are rejected before saving a partial workbook', async () => {
  for (const rows of [
    [], [['x'.repeat(32_768)]], [Array(129).fill('a')], Array(5001).fill(['x']),
    Array(201).fill(Array(100).fill('a')), Array(16).fill(['b'.repeat(32_001)]),
  ]) await assert.rejects(tableWorkbook(rows), RangeError)
})

test('computed views use all matching rows, preserve joined provenance, and bound group expansion before export', async () => {
  const { tableView } = await import('../src/renderer/src/chat/table-view')
  const t = (text: string) => text
  const source = {
    headers: ['Group', 'Number'], rows: [['T', '0.1'], ['T', '0.2'], ['F', '-1'], ['T', 'skipped']],
    pageNumbers: [1, 2, 3, 4], rightPageNumbers: [4, null, 2, 1],
  }
  const settings = {
    sort: [{ column: 1, mode: 'number' as const, direction: 'desc' as const }],
    filters: [{ column: 0, op: 'equals' as const, value: 'T' }],
  }
  const view = tableView(source, settings, '', t)
  assert.deepEqual(view.pageNumbers, [2, 1, 4])
  assert.deepEqual(view.rightPageNumbers, [null, 4, 1])
  const totals = tableView(source, { ...settings, summary: { column: 1, groupBy: 0 } }, '', t)
  assert.deepEqual(totals.rows, [['T', '3', '3', '3', '2', '0.3', '0.15', '0.1', '0.2']])
  assert.equal(totals.matched, 3)
  assert(!totals.pageNumbers)
  const rows = Array.from({ length: 2300 }, (_, index) => [String(index)])
  assert.throws(() => tableView({ headers: ['G'], rows, pageNumbers: rows.map(() => 1) },
    { filters: [], sort: [], summary: { column: 0, groupBy: 0 } }, '', t), RangeError)
})
