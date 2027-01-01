import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// New tables and nullable columns: the previous release ignores them and keeps working.
export const effect: MigrationEffect = { compatible: true }

/**
 * 桌面客户端灰度发布（docs/desktop-release.md#灰度发布）：
 * - 全局 `desktop_rollout`（后台“灰度发布”）：稳定版本、灰度版本、灰度比例，以及优先更新的设备（`desktop_rollout_rels`）。
 *   没有保存过时稳定版本为空，更新与官网下载照旧取各平台最高的已发布版本。
 * - `devices` 加更新 ID、灰度分组与最近一次更新失败。已有设备为空，下次登记时由客户端补上。
 * 不改任何数据。`down` 删表删列并写回上一版本。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "desktop_rollout" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"stable_version" varchar,
  	"candidate_version" varchar,
  	"percent" numeric DEFAULT 0 NOT NULL,
  	"updated_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone
  );
  
  CREATE TABLE "desktop_rollout_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"devices_id" varchar
  );
  
  ALTER TABLE "devices" ADD COLUMN "update_id" varchar;
  ALTER TABLE "devices" ADD COLUMN "rollout_group" numeric;
  ALTER TABLE "devices" ADD COLUMN "update_error" varchar;
  ALTER TABLE "devices" ADD COLUMN "update_error_at" timestamp(3) with time zone;
  ALTER TABLE "desktop_rollout_rels" ADD CONSTRAINT "desktop_rollout_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."desktop_rollout"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "desktop_rollout_rels" ADD CONSTRAINT "desktop_rollout_rels_devices_fk" FOREIGN KEY ("devices_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "desktop_rollout_rels_order_idx" ON "desktop_rollout_rels" USING btree ("order");
  CREATE INDEX "desktop_rollout_rels_parent_idx" ON "desktop_rollout_rels" USING btree ("parent_id");
  CREATE INDEX "desktop_rollout_rels_path_idx" ON "desktop_rollout_rels" USING btree ("path");
  CREATE INDEX "desktop_rollout_rels_devices_id_idx" ON "desktop_rollout_rels" USING btree ("devices_id");
  CREATE INDEX "devices_update_id_idx" ON "devices" USING btree ("update_id");`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261118_111950_add_desktop_rollout' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "desktop_rollout" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "desktop_rollout_rels" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "desktop_rollout" CASCADE;
  DROP TABLE "desktop_rollout_rels" CASCADE;
  DROP INDEX "devices_update_id_idx";
  ALTER TABLE "devices" DROP COLUMN "update_id";
  ALTER TABLE "devices" DROP COLUMN "rollout_group";
  ALTER TABLE "devices" DROP COLUMN "update_error";
  ALTER TABLE "devices" DROP COLUMN "update_error_at";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261118_100000_add_chat_model_preference' WHERE id = 1`)
}
