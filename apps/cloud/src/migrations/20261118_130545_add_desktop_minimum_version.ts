import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// A nullable column: the previous release ignores it and keeps working.
export const effect: MigrationEffect = { compatible: true }

/**
 * 后台“灰度发布”加“最低可用版本”（`desktop_rollout.minimum_version`，docs/desktop-release.md#灰度发布）：低于它的客户端
 * 打开工作台只显示“请更新客户端”。空着不限制。不改任何数据。`down` 删列并写回上一版本。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "desktop_rollout" ADD COLUMN "minimum_version" varchar;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261118_130545_add_desktop_minimum_version' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "desktop_rollout" DROP COLUMN "minimum_version";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261118_111950_add_desktop_rollout' WHERE id = 1`)
}
