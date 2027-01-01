import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 只加可空的列和新表：运行中的旧版本插入、更新代理时写明列名，照常读写（它只认原生代理）。
export const effect: MigrationEffect = { compatible: true }

/**
 * 代理配置的节点、链式代理和订阅（docs/proxy-pool-design.md）：
 * - `solinker_proxies.node`：节点（mihomo 的一个 `proxies` 条目）的 JSON，和密码同一种加密，`credential_id` 是它的引用；
 *   类型取自 `server` 的开头（`vmess://主机:端口`）。节点的 `proxy_key` 是地址加内容的摘要。
 * - `upstream_id`：前置代理，被当前置的代理不能删（`RESTRICT`）。
 * - `solinker_proxy_sources`：订阅，地址加密（`url`），`host` 给列表显示；`fetch_via` 是拉取时经过的代理（删掉时置空）。
 *   代理的 `source_id` 指向它（订阅删掉时置空），`source_name` 是节点在订阅里的名称，`source_missing` 是最近一次更新时
 *   订阅里已经没有它。
 * `down` 删掉新列和新表（节点、订阅导入的代理一起删）。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "solinker_proxy_sources" (
    "id" varchar NOT NULL,
    "owner_id" integer NOT NULL,
    "name" varchar(60) NOT NULL,
    "host" varchar(253) NOT NULL,
    "url" text NOT NULL,
    "group_name" varchar(30),
    "auto_refresh" boolean DEFAULT true NOT NULL,
    "interval_minutes" integer DEFAULT 720 NOT NULL,
    "fetch_via" varchar,
    "refreshed_at" timestamp with time zone,
    "last_error" varchar(300),
    "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT "solinker_proxy_sources_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "solinker_proxy_sources_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE CASCADE,
    CONSTRAINT "solinker_proxy_sources_fetch_via_fkey" FOREIGN KEY ("fetch_via") REFERENCES "solinker_proxies"("id") ON DELETE SET NULL
  );
  CREATE INDEX "solinker_proxy_sources_owner_idx" ON "solinker_proxy_sources" USING btree ("owner_id");
  ALTER TABLE "solinker_proxies"
    ADD COLUMN "node" text,
    ADD COLUMN "upstream_id" varchar REFERENCES "solinker_proxies"("id") ON DELETE RESTRICT,
    ADD COLUMN "source_id" varchar REFERENCES "solinker_proxy_sources"("id") ON DELETE SET NULL,
    ADD COLUMN "source_name" varchar(100),
    ADD COLUMN "source_missing" boolean DEFAULT false NOT NULL;
  CREATE INDEX "solinker_proxies_upstream_idx" ON "solinker_proxies" USING btree ("upstream_id");
  CREATE INDEX "solinker_proxies_source_idx" ON "solinker_proxies" USING btree ("source_id");`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261210_110000_proxy_pool_nodes' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  UPDATE "solinker_fingerprints" SET "proxy_id" = NULL
    WHERE "proxy_id" IN (SELECT "id" FROM "solinker_proxies" WHERE "node" IS NOT NULL);
  UPDATE "solinker_proxies" SET "upstream_id" = NULL;
  DELETE FROM "solinker_proxies" WHERE "node" IS NOT NULL;
  ALTER TABLE "solinker_proxies" DROP COLUMN "source_missing", DROP COLUMN "source_name", DROP COLUMN "source_id",
    DROP COLUMN "upstream_id", DROP COLUMN "node";
  DROP TABLE "solinker_proxy_sources";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261210_100000_free_plan_all_triggers' WHERE id = 1`)
}
