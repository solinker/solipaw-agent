import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// A column with a default, a nullable slot and a value copied into an empty slot: the previous release ignores the
// new columns and still reads `turn_model_id`, which stays (no longer used) until the next release drops it.
export const effect: MigrationEffect = { compatible: true }

/**
 * 默认模型整改（docs/model-policy-design.md，2026-11-25）：用户只选对话写步骤的模型，其余用途由后台默认模型决定。
 * - `ai_models.audience`：使用范围，`user` 用户可选（已有模型都是）/ `platform` 仅平台（只在默认模型的槽位里用）。
 * - `model_policy.visual_select_model_id`：“看截图辨认元素”槽位（留空用页面分析模型）。
 * - “逐轮编写”槽退役，对话“自动”改用对话默认模型：默认模型为空、逐轮编写有值时把它搬过去；列本身下一版再删。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TYPE "public"."enum_ai_models_audience" AS ENUM('user', 'platform');
  ALTER TABLE "ai_models" ADD COLUMN "audience" "enum_ai_models_audience" DEFAULT 'user' NOT NULL;
  ALTER TABLE "model_policy" ADD COLUMN "visual_select_model_id" integer;
  ALTER TABLE "model_policy" ADD CONSTRAINT "model_policy_visual_select_model_id_ai_models_id_fk" FOREIGN KEY ("visual_select_model_id") REFERENCES "public"."ai_models"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "model_policy_visual_select_model_idx" ON "model_policy" USING btree ("visual_select_model_id");
  UPDATE "model_policy" SET "default_model_id" = "turn_model_id" WHERE "default_model_id" IS NULL AND "turn_model_id" IS NOT NULL;
  UPDATE public.solinker_schema SET version = '20261125_100000_model_policy_redesign' WHERE id = 1;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "model_policy" DROP CONSTRAINT "model_policy_visual_select_model_id_ai_models_id_fk";
  DROP INDEX "model_policy_visual_select_model_idx";
  ALTER TABLE "ai_models" DROP COLUMN "audience";
  ALTER TABLE "model_policy" DROP COLUMN "visual_select_model_id";
  DROP TYPE "public"."enum_ai_models_audience";
  UPDATE public.solinker_schema SET version = '20261124_120000_plan_billing_fixes' WHERE id = 1;`)
}
