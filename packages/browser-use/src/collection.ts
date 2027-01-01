import type { Page } from 'playwright-core'
import { continuesPagination, paginationStep, type PaginationStep } from './observation/pagination.js'
import { nextPageRef, snapshotTable } from './observation/table.js'
import type { renderSnapshot } from './observation/snapshot.js'

type Snapshot = ReturnType<typeof renderSnapshot>
type Table = NonNullable<ReturnType<typeof snapshotTable>>
type Reason = 'interrupted' | 'schema' | 'limit' | 'empty' | 'unavailable' | 'next' | 'stale'
export interface CollectionPlan { pages: number; columns: number; first?: PaginationStep }
export interface CollectionSink {
  active(): boolean
  append(table: Table): 'ok' | Reason
}
export type Collect = (
  plan: CollectionPlan, run: (sink: CollectionSink) => Promise<Reason | undefined>,
) => Promise<{ pages: number; rows: number; columns: number; duplicates: number; status: string; reason?: Reason }>

interface Source {
  page: Page
  snapshot(): Snapshot | undefined
  fresh(): Promise<boolean>
  advance(ref: string, signal?: AbortSignal): Promise<void>
}

/** Run within a single tool call. No intermediate observations are returned to Pi. */
export async function collectTable(source: Source, request: Collect, pages: number, next?: string, signal?: AbortSignal) {
  const initial = source.snapshot()
  const firstTable = initial && snapshotTable(initial)
  if (!initial || !firstTable?.rows.length) throw new Error('请先读取包含单个完整表格的页面。')
  const first = next && initial.records.some(item => item.ref === next && item.role === 'link')
    ? await paginationStep(source.page, next, signal) : undefined
  if (pages > 1 && (!first || first.to.length > 2048)) throw new Error('无法确认连续分页链接，请核对当前页面。')
  if (source.snapshot() !== initial || !await source.fresh()) throw new Error('页面已变化，请重新读取。')

  return request({ pages, columns: firstTable.headers.length, first }, async sink => {
    let ref = next
    let cursor = first
    for (let index = 0; index < pages; index++) {
      signal?.throwIfAborted()
      if (!sink.active()) return 'interrupted'
      const snapshot = source.snapshot()
      if (!snapshot || (!index && snapshot !== initial) || !await source.fresh()) return 'stale'
      const table = index ? snapshotTable(snapshot) : firstTable
      if (!table) return 'schema'
      if (!sink.active() || source.snapshot() !== snapshot) return 'interrupted'
      const result = sink.append(table)
      if (result !== 'ok') return result
      if (index + 1 === pages) return
      if (!cursor) return 'next'
      if (index) {
        ref = await nextPageRef(source.page, snapshot, cursor, signal)
        const candidate = ref && await paginationStep(source.page, ref, signal)
        if (!candidate || !continuesPagination(cursor, candidate)) return 'next'
        cursor = candidate
      }
      if (!ref || !sink.active()) return 'interrupted'
      if (source.snapshot() !== snapshot || !await source.fresh()) return 'stale'
      await source.advance(ref, signal)
    }
  })
}
