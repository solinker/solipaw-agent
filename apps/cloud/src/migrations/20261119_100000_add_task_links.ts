import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// The previous release reads and writes `task` triggers and parameter bindings, which this one removes.
export const effect: MigrationEffect = { compatible: false }

/**
 * 任务串联改到上游（`docs/task-excel-and-links-design.md` 第 3 节）：
 * - `solinker_task_links`：上游任务完成后接着运行哪个任务、条件、时机、每条数据跑一次的数据集与参数映射；两头都外键到
 *   `tasks`，任一头删除时级联删除；同一对任务只有一条；不能接自己。
 * - 删掉 `tasks.triggers` 里的“任务完成后”（`type: 'task'`）和 `tasks.params` 里取上游数据的绑定（`{ from }`），不转换
 *   （2026-11-19 用户决定不兼容旧数据）。
 * `down` 删掉这张表并写回上一版本；删掉的旧触发和绑定不恢复。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "solinker_task_links" (
    "from_task_id" varchar NOT NULL,
    "to_task_id" varchar NOT NULL,
    "position" integer NOT NULL,
    "on_status" varchar NOT NULL,
    "with_data" boolean DEFAULT false NOT NULL,
    "timing" varchar NOT NULL,
    "each_row" varchar(100),
    "inputs" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT "solinker_task_links_pkey" PRIMARY KEY ("from_task_id", "to_task_id"),
    CONSTRAINT "solinker_task_links_not_self" CHECK ("from_task_id" <> "to_task_id"),
    CONSTRAINT "solinker_task_links_position_check" CHECK ("position" >= 0),
    CONSTRAINT "solinker_task_links_on_status_check" CHECK ("on_status" IN ('succeeded', 'failed', 'ended')),
    CONSTRAINT "solinker_task_links_timing_check" CHECK ("timing" IN ('run', 'batch')),
    CONSTRAINT "solinker_task_links_inputs_check" CHECK (jsonb_typeof("inputs") = 'object'),
    CONSTRAINT "solinker_task_links_from_task_id_fkey" FOREIGN KEY ("from_task_id") REFERENCES "public"."tasks"("id") ON DELETE CASCADE,
    CONSTRAINT "solinker_task_links_to_task_id_fkey" FOREIGN KEY ("to_task_id") REFERENCES "public"."tasks"("id") ON DELETE CASCADE
  );
  CREATE INDEX "solinker_task_links_to_task_id_idx" ON "solinker_task_links" USING btree ("to_task_id");
  UPDATE "tasks" SET "triggers" = (
    SELECT coalesce(jsonb_agg(item ORDER BY ord), '[]'::jsonb) FROM jsonb_array_elements("triggers") WITH ORDINALITY AS e(item, ord)
    WHERE item->>'type' <> 'task'
  ) WHERE "triggers" @> '[{"type":"task"}]'::jsonb;
  UPDATE "tasks" SET "params" = (
    SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb) FROM jsonb_each("params")
    WHERE NOT (jsonb_typeof(value) = 'object' AND value ? 'from')
  ) WHERE EXISTS (SELECT 1 FROM jsonb_each("params") WHERE jsonb_typeof(value) = 'object' AND value ? 'from');`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261119_100000_add_task_links' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP TABLE "solinker_task_links";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261118_161412_add_model_reasoning' WHERE id = 1`)
}
