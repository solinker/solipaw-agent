import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 允许平台扩展在写桶前登记清理。没有账号的对象只由全局清理器处理。
export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE solinker_fingerprint_snapshot_deletions ALTER COLUMN owner_id DROP NOT NULL`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261212_144000_platform_upload_cleanup' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // 还有未处理的平台上传时由 NOT NULL 拒绝回滚，保留清理记录。
  await db.execute(sql`ALTER TABLE solinker_fingerprint_snapshot_deletions ALTER COLUMN owner_id SET NOT NULL`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261212_110000_task_workflows' WHERE id = 1`)
}
