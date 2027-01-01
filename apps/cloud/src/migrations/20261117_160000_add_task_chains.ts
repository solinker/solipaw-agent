import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Releases before 20261117_220000_add_schema_compatibility compare the schema version exactly.
export const effect: MigrationEffect = { compatible: false }

/**
 * 任务串联（`docs/task-batch-chain-design.md` 阶段 3）：运行可以由另一个任务的运行触发。
 * - `enum_runs_trigger` 加 `task`；
 * - `runs.cause_run_id`：触发它的上游运行；`runs.chain_id`：同一条链的运行共用（带索引）。
 * 任务的触发与参数是 jsonb，“任务完成后”和“来自任务的数据集”不需要改表。不删任何数据。
 * `down` 在已经有串联触发的运行时拒绝（枚举去不掉这个值），回退用部署前的备份；否则删掉两列、恢复枚举并写回上一版本。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TYPE "public"."enum_runs_trigger" ADD VALUE 'task';
  ALTER TABLE "runs" ADD COLUMN "cause_run_id" varchar;
  ALTER TABLE "runs" ADD COLUMN "chain_id" varchar;
  CREATE INDEX "runs_chain_id_idx" ON "runs" USING btree ("chain_id");`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261117_160000_add_task_chains' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  const used = await db.execute(sql`SELECT count(*) AS n FROM public.runs WHERE trigger::text = 'task'`)
  if (Number((used.rows[0] as { n: number | string }).n) > 0)
    throw new Error('已有由任务串联触发的运行，去掉 task 会丢失它们，不提供降级，请从部署前的备份还原。')
  await db.execute(sql`
  ALTER TABLE "runs" ALTER COLUMN "trigger" SET DATA TYPE text;
  DROP TYPE "public"."enum_runs_trigger";
  CREATE TYPE "public"."enum_runs_trigger" AS ENUM('manual', 'schedule', 'localApi', 'webhook', 'trial');
  ALTER TABLE "runs" ALTER COLUMN "trigger" SET DATA TYPE "public"."enum_runs_trigger" USING "trigger"::"public"."enum_runs_trigger";
  DROP INDEX "runs_chain_id_idx";
  ALTER TABLE "runs" DROP COLUMN "cause_run_id";
  ALTER TABLE "runs" DROP COLUMN "chain_id";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261117_150000_add_task_browser_options' WHERE id = 1`)
}
