import { MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// The previous release reads `market_scripts.script`, `version`, `params`, `outputs` and `scripts.market_slug`, which
// this one removes.
export const effect: MigrationEffect = {
  compatible: false,
  deletes: '删除脚本市场的全部条目（基线写入的 7 条示例，都没有可执行脚本，没有账号能下载过）。',
}

/**
 * 脚本市场改成“条目 + 只追加的版本”，版本是一份 IR 或一个 Node.js 包（docs/script-marketplace-design.md）：
 * - 新表 `market_script_versions`：序号、版本号、状态（草稿 / 已发布 / 已撤回）、IR 或包（对象键、sha256、大小、签名、
 *   清单）与内容摘要；条目的当前版本是已发布里序号最大的。
 * - `market_scripts` 只留展示字段，加来源（平台、区域、模板 ID）；分类与图标换成新的取值。旧条目是基线写入的 7 条示例，
 *   没有可执行脚本，先删掉（它们的分类转不成新取值）。
 * - 账号的副本：`scripts.market_slug` / `market_version` 换成外键 `market_script_id` / `market_version_id`；
 *   `script_versions.ir` 可以为空，为空时由 `market_version_id` 指向要运行的包（两者至少有一个由服务保证：表结构与 Payload
 *   配置逐条一致，不加 CHECK）。
 *   没有账号添加过旧条目（它们不能下载），不用搬数据。
 * `down` 不提供：删掉的条目没有保留，回退用部署前的备份。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  DELETE FROM "market_scripts";
  CREATE TYPE "public"."enum_market_script_versions_status" AS ENUM('draft', 'published', 'withdrawn');
  CREATE TYPE "public"."enum_market_script_versions_kind" AS ENUM('ir', 'package');
  CREATE TABLE "market_script_versions" (
  	"id" varchar PRIMARY KEY NOT NULL,
  	"entry_id" varchar NOT NULL,
  	"number" numeric NOT NULL,
  	"version" varchar NOT NULL,
  	"status" "enum_market_script_versions_status" DEFAULT 'draft' NOT NULL,
  	"notes" varchar,
  	"kind" "enum_market_script_versions_kind" NOT NULL,
  	"script" jsonb,
  	"manifest" jsonb,
  	"package_key" varchar,
  	"sha256" varchar,
  	"size" numeric,
  	"signature" varchar,
  	"digest" varchar NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "market_scripts" ALTER COLUMN "category" SET DATA TYPE text;
  DROP TYPE "public"."enum_market_scripts_category";
  CREATE TYPE "public"."enum_market_scripts_category" AS ENUM('ecommerce', 'social', 'content', 'search', 'jobs', 'realestate', 'local', 'finance', 'leads', 'other');
  ALTER TABLE "market_scripts" ALTER COLUMN "category" SET DATA TYPE "public"."enum_market_scripts_category" USING "category"::"public"."enum_market_scripts_category";
  ALTER TABLE "market_scripts" ALTER COLUMN "icon" SET DATA TYPE text;
  DROP TYPE "public"."enum_market_scripts_icon";
  CREATE TYPE "public"."enum_market_scripts_icon" AS ENUM('cart', 'users', 'newspaper', 'search', 'briefcase', 'building', 'map', 'coins', 'contact', 'box');
  ALTER TABLE "market_scripts" ALTER COLUMN "icon" SET DATA TYPE "public"."enum_market_scripts_icon" USING "icon"::"public"."enum_market_scripts_icon";
  DROP INDEX "owner_marketSlug_idx";
  ALTER TABLE "script_versions" ALTER COLUMN "ir" DROP NOT NULL;
  ALTER TABLE "scripts" ADD COLUMN "market_script_id" varchar;
  ALTER TABLE "scripts" ADD COLUMN "market_version_id" varchar;
  ALTER TABLE "script_versions" ADD COLUMN "market_version_id" varchar;
  ALTER TABLE "market_scripts" ADD COLUMN "source_site" varchar;
  ALTER TABLE "market_scripts" ADD COLUMN "source_region" varchar;
  ALTER TABLE "market_scripts" ADD COLUMN "source_template_id" varchar;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "market_script_versions_id" varchar;
  ALTER TABLE "market_script_versions" ADD CONSTRAINT "market_script_versions_entry_id_market_scripts_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."market_scripts"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "market_script_versions_entry_idx" ON "market_script_versions" USING btree ("entry_id");
  CREATE INDEX "market_script_versions_status_idx" ON "market_script_versions" USING btree ("status");
  CREATE INDEX "market_script_versions_updated_at_idx" ON "market_script_versions" USING btree ("updated_at");
  CREATE INDEX "market_script_versions_created_at_idx" ON "market_script_versions" USING btree ("created_at");
  CREATE UNIQUE INDEX "entry_number_idx" ON "market_script_versions" USING btree ("entry_id","number");
  CREATE UNIQUE INDEX "entry_version_idx" ON "market_script_versions" USING btree ("entry_id","version");
  ALTER TABLE "scripts" ADD CONSTRAINT "scripts_market_script_id_market_scripts_id_fk" FOREIGN KEY ("market_script_id") REFERENCES "public"."market_scripts"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "scripts" ADD CONSTRAINT "scripts_market_version_id_market_script_versions_id_fk" FOREIGN KEY ("market_version_id") REFERENCES "public"."market_script_versions"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "script_versions" ADD CONSTRAINT "script_versions_market_version_id_market_script_versions_id_fk" FOREIGN KEY ("market_version_id") REFERENCES "public"."market_script_versions"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_market_script_versions_fk" FOREIGN KEY ("market_script_versions_id") REFERENCES "public"."market_script_versions"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "scripts_market_script_idx" ON "scripts" USING btree ("market_script_id");
  CREATE INDEX "scripts_market_version_idx" ON "scripts" USING btree ("market_version_id");
  CREATE UNIQUE INDEX "owner_marketScript_idx" ON "scripts" USING btree ("owner_id","market_script_id");
  CREATE INDEX "script_versions_market_version_idx" ON "script_versions" USING btree ("market_version_id");
  CREATE INDEX "payload_locked_documents_rels_market_script_versions_id_idx" ON "payload_locked_documents_rels" USING btree ("market_script_versions_id");
  ALTER TABLE "scripts" DROP COLUMN "market_slug";
  ALTER TABLE "scripts" DROP COLUMN "market_version";
  ALTER TABLE "market_scripts" DROP COLUMN "version";
  ALTER TABLE "market_scripts" DROP COLUMN "params";
  ALTER TABLE "market_scripts" DROP COLUMN "outputs";
  ALTER TABLE "market_scripts" DROP COLUMN "script";
  UPDATE public.solinker_schema SET version = '20261120_200000_market_packages' WHERE id = 1;`)
}

export async function down(): Promise<void> {
  throw new Error('脚本市场原来的条目没有保留，无法还原，请从部署前的备份还原。')
}
