import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Drops columns the previous release reads (`turn_model_id`, `visual_select_model_id`): it cannot run on this database.
export const effect: MigrationEffect = { compatible: false }

/**
 * 看图模型（docs/model-policy-design.md，2026-11-25）：平台看图只有一个开关。
 * - `model_policy.vision_model_id`：看图模型，所有带截图的辅助请求都用它，留空就不看图。原“看截图辨认元素”槽的值搬过来。
 * - 删掉退役的 `turn_model_id`（上一个迁移已把它搬进空的对话默认模型）和 `visual_select_model_id`。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "model_policy" ADD COLUMN "vision_model_id" integer;
  ALTER TABLE "model_policy" ADD CONSTRAINT "model_policy_vision_model_id_ai_models_id_fk" FOREIGN KEY ("vision_model_id") REFERENCES "public"."ai_models"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "model_policy_vision_model_idx" ON "model_policy" USING btree ("vision_model_id");
  UPDATE "model_policy" SET "vision_model_id" = "visual_select_model_id";
  ALTER TABLE "model_policy" DROP CONSTRAINT "model_policy_visual_select_model_id_ai_models_id_fk";
  ALTER TABLE "model_policy" DROP CONSTRAINT "model_policy_turn_model_id_ai_models_id_fk";
  DROP INDEX "model_policy_visual_select_model_idx";
  DROP INDEX "model_policy_turn_model_idx";
  ALTER TABLE "model_policy" DROP COLUMN "visual_select_model_id";
  ALTER TABLE "model_policy" DROP COLUMN "turn_model_id";
  UPDATE public.solinker_schema SET version = '20261125_110000_vision_model' WHERE id = 1;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "model_policy" ADD COLUMN "visual_select_model_id" integer;
  ALTER TABLE "model_policy" ADD COLUMN "turn_model_id" integer;
  ALTER TABLE "model_policy" ADD CONSTRAINT "model_policy_visual_select_model_id_ai_models_id_fk" FOREIGN KEY ("visual_select_model_id") REFERENCES "public"."ai_models"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "model_policy" ADD CONSTRAINT "model_policy_turn_model_id_ai_models_id_fk" FOREIGN KEY ("turn_model_id") REFERENCES "public"."ai_models"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "model_policy_visual_select_model_idx" ON "model_policy" USING btree ("visual_select_model_id");
  CREATE INDEX "model_policy_turn_model_idx" ON "model_policy" USING btree ("turn_model_id");
  UPDATE "model_policy" SET "visual_select_model_id" = "vision_model_id";
  ALTER TABLE "model_policy" DROP CONSTRAINT "model_policy_vision_model_id_ai_models_id_fk";
  DROP INDEX "model_policy_vision_model_idx";
  ALTER TABLE "model_policy" DROP COLUMN "vision_model_id";
  UPDATE public.solinker_schema SET version = '20261125_100000_model_policy_redesign' WHERE id = 1;`)
}
