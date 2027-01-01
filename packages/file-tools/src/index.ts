import type { TaskTable } from '@solipaw/task-data'
import { FileImportError } from './errors.js'
export { FileImportError, type FileImportCode } from './errors.js'

export const fileManifest = Object.freeze({
  format: 1, id: 'solipaw.file', author: 'SoliPaw', version: '0.1.0',
  name: '文件工具', description: '在本机预览并导入 Excel、CSV 和 JSON 表格。',
  notice: '仅处理你选择的文件。导入不会发送给模型，分析时需另行选择表格。',
  capabilities: [
    { id: 'read', required: true, name: '读取所选文件', description: '读取所选文件的内容，临时保留已导入的表格。' },
  ],
} as const)

export type FileFormat = 'xlsx' | 'csv' | 'json'
export type ParsedFile = { sheets: string[]; sheet: number; table?: TaskTable }

/** A user-operated producer. It accepts bytes only, never paths, URLs or model-supplied actions. */
export class FileToolsPlugin {
  readonly manifest = fileManifest
  readonly enabled = false
  readonly permissions = ['read'] as const

  async parse(bytes: Uint8Array, format: FileFormat, sheet?: number): Promise<ParsedFile> {
    if (!bytes.byteLength) throw new FileImportError('empty')
    if (bytes.byteLength > 4 * 1024 * 1024) throw new FileImportError('limit')
    if (sheet !== undefined && (!Number.isInteger(sheet) || sheet < 0 || sheet >= 128))
      throw new FileImportError('sheet')
    try {
      if (format === 'xlsx') {
        const { readExcel } = await import('./excel.js')
        return await readExcel(bytes, sheet)
      }
      if (format !== 'csv' && format !== 'json') throw new FileImportError('unsupported')
      if (sheet !== undefined && sheet !== 0) throw new FileImportError('sheet')
      const { readText } = await import('./text.js')
      return { sheets: [], sheet: 0, table: readText(bytes, format) }
    } catch (error) {
      // Parser errors may contain untrusted workbook names, cell values or XML.
      if (error instanceof FileImportError) throw error
      throw new FileImportError('invalid')
    }
  }
}
