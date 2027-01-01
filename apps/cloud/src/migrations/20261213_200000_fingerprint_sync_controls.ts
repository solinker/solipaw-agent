import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 旧服务会将已经清理的版本当成可下载的快照。
export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE solinker_fingerprint_sync_defaults (
      owner_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      items text[] NOT NULL
    );
    ALTER TABLE solinker_fingerprint_snapshots
      ADD COLUMN cleared_revision integer NOT NULL DEFAULT 0 CHECK (cleared_revision >= 0),
      DROP CONSTRAINT solinker_fingerprint_snapshots_state_check,
      ADD CONSTRAINT solinker_fingerprint_snapshots_state_check CHECK (
        (revision = cleared_revision AND object_key IS NULL AND size IS NULL AND sha256 IS NULL
          AND chromium IS NULL AND items IS NULL AND updated_at IS NULL)
        OR (revision > cleared_revision AND object_key IS NOT NULL AND size > 0 AND sha256 IS NOT NULL
          AND chromium IS NOT NULL AND items IS NOT NULL AND updated_at IS NOT NULL)
      );
    UPDATE public.solinker_schema SET version = '20261213_200000_fingerprint_sync_controls' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('请保留账号同步选择和清理版本，防止旧设备重新提交已清理的快照。')
}
