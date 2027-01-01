import type { SnapshotRecord } from './snapshot.js'

const containers = new Set(['article', 'row', 'listitem', 'group', 'dialog', 'alertdialog', 'form', 'region', 'navigation', 'toolbar'])
const tables = new Set(['table', 'grid', 'treegrid'])
const cells = new Set(['rowheader', 'columnheader', 'cell', 'gridcell'])
const labels = new Set(['text', 'paragraph', 'generic'])
const recordsWithOwnTitle = new Set(['row', 'article', 'listitem'])

interface Region {
  title: string
  ref?: string
  strong: boolean
}

// An anchor nested in a cell is often the row label. Use only filtered text,
// skipping other controls and any inner table.
function cellTitle(records: SnapshotRecord[], index: number) {
  const cell = records[index]
  if (cell.name || cell.text) return cell.name || cell.text
  for (let i = index + 1; i < cell.end; i++) {
    const item = records[i]
    if (!labels.has(item.role) && item.role !== 'link' && item.role !== 'heading') {
      i = item.end - 1
      continue
    }
    if (item.name || item.text) return item.name || item.text
  }
}

// Traverse transparent wrappers inside a card, but never borrow a nested card's title.
// A generic status beside the button must not override a heading in a sibling wrapper.
function regionOf(records: SnapshotRecord[], index: number, parent?: Region): Region | undefined {
  const owner = records[index]
  const generic = owner.role === 'generic'
  if ((!generic && !containers.has(owner.role)) || owner.end === index + 1) return parent
  let heading = ''
  let multiple = false
  let fallback = ''
  const row: string[] = []
  for (let i = index + 1; i < owner.end; i++) {
    const item = records[i]
    if (containers.has(item.role) || tables.has(item.role)) {
      i = item.end - 1
      continue
    }
    const label = item.name || item.text
    if (owner.role === 'row' && cells.has(item.role)) {
      const title = cellTitle(records, i)
      if (title) row.push(title)
      i = item.end - 1
    } else if (item.role === 'heading' && label) {
      if (heading && heading !== label) multiple = true
      heading = label
    } else if (label && labels.has(item.role) && !item.pointer && (!generic || item.depth === owner.depth + 1)) {
      fallback ||= label
    }
  }
  const title = (!multiple && heading) || owner.name || row.join(' · ') || (!multiple && fallback)
  if (!title) return parent
  if (generic && parent?.title === title) return parent
  if ((generic || owner.role === 'group') && parent?.strong && !heading && !owner.name) return parent
  return { title, ref: owner.ref, strong: !!heading || recordsWithOwnTitle.has(owner.role) }
}

// Only infer columns from one complete header row with a one-to-one alignment.
// A spanning cell, another header tier or a nested table is not a positional match.
function tableColumns(records: SnapshotRecord[], index: number) {
  const rows: number[][] = []
  for (let i = index + 1; i < records[index].end; i++) {
    const item = records[i]
    if (tables.has(item.role)) {
      i = item.end - 1
    } else if (item.role === 'row') {
      rows.push([])
    } else if (cells.has(item.role) && rows.length) {
      rows.at(-1)!.push(i)
      i = item.end - 1
    }
  }
  const [headers, ...body] = rows
  if (!headers?.length || !headers.every(i => records[i].role === 'columnheader') ||
      body.some(row => row.some(i => records[i].role === 'columnheader'))) return
  const labels = headers.map(i => cellTitle(records, i))
  for (const row of body) {
    if (row.length !== headers.length || !row.every((index, i) => {
      const cell = records[index].box
      const header = records[headers[i]].box
      return cell && header && Math.abs(cell.x - header.x) <= 1 && Math.abs(cell.width - header.width) <= 1
    })) continue
    for (const [i, index] of row.entries()) {
      const label = labels[i]
      if (!label) continue
      const cell = records[index]
      cell.column = label.slice(0, 200)
      cell.columnRef = records[headers[i]].ref
    }
  }
}

/** Associate controls with the nearest useful origin in the filtered, bounded tree. */
export function annotateStructure(records: SnapshotRecord[]) {
  const titles = new Map<number, string>()
  const parents: { region?: Region; cell?: SnapshotRecord }[] = []
  for (const [index, item] of records.entries()) {
    parents.length = item.depth
    const parent = parents.at(-1)
    const table = tables.has(item.role)
    if (table) tableColumns(records, index)
    const region = table ? undefined : regionOf(records, index, parent?.region)
    const cell = table || item.role === 'row' ? undefined : cells.has(item.role) ? item : parent?.cell
    if (region) {
      if (region !== parent?.region) titles.set(index, region.title)
      item.region = region.title.slice(0, 200)
      item.regionRef = region.ref
    }
    if (cell?.column) {
      item.column = cell.column
      item.columnRef = cell.columnRef
    }
    parents.push({ region, cell })
  }
  return titles
}
