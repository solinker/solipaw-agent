import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// A column with a default: older code neither reads nor writes it, and its inserts get the default.
export const effect: MigrationEffect = { compatible: true }

/**
 * 任务运行时记录网络请求（docs/network-panel-design.md §9，D3）：`network_record` 为 `none` / `failed` / `all`，默认
 * `failed`（只留失败步骤前后的请求）。记录只在设备上，服务器只存这个设置。已有任务取默认值，不删任何数据。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TYPE "public"."enum_tasks_network_record" AS ENUM('none', 'failed', 'all');
  ALTER TABLE "tasks" ADD COLUMN "network_record" "enum_tasks_network_record" DEFAULT 'failed' NOT NULL;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261124_100000_add_task_network_record' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "tasks" DROP COLUMN "network_record";
  DROP TYPE "public"."enum_tasks_network_record";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261122_150000_positioned_whenever' WHERE id = 1`)
}
