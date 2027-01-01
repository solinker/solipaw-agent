import type { ObservationFreshness } from '../verification/freshness.js'
import type { Page } from 'playwright-core'
import { canScope, type SnapshotView } from './compact.js'
import { editableRefs, renderSnapshot, type SnapshotRecord } from './snapshot.js'
import { waitForStable } from './stability.js'

type Snapshot = ReturnType<typeof renderSnapshot>
const expired = () => new Error('区域或续读位置已失效，请重新读取页面快照。')

export interface ReadPlan {
  view: SnapshotView
  root?: SnapshotRecord
  label?: string
  prefix?: string
}

// Only a container actually printed in the current observation can start a new
// scope. A continuation is valid only at the next boundary of that same scope.
export function planRead(view: SnapshotView, previous?: Snapshot): ReadPlan {
  const { within, offset } = view
  if (offset && (!previous || offset !== previous.nextOffset || within !== previous.view?.within)) throw expired()
  let root: SnapshotRecord | undefined
  if (within) {
    // A new main document can have prefixed refs. Authority comes from the
    // approved index and the actual owner frame, never from the spelling.
    if (!previous?.refs.has(within)) throw expired()
    const index = previous.records.findIndex(record => record.ref === within)
    if (index < 0 || !canScope(previous.records[index], index)) throw expired()
    root = previous.records[index]
  }
  return { view, root, prefix: offset ? previous?.nextDigest : undefined, label: within && previous?.refs.get(within) }
}

export function sameView(snapshot: Snapshot): ReadPlan | undefined {
  const view = snapshot.view
  if (!view?.within && !view?.offset) return
  return { view, root: view.within ? snapshot.records[0] : undefined, prefix: snapshot.startDigest,
    label: view.within && snapshot.refs.get(view.within) }
}

export function checkPrefix(snapshot: Snapshot, plan?: ReadPlan) {
  if (plan?.prefix !== snapshot.startDigest) throw expired()
}

function safeRoot(element: Element) {
  if (!element.isConnected || element.ownerDocument !== document) return false
  for (let node: Element | null = element; node;) {
    if (node.closest('iframe,frame,object,embed,input,textarea,select,[contenteditable],[role="textbox"],[role="searchbox"],[aria-hidden="true"]')) return false
    const tree = node.getRootNode()
    node = tree instanceof ShadowRoot ? tree.host : null
  }
  return true
}

// Local observations never serialize the rest of the document. Playwright's
// per-field AX reads replace its active ref map, so obtain a non-ref locator
// before them when necessary and check the original DOM identity on both sides.
export async function readRegion(page: Page, plan: ReadPlan, settle: boolean, signal?: AbortSignal, freshness?: ObservationFreshness) {
  const { view, root } = plan
  if (!root || !view.within) throw expired()
  const locator = page.getByRef(view.within)
  const options = { timeout: 1500, signal }
  const handle = await locator.elementHandle(options)
  try {
    if (await handle.ownerFrame() !== page.mainFrame() || !await handle.evaluate(safeRoot)) throw expired()
    const viewport = settle ? await waitForStable(page, signal, handle) : undefined
    await freshness?.begin(page, view.within, signal)
    const scoped = await locator.locator('[contenteditable],input[role],textarea[role]').count()
      ? await locator.normalize() : locator
    const fields = await editableRefs(scoped, signal)
    if (!await scoped.evaluate((node, original) => node === original, handle, options)) throw expired()
    const nodes = await scoped.ariaSnapshotJSON({ mode: 'ai', boxes: true, ...options })
    if (!Array.isArray(nodes) || nodes.length !== 1 || nodes[0]?.ref !== view.within ||
        !await handle.evaluate(safeRoot) || !await locator.evaluate((node, original) => node === original, handle, options)) throw expired()
    const result = renderSnapshot(nodes, fields, viewport, view)
    const current = result.records[0]
    if (!current || current.ref !== view.within || current.role !== root.role || current.name !== root.name) throw expired()
    checkPrefix(result, plan)
    return result
  } finally {
    await handle.dispose().catch(() => undefined)
  }
}
