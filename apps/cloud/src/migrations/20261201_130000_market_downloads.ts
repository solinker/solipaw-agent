import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 只加新表和它的行：运行中的旧版本不读不写它。
export const effect: MigrationEffect = { compatible: true }

/**
 * 脚本市场的下载记录（docs/script-marketplace-design.md 的“下载数与排序”）：`solinker_market_downloads` 每个账号对每个
 * 条目最多一行，记第一次下载的时间。下载数是行数，“最近热门”数最近 7 天的行；删掉副本再下载不重复计。条目删除时一并删除
 * （条目本身不能删）；账号不设外键，账号删掉后它的下载照样算在热度里。
 * 已有的市场副本补成记录，时间取副本的创建时间。`down` 删掉这张表。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "solinker_market_downloads" (
    "entry_id" varchar NOT NULL,
    "owner_id" integer NOT NULL,
    "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT "solinker_market_downloads_pkey" PRIMARY KEY ("entry_id", "owner_id"),
    CONSTRAINT "solinker_market_downloads_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "public"."market_scripts"("id") ON DELETE CASCADE
  );
  CREATE INDEX "solinker_market_downloads_entry_created_idx" ON "solinker_market_downloads" USING btree ("entry_id", "created_at");
  INSERT INTO "solinker_market_downloads" ("entry_id", "owner_id", "created_at")
    SELECT market_script_id, owner_id, min(created_at) FROM scripts
    WHERE market_script_id IS NOT NULL GROUP BY market_script_id, owner_id
    ON CONFLICT DO NOTHING;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261201_130000_market_downloads' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP TABLE "solinker_market_downloads";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261201_120000_fingerprint_sync' WHERE id = 1`)
}
