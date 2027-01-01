import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE solinker_workbench_campaigns (
      id uuid PRIMARY KEY,
      revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
      content jsonb NOT NULL,
      audience text NOT NULL CHECK (audience IN ('successful','subscribers','free','new','all')),
      placement text NOT NULL CHECK (placement IN ('dialog','banner')),
      priority smallint NOT NULL CHECK (priority BETWEEN 0 AND 100),
      published boolean NOT NULL,
      starts_at timestamptz NOT NULL,
      ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
      updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
      updated_by integer REFERENCES admin_users(id) ON DELETE SET NULL
    );
    CREATE INDEX solinker_campaigns_active ON solinker_workbench_campaigns (placement,ends_at) WHERE published;
    -- An issued receipt reserves a display slot briefly. Only a visible render counts as a view.
    CREATE TABLE solinker_campaign_receipts (
      id uuid PRIMARY KEY,
      campaign_id uuid NOT NULL REFERENCES solinker_workbench_campaigns(id),
      user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      placement text NOT NULL CHECK (placement IN ('dialog','banner')),
      invitation boolean NOT NULL,
      issued_at timestamptz NOT NULL DEFAULT statement_timestamp(),
      shown_at timestamptz,
      dismissed_at timestamptz,
      clicked_at timestamptz,
      muted_at timestamptz
    );
    CREATE INDEX solinker_campaign_history ON solinker_campaign_receipts (user_id,placement,issued_at);
    CREATE INDEX solinker_campaign_attribution ON solinker_campaign_receipts (user_id,clicked_at DESC)
      WHERE invitation AND clicked_at IS NOT NULL;
    CREATE INDEX solinker_campaign_totals ON solinker_campaign_receipts (campaign_id,user_id);
    UPDATE public.solinker_schema SET version = '20261213_110000_workbench_campaigns' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('活动历史和不再提示偏好须保留，降级请恢复迁移前的备份。')
}
