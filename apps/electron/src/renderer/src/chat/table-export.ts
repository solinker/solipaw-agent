import { taskTableLimits as limits } from '@solipaw/task-data'

/** Consume lazily so a huge table is rejected before materializing it or loading ExcelJS. */
export async function tableWorkbook(rows: Iterable<Iterable<string>>) {
  const data: string[][] = []
  const widths: number[] = []
  let cells = 0
  let characters = 0
  for (const row of rows) {
    if (data.length >= limits.rows) throw new RangeError('Row limit')
    const values: string[] = []
    for (const text of row) {
      characters += text.length
      if (values.length >= limits.columns || ++cells > limits.cells ||
          text.length > limits.cellCharacters || characters > limits.characters)
        throw new RangeError('Cell limit')
      const index = values.length
      widths[index] = Math.max(widths[index] ?? 12, Math.min(48, text.replace(/[^\x20-\x7e]/g, 'XX').length + 4))
      values.push(text)
    }
    data.push(values)
  }
  if (!cells) throw new RangeError('Empty table')
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('Table', { views: [{ state: 'frozen', ySplit: 1 }] })
  widths.forEach((width, index) => {
    const column = sheet.getColumn(index + 1)
    column.width = width
    column.numFmt = '@'
    column.alignment = { vertical: 'middle', wrapText: true }
  })
  // String cell values only. ExcelJS uses separate object types for hyperlinks and formulas.
  for (const values of data) sheet.addRow(values)
  const header = sheet.getRow(1)
  header.height = 24
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF8B432F' } }
  return new Uint8Array(await workbook.xlsx.writeBuffer())
}
