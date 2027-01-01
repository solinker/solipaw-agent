import { createHash } from 'node:crypto'
import type { Page } from 'playwright-core'
import { continuesPagination, paginationStep, type PaginationStep } from './pagination.js'
import { segment } from './query.js'
import type { renderSnapshot, SnapshotRecord } from './snapshot.js'

type Snapshot = ReturnType<typeof renderSnapshot>
const dataRoles = new Set(['cell', 'gridcell', 'rowheader'])
const textRoles = new Set(['text', 'link', 'paragraph', 'generic'])

function complete(snapshot: Snapshot) {
  return !snapshot.truncated && !snapshot.view?.within && !snapshot.view?.offset &&
    !snapshot.records.some(record => record.folded)
}

// Only a single, unambiguous layer of column headers. Never collect display metadata,
// hidden links, editor values, ref strings or the model's rendering of the table.
export function snapshotTable(snapshot: Snapshot) {
  if (!complete(snapshot)) return
  const { records } = snapshot
  const index = records.findIndex(item => item.role === 'table' || item.role === 'grid')
  if (index < 0 || records.some((item, i) => item.role === 'treegrid' ||
      (i !== index && (item.role === 'table' || item.role === 'grid')))) return
  const table = records[index]
  const headings: SnapshotRecord[] = []
  const rows: string[][] = []
  for (let i = index + 1; i < table.end; i++) {
    const row = records[i]
    if (row.redacted) return
    if (row.role === 'rowgroup' && row.depth === table.depth + 1) continue
    if (row.role === 'caption' && row.depth === table.depth + 1 && i + 1 === row.end) continue
    if (row.role !== 'row' || row.text) return
    const values: string[] = []
    for (let j = i + 1; j < row.end;) {
      const cell = records[j]
      if (cell.depth !== row.depth + 1 || (rows.length ? !dataRoles.has(cell.role) : cell.role !== 'columnheader')) return
      for (let k = j; k < cell.end; k++) {
        const item = records[k]
        if (item.redacted || item.repeated || (k !== j && !textRoles.has(item.role)) ||
            (item.name && item.text && item.name !== item.text) || (item.end > k + 1 && (item.name || item.text))) return
      }
      // A spanning cell may have the right ordinal yet cover the wrong columns.
      if (!rows.length) headings.push(cell)
      else {
        const heading = headings[values.length]
        if (!heading || (heading.box && cell.box &&
          (Math.abs(heading.box.x - cell.box.x) > 1 || Math.abs(heading.box.width - cell.box.width) > 1))) return
      }
      values.push(segment(records, j, cell.end))
      j = cell.end
    }
    if (!values.length || values.length !== headings.length) return
    rows.push(values)
    i = row.end - 1
  }
  const headers = rows.shift()
  if (!headers || headers.some(name => !name) || new Set(headers).size !== headers.length) return
  return { headers, rows }
}

// The digest narrows local work only. Authority comes from the original grant
// and a live, unique link to precisely the approved numeric successor.
export async function nextPageRef(page: Page, snapshot: Snapshot, previous: PaginationStep, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (!complete(snapshot) || page.url() !== previous.to) return
  const candidates: string[] = []
  for (const item of snapshot.records) {
    if (item.role !== 'link' || !item.ref || !snapshot.refs.has(item.ref) || item.redacted || !item.name) continue
    if (createHash('sha256').update(item.name).digest('base64url') !== previous.labelDigest) continue
    candidates.push(item.ref)
    if (candidates.length > 8) return
  }
  let found: string | undefined
  for (const ref of candidates) {
    const step = await paginationStep(page, ref, signal)
    if (!step || !continuesPagination(previous, step)) continue
    if (found) return
    found = ref
  }
  if (page.url() === previous.to) return found
}
