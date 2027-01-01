import { TaskTable } from '@solipaw/task-data'
import type { CollectionStats } from '@solipaw/api/desktop'
import type { Collect, CollectionPlan } from '@solipaw/browser-use'

/** Keep verified pages private until the collection finishes or a stop seals its complete prefix. */
export class TableCollection {
  private readonly table = new TaskTable()
  private current?: CollectionStats

  constructor(private readonly publish: (table: TaskTable, partial: boolean) => void) {}

  get stats() { return this.current }

  private finish(reason?: CollectionStats['reason']) {
    if (this.current?.status !== 'running') return
    this.current = { ...this.current, status: reason ? 'partial' : 'complete', ...(reason && { reason }) }
    if (this.current.rows) this.publish(this.table, !!reason)
  }

  /** A synchronous stop precedes signal abortion. Late collect callbacks must not publish again. */
  interrupt() { this.finish('interrupted') }

  async run(plan: CollectionPlan, collect: Parameters<Collect>[1], active: () => boolean, report: () => void) {
    if (this.current) throw new Error('本轮采集已结束。')
    const running = () => this.current?.status === 'running' && active()
    const update = () => {
      this.current = { ...this.table.stats, requested: plan.pages, status: 'running' }
      report()
    }
    update()
    let reason: CollectionStats['reason']
    try {
      reason = await collect({
        active: running,
        append: page => {
          if (!running()) return 'interrupted'
          const result = this.table.append(page)
          if (result === 'ok') update()
          return result
        },
      })
    } catch {
      reason = 'unavailable'
    }
    if (this.stats?.status !== 'running') return this.current!
    if (!active()) reason = 'interrupted'
    if (!reason && this.table.stats.pages !== plan.pages) reason = 'unavailable'
    this.finish(reason)
    report()
    return this.current!
  }
}
