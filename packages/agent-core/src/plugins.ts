import type { AgentTool } from '@earendil-works/pi-agent-core'

/** Declarations are inert. Pi validates these arguments before we acquire a resource. */
export type EntryTool = Pick<AgentTool, 'name' | 'label' | 'description' | 'parameters'>

interface Activation {
  instructions?: string
  tools: readonly AgentTool[]
}

/** One instance per user turn. Only trusted, explicitly supplied plugins run in-process. */
export interface AgentPlugin<Progress = never> {
  readonly id: string
  readonly entryInstructions?: string
  readonly feedback?: { blocked: string; openingFailed: string; unavailable: string }
  entryTools(): Promise<readonly EntryTool[]>
  open(signal: AbortSignal, publish: (progress: Progress) => void, capabilities: { vision: boolean }): Promise<Activation>
  /** A mandatory verifier also guards replies that made no tool calls. */
  readonly requiresVerification?: boolean
  /** Only after explicit approval for this turn. Extensions do not stack. */
  readonly extendedBudget?: boolean
  beforeRequest?(remaining: number): Promise<void>
  instructions?(remaining: number): string
  compact?<T>(messages: T[], contextWindow: number, maxOutput: number, remaining: number): T[]
  available?(name: string): boolean
  beforeTool?(name: string): Promise<boolean>
  verifyFinal?(): Promise<void>
  /** Also called on inactive instances and partial activation. */
  close?(): Promise<void>
}

/** The host policy is an upper bound. A plugin can narrow the set further as its state changes. */
export interface PluginPolicy {
  allowed(pluginId: string, tool: string): boolean
  opening?(pluginId: string): void
}

type Slot<P> = {
  policy?: PluginPolicy
  plugin: AgentPlugin<P>
  entries: readonly EntryTool[]
  active?: Activation
}

function available<P>(slot: Slot<P>, name: string) {
  return (slot.policy?.allowed(slot.plugin.id, name) ?? true) && (slot.plugin.available?.(name) ?? true)
}

/** A name is bound to a single plugin for the entire turn, even when temporarily hidden. */
export class TurnRegistry<P> {
  private readonly slots: Slot<P>[] = []
  private readonly owners = new Map<string, Slot<P>>()

  private claim(slot: Slot<P>, tools: readonly EntryTool[]) {
    const seen = new Set<string>()
    for (const { name } of tools) {
      const owner = this.owners.get(name)
      if (!name || seen.has(name) || (owner && owner !== slot)) throw new Error('Duplicate or empty tool name: ' + name)
      seen.add(name)
      this.owners.set(name, slot)
    }
  }

  async register(plugins: readonly AgentPlugin<P>[], policy?: PluginPolicy) {
    for (const plugin of plugins) {
      if (!plugin.id || this.slots.some(slot => slot.plugin.id === plugin.id)) throw new Error('Duplicate or empty plugin id: ' + plugin.id)
      if (plugin.requiresVerification && !plugin.verifyFinal) throw new Error('A required verifier is missing: ' + plugin.id)
      // Strip executable hooks from an entry even if a plugin supplies a full AgentTool.
      const entries = (await plugin.entryTools()).map(({ name, label, description, parameters }) =>
        ({ name, label, description, parameters }))
      const slot = { plugin, entries, policy }
      this.claim(slot, slot.entries)
      this.slots.push(slot)
    }
  }

  get extended() { return this.slots.some(slot => slot.active && slot.plugin.extendedBudget) }
  get verifiedReply() { return this.slots.some(slot => slot.active || slot.plugin.requiresVerification) }

  async verify() {
    for (const { active, plugin } of this.slots)
      if (active || plugin.requiresVerification) await plugin.verifyFinal?.()
  }

  async prepare(remaining: number) {
    for (const { active, plugin } of this.slots)
      if (active) await plugin.beforeRequest?.(remaining)
  }

  compact<T>(messages: T[], contextWindow: number, maxOutput: number, remaining: number) {
    for (const { active, plugin } of this.slots)
      if (active && plugin.compact) messages = plugin.compact(messages, contextWindow, maxOutput, remaining)
    return messages
  }

  // Give Pi the same executable set and declarations. A hidden call cannot lazily
  // acquire another plugin by guessing a name not shown in this request.
  request(systemPrompt: string, remaining: number) {
    const tools: AgentTool[] = []
    const instructions = [systemPrompt]
    for (const slot of this.slots) {
      const { active, plugin } = slot
      const declared = (active?.tools ?? slot.entries).filter(tool => available(slot, tool.name))
      const guidance = active ? plugin.instructions?.(remaining) ?? active.instructions : plugin.entryInstructions
      if (guidance && (active || declared.length || plugin.requiresVerification)) instructions.push(guidance)
      for (const declaration of declared) {
        const { name } = declaration
        tools.push({
          ...declaration, replay: 'never', executionMode: 'sequential',
          execute(id, args, signal, update) {
            signal?.throwIfAborted()
            const tool = slot.active?.tools.find(item => item.name === name)
            if (!tool || !available(slot, name)) throw new Error(plugin.feedback?.unavailable ?? 'Tool unavailable.')
            return tool.execute(id, args, signal, update)
          },
        })
      }
    }
    return { tools, prompt: instructions.filter(Boolean).join('\n\n') }
  }

  feedback(name: string) { return this.owners.get(name)?.plugin.feedback }

  async authorize(name: string, signal: AbortSignal, publish: (event: P) => void, vision: boolean, remaining: number) {
    const slot = this.owners.get(name)
    if (!slot || !available(slot, name)) return false
    signal.throwIfAborted()
    if (!slot.active) {
      slot.policy?.opening?.(slot.plugin.id)
      signal.throwIfAborted()
      const active = await slot.plugin.open(signal, publish, { vision })
      signal.throwIfAborted()
      const tools = active.tools.slice()
      this.claim(slot, tools)
      if (!tools.some(tool => tool.name === name)) throw new Error('Missing activated entry tool: ' + name)
      slot.active = { instructions: active.instructions, tools }
      await slot.plugin.beforeRequest?.(remaining)
    }
    signal.throwIfAborted()
    return available(slot, name) && (await slot.plugin.beforeTool?.(name) ?? true)
  }
}
