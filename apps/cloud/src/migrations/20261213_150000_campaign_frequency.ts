import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE solinker_workbench_campaigns
      ADD COLUMN dialog_interval_days smallint NOT NULL DEFAULT 0 CHECK (dialog_interval_days IN (0,1,3,7)),
      ADD COLUMN max_dialogs integer DEFAULT 2 CHECK (max_dialogs > 0);
    -- Historical views still count towards the cap. Only new dialogs identify their login or desktop launch.
    ALTER TABLE solinker_campaign_receipts ADD COLUMN entry_hash text;
    UPDATE public.solinker_schema SET version = '20261213_150000_campaign_frequency' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('请保留活动频次及展示历史，旧版本可直接使用此数据库。')
}
