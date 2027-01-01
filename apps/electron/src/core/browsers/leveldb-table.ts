import { Cursor, maskedCrc32c } from './leveldb-records'

type Budget = { bytes: number }
type Emit = (internalKey: Buffer, value: Buffer) => void
export type Comparator = 'leveldb.BytewiseComparator' | 'idb_cmp1'

function check(ok: boolean) {
  if (!ok) throw new Error('Invalid LevelDB table')
}

function reserve(budget: Budget, bytes: number) {
  check(bytes <= budget.bytes && bytes <= 32 * 1024 * 1024)
  budget.bytes -= bytes
}

// LevelDB 使用原始 Snappy 块。先核对声明长度，再分配内存。复制允许引用本次刚输出的字节。
function decodeSnappy(input: Cursor, budget: Budget) {
  const size = input.varint()
  reserve(budget, size)
  const output = Buffer.alloc(size)
  let pos = 0
  while (input.remaining) {
    const tag = input.take(1)[0]
    const kind = tag & 3
    const n = tag >>> 2
    if (kind === 0) {
      // 前 60 种长度直接编码，余下 4 种指定长度字段的字节数。
      const length = 1 + (n < 60 ? n : input.take(n - 59).readUIntLE(0, n - 59))
      check((n < 60 || length > 60) && length <= size - pos)
      input.take(length).copy(output, pos)
      pos += length
    } else {
      // 短复制把距离高 3 位放在标签中，另两种复制的距离独占 2 或 4 字节。
      const length = kind === 1 ? 4 + (n & 7) : 1 + n
      const width = 1 << (kind - 1)
      const distance = input.take(width).readUIntLE(0, width) + (kind === 1 ? (tag & 0xe0) << 3 : 0)
      check(distance > 0 && distance <= pos && length <= size - pos)
      for (let i = 0; i < length; i++, pos++) output[pos] = output[pos - distance]
    }
  }
  check(pos === size)
  return output
}

function block(data: Buffer, offset: number, size: number, budget: Budget) {
  const end = offset + size
  check(end + 5 <= data.length && data[end] <= 1)
  check(maskedCrc32c(data.subarray(offset, end + 1)) === data.readUInt32LE(end + 1))
  const bytes = data.subarray(offset, end)
  if (data[end] === 1) return decodeSnappy(new Cursor(bytes), budget)
  reserve(budget, bytes.length)
  return bytes
}

// 每个重启点必须正好指向一条不复用前缀的记录，索引中每条记录都是重启点。
function entries(data: Buffer, index: boolean, budget: Budget, emit: Emit) {
  const count = data.readUInt32LE(data.length - 4)
  const end = data.length - 4 * (count + 1)
  check(count > 0 && end > 0 && data.readUInt32LE(end) === 0)
  const records = new Cursor(data.subarray(0, end))
  let restart = end
  let key: Buffer = Buffer.alloc(0)
  while (records.remaining) {
    const atRestart = restart < data.length - 4 && data.readUInt32LE(restart) === records.offset
    if (atRestart) restart += 4
    const shared = records.varint()
    const suffix = records.varint()
    const size = records.varint()
    check((!index || atRestart) && (!atRestart || !shared) && shared <= key.length)
    const delta = records.take(suffix)
    reserve(budget, shared)
    key = shared ? Buffer.concat([key.subarray(0, shared), delta]) : delta
    check(key.length >= 8 && key[key.length - 8] <= 1)
    emit(key, records.take(size))
  }
  check(restart === data.length - 4)
}

// BytewiseComparator 按用户键升序排列，相同键按末尾的序号和操作类型降序排列。
export function compareInternalKey(a: Buffer, b: Buffer): number {
  const order = a.subarray(0, -8).compare(b.subarray(0, -8))
  if (order) return order
  const left = a.readBigUInt64LE(a.length - 8)
  const right = b.readBigUInt64LE(b.length - 8)
  return left === right ? 0 : left > right ? -1 : 1
}

const bloom = Buffer.from('filter.leveldb.BuiltinBloomFilter2')

// IndexedDB 在数据和元索引之间另存一个 Bloom 过滤块。只接受该策略的单条元索引，
// 验证过滤块及其每 2 KiB 一段的偏移表，不把由键派生的过滤位当作用户数据。
function filterOffset(data: Buffer, meta: number, metadata: Buffer, budget: Budget) {
  const entry = new Cursor(metadata)
  check(entry.varint() === 0)
  const keySize = entry.varint()
  const handleSize = entry.varint()
  check(entry.take(keySize).equals(bloom))
  const handle = new Cursor(entry.take(handleSize))
  check(entry.take(entry.remaining).equals(Buffer.from('0000000001000000', 'hex')))
  const offset = handle.varint()
  const size = handle.varint()
  check(!handle.remaining && offset + size + 5 === meta && data[offset + size] === 0)
  const filter = block(data, offset, size, budget)
  const end = filter.length - 5
  const offsets = filter.readUInt32LE(end)
  check(filter[end + 4] === 11 && offsets < end && (end - offsets) % 4 === 0)
  check(filter.readUInt32LE(offsets) === 0)
  for (let pos = offsets; pos < end; pos += 4) check(filter.readUInt32LE(pos) <= filter.readUInt32LE(pos + 4))
  return offset
}

/** 数据块和索引必须连续且与当前清单指定的比较器一致。 */
export function readTable(data: Buffer, emit: Emit, budget: Budget, comparator: Comparator): void {
  const end = data.length - 48
  check(end > 0 && data.readBigUInt64LE(data.length - 8) === 0xdb4775248b80fb57n)
  const footer = new Cursor(data.subarray(end, end + 40))
  const meta = footer.varint()
  const metaSize = footer.varint()
  const index = footer.varint()
  const indexSize = footer.varint()
  check(meta + metaSize + 5 === index && index + indexSize + 5 === end)
  check(!footer.take(footer.remaining).some(Boolean))
  const metadata = block(data, meta, metaSize, budget)
  const indexed = comparator === 'idb_cmp1'
  const dataEnd = indexed ? filterOffset(data, meta, metadata, budget) : meta
  if (!indexed) check(metadata.equals(Buffer.from('0000000001000000', 'hex')))
  let next = 0
  let previous: Buffer | undefined
  entries(block(data, index, indexSize, budget), true, budget, (separator, handle) => {
    const cursor = new Cursor(handle)
    const offset = cursor.varint()
    const size = cursor.varint()
    check(!cursor.remaining && offset === next)
    next = offset + size + 5
    check(next <= dataEnd)
    let last: Buffer | undefined
    entries(block(data, offset, size, budget), false, budget, (key, value) => {
      if (!indexed) {
        if (previous) check(compareInternalKey(previous, key) < 0)
        check(compareInternalKey(key, separator) <= 0)
      }
      last = key
      emit(key, value)
    })
    // Chromium 的 idb_cmp1 不缩短分隔键，索引项应精确指向本块最后一个内部键。
    if (indexed) check(!!last?.equals(separator))
    previous = separator
  })
  check(next === dataEnd)
}
