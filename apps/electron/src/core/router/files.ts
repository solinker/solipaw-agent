import { filePluginId, type FileInput } from '@solipaw/api/desktop'
import { LocalChats } from '../ai/conversations'
import { modelScope } from '../ai/scope'
import { os, type CoreServices } from './base'
import { business } from './errors'

async function check(context: CoreServices, scope: string, revision?: number) {
  if (await modelScope(context) !== scope) throw new Error('窗口已切换工作空间，请重新打开对话。')
  context.portSignal?.throwIfAborted()
  if (!context.datasets.allowed(scope, filePluginId) ||
      (revision !== undefined && revision !== context.plugins.list(scope).revision))
    throw new Error('文件权限已变更，请重新选择文件。')
}

function parse(context: CoreServices, input: FileInput, signal?: AbortSignal) {
  return context.files.read(input, async () => {
    await check(context, input.scope, input.revision)
    signal?.throwIfAborted()
  })
}

function owned(context: CoreServices, input: { scope: string; id: string; datasetId: string }) {
  return !!new LocalChats(context.keyValues, input.scope).get(input.id) &&
    context.datasets.metadata(input, input.datasetId)?.pluginId === filePluginId
}

export const fileHandlers = {
  previewFile: os.chat.previewFile.handler(({ context, input, signal }) => business(async () => {
    const { sheets, sheet, table } = await parse(context, input, signal)
    if (!table) return { sheets, sheet }
    const { headers, rows } = table.snapshot()
    return { sheets, sheet, table: { headers, rows } }
  })),
  importFile: os.chat.importFile.handler(({ context, input, signal }) => business(async () => {
    const { table } = await parse(context, input, signal)
    if (!table) throw new Error('请选择有效的工作表。')
    const { scope, groupId, profileId, browserTarget, message } = input
    const chats = new LocalChats(context.keyValues, scope)
    if (input.id && !chats.get(input.id)) throw new Error('对话不存在或已删除。')
    if (input.id && context.chatRuns.current(scope, input.id)) throw new Error('当前对话正在生成回复，请稍后再导入。')
    // Never spread the RPC input into a draft. No bytes, file names or sheet names go to SQLite.
    return context.keyValues.transaction(() => {
      const id = input.id ?? chats.createDraft({ groupId, profileId, browserTarget, message }, input.format.toUpperCase())
      const index = chats.list()
      const source = context.files.publisher.publish({ scope, id }, table)
      return { id, index, source }
    })
  })),
  fileSources: os.chat.fileSources.handler(({ context, input }) => business(async () => {
    await check(context, input.scope)
    if (!new LocalChats(context.keyValues, input.scope).get(input.id)) return []
    return context.datasets.list(input).filter(source => source.pluginId === filePluginId)
  })),
  fileTable: os.chat.fileTable.handler(({ context, input }) => business(async () => {
    await check(context, input.scope)
    if (!owned(context, input)) return null
    const table = context.datasets.read(input, input.datasetId)
    return table && { headers: table.headers, rows: table.rows }
  })),
  discardFile: os.chat.discardFile.handler(({ context, input }) => business(async () => {
    await check(context, input.scope)
    return { removed: owned(context, input) && context.datasets.discard(input, input.datasetId) }
  })),
}
