import { randomUUID } from 'node:crypto'
import type { Frame, Page } from 'playwright-core'
import { targetKey, type ChatBrowsers } from '../browsers/chat-browsers'
import type { ChatBrowserTarget, BrowserControl, BrowserProgress } from '@solipaw/api/desktop'
import type { TableCollection } from './table-collection'
import { collectTool, type Collect, type CollectionPlan, BrowserAgentPlugin, type BrowserToolHost, isQuery, isVisual, navigateTool, snapshotTool, type BrowserAction, type PaginationStep } from '@solipaw/browser-use'
import type { FingerprintBrowsers } from '../browsers/fingerprint-browsers'
import type { BrowserMirror } from '../browsers/mirror'
import { extraTurns } from '@solipaw/agent-core'
import { PaginationGrant, pageLimit } from './pagination-grant'
import { ModelRequestError } from '../ai/transport'

const busy = () => new ModelRequestError('此浏览器正在由其他任务或用户控制。')
const unavailable = () => new ModelRequestError('绑定的浏览器页面已关闭或工作空间已切换。')

type Step = { name: string; args: Record<string, unknown>; targetLabel?: string; origin?: string }
type Policy = {
  allowed(scope: string, tool: string): boolean
  record(scope: string, thread: string, profileId: string, step: Step): void
}
type TaskOptions = { collection?: TableCollection; startChat?(): void; beforeDispatch?(): void; record?: boolean; readOnly?: boolean; recover?: boolean }

/** A conversation follows the same Page across turns. Multiple tabs never imply multiple grants. */
export class BrowserTasks {
  private readonly owners = new Set<string>()
  private readonly pages = new Map<string, { profile: string; page: WeakRef<Page> }>()
  constructor(
    private readonly browsers: () => FingerprintBrowsers, private readonly mirror: BrowserMirror,
    private readonly policy?: Policy,
    private readonly chatBrowsers?: ChatBrowsers,
  ) {}

  create(scope: string, id: string, selectedTarget: string | ChatBrowserTarget | null, cancel: () => void, options: TaskOptions = {}) {
    const target = selectedTarget ?? { kind: 'default' as const, thread: id }
    const profile = scope + ':' + (typeof target === 'string' ? target : targetKey(target))
    const thread = scope + ':' + id
    const browsers = this.browsers()
    const allowed = (name: string) => this.policy?.allowed(scope, name) ?? true
    return new BrowserTask(cancel, async (signal, choose) => {
      if (!allowed(snapshotTool)) throw new ModelRequestError('请先在 Agent 插件中启用浏览器插件并授予读取权限。')
      if (this.owners.has(profile)) throw busy()
      this.owners.add(profile)
      try {
        const context = typeof target === 'string' ? await browsers.agentContext(target, signal)
          : await this.chatBrowsers?.open(scope, target, signal)
        const current = () => this.browsers() === browsers && (typeof target === 'string'
          ? browsers.mirrorContext(target) : this.chatBrowsers?.current(scope, target)) === context
        signal.throwIfAborted()
        if (!context || !current()) throw unavailable()
        const saved = this.pages.get(thread)
        let page = saved?.profile === profile ? saved.page.deref() : undefined
        if (!page || page.isClosed() || page.context() !== context ||
            (!/^https?:/.test(page.url()) && page.url() !== 'about:blank')) {
          let pages = context.pages()
          const candidates = pages.filter(candidate => !candidate.isClosed() &&
            (/^https?:/.test(candidate.url()) || candidate.url() === 'about:blank'))
          // Fresh profiles may have only a privileged chrome://newtab. Leave it alone.
          // Hand the user a regular blank tab, with only approved navigation available.
          if (!candidates.length && pages.some(tab => !tab.isClosed()) && !options.readOnly && allowed(navigateTool)) {
            const blank = await context.newPage()
            signal.throwIfAborted()
            if (blank.url() !== 'about:blank') throw unavailable()
            candidates.push(blank)
            pages = context.pages()
          }
          if (!candidates.length) throw unavailable()
          // Never silently switch a conversation to a different tab after closure or reconnection.
          page = !options.recover && !saved && candidates.length === 1 ? candidates[0] : await choose(candidates, pages)
          signal.throwIfAborted()
          if (!page || page.isClosed() || page.context() !== context || !current())
            throw unavailable()
          this.pages.set(thread, { profile, page: new WeakRef(page) })
        }
        const selected = page
        return {
          page: selected, context, lock: () => this.mirror.claimForAgent(selected),
          valid: () => !selected.isClosed() && current(),
          release: () => this.owners.delete(profile),
        }
      } catch (cause) {
        this.owners.delete(profile)
        if (cause instanceof ModelRequestError) throw cause
        throw new ModelRequestError(typeof target === 'string' ? '无法连接所选浏览器，请先打开 m159 配置并检查授权。'
          : target.kind === 'default' ? '无法打开默认浏览器，请检查 m159 内核和授权，或选择本地浏览器。'
          : target.kind === 'local' ? '无法启动本地浏览器，请检查安装状态。' : '无法打开第三方浏览器环境，请检查本地服务和环境状态。')
      }
    }, allowed,
    options.record && typeof target === 'string' ? step => this.policy?.record(scope, id, target, step) : undefined,
    options)
  }

  forget(scope: string, id: string) { this.pages.delete(scope + ':' + id) }
  reset() { this.pages.clear() }
}

type Target = {
  page: Page
  context: ReturnType<Page['context']>
  lock(): (() => void) | null
  valid(): boolean
  release(): void
}
type Progress = { type: 'browser'; progress: BrowserProgress }
type Extension = Awaited<ReturnType<BrowserAgentPlugin<Progress>['open']>>

/** Stop at a tool boundary. A pause revokes outstanding grants and discards all pre-handoff refs. */
export class BrowserTask {
  readonly plugin: BrowserAgentPlugin<Progress>
  private target?: Target
  private unlock?: () => void
  private extension?: Extension
  private signal?: AbortSignal
  private publish?: (event: BrowserProgress) => void
  readonly completed = { snapshots: 0, actions: 0 }
  private remainingRequests?: number
  private budgetExtended = false
  get extendedBudget() { return this.budgetExtended }
  private step = 0
  private epoch = 0
  private requestEpoch = 0
  private acting = false
  private readGrant?: { id: string; url: string; waiting: boolean }
  private pagination?: PaginationGrant
  private offeredDuringPaging = false
  automaticPages = 0
  stale = false
  private calling = false
  private checkpointFailed = false
  private readonly revokeApproval = () => {
    this.readGrant = undefined
    this.approval?.decide(false)
    this.approval = undefined
  }
  private readonly navigated = (frame: Frame) => {
    this.revokeApproval()
    // Only the expected main-frame commit can transfer a one-use read to the new document.
    if (this.pagination && (frame !== this.target?.page.mainFrame() || !this.pagination.arrive(frame.url())))
      this.pagination = undefined
  }
  private paused?: { wait: Promise<void>; resume(): void }
  private approval?: {
    id: string; decide(ok: boolean | PaginationGrant): void; trust?: string; offer: boolean
    collection?: CollectionPlan; description: string; wait?: string; page?: PaginationStep; visual?: BrowserProgress['visual']
  }
  private selection?: { id: string; pages: Map<string, Page>; resolve(page: Page): void }
  constructor(
    private readonly cancel: () => void,
    private readonly connect: (signal: AbortSignal, choose: (candidates: Page[], pages: Page[]) => Promise<Page>) => Promise<Target>,
    private readonly allowed: (name: string) => boolean = () => true,
    private readonly record?: (step: Step) => void,
    private readonly options: TaskOptions = {},
  ) {
    this.plugin = new BrowserAgentPlugin<Progress>({
      readOnly: options.readOnly, extended: !!options.startChat, allowed,
      connect: (signal, publish) => this.acquire(signal, progress => publish({ type: 'browser', progress })),
      ready: () => this.ready(),
      beforeRequest: remaining => {
        this.remainingRequests = remaining
        this.requestEpoch = this.epoch
      },
      current: () => this.requestEpoch === this.epoch,
      extendedBudget: () => this.budgetExtended,
      unverified: stale => {
        if (stale) this.stale = true
        return new ModelRequestError(stale
          ? '页面在复查后发生变化，已拦截过期结论。请只读核对当前页面，不要重复提交。'
          : '未取得最新页面快照，无法核实结果。请检查页面或选择支持工具调用的模型。')
      },
      release: () => this.release(),
    })
  }

  private async choose(candidates: Page[], pages: Page[]): Promise<Page> {
    const requestId = randomUUID()
    const choices = new Map(candidates.slice(0, 100).map(page => [randomUUID() as string, page]))
    const signal = this.signal!
    signal.throwIfAborted()
    let stop!: () => void
    const choice = new Promise<Page>((resolve, reject) => {
      stop = () => reject(unavailable())
      this.selection = { id: requestId, pages: choices, resolve }
    })
    // Do not hold a profile lock on a chooser with no live candidates.
    const closed = () => {
      if ([...choices.values()].every(page => page.isClosed())) stop()
    }
    for (const page of choices.values()) page.once('close', closed)
    signal.addEventListener('abort', stop, { once: true })
    try {
      this.publish!({
        phase: 'selecting', step: 0, requestId,
        tabs: Array.from(choices, ([id, page]) => ({
          id, position: pages.indexOf(page) + 1,
          origin: page.url() === 'about:blank' ? 'about:blank' : new URL(page.url()).origin.slice(0, 320),
        })),
      })
      return await choice
    } finally {
      for (const page of choices.values()) page.off('close', closed)
      this.selection = undefined
      signal.removeEventListener('abort', stop)
    }
  }

  origin() {
    const url = URL.parse(this.target?.page.url() ?? '')
    if (url?.href === 'about:blank') return url.href
    return url && ['http:', 'https:'].includes(url.protocol) ? url.origin : undefined
  }

  private report(phase: BrowserProgress['phase'], description?: string) {
    this.publish?.({ phase, step: this.step, origin: this.origin()?.slice(0, 320),
      description, requestId: this.approval?.id,
      ...(this.options.startChat && { outcome: this.plugin.checkpoint.outcome, remainingRequests: this.remainingRequests }),
      ...(this.pagination && { pagination: this.pagination.progress }),
      ...(this.options.collection?.stats && { collection: this.options.collection.stats }),
      ...(this.approval?.collection && { collectionOffer: {
        pages: this.approval.collection.pages, columns: this.approval.collection.columns,
        destination: this.approval.collection.first?.to,
      } }),
      ...(this.approval?.page && { paginationOffer: {
        destination: this.approval.page.to, next: this.approval.page.next, limit: pageLimit,
      } }),
      ...(this.approval?.offer && { extraRequestsOffered: extraTurns }),
      ...(this.approval?.visual && { visual: this.approval.visual }),
      ...(this.approval?.trust && { canTrustReads: true as const }),
      ...(this.approval?.wait && { canTrustWait: true as const }),
      ...(this.readGrant && { readGrant: { id: this.readGrant.id, waiting: this.readGrant.waiting } }),
    })
  }

  private readonly unblock = () => {
    this.approval?.decide(false)
    this.paused?.resume()
  }

  async open(signal: AbortSignal, publish: (event: BrowserProgress) => void) {
    this.extension = await this.plugin.open(signal, event => publish(event.progress))
    return this.extension
  }

  private async acquire(signal: AbortSignal, publish: (event: BrowserProgress) => void): Promise<BrowserToolHost> {
    signal.throwIfAborted()
    this.options.startChat?.()
    this.signal = signal
    this.publish = publish
    this.report('opening')
    const target = this.target = await this.connect(signal, (candidates, pages) => this.choose(candidates, pages))
    signal.throwIfAborted()
    this.unlock = target.lock() ?? undefined
    if (!this.unlock) throw busy()
    const { context, page } = target
    signal.addEventListener('abort', this.unblock, { once: true })
    page.once('close', this.cancel)
    page.on('framenavigated', this.navigated)
    await page.bringToFront().catch(() => undefined)
    signal.throwIfAborted()
    if (!target.valid()) throw unavailable()
    if (this.origin() === 'about:blank' && (this.options.readOnly || !this.allowed(navigateTool)))
      throw new ModelRequestError('只读任务需要一个已打开的网页，请先在浏览器中打开目标页面。')
    this.report('running')
    const { beforeDispatch } = this.options
    return {
      context, page,
      collect: this.options.collection && this.options.startChat && !this.options.readOnly && !this.options.recover
        ? this.collect : undefined,
      run: (action, perform) => this.execute(action, perform),
      beforeDispatch: beforeDispatch && (() => {
        try { beforeDispatch() } catch (error) {
          // Stop after the plugin rolls back its pending marker, before another request can run.
          this.checkpointFailed = true
          throw error
        }
      }),
    }
  }

  private async ready() {
    this.signal!.throwIfAborted()
    if (this.paused) await this.paused.wait
    this.signal!.throwIfAborted()
    if (!this.target?.valid()) throw unavailable()
  }

  /** For trusted local workflows and paired MCP clients. Everything still passes through execute(). */
  async call(name: string, args: Record<string, unknown>) {
    const tool = this.extension?.tools.find(candidate => candidate.name === name)
    if (!tool || this.calling || this.paused || !this.allowed(name)) throw unavailable()
    this.calling = true
    try {
      await this.plugin.beforeRequest()
      if (!await this.plugin.beforeTool(name)) throw unavailable()
      const result = await tool.execute(randomUUID(), args, this.signal)
      await this.plugin.verifyFinal()
      return result.content.map(part => part.type === 'text' ? part.text : '').join('\n')
    } finally {
      this.calling = false
    }
  }

  private readonly collect: Collect = async (plan, work) => {
    const collection = this.options.collection
    if (!collection || collection.stats || !await this.plugin.beforeTool(collectTool) || !this.unlock ||
        (plan.pages > 1 && (!plan.first || !this.canPage()))) throw unavailable()
    const url = this.target!.page.url()
    this.readGrant = undefined
    this.pagination = undefined
    this.step++
    const approved = await new Promise<boolean | PaginationGrant>(decide => {
      this.approval = { id: randomUUID(), collection: plan, description: '采集表格', offer: false, decide }
      this.report('approval', this.approval.description)
    })
    this.approval = undefined
    await this.ready()
    if (!approved || this.requestEpoch !== this.epoch || this.target!.page.url() !== url || !this.unlock) throw unavailable()
    const grant = approved instanceof PaginationGrant ? approved : undefined
    const active = () => !this.signal?.aborted && this.requestEpoch === this.epoch && !!this.unlock &&
      !!this.target?.valid() && this.allowed(collectTool) && this.allowed(snapshotTool) &&
      (plan.pages === 1 || (!!grant && this.pagination === grant && this.canPage()))
    try {
      return await collection.run(plan, work, active, () => {
        if (!this.paused && !this.signal?.aborted) this.report('running')
      })
    } finally {
      this.pagination = undefined
      if (!this.paused && !this.signal?.aborted) this.report('running')
    }
  }

  private canPage() {
    return !!this.options.startChat && !this.options.readOnly && !this.options.recover &&
      this.allowed(snapshotTool) && this.allowed('browser_click') && this.allowed(navigateTool)
  }

  private async execute<T>(action: BrowserAction, perform: (allowPageTurn?: () => boolean) => Promise<T>) {
    if (!await this.plugin.beforeTool(action.name)) throw new Error('Manual handoff. Observe the page again.')
    const url = this.target!.page.url()
    const origin = this.origin()
    // Queries use only the already disclosed, bounded index. They do not visit the page or record actions.
    if (isQuery(action.name)) {
      if (!this.unlock || !this.plugin.observed) throw unavailable()
      return perform()
    }
    const visual = isVisual(action.name)
    const snapshot = action.name === snapshotTool
    const details = action.details?.()
    const args = details?.args
    const preview = args && (args.url ?? args.text ?? args.values)
    const description = action.description + (preview == null ? '' :
      ' · ' + JSON.stringify(preview).replace(/[\p{Cc}\p{Cf}]/gu, c => '\\u{' + c.codePointAt(0)!.toString(16) + '}'))
    if (description.length > 160_000) throw new Error('Action preview too large.')
    this.step++
    const trust = snapshot && this.options.record && origin?.startsWith('http') ? url : undefined
    const wait = action.name === 'browser_wait_for' && this.options.startChat && !this.options.readOnly &&
      !this.options.recover && origin?.startsWith('http') ? url : undefined
    const documentRead = this.readGrant?.url === url && (snapshot || (wait && this.readGrant.waiting))
      ? this.readGrant : undefined
    // Only the initial navigation of a regular chat may open directly. Subsequent navigation,
    // other calls need a matching grant or a one-use approval.
    const direct = !!this.options.startChat && !this.options.readOnly &&
      this.step === 1 && this.epoch === 0 && action.name === navigateTool
    const page = action.name === 'browser_click' && action.pagination && action.pagination.from === url &&
      action.pagination.to.length <= 2048 && this.canPage() ? action.pagination : undefined
    const automaticRead = snapshot && action.verification && this.canPage() && this.pagination?.canVerify(url)
      ? this.pagination : undefined
    const automaticTurn = page && this.pagination?.permits(page) ? this.pagination : undefined
    // A batch must stop on divergence. Never fall back to a raw DOM click, new live read or approval.
    if (action.collecting && (!this.allowed(collectTool) || (!automaticTurn && !automaticRead))) throw unavailable()
    if (!automaticTurn && !automaticRead) this.pagination = undefined

    // Continuing past the normal model budget is always a separate opt-in.
    const offer = !!this.options.startChat && !this.options.readOnly && snapshot && !this.budgetExtended &&
      this.plugin.pagesObserved >= 3 && this.remainingRequests !== undefined &&
      this.remainingRequests > 0 && this.remainingRequests <= 4
    const askBudget = !action.collecting && automaticRead && offer && !this.offeredDuringPaging
    if (askBudget) this.offeredDuringPaging = true
    const decision = automaticTurn || (automaticRead && !askBudget) || direct || !!documentRead ||
      await new Promise<boolean | PaginationGrant>(decide => {
        this.approval = { id: randomUUID(), decide, trust: automaticRead ? undefined : trust, wait, offer, description, page,
          ...(visual && { visual: action.name === 'browser_ocr' ? 'ocr' : 'screenshot' }) }
        this.report('approval', description)
      })
    this.approval = undefined
    await this.ready()
    const grant = decision instanceof PaginationGrant ? decision : undefined
    const read = !askBudget && automaticRead
    if (!decision || !this.allowed(action.name) || this.requestEpoch !== this.epoch || url !== this.target!.page.url() || !this.unlock ||
        (documentRead && documentRead !== this.readGrant) || (grant && grant !== this.pagination) || (read && (read !== this.pagination || !this.canPage())))
      throw new Error('Request expired. Observe the page again.')
    this.acting = true
    this.report('running', action.description)
    try {
      const result = await perform(grant && (() => !!page && this.pagination === grant && this.canPage() &&
        !!this.unlock && this.requestEpoch === this.epoch && !!this.target?.valid() && this.target.page.url() === url &&
        grant.dispatch(page)))
      if ((documentRead && documentRead !== this.readGrant) ||
          (read && (this.pagination !== read || !read.canVerify(this.target!.page.url()) || !this.canPage()))) {
        this.plugin.invalidate()
        throw unavailable()
      }
      if (grant && this.pagination === grant && grant.canVerify(this.target!.page.url())) this.automaticPages++
      if (automaticRead && this.pagination === automaticRead && !automaticRead.verified(url) && !action.collecting) this.pagination = undefined
      if (snapshot || visual) this.completed.snapshots++
      else this.completed.actions++
      if (this.requestEpoch !== this.epoch)
        throw new Error('Manual handoff during an action. Never repeat it. Read a new snapshot first.')
      if (!action.collecting && !snapshot && !visual && details && !this.signal?.aborted) {
        // A granted page turn used navigation, never record it as a replayable DOM click.
        this.record?.(grant && page ? { name: navigateTool, args: { url: page.to }, origin }
          : { name: action.name, ...details, origin })
      }
      return result
    } catch (error) {
      this.pagination = undefined
      throw error
    } finally {
      this.acting = false
      if (this.checkpointFailed) this.cancel()
      else if (this.paused) this.handoff()
      else this.report('running')
    }
  }

  private handoff() {
    this.plugin.invalidate()
    this.unlock?.()
    this.unlock = undefined
    void this.target!.page.bringToFront().catch(() => undefined)
    this.report('paused')
  }

  control(input: BrowserControl): boolean {
    if (input.grantCollection && (input.action !== 'approve' || !this.approval?.collection ||
        input.trustReads || input.grantWaiting || input.grantPagination || input.extendBudget || input.pageId)) return false
    if (input.grantWaiting && (input.action !== 'approve' || input.trustReads || input.grantPagination ||
        input.extendBudget || !this.approval?.wait)) return false
    if (input.grantPagination && (input.action !== 'approve' || input.trustReads || input.extendBudget || !this.approval?.page))
      return false
    if (input.trustReads && input.action !== 'approve') return false
    if (input.extendBudget && (input.action !== 'approve' || !this.approval?.offer)) return false
    if (input.action === 'select') {
      const choice = this.selection
      if (!choice || this.signal?.aborted || input.requestId !== choice.id || !input.pageId) return false
      const page = choice.pages.get(input.pageId)
      if (!page) return false
      this.selection = undefined
      choice.resolve(page)
      return true
    }
    if (!this.plugin.opened || this.signal?.aborted || !this.target?.valid()) return false
    if (input.action === 'revokeGrant') {
      if (!input.requestId) return false
      if (this.pagination?.id === input.requestId) this.pagination = undefined
      else if (this.readGrant?.id === input.requestId) this.readGrant = undefined
      else return false
      this.report(this.approval ? 'approval' : 'running', this.approval?.description)
      return true
    }
    if (input.action === 'pause') {
      this.pagination = undefined
      if (this.paused) return false
      this.epoch++
      this.revokeApproval()
      let resume!: () => void
      const wait = new Promise<void>(resolve => { resume = resolve })
      this.paused = { wait, resume }
      if (this.acting) this.report('pausing')
      else this.handoff()
      return true
    }
    if (input.action === 'resume') {
      if (!this.paused || this.acting) return false
      this.unlock = this.target.lock() ?? undefined
      if (!this.unlock) throw busy()
      this.paused.resume()
      this.paused = undefined
      this.report('running')
      return true
    }
    if (!this.approval || this.approval.id !== input.requestId) return false
    const { decide, trust, page, collection } = this.approval
    if (collection && input.action === 'approve') {
      if (!input.grantCollection || !this.allowed(collectTool) || !this.allowed(snapshotTool) ||
          !this.unlock || this.requestEpoch !== this.epoch ||
          (collection.first && (!this.canPage() || collection.first.from !== this.target.page.url()))) return false
      this.approval = undefined
      this.pagination = collection.first ? new PaginationGrant(collection.first, collection.pages - 1) : undefined
      decide(this.pagination ?? true)
      return true
    }
    if (input.grantPagination && page) {
      if (!this.canPage() || page.from !== this.target.page.url() || this.requestEpoch !== this.epoch || !this.unlock) return false
      this.approval = undefined
      this.readGrant = undefined
      this.pagination = new PaginationGrant(page)
      decide(this.pagination)
      return true
    }
    if (input.trustReads || input.grantWaiting) {
      const url = input.grantWaiting ? this.approval.wait : trust
      if (!url || this.target.page.url() !== url || this.requestEpoch !== this.epoch || !this.unlock ||
          !this.allowed(snapshotTool) || (input.grantWaiting && !this.allowed('browser_wait_for'))) return false
      this.readGrant = { id: randomUUID(), url, waiting: !!input.grantWaiting }
    }
    if (input.extendBudget) {
      this.budgetExtended = true
      this.remainingRequests = this.remainingRequests! + extraTurns
    }
    this.approval = undefined
    if (input.action === 'reject') this.cancel()
    decide(input.action === 'approve')
    return true
  }

  close() { return this.plugin.close() }

  private release() {
    this.pagination = undefined
    this.revokeApproval()
    this.signal?.removeEventListener('abort', this.unblock)
    this.target?.page.off('close', this.cancel)
    this.target?.page.off('framenavigated', this.navigated)
    this.unblock()
    this.unlock?.()
    this.target?.release()
  }
}
