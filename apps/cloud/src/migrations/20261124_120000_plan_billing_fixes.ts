import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// A nullable column, a new table, new or widened indexes and checks: older code reads and writes what it did before.
export const effect: MigrationEffect = { compatible: true }

/**
 * 套餐与积分整改（docs/subscription-plans-design.md 第 17 节）：
 * - `runs.purge_check_at`：数据保留清理下次检查这次运行的时间，清理只扫到期的，不再每轮重扫保留期内的运行。
 * - 一个账号可以有一个生效中和一个待开始的订阅（有效期内换套餐，当前套餐到期后开始）。
 * - 订阅命令增加 `terminate`（后台终止付费订阅）。
 * - `solinker_subscription_reminders`：到期提醒邮件，每次到期（续期后是新的到期时间）每个提前天数只发一次。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "runs" ADD COLUMN "purge_check_at" timestamp(3) with time zone;
  DROP INDEX "dataPurgedAt_endedAt_idx";
  CREATE INDEX "dataPurgedAt_purgeCheckAt_endedAt_idx" ON "runs" USING btree ("data_purged_at","purge_check_at","ended_at");
  DROP INDEX public.solinker_subscriptions_one_open_idx;
  CREATE UNIQUE INDEX solinker_subscriptions_one_active_idx ON public.solinker_subscriptions USING btree (owner_id, mode)
    WHERE ((status)::text = 'active'::text);
  CREATE UNIQUE INDEX solinker_subscriptions_one_scheduled_idx ON public.solinker_subscriptions USING btree (owner_id, mode)
    WHERE ((status)::text = 'scheduled'::text);
  ALTER TABLE public.solinker_subscription_commands DROP CONSTRAINT solinker_subscription_commands_kind_check;
  ALTER TABLE public.solinker_subscription_commands ADD CONSTRAINT solinker_subscription_commands_kind_check
    CHECK (((kind)::text = ANY (ARRAY['create'::text, 'renew'::text, 'renewal'::text, 'terminate'::text])));
  CREATE TABLE public.solinker_subscription_reminders (
    subscription_id uuid NOT NULL REFERENCES public.solinker_subscriptions(id) ON DELETE RESTRICT,
    ends_at timestamp with time zone NOT NULL,
    days integer NOT NULL CHECK (days > 0),
    sent_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    PRIMARY KEY (subscription_id, ends_at, days)
  );`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261124_120000_plan_billing_fixes' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DROP TABLE public.solinker_subscription_reminders;
  ALTER TABLE public.solinker_subscription_commands DROP CONSTRAINT solinker_subscription_commands_kind_check;
  ALTER TABLE public.solinker_subscription_commands ADD CONSTRAINT solinker_subscription_commands_kind_check
    CHECK (((kind)::text = ANY (ARRAY['create'::text, 'renew'::text, 'renewal'::text])));
  DROP INDEX public.solinker_subscriptions_one_scheduled_idx;
  DROP INDEX public.solinker_subscriptions_one_active_idx;
  CREATE UNIQUE INDEX solinker_subscriptions_one_open_idx ON public.solinker_subscriptions USING btree (owner_id, mode)
    WHERE ((status)::text = ANY (ARRAY['scheduled'::text, 'active'::text]));
  DROP INDEX "dataPurgedAt_purgeCheckAt_endedAt_idx";
  CREATE INDEX "dataPurgedAt_endedAt_idx" ON "runs" USING btree ("data_purged_at","ended_at");
  ALTER TABLE "runs" DROP COLUMN "purge_check_at";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261124_100000_add_task_network_record' WHERE id = 1`)
}
