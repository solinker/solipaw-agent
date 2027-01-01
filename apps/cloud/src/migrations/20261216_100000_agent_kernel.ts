import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import { MigrationCleanupRequired, type MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = {
  compatible: false,
  deletes: '移除旧用途的模型路由与限流记录、脚本版本补丁、市场步骤脚本列与旧任务暂停策略。升级前需单独处理旧脚本、草稿和运行数据。',
}

export async function up({ db }: MigrateUpArgs): Promise<void> {
  const blocked = await db.execute(sql`
    SELECT 1 WHERE
      EXISTS (SELECT FROM script_versions WHERE ir IS NOT NULL AND (ir ? 'steps' OR btrim(coalesce(ir->>'source', '')) = ''))
        OR EXISTS (SELECT FROM market_script_versions WHERE kind = 'ir')
        OR EXISTS (SELECT FROM solinker_conversation_drafts WHERE draft ? 'unverified'
          OR (draft ? 'script' AND (draft->'script' ? 'steps' OR NOT (draft->'script' ? 'source'))))
        OR EXISTS (SELECT FROM solinker_step_snippets)
        OR EXISTS (SELECT FROM solinker_conversation_files WHERE kind <> 'user_image')
        OR EXISTS (SELECT FROM runs WHERE summary ? 'healed')
  `)
  if (blocked.rows.length)
    throw new MigrationCleanupRequired('旧脚本、草稿、市场版本或运行记录尚未处理，请先备份并完成一次性数据清理')

  await db.execute(sql`
    ALTER TABLE solinker_conversation_files DROP CONSTRAINT solinker_conversation_files_content_check;
    ALTER TABLE solinker_conversation_files ADD CONSTRAINT solinker_conversation_files_content_check
      CHECK (kind = 'user_image' AND content_type IN ('image/png','image/jpeg','image/webp') AND size <= 2097152);
    ALTER TABLE model_policy
      DROP COLUMN vision_model_id,
      DROP COLUMN ai_step_model_id,
      DROP COLUMN record_tidy_model_id,
      DROP COLUMN step_form_model_id,
      DROP COLUMN select_model_id,
      DROP COLUMN analyze_model_id,
      DROP COLUMN analyze_escalation_model_id,
      DROP COLUMN heal_escalation_model_id;
    DELETE FROM solinker_model_admission_leases WHERE purpose NOT IN ('turn','heal','title','refine','admin_probe');
    ALTER TABLE solinker_model_admission_leases DROP CONSTRAINT solinker_model_admission_leases_purpose_check;
    ALTER TABLE solinker_model_admission_leases ADD CONSTRAINT solinker_model_admission_leases_purpose_check
      CHECK (purpose IN ('turn','heal','title','refine','admin_probe'));
    DELETE FROM solinker_model_admission_windows WHERE purpose NOT IN ('turn','heal','title','refine','admin_probe');
    ALTER TABLE solinker_model_admission_windows DROP CONSTRAINT solinker_model_admission_windows_purpose_check;
    ALTER TABLE solinker_model_admission_windows ADD CONSTRAINT solinker_model_admission_windows_purpose_check
      CHECK (purpose IN ('turn','heal','title','refine','admin_probe'));
    DROP TABLE solinker_step_snippets;
    ALTER TABLE script_versions RENAME COLUMN ir TO script_body;
    ALTER TABLE script_versions DROP COLUMN patches;
    ALTER TABLE tasks DROP COLUMN on_unrecoverable;
    DROP TYPE public.enum_tasks_on_unrecoverable;
    ALTER TABLE market_script_versions DROP COLUMN script;
    ALTER TYPE public.enum_market_script_versions_kind RENAME TO old_market_kind;
    CREATE TYPE public.enum_market_script_versions_kind AS ENUM ('package');
    ALTER TABLE market_script_versions ALTER COLUMN kind TYPE public.enum_market_script_versions_kind
      USING kind::text::public.enum_market_script_versions_kind;
    DROP TYPE public.old_market_kind;
    UPDATE public.solinker_schema SET version = '20261216_100000_agent_kernel' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('此变更不兼容旧版本，回退请恢复升级前的数据库备份。')
}
