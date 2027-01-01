import { createHash, createPublicKey, randomUUID } from 'node:crypto'
import {
  FINGERPRINT_EXTENSION_MAX_BYTES, MAX_ACCOUNT_EXTENSIONS, type FingerprintExtensionListItem, type FingerprintExtensionRecord, type FingerprintExtensionUsage,
  type ServerInputs,
} from '@solipaw/api'
import { type FingerprintExtension } from '@solipaw/contracts'
import { APIError } from 'payload'
import { conflict, invalid, notFound, transaction, type Owner, type Queryable } from './db'
import { storeUpload } from './object-upload'
import { fingerprintSnapshotStore, type SnapshotStoreSource } from './fingerprint-snapshots'

/*
 * 配置用的扩展（`fingerprintExtensionsContract`，docs/fingerprint-extensions.md）。一行一个账号的一份扩展
 * （`solinker_fingerprint_extensions`，主键 owner_id + id），写入后不改。包在私有桶 `browser-data/<owner>/extensions/` 下，
 * 每次上传一个新 key。桶对象的删除沿用同步快照的队列 `solinker_fingerprint_snapshot_deletions`：写桶前排进去、提交时认领，
 * 行被删除（`remove`、账号删除）时触发器把 key 排进去，由 `releaseSnapshotObjects` 和 `cloud:cleanup` 删除。
 * `chrome_id` 由上传时的打包公钥 `key` 算出；同一个扩展的各版本由桌面端沿用同一把 key（按名称找），所以 ID 不变。
 */
type Input = ServerInputs['fingerprintExtensions']


interface Row {
  id: string; chrome_id: string; name: string; version: string; key: string; source: FingerprintExtensionRecord['source']
  description: string | null; icon: string | null; size: number; sha256: string; object_key: string; created_at: Date
}
const columns = 'id,chrome_id,name,version,key,source,description,icon,size,sha256,object_key,created_at'
const toRecord = (row: Row): FingerprintExtensionRecord => ({
  id: row.id, chromeId: row.chrome_id, name: row.name, version: row.version, key: row.key, source: row.source,
  ...(row.description ? { description: row.description } : {}),
  ...(row.icon ? { icon: row.icon } : {}),
  size: row.size, sha256: row.sha256, createdAt: row.created_at.getTime(),
})

/** Chrome 扩展 ID：公钥（DER）SHA-256 的前 16 字节，每 4 位写成 a–p。`key` 不是有效公钥时报错。 */
export function chromeExtensionId(key: string): string {
  const der = Buffer.from(key, 'base64')
  try {
    createPublicKey({ key: der, format: 'der', type: 'spki' })
  } catch {
    throw invalid('扩展的 key 不是有效的公钥', { reason: 'invalid_file' })
  }
  return [...createHash('sha256').update(der).digest('hex').slice(0, 32)]
    .map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join('')
}

/** 引用某个扩展的配置（没删除的）。 */
const referencing = (alias: string) => `SELECT count(*)::int FROM solinker_fingerprints f
  WHERE f.owner_id=${alias}.owner_id AND f.deleted_at IS NULL AND f.extensions @> jsonb_build_array(jsonb_build_object('id', ${alias}.id))`
const sha256Of = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

async function readRows(client: Queryable, ownerId: number, ids: readonly string[]) {
  const { rows } = await client.query<Row>(
    `SELECT ${columns} FROM solinker_fingerprint_extensions WHERE owner_id=$1 AND id = ANY($2::varchar[])`, [ownerId, [...ids]])
  return rows
}

export async function getFingerprintExtensions({ pool, ownerId }: Owner, input: Input['get']) {
  return (await readRows(pool, ownerId, input.ids)).map(toRecord)
}

export async function listFingerprintExtensions({ pool, ownerId }: Owner): Promise<FingerprintExtensionListItem[]> {
  const { rows } = await pool.query<Row & { configs: number }>(
    `SELECT ${columns.split(',').map((column) => `e.${column}`).join(',')}, (${referencing('e')}) AS configs
     FROM solinker_fingerprint_extensions e WHERE e.owner_id=$1 ORDER BY e.created_at DESC, e.id`, [ownerId])
  return rows.map((row) => ({ ...toRecord(row), configs: row.configs }))
}

export async function fingerprintExtensionUsage({ pool, ownerId }: Owner): Promise<FingerprintExtensionUsage[]> {
  const { rows } = await pool.query<{ fingerprint_id: string; serial: number; name: string; extension_id: string }>(
    `SELECT f.id AS fingerprint_id, f.serial, f.name, x->>'id' AS extension_id
     FROM solinker_fingerprints f CROSS JOIN LATERAL jsonb_array_elements(f.extensions) x
     WHERE f.owner_id=$1 AND f.deleted_at IS NULL AND jsonb_typeof(f.extensions)='array'
     ORDER BY f.serial, x->>'id'`, [ownerId])
  return rows.map((row) => ({ fingerprintId: row.fingerprint_id, serial: row.serial, name: row.name, extensionId: row.extension_id }))
}

/** 删除没有配置引用的扩展；有引用的一个都不删。行删除后触发器排队删桶里的包。 */
export async function removeFingerprintExtensions({ pool, ownerId }: Owner, input: Input['remove']) {
  await transaction(pool, async (client) => {
    // 先锁行（和保存配置时的 FOR SHARE 互斥），再用新的语句数引用：等锁期间提交的配置也算进来。
    await client.query('SELECT id FROM solinker_fingerprint_extensions WHERE owner_id=$1 AND id = ANY($2::varchar[]) FOR UPDATE',
      [ownerId, input.ids])
    const { rows } = await client.query<{ id: string; configs: number }>(
      `SELECT e.id, (${referencing('e')}) AS configs FROM solinker_fingerprint_extensions e
       WHERE e.owner_id=$1 AND e.id = ANY($2::varchar[])`, [ownerId, input.ids])
    if (rows.some((row) => row.configs > 0)) throw conflict('还有配置在用这个扩展，请先从配置里移除', 'in_use')
    await client.query('DELETE FROM solinker_fingerprint_extensions WHERE owner_id=$1 AND id = ANY($2::varchar[])', [ownerId, input.ids])
  })
}

/** 保存配置前：配置引用的扩展都要是这个账号已上传的，`chromeId` 也要对得上。 */
export async function assertExtensionsUploaded(client: Queryable, ownerId: number, extensions: readonly FingerprintExtension[]) {
  if (!extensions.length) return
  // FOR SHARE：删除扩展要等这次保存提交，之后就能数到这个配置的引用。
  const { rows } = await client.query<Pick<Row, 'id' | 'chrome_id'>>(
    'SELECT id,chrome_id FROM solinker_fingerprint_extensions WHERE owner_id=$1 AND id = ANY($2::varchar[]) FOR SHARE',
    [ownerId, extensions.map((item) => item.id)])
  const found = new Map(rows.map((row) => [row.id, row]))
  if (extensions.some((item) => !found.has(item.id))) throw invalid('部分扩展尚未上传到服务器，请重新添加', {})
  if (extensions.some((item) => found.get(item.id)!.chrome_id !== item.chromeId)) throw invalid('扩展信息不一致，请重新添加', {})
}

export async function downloadFingerprintExtension(
  { pool, ownerId }: Owner, input: Input['download'], objects: SnapshotStoreSource = fingerprintSnapshotStore
) {
  const [row] = await readRows(pool, ownerId, [input.id])
  if (!row) throw notFound('扩展')
  const read = async () => {
    let bytes: Uint8Array
    try {
      bytes = await objects().get(row.object_key, row.size)
    } catch (error) {
      console.warn(JSON.stringify({ event: 'fingerprint_extension_read_failed', errorName: error instanceof Error ? error.name : typeof error }))
      throw new APIError('扩展暂时无法读取，请稍后重试', 503)
    }
    if (bytes.byteLength !== row.size || sha256Of(bytes) !== row.sha256) throw new APIError('扩展校验失败', 503)
    return new File([Buffer.from(bytes)], `${row.id}.bin`, { type: 'application/octet-stream' })
  }
  return read()
}

async function checkExtensionCount(client: Queryable, ownerId: number, limit: number) {
  const { rows: [count] } = await client.query<{ total: number }>(
    'SELECT count(*)::int AS total FROM solinker_fingerprint_extensions WHERE owner_id=$1', [ownerId])
  if (count!.total > limit) throw invalid(`扩展数量已达上限 ${MAX_ACCOUNT_EXTENSIONS} 个`, {})
}

export async function uploadFingerprintExtension(
  { pool, ownerId }: Owner, input: Input['upload'], objects: SnapshotStoreSource = fingerprintSnapshotStore,
): Promise<FingerprintExtensionRecord> {
  if (input.content.size < 1 || input.content.size > FINGERPRINT_EXTENSION_MAX_BYTES)
    throw invalid(`扩展大小须在 1–${FINGERPRINT_EXTENSION_MAX_BYTES} 字节之间`, { reason: 'invalid_file' })
  const [existing] = await readRows(pool, ownerId, [input.id])
  if (existing) return toRecord(existing)
  const chromeId = chromeExtensionId(input.key)
  const bytes = new Uint8Array(await input.content.arrayBuffer())
  const sha256 = sha256Of(bytes)
  if (sha256 !== input.sha256) throw invalid('扩展的 SHA-256 与内容不符', { reason: 'invalid_file' })
  await checkExtensionCount(pool, ownerId, MAX_ACCOUNT_EXTENSIONS - 1)
  const store = objects()

  const key = `browser-data/${ownerId}/extensions/${input.id}-${randomUUID()}`
  return storeUpload({
    pool, store, ownerId, key, bytes, sha256, mimeType: 'application/octet-stream',
  }, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), $2::int)', ['solinker_fingerprint_extensions', ownerId])
    const { rows: [inserted] } = await client.query<Row>(
      `INSERT INTO solinker_fingerprint_extensions(owner_id,id,chrome_id,name,version,key,source,description,icon,size,sha256,object_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (owner_id,id) DO NOTHING RETURNING ${columns}`,
      [ownerId, input.id, chromeId, input.name, input.version, input.key, input.source, input.description ?? null, input.icon ?? null,
        bytes.byteLength, sha256, key])
    if (!inserted) return { value: toRecord((await readRows(client, ownerId, [input.id]))[0]!), attached: false }
    await checkExtensionCount(client, ownerId, MAX_ACCOUNT_EXTENSIONS)
    return { value: toRecord(inserted), attached: true }
  })
}
