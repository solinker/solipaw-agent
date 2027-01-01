import { TableCollection } from './table-collection'
import type { DatasetPublisher } from './dataset-registry'
import { browserControl, chatBrowserKey } from '@solipaw/api/desktop'
import type { BrowserTasks } from './browser-task'
import { browserManifest, browserToolPermission } from '@solipaw/browser-use'
import type { BuiltInPlugin } from './plugins'
import type { ChatPlugin } from './host'

export const browserPlugin: BuiltInPlugin = {
  manifest: browserManifest, enabled: true, permissions: ['read', 'navigate', 'interact'],
}

export function browserChat(tasks: BrowserTasks, publisher: DatasetPublisher): ChatPlugin {
  return {
    ...browserPlugin,
    permission: browserToolPermission,
    forget(scope, thread) { tasks.forget(scope, thread) },
    reset() { tasks.reset() },
    recover(input, last, enabled) {
      if (!enabled) throw new Error('请先在 Agent 插件中启用浏览器插件并授予读取权限。')
      const key = input.profileId ?? chatBrowserKey(input.browserTarget)
      if (!last?.pluginIds?.includes(browserManifest.id) || !['stopped', 'error'].includes(last.status) || last.browserKey !== key)
        throw new Error('只能在原配置中核对中断的浏览器任务。')
    },
    create({ input, thread, reply, checkpoint, cancel }) {
      const owner = { scope: input.scope, id: thread, replyId: reply.id }
      const collection = new TableCollection((table, partial) => {
        if (publisher.allowed(owner.scope)) publisher.publish(owner, table, partial)
        // The next Pi request can start before the renderer consumes the last progress event.
        if (reply.status === 'streaming' && save()) checkpoint()
      })
      const task = tasks.create(input.scope, thread, input.browserTarget ?? input.profileId, cancel, {
        collection, record: true, readOnly: input.recover, recover: input.recover,
        startChat() {
          reply.browserKey = input.profileId ?? chatBrowserKey(input.browserTarget)
          checkpoint()
        },
        beforeDispatch() {
          // A driver may have committed a write before it reports back. Persist pending synchronously.
          save()
          checkpoint()
        },
      })
      function save() {
        if (!reply.pluginIds?.includes(browserManifest.id)) return false
        if (reply.status !== 'streaming') collection.interrupt()
        const next = {
          ...task.plugin.checkpoint,
          ...(task.stale && { stale: true as const }),
          ...(task.automaticPages > 0 && { automaticPages: task.automaticPages }),
        }
        const previous = reply.browserCheckpoint
        const steps = task.completed
        if (reply.collection === collection.stats && previous && previous.stale === next.stale && previous.automaticPages === next.automaticPages &&
            previous.outcome === next.outcome && previous.actions === next.actions &&
            previous.observations === next.observations && previous.blocked === next.blocked &&
            previous.uncertain === next.uncertain && previous.unchanged === next.unchanged &&
            reply.browserSteps?.actions === steps.actions && reply.browserSteps.snapshots === steps.snapshots) return false
        reply.collection = collection.stats
        reply.browserSteps = { ...steps }
        reply.browserCheckpoint = next
        return true
      }
      return {
        plugin: task.plugin, save,
        control(input) {
          const parsed = browserControl.safeParse(input)
          return parsed.success && task.control(parsed.data)
        },
      }
    },
  }
}
