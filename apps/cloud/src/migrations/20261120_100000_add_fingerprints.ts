import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// New tables only: the previous release never reads them.
export const effect: MigrationEffect = { compatible: true }

/**
 * “配置管理”改存服务器（`docs/fingerprint-storage-design.md`）：
 * - `solinker_fingerprints`：一行一个配置。删除只标记 `deleted_at`，已删除的 id 不能再保存，序号（同一账号内递增）不复用。
 *   代理密码是密文（`proxy_password`，AES-256-GCM），`proxy_credential_id` 是桌面端缓存它用的引用，两者同时有或同时没有。
 * - `opened_at`：最近一次在配置管理里（或本机接口）打开它的浏览器的时间，列表里显示。
 * - `solinker_proxy_exits`：每个账号按代理地址加账号（`proxy_key`）记上次查到的出口。
 * 本机旧配置不导入（2026-11-20 用户决定）。`down` 删掉两张表。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "solinker_fingerprints" (
    "id" varchar NOT NULL,
    "owner_id" integer NOT NULL,
    "serial" integer NOT NULL,
    "name" varchar(100) NOT NULL,
    "remark" varchar(500),
    "kernel" varchar(20),
    "ip_match" jsonb,
    "launch_args" jsonb,
    "config" jsonb NOT NULL,
    "cookies" jsonb,
    "proxy_key" varchar(600) NOT NULL,
    "proxy_credential_id" varchar,
    "proxy_password" text,
    "revision" integer NOT NULL,
    "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    "opened_at" timestamp with time zone,
    "deleted_at" timestamp with time zone,
    CONSTRAINT "solinker_fingerprints_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "solinker_fingerprints_owner_id_serial_key" UNIQUE ("owner_id", "serial"),
    CONSTRAINT "solinker_fingerprints_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE CASCADE,
    CONSTRAINT "solinker_fingerprints_serial_check" CHECK ("serial" > 0),
    CONSTRAINT "solinker_fingerprints_revision_check" CHECK ("revision" > 0),
    CONSTRAINT "solinker_fingerprints_config_check" CHECK (jsonb_typeof("config") = 'object'),
    CONSTRAINT "solinker_fingerprints_password_check" CHECK (("proxy_credential_id" IS NULL) = ("proxy_password" IS NULL))
  );
  CREATE INDEX "solinker_fingerprints_owner_id_created_at_idx" ON "solinker_fingerprints" USING btree ("owner_id", "created_at");
  CREATE TABLE "solinker_proxy_exits" (
    "owner_id" integer NOT NULL,
    "proxy_key" varchar(600) NOT NULL,
    "exit" jsonb NOT NULL,
    "checked_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT "solinker_proxy_exits_pkey" PRIMARY KEY ("owner_id", "proxy_key"),
    CONSTRAINT "solinker_proxy_exits_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE CASCADE,
    CONSTRAINT "solinker_proxy_exits_exit_check" CHECK (jsonb_typeof("exit") = 'object')
  );`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261120_100000_add_fingerprints' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`DROP TABLE "solinker_proxy_exits"; DROP TABLE "solinker_fingerprints";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261119_110000_name_scripts_after_conversations' WHERE id = 1`)
}
