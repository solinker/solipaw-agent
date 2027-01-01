import { MAX_FINGERPRINT_LABELS, MAX_FINGERPRINT_TAGS } from '@solipaw/api'
import { parseCsv } from './profile-import-csv'

/** 仅传递预览列，不把原行、来源 ID、表头或文件名存入 React 状态。 */
export type ImportRow = { name: string; tags: string[] }
export type ImportPreview = { rows: ImportRow[]; ignoredColumns: number }
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024
export const MAX_IMPORT_ROWS = 1000
const MAX_COLUMNS = 128
const tooLarge = '文件最多 2 MB，最多 1000 行、128 列，请拆分后再试。'
const unreadable = '无法读取表格，请使用 UTF-8 CSV、TSV 或未加密的 XLSX 文件。'
const nameColumns = new Set(['名称', '环境名称', '配置名称', '窗口名称', '浏览器名称', 'name', 'profilename', 'browsername', 'browserprofilename'])
const groupColumns = new Set(['分组', '分组名称', '分组名', '文件夹', 'group', 'groupname', 'folder', 'folders', 'foldername'])
const tagColumns = new Set(['标签', '标签名称', 'tag', 'tags', 'label', 'labels'])
const header = (value: string) => value.toLowerCase().replace(/[\s_-]/g, '')
const splitTags = (field: string) => field.split(/[,，、;；|]/).map((tag) => tag.trim()).filter(Boolean)

function project(headers: string[]) {
  if (headers.length > MAX_COLUMNS) throw new Error(tooLarge)
  const keys = headers.map(header)
  const names = keys.flatMap((key, index) => nameColumns.has(key) ? [index] : [])
  if (names.length !== 1) throw new Error('需要且只能有一个名称列，例如「名称」或「Profile Name」。')
  const groups = keys.flatMap((key, index) => groupColumns.has(key) ? [index] : [])
  const tags = keys.flatMap((key, index) => tagColumns.has(key) ? [index] : [])
  return {
    ignoredColumns: keys.length - names.length - groups.length - tags.length,
    read: (at: (column: number) => string): ImportRow => ({
      name: at(names[0]!).trim(),
      tags: [...new Set([...groups.map((index) => at(index).trim()).filter(Boolean), ...tags.flatMap((index) => splitTags(at(index)))])],
    }),
  }
}

export function readProfileText(text: string, tsv = false): ImportPreview {
  if (text.length > MAX_IMPORT_BYTES || new TextEncoder().encode(text).length > MAX_IMPORT_BYTES) throw new Error(tooLarge)
  // Excel 选区按制表符分列。带换行或引号的复杂单元格请直接选工作簿。
  if (tsv && text.includes('"')) throw new Error('选区中有引号，请直接选择 XLSX 文件。')
  const [headers = [], ...data] = tsv
    ? text.split(/\r\n?|\n/).filter(Boolean).map((line) => line.split('\t'))
    : parseCsv(text)
  if (data.length > MAX_IMPORT_ROWS) throw new Error(tooLarge)
  const { read, ignoredColumns } = project(headers)
  const rows = data.map((fields) => {
    // 拒绝错位列，避免把别的列当作名称或标签。
    if (fields.length !== headers.length) throw new Error('表格的列数不一致，请检查分隔符或选择 XLSX 文件。')
    return read((i) => fields[i]!)
  })
  return { rows, ignoredColumns }
}

async function readWorkbook(bytes: ArrayBuffer): Promise<ImportPreview> {
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()
  try {
    await book.xlsx.load(bytes, { ignoreNodes: ['mergeCells', 'drawing', 'conditionalFormatting', 'dataValidations'] })
  } catch {
    throw new Error(unreadable)
  }
  const sheet = book.worksheets.find((item) => item.state === 'visible')
  if (!sheet) throw new Error(unreadable)
  if (sheet.rowCount > MAX_IMPORT_ROWS + 1 || sheet.columnCount > MAX_COLUMNS) throw new Error(tooLarge)
  const cell = (row: number, column: number) => {
    if (sheet.getColumn(column + 1).hidden) return ''
    const { value } = sheet.getCell(row, column + 1)
    if (value === null || value === undefined) return ''
    if (typeof value === 'string' || typeof value === 'number') return String(value)
    throw new Error('名称和标签请使用纯文本，不能包含公式或链接。')
  }
  const { read, ignoredColumns } = project(Array.from({ length: sheet.columnCount }, (_, i) => cell(1, i)))
  const rows: ImportRow[] = []
  sheet.eachRow((row, index) => {
    if (index > 1 && !row.hidden) rows.push(read((column) => cell(index, column)))
  })
  return { rows, ignoredColumns }
}

export async function readProfileFile(file: File): Promise<ImportPreview> {
  if (file.size > MAX_IMPORT_BYTES) throw new Error(tooLarge)
  const ext = file.name.split('.').pop()?.toLowerCase()
  if (ext !== 'csv' && ext !== 'tsv' && ext !== 'xlsx') throw new Error(unreadable)
  const bytes = await file.arrayBuffer()
  if (ext === 'xlsx') return readWorkbook(bytes)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error(unreadable)
  }
  return readProfileText(text, ext === 'tsv')
}

export const normalizedName = (name: string) => name.trim().normalize('NFKC').toLowerCase()
const invalidText = (text: string) => /[\p{Cc}\p{Cf}]/u.test(text) || text.startsWith('=')

export function checkImport(rows: readonly ImportRow[], existing: readonly { name: string }[], withTags: boolean) {
  const names = new Set(existing.map((item) => normalizedName(item.name)))
  return rows.map(({ name, tags }) => {
    if (!name || name.length > 100 || invalidText(name)) return '需要 1–100 字的纯文本名称'
    const key = normalizedName(name)
    if (names.has(key)) return '同名跳过'
    if (withTags && (tags.length > MAX_FINGERPRINT_TAGS || tags.some((tag) => tag.length > 30 || invalidText(tag))))
      return '标签超限或无效，可取消导入标签'
    names.add(key)
    return ''
  })
}

export function tooManyTags(rows: readonly ImportRow[], existing: readonly string[]) {
  return new Set([...existing, ...rows.flatMap((row) => row.tags)]).size > MAX_FINGERPRINT_LABELS
}
