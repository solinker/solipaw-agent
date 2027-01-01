import { createHash } from 'node:crypto'
import Database from 'better-sqlite3'
import { Cursor, logRecords } from './leveldb-records'
import { isAccessTime, leveldbDigest } from './leveldb-digest'

const local = 'Default/Local Storage/leveldb'
const siteDatabase = /^Default\/IndexedDB\/[^/]+\.indexeddb\.leveldb$/
const quota = 'Default/WebStorage/QuotaManager'

// 无法按键值识别的库保留逐文件比较，
// 只裁去校验通过的空批次或只含访问时间的完整尾部批次。
function accessOnly(batch: Cursor, count: number, localStorage: boolean) {
  for (let i = 0; i < count; i++) {
    if (!localStorage || batch.take(1)[0] !== 1 || !isAccessTime(batch.slice(), batch.slice())) return false
  }
  return !batch.remaining
}

function meaningfulLog(data: Buffer, localStorage: boolean) {
  let end = 0
  let nextSequence: bigint | undefined
  if (data.length > 32 * 1024 * 1024) return data
  try {
    for (const { payload, end: offset } of logRecords(data)) {
      const batch = new Cursor(payload)
      const sequence = batch.take(8).readBigUInt64LE()
      const count = batch.take(4).readUInt32LE()
      if (nextSequence !== undefined && sequence !== nextSequence) return data
      nextSequence = sequence + BigInt(count)
      if (!accessOnly(batch, count, localStorage)) end = offset
    }
    return data.subarray(0, end)
  } catch {
    return data
  }
}

// 打开 IndexedDB 也会更新这三列以及索引页。仅在已识别且独立完整的 v11 库中，
// 用稳定的表内容比较，保留配额、持久化、过期时间、桶 ID 和所有其他元数据。
function quotaDigest(data: Buffer) {
  if (!data.length || data.length > 8 * 1024 * 1024) return
  let db: Database.Database | undefined
  try {
    db = new Database(data, { readonly: true })
    db.pragma('trusted_schema = OFF')
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type!='index' ORDER BY name").pluck().all()
    if (tables.join() !== 'buckets,meta,sqlite_sequence') return
    if (db.prepare("SELECT value FROM meta WHERE key='version'").pluck().get() !== '11') return
    if (db.prepare('SELECT * FROM meta').columns().map(({ name }) => name).join() !== 'key,value') return
    const columns = db.prepare('SELECT * FROM buckets').columns().map(({ name }) => name)
    if (columns.join() !== 'id,storage_key,host,name,use_count,last_accessed,last_modified,expiration,quota,persistent,durability') return

    const digest = createHash('sha256')
    // 在 SQLite 内编码 JSON，避免把 64 位整数转成精度不足的 JS number。
    for (const sql of [
      'SELECT json_array(type,name,tbl_name,sql) FROM sqlite_schema ORDER BY type,name',
      'SELECT json_array(key,value) FROM meta ORDER BY key',
      'SELECT json_array(name,seq) FROM sqlite_sequence ORDER BY name',
      'SELECT json_array(id,storage_key,host,name,expiration,quota,persistent,durability) FROM buckets ORDER BY id',
    ]) {
      digest.update(sql)
      for (const row of db.prepare(sql).pluck().iterate()) digest.update(row as string)
    }
    return digest.digest()
  } catch {
    return
  } finally {
    db?.close()
  }
}

/** 只用于判断是否需要上传。打包、加密、落盘及恢复仍使用原始完整文件。 */
export function storageDigest(header: { files: { path: string; size: number }[] }, body: Buffer) {
  const { files } = header
  const databases = new Map<string, Map<string, Buffer>>()
  let hasQuota = false
  let offset = 0
  for (const file of files) {
    const start = offset
    offset += file.size
    if (file.path === quota) hasQuota = true
    const slash = file.path.lastIndexOf('/')
    const dir = file.path.slice(0, slash)
    if (dir !== local && (!siteDatabase.test(dir) || dir.startsWith('Default/IndexedDB/chrome-extension_'))) continue
    const name = file.path.slice(slash + 1)
    const db = databases.get(dir) ?? new Map<string, Buffer>()
    if (db.has(name)) return
    db.set(name, body.subarray(start, offset))
    databases.set(dir, db)
  }
  if (offset !== body.length) return
  const readQuota = hasQuota && !files.some((file) => file.path.startsWith(quota + '-') && file.size)

  const digest = createHash('sha256').update(JSON.stringify({ ...header, files: undefined }))
  // 每个站点独立识别。未知库按原文件比较，外部 Blob 和扩展始终保留逐文件比较。
  const normalizedDirs = new Set<string>()
  for (const [dir, db] of databases) {
    const current = db.get('CURRENT')
    if (!current || current.length > 64 || !/^MANIFEST-\d{6,}\n$/.test(current.toString()) ||
      !db.get(current.toString().trim())?.length) {
      databases.delete(dir)
      continue
    }
    const contents = leveldbDigest(db, dir === local ? 'localStorage' : 'indexedDB')
    if (contents) {
      digest.update(JSON.stringify([dir, 'leveldb', contents.length])).update(contents)
      normalizedDirs.add(dir)
    }
  }
  if (!hasQuota && !databases.size) return
  offset = 0
  for (const file of files) {
    let data = body.subarray(offset, offset + file.size)
    offset += file.size
    const slash = file.path.lastIndexOf('/')
    const name = file.path.slice(slash + 1)
    const dir = file.path.slice(0, slash)
    if (normalizedDirs.has(dir)) continue
    let normalized = false
    if (databases.has(dir)) {
      if (name === 'LOG' || name === 'LOG.old') continue // LevelDB 诊断文本，非数字 .log 写前日志
      if (/^\d{6,}\.log$/.test(name)) data = meaningfulLog(data, dir === local)
    } else if (file.path === quota && readQuota) {
      const stable = quotaDigest(data)
      if (stable) {
        data = stable
        normalized = true
      }
    }
    digest.update(JSON.stringify([file.path, normalized, data.length])).update(data)
  }
  return digest.digest('hex')
}
