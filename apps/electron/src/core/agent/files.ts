import { fileMaxBytes, type FileInput } from '@solipaw/api/desktop'
import { FileImportError, FileToolsPlugin, type FileImportCode } from '@solipaw/file-tools'
import type { DatasetRegistry } from './dataset-registry'

const messages: Record<FileImportCode, string> = {
  invalid: '文件格式或表格结构无效。',
  limit: '文件或表格超出容量限制。',
  empty: '文件没有可导入的数据。',
  encoding: '请使用 UTF-8 编码的文本文件。',
  unsupported: '不支持此文件内容。',
  sheet: '请选择有效的工作表。',
  formula: '公式缺少缓存结果，请先在 Excel 中重新计算并保存。',
}

/** Local RPC deals only in the selection's bytes. Never resolve a client-provided path. */
export class FileImports {
  readonly plugin = new FileToolsPlugin()
  readonly publisher: ReturnType<DatasetRegistry['registerLocal']>
  private epoch = 0

  constructor(registry: DatasetRegistry) {
    this.publisher = registry.registerLocal(this.plugin.manifest.id, 'read')
  }

  reset() { this.epoch++ }

  async read({ content, format, sheet }: FileInput, check: () => Promise<void>) {
    const started = this.epoch
    await check()
    const bytes = Buffer.from(content, 'base64')
    if (bytes.length > fileMaxBytes) throw new Error(messages.limit)
    if (!bytes.length || bytes.toString('base64') !== content) throw new Error(messages.invalid)
    const result = await this.plugin.parse(bytes, format, sheet).catch(error => {
      throw new Error(error instanceof FileImportError ? messages[error.code] : messages.invalid)
    })
    await check()
    if (this.epoch !== started) throw new Error('文件权限已变更，请重新选择文件。')
    return result
  }
}
