import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Fresh installations no longer support releases that read the retired tables.
export const effect: MigrationEffect = { compatible: false }

export async function up({ db, emptyBootstrap }: MigrateUpArgs & { emptyBootstrap?: boolean }) {
  // Only the atomic installer can set this, before starting the frozen baseline.
  // Upgrading an existing database leaves all historical data and columns untouched.
  if (emptyBootstrap) {
    await db.execute(sql`
      DROP VIEW public.solinker_invitation_payouts;
      ALTER TABLE public.payload_locked_documents_rels
        DROP COLUMN ai_models_id,
        DROP COLUMN conversations_id,
        DROP COLUMN market_script_versions_id,
        DROP COLUMN market_scripts_id,
        DROP COLUMN projects_id,
        DROP COLUMN runs_id,
        DROP COLUMN script_versions_id,
        DROP COLUMN scripts_id,
        DROP COLUMN subscription_plan_versions_id,
        DROP COLUMN subscription_plans_id,
        DROP COLUMN system_messages_id,
        DROP COLUMN tasks_id,
        DROP COLUMN topup_products_id,
        DROP COLUMN workspace_memberships_id,
        DROP COLUMN workspaces_id;
      ALTER TABLE public.users DROP COLUMN preferences_send_shortcut, DROP COLUMN preferences_chat_model;
      ALTER TABLE public.solinker_fingerprint_snapshot_deletions DROP COLUMN reserved_bytes;

      -- Keep the list explicit and use RESTRICT so an unexpected dependency aborts installation.
      DROP TABLE
        public.ai_models,
        public.conversations,
        public.market_script_versions,
        public.market_scripts,
        public.model_policy,
        public.payment_settings,
        public.projects,
        public.runs,
        public.script_versions,
        public.scripts,
        public.solinker_api_usage_requests,
        public.solinker_billing_settings,
        public.solinker_campaign_receipts,
        public.solinker_cloud_blocks,
        public.solinker_cloud_budget_archive,
        public.solinker_cloud_carry_archive,
        public.solinker_cloud_meter,
        public.solinker_cloud_policy_archive,
        public.solinker_cloud_quotas,
        public.solinker_cloud_resources,
        public.solinker_cloud_slices_archive,
        public.solinker_cloud_transfers,
        public.solinker_commercial_releases,
        public.solinker_conversation_drafts,
        public.solinker_conversation_file_deletions,
        public.solinker_conversation_files,
        public.solinker_conversation_messages,
        public.solinker_credit_rates,
        public.solinker_customer_adjustments,
        public.solinker_dataset_rows,
        public.solinker_entitlement_versions,
        public.solinker_expense_batches,
        public.solinker_feedback,
        public.solinker_free_grants,
        public.solinker_invitation_awards,
        public.solinker_invitation_days,
        public.solinker_invitations,
        public.solinker_local_api_periods,
        public.solinker_local_api_receipts,
        public.solinker_market_downloads,
        public.solinker_member_accounts,
        public.solinker_member_events,
        public.solinker_member_periods,
        public.solinker_membership_terms_archive,
        public.solinker_model_admission_leases,
        public.solinker_model_admission_windows,
        public.solinker_model_prices,
        public.solinker_model_sales_archive,
        public.solinker_monthly_expenses,
        public.solinker_onboarding,
        public.solinker_payment_orders,
        public.solinker_payment_refund_log,
        public.solinker_payment_refunds,
        public.solinker_price_sheet_revisions,
        public.solinker_price_sheets,
        public.solinker_redemption_actions,
        public.solinker_redemption_batch_items,
        public.solinker_redemption_batches,
        public.solinker_redemption_codes,
        public.solinker_redemption_confirmations,
        public.solinker_redemption_items,
        public.solinker_redemption_redemptions,
        public.solinker_referral_codes,
        public.solinker_resource_allowances,
        public.solinker_resource_pack_changes,
        public.solinker_resource_packs,
        public.solinker_resource_packs_archive,
        public.solinker_reward_budgets,
        public.solinker_run_admissions,
        public.solinker_run_allowance_changes,
        public.solinker_run_allowance_periods,
        public.solinker_run_events,
        public.solinker_run_returns,
        public.solinker_run_usage,
        public.solinker_subscription_commands,
        public.solinker_subscription_periods,
        public.solinker_subscription_reminders,
        public.solinker_subscription_terms,
        public.solinker_subscriptions,
        public.solinker_system_message_publications,
        public.solinker_system_message_receipts,
        public.solinker_task_webhooks,
        public.solinker_trial_receipts,
        public.solinker_upgrade_quotes,
        public.solinker_upgrade_splits,
        public.solinker_usage_pricing,
        public.solinker_usage_recovery,
        public.solinker_wallet_accounts,
        public.solinker_wallet_allocations,
        public.solinker_wallet_events,
        public.solinker_wallet_lots,
        public.solinker_wallet_refunds,
        public.solinker_wallet_reservations,
        public.solinker_webhook_deliveries,
        public.solinker_webhook_rate_limits,
        public.solinker_workbench_campaigns,
        public.subscription_plan_versions,
        public.subscription_plans,
        public.system_messages,
        public.tasks,
        public.topup_products,
        public.workspace_memberships,
        public.workspaces;
      DROP FUNCTION
        public.solinker_check_usage_model(),
        public.solinker_conversation_file_released(),
        public.solinker_forget_result(),
        public.solinker_freeze_issued_benefits(),
        public.solinker_member_calendar_guard(),
        public.solinker_member_reversal_guard(),
        public.solinker_meter_task_run(),
        public.solinker_meter_task_run_before_budget(),
        public.solinker_paid_term_conservation(),
        public.solinker_payment_configuration_guard(),
        public.solinker_payment_order_guard(),
        public.solinker_protect_price_record(),
        public.solinker_protect_usage_pricing_snapshot(),
        public.solinker_publish_system_message(),
        public.solinker_recheck_invitation(),
        public.solinker_redemption_complete(),
        public.solinker_subscription_config_valid(jsonb),
        public.solinker_subscription_conservation(),
        public.solinker_subscription_identity_guard(),
        public.solinker_subscription_month(timestamp with time zone, timestamp with time zone, integer),
        public.solinker_subscription_period_guard(),
        public.solinker_subscription_plan_guard(),
        public.solinker_subscription_version_guard(),
        public.solinker_subscription_wallet_guard(),
        public.solinker_wallet_account_identity(),
        public.solinker_wallet_conservation(),
        public.solinker_wallet_lot_identity(),
        public.solinker_wallet_reservation_guard(),
        public.solinker_withdraw_delivery();
      -- The historical pricing migration used the retired enum in ON COMMIT DROP tables.
      DROP TABLE pg_temp.legacy_prices, pg_temp.legacy_sheets, pg_temp.legacy_folded;
      DROP TYPE
        public.enum_ai_models_audience,
        public.enum_ai_models_badge,
        public.enum_ai_models_probe_status,
        public.enum_ai_models_protocol,
        public.enum_ai_models_reasoning,
        public.enum_ai_models_vendor,
        public.enum_market_script_versions_kind,
        public.enum_market_script_versions_status,
        public.enum_market_scripts_category,
        public.enum_market_scripts_icon,
        public.enum_runs_status,
        public.enum_runs_trigger,
        public.enum_script_versions_source,
        public.enum_tasks_after_run,
        public.enum_tasks_network_record,
        public.enum_users_preferences_send_shortcut,
        public.enum_workspace_memberships_role,
        public.enum_workspaces_type;

      -- An audit trigger on fingerprint count changes shared the historical wallet guard.
      ALTER FUNCTION public.solinker_wallet_immutable() RENAME TO solipaw_fingerprint_quota_immutable;
      CREATE OR REPLACE FUNCTION public.solipaw_fingerprint_quota_immutable() RETURNS trigger
        LANGUAGE plpgsql AS $guard$
        BEGIN RAISE EXCEPTION 'Fingerprint quota revisions are immutable' USING ERRCODE='23514'; END;
        $guard$;
    `)
  }
  await db.execute(sql`UPDATE public.solinker_schema SET version='20261229_170000_cloud_workspace' WHERE id=1`)
}

export async function down(): Promise<never> {
  throw new Error('Cloud schema rollback requires restoring the previous backup.')
}
