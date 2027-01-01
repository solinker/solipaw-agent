import { sql } from '@payloadcms/db-postgres'
import { APIError, type PayloadRequest } from 'payload'
import { isPlatformAdmin } from '../access/identity'
import { withOperationsTransaction } from './operations-transaction'

const rules = {
  'browser-kernels': {
    table: 'browser_kernels',
    reason: '请先停用浏览器内核，再删除。',
    blocked: sql`enabled`,
  },
  'fingerprint-gpus': {
    table: 'fingerprint_gpus',
    reason: '已启用过的 GPU 需要保留，旧指纹仍可能引用它。',
    blocked: sql`status <> 'candidate'`,
  },
} as const

export async function deleteOperationsRecord(req: PayloadRequest, resource: string, rawID: string, remove: boolean) {
  if (!isPlatformAdmin(req)) throw new APIError('仅管理员可执行此操作', 403)
  if (resource !== 'browser-kernels' && resource !== 'fingerprint-gpus')
    throw new APIError('目录不存在', 404)
  const id = Number(rawID)
  if (!/^[1-9]\d{0,9}$/.test(rawID) || id > 2147483647) throw new APIError('记录标识无效', 400)
  const rule = rules[resource]
  try {
    return await withOperationsTransaction(req, async tx => {
      const result = await tx.execute<{ blocked: boolean }>(
        sql`SELECT ${rule.blocked} AS blocked FROM ${sql.identifier(rule.table)}
          WHERE id=${id} ${remove ? sql`FOR UPDATE` : sql.empty()}`
      )
      const record = result.rows[0]
      if (!record) throw new APIError('记录不存在，可能已被删除', 404)
      if (record.blocked) return { allowed: false as const, reason: rule.reason }
      if (remove) await req.payload.delete({
        collection: resource, id, req, overrideAccess: true, overrideLock: false, depth: 0,
      })
      return { allowed: true as const }
    })
  } catch (error) {
    const failed = error as { code?: string; cause?: { code?: string } }
    if (['23503', '23514'].includes(failed?.code ?? failed?.cause?.code ?? ''))
      return { allowed: false as const, reason: '记录状态或关联关系已变化，请刷新后查看。' }
    throw error
  }
}
