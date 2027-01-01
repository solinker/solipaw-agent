import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 只放宽：旧版本按 owner_id = 某账号读写，读不到平台扩展（owner_id 为空），照常可用。
export const effect: MigrationEffect = { compatible: true }

/**
 * 平台扩展（docs/daily-browser-design.md §13）：`solinker_fingerprint_extensions` 里 `owner_id` 为空的行是平台发布的扩展
 * （日常浏览器用的 Solipaw 扩展），所有账号共用，只由发布脚本写入。
 * - `owner_id` 可为空；主键换成 (owner_id, id) 的唯一约束（账号的行照旧唯一、`ON CONFLICT (owner_id,id)` 照旧可用），
 *   平台的行另用 `id` 的部分唯一索引。
 * - 删行触发器不给平台的行排删除队列（队列要账号；平台的包不随行删除，要删时手动清桶）。
 * `down` 删掉平台的行、恢复主键和触发器（桶里平台的包不动）。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "solinker_fingerprint_extensions" DROP CONSTRAINT "solinker_fingerprint_extensions_pkey";
  ALTER TABLE "solinker_fingerprint_extensions" ALTER COLUMN "owner_id" DROP NOT NULL;
  ALTER TABLE "solinker_fingerprint_extensions" ADD CONSTRAINT "solinker_fingerprint_extensions_owner_id_id_key" UNIQUE ("owner_id", "id");
  CREATE UNIQUE INDEX "solinker_fingerprint_extensions_platform_id_idx" ON "solinker_fingerprint_extensions" ("id") WHERE "owner_id" IS NULL;

  CREATE OR REPLACE FUNCTION public.solinker_fingerprint_extension_released() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF OLD.owner_id IS NULL THEN
        RETURN NULL;
      END IF;
      INSERT INTO public.solinker_fingerprint_snapshot_deletions(object_key, owner_id) VALUES (OLD.object_key, OLD.owner_id)
        ON CONFLICT (object_key) DO UPDATE
        SET not_before = LEAST(solinker_fingerprint_snapshot_deletions.not_before, EXCLUDED.not_before);
      RETURN NULL;
    END;
    $$;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261204_100000_platform_extensions' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DELETE FROM "solinker_fingerprint_extensions" WHERE "owner_id" IS NULL;
  DROP INDEX "solinker_fingerprint_extensions_platform_id_idx";
  ALTER TABLE "solinker_fingerprint_extensions" DROP CONSTRAINT "solinker_fingerprint_extensions_owner_id_id_key";
  ALTER TABLE "solinker_fingerprint_extensions" ALTER COLUMN "owner_id" SET NOT NULL;
  ALTER TABLE "solinker_fingerprint_extensions" ADD CONSTRAINT "solinker_fingerprint_extensions_pkey" PRIMARY KEY ("owner_id", "id");

  CREATE OR REPLACE FUNCTION public.solinker_fingerprint_extension_released() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      INSERT INTO public.solinker_fingerprint_snapshot_deletions(object_key, owner_id) VALUES (OLD.object_key, OLD.owner_id)
        ON CONFLICT (object_key) DO UPDATE
        SET not_before = LEAST(solinker_fingerprint_snapshot_deletions.not_before, EXCLUDED.not_before);
      RETURN NULL;
    END;
    $$;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261203_110000_gpu_any_kernel' WHERE id = 1`)
}
