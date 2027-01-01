import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// A column with a default: the previous release ignores it and keeps working.
export const effect: MigrationEffect = { compatible: true }

/**
 * 模型目录的推理开关（高级设置 → 推理）：`disabled` 时每次请求带 `thinking: { type: 'disabled' }`。以前由代码按
 * 协议或上游模型名里的 deepseek 判断；这里把已有的这些模型一次性设成 `disabled`，行为不变，以后按模型配置。
 * `down` 删掉这一列与类型并写回上一版本。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_ai_models_reasoning" AS ENUM('default', 'disabled');
  ALTER TABLE "ai_models" ADD COLUMN "reasoning" "enum_ai_models_reasoning" DEFAULT 'default' NOT NULL;`)
  await db.execute(sql`UPDATE "ai_models" SET "reasoning" = 'disabled' WHERE "protocol" = 'deepseek' OR "upstream_model" ILIKE '%deepseek%';`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261118_161412_add_model_reasoning' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "ai_models" DROP COLUMN "reasoning";
  DROP TYPE "public"."enum_ai_models_reasoning";`)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261118_130545_add_desktop_minimum_version' WHERE id = 1`)
}
