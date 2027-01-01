import { createHash } from 'node:crypto'
import type { SnapshotRecord } from '../observation/snapshot.js'
import { browserToolPermission } from '../tools/registry.js'

type WriteKey = { target: string; pageClick?: string }

// The host supplies a filtered, stable target label. Never key a replay decision on a
// temporary element ref, a serialized user argument, or a page-generated instruction.
export function writeKey(name: string, targetLabel?: string, regionHint?: string, url?: string, item?: SnapshotRecord): WriteKey | undefined {
  const permission = browserToolPermission(name)
  if (permission !== 'navigate' && permission !== 'interact') return
  if (name === 'browser_scroll' || name === 'browser_hover') return
  if (name === 'browser_click') {
    // Use filtered, full semantic labels. Truncated approval strings can conflate different rows.
    // Positions and refs change on rerender. A fragment change alone cannot authorize re-submission.
    const target = item ? [item.role, item.name, item.text, item.region, item.column] : [targetLabel, regionHint]
    // A missing receipt can follow a redirect, so its protection must outlive URL changes.
    return {
      target: createHash('sha256').update(JSON.stringify(target)).digest('base64url'),
      pageClick: createHash('sha256').update(JSON.stringify([url?.split('#', 1)[0], target])).digest('base64url'),
    }
  }
  return { target: JSON.stringify([name, targetLabel, regionHint]) }
}

export class ReplayGuard {
  private readonly uncertain = new Set<string>()
  private readonly unconfirmedClicks = new Set<string>()
  private stalled?: string
  private attempts = 0

  markUncertain(key?: WriteKey) {
    if (key) this.uncertain.add(key.target)
  }

  get recovering() { return this.uncertain.size > 0 || this.unconfirmedClicks.size > 0 || this.attempts >= 2 }

  check(key?: WriteKey) {
    if (!key) return
    if (this.uncertain.has(key.target))
      throw new Error('The previous action may have taken effect. Do not repeat it. Inspect the page or ask the user to check.')
    if (key.pageClick && this.unconfirmedClicks.has(key.pageClick))
      throw new Error('No visible progress after the click. Do not repeat it. Check the result or ask the user to inspect it.')
    if (key.target === this.stalled && this.attempts >= 2)
      throw new Error('No visible progress after repeated actions. Stop repeating this step and inspect the page.')
  }

  record(key: WriteKey | undefined, changed: boolean) {
    if (changed) {
      this.stalled = undefined
      this.attempts = 0
    } else if (key?.pageClick) {
      // An unchanged receipt can mean a delayed write. An unrelated mutation cannot clear that risk.
      this.unconfirmedClicks.add(key.pageClick)
    } else if (key) {
      this.attempts = this.stalled === key.target ? this.attempts + 1 : 1
      this.stalled = key.target
    }
  }
}
