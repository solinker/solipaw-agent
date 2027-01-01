import { invalid } from '../tools/define.js'
import type { renderSnapshot, SnapshotRecord } from './snapshot.js'

type Snapshot = ReturnType<typeof renderSnapshot>
const maxResponse = 12_000
const cellRoles = new Set(['cell', 'gridcell', 'columnheader', 'rowheader'])
const itemRoles = new Set(['listitem', 'article'])

export function segment(records: SnapshotRecord[], start: number, end: number) {
  const values: string[] = []
  for (let i = start; i < end; i++) {
    const record = records[i]
    if (i > start && (itemRoles.has(record.role) || record.role === 'row')) {
      i = record.end - 1
      continue
    }
    if (record.name) values.push(record.name)
    if (record.text && record.text !== record.name) values.push(record.text)
  }
  return values.join(' ')
}

function row(records: SnapshotRecord[], index: number) {
  const item = records[index]
  const cells: string[] = []
  let header = false
  for (let i = index + 1; i < item.end; i++) {
    const child = records[i]
    if (cellRoles.has(child.role)) {
      cells.push(segment(records, i, child.end))
      header ||= child.role === 'columnheader'
      i = child.end - 1
    } else if (child.role === 'row') i = child.end - 1
  }
  return { ref: item.ref, header, cells, ...(!cells.length && { text: segment(records, index, item.end) }) }
}

function publicRecord(record: SnapshotRecord) {
  const { ref, role, name, text, region, state, repeated, folded } = record
  return { ref, role, name, text, region, state, repeated, folded }
}

/** Query only the bounded, approved snapshot index. Never parse model-visible strings as refs. */
export function querySnapshot(snapshot: Snapshot, name: string, args: Record<string, unknown>): string {
  const { records } = snapshot
  const within = args.within
  const start = within === undefined ? 0 : records.findIndex(entry => entry.ref === within)
  if (start < 0) throw new Error('区域引用已失效，请重新读取页面快照。')
  const end = within === undefined ? records.length : records[start].end
  const offset = Number(args.offset ?? 0)
  const limit = Number(args.limit ?? 20)
  if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 50) throw invalid()
  const find = name === 'browser_find'
  if (find ? typeof args.query !== 'string' || !args.query.trim() :
    name !== 'browser_extract' || !['rows', 'items', 'text'].includes(String(args.kind))) throw invalid()
  const query = find ? String(args.query).toLowerCase().trim().replace(/\s+/g, ' ') : ''
  const matches: object[] = []
  for (let i = start; i < end; i++) {
    const item = records[i]
    if (find) {
      if (!item.ref || (args.role && args.role !== item.role)) continue
      if ([item.name, item.text, item.region, item.column].some(value => value?.toLowerCase().includes(query))) {
        const { regionRef, column, columnRef, box, viewport, pointer } = item
        matches.push({ ...publicRecord(item), regionRef, column, columnRef, box, viewport, pointer })
      }
    } else if (args.kind === 'rows') {
      if (item.role === 'row') matches.push(row(records, i))
    } else if (args.kind === 'items') {
      if (itemRoles.has(item.role)) matches.push({ ref: item.ref, text: segment(records, i, item.end) })
    } else if (item.name || item.text) matches.push(publicRecord(item))
  }
  const page: object[] = []
  let budget = maxResponse
  for (const record of matches.slice(offset, offset + limit)) {
    budget -= JSON.stringify(record).length + 1
    if (budget < 0) {
      if (!page.length) throw new Error('单条记录过长，请使用更小的区域引用提取文字。')
      break
    }
    page.push(record)
  }
  return JSON.stringify({
    source: 'approved_snapshot', untrusted: true, records: page, offset,
    snapshotWithin: snapshot.view?.within, snapshotOffset: snapshot.view?.offset, nextSnapshotOffset: snapshot.nextOffset,
    nextOffset: offset + page.length < matches.length ? offset + page.length : null,
    total: matches.length, snapshotTruncated: snapshot.truncated,
  })
}
