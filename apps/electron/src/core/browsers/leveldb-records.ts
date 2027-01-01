// Chromium third_party/leveldatabase 的 log_format.h、coding.h。
// 所有读取都限于快照内的 Buffer，遇到不完整或未知的布局由调用方按文件比较。
export class Cursor {
  offset = 0
  constructor(readonly data: Buffer) {}

  get remaining() {
    return this.data.length - this.offset
  }

  take(size: number) {
    if (!Number.isSafeInteger(size) || size < 0 || size > this.remaining) throw new Error('Invalid LevelDB length')
    this.offset += size
    return this.data.subarray(this.offset - size, this.offset)
  }

  varint() {
    let value = 0
    for (let shift = 0; shift < 53 && this.remaining; shift += 7) {
      const byte = this.data[this.offset++]
      value += (byte & 127) * 2 ** shift
      if (byte < 128) {
        if (!Number.isSafeInteger(value) || (shift && !byte)) break
        return value
      }
    }
    throw new Error('Invalid LevelDB varint')
  }

  slice() {
    return this.take(this.varint())
  }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, crc) => {
  for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0x82f63b78 : 0)
  return crc
})

export function maskedCrc32c(data: Buffer) {
  let crc = 0xffffffff
  for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8)
  crc = ~crc
  return ((crc >>> 15 | crc << 17) + 0xa282ead8) >>> 0
}

const blockBytes = 32768
const headerBytes = 7

/** MANIFEST 与写前日志共用物理记录格式。先逐片校验，再拼回跨块的逻辑记录。 */
export function* logRecords(data: Buffer) {
  const input = new Cursor(data)
  const parts: Buffer[] = []
  while (input.remaining) {
    const space = blockBytes - input.offset % blockBytes
    if (space < headerBytes) {
      if (input.take(space).some(Boolean) || !input.remaining) throw new Error('Invalid LevelDB padding')
      continue
    }
    const checksum = input.take(4).readUInt32LE()
    const size = input.take(2).readUInt16LE() + headerBytes
    const record = input.take(size - headerBytes + 1)
    const type = record[0]
    const last = type === 1 || type === 4 // FULL / LAST
    const first = type === 1 || type === 2 // FULL / FIRST
    if (size > space || (!last && size !== space) || type < 1 || type > 4 ||
      first !== (parts.length === 0) || checksum !== maskedCrc32c(record))
      throw new Error('Invalid LevelDB log record')
    parts.push(record.subarray(1))
    if (last) {
      yield { payload: parts.length === 1 ? parts[0] : Buffer.concat(parts), end: input.offset }
      parts.length = 0
    }
  }
  if (parts.length) throw new Error('Truncated LevelDB log record')
}
