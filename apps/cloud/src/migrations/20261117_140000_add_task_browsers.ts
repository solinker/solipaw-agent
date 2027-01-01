import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Releases before 20261117_220000_add_schema_compatibility compare the schema version exactly.
export const effect: MigrationEffect = { compatible: false }

/**
 * 任务可以选几个浏览器，一次触发每个浏览器各跑一次（`docs/task-batch-chain-design.md` 阶段 1）：
 * - `tasks.browsers`（jsonb）替换 `tasks.browser_profile_id`：`{ type: 'config', id }` 是配置管理里的配置，
 *   `{ type: 'profile', id }` 是绑定设备上的浏览器资料。已有任务原来的资料搬成 `[{ type: 'profile', id }]`，不丢；
 * - `tasks.concurrency`：同时跑几个，默认 1；
 * - `runs.batch_id`（同一次触发的几次运行共用，只有一次时为空）与 `runs.browser_label`（这次用的浏览器的名字）。
 * 不删任何数据。`down` 把第一个浏览器写回 `browser_profile_id`（配置管理里的配置没有对应的资料行，写的是配置 ID），
 * 删掉新加的列并写回上一版本。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "tasks" ADD COLUMN "browsers" jsonb;
  UPDATE "tasks" SET "browsers" = jsonb_build_array(jsonb_build_object('type', 'profile', 'id', "browser_profile_id"));
  ALTER TABLE "tasks" ALTER COLUMN "browsers" SET NOT NULL;
  ALTER TABLE "tasks" ADD COLUMN "concurrency" numeric DEFAULT 1 NOT NULL;
  ALTER TABLE "tasks" DROP COLUMN "browser_profile_id";
  ALTER TABLE "runs" ADD COLUMN "batch_id" varchar;
  ALTER TABLE "runs" ADD COLUMN "browser_label" varchar;
  CREATE INDEX "runs_batch_id_idx" ON "runs" USING btree ("batch_id");`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261117_140000_add_task_browsers' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DROP INDEX "runs_batch_id_idx";
  ALTER TABLE "runs" DROP COLUMN "batch_id";
  ALTER TABLE "runs" DROP COLUMN "browser_label";
  ALTER TABLE "tasks" ADD COLUMN "browser_profile_id" varchar;
  UPDATE "tasks" SET "browser_profile_id" = "browsers"->0->>'id';
  ALTER TABLE "tasks" ALTER COLUMN "browser_profile_id" SET NOT NULL;
  ALTER TABLE "tasks" DROP COLUMN "browsers";
  ALTER TABLE "tasks" DROP COLUMN "concurrency";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261117_130000_add_task_run_options' WHERE id = 1`)
}
