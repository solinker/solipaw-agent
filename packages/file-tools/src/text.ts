import { TaskTable, taskTableLimits as limits, type TaskPage } from '@solipaw/task-data'
import { FileImportError } from './errors.js'

function checkSize(height: number, width: number) {
  if (width > limits.columns || height > limits.rows || height * width > limits.cells)
    throw new FileImportError('limit')
}

function csv(text: string): TaskPage {
  const records: string[][] = []
  let offset = 0
  while (offset < text.length) {
    const row: string[] = []
    for (;;) {
      checkSize(records.length + 1, row.length + 1)
      if (text[offset] === '"') {
        const start = ++offset
        while (true) {
          const end = text.indexOf('"', offset)
          if (end < 0) throw new FileImportError('invalid')
          if (end - start > 2 * limits.cellCharacters) throw new FileImportError('limit')
          offset = end + 1
          if (text[offset] !== '"') break
          offset++
        }
        row.push(text.slice(start, offset - 1).replaceAll('""', '"'))
      } else {
        const start = offset
        while (offset < text.length && !',\r\n"'.includes(text[offset])) offset++
        row.push(text.slice(start, offset))
      }
      if (text[offset] !== ',') break
      offset++
    }
    if (offset < text.length) {
      if (text[offset] === '\r') {
        offset++
        if (text[offset] === '\n') offset++
      } else if (text[offset] === '\n') offset++
      else throw new FileImportError('invalid')
    }
    if (records.length && row.length !== records[0].length) throw new FileImportError('invalid')
    records.push(row)
  }
  return { headers: records.shift() ?? [], rows: records }
}

// Parse only two levels. Reject nested structures and duplicate keys before materializing a tree,
// and retain numeric tokens verbatim, including long identifiers and decimal scale.
function json(text: string): TaskPage {
  let offset = 0
  function peek() {
    while (offset < text.length && ' \t\r\n'.includes(text[offset])) offset++
    return text[offset]
  }
  function take(char: string) {
    if (peek() !== char) return false
    offset++
    return true
  }
  function expect(char: string) {
    if (!take(char)) throw new FileImportError('invalid')
  }
  const literal = /true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
  function scalar() {
    const first = peek()
    if (first === '[' || first === '{') throw new FileImportError('unsupported')
    if (first === '"') {
      const start = offset++
      while (offset < text.length && text[offset] !== '"') {
        if (offset - start > 6 * limits.cellCharacters) throw new FileImportError('limit')
        offset += text[offset] === '\\' ? 2 : 1
      }
      if (offset >= text.length) throw new FileImportError('invalid')
      let value: string
      try { value = JSON.parse(text.slice(start, ++offset)) }
      catch { throw new FileImportError('invalid') }
      if (value.includes('\0') || /[\uD800-\uDFFF]/u.test(value)) throw new FileImportError('invalid')
      if (value.length > limits.cellCharacters) throw new FileImportError('limit')
      return value
    }
    literal.lastIndex = offset
    const match = literal.exec(text)
    if (!match) throw new FileImportError('invalid')
    offset = literal.lastIndex
    if (match[0].length > limits.cellCharacters) throw new FileImportError('limit')
    return match[0] === 'null' ? '' : match[0]
  }

  expect('[')
  if (take(']')) {
    if (peek() !== undefined) throw new FileImportError('invalid')
    throw new FileImportError('empty')
  }
  const objects = peek() === '{'
  const columns = new Map<string, number>()
  const records: string[][] = []
  do {
    const height = records.length + (objects ? 2 : 1)
    checkSize(height, columns.size)
    const row: string[] = []
    if (objects) {
      expect('{')
      if (!take('}')) {
        do {
          if (peek() !== '"') throw new FileImportError('invalid')
          const key = scalar()
          const index = columns.get(key) ?? columns.size
          if (Object.hasOwn(row, index)) throw new FileImportError('invalid')
          checkSize(height, index + 1)
          columns.set(key, index)
          expect(':')
          row[index] = scalar()
        } while (take(','))
        expect('}')
      }
    } else {
      expect('[')
      do {
        checkSize(height, row.length + 1)
        row.push(scalar())
      } while (take(','))
      expect(']')
      if (records.length && row.length !== records[0].length) throw new FileImportError('invalid')
    }
    records.push(row)
  } while (take(','))
  expect(']')
  if (peek() !== undefined) throw new FileImportError('invalid')
  if (!objects) return { headers: records.shift()!, rows: records }
  const headers = Array.from(columns.keys())
  if (!headers.length) throw new FileImportError('empty')
  return { headers, rows: records.map(row => headers.map((_, i) => row[i] ?? '')) }
}

export function readText(bytes: Uint8Array, format: 'csv' | 'json'): TaskTable {
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { throw new FileImportError('encoding') }
  if (text.includes('\0')) throw new FileImportError('encoding')
  if (!text.trim()) throw new FileImportError('empty')
  const table = new TaskTable()
  const status = table.append(format === 'csv' ? csv(text) : json(text))
  if (status !== 'ok') throw new FileImportError(status === 'schema' ? 'invalid' : status)
  return table
}
