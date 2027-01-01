import { ModelRequestError } from '../ai/providers'
import { modelScope } from '../ai/scope'
import { os, type CoreServices } from './base'
import { business } from './errors'

const stale = () => new ModelRequestError('窗口已切换工作空间，请重新打开模型设置。')

// A renderer can echo the active scope but can never choose whose credentials to use.
function inScope<T>(context: CoreServices, input: { scope: string } | undefined, run: (scope: string) => T | Promise<T>) {
  return business(async () => {
    const scope = await modelScope(context)
    if (input && input.scope !== scope) throw stale()
    try {
      return await run(scope)
    } catch (error) {
      if (error instanceof ModelRequestError) throw error
      throw new ModelRequestError('模型服务配置无效，请检查输入。')
    }
  })
}

function probe<T>(context: CoreServices, input: { scope: string }, signal: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>) {
  return inScope(context, input, async scope => {
    const lifetime = AbortSignal.any([signal, context.portSignal].filter((s): s is AbortSignal => !!s))
    const result = await run(lifetime)
    if (scope !== await modelScope(context)) throw stale()
    return result
  })
}

const api = os.models
export const modelsRouter = api.router({
  capabilities: api.capabilities.handler(({ context, input }) => inScope(context, input, scope => context.models.capabilities(scope))),
  authorizeOpenRouter: api.authorizeOpenRouter.handler(({ context, input, signal }) =>
    inScope(context, input, async scope => {
      const lifetime = AbortSignal.any([signal, context.portSignal].filter((s): s is AbortSignal => !!s))
      const ticket = await context.models.authorizeOpenRouter(scope, lifetime)
      if (scope !== await modelScope(context) || lifetime.aborted) {
        context.models.discardAuthorization(scope, ticket.authorization)
        throw stale()
      }
      return ticket
    })),
  discardAuthorization: api.discardAuthorization.handler(({ context, input }) =>
    inScope(context, input, scope => context.models.discardAuthorization(scope, input.authorization))),
  directory: api.directory.handler(({ context }) => context.providerDirectory.current()),
  refreshDirectory: api.refreshDirectory.handler(({ context, input }) => context.providerDirectory.refresh(input.force)),
  list: api.list.handler(({ context }) => inScope(context, undefined, scope => context.models.list(scope))),
  save: api.save.handler(({ context, input }) => inScope(context, input, () => context.models.save(input))),
  remove: api.remove.handler(({ context, input }) => inScope(context, input, () => context.models.remove(input))),
  setDefault: api.setDefault.handler(({ context, input }) => inScope(context, input, () => context.models.setDefault(input))),
  discover: api.discover.handler(({ context, input, signal }) =>
    probe(context, input, signal, lifetime => context.models.discover(input, lifetime))),
  test: api.test.handler(({ context, input, signal }) =>
    probe(context, input, signal, lifetime => context.models.test(input, lifetime))),
})
