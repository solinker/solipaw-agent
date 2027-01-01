import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 新列可为空，旧版本不读也不写（保存时已有的值保留）。
export const effect: MigrationEffect = { compatible: true }

/**
 * 配置打开时显示什么（`fingerprintStartupSchema`）：`solinker_fingerprints.startup` 是 `{ mode, urls? }`，
 * 空是没设置过（按同步项里有没有“会话”决定，见 `fingerprintStartupOf`）。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE solinker_fingerprints ADD COLUMN IF NOT EXISTS startup jsonb;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261203_100000_fingerprint_startup' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE solinker_fingerprints DROP COLUMN IF EXISTS startup;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261202_100000_proxy_pool' WHERE id = 1`)
}
