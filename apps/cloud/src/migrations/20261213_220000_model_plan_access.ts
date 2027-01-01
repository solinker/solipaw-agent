import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs) {
  await db.execute(sql`
    ALTER TABLE public.ai_models ADD COLUMN allowed_plan_codes jsonb NOT NULL DEFAULT '[]'::jsonb
      CHECK (jsonb_typeof(allowed_plan_codes) = 'array');
    UPDATE public.ai_models m SET allowed_plan_codes = COALESCE((
      SELECT jsonb_agg(p.code ORDER BY p.id) FROM public.subscription_plans p
      WHERE m.audience = 'user' AND (p.code <> 'free' OR
        (m.access_policy = 'all' AND m.upstream_model <> 'deepseek-v4.1-flash'))
    ), '[]'::jsonb);
    ALTER TABLE public.ai_models DROP COLUMN access_policy;
    DROP TYPE public.enum_ai_models_access_policy;

    -- Keep the superseded records for audit only. Dispatched usage already has its own immutable snapshot.
    CREATE TABLE public.solinker_model_sales_archive AS
      SELECT id AS price_id, model_id, revision, sales_input, sales_cache_read, sales_output, tier_multipliers
      FROM public.solinker_model_prices WHERE sales_mode='priced';
    ALTER TABLE public.solinker_model_prices DROP COLUMN tier_multipliers, DROP COLUMN sales_input,
      DROP COLUMN sales_cache_read, DROP COLUMN sales_output,
      ADD CONSTRAINT solinker_priced_sheet CHECK (sales_mode <> 'priced' OR sheet_id IS NOT NULL);
    UPDATE public.solinker_schema SET version = '20261213_220000_model_plan_access' WHERE id = 1;
  `)
}

export async function down(): Promise<void> {
  throw new Error('按等级授权不能无损降级，请从迁移前备份恢复')
}
