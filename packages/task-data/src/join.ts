import { taskTableLimits as limits, validateSnapshot, type TaskTableSnapshot } from './snapshot.js'

export type JoinOptions = {
  leftColumn: number
  rightColumn: number
  kind: 'left' | 'inner'
}

function joinHeaders(left: string[], right: string[]) {
  const used = new Set(left)
  // Reserve original titles so a generated alias never renames an otherwise unique column.
  const reserved = new Set(right)
  const titles = right.map(title => {
    let name = title
    if (used.has(name)) {
      const base = 'B · ' + title
      name = base
      let n = 2
      while (used.has(name) || reserved.has(name)) name = base + ' (' + n++ + ')'
      if (name.length > limits.cellCharacters) throw new RangeError('Joined header exceeds cell size limit')
    }
    used.add(name)
    return name
  })
  return [...left, ...titles]
}

const characters = (row: string[]) => row.reduce((total, value) => total + value.length, 0)

/** Exact, non-blank text keys. Both key columns and the original source pages survive the join. */
export function joinTables(left: TaskTableSnapshot, right: TaskTableSnapshot, options: JoinOptions): TaskTableSnapshot {
  validateSnapshot(left)
  validateSnapshot(right)
  if (left.rightPageNumbers !== undefined || right.rightPageNumbers !== undefined)
    throw new TypeError('Join expects two single-source tables')
  if (!options || (options.kind !== 'left' && options.kind !== 'inner') ||
      !Number.isInteger(options.leftColumn) || options.leftColumn < 0 || options.leftColumn >= left.headers.length ||
      !Number.isInteger(options.rightColumn) || options.rightColumn < 0 || options.rightColumn >= right.headers.length)
    throw new TypeError('Invalid join options')
  if (left.headers.length + right.headers.length > limits.columns) throw new RangeError('Joined table exceeds column limit')

  const headers = joinHeaders(left.headers, right.headers)
  const index = new Map<string, { indices: number[]; characters: number }>()
  for (const [i, row] of right.rows.entries()) {
    const key = row[options.rightColumn]
    if (!key.trim()) continue
    const matches = index.get(key) ?? { indices: [], characters: 0 }
    matches.indices.push(i)
    matches.characters += characters(row)
    index.set(key, matches)
  }

  // Account for the whole Cartesian expansion of a key in O(1), before allocating output rows.
  let totalRows = 1
  let totalCharacters = characters(headers)
  if (totalCharacters > limits.characters) throw new RangeError('Joined headers exceed table size limit')
  const keepUnmatched = options.kind === 'left'
  for (const row of left.rows) {
    const matches = index.get(row[options.leftColumn])
    const count = matches?.indices.length ?? (keepUnmatched ? 1 : 0)
    totalRows += count
    totalCharacters += count * characters(row) + (matches?.characters ?? 0)
    if (totalRows > limits.rows || totalRows * headers.length > limits.cells || totalCharacters > limits.characters)
      throw new RangeError('Joined table exceeds capacity')
  }

  const rows: string[][] = []
  const pageNumbers: number[] = []
  const rightPageNumbers: (number | null)[] = []
  const padding = Array<string>(right.headers.length).fill('')
  for (const [i, row] of left.rows.entries()) {
    const matches = index.get(row[options.leftColumn])
    if (matches) {
      for (const j of matches.indices) {
        rows.push([...row, ...right.rows[j]])
        pageNumbers.push(left.pageNumbers[i])
        rightPageNumbers.push(right.pageNumbers[j])
      }
    } else if (keepUnmatched) {
      rows.push([...row, ...padding])
      pageNumbers.push(left.pageNumbers[i])
      rightPageNumbers.push(null)
    }
  }
  return { headers, rows, pageNumbers, rightPageNumbers }
}
