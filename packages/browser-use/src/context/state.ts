import type { SnapshotRecord } from '../observation/snapshot.js'
import { ReplayGuard, writeKey } from '../recovery/guard.js'
import { compareObservations, inspectObservation, type Observation } from '../verification/evidence.js'

export { browserBudget } from './budget.js'
export { compactBrowserContext } from './compact.js'

export interface BrowserCheckpoint {
  actions: number
  observations: number
  unchanged: number
  uncertain: number
  blocked: number
  outcome: 'idle' | 'observed' | 'pending' | 'changed' | 'unchanged' | 'uncertain' | 'interrupted'
  summary: string
}

const summaries = {
  idle: '尚未观察',
  observed: '已读取页面',
  pending: '操作已发出，等待核对',
  changed: '页面有变化，需核对预期结果',
  unchanged: '未观察到页面变化',
  uncertain: '操作结果无法确认，禁止重放',
  interrupted: '人工接管后需重新读取页面',
} as const

/** Per-turn evidence and replay state. Only checkpoint is safe to persist. */
export class BrowserTaskState {
  private readonly guard = new ReplayGuard()
  private readonly counts = { actions: 0, observations: 0, unchanged: 0, uncertain: 0, blocked: 0 }
  private outcome: BrowserCheckpoint['outcome'] = 'idle'
  private previous?: Observation
  private pending?: { key: ReturnType<typeof writeKey>; targetLabel?: string }
  private note = ''

  get checkpoint(): BrowserCheckpoint {
    return { ...this.counts, outcome: this.outcome, summary: summaries[this.outcome] }
  }

  get recovering() { return this.guard.recovering || this.outcome === 'interrupted' || this.outcome === 'uncertain' }
  get feedback() { return this.note }

  beforeAction(name: string, targetLabel?: string, regionHint?: string, url?: string, item?: SnapshotRecord) {
    try {
      const key = writeKey(name, targetLabel, regionHint, url, item)
      if (key && this.pending) throw new Error('A previous action is awaiting verification. Take a new snapshot first.')
      this.guard.check(key)
    } catch (error) {
      this.counts.blocked++
      throw error
    }
  }

  dispatched(name: string, targetLabel?: string, regionHint?: string, commit?: () => void, url?: string, item?: SnapshotRecord) {
    if (this.pending) this.uncertain()
    const previous = this.outcome
    this.counts.actions++
    this.outcome = 'pending'
    try {
      commit?.()
    } catch {
      // No driver call was made. Do not turn a storage error into a phantom write.
      this.counts.actions--
      this.outcome = previous
      throw new Error('无法保存操作状态，已阻止此次操作。')
    }
    this.pending = { key: writeKey(name, targetLabel, regionHint, url, item), targetLabel }
    this.note = 'Action dispatched. Await a fresh snapshot before drawing a conclusion.'
  }

  observe(text: string) {
    const previous = this.previous
    const next = inspectObservation(text)
    this.previous = next
    this.counts.observations++
    const action = this.pending
    this.pending = undefined
    if (!previous || !action) {
      this.outcome = 'observed'
      this.note = action ? 'Current page observed. No prior snapshot for comparison.' : ''
      if (this.guard.recovering) this.note = 'Do not repeat unverified or stalled actions.'
      return
    }
    const diff = compareObservations(previous, next, action.targetLabel)
    this.guard.record(action.key, diff.changed)
    this.outcome = diff.changed ? 'changed' : 'unchanged'
    if (!diff.changed) this.counts.unchanged++
    const notes = [
      diff.changed
        ? 'Page changed. ' + diff.added + ' lines added and ' + diff.removed + ' removed.'
        : 'No visible change. Check the expected result before proceeding.',
    ]
    if (diff.targetStateChanged) notes.push('Target control state changed.')
    if (diff.notices) notes.push('Inspect new page notices or dialogs.')
    if (diff.truncated) notes.push('Partial observation only.')
    if (this.guard.recovering) notes.push('Do not repeat unverified or stalled actions.')
    notes.push('A page change alone does not prove success.')
    this.note = notes.join(' ')
  }

  uncertain() {
    if (!this.pending) return
    this.guard.markUncertain(this.pending.key)
    this.pending = undefined
    this.counts.uncertain++
    this.previous = undefined
    this.outcome = 'uncertain'
    this.note = 'This action may have taken effect. Do not repeat it. Request a new snapshot.'
  }

  invalidate() {
    this.uncertain()
    this.previous = undefined
    this.outcome = 'interrupted'
    this.note = 'Control changed. Discard old references and observe again before proceeding.'
  }
}
