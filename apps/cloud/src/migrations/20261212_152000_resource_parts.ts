import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 旧版清理器只删除单对象，会在分块仍在桶里时错误释放额度。部署时须停用旧的写入端和清理任务。
export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE solinker_cloud_resources
      ADD COLUMN part_digests text[],
      ADD COLUMN received_parts smallint[] NOT NULL DEFAULT '{}',
      ADD CONSTRAINT solinker_cloud_resource_parts_check CHECK (
        (part_digests IS NULL AND cardinality(received_parts)=0)
        OR (part_digests IS NOT NULL AND cardinality(part_digests) BETWEEN 2 AND 48
          AND cardinality(part_digests) = (declared_size+2097151)/2097152
          AND cardinality(received_parts) <= cardinality(part_digests)
          AND (state<>'ready' OR cardinality(received_parts) = cardinality(part_digests)))
      );
    UPDATE public.solinker_schema SET version = '20261212_152000_resource_parts' WHERE id = 1;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM solinker_cloud_resources WHERE part_digests IS NOT NULL) THEN
        RAISE EXCEPTION '存在分块文件，需先迁移或清理后再降级';
      END IF;
    END $$;
    ALTER TABLE solinker_cloud_resources DROP COLUMN part_digests, DROP COLUMN received_parts;
    UPDATE public.solinker_schema SET version = '20261212_151000_cloud_transfers' WHERE id = 1;
  `)
}
