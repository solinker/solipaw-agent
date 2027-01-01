import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 旧服务可继续写个人文件；统一限额需在全部写入端升级后生效。
export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE solinker_cloud_quotas ADD COLUMN follows_plan boolean NOT NULL DEFAULT false;
    -- 旧默认 10 MB 改为随套餐，其他已分配的固定额度保持不变。
    UPDATE solinker_cloud_quotas SET follows_plan=true WHERE quota_bytes=10000000;

    -- 已有业务行是用量依据。临时对象的增量预留与清理权同生共灭。
    ALTER TABLE solinker_conversation_file_deletions
      ADD COLUMN reserved_bytes integer NOT NULL DEFAULT 0 CHECK (reserved_bytes >= 0);
    ALTER TABLE solinker_fingerprint_snapshot_deletions
      ADD COLUMN reserved_bytes integer NOT NULL DEFAULT 0 CHECK (reserved_bytes >= 0);
    CREATE INDEX solinker_conversation_pending_quota ON solinker_conversation_file_deletions (owner_id, not_before)
      WHERE reserved_bytes > 0 AND attempts = 0;
    CREATE INDEX solinker_snapshot_pending_quota ON solinker_fingerprint_snapshot_deletions (owner_id, not_before)
      WHERE reserved_bytes > 0 AND attempts = 0;
    UPDATE public.solinker_schema SET version = '20261212_150000_cloud_quota' WHERE id = 1;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE solinker_conversation_file_deletions DROP COLUMN reserved_bytes;
    ALTER TABLE solinker_fingerprint_snapshot_deletions DROP COLUMN reserved_bytes;
    ALTER TABLE solinker_cloud_quotas DROP COLUMN follows_plan;
    UPDATE public.solinker_schema SET version = '20261212_144000_platform_upload_cleanup' WHERE id = 1;
  `)
}
