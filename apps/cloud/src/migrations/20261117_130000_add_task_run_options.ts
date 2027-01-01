import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Releases before 20261117_220000_add_schema_compatibility compare the schema version exactly.
export const effect: MigrationEffect = { compatible: false }

/**
 * 任务的运行方式进服务器（`docs/task-batch-chain-design.md` 阶段 0）：运行时限、后台运行和运行结束后的浏览器以前
 * 只存在桌面端本地库的 `key_values`，本地库每次升版本都会清空它们。现在是 `tasks` 的三列：
 * - `timeout_minutes`：单次运行的时限（分钟，不含暂停），空为不限；
 * - `headless`：内置浏览器后台运行，默认 false；
 * - `after_run`：运行结束后的浏览器 `keep` / `keepOnFailure` / `close`，默认 `keep`。
 * 已有任务取默认值（不限时、显示窗口、保留），本机原来设置过的时限不搬过来，需要重新设置。不删任何数据。
 * `down` 删掉这三列并写回上一版本。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TYPE "public"."enum_tasks_after_run" AS ENUM('keep', 'keepOnFailure', 'close');
  ALTER TABLE "tasks" ADD COLUMN "timeout_minutes" numeric;
  ALTER TABLE "tasks" ADD COLUMN "headless" boolean DEFAULT false NOT NULL;
  ALTER TABLE "tasks" ADD COLUMN "after_run" "enum_tasks_after_run" DEFAULT 'keep' NOT NULL;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261117_130000_add_task_run_options' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "tasks" DROP COLUMN "timeout_minutes";
  ALTER TABLE "tasks" DROP COLUMN "headless";
  ALTER TABLE "tasks" DROP COLUMN "after_run";
  DROP TYPE "public"."enum_tasks_after_run";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261117_100000_add_fingerprint_gpus' WHERE id = 1`)
}
