import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 新表，加上配置表两个可空的列：运行中的旧版本插入、更新配置都写明列名，照常读写。
export const effect: MigrationEffect = { compatible: true }

/**
 * 代理配置（docs/proxy-pool-design.md）：
 * - `solinker_proxies`：每个账号的代理，地址加账号（`proxy_key`，同 `fingerprintProxyExitKey`）不重复；密码和配置的代理密码
 *   一样用部署密钥加密（`password`），`credential_id` 是它的引用，改密码换新的。`last_check`、`quality` 是最近一次检测的结果。
 * - `solinker_fingerprints.proxy_id`：配置固定用池里的这个代理，有配置引用时不能删（`RESTRICT`，配置删除时置空）；
 *   `proxy_group`：配置用这个分组，启动时在组里挑。
 * `down` 删掉两列和新表。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "solinker_proxies" (
    "id" varchar NOT NULL,
    "owner_id" integer NOT NULL,
    "name" varchar(100) NOT NULL,
    "group_name" varchar(30),
    "server" varchar(512) NOT NULL,
    "username" varchar(255),
    "proxy_key" varchar(800) NOT NULL,
    "credential_id" varchar,
    "password" text,
    "remark" varchar(500),
    "last_check" jsonb,
    "quality" jsonb,
    "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT "solinker_proxies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "solinker_proxies_owner_id_proxy_key_key" UNIQUE ("owner_id", "proxy_key"),
    CONSTRAINT "solinker_proxies_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE CASCADE
  );
  CREATE INDEX "solinker_proxies_owner_group_idx" ON "solinker_proxies" USING btree ("owner_id", "group_name");
  ALTER TABLE "solinker_fingerprints"
    ADD COLUMN "proxy_id" varchar REFERENCES "solinker_proxies"("id") ON DELETE RESTRICT,
    ADD COLUMN "proxy_group" varchar(30);
  CREATE INDEX "solinker_fingerprints_proxy_id_idx" ON "solinker_fingerprints" USING btree ("proxy_id");`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261202_100000_proxy_pool' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "solinker_fingerprints" DROP COLUMN "proxy_group", DROP COLUMN "proxy_id";
  DROP TABLE "solinker_proxies";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261201_130000_market_downloads' WHERE id = 1`)
}
