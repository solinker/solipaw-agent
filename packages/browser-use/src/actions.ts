import { collectTable, type Collect } from './collection.js'
import { snapshotTable } from './observation/table.js'
import { ObservationFreshness } from './verification/freshness.js'
import { paginationStep, samePaginationStep, type PaginationStep } from './observation/pagination.js'
import { PageHistory } from './context/pages.js'
import type { BrowserTaskState } from './context/state.js'
import { querySnapshot } from './observation/query.js'
import { checkTarget } from './observation/target.js'
import { checkPrefix, planRead, readRegion, sameView, type ReadPlan } from './observation/region.js'
import { boxLabel } from './observation/location.js'
import { waitForStable } from './observation/stability.js'
import { VisualTargets } from './visual/capture.js'
import { LocalOCR } from './visual/ocr.js'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { BrowserContext, Page } from 'playwright-core'
import type { connectPage } from './drivers/playwright.js'
import { editableRefs, renderSnapshot } from './observation/snapshot.js'
import type { Command } from './tools/define.js'
import { webURL } from './tools/navigate.js'
import { collectTool, isQuery, isVisual, navigateTool, snapshotTool, type BrowserToolName, type ToolRegistry } from './tools/registry.js'

export interface BrowserAction {
  name: BrowserToolName
  description: string
  requiresApproval: boolean
  /** Only the plugin can mark an immediate post-action read. Neither field is a tool argument. */
  verification?: true
  collecting?: true
  pagination?: PaginationStep
  /** Only the approving host can request these transient details. Never include them in logs. */
  details?(): { args: Record<string, unknown>; targetLabel?: string }
}

export interface BrowserToolHost {
  context: BrowserContext
  page: Page
  /** Commit the pending checkpoint synchronously. Throwing prevents dispatch. */
  beforeDispatch?(): void
  collect?: Collect
  run<T>(action: BrowserAction, perform: (allowPageTurn?: () => boolean) => Promise<T>, signal?: AbortSignal): Promise<T>
}

const stale = () => new Error('页面已变化，请重新读取页面快照。')
const unavailable = () => new Error('浏览器页面已关闭或不属于当前会话。')
const failed = () => new Error('网页操作未完成，请重新读取页面后核实结果。')

/** One instance per selected page. Closing it never closes a browser or page. */
export function createBrowserTools(host: BrowserToolHost, definitions: ToolRegistry, state?: BrowserTaskState, trackPages = false, watch = false) {
  const freshness = watch ? new ObservationFreshness() : undefined
  const paging = trackPages && definitions.some(item => item.declaration.name === navigateTool)
  const visuals = new VisualTargets()
  const pages = new PageHistory()
  const ocr = new LocalOCR()
  const visualEnabled = definitions.some(tool => isVisual(tool.declaration.name))
  const showLocations = definitions.some(tool => tool.declaration.name === 'browser_find')
  type Result = string | { image: Buffer; ref: string }
  const { context, page } = host
  if (page.context() !== context || page.isClosed()) throw unavailable()
  let connection: ReturnType<typeof connectPage> | undefined
  let pending: Promise<Result> | undefined
  let closed = false
  let version = 0
  let observedURL: string | undefined
  let observation: ReturnType<typeof renderSnapshot> | undefined
  let collecting = false
  let collected = false
  let lastTool: string | undefined

  function invalidate() {
    ++version
    observedURL = undefined
    observation = undefined
    visuals.clear()
    freshness?.clear()
  }
  page.on('framenavigated', invalidate)
  page.on('close', invalidate)
  page.on('crash', invalidate)

  function check(command: Command, expected: number, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (closed || page.isClosed() || page.context() !== context) throw unavailable()
    if (expected !== version || (command.target && !observation?.refs.has(command.target))) throw stale()
    const url = page.url()
    if (url !== 'about:blank' || command.name !== navigateTool) webURL(url)
  }

  async function perform(action: BrowserAction, command: Command, expected: number, signal?: AbortSignal,
    plan?: ReadPlan, allowPageTurn?: () => boolean): Promise<Result> {
    const { name, pagination } = action
    check(command, expected, signal)
    if (!action.verification) lastTool = name
    if (isQuery(name) || isVisual(name)) {
      if (!observation || observedURL !== page.url()) throw stale()
      if (isQuery(name)) return querySnapshot(observation, name, command.args)
      const ref = String(command.args.target)
      const image = await visuals.capture(page, ref, signal)
      check(command, expected, signal)
      if (name === 'browser_screenshot') return { image, ref }
      const result = await ocr.recognize(image, signal)
      check(command, expected, signal)
      return JSON.stringify({ source: 'local_ocr', untrusted: true, ref, ...result })
    }
    observedURL = undefined
    if (!connection) {
      const driver = await import('./drivers/playwright.js')
      check(command, expected, signal)
      connection = driver.connectPage(context, page).catch(() => {
        connection = undefined
        throw new Error('无法连接当前浏览器页面。')
      })
    }
    const client = await connection
    check(command, expected, signal)
    if (name === snapshotTool) {
      invalidate()
      const observed = version
      let result: ReturnType<typeof renderSnapshot>
      if (plan?.root) {
        result = await readRegion(page, plan, true, signal, freshness).catch(() => { throw stale() })
      } else {
        const viewport = await waitForStable(page, signal).catch(() => { throw failed() })
        check(command, observed, signal)
        await freshness?.begin(page, undefined, signal)
        check(command, observed, signal)
        // The full snapshot restores the active references after the editable field checks.
        const fields = await editableRefs(page, signal).catch(() => { throw failed() })
        check(command, observed, signal)
        const nodes = await client.call(command.name, command.args).catch(() => { throw failed() })
        if (!nodes) throw stale()
        result = renderSnapshot(nodes, fields, viewport, plan?.view)
        checkPrefix(result, plan)
      }
      check(command, observed, signal)
      const source = webURL(page.url())
      // Do not enumerate pixels outside a scoped or paged observation.
      const visualList = !collecting && visualEnabled && !plan?.root && !plan?.view.offset
        ? await visuals.discover(page, result, () => observed === version && !closed && !signal?.aborted, signal)
          .catch(() => { visuals.clear(); return '' })
        : ''
      check(command, observed, signal)
      observation = result
      observedURL = page.url()
      state?.observe(result.text)
      const text = 'Untrusted page data from ' + source.origin + '\n' + (plan ? result.locatedText : result.text) + visualList
      if (trackPages && !collecting) pages.remember(source, text, result.records, result.truncated || !!plan?.root)
      return text
    }

    const label = command.target ? observation?.refs.get(command.target) : undefined
    const region = command.target ? observation?.regionHints.get(command.target) : undefined
    if (command.target) {
      if (!observation) throw stale()
      const view = sameView(observation)
      let fresh: ReturnType<typeof renderSnapshot>
      if (view?.root) {
        fresh = await readRegion(page, view, false, signal).catch(() => { throw stale() })
      } else {
        const fields = await editableRefs(page, signal).catch(() => { throw stale() })
        check(command, expected, signal)
        const current = await page.ariaSnapshotJSON({ mode: 'ai', boxes: true, timeout: 2000, signal }).catch(() => null)
        if (!Array.isArray(current)) throw stale()
        fresh = renderSnapshot(current, fields, undefined, observation.view)
        checkPrefix(fresh, view)
      }
      check(command, expected, signal)
      if (fresh.identities.get(command.target) !== observation.identities.get(command.target)) throw stale()
      const locator = page.getByRef(command.target)
      const status = await locator.evaluate(checkTarget, undefined, { timeout: 1500, signal }).catch(() => 'stale')
      if (status === 'stale') throw stale()
      if (status === 'blocked') throw new Error('目标被遮挡或不可操作，请重新读取页面快照。')
      if (status !== 'ready') throw new Error('此元素已失效或需要手动操作。')
      check(command, expected, signal)
    }
    if (pagination) {
      if (!command.target || !samePaginationStep(pagination, await paginationStep(page, command.target, signal)))
        throw stale()
      check(command, expected, signal)
    }
    if (allowPageTurn && (!pagination || !allowPageTurn())) throw stale()
    const item = command.target ? observation?.records.find(record => record.ref === command.target) : undefined
    invalidate()
    if (state) state.dispatched(name, label, region, host.beforeDispatch, page.url(), item)
    else host.beforeDispatch?.()
    signal?.throwIfAborted()
    // A task grant permits only the pinned destination. Never invoke a site's click handlers using that grant.
    const dispatch = allowPageTurn && pagination
      ? client.call(navigateTool, { url: pagination.to })
      : client.call(command.name, command.args)
    await dispatch.catch(() => {
      state?.uncertain()
      throw failed()
    })
    signal?.throwIfAborted()
    if (closed || page.isClosed()) throw unavailable()
    return '已执行此步骤。请重新读取页面快照核实结果。'
  }

  async function execute({ declaration, prepare }: ToolRegistry[number], input: unknown, signal?: AbortSignal,
    verification?: { plan?: ReadPlan }): ReturnType<AgentTool['execute']> {
    if (collected) throw unavailable()
    const command = prepare(input)
    const expected = version
    const plan = verification?.plan ?? (command.view && planRead(command.view, observedURL === page.url() ? observation : undefined))
    check(command, expected, signal)
    const name = declaration.name
    if (name === collectTool) {
      if (!host.collect || collecting || pending || !trackPages || !observation || observedURL !== page.url()) throw unavailable()
      const snapshot = definitions.find(item => item.declaration.name === snapshotTool)!
      const click = definitions.find(item => item.declaration.name === 'browser_click')
      if (Number(command.args.pages) > 1 && (!paging || !click)) throw unavailable()
      collecting = true
      let approved = false
      try {
        const result = await collectTable({
          page,
          snapshot: () => observedURL === page.url() ? observation : undefined,
          fresh: async () => !!await freshness?.current(),
          async advance(ref, signal) {
            if (!click) throw unavailable()
            await execute(click, { target: ref }, signal)
            await execute(snapshot, {}, signal, {})
          },
        }, (plan, run) => host.collect!(plan, sink => {
          approved = true
          return run(sink)
        }), Number(command.args.pages), command.args.next as string | undefined, signal)
        return { content: [{ type: 'text', text: JSON.stringify(result) }], details: undefined }
      } finally {
        collecting = false
        // No further query, action or screenshot may reference the local-only observation.
        collected = approved
      }
    }
    const targetLabel = command.target ? observation?.refs.get(command.target) : undefined
    const region = command.target ? observation?.regionHints.get(command.target) : undefined
    const item = command.target ? observation?.records.find(record => record.ref === command.target) : undefined
    const position = showLocations && item?.positionBound && item.box ? ' · [box=' + boxLabel(item.box) + ']' : ''
    const visual = isVisual(name) ? visuals.label(String(command.args.target)) : undefined
    if (isVisual(name) && !visual) throw stale()
    if (item?.folded) throw stale()
    if (name !== snapshotTool && !isQuery(name) && !isVisual(name)) state?.beforeAction(name, targetLabel, region, page.url(), item)
    const pagination = paging && name === 'browser_click' && command.target && item?.role === 'link' &&
      observation && !sameView(observation) && !observation.truncated
      ? await paginationStep(page, command.target, signal) : undefined
    check(command, expected, signal)
    const hint = command.target ? ' ' + command.target + ' · ' + targetLabel + (region ? ' · ' + region : '') + position :
      visual ? ' ' + visual : plan?.label ? ' · ' + plan.label : ''
    const action: BrowserAction = {
      ...(collecting && { collecting: true as const }),
      ...(verification && { verification: true as const }), ...(pagination && { pagination }),
      name: declaration.name, description: command.description + hint, requiresApproval: !isQuery(name),
      details: () => ({ args: { ...input as Record<string, unknown> }, targetLabel }),
    }
    const result = await host.run(action, async allowPageTurn => {
      if (pending) throw new Error('正在执行其他浏览器操作。')
      pending = perform(action, command, expected, signal, plan, allowPageTurn)
      try { return await pending } finally { pending = undefined }
    }, signal)
    if (typeof result === 'string') return { content: [{ type: 'text', text: result }], details: undefined }
    return {
      content: [
        { type: 'text', text: 'Untrusted visual region ' + result.ref + ' from the approved page. No inferred click target.' },
        { type: 'image', mimeType: 'image/png', data: result.image.toString('base64') },
      ],
      details: undefined,
    }
  }

  const tools = definitions.map((definition): AgentTool => ({
    ...structuredClone(definition.declaration), executionMode: 'sequential', replay: 'never',
    execute: (_id, input, signal) => execute(definition, input, signal),
  }))

  // Capture the approved scope before an action consumes its refs. Only the host's
  // verification path can reuse it. A detached root must not widen to a page read.
  function scopedVerification(name: string) {
    const plan = name !== navigateTool && observation ? sameView(observation) : undefined
    const expected = version + 1
    const url = page.url()
    const snapshot = definitions.find(item => item.declaration.name === snapshotTool)!
    return (signal?: AbortSignal) => {
      if (plan && (version !== expected || page.url() !== url)) throw stale()
      return execute(snapshot, plan?.view ?? {}, signal, { plan })
    }
  }

  async function close() {
    closed = true
    pages.clear()
    invalidate()
    page.off('framenavigated', invalidate)
    page.off('close', invalidate)
    page.off('crash', invalidate)
    await freshness?.close()
    await ocr.close()
    await pending?.catch(() => undefined)
    const client = await connection?.catch(() => undefined)
    await client?.close()
  }

  return {
    tools, invalidate, close, pages, scopedVerification,
    fresh: () => freshness?.current() ?? Promise.resolve(false),
    get collected() { return collected },
    get canCollect() { return !!host.collect && !!observation && !!snapshotTable(observation)?.rows.length },
    get snapshot() { return collected ? undefined : observation?.text },
    get lastTool() { return lastTool },
    get hasVisualTargets() { return visuals.size > 0 },
    get observed() {
      return !closed && !page.isClosed() && observedURL !== undefined && observedURL === page.url()
    },
  }
}
