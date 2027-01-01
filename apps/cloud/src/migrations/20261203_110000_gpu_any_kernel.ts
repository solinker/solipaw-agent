import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 删列：旧版本的 Payload 还会读这两列，部署时不能和旧版本共用数据库。
export const effect: MigrationEffect = { compatible: false, deletes: '指纹 GPU 的“起始大版本”“截止大版本”（不再按内核大版本限制 GPU）' }

/** GPU 目录各个内核大版本通用：去掉 `fingerprint_gpus.min_milestone`、`max_milestone`。 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE fingerprint_gpus DROP COLUMN IF EXISTS min_milestone, DROP COLUMN IF EXISTS max_milestone;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261203_110000_gpu_any_kernel' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE fingerprint_gpus ADD COLUMN IF NOT EXISTS min_milestone numeric, ADD COLUMN IF NOT EXISTS max_milestone numeric;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261203_100000_fingerprint_startup' WHERE id = 1`)
}
