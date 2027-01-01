import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 新列可为空、新表旧版本不读：旧版本照常读写配置（保存时不带 `extensions` 列，已有的保留）。
export const effect: MigrationEffect = { compatible: true }

/**
 * 配置用的扩展（docs/fingerprint-extensions.md）：
 * - `solinker_fingerprints.extensions` 配置引用的扩展（`fingerprintExtensionSchema` 的数组）。
 * - `solinker_fingerprint_extensions` 按账号存的扩展，一份内容一行，写入后不改；`object_key` 是私有桶里的包，
 *   `key` 是写进包里 manifest 的打包公钥，`chrome_id` 由它算出（同一个扩展的各版本相同，按 owner_id + name 找来沿用）。
 *   行被删除（账号删除、以后的扩展管理）时触发器把对象排进同步快照的删除队列 `solinker_fingerprint_snapshot_deletions`。
 * `down` 删掉列、表、触发器和函数（桶里的对象不动）。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE solinker_fingerprints ADD COLUMN IF NOT EXISTS extensions jsonb;

  CREATE TABLE "solinker_fingerprint_extensions" (
    "owner_id" integer NOT NULL,
    "id" varchar(32) NOT NULL,
    "name" varchar(200) NOT NULL,
    "version" varchar(50) NOT NULL,
    "chrome_id" varchar(32) NOT NULL,
    "key" text NOT NULL,
    "source" varchar(10) NOT NULL,
    "description" varchar(500),
    "icon" text,
    "size" integer NOT NULL,
    "sha256" varchar(64) NOT NULL,
    "object_key" varchar(300) NOT NULL,
    "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT "solinker_fingerprint_extensions_pkey" PRIMARY KEY ("owner_id", "id"),
    CONSTRAINT "solinker_fingerprint_extensions_object_key_key" UNIQUE ("object_key"),
    CONSTRAINT "solinker_fingerprint_extensions_size_check" CHECK ("size" > 0),
    CONSTRAINT "solinker_fingerprint_extensions_source_check" CHECK ("source" IN ('crx', 'folder')),
    CONSTRAINT "solinker_fingerprint_extensions_owner_id_fkey" FOREIGN KEY ("owner_id")
      REFERENCES "public"."users"("id") ON DELETE CASCADE
  );

  CREATE INDEX "solinker_fingerprint_extensions_owner_name_idx" ON "solinker_fingerprint_extensions" ("owner_id", "name");

  CREATE FUNCTION public.solinker_fingerprint_extension_released() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      INSERT INTO public.solinker_fingerprint_snapshot_deletions(object_key, owner_id) VALUES (OLD.object_key, OLD.owner_id)
        ON CONFLICT (object_key) DO UPDATE
        SET not_before = LEAST(solinker_fingerprint_snapshot_deletions.not_before, EXCLUDED.not_before);
      RETURN NULL;
    END;
    $$;
  CREATE TRIGGER solinker_fingerprint_extensions_released AFTER DELETE
    ON public.solinker_fingerprint_extensions FOR EACH ROW EXECUTE FUNCTION public.solinker_fingerprint_extension_released();`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261130_130000_fingerprint_extensions' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DROP TABLE "solinker_fingerprint_extensions";
  DROP FUNCTION public.solinker_fingerprint_extension_released();
  ALTER TABLE solinker_fingerprints DROP COLUMN IF EXISTS extensions;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261130_120000_task_script_copies' WHERE id = 1`)
}
