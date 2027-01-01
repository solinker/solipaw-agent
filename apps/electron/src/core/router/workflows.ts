import { modelScope } from '../ai/scope'
import { os, type CoreServices } from './base'
import { business } from './errors'

function scoped<T>(context: CoreServices, expected: string | undefined, work: (scope: string) => T) {
  return business(async () => {
    const scope = await modelScope(context)
    if (expected && expected !== scope) throw new Error('窗口已切换工作空间，请重新打开工作流。')
    return work(scope)
  })
}

const api = os.workflows
export const workflowsRouter = api.router({
  list: api.list.handler(({ context }) => scoped(context, undefined, scope => context.workflows.list(scope))),
  hasRecording: api.hasRecording.handler(({ context, input }) =>
    scoped(context, input.scope, scope => context.workflows.hasRecording(scope, input.thread))),
  preview: api.preview.handler(({ context, input }) =>
    scoped(context, input.scope, () => context.workflows.preview(input.json))),
  exportScript: api.exportScript.handler(({ context, input }) =>
    scoped(context, input.scope, scope => context.workflows.exportScript(scope, input))),
  change: api.change.handler(({ context, input }) =>
    scoped(context, input.scope, scope => context.workflows.change(scope, input.command))),
  run: api.run.handler(async function* ({ context, input, signal }) {
    const lifetime = AbortSignal.any([signal, context.portSignal].filter((s): s is AbortSignal => !!s))
    yield* await scoped(context, input.scope, () => context.workflows.run(input, lifetime))
  }),
  control: api.control.handler(({ context, input }) =>
    scoped(context, input.scope, () => ({ ok: context.workflows.control(input) }))),
})
