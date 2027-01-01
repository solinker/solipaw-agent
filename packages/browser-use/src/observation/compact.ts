import type { SnapshotRecord } from './snapshot.js'

export interface SnapshotView {
  within?: string
  offset?: number
}

const containers = new Set(['article', 'listitem', 'group', 'dialog', 'alertdialog', 'form', 'region', 'navigation',
  'toolbar', 'table', 'grid', 'treegrid', 'list', 'main', 'complementary', 'banner', 'contentinfo', 'row', 'rowgroup', 'generic'])

export function canScope(record: SnapshotRecord, index: number) {
  return containers.has(record.role) && (record.role !== 'generic' ||
    (record.end > index + 1 && (!record.regionRef || record.regionRef === record.ref)))
}

// Fold only named, passive blocks. Keep buttons, forms, rows, status messages and
// mixed content visible. An explicit region read always expands the chosen block.
export function foldable(item: SnapshotRecord, children: unknown[], within?: string) {
  if (within || !item.ref || !item.name || item.state || item.pointer ||
      !['region', 'navigation', 'complementary'].includes(item.role)) return false
  let size = 0
  for (const child of children) {
    if (typeof child === 'string') size += child.length + 5
    else if (passiveParagraph(child)) size += child.text.length + 24
    else return false
  }
  // A passive panel taking roughly an eighth of a snapshot can crowd out controls.
  return size > 3000
}

function passiveParagraph(value: unknown): value is { text: string; ref?: string } {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return item.role === 'paragraph' && typeof item.text === 'string' && item.text.length > 0 &&
    Object.keys(item).every(key => ['role', 'ref', 'box', 'text'].includes(key))
}

// Compare only adjacent, complete siblings. Never merge distinct rows, controls,
// headings, or text that happens to share the same truncated prefix.
export function repetitions(entries: unknown[], index: number, fields: Set<string>) {
  const item = entries[index]
  if (!passiveParagraph(item) || fields.has(item.ref ?? '')) return 1
  let end = index + 1
  while (end < entries.length) {
    const next = entries[end]
    if (!passiveParagraph(next) || next.text !== item.text || fields.has(next.ref ?? '')) break
    end++
  }
  return end - index
}
