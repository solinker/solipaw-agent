import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Releases before 20261117_220000_add_schema_compatibility compare the schema version exactly.
export const effect: MigrationEffect = { compatible: false }

/**
 * 任务的高级设置（`docs/task-batch-chain-design.md` 阶段 2），只对内置浏览器：
 * - `fresh_profile`：用户目录每次全新，默认 false；
 * - `load_images`：加载图片，默认 true。
 * 已有任务取默认值，不删任何数据。`down` 删掉这两列并写回上一版本。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "tasks" ADD COLUMN "fresh_profile" boolean DEFAULT false NOT NULL;
  ALTER TABLE "tasks" ADD COLUMN "load_images" boolean DEFAULT true NOT NULL;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261117_150000_add_task_browser_options' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "tasks" DROP COLUMN "fresh_profile";
  ALTER TABLE "tasks" DROP COLUMN "load_images";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261117_140000_add_task_browsers' WHERE id = 1`)
}
