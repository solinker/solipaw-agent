import { APIError } from 'payload'
import { putVerifiedObject, type CloudObjectStore } from '../cloud-object-store'
import { transaction, type Pool, type Queryable } from './db'

type Upload = {
  pool: Pool
  store: CloudObjectStore
  ownerId: number
  key: string
  bytes: Uint8Array
  sha256: string
  mimeType: string
}

const release = `UPDATE solinker_fingerprint_snapshot_deletions
  SET not_before=clock_timestamp() WHERE object_key=$1 AND attempts=0`

/** 先持久化清理任务，避免进程在写桶后退出时留下无主文件。上传期间不占数据库事务。 */
export async function storeUpload<T>(
  { pool, store, ownerId, key, bytes, sha256, mimeType }: Upload,
  commit: (client: Queryable) => Promise<{ value: T; attached: boolean }>,
): Promise<T> {
  await pool.query(`INSERT INTO solinker_fingerprint_snapshot_deletions(object_key,owner_id,not_before)
    VALUES ($1,$2,clock_timestamp() + interval '1 hour')`, [key, ownerId])
  try {
    await putVerifiedObject(store, key, bytes, { size: bytes.byteLength, mimeType, sha256 })
    return await transaction(pool, async client => {
      const result = await commit(client)
      if (!result.attached) {
        await client.query(release, [key])
        return result.value
      }
      // 业务记录与清理任务原子交接。清理程序已认领或超过期限就回滚业务写入。
      const claimed = await client.query(
        `DELETE FROM solinker_fingerprint_snapshot_deletions
         WHERE object_key=$1 AND attempts=0 AND not_before>clock_timestamp()`, [key])
      if (!claimed.rowCount) throw new APIError('上传超时，请重试', 503)
      return result.value
    })
  } catch (error) {
    // 如果提交成功但响应丢失，队列已无该对象，不会误删。
    await pool.query(release, [key]).catch(() => undefined)
    throw error
  }
}
