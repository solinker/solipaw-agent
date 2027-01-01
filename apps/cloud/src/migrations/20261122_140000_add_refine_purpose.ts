import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// A nullable column and wider CHECK lists: the running release never writes `refine`, so it keeps working.
export const effect: MigrationEffect = { compatible: true }

/**
 * 提示词增强（2026-11-22）：新增 `refine` 请求用途。`model_policy.refine_model_id` 槽位（与其他用途槽位同形），
 * 并把 `refine` 加进用量记录、准入租约和准入窗口三处用途约束。已有数据不变，不删除任何东西。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "model_policy" ADD COLUMN "refine_model_id" integer;
  ALTER TABLE "model_policy" ADD CONSTRAINT "model_policy_refine_model_id_ai_models_id_fk" FOREIGN KEY ("refine_model_id") REFERENCES "public"."ai_models"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "model_policy_refine_model_idx" ON "model_policy" USING btree ("refine_model_id");

  ALTER TABLE public.solinker_api_usage_requests DROP CONSTRAINT solinker_api_usage_requests_source_check;
  ALTER TABLE public.solinker_api_usage_requests ADD CONSTRAINT solinker_api_usage_requests_source_check
    CHECK (((source)::text = ANY (ARRAY['turn', 'heal', 'ai_step', 'title', 'analyze', 'select', 'refine', 'admin_probe']::text[])));
  ALTER TABLE public.solinker_model_admission_leases DROP CONSTRAINT solinker_model_admission_leases_purpose_check;
  ALTER TABLE public.solinker_model_admission_leases ADD CONSTRAINT solinker_model_admission_leases_purpose_check
    CHECK (((purpose)::text = ANY (ARRAY['turn', 'heal', 'ai_step', 'title', 'analyze', 'select', 'refine', 'admin_probe']::text[])));
  ALTER TABLE public.solinker_model_admission_windows DROP CONSTRAINT solinker_model_admission_windows_purpose_check;
  ALTER TABLE public.solinker_model_admission_windows ADD CONSTRAINT solinker_model_admission_windows_purpose_check
    CHECK (((purpose)::text = ANY (ARRAY['turn', 'heal', 'ai_step', 'title', 'analyze', 'select', 'refine', 'admin_probe']::text[])));
  UPDATE public.solinker_schema SET version = '20261122_140000_add_refine_purpose' WHERE id = 1;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DELETE FROM public.solinker_model_admission_windows WHERE purpose = 'refine';
  DELETE FROM public.solinker_model_admission_leases WHERE purpose = 'refine';
  ALTER TABLE public.solinker_model_admission_windows DROP CONSTRAINT solinker_model_admission_windows_purpose_check;
  ALTER TABLE public.solinker_model_admission_windows ADD CONSTRAINT solinker_model_admission_windows_purpose_check
    CHECK (((purpose)::text = ANY (ARRAY['turn', 'heal', 'ai_step', 'title', 'analyze', 'select', 'admin_probe']::text[])));
  ALTER TABLE public.solinker_model_admission_leases DROP CONSTRAINT solinker_model_admission_leases_purpose_check;
  ALTER TABLE public.solinker_model_admission_leases ADD CONSTRAINT solinker_model_admission_leases_purpose_check
    CHECK (((purpose)::text = ANY (ARRAY['turn', 'heal', 'ai_step', 'title', 'analyze', 'select', 'admin_probe']::text[])));
  ALTER TABLE "model_policy" DROP CONSTRAINT "model_policy_refine_model_id_ai_models_id_fk";
  DROP INDEX "model_policy_refine_model_idx";
  ALTER TABLE "model_policy" DROP COLUMN "refine_model_id";
  UPDATE public.solinker_schema SET version = '20261122_130000_system_messages' WHERE id = 1;`)
}
