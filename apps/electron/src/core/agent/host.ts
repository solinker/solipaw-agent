import type { AgentPlugin, PluginPolicy } from '@solipaw/agent-core'
import type { ChatEvent, ChatMessage, ChatSend } from '@solipaw/api/desktop'
import type { KeyValueRepository } from '../storage/repositories'
import { AgentPlugins, type BuiltInPlugin } from './plugins'

// Only typed progress can cross the desktop bridge. Tool output and live grants stay in Core.
type Progress = Extract<ChatEvent, { progress: unknown }>
export type TurnBinding = {
  plugin: AgentPlugin<Progress>
  control?(input: unknown): boolean
  save?(): boolean
}

export interface ChatPlugin extends BuiltInPlugin {
  /** Optional turn-level consent, checked before writing the question or contacting a model. */
  include?(input: ChatSend, enabled: boolean): boolean
  requiresTools?: boolean
  /** The host rejects unknown tools. A null permission explicitly declares a permission-free tool. */
  permission(tool: string): string | null | undefined
  recover?(input: ChatSend, last: ChatMessage | undefined, enabled: boolean): void
  create(context: {
    input: ChatSend
    thread: string
    reply: ChatMessage
    cancel(): void
    checkpoint(): void
  }): TurnBinding
  forget?(scope: string, thread: string): void
  reset?(): void
}

export class AgentHost {
  readonly catalog: AgentPlugins

  readonly plugins: readonly ChatPlugin[]

  constructor(values: KeyValueRepository, plugins: readonly (ChatPlugin | BuiltInPlugin)[], changed?: (scope: string, id: string) => void) {
    this.catalog = new AgentPlugins(values, plugins, changed)
    // Local producers share the permission catalog but never enter Pi's tool registry.
    this.plugins = plugins.filter((plugin): plugin is ChatPlugin => 'create' in plugin)
  }

  select(input: ChatSend, last?: ChatMessage) {
    if (input.retry) return []
    const enabled = (p: ChatPlugin) => this.catalog.enabled(input.scope, p.manifest.id)
    if (!input.recover) return this.plugins.filter(plugin => {
      const granted = enabled(plugin)
      const selected = plugin.include?.(input, granted) ?? true
      return granted && selected
    })
    // The desktop recovery action currently has a single owner. Never offer unrelated tools.
    const candidates = this.plugins.filter(p => p.recover &&
      (!last?.pluginIds || last.pluginIds.includes(p.manifest.id)))
    if (candidates.length !== 1) throw new Error('当前任务不支持核对。')
    const owner = candidates[0]
    const permitted = enabled(owner)
    owner.recover!(input, last, permitted)
    if (!permitted) throw new Error('当前插件已停用。')
    return candidates
  }

  policy(scope: string, selected: readonly ChatPlugin[], opening: (id: string) => void): PluginPolicy {
    const definitions = new Map(selected.map(p => [p.manifest.id, p]))
    return {
      opening,
      allowed: (id, name) => {
        const plugin = definitions.get(id)
        if (!plugin) return false
        const permission = plugin.permission(name)
        return permission === null ? this.catalog.enabled(scope, id) : this.catalog.allowed(scope, id, permission)
      },
    }
  }
}
