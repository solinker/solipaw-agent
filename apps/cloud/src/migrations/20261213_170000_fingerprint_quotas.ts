import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

/** Each change appends a revision. A null owner is the platform, never a deleted account. */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE solinker_fingerprint_quotas (
      id serial PRIMARY KEY, owner_id integer REFERENCES users(id) ON DELETE CASCADE,
      limits jsonb NOT NULL CHECK(jsonb_typeof(limits)='object' AND limits ?& ARRAY['total','daily']),
      admin_id integer NOT NULL, reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 2 AND 200),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX solinker_fingerprint_quota_history ON solinker_fingerprint_quotas(owner_id,id DESC);
    CREATE TRIGGER solinker_fingerprint_quota_revisions BEFORE UPDATE ON solinker_fingerprint_quotas
      FOR EACH ROW EXECUTE FUNCTION solinker_wallet_immutable();
    UPDATE public.solinker_schema SET version = '20261213_170000_fingerprint_quotas' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('请保留配置配额和调整历史，旧版本可直接使用此数据库。')
}
