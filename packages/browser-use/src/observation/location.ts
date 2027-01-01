import type { SnapshotRecord } from './snapshot.js'

export interface Box { x: number; y: number; width: number; height: number }
export type Viewport = Pick<Box, 'width' | 'height'>

// Copy only bounded CSS geometry from Playwright. Never forward a raw driver object.
export function snapshotBox(value: unknown): Box | undefined {
  if (!value || typeof value !== 'object') return
  const { x, y, width, height } = value as Box
  if (![x, y, width, height].every(n => Number.isFinite(n) && Math.abs(n) <= 1e7) || width <= 0 || height <= 0) return
  return { x, y, width, height }
}

export function placement(box: Box, viewport?: Viewport) {
  if (!viewport || !(viewport.width > 0 && viewport.height > 0)) return
  const { x, y, width, height } = box
  if (x + width <= 0 || y + height <= 0 || x >= viewport.width || y >= viewport.height) return 'outside'
  if (x < 0 || y < 0 || x + width > viewport.width || y + height > viewport.height) return 'partial'
  return 'inside'
}

const controls = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'spinbutton', 'checkbox', 'radio',
  'menuitem', 'menuitemcheckbox', 'menuitemradio', 'switch', 'slider', 'tab', 'option', 'treeitem'])

export function boxLabel({ x, y, width, height }: Box) {
  return [x, y, width, height].join(',')
}

// Keep positions out of replay keys and progress evidence. Bind position only when
// a name and its semantic context alone cannot distinguish the observed control.
export function locationHints(records: SnapshotRecord[]) {
  const names = new Map<string, number>()
  const contexts = new Map<string, number>()
  const candidates = []
  for (const [index, item] of records.entries()) {
    if (!item.ref || (!item.pointer && !controls.has(item.role))) continue
    const name = JSON.stringify([item.role, item.name || item.text])
    const context = JSON.stringify([name, item.region, item.column])
    names.set(name, (names.get(name) ?? 0) + 1)
    contexts.set(context, (contexts.get(context) ?? 0) + 1)
    candidates.push({ index, item, name, context })
  }
  const hints = new Map<number, string>()
  for (const { index, item, name, context } of candidates) {
    const repeated = names.get(name)! > 1
    let hint = item.pointer ? ' [cursor=pointer]' : ''
    if (repeated && item.regionRef) hint += ' [region=' + item.regionRef + ']'
    if (repeated && item.columnRef) hint += ' [column=' + item.columnRef + ']'
    if (item.box && ((!item.name && !item.text) || contexts.get(context)! > 1)) {
      item.positionBound = true
      hint += ' [box=' + boxLabel(item.box) + ']'
    }
    if (item.viewport && item.viewport !== 'inside') hint += ' [viewport=' + item.viewport + ']'
    if (hint) hints.set(index, hint)
  }
  return hints
}
