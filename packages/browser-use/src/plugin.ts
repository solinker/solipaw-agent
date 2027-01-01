import type { AgentTool } from '@earendil-works/pi-agent-core'
import { createBrowserTools, type BrowserToolHost } from './actions.js'
import { BrowserTaskState, compactBrowserContext } from './context/state.js'
import { browserFeedback, browserInstructions, entryInstructions, verificationFailed, verificationMessage } from './prompts.js'
import { collectTool, browserTools, browserToolPermission, isBase, isEntry, isQuery, isVisual, navigateTool, registry, snapshotTool } from './tools/registry.js'

export const browserManifest = Object.freeze({
  format: 1, id: 'solipaw.browser', author: 'SoliPaw', version: '0.3.0',
  name: 'Pi 浏览器助手', description: '在选定的浏览器标签页中读取网页、打开链接、操作元素，支持暂停和人工接管。',
  notice: '普通对话首次打开网页可直接执行。读取页面、后续导航和操作需确认。获准读取的内容会发送给当前模型或已连接的外部 Agent。',
  capabilities: [
    { id: 'read', required: true, name: '读取网页', description: '读取页面快照或等待文字出现。快照可能含有敏感信息。' },
    { id: 'navigate', required: false, name: '打开网页', description: '在选定的标签页中打开 HTTP 或 HTTPS 地址。' },
    { id: 'interact', required: false, name: '操作页面', description: '点击、悬停、填写、选择和滚动。' },
    { id: 'ocr', required: false, name: '本机识别图片文字', description: '仅在对话中逐次确认。使用随包中英文语言包在本机识别选定图片或画布，模型只收到识别文字和置信度。识别会占用本机内存，结果可能有误。' },
    { id: 'screenshot', required: false, name: '发送局部截图', description: '仅在对话中逐次确认。将选定图片或画布的可见区域发送给支持视觉的模型，可能包含隐私信息并产生模型费用。' },
  ],
} as const)

// A write and its verification are separate grants. Queries only operate on the approved index.
function withVerification(actions: ReturnType<typeof createBrowserTools>, state: BrowserTaskState) {
  const { tools } = actions
  const snapshot = tools.find(tool => tool.name === snapshotTool)!
  return tools.map((tool): AgentTool => tool === snapshot || tool.name === collectTool || isQuery(tool.name) || isVisual(tool.name) ? tool : {
    ...tool,
    async execute(id, params, signal, update) {
      const verify = actions.scopedVerification(tool.name)
      try {
        await tool.execute(id, params, signal, update)
        signal?.throwIfAborted()
      } catch (error) {
        state.uncertain()
        throw error
      }
      try {
        const observation = await verify(signal)
        return {
          content: [{ type: 'text', text: verificationMessage(tool.name) + '\n' + state.feedback }, ...observation.content],
          details: undefined,
        }
      } catch {
        state.uncertain()
        throw new Error(verificationFailed)
      }
    },
  })
}

export interface BrowserUseOptions {
  readOnly?: boolean
  /** Opt in for local chat only. Existing workflows and external protocols retain the eight base tools. */
  extended?: boolean
  /** Re-evaluated for each declaration and each dispatch. The host still authorizes every operation. */
  allowed?(name: string): boolean
}

/** One turn, one borrowed page. The host owns selection, approvals, cancellation and the page lock. */
export class BrowserUseSession {
  readonly feedback = browserFeedback
  private readonly state = new BrowserTaskState()
  private actions?: ReturnType<typeof createBrowserTools>
  private page?: BrowserToolHost['page']
  private initial = true
  private vision = false
  private closing?: Promise<void>

  constructor(private readonly options: BrowserUseOptions = {}) {}

  get requiresVerification() { return !!this.options.readOnly }
  get entryInstructions() { return entryInstructions(this.requiresVerification) }
  get observed() { return this.actions?.observed ?? false }
  get pagesObserved() { return this.actions?.pages.count ?? 0 }
  get checkpoint() { return this.state.checkpoint }

  compact<T>(messages: T[], maxChars: number) {
    return compactBrowserContext(messages, maxChars, this.observed && this.permitted('browser_screenshot'), this.actions?.pages)
  }

  instructions(remaining?: number) {
    const snapshot = this.observed ? this.actions?.snapshot : undefined
    return browserInstructions({
      tools: this.actions?.tools.filter(tool => this.available(tool.name)).map(tool => tool.name),
      origin: snapshot !== undefined && this.page ? URL.parse(this.page.url())?.origin : undefined,
      snapshot, multiPage: this.pagesObserved > 1, recovery: this.state.recovering, readOnly: this.options.readOnly, lastTool: this.actions?.lastTool, remaining,
    })
  }

  private permitted(name: string) {
    const permission = browserToolPermission(name)
    if (this.closing || !permission || (this.options.readOnly && (permission !== 'read' || !isBase(name)))) return false
    if (!this.options.extended && !isBase(name)) return false
    if (isVisual(name) && (!this.options.allowed || (permission === 'screenshot' && !this.vision))) return false
    const allowed = this.options.allowed
    return !allowed || (allowed(snapshotTool) && (name === snapshotTool || allowed(name)))
  }

  available(name: string) {
    if (this.actions?.collected || !this.permitted(name)) return false
    if (name === collectTool) return this.observed && !!this.actions?.canCollect
    if (!this.page) return isEntry(name)
    if (this.page.isClosed()) return false
    if (this.page.url() === 'about:blank') return name === navigateTool
    if (isVisual(name)) return this.observed && !!this.actions?.hasVisualTargets
    return name === snapshotTool || this.observed || (this.initial && name === navigateTool)
  }

  async entryTools() {
    return (await browserTools()).filter(tool => isEntry(tool.name) && this.permitted(tool.name))
  }

  async activate(host: BrowserToolHost, capabilities: { vision?: boolean } = {}) {
    const definitions = await registry(this.options.extended && !this.options.readOnly)
    if (this.closing || this.actions) throw new Error('浏览器会话已关闭或已绑定页面。')
    if (!this.permitted(snapshotTool)) throw new Error('无权读取当前页面。')
    this.vision = capabilities.vision === true
    this.page = host.page
    this.actions = createBrowserTools({
      context: host.context, page: host.page,
      beforeDispatch: () => host.beforeDispatch?.(),
      collect: host.collect && ((plan, run) => {
        if (!this.available(collectTool) || (plan.first && (!this.permitted(navigateTool) || !this.permitted('browser_click'))))
          throw new Error('当前页面未获采集授权。')
        return host.collect!(plan, run)
      }),
      run: async (action, perform, signal) => {
        if (!this.available(action.name)) throw new Error('当前浏览器操作不可用。')
        const result = await host.run(action, allowPageTurn => {
          signal?.throwIfAborted()
          if (!this.available(action.name)) throw new Error('当前浏览器操作不可用。')
          this.initial = false
          if (allowPageTurn && (!action.pagination || !this.permitted(navigateTool))) throw new Error('无权自动翻页。')
          return perform(allowPageTurn)
        }, signal)
        signal?.throwIfAborted()
        if (!this.permitted(action.name) || (isVisual(action.name) && !this.observed)) {
          this.invalidate()
          throw new Error('当前浏览器操作不可用。')
        }
        return result
      },
    }, definitions.filter(tool => this.permitted(tool.declaration.name) && (tool.declaration.name !== collectTool || host.collect)), this.state, !!this.options.extended && !this.options.readOnly, !!(this.options.extended || this.options.readOnly))
    const tools = withVerification(this.actions, this.state)
    return {
      instructions: this.instructions(), tools,
      register(pi: { registerTool(tool: AgentTool): void }) {
        for (const tool of tools) pi.registerTool(tool)
      },
    }
  }

  async fresh() {
    return this.observed && !!await this.actions?.fresh() && this.observed
  }

  expire() {
    this.initial = false
    this.actions?.invalidate()
  }

  invalidate() {
    this.state.invalidate()
    this.expire()
  }

  close() {
    return this.closing ??= this.actions?.close() ?? Promise.resolve()
  }
}
