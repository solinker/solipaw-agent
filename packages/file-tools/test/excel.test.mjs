import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { readExcel } from '../dist/excel.js'
import { FileImportError } from '../dist/errors.js'

async function workbook(setup, options) {
  const book = new ExcelJS.Workbook()
  setup(book.addWorksheet('Inventory'), book)
  return book.xlsx.writeBuffer(options)
}

const fails = (promise, code) => assert.rejects(promise, error =>
  error instanceof FileImportError && error.code === code && error.message === code)

test('xlsx reads shared strings, rich text, blanks, booleans, dates and cached formulas without active content', async () => {
  const date = new Date('2024-02-29T00:00:00Z')
  const bytes = await workbook(sheet => {
    sheet.addRow(['Code', 'Zone', 'Active', 'When', 'Units', 'Rich', 'More', 'Stock'])
    sheet.addRow(['001', null, true, date, -2.25, { richText: [{ text: '中' }, { text: ' 文' }] },
      { text: 'Manual', hyperlink: 'https://hidden.example/' }, { formula: '5+4', result: 9 }])
    sheet.addRow([])
    sheet.addRow(['002', '=SUM(A1:A2)', false, new Date('2024-02-29T11:22:33Z')])
  })
  const { sheets, sheet, table } = await readExcel(bytes)
  assert.deepEqual(sheets, ['Inventory'])
  assert.equal(sheet, 0)
  assert.deepEqual(table.snapshot().rows, [
    ['001', '', 'true', '2024-02-29', '-2.25', '中 文', 'Manual', '9'],
    ['002', '=SUM(A1:A2)', 'false', '2024-02-29T11:22:33.000Z', '', '', '', ''],
  ])
})

test('xlsx requires a choice when several sheets are visible and never exposes hidden sheets, rows or columns', async () => {
  const bytes = await workbook((first, book) => {
    first.addRows([['Code'], ['first']])
    book.addWorksheet('Private', { state: 'hidden' }).addRow(['private-value'])
    const selected = book.addWorksheet('Selected')
    selected.addRows([['A', 'Hidden', 'C'], ['1', 'secret', '3'], ['hidden-row']])
    selected.getColumn(2).hidden = true
    selected.getRow(3).hidden = true
    book.addWorksheet('Work', { state: 'veryHidden' })
  })
  assert.deepEqual(await readExcel(bytes), { sheets: ['Inventory', 'Selected'], sheet: 0 })
  const { table } = await readExcel(bytes, 1)
  assert.deepEqual(table.snapshot(), { headers: ['A', 'C'], rows: [['1', '3']], pageNumbers: [1] })
  for (const index of [2, -1, 0.5, NaN]) await fails(readExcel(bytes, index), 'sheet')
})

test('xlsx uses the workbook date epoch and supports string cells without a shared dictionary', async () => {
  const bytes = await workbook((sheet, book) => {
    book.properties.date1904 = true
    sheet.addRows([['Date', 'Code'], [new Date('2025-01-01T00:00:00Z'), '0001']])
  }, { useSharedStrings: false })
  assert.deepEqual((await readExcel(bytes)).table.snapshot().rows, [['2025-01-01', '0001']])
})

test('xlsx rejects uncached formulas, empty data, malformed archives and oversized sparse coordinates', async () => {
  await fails(readExcel(await workbook(sheet => sheet.addRows([['Qty'], [{ formula: 'SUM(B2:C2)' }]]))), 'formula')
  await fails(readExcel(await workbook(sheet => sheet.addRow(['Header']))), 'empty')
  await fails(readExcel(Buffer.from('Not a workbook')), 'invalid')
  for (const ref of ['A5001', 'DY2']) {
    const bytes = await workbook(sheet => {
      sheet.addRow(['Header'])
      sheet.getCell(ref).value = 'outside'
    })
    await fails(readExcel(bytes), 'limit')
  }
})

test('xlsx checks the archive expansion budget and caps repeated shared-string materialization', async () => {
  const bytes = await workbook(sheet => {
    sheet.addRow(['Text'])
    for (let i = 0; i < 20; i++) sheet.addRow(['x'.repeat(30000)])
  })
  await fails(readExcel(bytes), 'limit')
  const inflated = await workbook(sheet => sheet.addRows([['Code'], ['private']]))
  let index = inflated.indexOf(Buffer.from('PK\x01\x02'))
  while (index >= 0 && inflated.readUInt16LE(index + 10) !== 8)
    index = inflated.indexOf(Buffer.from('PK\x01\x02'), index + 4)
  assert(index >= 0)
  inflated.writeUInt32LE(25 * 1024 * 1024, index + 24)
  await fails(readExcel(inflated), 'limit')
})

test('xlsx rejects encrypted containers, macro parts and corrupt workbook XML checksums', async () => {
  await fails(readExcel(Buffer.from('d0cf11e0a1b11ae1', 'hex')), 'unsupported')
  const bytes = await workbook(sheet => sheet.addRows([['Title'], ['Private']]))
  const path = bytes.lastIndexOf('xl/workbook.xml')
  assert(path > 0)
  const macro = Buffer.from(bytes)
  macro.write('vbaProject', path)
  await fails(readExcel(macro), 'unsupported')
  const corrupt = Buffer.from(bytes)
  const entry = bytes.lastIndexOf(Buffer.from('PK\x01\x02'), path)
  assert(entry > 0)
  corrupt[entry + 16] ^= 1
  await fails(readExcel(corrupt), 'invalid')
})
