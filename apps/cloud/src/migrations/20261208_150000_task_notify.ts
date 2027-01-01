import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// A column with a default: older code neither reads nor writes it, and its inserts get the default.
export const effect: MigrationEffect = { compatible: true }

/**
 * 运行通知跟随任务（docs/task-launchpad-design.md「运行通知跟随任务」）：`tasks.notify` 是 `{ when, channels }`，什么时候发
 * （`off` / `problems` / `always`）、发到哪些渠道（`desktop` 系统通知与推送渠道；推送渠道的凭据只在设备上，这里只记选了哪些）。
 * 已有任务取默认值 `{"when":"problems","channels":["desktop"]}`：出问题时发系统通知。不删任何数据。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "tasks" ADD COLUMN "notify" jsonb DEFAULT '{"when":"problems","channels":["desktop"]}'::jsonb NOT NULL;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261208_150000_task_notify' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "tasks" DROP COLUMN "notify";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261208_120000_redemption_codes' WHERE id = 1`)
}
