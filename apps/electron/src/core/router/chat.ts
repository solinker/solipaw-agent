import { fileHandlers } from './files'
import { canReadData } from '../agent/data'
import { browserPluginId } from '@solipaw/api/desktop'
import { importChatConnections } from '../browsers/import-chat-connections'
import { LocalChats } from '../ai/conversations'
import { modelScope } from '../ai/scope'
import { os, type CoreServices } from './base'
import { business } from './errors'

function inWorkspace<T>(context: CoreServices, expected: string | undefined, work: (chats: LocalChats) => T | Promise<T>) {
  return business(async () => {
    const scope = await modelScope(context)
    if (expected && expected !== scope) throw new Error('窗口已切换工作空间，请重新打开对话。')
    return work(new LocalChats(context.keyValues, scope))
  })
}

export const chatRouter = os.chat.router({
  ...fileHandlers,
  dataSources: os.chat.dataSources.handler(({ context, input }) => inWorkspace(context, input.scope, chats => {
    if (!canReadData(context.plugins, chats.scope) || !chats.get(input.id)) return []
    return context.datasets.list(input, context.chatRuns.current(chats.scope, input.id)?.reply.id)
  })),
  dataView: os.chat.dataView.handler(({ context, input }) => inWorkspace(context, input.scope, chats => {
    if (!chats.get(input.id) || context.chatRuns.current(chats.scope, input.id)?.reply.id === input.replyId) return null
    return context.dataViews.read(input, context.datasets, context.plugins)
  })),
  discardDataView: os.chat.discardDataView.handler(({ context, input }) => inWorkspace(context, input.scope, chats => ({
    removed: context.chatRuns.current(chats.scope, input.id)?.reply.id !== input.replyId && context.dataViews.discard(input),
  }))),
  taskTableSources: os.chat.taskTableSources.handler(({ context, input }) => inWorkspace(context, input.scope, chats => {
    if (!chats.get(input.id)) return []
    return context.datasets.siblings(input, browserPluginId, context.chatRuns.current(chats.scope, input.id)?.reply.id)
  })),
  taskTable: os.chat.taskTable.handler(({ context, input }) => inWorkspace(context, input.scope, chats => {
    if (!chats.get(input.id) || context.chatRuns.current(chats.scope, input.id)?.reply.id === input.replyId) return null
    const source = context.datasets.current(input, browserPluginId)
    return source ? context.datasets.read(input, source.datasetId, input.unique) : null
  })),
  discardTable: os.chat.discardTable.handler(({ context, input }) => inWorkspace(context, input.scope, chats => {
    if (!chats.get(input.id) || context.chatRuns.current(chats.scope, input.id)?.reply.id === input.replyId) return { removed: false }
    const source = context.datasets.current(input, browserPluginId)
    return { removed: !!source && context.datasets.discard(input, source.datasetId) }
  })),
  browsers: os.chat.browsers.handler(({ context, input }) => inWorkspace(context, input.scope,
    async chats => {
      if (!context.workspace.local) {
        await importChatConnections(context.config.dataDirectory, chats.scope, context.keyValues, context.secrets, context.chatBrowsers)
        if (await modelScope(context) !== chats.scope) throw new Error('窗口已切换工作空间，请重新打开对话。')
      }
      return context.chatBrowsers.choices(chats.scope)
    })),
  browserProfiles: os.chat.browserProfiles.handler(({ context, input, signal }) => inWorkspace(context, input.scope,
    chats => context.chatBrowsers.profiles(chats.scope, input.settings, input.page,
      AbortSignal.any([signal, context.portSignal].filter((s): s is AbortSignal => !!s))))),
  saveBrowser: os.chat.saveBrowser.handler(({ context, input }) => inWorkspace(context, input.scope,
    chats => context.chatBrowsers.save(chats.scope, input.settings))),
  removeBrowser: os.chat.removeBrowser.handler(({ context, input }) => inWorkspace(context, input.scope,
    chats => context.chatBrowsers.remove(chats.scope, input.id))),
  list: os.chat.list.handler(({ context }) => inWorkspace(context, undefined, chats => chats.list())),
  get: os.chat.get.handler(({ context, input }) => inWorkspace(context, input.scope, chats => chats.get(input.id))),
  change: os.chat.change.handler(({ context, input }) => inWorkspace(context, input.scope, chats => {
    const { command } = input
    if (command.action === 'deleteDraft') {
      context.chatRuns.forget(input.scope, command.id)
      context.workflows?.forget(input.scope, command.id)
    }
    return chats.change(command)
  })),
  history: os.chat.history.handler(({ context, input }) => inWorkspace(context, input.scope,
    chats => chats.history(input.id, context.chatRuns.current(input.scope, input.id)?.reply))),
  send: os.chat.send.handler(async function* ({ context, input, signal }) {
    const lifetime = AbortSignal.any([signal, context.portSignal].filter((s): s is AbortSignal => !!s))
    yield* await inWorkspace(context, input.scope, chats => context.chatRuns.start(chats, context.models, input, lifetime))
  }),
  control: os.chat.control.handler(({ context, input }) => inWorkspace(context, input.scope, () => {
    const job = context.chatRuns.current(input.scope, input.id)
    if (!job || job.reply.id !== input.replyId) return { ok: false }
    return { ok: job.bindings.get(browserPluginId)?.control?.(input) ?? false }
  })),
  leave: os.chat.leave.handler(({ context, input }) => inWorkspace(context, input.scope, () => {
    const job = context.chatRuns.current(input.scope, input.id)
    if (job?.reply.id === input.replyId) job.leave()
  })),
  stop: os.chat.stop.handler(({ context, input }) => inWorkspace(context, input.scope, () => {
    const run = context.chatRuns.current(input.scope, input.id)
    run?.cancel()
    return { stopped: !!run }
  })),
})
