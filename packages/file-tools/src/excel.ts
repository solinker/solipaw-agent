import { Readable } from 'node:stream'
import { crc32 } from 'node:zlib'
import { TaskTable, taskTableLimits as limits } from '@solipaw/task-data'
import { SaxesParser } from 'saxes'
import yauzl from 'yauzl'
import { FileImportError } from './errors.js'

const invalid = (): never => { throw new FileImportError('invalid') }
const limit = (): never => { throw new FileImportError('limit') }
const unsupported = (): never => { throw new FileImportError('unsupported') }
const flag = (value?: string) => value === '1' || value === 'true'
function integer(value: string) {
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : invalid()
}

// A short or out-of-range read becomes a stream error, even for malformed ZIP64 offsets.
class MemoryArchive extends yauzl.RandomAccessReader {
  constructor(private readonly bytes: Buffer) { super() }
  _readStreamForRange(start: number, end: number) {
    return Readable.from(start < 0 || end > this.bytes.length ? [] : [this.bytes.subarray(start, end)])
  }
}

async function directory(zip: yauzl.ZipFile) {
  if (zip.entryCount > 512) limit()
  const entries = new Map<string, yauzl.Entry>()
  let expanded = 0
  return new Promise<typeof entries>((resolve, reject) => {
    zip.on('error', reject)
    zip.once('end', () => resolve(entries))
    zip.on('entry', (entry: yauzl.Entry) => {
      const name = entry.fileName
      expanded += entry.uncompressedSize
      if (expanded > 24 * 1024 * 1024 || name.length > 512) return reject(new FileImportError('limit'))
      if (entry.isEncrypted() || ![0, 8].includes(entry.compressionMethod) || /vbaProject|macrosheets/i.test(name))
        return reject(new FileImportError('unsupported'))
      if (entries.has(name)) return reject(new FileImportError('invalid'))
      entries.set(name, entry)
      zip.readEntry()
    })
    zip.readEntry()
  })
}

type Events = {
  open?(name: string, attrs: Record<string, string>, parent?: string): void
  text?(name: string, value: string, parent?: string): void
  close?(name: string, parent?: string): void
}

// Only inflate required workbook parts. No external relationship or filesystem path is opened.
async function parse(zip: yauzl.ZipFile, entry: yauzl.Entry | undefined, root: string, events: Events) {
  if (!entry) return invalid()
  const stream = await new Promise<Readable>((resolve, reject) =>
    zip.openReadStream(entry, (err, stream) => err ? reject(err) : resolve(stream)))
  const parser = new SaxesParser({ xmlns: false })
  const stack: string[] = []
  let tags = 0
  parser.on('doctype', unsupported)
  parser.on('opentag', tag => {
    const name = tag.name.slice(tag.name.lastIndexOf(':') + 1)
    if (stack.length >= 48 || ++tags > 250_000) limit()
    if (!stack.length && name !== root) invalid()
    events.open?.(name, tag.attributes, stack.at(-1))
    stack.push(name)
  })
  const text = (value: string) => events.text?.(stack.at(-1)!, value, stack.at(-2))
  parser.on('text', text)
  parser.on('cdata', text)
  parser.on('closetag', () => {
    const name = stack.pop()!
    events.close?.(name, stack.at(-1))
  })
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let checksum = 0
  for await (const chunk of stream) {
    checksum = crc32(chunk, checksum)
    parser.write(decoder.decode(chunk, { stream: true }))
  }
  parser.write(decoder.decode()).close()
  if (checksum !== entry.crc32) invalid()
}

type DateStyle = 'date' | 'time' | undefined
function dateStyle(id: number, code?: string): DateStyle {
  if (code) {
    const pattern = code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '')
    if (/[yd]/i.test(pattern)) return 'date'
    if (/[hs]/i.test(pattern)) return 'time'
  }
  if ((id >= 18 && id <= 21) || (id >= 32 && id <= 33) || [45, 47].includes(id)) return 'time'
  if ((id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return 'date'
}

function numeric(value: string, style: DateStyle, epoch1904: boolean) {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(value) || !Number.isFinite(Number(value))) return invalid()
  if (!style) return value
  // Excel's 1900 date system includes an extra day for the fictitious 1900-02-29.
  const serial = Number(value)
  const epoch = epoch1904 ? 24107 : serial < 60 ? 25568 : 25569
  const iso = new Date(Math.round((serial - epoch) * 86400000)).toISOString()
  if (style === 'time') return iso.slice(11, 19)
  const day = !epoch1904 && Math.floor(serial) === 60 ? '1900-02-29' : iso.slice(0, 10)
  return iso.endsWith('T00:00:00.000Z') ? day : day + iso.slice(10)
}

type Cell = { type: string; style: DateStyle; formula: boolean; value: string }
function display(cell: Cell, strings: string[], epoch1904: boolean) {
  const { type, value, style, formula } = cell
  if (formula && !value) throw new FileImportError('formula')
  if (!value) return ''
  switch (type) {
    case 's': return strings[integer(value)] ?? invalid()
    case 'b': return flag(value) ? 'true' : ['false', '0'].includes(value) ? 'false' : invalid()
    case 'n': return numeric(value, style, epoch1904)
    case 'inlineStr': case 'str': case 'd': case 'e': return value
    default: return unsupported()
  }
}

function worksheet(strings: string[], formats: DateStyle[], epoch1904: boolean) {
  const hidden = new Set<number>()
  const rows: string[][] = []
  let rowIndex = 0
  let column = 0
  let width = 0
  let chars = 0
  let row: string[] | undefined
  let cell: Cell | undefined
  const events: Events = {
    open(name, attrs, parent) {
      if (name === 'col' && parent === 'cols' && flag(attrs.hidden)) {
        const min = integer(attrs.min)
        const max = Math.min(integer(attrs.max), limits.columns)
        for (let i = min; i <= max; i++) hidden.add(i)
      }
      if (name === 'row' && parent === 'sheetData') {
        const index = attrs.r === undefined ? rowIndex + 1 : integer(attrs.r)
        if (index > limits.rows) limit()
        if (index <= rowIndex) invalid()
        rowIndex = index
        column = 0
        row = flag(attrs.hidden) ? undefined : []
      }
      if (name === 'c' && parent === 'row' && row) {
        let next = column + 1
        if (attrs.r !== undefined) {
          const ref = /^([A-Z]+)(\d+)$/.exec(attrs.r)
          if (!ref || integer(ref[2]) !== rowIndex) return invalid()
          if (ref[1].length > 3) limit()
          next = 0
          for (const letter of ref[1]) next = next * 26 + letter.charCodeAt(0) - 64
        }
        if (next <= column) invalid()
        if (next > limits.columns) limit()
        column = next
        if (!hidden.has(column)) {
          const style = formats[integer(attrs.s ?? '0')]
          cell = { type: attrs.t ?? 'n', style, formula: false, value: '' }
        }
      }
      if (name === 'f' && parent === 'c' && cell) cell.formula = true
    },
    text(name, value, parent) {
      if (cell && ((name === 'v' && parent === 'c') ||
          (cell.type === 'inlineStr' && name === 't' && (parent === 'is' || parent === 'r')))) {
        cell.value += value
        if (cell.value.length > limits.cellCharacters) limit()
      }
    },
    close(name) {
      if (name === 'c' && row && cell) {
        const value = display(cell, strings, epoch1904)
        chars += value.length
        if (chars > limits.characters) limit()
        if (value !== '') row[column - 1] = value
        cell = undefined
      }
      if (name === 'row' && row) {
        if (row.length) {
          width = Math.max(row.length, width)
          if (width * (rows.length + 1) > limits.cells) limit()
          rows.push(row)
        }
        row = undefined
      }
    },
  }
  function finish() {
    if (rows.length < 2) throw new FileImportError('empty')
    const columns = Array.from({ length: width }, (_, i) => i).filter(i => !hidden.has(i + 1))
    const [headers, ...data] = rows.map(row => columns.map(i => row[i] ?? ''))
    const table = new TaskTable()
    const result = table.append({ headers, rows: data })
    if (result === 'limit') limit()
    if (result !== 'ok') invalid()
    return table
  }
  return { events, finish }
}

export async function readExcel(bytes: Uint8Array, sheet?: number): Promise<{ sheets: string[]; sheet: number; table?: TaskTable }> {
  // Legacy XLS files and password-protected OOXML are compound documents.
  if (Buffer.from(bytes.subarray(0, 8)).toString('hex') === 'd0cf11e0a1b11ae1') unsupported()
  let zip: yauzl.ZipFile | undefined
  try {
    zip = await new Promise<yauzl.ZipFile>((resolve, reject) =>
      yauzl.fromRandomAccessReader(new MemoryArchive(Buffer.from(bytes)), bytes.length,
        { lazyEntries: true, autoClose: false, strictFileNames: true }, (err, archive) => err ? reject(err) : resolve(archive)))
    const entries = await directory(zip)
    const xml = (path: string, root: string, events: Events) => parse(zip!, entries.get(path), root, events)
    await xml('[Content_Types].xml', 'Types', {
      open(_, attrs) {
        if (/macroEnabled|vbaProject|macrosheet/i.test(attrs.ContentType)) unsupported()
      },
    })
    const paths = new Map<string, string>()
    await xml('xl/_rels/workbook.xml.rels', 'Relationships', {
      open(name, attrs) {
        if (name !== 'Relationship' || !attrs.Type?.endsWith('/worksheet')) return
        const target = attrs.Target?.replace(/^\/xl\//, '')
        if (attrs.TargetMode === 'External' || !/^worksheets\/[^/\\]+\.xml$/.test(target)) unsupported()
        if (!attrs.Id || paths.has(attrs.Id)) invalid()
        paths.set(attrs.Id, 'xl/' + target)
      },
    })
    let epoch1904 = false
    const visible: { name: string; path: string }[] = []
    await xml('xl/workbook.xml', 'workbook', {
      open(name, attrs, parent) {
        if (name === 'workbookPr') epoch1904 = flag(attrs.date1904)
        if (name !== 'sheet' || parent !== 'sheets' || (attrs.state && attrs.state !== 'visible')) return
        const id = Object.keys(attrs).find(key => key.endsWith(':id'))
        const path = id && paths.get(attrs[id])
        if (!path || !entries.has(path) || !attrs.name?.trim() || attrs.name.length > 128) return invalid()
        visible.push({ name: attrs.name, path })
        if (visible.length > 128) limit()
      },
    })
    if (!visible.length) throw new FileImportError('empty')
    const sheets = visible.map(s => s.name)
    if (sheet === undefined && sheets.length > 1) return { sheets, sheet: 0 }
    sheet ??= 0
    if (!Number.isInteger(sheet) || !visible[sheet]) throw new FileImportError('sheet')

    const strings: string[] = []
    let current = ''
    if (entries.has('xl/sharedStrings.xml')) await xml('xl/sharedStrings.xml', 'sst', {
      text(name, value, parent) {
        if (name === 't' && (parent === 'si' || parent === 'r')) current += value
        if (current.length > limits.cellCharacters) limit()
      },
      close(name) {
        if (name === 'si') {
          strings.push(current)
          current = ''
        }
      },
    })
    const custom = new Map<number, DateStyle>()
    const formats: DateStyle[] = []
    if (entries.has('xl/styles.xml')) await xml('xl/styles.xml', 'styleSheet', {
      open(name, attrs, parent) {
        if (name === 'numFmt' && parent === 'numFmts') {
          if (attrs.formatCode.length > 512) limit()
          const id = integer(attrs.numFmtId)
          custom.set(id, dateStyle(id, attrs.formatCode))
        }
        if (name === 'xf' && parent === 'cellXfs') {
          const id = integer(attrs.numFmtId ?? '0')
          formats.push(custom.get(id) ?? dateStyle(id))
        }
      },
    })
    const selected = worksheet(strings, formats, epoch1904)
    await xml(visible[sheet].path, 'worksheet', selected.events)
    return { sheets, sheet, table: selected.finish() }
  } catch (cause) {
    if (cause instanceof FileImportError) throw cause
    return invalid()
  } finally { zip?.close() }
}
