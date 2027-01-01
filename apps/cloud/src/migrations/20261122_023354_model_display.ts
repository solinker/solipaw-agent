import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// The previous release writes free text into `ai_models.vendor`, which is now an enum.
export const effect: MigrationEffect = { compatible: false }

/**
 * 对话里的模型列表（2026-11-22，docs/model-picker-design.md）：
 * - `ai_models.vendor` 从自由文本改成厂商下拉（决定列表里的厂商标）。已有的值按原文本、上游模型名和名称一次性归到
 *   对应厂商，认不出的归为 `other`；之后由管理员在后台改。
 * - 新增显示用的列：简介 `description`、标签 `badge` 与截止时刻 `badge_until`、会思考 `supports_reasoning`（只显示，
 *   不进探测配置）。
 * - 默认模型设置新增价格基准模型 `cost_baseline_model_id`：消耗倍率以它全天最高价为 1×。
 * `down` 把厂商改回文本（保留归类后的值）并删掉新列。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TYPE "public"."enum_ai_models_vendor" AS ENUM('deepseek', 'openai', 'anthropic', 'google', 'qwen', 'zhipu', 'moonshot', 'minimax', 'tencent', 'bytedance', 'xai', 'mistral', 'meta', 'other');
  CREATE TYPE "public"."enum_ai_models_badge" AS ENUM('recommended', 'new', 'limited');
  ALTER TABLE "ai_models" ALTER COLUMN "vendor" SET DATA TYPE "public"."enum_ai_models_vendor" USING (
    CASE
      WHEN concat_ws(' ', "vendor", "upstream_model", "name") ~* 'deepseek' THEN 'deepseek'
      WHEN concat_ws(' ', "vendor", "upstream_model", "name") ~* '(^|[^a-z])(gpt|o[0-9]|openai|chatgpt|codex)' THEN 'openai'
      WHEN concat_ws(' ', "vendor", "upstream_model", "name") ~* 'claude|anthropic' THEN 'anthropic'
      WHEN concat_ws(' ', "vendor", "upstream_model", "name") ~* 'gemini|gemma|google' THEN 'google'
      WHEN concat_ws(' ', "vendor", "upstream_model", "name") ~* 'qwen|qwq|通义|阿里' THEN 'qwen'
      WHEN concat_ws(' ', "vendor", "upstream_model", "name") ~* 'glm|zhipu|智谱' THEN 'zhipu'
      WHEN concat_ws(' ', "vendor", "upstream_model", "name") ~* 'kimi|moonshot|月之暗面' THEN 'moonshot'
      WHEN concat_ws(' ', "vendor", "upstream_model", "name") ~* 'minimax|abab' THEN 'minimax'
      WHEN concat_ws(' ', "vendor", "upstream_model", "name") ~* 'hunyuan|混元|腾讯|(^|[^a-z])hy[0-9]' THEN 'tencent'
      WHEN concat_ws(' ', "vendor", "upstream_model", "name") ~* 'doubao|豆包|字节|bytedance' THEN 'bytedance'
      WHEN concat_ws(' ', "vendor", "upstream_model", "name") ~* 'grok|xai' THEN 'xai'
      WHEN concat_ws(' ', "vendor", "upstream_model", "name") ~* 'mistral|codestral|magistral|devstral' THEN 'mistral'
      WHEN concat_ws(' ', "vendor", "upstream_model", "name") ~* 'llama' THEN 'meta'
      ELSE 'other'
    END)::"public"."enum_ai_models_vendor";
  ALTER TABLE "ai_models" ALTER COLUMN "vendor" SET DEFAULT 'other'::"public"."enum_ai_models_vendor";
  ALTER TABLE "ai_models" ALTER COLUMN "vendor" SET NOT NULL;
  ALTER TABLE "ai_models" ADD COLUMN "description" varchar;
  ALTER TABLE "ai_models" ADD COLUMN "badge" "enum_ai_models_badge";
  ALTER TABLE "ai_models" ADD COLUMN "badge_until" timestamp(3) with time zone;
  ALTER TABLE "ai_models" ADD COLUMN "supports_reasoning" boolean DEFAULT false;
  ALTER TABLE "model_policy" ADD COLUMN "cost_baseline_model_id" integer;
  ALTER TABLE "model_policy" ADD CONSTRAINT "model_policy_cost_baseline_model_id_ai_models_id_fk" FOREIGN KEY ("cost_baseline_model_id") REFERENCES "public"."ai_models"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "model_policy_cost_baseline_model_idx" ON "model_policy" USING btree ("cost_baseline_model_id");
  UPDATE public.solinker_schema SET version = '20261122_023354_model_display' WHERE id = 1;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "model_policy" DROP CONSTRAINT "model_policy_cost_baseline_model_id_ai_models_id_fk";
  DROP INDEX "model_policy_cost_baseline_model_idx";
  ALTER TABLE "model_policy" DROP COLUMN "cost_baseline_model_id";
  ALTER TABLE "ai_models" ALTER COLUMN "vendor" DROP DEFAULT;
  ALTER TABLE "ai_models" ALTER COLUMN "vendor" DROP NOT NULL;
  ALTER TABLE "ai_models" ALTER COLUMN "vendor" SET DATA TYPE varchar USING "vendor"::text;
  ALTER TABLE "ai_models" DROP COLUMN "description";
  ALTER TABLE "ai_models" DROP COLUMN "badge";
  ALTER TABLE "ai_models" DROP COLUMN "badge_until";
  ALTER TABLE "ai_models" DROP COLUMN "supports_reasoning";
  DROP TYPE "public"."enum_ai_models_vendor";
  DROP TYPE "public"."enum_ai_models_badge";
  UPDATE public.solinker_schema SET version = '20261120_210000_link_invitations_password_reset' WHERE id = 1;`)
}
