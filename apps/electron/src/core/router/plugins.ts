import { modelScope } from '../ai/scope'
import { os } from './base'
import { business } from './errors'

const api = os.plugins
export const pluginsRouter = api.router({
  list: api.list.handler(({ context }) => business(async () => context.plugins.list(await modelScope(context)))),
  change: api.change.handler(({ context, input }) => business(async () => {
    if (input.scope !== await modelScope(context)) throw new Error('工作空间已切换，请重新打开插件中心。')
    return context.plugins.change(input)
  })),
})
