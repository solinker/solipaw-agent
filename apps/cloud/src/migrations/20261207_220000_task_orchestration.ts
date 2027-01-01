import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Alters solinker_task_links primary key to `id` and adds orchestration columns; older code expects the old PK/shape.
export const effect: MigrationEffect = { compatible: false }

/**
 * 任务编排与闭环联动升级（`docs/task-orchestration-design.md`）：
 * - `tasks` 新增 `upstream_mode`（`any` / `all`，默认 `any`），支持菱形 DAG 多上游汇聚等待。
 * - `solinker_task_links` 主键升级为独立 `id`（允许同一对任务按不同条件配置多条分支联动），新增：
 *   `label`（分支名）、`enabled`（独立启停开关）、`when_cond`（条件守卫）、`row_filter`（逐条行过滤）、
 *   `delay_seconds`（延迟触发秒数）、`browser_mode`（`own` / `inherit` 继承上游浏览器）、`retry`（失败自动重试策略）、
 *   `on_failure`（`continue` / `stopChain` 失败影响策略）、`vars`（跨跳链路变量模板）。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TYPE "public"."enum_tasks_upstream_mode" AS ENUM('any', 'all');
  ALTER TABLE "tasks" ADD COLUMN "upstream_mode" "enum_tasks_upstream_mode" DEFAULT 'any' NOT NULL;

  ALTER TABLE "solinker_task_links" ADD COLUMN "id" varchar;
  UPDATE "solinker_task_links" SET "id" = md5("from_task_id" || ':' || "to_task_id" || ':' || "position"::text) WHERE "id" IS NULL;
  ALTER TABLE "solinker_task_links" ALTER COLUMN "id" SET NOT NULL;
  ALTER TABLE "solinker_task_links" DROP CONSTRAINT "solinker_task_links_pkey";
  ALTER TABLE "solinker_task_links" ADD CONSTRAINT "solinker_task_links_pkey" PRIMARY KEY ("id");
  CREATE INDEX "solinker_task_links_from_task_id_idx" ON "solinker_task_links" USING btree ("from_task_id", "position");

  ALTER TABLE "solinker_task_links"
    ADD COLUMN "label" varchar(80),
    ADD COLUMN "enabled" boolean DEFAULT true NOT NULL,
    ADD COLUMN "when_cond" jsonb,
    ADD COLUMN "row_filter" jsonb,
    ADD COLUMN "delay_seconds" integer DEFAULT 0 NOT NULL,
    ADD COLUMN "browser_mode" varchar(16) DEFAULT 'own' NOT NULL,
    ADD COLUMN "retry" jsonb DEFAULT '{"maxAttempts":0,"delaySeconds":10}'::jsonb NOT NULL,
    ADD COLUMN "on_failure" varchar(16) DEFAULT 'continue' NOT NULL,
    ADD COLUMN "vars" jsonb DEFAULT '{}'::jsonb NOT NULL,
    ADD CONSTRAINT "solinker_task_links_delay_check" CHECK ("delay_seconds" >= 0 AND "delay_seconds" <= 86400),
    ADD CONSTRAINT "solinker_task_links_browser_mode_check" CHECK ("browser_mode" IN ('own', 'inherit')),
    ADD CONSTRAINT "solinker_task_links_on_failure_check" CHECK ("on_failure" IN ('continue', 'stopChain')),
    ADD CONSTRAINT "solinker_task_links_vars_check" CHECK (jsonb_typeof("vars") = 'object');`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261207_220000_task_orchestration' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DELETE FROM "solinker_task_links" a USING "solinker_task_links" b
    WHERE a."from_task_id" = b."from_task_id" AND a."to_task_id" = b."to_task_id" AND a."position" > b."position";
  DROP INDEX IF EXISTS "solinker_task_links_from_task_id_idx";
  ALTER TABLE "solinker_task_links"
    DROP CONSTRAINT IF EXISTS "solinker_task_links_delay_check",
    DROP CONSTRAINT IF EXISTS "solinker_task_links_browser_mode_check",
    DROP CONSTRAINT IF EXISTS "solinker_task_links_on_failure_check",
    DROP CONSTRAINT IF EXISTS "solinker_task_links_vars_check",
    DROP CONSTRAINT "solinker_task_links_pkey",
    DROP COLUMN "label",
    DROP COLUMN "enabled",
    DROP COLUMN "when_cond",
    DROP COLUMN "row_filter",
    DROP COLUMN "delay_seconds",
    DROP COLUMN "browser_mode",
    DROP COLUMN "retry",
    DROP COLUMN "on_failure",
    DROP COLUMN "vars",
    DROP COLUMN "id",
    ADD CONSTRAINT "solinker_task_links_pkey" PRIMARY KEY ("from_task_id", "to_task_id");
  ALTER TABLE "tasks" DROP COLUMN "upstream_mode";
  DROP TYPE "public"."enum_tasks_upstream_mode";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261205_120000_gpu_catalog_completion' WHERE id = 1`)
}
