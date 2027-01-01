import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// 只加可空的列：运行中的旧版本不读也不写它，照常建对话、复制脚本。
export const effect: MigrationEffect = { compatible: true }

/**
 * `conversations.source_script_id`：对话的脚本从哪个脚本复制（“@ 脚本”、脚本市场的“编辑”，
 * docs/market-script-roundtrip-design.md §10）；市场的“编辑”按它找回上次的对话，原脚本删了置空。
 * 已有的对话没有记录来源，留空。`down` 删掉这一列。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "conversations" ADD COLUMN "source_script_id" varchar;
  ALTER TABLE "conversations" ADD CONSTRAINT "conversations_source_script_id_scripts_id_fk" FOREIGN KEY ("source_script_id") REFERENCES "public"."scripts"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "conversations_source_script_idx" ON "conversations" USING btree ("source_script_id");`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261210_230000_conversation_source_script' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "conversations" DROP CONSTRAINT "conversations_source_script_id_scripts_id_fk";
  DROP INDEX "conversations_source_script_idx";
  ALTER TABLE "conversations" DROP COLUMN "source_script_id";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261210_110000_proxy_pool_nodes' WHERE id = 1`)
}
