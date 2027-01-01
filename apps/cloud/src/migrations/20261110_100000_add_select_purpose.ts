import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Releases before 20261117_220000_add_schema_compatibility compare the schema version exactly.
export const effect: MigrationEffect = { compatible: false }

/**
 * Adds the `select` request purpose (element choice for one authoring step): the `model_policy.select_model_id`
 * slot (same shape as the other purpose slots) and `select` in the three purpose CHECK constraints (usage ledger,
 * admission leases and windows). Existing rows stay valid; nothing is deleted.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE public.model_policy ADD COLUMN select_model_id integer;
    ALTER TABLE public.model_policy
      ADD CONSTRAINT model_policy_select_model_id_ai_models_id_fk FOREIGN KEY (select_model_id) REFERENCES public.ai_models(id) ON DELETE SET NULL;
    CREATE INDEX model_policy_select_model_idx ON public.model_policy USING btree (select_model_id);

    ALTER TABLE public.solinker_api_usage_requests DROP CONSTRAINT solinker_api_usage_requests_source_check;
    ALTER TABLE public.solinker_api_usage_requests ADD CONSTRAINT solinker_api_usage_requests_source_check
      CHECK (((source)::text = ANY (ARRAY['turn', 'heal', 'ai_step', 'title', 'analyze', 'select', 'admin_probe']::text[])));
    ALTER TABLE public.solinker_model_admission_leases DROP CONSTRAINT solinker_model_admission_leases_purpose_check;
    ALTER TABLE public.solinker_model_admission_leases ADD CONSTRAINT solinker_model_admission_leases_purpose_check
      CHECK (((purpose)::text = ANY (ARRAY['turn', 'heal', 'ai_step', 'title', 'analyze', 'select', 'admin_probe']::text[])));
    ALTER TABLE public.solinker_model_admission_windows DROP CONSTRAINT solinker_model_admission_windows_purpose_check;
    ALTER TABLE public.solinker_model_admission_windows ADD CONSTRAINT solinker_model_admission_windows_purpose_check
      CHECK (((purpose)::text = ANY (ARRAY['turn', 'heal', 'ai_step', 'title', 'analyze', 'select', 'admin_probe']::text[])));
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261110_100000_add_select_purpose' WHERE id = 1`)
}

export async function down(): Promise<void> {
  throw new Error('不提供降级，请从部署前的备份还原。')
}
