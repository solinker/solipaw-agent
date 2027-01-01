import { modelScope } from '../ai/scope'
import { os, type CoreServices } from './base'
import { business } from './errors'

function owner(context: CoreServices, input: { scope: string; id: string }) {
  return business(async () => {
    const scope = await modelScope(context)
    if (scope !== input.scope) throw new Error('窗口已切换工作空间，请重新打开对话。')
    return { scope, id: input.id, port: context.portSignal }
  })
}

const api = os.external
export const externalRouter = api.router({
  connect: api.connect.handler(async function* ({ input, context, signal }) {
    yield* context.external.connect(await owner(context, input), input.profileId, signal)
  }),
  control: api.control.handler(async ({ input, context }) => {
    const { port } = await owner(context, input)
    return { ok: context.external.control(input, port) }
  }),
  stop: api.stop.handler(async ({ input, context }) => ({ ok: context.external.stop(await owner(context, input)) })),
})
