import { createHash } from 'node:crypto'
import type { Locator, Page } from 'playwright-core'
import { locationHints, placement, snapshotBox, type Box, type Viewport } from './location.js'
import { foldable, repetitions, type SnapshotView } from './compact.js'
import { annotateStructure } from './structure.js'

/** An editable region and an input with a custom ARIA role can appear as ordinary text.
 * Resolve these exceptional refs through Playwright without requesting their DOM values. */
export async function editableRefs(page: Page | Locator, signal?: AbortSignal) {
  // A zero-size editor can still contribute text to its accessible parent.
  const fields = await page.locator('[contenteditable],input[role],textarea[role]').all()
  if (fields.length > 64) throw new Error('Too many editable regions')
  // Playwright can flatten an editor into the accessible name of a cell or link,
  // omitting the editor's own ref. Redact these ancestor subtrees in the same scope.
  if (fields.length) {
    const ancestors = await page.locator(
      ':is(td,th,caption,a,button,p,h1,h2,h3,h4,h5,h6,[role="cell"],[role="gridcell"],[role="rowheader"],' +
      '[role="columnheader"],[role="link"],[role="button"]):has([contenteditable],input[role],textarea[role])'
    ).all()
    if (ancestors.length > 128) throw new Error('Too many editable ancestors')
    fields.push(...ancestors)
  }
  const snapshots = await Promise.all(fields.map(field =>
    field.ariaSnapshotJSON({ mode: 'ai', depth: 1, timeout: 1500, signal })))
  const refs = new Set<string>()
  for (const nodes of snapshots) {
    if (!Array.isArray(nodes)) throw new Error('Missing control metadata')
    for (const node of nodes) if (typeof node?.ref === 'string') refs.add(node.ref)
  }
  return refs
}

// Keep the current page's visible text, omitting form values, hrefs, frame trees and diagnostics.
const editable = new Set(['textbox', 'searchbox', 'spinbutton', 'combobox', 'slider'])
const maxChars = 24_000

const states = ['disabled', 'checked', 'selected', 'expanded', 'pressed', 'invalid', 'active'] as const

function shortLabel(name: string) {
  return !name || /@|:\/\/|\d{5}|[a-z0-9_=-]{18}|[[\]{}]/i.test(name) ? '' : name.slice(0, 36)
}

export interface SnapshotRecord {
  role: string
  ref?: string
  name?: string
  text?: string
  state?: Record<string, boolean>
  region?: string
  regionRef?: string
  column?: string
  columnRef?: string
  pointer?: true
  box?: Box
  viewport?: ReturnType<typeof placement>
  positionBound?: boolean
  repeated?: number
  folded?: boolean
  /** Internal only. A filtered cell must never be mistaken for a genuine empty value. */
  redacted?: true
  depth: number
  /** Exclusive boundary of this subtree in the flat, already filtered snapshot. */
  end: number
}

function indexTargets(records: SnapshotRecord[], titles: Map<number, string>) {
  const refs = new Map<string, string>()
  const identities = new Map<string, string>()
  const regionHints = new Map<string, string>()
  const ancestors: string[] = []
  for (const [index, item] of records.entries()) {
    ancestors.length = item.depth
    // The ref can survive a virtualized list reusing a DOM node for a different record.
    // Compare full labels, state and semantic ancestry, not the shortened approval label.
    const key = createHash('sha256').update(JSON.stringify([
      ancestors.at(-1), item.role, item.ref, item.name, item.text, titles.get(index),
      item.column, item.columnRef, item.state, item.pointer, item.positionBound ? item.box : undefined,
    ])).digest('base64url')
    ancestors.push(key)
    if (!item.ref) continue
    const name = shortLabel(item.name ?? '')
    refs.set(item.ref, name ? item.role + ' “' + name + '”' : item.role)
    identities.set(item.ref, key)
    const hints = [item.region, item.column].map(value => shortLabel(value ?? '')).filter(value => value && value !== name)
    if (hints.length) regionHints.set(item.ref, hints.join(' · '))
  }
  return { refs, identities, regionHints }
}

export function renderSnapshot(nodes: unknown[], fields = new Set<string>(), viewport?: Viewport, view?: SnapshotView) {
  const lines: string[] = []
  const records: SnapshotRecord[] = []
  const offset = view?.offset ?? 0
  const path: { record: SnapshotRecord; line: string }[] = []
  let prefix = createHash('sha256')
  let cursor = 0
  let startDigest: string | undefined
  let nextOffset: number | undefined
  let truncated = offset > 0
  let stopped = false
  // Reserve room for scope and continuation metadata, including the truncation marker.
  const budget = view ? maxChars - 160 : maxChars
  let remaining = budget

  function clean(text: string, limit: number) {
    const normalized = text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()
    if (normalized.length > limit) truncated = true
    return normalized.slice(0, limit)
  }

  function append(record: SnapshotRecord, line: string) {
    remaining -= line.length + 1
    records.push(record)
    lines.push(line)
    record.end = records.length
  }

  function walk(entries: unknown[], depth: number, rawDepth = depth) {
    if (rawDepth > 40) {
      if (entries.length) truncated = true
      return
    }
    const indent = '  '.repeat(depth)
    for (let i = 0; i < entries.length && !stopped; i++) {
      const node = entries[i]
      if (!node || typeof node !== 'object' && typeof node !== 'string') continue
      const plain = typeof node === 'string'
      const entry: Record<string, unknown> = plain ? { role: 'text', text: node } : node as Record<string, unknown>
      const role = typeof entry.role === 'string' && /^[a-z][\w-]{0,60}$/.test(entry.role) ? entry.role : 'generic'
      if (role === 'iframe') continue
      const ref = typeof entry.ref === 'string' && /^(?:f\d+)?e\d+$/.test(entry.ref) ? entry.ref : ''
      const hideValue = editable.has(role) || fields.has(ref)
      const record: SnapshotRecord = { role, depth, end: 0 }
      if (ref) record.ref = ref
      if (hideValue) record.redacted = true
      if (entry.cursor === 'pointer' && !hideValue && role === 'generic') record.pointer = true
      const box = snapshotBox(entry.box)
      if (box) {
        record.box = box
        record.viewport = placement(box, viewport)
      }
      if (!fields.has(ref) && typeof entry.name === 'string') record.name = clean(entry.name, 200)
      if (!hideValue && typeof entry.text === 'string') record.text = clean(entry.text, 1200)
      for (const field of states) {
        const value = entry[field]
        if (typeof value !== 'boolean') continue
        record.state ??= {}
        record.state[field] = value
      }
      let children: unknown[] = []
      if (Array.isArray(entry.children)) {
        if (!hideValue) children = entry.children
        else if (role === 'combobox' && !fields.has(ref))
          children = entry.children.filter(child => child?.role === 'option')
      }
      if (view && !hideValue) {
        if (role === 'generic' && !record.pointer && !record.name && !record.text && !record.state &&
            (!ref || ref !== view.within) && children.length <= 1) {
          if (children.length) walk(children, depth, rawDepth + 1)
          continue
        }
        if (foldable(record, children, view.within)) {
          record.folded = truncated = true
          children = []
        }
        const count = repetitions(entries, i, fields)
        if (count > 1) {
          record.repeated = count
          delete record.ref
          i += count - 1
        }
        if (record.name && record.text === record.name) delete record.text
      }

      let line = indent + '- ' + (plain ? JSON.stringify(record.text) : role)
      if (record.name) line += ' ' + JSON.stringify(record.name)
      if (record.ref) line += ' [ref=' + record.ref + ']'
      if (record.state) for (const [key, value] of Object.entries(record.state)) line += ' [' + key + '=' + value + ']'
      if (record.repeated) line += ' [repeated=' + record.repeated + ']'
      if (record.folded) line += ' [collapsed]'
      if (!plain && record.text !== undefined) line += ': ' + JSON.stringify(record.text)

      // Paging skips the old prefix, keeping only ancestors needed to interpret the
      // first returned node. Never retain skipped siblings in the approved index.
      if (cursor === offset && offset) {
        startDigest = prefix.copy().digest('base64url')
        for (const parent of path) append(parent.record, parent.line)
      }
      // Keep ordinary cards and rows intact across page boundaries. An oversized
      // record can still be continued when it is first on the following page.
      const boundary = view && cursor > offset && children.length && ['article', 'listitem', 'row'].includes(role)
        ? { cursor, length: records.length, prefix: prefix.copy() } : undefined
      if (cursor >= offset) {
        if (line.length + 1 > remaining) {
          stopped = truncated = true
          if (view && cursor > offset && cursor <= 100_000) nextOffset = cursor
          break
        }
        append(record, line)
      }
      // A focus shift alone must not break the continuation of an otherwise stable list.
      if (view) prefix.update(JSON.stringify([depth, role, record.ref, record.name, record.text,
        record.folded, record.repeated, record.pointer, record.state?.disabled, record.state?.checked,
        record.state?.selected, record.state?.expanded, record.state?.pressed, record.state?.invalid]))
      cursor++
      if (children.length) {
        path.push({ record, line })
        walk(children, depth + 1, rawDepth + 1)
        path.pop()
        record.end = records.length
        if (stopped && boundary && boundary.cursor <= 100_000) {
          records.length = lines.length = boundary.length
          nextOffset = boundary.cursor
          prefix = boundary.prefix
        }
      }
    }
  }
  walk(nodes, 0)
  if (offset && (!startDigest || cursor <= offset)) throw new Error('续读位置已失效，请重新读取页面快照。')
  if (truncated) lines.push('[Snapshot truncated]')
  const titles = annotateStructure(records)
  const hints = locationHints(records)
  const text = lines.join('\n')
  let spare = budget - text.length
  for (const [index, hint] of hints) {
    if (hint.length > spare) continue
    lines[index] += hint
    spare -= hint.length
  }
  if (view?.within || offset) lines.unshift('[Partial snapshot' + (view?.within ? ' within=' + view.within : '') + ' offset=' + offset + ']')
  if (nextOffset) lines.push('[Continue snapshot nextOffset=' + nextOffset + ']')
  const nextDigest = nextOffset ? prefix.digest('base64url') : undefined
  return { ...indexTargets(records, titles), records, truncated, text, locatedText: lines.join('\n'),
    view, startDigest, nextDigest, nextOffset }
}
