import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  FINGERPRINT_LEASE_TTL_MS, FINGERPRINT_SNAPSHOT_MAX_BYTES, type FingerprintSnapshot, type ServerInputs,
} from '@solipaw/api'
import { fingerprintSyncSelectionSchema, type FingerprintSnapshotItem } from '@solipaw/contracts'
import { APIError } from 'payload'
import { cloudStorageConfigured, createCloudObjectStore, type CloudObjectStore } from '../cloud-object-store'
import { rpcError } from '../rpc/base'
import { conflict, invalid, notFound, transaction, type Owner, type Pool, type Queryable } from './db'
import { storeUpload } from './object-upload'
import { decryptProxyPassword, encryptProxyPassword } from './fingerprints'

/*
 * 配置的同步快照（`fingerprintSnapshotsContract`，`docs/fingerprint-sync-design.md` 的“服务器”）。一行一个配置
 * （`solinker_fingerprint_snapshots`）：`open` 第一次调用时写入这一行和数据密钥（用部署密钥加密，和代理密码同一种做法），
 * `revision` 为 0 表示还没上传过。内容是桌面端加密过的密文，在私有桶 `browser-data/<owner>/<fingerprint>/` 下，
 * 每次上传写一个新 key，所以 key 从不复用、写桶失败或库没提交都不会动到当前那一版。
 *
 * 新 key 在写桶前先排进 `solinker_fingerprint_snapshot_deletions`（留一段宽限），
 * 提交时从队列里认领；被替换或随配置删除的旧 key 由触发器在同一事务里排进队列，响应后（`releaseAccountSnapshotObjects`）
 * 和 `cloud:cleanup` 删除。
 */
type Input = ServerInputs['fingerprintSnapshots']

/** 删对象失败后隔这么久再试。 */
const RETRY_AFTER = "interval '5 minutes'"
const ttl = `${FINGERPRINT_LEASE_TTL_MS} * interval '1 millisecond'`
/** 上传快照的设备已经删掉时显示的名字。 */
export const REMOVED_DEVICE_NAME = '已删除的电脑'

interface Row {
  disabled: boolean; cleared_revision: number | null; fingerprint_id: string | null; data_key: string | null; revision: number | null; size: number | null; sha256: string | null
  chromium: string | null; items: FingerprintSnapshotItem[] | null; device_name: string | null; updated_at: Date | null; object_key: string | null
}
/** 配置（须是这个账号的、没删的）连同它的快照行（可能没有）。 */
const select = `SELECT coalesce(cardinality(f.sync)=0,false) AS disabled,s.cleared_revision,s.fingerprint_id,s.data_key,s.revision,s.size,s.sha256,s.chromium,s.items,d.name AS device_name,
  s.updated_at,s.object_key
  FROM solinker_fingerprints f LEFT JOIN solinker_fingerprint_snapshots s ON s.fingerprint_id=f.id
  LEFT JOIN devices d ON d.id=s.device_id
  WHERE f.id=$1 AND f.owner_id=$2 AND f.deleted_at IS NULL`

const toSnapshot = (row: Row): FingerprintSnapshot | null => !row.object_key || !row.revision ? null : ({
  id: row.fingerprint_id!, revision: row.revision, size: row.size!, sha256: row.sha256!, chromium: row.chromium!,
  items: row.items!, deviceName: row.device_name ?? REMOVED_DEVICE_NAME, updatedAt: row.updated_at!.getTime(),
})

export type SnapshotStoreSource = () => CloudObjectStore
let shared: CloudObjectStore | undefined
/** 存快照的桶；没配置时 `SERVICE_UNAVAILABLE` + `storage_unavailable`（桌面端只留本机那份）。 */
export const fingerprintSnapshotStore: SnapshotStoreSource = () => {
  if (!cloudStorageConfigured())
    throw rpcError('SERVICE_UNAVAILABLE', '服务器未配置文件存储，浏览器数据仅保存在本机', { reason: 'storage_unavailable' })
  return (shared ??= createCloudObjectStore())
}

const sha256Of = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const stale = () => conflict('服务器上的浏览器数据已经更新，请重新打开这个配置', 'stale_snapshot')

async function readRow(client: Queryable, ownerId: number, id: string, lock = '') {
  const { rows: [row] } = await client.query<Row>(`${select} ${lock}`, [id, ownerId])
  if (!row) throw notFound('配置')
  return row
}

export async function openFingerprintSnapshot({ pool, ownerId }: Owner, input: Input['open'], secret: string) {
  let row = await readRow(pool, ownerId, input.id)
  if (!row.data_key) {
    // 同时打开时只有一个密钥写进去，另一边读到的是写进去的那个。
    const key = encryptProxyPassword(randomBytes(32).toString('base64'), secret)
    await pool.query(
      `INSERT INTO solinker_fingerprint_snapshots(fingerprint_id,owner_id,data_key)
       SELECT id,owner_id,$3 FROM solinker_fingerprints WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL
       ON CONFLICT (fingerprint_id) DO NOTHING`, [input.id, ownerId, key])
    row = await readRow(pool, ownerId, input.id)
    if (!row.data_key) throw notFound('配置')
  }
  return { key: decryptProxyPassword(row.data_key, secret), snapshot: toSnapshot(row), clearedRevision: row.cleared_revision! }
}

export async function clearFingerprintSnapshot({ pool, ownerId }: Owner, input: Input['clear']) {
  return transaction(pool, async (client) => {
    // 与申请占用、提交上传使用同一组锁。配置行锁防止同时重新开启同步。
    for (const scope of ['solinker_fingerprint_leases', 'solinker_fingerprint_snapshots'])
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [scope, input.id])
    const row = await readRow(client, ownerId, input.id, 'FOR UPDATE OF f')
    if (!row.object_key && row.cleared_revision === input.revision + 1) return { cleared: true as const }
    if (!row.disabled) throw rpcError('CONFLICT', '请先关闭所有同步项并保存配置')
    if (!row.object_key || row.revision !== input.revision) throw stale()
    const held = await client.query(
      `SELECT 1 FROM solinker_fingerprint_leases WHERE fingerprint_id=$1 AND heartbeat_at > clock_timestamp() - ${ttl}`, [input.id])
    if (held.rowCount) throw conflict('请先关闭所有设备上正在使用此配置的浏览器', 'in_use')
    // 触发器排队释放旧对象。保留单调递增的版本号，让旧的待传数据失效。
    await client.query(
      `UPDATE solinker_fingerprint_snapshots SET revision=revision+1,cleared_revision=revision+1,
       object_key=NULL,size=NULL,sha256=NULL,chromium=NULL,items=NULL,device_id=NULL,updated_at=NULL
       WHERE fingerprint_id=$1 AND owner_id=$2`, [input.id, ownerId])
    return { cleared: true as const }
  })
}

export async function downloadFingerprintSnapshot(
  { pool, ownerId }: Owner, input: Input['download'], objects: SnapshotStoreSource = fingerprintSnapshotStore
) {
  const row = await readRow(pool, ownerId, input.id)
  if (!row.revision || row.revision !== input.revision || !row.object_key) throw stale()
  const store = objects()
  const read = async () => {
    let bytes: Uint8Array
    try {
      bytes = await store.get(row.object_key!, row.size!)
    } catch (error) {
      // 读的时候刚好被新的一版替换掉、旧对象已删：按过期处理，桌面端重新打开即可。
      const now = await readRow(pool, ownerId, input.id)
      if (now.revision !== input.revision) throw stale()
      console.warn(JSON.stringify({ event: 'fingerprint_snapshot_read_failed', errorName: error instanceof Error ? error.name : typeof error }))
      throw new APIError('浏览器数据暂时无法读取，请稍后重试', 503)
    }
    if (bytes.byteLength !== row.size || sha256Of(bytes) !== row.sha256) throw new APIError('浏览器数据校验失败', 503)
    return new File([Buffer.from(bytes)], `${input.id}-${row.revision}.bin`, { type: 'application/octet-stream' })
  }
  return read()
}

/** 上传的前提：这台设备（属于这个账号）正占着配置、版本对得上、已经有数据密钥。返回当前那一行。 */
async function assertUploadable(client: Queryable, ownerId: number, input: Input['upload'], lock = '') {
  const row = await readRow(client, ownerId, input.id, lock)
  const { rowCount: held } = await client.query(
    `SELECT 1 FROM solinker_fingerprint_leases l JOIN devices d ON d.id=l.device_id
     WHERE l.fingerprint_id=$1 AND l.device_id=$2 AND d.owner_id=$3 AND l.heartbeat_at > clock_timestamp() - ${ttl}`,
    [input.id, input.deviceId, ownerId])
  if (!held) throw rpcError('FORBIDDEN', '此配置未被本机占用，无法上传浏览器数据', { reason: 'not_leased' })
  // 没有数据密钥说明没调用过 `open`，手里的密文不可能是用这个配置的密钥加密的。
  if (!row.data_key || (row.revision ?? 0) !== input.baseRevision) throw stale()
  if (row.disabled) throw rpcError('CONFLICT', '此配置已关闭同步')
  return row
}

export async function uploadFingerprintSnapshot(
  { pool, ownerId }: Owner, input: Input['upload'], objects: SnapshotStoreSource = fingerprintSnapshotStore,
): Promise<FingerprintSnapshot> {
  if (!fingerprintSyncSelectionSchema.safeParse(input.items).success || !input.items.length)
    throw invalid('此同步选项不可用，请更新客户端后重试', { reason: 'invalid_file' })
  if (input.content.size < 1 || input.content.size > FINGERPRINT_SNAPSHOT_MAX_BYTES)
    throw invalid(`快照大小须在 1–${FINGERPRINT_SNAPSHOT_MAX_BYTES} 字节之间`, { reason: 'invalid_file' })
  const bytes = new Uint8Array(await input.content.arrayBuffer())
  const sha256 = sha256Of(bytes)
  if (sha256 !== input.sha256) throw invalid('快照的 SHA-256 与内容不符', { reason: 'invalid_file' })
  // 先不加锁看一遍，没占用或版本不对时不用写桶；提交前在锁里再看一遍。
  await assertUploadable(pool, ownerId, input)
  const store = objects()

  const key = `browser-data/${ownerId}/${input.id}/${input.baseRevision + 1}-${randomUUID()}`
  return storeUpload({
    pool, store, ownerId, key, bytes, sha256, mimeType: 'application/octet-stream',
  }, async (client) => {
    // 同一个配置的上传排队；FOR SHARE：这期间配置不会被删。
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', ['solinker_fingerprint_snapshots', input.id])
    await assertUploadable(client, ownerId, input, 'FOR SHARE OF f')
    // 换了 object_key：触发器把上一版的对象排进删除队列。
    await client.query(
      `UPDATE solinker_fingerprint_snapshots SET revision=revision+1,object_key=$2,size=$3,sha256=$4,chromium=$5,items=$6,
         device_id=$7,updated_at=clock_timestamp() WHERE fingerprint_id=$1`,
      [input.id, key, bytes.byteLength, sha256, input.chromium, [...new Set(input.items)], input.deviceId])
    return { value: toSnapshot(await readRow(client, ownerId, input.id))!, attached: true }
  })
}

/**
 * 删掉到期的排队对象（被替换或随配置删除的旧版本、没提交的上传，以及扩展的对象），最多 `limit` 个。先认领（下次重试推后
 * `RETRY_AFTER`），并发的清理会跳过；确认删掉之前一直留在队列里。还被快照行或扩展行引用的 key 不删。
 */
export async function releaseSnapshotObjects(pool: Pool, objects: CloudObjectStore, options: { ownerId?: number; limit?: number } = {}) {
  const { rows } = await pool.query<{ object_key: string }>(
    `UPDATE solinker_fingerprint_snapshot_deletions SET attempts=attempts+1,not_before=clock_timestamp() + ${RETRY_AFTER}
     WHERE object_key IN (
       SELECT q.object_key FROM solinker_fingerprint_snapshot_deletions q
       WHERE q.not_before <= clock_timestamp() AND ($1::int IS NULL OR q.owner_id=$1::int)
         AND NOT EXISTS (SELECT 1 FROM solinker_fingerprint_snapshots s WHERE s.object_key=q.object_key)
         AND NOT EXISTS (SELECT 1 FROM solinker_fingerprint_extensions e WHERE e.object_key=q.object_key)
       ORDER BY q.not_before LIMIT $2 FOR UPDATE SKIP LOCKED)
     RETURNING object_key`, [options.ownerId ?? null, options.limit ?? 100])
  let deleted = 0
  let failed = 0
  const keys = rows.map((row) => row.object_key)
  for (let start = 0; start < keys.length; start += 4)
    await Promise.all(keys.slice(start, start + 4).map(async (key) => {
      try {
        await objects.delete(key)
        await pool.query('DELETE FROM solinker_fingerprint_snapshot_deletions WHERE object_key=$1', [key])
        deleted++
      } catch (error) {
        failed++
        console.warn(JSON.stringify({ event: 'fingerprint_snapshot_delete_failed', errorName: error instanceof Error ? error.name : typeof error }))
      }
    }))
  return { deleted, failed }
}

/** 上传了新的一版或删了配置之后：响应发出后删这个账号到期的对象。失败的留给 `cloud:cleanup`。 */
export function releaseAccountSnapshotObjects({ pool, ownerId }: Owner, defer: (work: () => Promise<unknown>) => void) {
  if (!cloudStorageConfigured()) return
  defer(() => releaseSnapshotObjects(pool, fingerprintSnapshotStore(), { ownerId }).catch((error: unknown) => {
    console.warn(JSON.stringify({ event: 'fingerprint_snapshot_release_failed', errorName: error instanceof Error ? error.name : typeof error }))
  }))
}
