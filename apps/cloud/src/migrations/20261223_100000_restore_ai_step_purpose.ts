import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Only widens the admission purpose CHECK constraints: the running release never writes `ai_step`, so it keeps working.
export const effect: MigrationEffect = { compatible: true }

/**
 * 恢复 `ai_step` 请求用途（脚本 AI 步骤）：把它加回模型准入租约与准入窗口两处用途约束。
 * 用量账本的 `source` 约束一直保留着 `ai_step`，无需改动；模型策略沿用 `utilityModel → defaultModel`，不新增槽位。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE solinker_model_admission_leases DROP CONSTRAINT solinker_model_admission_leases_purpose_check;
    ALTER TABLE solinker_model_admission_leases ADD CONSTRAINT solinker_model_admission_leases_purpose_check
      CHECK (purpose IN ('turn','heal','ai_step','title','admin_probe'));
    ALTER TABLE solinker_model_admission_windows DROP CONSTRAINT solinker_model_admission_windows_purpose_check;
    ALTER TABLE solinker_model_admission_windows ADD CONSTRAINT solinker_model_admission_windows_purpose_check
      CHECK (purpose IN ('turn','heal','ai_step','title','admin_probe'));
    UPDATE public.solinker_schema SET version = '20261223_100000_restore_ai_step_purpose' WHERE id = 1;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DELETE FROM solinker_model_admission_leases WHERE purpose = 'ai_step';
    DELETE FROM solinker_model_admission_windows WHERE purpose = 'ai_step';
    ALTER TABLE solinker_model_admission_leases DROP CONSTRAINT solinker_model_admission_leases_purpose_check;
    ALTER TABLE solinker_model_admission_leases ADD CONSTRAINT solinker_model_admission_leases_purpose_check
      CHECK (purpose IN ('turn','heal','title','admin_probe'));
    ALTER TABLE solinker_model_admission_windows DROP CONSTRAINT solinker_model_admission_windows_purpose_check;
    ALTER TABLE solinker_model_admission_windows ADD CONSTRAINT solinker_model_admission_windows_purpose_check
      CHECK (purpose IN ('turn','heal','title','admin_probe'));
    UPDATE public.solinker_schema SET version = '20261222_100000_javascript_steps' WHERE id = 1;
  `)
}
