import { randomUUID } from 'node:crypto'
import {
  MAX_FRAME_DATA, MAX_MIRROR_PREVIEWS,
  mirrorModifierBitmask,
  type MirrorInputEvent,
  type MirrorCommand,
  type MirrorStreamEvent,
} from '@solipaw/browser-mirror'
import type { BrowserContext, Frame, Page } from 'playwright-core'

const isBlankTab = (url: string) =>
  url === 'about:blank' ||
  url === 'about:newtab' ||
  url === 'about:home' ||
  url === 'chrome://newtab/' ||
  url === 'chrome://new-tab-page/'

const FRAME_TIMEOUT_MS = 5000

const MODIFIER_KEYS = [
  [mirrorModifierBitmask.alt, 'Alt'],
  [mirrorModifierBitmask.ctrl, 'Control'],
  [mirrorModifierBitmask.meta, 'Meta'],
  [mirrorModifierBitmask.shift, 'Shift'],
] as const

type CastFrame = { data: Buffer; timestamp: number; viewportWidth: number; viewportHeight: number }

type MouseButtonName = 'left' | 'right' | 'middle'

type Target = {
  preview: boolean
  sessionId: string
  width: number
  height: number
  page: Page
  painted: boolean
  inFlight?: { seq: number; sentAt: number } | undefined
  notify(): void
  paintFailed(): void
  valid(): boolean
  lease?: Lease | undefined
}
type Lease = {
  target: Target
  takeoverId: string
  sequence: number
  pending: number
  tail: Promise<void>
  keys: Set<string>
  buttons: Set<MouseButtonName>
}

function tabLabel(page: Page) {
  // 不把完整 URL、查询串或标题中的账号信息带到配置列表。
  return (URL.parse(page.url())?.hostname || '').slice(0, 160)
}

/** 每个 MessagePort 独立保存订阅与接管。不同连接共享 Page 身份与独占锁。 */
export class BrowserMirror {
  private readonly targets = new Map<string, Target>()
  private readonly leases = new Map<string, Lease>()
  private readonly subscriptions = new Map<string, AbortController>()
  private closed = false

  constructor(
    private readonly browsers: { context(id: string): BrowserContext | undefined },
    private readonly ids = new WeakMap<Page, string>(),
    private readonly held = new WeakSet<Page>(),
    private readonly allSubscriptions = new Set<AbortController>(),
    private readonly casts = new WeakMap<Page, Promise<void>>()
  ) {}

  connection() {
    return new BrowserMirror(this.browsers, this.ids, this.held, this.allSubscriptions, this.casts)
  }

  reset() {
    for (const subscription of this.allSubscriptions) subscription.abort()
  }

  close() {
    this.closed = true
    for (const subscription of this.subscriptions.values()) subscription.abort()
  }

  private pageId(page: Page) {
    let id = this.ids.get(page)
    if (!id) {
      id = randomUUID()
      this.ids.set(page, id)
    }
    return id
  }

  async *watch(id: string, pageId?: string, signal?: AbortSignal, preview = false): AsyncGenerator<MirrorStreamEvent> {
    if (this.closed || signal?.aborted) return
    this.subscriptions.get(id)?.abort()
    if (this.subscriptions.size >= MAX_MIRROR_PREVIEWS) {
      yield { type: 'unavailable', sourceId: id, reason: 'capture-failed' }
      return
    }
    const subscription = new AbortController()
    this.subscriptions.set(id, subscription)
    this.allSubscriptions.add(subscription)
    const stop = () => subscription.abort()
    signal?.addEventListener('abort', stop, { once: true })

    const context = this.browsers.context(id)
    const pages = () => context?.pages().filter((page) => !page.isClosed()) ?? []
    const initial = pages()
    const page = pageId
      ? initial.find((item) => this.pageId(item) === pageId)
      : (initial.findLast((item) => !isBlankTab(item.url())) ?? initial.at(-1))
    const tabs = () => {
      const open = pages()
      const visible = open.slice(-100)
      if (page && open.includes(page) && !visible.includes(page)) visible[0] = page
      return visible.map((item) => ({ pageId: this.pageId(item), title: tabLabel(item) }))
    }

    let target: Target | undefined
    let latest: CastFrame | undefined
    let pendingReset = false
    let tabsAt = 0
    let ended = false
    let deadline = Date.now() + FRAME_TIMEOUT_MS
    let wake: (() => void) | undefined
    const notify = () => wake?.()
    const clock = setInterval(notify, preview ? 250 : 1000)
    let nextFrame = 0
    const valid = () =>
      !!page && !page.isClosed() && !ended && !subscription.signal.aborted &&
      this.browsers.context(id) === context && !!context?.pages().includes(page)

    const invalidate = (keepLatest = false) => {
      if (!keepLatest) latest = undefined
      if (!target) return
      this.targets.delete(target.sessionId)
      if (target.lease) void this.release(target.lease.takeoverId)
      target = undefined
    }
    const paintFailed = () => {
      pendingReset = true
      invalidate(true)
      deadline = Date.now() + FRAME_TIMEOUT_MS
      notify()
    }
    const navigated = (frame: Frame) => {
      if (frame !== page?.mainFrame()) return
      pendingReset ||= !!target
      tabsAt = 0
      invalidate()
      deadline = Date.now() + FRAME_TIMEOUT_MS
      notify()
    }
    const closed = () => {
      ended = true
      tabsAt = 0
      invalidate()
      notify()
    }
    const cleanup = () => {
      clearInterval(clock)
      invalidate()
      this.allSubscriptions.delete(subscription)
      this.subscriptions.delete(id)
      signal?.removeEventListener('abort', stop)
      page?.off('close', closed)
      page?.off('framenavigated', navigated)
      notify()
    }
    subscription.signal.addEventListener('abort', cleanup, { once: true })
    page?.on('close', closed)
    page?.on('framenavigated', navigated)

    const cast = page && this.capture(page, subscription.signal, preview, (frame) => {
      if (!valid()) return
      // Screencast dimensions describe the visible CSS surface, even when cropped by the host.
      const { data } = frame
      const viewportWidth = Math.floor(frame.viewportWidth)
      const viewportHeight = Math.floor(frame.viewportHeight)
      if (!Number.isFinite(viewportWidth) || !Number.isFinite(viewportHeight) ||
          viewportWidth < 1 || viewportHeight < 1 || data.length < 1 ||
          data.length > (MAX_FRAME_DATA * 3) / 4) return
      if (target && (target.width !== viewportWidth || target.height !== viewportHeight)) {
        pendingReset = true
        invalidate()
        deadline = Date.now() + FRAME_TIMEOUT_MS
      }
      latest = { ...frame, viewportWidth, viewportHeight }
      notify()
    }, closed)

    let seq = 0
    let lastTabs: string | undefined
    let heartbeatAt = Date.now() + 2000
    try {
      while (!subscription.signal.aborted) {
        const now = Date.now()
        if (now >= tabsAt) {
          tabsAt = now + 1000
          const currentTabs = tabs()
          const tabKey = JSON.stringify(currentTabs)
          if (tabKey !== lastTabs) {
            lastTabs = tabKey
            yield { type: 'tabs', sourceId: id, tabs: currentTabs }
            continue
          }
        }
        if (!valid()) {
          const reason = !context ? 'not-running'
            : !page || page.isClosed() || !pages().includes(page) ? 'no-page'
              : 'capture-failed'
          yield { type: 'unavailable', sourceId: id, reason }
          return
        }
        if (pendingReset) {
          pendingReset = false
          yield { type: 'unavailable', sourceId: id, reason: 'refreshing' }
          continue
        }
        if ((!target?.painted && now >= deadline) ||
            (target && this.expired(target, now))) {
          invalidate()
          yield { type: 'unavailable', sourceId: id, reason: 'capture-failed' }
          return
        }
        if (latest && !target?.inFlight && page && now >= nextFrame) {
          if (preview) nextFrame = now + 200
          const { viewportWidth: width, viewportHeight: height, data, timestamp } = latest
          latest = undefined
          if (!target) {
            target = { preview, page, width, height, sessionId: randomUUID(), painted: false, valid, notify, paintFailed }
            this.targets.set(target.sessionId, target)
          }
          target.inFlight = { seq: ++seq, sentAt: now }
          heartbeatAt = now + 2000
          yield {
            type: 'frame', sourceId: id, pageId: this.pageId(page), sessionId: target.sessionId,
            seq, width, height, at: Math.max(0, Math.round(timestamp)), mimeType: 'image/jpeg',
            data: data.toString('base64'),
          }
          continue
        }
        if (target?.painted && now >= heartbeatAt) {
          heartbeatAt = now + 2000
          yield { type: 'heartbeat', sourceId: id, sessionId: target.sessionId }
          continue
        }
        await new Promise<void>((resolve) => { wake = resolve })
        wake = undefined
      }
    } finally {
      stop()
      await cast
    }
  }

  /** Playwright owns one cast per Page. A reopened panel waits for the previous stop to finish. */
  private capture(page: Page, signal: AbortSignal, preview: boolean, onFrame: (frame: CastFrame) => void, failed: () => void) {
    const before = this.casts.get(page)
    const run = async () => {
      await before
      if (signal.aborted || page.isClosed()) return
      try {
        await page.screencast.start({
          onFrame, size: preview ? { width: 640, height: 480 } : { width: 1280, height: 960 },
          quality: preview ? 60 : 70,
        })
        if (!signal.aborted)
          await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
      } catch {
        failed()
      } finally {
        await page.screencast.stop().catch(() => undefined)
      }
    }
    const cast = run()
    this.casts.set(page, cast)
    return cast
  }

  ack(sessionId: string, seq: number, painted: boolean) {
    const target = this.targets.get(sessionId)
    if (!target || target.inFlight?.seq !== seq || this.expired(target)) return
    if (!painted) return target.paintFailed()
    target.inFlight = undefined
    target.painted = true
    target.notify()
  }

  private expired(target: Target, now = Date.now()) {
    return !!target.inFlight && now - target.inFlight.sentAt >= FRAME_TIMEOUT_MS
  }

  private fresh(target: Target) {
    return target.painted && !this.expired(target) && target.valid()
  }

  /** A Pi operation and manual mirror input must never drive the same tab concurrently. */
  claimForAgent(page: Page) {
    if (page.isClosed() || this.held.has(page)) return null
    this.held.add(page)
    let held = true
    return () => {
      if (held) this.held.delete(page)
      held = false
    }
  }

  takeover(sessionId: string) {
    const target = this.targets.get(sessionId)
    if (!target || target.preview || !this.fresh(target) || this.held.has(target.page)) return null
    const takeoverId = randomUUID()
    this.held.add(target.page)
    target.lease = {
      target,
      takeoverId,
      sequence: 0,
      pending: 0,
      tail: Promise.resolve(),
      keys: new Set(),
      buttons: new Set(),
    }
    this.leases.set(takeoverId, target.lease)
    return takeoverId
  }

  /** 同步撤销权限，等待已经派发的单步结束再抬起按键，期间禁止新接管。 */
  async release(takeoverId: string) {
    const lease = this.leases.get(takeoverId)
    if (!lease) return
    this.leases.delete(takeoverId)
    lease.target.lease = undefined
    const { page } = lease.target
    try {
      await lease.tail
      for (const button of lease.buttons) await page.mouse.up({ button }).catch(() => undefined)
      for (const key of lease.keys) await page.keyboard.up(key).catch(() => undefined)
    } finally {
      this.held.delete(page)
    }
  }

  async command({ takeoverId, sequence, command }: MirrorCommand): Promise<boolean> {
    const lease = this.leases.get(takeoverId)
    if (!lease) return false
    if (!this.fresh(lease.target) || sequence !== lease.sequence + 1 || lease.pending >= 64) {
      void this.release(takeoverId)
      return false
    }
    lease.sequence = sequence
    lease.pending++
    const check = () => {
      if (lease.target.lease !== lease || !this.fresh(lease.target)) throw new Error('接管已结束')
    }
    const task = lease.tail
      .then(async () => {
        const { page } = lease.target
        const options = { waitUntil: 'commit' as const, timeout: 15000 }
        check()
        switch (command.action) {
          case 'input':
            for (const event of command.events) {
              check()
              await this.dispatch(lease, event, check)
            }
            break
          case 'navigate':
            await page.goto(command.url, options)
            break
          case 'reload':
            await page.reload(options)
            break
          case 'back':
            if (!(await page.goBack(options))) throw new Error('没有上一页')
            break
          case 'forward':
            if (!(await page.goForward(options))) throw new Error('没有下一页')
            break
        }
        return true
      })
      .catch(() => {
        void this.release(takeoverId)
        return false
      })
      .finally(() => {
        lease.pending--
      })
    lease.tail = task.then(() => undefined)
    return task
  }

  private async dispatch(lease: Lease, event: MirrorInputEvent, check: () => void) {
    const { page, width, height } = lease.target
    if (event.kind === 'insertText') return page.keyboard.insertText(event.text)
    if (event.kind === 'key' && event.type === 'keyUp') {
      if (lease.keys.has(event.key)) {
        await page.keyboard.up(event.key)
        lease.keys.delete(event.key)
      }
      return
    }
    const modifiers: string[] = []
    try {
      for (const [bit, key] of MODIFIER_KEYS) {
        if ((event.modifiers ?? 0) & bit) {
          check()
          modifiers.push(key)
          await page.keyboard.down(key)
        }
      }
      check()
      if (event.kind === 'key') {
        lease.keys.add(event.key)
        await page.keyboard.down(event.key)
        return
      }
      if (event.x >= width || event.y >= height) throw new Error('坐标超出视口')
      await page.mouse.move(event.x, event.y)
      check()
      if (event.kind === 'wheel') return await page.mouse.wheel(event.deltaX, event.deltaY)
      if (event.type === 'mouseMoved') return
      const button = event.button ?? 'left'
      if (button === 'none') throw new Error('无效的鼠标按键')
      const options = { button, clickCount: event.clickCount ?? 1 }
      if (event.type === 'mousePressed') {
        lease.buttons.add(button)
        await page.mouse.down(options)
      } else if (lease.buttons.has(button)) {
        await page.mouse.up(options)
        lease.buttons.delete(button)
      }
    } finally {
      for (const key of modifiers.reverse()) await page.keyboard.up(key).catch(() => undefined)
    }
  }
}
