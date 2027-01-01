import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Older wallet readers reject the new lot source.
export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE solinker_billing_settings
      ADD COLUMN checkin_revision integer NOT NULL DEFAULT 1,
      ADD COLUMN checkin_enabled boolean NOT NULL DEFAULT false,
      ADD COLUMN checkin_credits integer NOT NULL DEFAULT 100 CHECK (checkin_credits BETWEEN 1 AND 1000000),
      ADD COLUMN checkin_expiry_days integer NOT NULL DEFAULT 30 CHECK (checkin_expiry_days BETWEEN 1 AND 365);

    ALTER TABLE solinker_wallet_lots
      DROP CONSTRAINT solinker_wallet_lots_source_type_check,
      ADD CONSTRAINT solinker_wallet_lots_source_type_check CHECK
        (source_type IN ('subscription','free_monthly','payment','redemption','invitation','adjustment','onboarding','checkin')),
      -- The unnamed Flash scope check introduced by commercial_policy.
      DROP CONSTRAINT solinker_wallet_lots_check3,
      ADD CONSTRAINT solinker_wallet_lots_flash_scope CHECK
        (NOT flash_only OR source_type IN ('invitation','free_monthly','onboarding','checkin'));
    CREATE INDEX solinker_checkin_day ON solinker_wallet_lots(source_key) WHERE source_type='checkin';
    UPDATE public.solinker_schema SET version = '20261213_180000_daily_checkin' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('请保留已发放的签到积分，停写后前向修复。')
}
