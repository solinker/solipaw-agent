import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Nullable column: the previous release ignores it and keeps working.
export const effect: MigrationEffect = { compatible: true }

/**
 * 账号的新对话默认模型（设置 → 常规）：`preferences_chat_model` 存 ai-models 的 ID，空为“自动”。
 * 已有账号为空（自动），不改任何数据。`down` 删掉这一列并写回上一版本。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE "users" ADD COLUMN "preferences_chat_model" varchar;`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261118_100000_add_chat_model_preference' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE "users" DROP COLUMN "preferences_chat_model";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261117_220000_add_schema_compatibility' WHERE id = 1`)
}
