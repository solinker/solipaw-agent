import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 新表加两个带默认值的列：运行中的版本查询和插入都写明列名，照常读写。
export const effect: MigrationEffect = { compatible: true }

/**
 * 配置管理的“状态”和“标签”（`docs/fingerprint-storage-design.md` 的“状态与标签”）：
 * - `solinker_fingerprint_labels`：每个账号自己定义的状态（`kind = 'status'`）和标签（`'tag'`），同一类里名字不重复，
 *   `position` 是创建先后。
 * - `solinker_fingerprints.status_id`：最多一个状态，删掉状态时置空；`tag_ids`：标签 id，按添加先后，删掉标签时由服务去掉。
 * 不进配置内容，改了不升 `revision`。`down` 删掉两列和新表。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "solinker_fingerprint_labels" (
    "id" varchar NOT NULL,
    "owner_id" integer NOT NULL,
    "kind" varchar(10) NOT NULL,
    "name" varchar(30) NOT NULL,
    "color" varchar(7) NOT NULL,
    "position" integer NOT NULL,
    "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT "solinker_fingerprint_labels_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "solinker_fingerprint_labels_owner_id_kind_name_key" UNIQUE ("owner_id", "kind", "name"),
    CONSTRAINT "solinker_fingerprint_labels_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE CASCADE,
    CONSTRAINT "solinker_fingerprint_labels_kind_check" CHECK ("kind" IN ('status', 'tag')),
    CONSTRAINT "solinker_fingerprint_labels_color_check" CHECK ("color" ~ '^#[0-9a-f]{6}$')
  );
  ALTER TABLE "solinker_fingerprints"
    ADD COLUMN "status_id" varchar REFERENCES "solinker_fingerprint_labels"("id") ON DELETE SET NULL,
    ADD COLUMN "tag_ids" varchar[] DEFAULT '{}' NOT NULL;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261127_110000_fingerprint_labels' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "solinker_fingerprints" DROP COLUMN "tag_ids", DROP COLUMN "status_id";
  DROP TABLE "solinker_fingerprint_labels";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261127_100000_gpu_survey_refresh' WHERE id = 1`)
}
