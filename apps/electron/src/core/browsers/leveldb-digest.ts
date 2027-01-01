import { createHash } from 'node:crypto'
import { Cursor, logRecords } from './leveldb-records'
import { compareInternalKey, readTable, type Comparator } from './leveldb-table'

type Kind = 'localStorage' | 'indexedDB'
const access = Buffer.from('METAACCESS:')

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Unsupported LevelDB layout')
}

type Table = { level: number; size: number; first: Buffer; last: Buffer }

// 仅识别 Chromium 当前的 VersionEdit。以当前清单确定有效表及日志，
// 不凭编号推断哪个表对应哪份旧日志。清单有其他格式时退出归一化。
function manifest(data: Buffer, comparator: Comparator) {
  const tables = new Map<number, Table>()
  let matched = false
  let log = -1
  let nextFile = -1
  let sequence = -1
  for (const { payload } of logRecords(data)) {
    const edit = new Cursor(payload)
    while (edit.remaining) {
      const tag = edit.varint()
      if (tag === 1) {
        check(edit.slice().equals(Buffer.from(comparator)))
        matched = true
      } else if (tag === 2) log = edit.varint()
      else if (tag === 3) nextFile = edit.varint()
      else if (tag === 4) sequence = edit.varint()
      else if (tag === 9) check(edit.varint() === 0) // 不支持并存的旧日志
      else {
        const level = edit.varint()
        check(level <= 6)
        if (tag === 5) {
          check(edit.slice().length >= 8) // CompactPointer
        } else if (tag === 6) {
          const id = edit.varint()
          check(tables.get(id)?.level === level)
          tables.delete(id)
        } else if (tag === 7) {
          const id = edit.varint()
          check(!tables.has(id))
          tables.set(id, { level, size: edit.varint(), first: edit.slice(), last: edit.slice() })
        } else throw new Error('Unknown VersionEdit')
      }
    }
  }
  check(matched && sequence >= 0 && log >= 0 && nextFile > log)
  return { tables, log, sequence }
}

// LocalStorageAreaAccessMetaData 的时间字段，当前以 8 字节 varint 保存。
export function isAccessTime(key: Buffer, value: Buffer) {
  return key.length > access.length && key.subarray(0, access.length).equals(access) &&
    value.length === 9 && value[0] === 8 && value.subarray(1, 8).every((b) => b >= 128) && value[8] < 128
}

function compareContents(files: Map<string, Buffer>, kind: Kind) {
  const indexed = kind === 'indexedDB'
  const comparator = indexed ? 'idb_cmp1' : 'leveldb.BytewiseComparator'
  const maxBytes = (indexed ? 64 : 32) * 1024 * 1024
  const current = files.get('CURRENT')?.toString()
  check(current && /^MANIFEST-\d{6,}\n$/.test(current))
  const name = current.trim()
  const metadata = files.get(name)
  check(metadata && metadata.length <= 1024 * 1024)
  const { tables, log, sequence } = manifest(metadata, comparator)
  let bytes = metadata.length
  for (const table of tables.values()) bytes += table.size
  check(bytes <= maxBytes)
  const budget = { bytes: maxBytes }
  const seen = new Set<number>()
  const latest = new Map<string, { seq: number; value?: Buffer }>()

  // 表可重叠且不按时间排序。直到读完所有文件才丢弃删除标记，防止旧值复活。
  function put(seq: number, key: Buffer, value?: Buffer) {
    check(Number.isSafeInteger(seq) && seq > 0 && !seen.has(seq) && seen.size < 100_000)
    seen.add(seq)
    budget.bytes -= key.length
    check(key.length && budget.bytes >= 0)
    const id = key.toString('base64')
    if ((latest.get(id)?.seq ?? 0) < seq)
      latest.set(id, { seq, value: !indexed && value && isAccessTime(key, value) ? undefined : value })
  }

  let wal: Buffer | undefined
  let maxTableSequence = 0
  for (const [file, data] of files) {
    if (file === 'CURRENT' || file === name || file === 'LOG' || file === 'LOG.old' || (file === 'LOCK' && !data.length)) continue
    const match = /^(\d{6,})\.(log|ldb)$/.exec(file)
    check(match)
    const id = Number(match[1])
    check(Number.isSafeInteger(id) && String(id).padStart(6, '0') === match[1])
    if (match[2] === 'log') {
      check(!wal && (id === log || (log === 0 && id === 3 && sequence === 0)))
      check(data.length + bytes <= maxBytes)
      wal = data
      continue
    }
    const table = tables.get(id)
    // IndexedDB 关库时后台合并可能还留有旧表或未发布的新表。仅清单引用的表参与恢复。
    if (indexed && !table) continue
    check(table && data.length === table.size)
    let previous: Buffer | undefined
    readTable(data, (internal, value) => {
      check(internal.length > 8)
      if (!previous) check(internal.equals(table.first))
      else if (!indexed) check(compareInternalKey(previous, internal) < 0)
      previous = internal
      const tag = internal.readBigUInt64LE(internal.length - 8)
      const seq = Number(tag >> 8n)
      const type = Number(tag & 255n)
      check(seq <= sequence && (type === 1 || (type === 0 && !value.length)))
      maxTableSequence = Math.max(maxTableSequence, seq)
      put(seq, internal.subarray(0, -8), type === 1 ? value : undefined)
    }, budget, comparator)
    check(previous?.equals(table.last))
    tables.delete(id)
  }
  check(!tables.size && wal)
  let next: number | undefined
  for (const { payload } of logRecords(wal)) {
    const batch = new Cursor(payload)
    const start = batch.take(8).readBigUInt64LE()
    // 后台刷表结束时清单会记下当时的写序号，可能包含已写入新日志的批次。
    // 合并可能已清除表尾的删除标记。日志必须晚于所有可见表记录，且连续覆盖清单进度。
    if (next === undefined) {
      next = Number(start)
      check(next === sequence + 1 || (indexed && next > maxTableSequence && next <= sequence))
    }
    check(start === BigInt(next))
    const count = batch.take(4).readUInt32LE()
    for (let i = 0; i < count; i++) {
      const type = batch.take(1)[0]
      check(type === 0 || type === 1)
      put(next++, batch.slice(), type === 1 ? batch.slice() : undefined)
    }
    check(!batch.remaining)
  }
  next ??= sequence + 1
  check(next - 1 >= sequence)

  const digest = createHash('sha256')
  // idb_cmp1 可能把编码不同的键判为相等。保留最后的写序号，避免遗漏这种覆盖或删除。
  // 内核只读时追加的空批次不推进序号，日志转表也会保留该序号。
  if (indexed) digest.update(JSON.stringify(['idb_cmp1', next - 1]))
  for (const id of [...latest.keys()].sort()) {
    const { value } = latest.get(id)!
    if (!value) continue
    digest.update(JSON.stringify([id, value.length])).update(value)
  }
  return digest.digest()
}

/** 只比较打包时已读取的副本，不打开或重写用户的 LevelDB。 */
export function leveldbDigest(files: Map<string, Buffer>, kind: Kind) {
  try {
    return compareContents(files, kind)
  } catch {
    return undefined
  }
}
