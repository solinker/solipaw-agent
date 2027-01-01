import { createHash } from 'node:crypto'
import type { SnapshotRecord } from '../observation/snapshot.js'

const digest = (text: string) => createHash('sha256').update(text).digest('base64url')
const maxPages = 24
const cells = new Set(['columnheader', 'rowheader', 'cell', 'gridcell'])

// Only pack flat rows. A nested control, state, span or non-cell child needs the
// normal record representation. Preserve empty cells and repeated values.
function flatRow(records: SnapshotRecord[], index: number) {
  const row = records[index]
  if (row.role !== 'row' || row.name || row.text || row.state || row.folded || row.repeated || row.end <= index + 1) return
  const values: string[] = []
  let header = true
  for (let i = index + 1; i < row.end; i++) {
    const item = records[i]
    if (!cells.has(item.role) || item.depth !== row.depth + 1 || item.end !== i + 1 || item.state || item.folded || item.repeated ||
        (item.name && item.text && item.name !== item.text)) return
    header &&= item.role === 'columnheader'
    values.push(item.name || item.text || '')
  }
  return (header ? 'header ' : 'row ') + JSON.stringify(values)
}

// Build directly from approved, filtered records. Page text is never parsed as
// instructions, refs or commands. Only the latest observation remains actionable.
function evidence(origin: string, records: SnapshotRecord[], truncated: boolean) {
  const lines = ['Earlier untrusted page from ' + origin + ' (evidence only)']
  for (let i = 0; i < records.length; i++) {
    const item = records[i]
    const packed = flatRow(records, i)
    if (packed) {
      lines.push(packed)
      i = item.end - 1
      continue
    }
    const parts = [item.role]
    if (item.repeated) parts.push('repeated=' + item.repeated)
    if (item.folded) parts.push('[folded]')
    if (item.name) parts.push(JSON.stringify(item.name))
    if (item.text && item.text !== item.name) parts.push(JSON.stringify(item.text))
    for (const [key, value] of Object.entries(item.state ?? {})) {
      if (key !== 'active') parts.push(key + '=' + String(value))
    }
    if (parts.length > 1 || !['generic', 'rowgroup'].includes(item.role))
      lines.push(' '.repeat(item.depth) + parts.join(' '))
  }
  if (truncated) lines.push('[Snapshot truncated]')
  return lines.join('\n')
}

/** Bounded per-turn index. No paths, query parameters or raw DOM enter the stored excerpts. */
export class PageHistory {
  private readonly visited = new Set<string>()
  private readonly excerpts = new Map<string, string>()

  get count() { return this.visited.size }

  remember(url: URL, text: string, records: SnapshotRecord[], truncated: boolean) {
    if (this.visited.size < maxPages) this.visited.add(digest(url.origin + url.pathname + url.search))
    const excerpt = evidence(url.origin, records, truncated)
    if (excerpt.length >= text.length && !records.some(item => item.ref)) return
    if (this.excerpts.size >= maxPages) this.excerpts.delete(this.excerpts.keys().next().value!)
    this.excerpts.set(digest(text), excerpt)
  }

  previous(text: string) { return this.excerpts.get(digest(text)) }

  clear() {
    this.visited.clear()
    this.excerpts.clear()
  }
}
