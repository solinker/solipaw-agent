import type { PostgresAdapter } from '@payloadcms/db-postgres'

/**
 * Versions written to `solinker_schema` by the migrations, in order: the frozen baseline writes the first,
 * each later migration writes its own name. Append the name when adding a migration.
 */
export const DATABASE_SCHEMA_VERSIONS: readonly string[] = ['20261109_remove_tidy', '20261109_145738_clear_old_runs', '20261110_100000_add_select_purpose', '20261110_120000_clear_old_conversations', '20261111_100000_add_user_image_files', '20261113_100000_add_script_logins', '20261114_100000_void_old_scripts', '20261115_100000_add_script_brief', '20261116_100000_remove_script_brief', '20261117_100000_add_fingerprint_gpus', '20261117_130000_add_task_run_options', '20261117_140000_add_task_browsers', '20261117_150000_add_task_browser_options', '20261117_160000_add_task_chains', '20261117_220000_add_schema_compatibility', '20261118_100000_add_chat_model_preference', '20261118_111950_add_desktop_rollout', '20261118_130545_add_desktop_minimum_version', '20261118_161412_add_model_reasoning', '20261119_100000_add_task_links', '20261119_110000_name_scripts_after_conversations', '20261120_100000_add_fingerprints', '20261120_200000_market_packages', '20261120_210000_link_invitations_password_reset', '20261122_023354_model_display', '20261122_120000_linux_fingerprint_gpus', '20261122_130000_system_messages', '20261122_140000_add_refine_purpose', '20261122_150000_positioned_whenever', '20261124_100000_add_task_network_record', '20261124_120000_plan_billing_fixes', '20261125_100000_model_policy_redesign', '20261125_110000_vision_model', '20261127_100000_gpu_survey_refresh', '20261127_110000_fingerprint_labels', '20261128_100000_reset_password_requested_at', '20261129_100000_fingerprint_leases', '20261129_110000_fingerprint_snapshots', '20261130_100000_fingerprint_os', '20261130_120000_task_script_copies', '20261130_130000_fingerprint_extensions', '20261201_100000_fingerprint_extension_sources', '20261201_120000_fingerprint_sync', '20261201_130000_market_downloads', '20261202_100000_proxy_pool', '20261203_100000_fingerprint_startup', '20261203_110000_gpu_any_kernel', '20261204_100000_platform_extensions', '20261205_100000_operations_pricing_audit', '20261205_120000_gpu_catalog_completion', '20261207_220000_task_orchestration', '20261208_120000_redemption_codes', '20261208_150000_task_notify', '20261208_200000_add_record_tidy_purpose', '20261208_210000_add_step_form_purpose', '20261209_100000_single_use_redemption_codes', '20261210_100000_free_plan_all_triggers', '20261210_110000_proxy_pool_nodes', '20261210_230000_conversation_source_script', '20261211_100000_model_pricing_redesign', '20261211_230000_credits_billing_cleanup', '20261212_110000_task_workflows', '20261212_144000_platform_upload_cleanup', '20261212_150000_cloud_quota', '20261212_151000_cloud_transfers', '20261212_152000_resource_parts', '20261212_160000_system_message_receipts', '20261212_170000_resource_allowances', '20261212_171000_redemption_items', '20261212_180000_usage_spend', '20261212_185000_commercial_policy', '20261212_190000_member_pricing', '20261212_191000_member_progress', '20261212_192000_cloud_budget', '20261212_193000_operating_expenses', '20261212_194000_customer_adjustments', '20261212_195000_preserve_usage_on_model_delete', '20261213_100000_model_access_policy', '20261213_110000_workbench_campaigns', '20261213_120000_remove_task_load_images', '20261213_130000_product_feedback', '20261213_140000_invitation_stages', '20261213_150000_campaign_frequency', '20261213_160000_task_browser_limits', '20261213_170000_fingerprint_quotas', '20261213_180000_daily_checkin', '20261213_190000_universal_credits', '20261213_200000_fingerprint_sync_controls', '20261213_210000_pause_website_indexeddb', '20261213_215000_dynamic_membership', '20261213_220000_model_plan_access', '20261213_230000_resource_packs', '20261213_235000_api_usage', '20261213_235500_strict_membership', '20261213_235900_task_notifications', '20261213_235950_run_admissions', '20261213_235955_run_attempts', '20261214_000000_model_catalog_visibility', '20261216_100000_agent_kernel', '20261217_120000_browser_kernel_engine', '20261217_150000_gpu_samples', '20261218_160000_retire_refine', '20261221_193000_desktop_conversations', '20261222_100000_javascript_steps', '20261223_100000_restore_ai_step_purpose', '20261223_110000_script_v5_cleanup', '20261223_120000_agent_purposes', '20261229_150000_desktop_auth', '20261229_160000_browser_leases', '20261229_170000_cloud_workspace', '20261229_180000_browser_lease_v2', '20261230_110000_ai_catalog']

export const CURRENT_DATABASE_SCHEMA = DATABASE_SCHEMA_VERSIONS.at(-1)!

/** The stored version alone. Every schema has it, so local setup reads it to tell a database behind this code. */
export const CURRENT_DATABASE_READINESS_QUERY = 'SELECT version FROM solinker_schema WHERE id = 1'

/**
 * What a process needs to admit a database (`$1` is its own version): the stored version, the oldest code version
 * that still runs on it (`compatible_from`, written by the migration runner) and whether `$1` itself has run.
 */
export const DATABASE_ADMISSION_QUERY =
  'SELECT s.version, s.compatible_from, EXISTS (SELECT 1 FROM public.payload_migrations m WHERE m.name = $1) AS applied FROM public.solinker_schema s WHERE s.id = 1'

export type DatabaseAdmissionRow = { version: string; compatible_from: string | null; applied: boolean }

/**
 * Code built for `current` runs on a database at exactly that version, or on a newer one whose later migrations
 * all kept older code working: the runner then leaves `compatible_from` at or before `current`. Migration names
 * start with their timestamp, so they compare in order. A database migrated without the runner has no
 * `compatible_from` and admits its own version only.
 */
export function admitsDatabase(row: DatabaseAdmissionRow | undefined, current = CURRENT_DATABASE_SCHEMA): boolean {
  if (!row) return false
  if (row.version === current) return true
  return row.applied && row.compatible_from !== null && row.compatible_from <= current && current < row.version
}

/**
 * Exported as `effect` by every migration after the baseline; the migration runner and deploy.sh read it
 * (deploy/cloud/README.md, 数据库变更).
 */
export type MigrationEffect = {
  /**
   * True when every code version that runs on the database just before this migration keeps working after it:
   * new tables, nullable or defaulted columns, new rows or indexes. deploy.sh then migrates while the running
   * release keeps serving and can switch back to it without restoring a backup. False for anything that removes,
   * renames or reshapes what older code reads or writes.
   */
  compatible: boolean
  /** What user data the migration deletes or irreversibly rewrites; deploy.sh refuses to run it unconfirmed. */
  deletes?: string
}

/** A migration explicitly rejected existing data. Only local setup may select a different database. */
export class MigrationCleanupRequired extends Error {
  readonly name = 'MigrationCleanupRequired'
  static readonly exitCode = 65 // EX_DATAERR, preserved by invoking the migration CLI directly.
}

export class DatabaseSchemaError extends Error {
  readonly status = 503
  readonly code = 'SCHEMA_NOT_READY'
  constructor() {
    super(
      '数据库结构或初始化状态与当前版本不匹配，请执行当前版本的数据库迁移后重试；未知结构不会自动转换。'
    )
    this.name = 'DatabaseSchemaError'
  }
}

const checks = new WeakMap<PostgresAdapter['pool'], Promise<void>>()

/** A process admits its own schema, or a newer compatible one. No writes, upgrades or legacy reads; upgrades run as migrations before start. */
export function assertCurrentDatabase(pool: PostgresAdapter['pool']): Promise<void> {
  const existing = checks.get(pool)
  if (existing) return existing
  const check = (async () => {
    try {
      const result = await pool.query<DatabaseAdmissionRow>(DATABASE_ADMISSION_QUERY, [CURRENT_DATABASE_SCHEMA])
      if (result.rows.length !== 1 || !admitsDatabase(result.rows[0])) throw new DatabaseSchemaError()
    } catch (error) {
      // 42P01: no such table (empty or foreign database); 42703: no such column (a schema before the runner).
      const code = (error as { code?: string }).code
      if (error instanceof DatabaseSchemaError || code === '42P01' || code === '42703')
        throw new DatabaseSchemaError()
      throw error
    }
  })()
  checks.set(pool, check)
  void check.catch(() => checks.delete(pool))
  return check
}
