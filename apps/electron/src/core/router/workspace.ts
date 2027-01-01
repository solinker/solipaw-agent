import type { ServerOutputs } from '@solipaw/api'
import { os, type CoreServices } from './base'
import { business } from './errors'

const api = os.workspace
// 静态注册每个过程，oRPC 使用共享契约校验输入和返回值。页面不能指定任意服务端路径。
function read<T>(context: CoreServices, path: string, input: unknown) {
  return business(async () => await context.workspace.call(path, input) as T)
}

export const workspaceRouter = api.router({
  changes: api.changes.handler(({ context, signal }) => context.workspace.changes(signal)),
  location: api.location.handler(({ context }) => business(() => context.workspace.location())),
  select: api.select.handler(({ context, input }) => business(async () => { await context.workspace.select(input.location) })),
  signOut: api.signOut.handler(({ context }) => business(() => context.signOut())),
  fingerprints: {
    options: api.fingerprints.options.handler(({ context, input }) => read<ServerOutputs['fingerprints']['options']>(context, 'fingerprints.options', input)),
    capacity: api.fingerprints.capacity.handler(({ context, input }) => read<ServerOutputs['fingerprints']['capacity']>(context, 'fingerprints.capacity', input)),
    syncDefaults: api.fingerprints.syncDefaults.handler(({ context, input }) => read<ServerOutputs['fingerprints']['syncDefaults']>(context, 'fingerprints.syncDefaults', input)),
    setSyncDefaults: api.fingerprints.setSyncDefaults.handler(({ context, input }) => read<ServerOutputs['fingerprints']['setSyncDefaults']>(context, 'fingerprints.setSyncDefaults', input)),
  },
  fingerprintLabels: {
    list: api.fingerprintLabels.list.handler(({ context, input }) => read<ServerOutputs['fingerprintLabels']['list']>(context, 'fingerprintLabels.list', input)),
    save: api.fingerprintLabels.save.handler(({ context, input }) => read<ServerOutputs['fingerprintLabels']['save']>(context, 'fingerprintLabels.save', input)),
    remove: api.fingerprintLabels.remove.handler(({ context, input }) => read<ServerOutputs['fingerprintLabels']['remove']>(context, 'fingerprintLabels.remove', input)),
    annotations: api.fingerprintLabels.annotations.handler(({ context, input }) => read<ServerOutputs['fingerprintLabels']['annotations']>(context, 'fingerprintLabels.annotations', input)),
    annotate: api.fingerprintLabels.annotate.handler(({ context, input }) => read<ServerOutputs['fingerprintLabels']['annotate']>(context, 'fingerprintLabels.annotate', input)),
  },
  fingerprintLeases: {
    list: api.fingerprintLeases.list.handler(({ context, input }) => read<ServerOutputs['fingerprintLeases']['list']>(context, 'fingerprintLeases.list', input)),
  },
  fingerprintExtensions: {
    list: api.fingerprintExtensions.list.handler(({ context, input }) => read<ServerOutputs['fingerprintExtensions']['list']>(context, 'fingerprintExtensions.list', input)),
    usage: api.fingerprintExtensions.usage.handler(({ context, input }) => read<ServerOutputs['fingerprintExtensions']['usage']>(context, 'fingerprintExtensions.usage', input)),
    remove: api.fingerprintExtensions.remove.handler(({ context, input }) => read<ServerOutputs['fingerprintExtensions']['remove']>(context, 'fingerprintExtensions.remove', input)),
  },
  proxyPool: {
    list: api.proxyPool.list.handler(({ context, input }) => read<ServerOutputs['proxyPool']['list']>(context, 'proxyPool.list', input)),
    save: api.proxyPool.save.handler(({ context, input }) => read<ServerOutputs['proxyPool']['save']>(context, 'proxyPool.save', input)),
    remove: api.proxyPool.remove.handler(({ context, input }) => read<ServerOutputs['proxyPool']['remove']>(context, 'proxyPool.remove', input)),
    move: api.proxyPool.move.handler(({ context, input }) => read<ServerOutputs['proxyPool']['move']>(context, 'proxyPool.move', input)),
    chain: api.proxyPool.chain.handler(({ context, input }) => read<ServerOutputs['proxyPool']['chain']>(context, 'proxyPool.chain', input)),
    import: api.proxyPool.import.handler(({ context, input }) => read<ServerOutputs['proxyPool']['import']>(context, 'proxyPool.import', input)),
    sources: {
      list: api.proxyPool.sources.list.handler(({ context, input }) => read<ServerOutputs['proxyPool']['sources']['list']>(context, 'proxyPool.sources.list', input)),
      save: api.proxyPool.sources.save.handler(({ context, input }) => read<ServerOutputs['proxyPool']['sources']['save']>(context, 'proxyPool.sources.save', input)),
      remove: api.proxyPool.sources.remove.handler(({ context, input }) => read<ServerOutputs['proxyPool']['sources']['remove']>(context, 'proxyPool.sources.remove', input)),
      match: api.proxyPool.sources.match.handler(({ context, input }) => read<ServerOutputs['proxyPool']['sources']['match']>(context, 'proxyPool.sources.match', input)),
      apply: api.proxyPool.sources.apply.handler(({ context, input }) => read<ServerOutputs['proxyPool']['sources']['apply']>(context, 'proxyPool.sources.apply', input)),
    },
  },
})
