import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 新列可为空，旧版本不读也不写（保存时已有的值保留）。
export const effect: MigrationEffect = { compatible: true }

/**
 * 配置的同步项（docs/fingerprint-sync-design.md）：`solinker_fingerprints.sync` 是 `fingerprintSyncItems` 的数组，
 * 空是没设置过（按默认项同步），空数组是都不同步。之前服务器不存这一项，编辑器里勾选的同步项保存后就丢了。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE solinker_fingerprints ADD COLUMN IF NOT EXISTS sync text[];`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261201_120000_fingerprint_sync' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE solinker_fingerprints DROP COLUMN IF EXISTS sync;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261201_100000_fingerprint_extension_sources' WHERE id = 1`)
}
