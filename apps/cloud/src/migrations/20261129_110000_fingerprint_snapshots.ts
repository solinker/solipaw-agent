import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 只加新表和触发器：运行中的旧版本不读不写它们；软删配置时多删一行快照，旧版本不受影响。
export const effect: MigrationEffect = { compatible: true }

/**
 * 配置的同步快照（`docs/fingerprint-sync-design.md` 的“服务器”）：
 * - `solinker_fingerprint_snapshots` 一个配置最多一行。`open` 第一次调用就写入这一行和加密过的数据密钥（`data_key`），
 *   这时 `revision` 是 0、快照各列为空；每次上传 `revision` 加一，`object_key` 指向桶里这一版的对象（每版一个新 key）。
 *   配置删除（软删 `deleted_at` 或真删）时这一行一起删；设备删除时 `device_id` 置空。
 * - `solinker_fingerprint_snapshot_deletions` 是要删的桶对象：行被删除或 `object_key` 变了，触发器在同一事务里把旧 key
 *   排进来，提交后由请求或 `cloud:cleanup` 删对象（和对话文件的 `solinker_conversation_file_deletions` 同一种做法）。
 * `down` 删掉表、触发器和函数（桶里的对象不动）。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "solinker_fingerprint_snapshots" (
    "fingerprint_id" varchar NOT NULL,
    "owner_id" integer NOT NULL,
    "data_key" varchar NOT NULL,
    "revision" integer DEFAULT 0 NOT NULL,
    "object_key" varchar(300),
    "size" integer,
    "sha256" varchar(64),
    "chromium" varchar(40),
    "items" text[],
    "device_id" varchar,
    "updated_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT "solinker_fingerprint_snapshots_pkey" PRIMARY KEY ("fingerprint_id"),
    CONSTRAINT "solinker_fingerprint_snapshots_object_key_key" UNIQUE ("object_key"),
    CONSTRAINT "solinker_fingerprint_snapshots_state_check" CHECK (
      ("revision" = 0 AND "object_key" IS NULL AND "size" IS NULL AND "sha256" IS NULL AND "chromium" IS NULL
        AND "items" IS NULL AND "updated_at" IS NULL)
      OR ("revision" > 0 AND "object_key" IS NOT NULL AND "size" > 0 AND "sha256" IS NOT NULL
        AND "chromium" IS NOT NULL AND "items" IS NOT NULL AND "updated_at" IS NOT NULL)),
    CONSTRAINT "solinker_fingerprint_snapshots_fingerprint_id_fkey" FOREIGN KEY ("fingerprint_id")
      REFERENCES "public"."solinker_fingerprints"("id") ON DELETE CASCADE,
    CONSTRAINT "solinker_fingerprint_snapshots_owner_id_fkey" FOREIGN KEY ("owner_id")
      REFERENCES "public"."users"("id") ON DELETE CASCADE,
    CONSTRAINT "solinker_fingerprint_snapshots_device_id_fkey" FOREIGN KEY ("device_id")
      REFERENCES "public"."devices"("id") ON DELETE SET NULL
  );
  CREATE INDEX "solinker_fingerprint_snapshots_owner_id_idx" ON "solinker_fingerprint_snapshots" USING btree ("owner_id");
  CREATE INDEX "solinker_fingerprint_snapshots_device_id_idx" ON "solinker_fingerprint_snapshots" USING btree ("device_id");

  CREATE TABLE "solinker_fingerprint_snapshot_deletions" (
    "object_key" varchar(300) NOT NULL,
    "owner_id" integer NOT NULL,
    "not_before" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT "solinker_fingerprint_snapshot_deletions_pkey" PRIMARY KEY ("object_key"),
    CONSTRAINT "solinker_fingerprint_snapshot_deletions_attempts_check" CHECK ("attempts" >= 0)
  );
  CREATE INDEX "solinker_fingerprint_snapshot_deletions_due_idx"
    ON "solinker_fingerprint_snapshot_deletions" USING btree ("not_before");

  CREATE FUNCTION public.solinker_fingerprint_snapshot_released() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF OLD.object_key IS NOT NULL AND (TG_OP = 'DELETE' OR OLD.object_key IS DISTINCT FROM NEW.object_key) THEN
        INSERT INTO public.solinker_fingerprint_snapshot_deletions(object_key, owner_id) VALUES (OLD.object_key, OLD.owner_id)
          ON CONFLICT (object_key) DO UPDATE
          SET not_before = LEAST(solinker_fingerprint_snapshot_deletions.not_before, EXCLUDED.not_before);
      END IF;
      RETURN NULL;
    END;
    $$;
  CREATE TRIGGER solinker_fingerprint_snapshots_released AFTER DELETE OR UPDATE OF object_key
    ON public.solinker_fingerprint_snapshots FOR EACH ROW EXECUTE FUNCTION public.solinker_fingerprint_snapshot_released();

  CREATE FUNCTION public.solinker_fingerprint_removed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      DELETE FROM public.solinker_fingerprint_snapshots WHERE fingerprint_id = NEW.id;
      RETURN NULL;
    END;
    $$;
  CREATE TRIGGER solinker_fingerprints_removed AFTER UPDATE OF deleted_at ON public.solinker_fingerprints
    FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
    EXECUTE FUNCTION public.solinker_fingerprint_removed();`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261129_110000_fingerprint_snapshots' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DROP TRIGGER solinker_fingerprints_removed ON public.solinker_fingerprints;
  DROP FUNCTION public.solinker_fingerprint_removed();
  DROP TABLE "solinker_fingerprint_snapshots";
  DROP FUNCTION public.solinker_fingerprint_snapshot_released();
  DROP TABLE "solinker_fingerprint_snapshot_deletions";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261129_100000_fingerprint_leases' WHERE id = 1`)
}
