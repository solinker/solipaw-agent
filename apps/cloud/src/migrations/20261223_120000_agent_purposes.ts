import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

// No historical charge or lease may be removed by an upgrade or downgrade.
export async function up({ db }: MigrateUpArgs) {
  await db.execute(sql`
    ALTER TABLE solinker_model_admission_leases DROP CONSTRAINT solinker_model_admission_leases_purpose_check,
      ADD CONSTRAINT solinker_model_admission_leases_purpose_check CHECK (purpose IN ('turn','expert','agent_step','heal','ai_step','title','admin_probe'));
    ALTER TABLE solinker_model_admission_windows DROP CONSTRAINT solinker_model_admission_windows_purpose_check,
      ADD CONSTRAINT solinker_model_admission_windows_purpose_check CHECK (purpose IN ('turn','expert','agent_step','heal','ai_step','title','admin_probe'));
    ALTER TABLE solinker_api_usage_requests DROP CONSTRAINT solinker_api_usage_requests_source_check,
      ADD CONSTRAINT solinker_api_usage_requests_source_check CHECK (source IN ('turn','expert','agent_step','heal','ai_step','title','analyze','select','refine','record_tidy','step_form','admin_probe'));
    UPDATE public.solinker_schema SET version = '20261223_120000_agent_purposes' WHERE id = 1;
  `)
}

export async function down({ db }: MigrateDownArgs) {
  // Fail transactionally if V6 entries still exist. Never erase accounting data.
  await db.execute(sql`
    ALTER TABLE solinker_model_admission_leases DROP CONSTRAINT solinker_model_admission_leases_purpose_check,
      ADD CONSTRAINT solinker_model_admission_leases_purpose_check CHECK (purpose IN ('turn','heal','ai_step','title','admin_probe'));
    ALTER TABLE solinker_model_admission_windows DROP CONSTRAINT solinker_model_admission_windows_purpose_check,
      ADD CONSTRAINT solinker_model_admission_windows_purpose_check CHECK (purpose IN ('turn','heal','ai_step','title','admin_probe'));
    ALTER TABLE solinker_api_usage_requests DROP CONSTRAINT solinker_api_usage_requests_source_check,
      ADD CONSTRAINT solinker_api_usage_requests_source_check CHECK (source IN ('turn','heal','ai_step','title','analyze','select','refine','record_tidy','step_form','admin_probe'));
    UPDATE public.solinker_schema SET version = '20261223_110000_script_v5_cleanup' WHERE id = 1;
  `)
}
