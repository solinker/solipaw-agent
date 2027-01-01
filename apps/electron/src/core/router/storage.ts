import { os } from './base'
import { business } from './errors'

export const storageRouter = os.storage.router({
  conflicts: os.storage.conflicts.handler(({ context }) => business(() => context.workspace.local ? [] : context.conflicts.list())),
  resolve: os.storage.resolve.handler(({ context, input }) => business(() => {
    if (context.workspace.local) throw new Error('本地配置没有同步冲突')
    return context.conflicts.resolve(input)
  })),
  overview: os.storage.overview.handler(({ context, input }) => business(() => context.workspace.active.storage.overview(input.area))),
  clear: os.storage.clear.handler(({ context, input }) => business(() => context.workspace.active.storage.clear(input))),
})
