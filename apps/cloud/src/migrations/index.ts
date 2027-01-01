import * as migration_20261230_110000_ai_catalog from './20261230_110000_ai_catalog';
import * as migration_20261229_180000_browser_lease_v2 from './20261229_180000_browser_lease_v2';
import * as migration_20261229_170000_cloud_workspace from './20261229_170000_cloud_workspace';
import * as migration_20261229_160000_browser_leases from './20261229_160000_browser_leases';
import * as migration_20261229_150000_desktop_auth from './20261229_150000_desktop_auth';
import * as migration_20261223_120000_agent_purposes from './20261223_120000_agent_purposes';
import * as migration_20261028_100000_baseline from './20261028_100000_baseline';
import * as migration_20261109_145738_clear_old_runs from './20261109_145738_clear_old_runs';
import * as migration_20261110_100000_add_select_purpose from './20261110_100000_add_select_purpose';
import * as migration_20261110_120000_clear_old_conversations from './20261110_120000_clear_old_conversations';
import * as migration_20261111_100000_add_user_image_files from './20261111_100000_add_user_image_files';
import * as migration_20261113_100000_add_script_logins from './20261113_100000_add_script_logins';
import * as migration_20261114_100000_void_old_scripts from './20261114_100000_void_old_scripts';
import * as migration_20261115_100000_add_script_brief from './20261115_100000_add_script_brief';
import * as migration_20261116_100000_remove_script_brief from './20261116_100000_remove_script_brief';
import * as migration_20261117_100000_add_fingerprint_gpus from './20261117_100000_add_fingerprint_gpus';
import * as migration_20261117_130000_add_task_run_options from './20261117_130000_add_task_run_options';
import * as migration_20261117_140000_add_task_browsers from './20261117_140000_add_task_browsers';
import * as migration_20261117_150000_add_task_browser_options from './20261117_150000_add_task_browser_options';
import * as migration_20261117_160000_add_task_chains from './20261117_160000_add_task_chains';
import * as migration_20261117_220000_add_schema_compatibility from './20261117_220000_add_schema_compatibility';
import * as migration_20261118_100000_add_chat_model_preference from './20261118_100000_add_chat_model_preference';
import * as migration_20261118_111950_add_desktop_rollout from './20261118_111950_add_desktop_rollout';
import * as migration_20261118_130545_add_desktop_minimum_version from './20261118_130545_add_desktop_minimum_version';
import * as migration_20261118_161412_add_model_reasoning from './20261118_161412_add_model_reasoning';
import * as migration_20261119_100000_add_task_links from './20261119_100000_add_task_links';
import * as migration_20261119_110000_name_scripts_after_conversations from './20261119_110000_name_scripts_after_conversations';
import * as migration_20261120_100000_add_fingerprints from './20261120_100000_add_fingerprints';
import * as migration_20261120_200000_market_packages from './20261120_200000_market_packages';
import * as migration_20261120_210000_link_invitations_password_reset from './20261120_210000_link_invitations_password_reset';
import * as migration_20261122_023354_model_display from './20261122_023354_model_display';
import * as migration_20261122_120000_linux_fingerprint_gpus from './20261122_120000_linux_fingerprint_gpus';
import * as migration_20261122_130000_system_messages from './20261122_130000_system_messages';
import * as migration_20261122_140000_add_refine_purpose from './20261122_140000_add_refine_purpose';
import * as migration_20261122_150000_positioned_whenever from './20261122_150000_positioned_whenever';
import * as migration_20261124_100000_add_task_network_record from './20261124_100000_add_task_network_record';
import * as migration_20261124_120000_plan_billing_fixes from './20261124_120000_plan_billing_fixes';
import * as migration_20261125_100000_model_policy_redesign from './20261125_100000_model_policy_redesign';
import * as migration_20261125_110000_vision_model from './20261125_110000_vision_model';
import * as migration_20261127_100000_gpu_survey_refresh from './20261127_100000_gpu_survey_refresh';
import * as migration_20261127_110000_fingerprint_labels from './20261127_110000_fingerprint_labels';
import * as migration_20261128_100000_reset_password_requested_at from './20261128_100000_reset_password_requested_at';
import * as migration_20261129_100000_fingerprint_leases from './20261129_100000_fingerprint_leases';
import * as migration_20261129_110000_fingerprint_snapshots from './20261129_110000_fingerprint_snapshots';
import * as migration_20261130_100000_fingerprint_os from './20261130_100000_fingerprint_os';
import * as migration_20261130_120000_task_script_copies from './20261130_120000_task_script_copies';
import * as migration_20261130_130000_fingerprint_extensions from './20261130_130000_fingerprint_extensions';
import * as migration_20261201_100000_fingerprint_extension_sources from './20261201_100000_fingerprint_extension_sources';
import * as migration_20261201_120000_fingerprint_sync from './20261201_120000_fingerprint_sync';
import * as migration_20261201_130000_market_downloads from './20261201_130000_market_downloads';
import * as migration_20261202_100000_proxy_pool from './20261202_100000_proxy_pool';
import * as migration_20261203_100000_fingerprint_startup from './20261203_100000_fingerprint_startup';
import * as migration_20261203_110000_gpu_any_kernel from './20261203_110000_gpu_any_kernel';
import * as migration_20261204_100000_platform_extensions from './20261204_100000_platform_extensions';

import * as migration_20261205_100000_operations_pricing_audit from './20261205_100000_operations_pricing_audit';
import * as migration_20261205_120000_gpu_catalog_completion from './20261205_120000_gpu_catalog_completion';
import * as migration_20261207_220000_task_orchestration from './20261207_220000_task_orchestration';
import * as migration_20261208_120000_redemption_codes from './20261208_120000_redemption_codes';
import * as migration_20261208_150000_task_notify from './20261208_150000_task_notify';
import * as migration_20261208_200000_add_record_tidy_purpose from './20261208_200000_add_record_tidy_purpose';
import * as migration_20261208_210000_add_step_form_purpose from './20261208_210000_add_step_form_purpose';
import * as migration_20261209_100000_single_use_redemption_codes from './20261209_100000_single_use_redemption_codes';
import * as migration_20261210_100000_free_plan_all_triggers from './20261210_100000_free_plan_all_triggers';
import * as migration_20261210_110000_proxy_pool_nodes from './20261210_110000_proxy_pool_nodes';
import * as migration_20261210_230000_conversation_source_script from './20261210_230000_conversation_source_script';
import * as migration_20261211_100000_model_pricing_redesign from './20261211_100000_model_pricing_redesign';
import * as migration_20261211_230000_credits_billing_cleanup from './20261211_230000_credits_billing_cleanup';
import * as migration_20261212_110000_task_workflows from './20261212_110000_task_workflows';
import * as migration_20261212_144000_platform_upload_cleanup from './20261212_144000_platform_upload_cleanup';
import * as migration_20261212_150000_cloud_quota from './20261212_150000_cloud_quota';
import * as migration_20261212_151000_cloud_transfers from './20261212_151000_cloud_transfers';
import * as migration_20261212_152000_resource_parts from './20261212_152000_resource_parts';
import * as migration_20261212_160000_system_message_receipts from './20261212_160000_system_message_receipts';
import * as migration_20261212_170000_resource_allowances from './20261212_170000_resource_allowances';
import * as migration_20261212_171000_redemption_items from './20261212_171000_redemption_items';
import * as migration_20261212_180000_usage_spend from './20261212_180000_usage_spend';
import * as migration_20261212_185000_commercial_policy from './20261212_185000_commercial_policy';
import * as migration_20261212_190000_member_pricing from './20261212_190000_member_pricing';
import * as migration_20261212_191000_member_progress from './20261212_191000_member_progress';
import * as migration_20261212_192000_cloud_budget from './20261212_192000_cloud_budget';
import * as migration_20261212_193000_operating_expenses from './20261212_193000_operating_expenses';
import * as migration_20261212_194000_customer_adjustments from './20261212_194000_customer_adjustments';
import * as migration_20261212_195000_preserve_usage_on_model_delete from './20261212_195000_preserve_usage_on_model_delete';
import * as migration_20261213_100000_model_access_policy from './20261213_100000_model_access_policy';
import * as migration_20261213_110000_workbench_campaigns from './20261213_110000_workbench_campaigns';
import * as migration_20261213_120000_remove_task_load_images from './20261213_120000_remove_task_load_images';
import * as migration_20261213_130000_product_feedback from './20261213_130000_product_feedback';
import * as migration_20261213_140000_invitation_stages from './20261213_140000_invitation_stages';
import * as migration_20261213_150000_campaign_frequency from './20261213_150000_campaign_frequency';
import * as migration_20261213_160000_task_browser_limits from './20261213_160000_task_browser_limits';
import * as migration_20261213_170000_fingerprint_quotas from './20261213_170000_fingerprint_quotas';
import * as migration_20261213_180000_daily_checkin from './20261213_180000_daily_checkin';
import * as migration_20261213_190000_universal_credits from './20261213_190000_universal_credits';
import * as migration_20261213_200000_fingerprint_sync_controls from './20261213_200000_fingerprint_sync_controls';
import * as migration_20261213_210000_pause_website_indexeddb from './20261213_210000_pause_website_indexeddb';

import * as migration_20261213_215000_dynamic_membership from './20261213_215000_dynamic_membership';
import * as migration_20261213_220000_model_plan_access from './20261213_220000_model_plan_access';
import * as migration_20261213_230000_resource_packs from './20261213_230000_resource_packs';
import * as migration_20261213_235000_api_usage from './20261213_235000_api_usage';
import * as migration_20261213_235500_strict_membership from './20261213_235500_strict_membership';
import * as migration_20261213_235900_task_notifications from './20261213_235900_task_notifications';
import * as migration_20261213_235950_run_admissions from './20261213_235950_run_admissions';
import * as migration_20261213_235955_run_attempts from './20261213_235955_run_attempts';
import * as migration_20261214_000000_model_catalog_visibility from './20261214_000000_model_catalog_visibility';

import * as migration_20261216_100000_agent_kernel from './20261216_100000_agent_kernel';
import * as migration_20261217_120000_browser_kernel_engine from './20261217_120000_browser_kernel_engine';
import * as migration_20261217_150000_gpu_samples from './20261217_150000_gpu_samples';
import * as migration_20261218_160000_retire_refine from './20261218_160000_retire_refine';
import * as migration_20261221_193000_desktop_conversations from './20261221_193000_desktop_conversations';
import * as migration_20261222_100000_javascript_steps from './20261222_100000_javascript_steps';
import * as migration_20261223_100000_restore_ai_step_purpose from './20261223_100000_restore_ai_step_purpose';
import * as migration_20261223_110000_script_v5_cleanup from './20261223_110000_script_v5_cleanup';

export const migrations = [
  {
    up: migration_20261028_100000_baseline.up,
    down: migration_20261028_100000_baseline.down,
    name: '20261028_100000_baseline',
  },
  {
    up: migration_20261109_145738_clear_old_runs.up,
    down: migration_20261109_145738_clear_old_runs.down,
    name: '20261109_145738_clear_old_runs'
  },
  {
    up: migration_20261110_100000_add_select_purpose.up,
    down: migration_20261110_100000_add_select_purpose.down,
    name: '20261110_100000_add_select_purpose'
  },
  {
    up: migration_20261110_120000_clear_old_conversations.up,
    down: migration_20261110_120000_clear_old_conversations.down,
    name: '20261110_120000_clear_old_conversations'
  },
  {
    up: migration_20261111_100000_add_user_image_files.up,
    down: migration_20261111_100000_add_user_image_files.down,
    name: '20261111_100000_add_user_image_files'
  },
  {
    up: migration_20261113_100000_add_script_logins.up,
    down: migration_20261113_100000_add_script_logins.down,
    name: '20261113_100000_add_script_logins'
  },
  {
    up: migration_20261114_100000_void_old_scripts.up,
    down: migration_20261114_100000_void_old_scripts.down,
    name: '20261114_100000_void_old_scripts'
  },
  {
    up: migration_20261115_100000_add_script_brief.up,
    down: migration_20261115_100000_add_script_brief.down,
    name: '20261115_100000_add_script_brief'
  },
  {
    up: migration_20261116_100000_remove_script_brief.up,
    down: migration_20261116_100000_remove_script_brief.down,
    name: '20261116_100000_remove_script_brief'
  },
  {
    up: migration_20261117_100000_add_fingerprint_gpus.up,
    down: migration_20261117_100000_add_fingerprint_gpus.down,
    name: '20261117_100000_add_fingerprint_gpus'
  },
  {
    up: migration_20261117_130000_add_task_run_options.up,
    down: migration_20261117_130000_add_task_run_options.down,
    name: '20261117_130000_add_task_run_options'
  },
  {
    up: migration_20261117_140000_add_task_browsers.up,
    down: migration_20261117_140000_add_task_browsers.down,
    name: '20261117_140000_add_task_browsers'
  },
  {
    up: migration_20261117_150000_add_task_browser_options.up,
    down: migration_20261117_150000_add_task_browser_options.down,
    name: '20261117_150000_add_task_browser_options'
  },
  {
    up: migration_20261117_160000_add_task_chains.up,
    down: migration_20261117_160000_add_task_chains.down,
    name: '20261117_160000_add_task_chains'
  },
  {
    up: migration_20261117_220000_add_schema_compatibility.up,
    down: migration_20261117_220000_add_schema_compatibility.down,
    name: '20261117_220000_add_schema_compatibility'
  },
  {
    up: migration_20261118_100000_add_chat_model_preference.up,
    down: migration_20261118_100000_add_chat_model_preference.down,
    name: '20261118_100000_add_chat_model_preference'
  },
  {
    up: migration_20261118_111950_add_desktop_rollout.up,
    down: migration_20261118_111950_add_desktop_rollout.down,
    name: '20261118_111950_add_desktop_rollout'
  },
  {
    up: migration_20261118_130545_add_desktop_minimum_version.up,
    down: migration_20261118_130545_add_desktop_minimum_version.down,
    name: '20261118_130545_add_desktop_minimum_version'
  },
  {
    up: migration_20261118_161412_add_model_reasoning.up,
    down: migration_20261118_161412_add_model_reasoning.down,
    name: '20261118_161412_add_model_reasoning'
  },
  {
    up: migration_20261119_100000_add_task_links.up,
    down: migration_20261119_100000_add_task_links.down,
    name: '20261119_100000_add_task_links'
  },
  {
    up: migration_20261119_110000_name_scripts_after_conversations.up,
    down: migration_20261119_110000_name_scripts_after_conversations.down,
    name: '20261119_110000_name_scripts_after_conversations'
  },
  {
    up: migration_20261120_100000_add_fingerprints.up,
    down: migration_20261120_100000_add_fingerprints.down,
    name: '20261120_100000_add_fingerprints'
  },
  {
    up: migration_20261120_200000_market_packages.up,
    down: migration_20261120_200000_market_packages.down,
    name: '20261120_200000_market_packages'
  },
  {
    up: migration_20261120_210000_link_invitations_password_reset.up,
    down: migration_20261120_210000_link_invitations_password_reset.down,
    name: '20261120_210000_link_invitations_password_reset'
  },
  {
    up: migration_20261122_023354_model_display.up,
    down: migration_20261122_023354_model_display.down,
    name: '20261122_023354_model_display'
  },
  {
    up: migration_20261122_120000_linux_fingerprint_gpus.up,
    down: migration_20261122_120000_linux_fingerprint_gpus.down,
    name: '20261122_120000_linux_fingerprint_gpus'
  },
  {
    up: migration_20261122_130000_system_messages.up,
    down: migration_20261122_130000_system_messages.down,
    name: '20261122_130000_system_messages'
  },
  {
    up: migration_20261122_140000_add_refine_purpose.up,
    down: migration_20261122_140000_add_refine_purpose.down,
    name: '20261122_140000_add_refine_purpose'
  },
  {
    up: migration_20261122_150000_positioned_whenever.up,
    down: migration_20261122_150000_positioned_whenever.down,
    name: '20261122_150000_positioned_whenever'
  },
  {
    up: migration_20261124_100000_add_task_network_record.up,
    down: migration_20261124_100000_add_task_network_record.down,
    name: '20261124_100000_add_task_network_record'
  },
  {
    up: migration_20261124_120000_plan_billing_fixes.up,
    down: migration_20261124_120000_plan_billing_fixes.down,
    name: '20261124_120000_plan_billing_fixes'
  },
  {
    up: migration_20261125_100000_model_policy_redesign.up,
    down: migration_20261125_100000_model_policy_redesign.down,
    name: '20261125_100000_model_policy_redesign'
  },
  {
    up: migration_20261125_110000_vision_model.up,
    down: migration_20261125_110000_vision_model.down,
    name: '20261125_110000_vision_model'
  },
  {
    up: migration_20261127_100000_gpu_survey_refresh.up,
    down: migration_20261127_100000_gpu_survey_refresh.down,
    name: '20261127_100000_gpu_survey_refresh'
  },
  {
    up: migration_20261127_110000_fingerprint_labels.up,
    down: migration_20261127_110000_fingerprint_labels.down,
    name: '20261127_110000_fingerprint_labels'
  },
  {
    up: migration_20261128_100000_reset_password_requested_at.up,
    down: migration_20261128_100000_reset_password_requested_at.down,
    name: '20261128_100000_reset_password_requested_at'
  },
  {
    up: migration_20261129_100000_fingerprint_leases.up,
    down: migration_20261129_100000_fingerprint_leases.down,
    name: '20261129_100000_fingerprint_leases'
  },
  {
    up: migration_20261129_110000_fingerprint_snapshots.up,
    down: migration_20261129_110000_fingerprint_snapshots.down,
    name: '20261129_110000_fingerprint_snapshots'
  },
  {
    up: migration_20261130_100000_fingerprint_os.up,
    down: migration_20261130_100000_fingerprint_os.down,
    name: '20261130_100000_fingerprint_os'
  },
  {
    up: migration_20261130_120000_task_script_copies.up,
    down: migration_20261130_120000_task_script_copies.down,
    name: '20261130_120000_task_script_copies'
  },
  {
    up: migration_20261130_130000_fingerprint_extensions.up,
    down: migration_20261130_130000_fingerprint_extensions.down,
    name: '20261130_130000_fingerprint_extensions'
  },
  {
    up: migration_20261201_100000_fingerprint_extension_sources.up,
    down: migration_20261201_100000_fingerprint_extension_sources.down,
    name: '20261201_100000_fingerprint_extension_sources'
  },
  {
    up: migration_20261201_120000_fingerprint_sync.up,
    down: migration_20261201_120000_fingerprint_sync.down,
    name: '20261201_120000_fingerprint_sync'
  },
  {
    up: migration_20261201_130000_market_downloads.up,
    down: migration_20261201_130000_market_downloads.down,
    name: '20261201_130000_market_downloads'
  },
  {
    up: migration_20261202_100000_proxy_pool.up,
    down: migration_20261202_100000_proxy_pool.down,
    name: '20261202_100000_proxy_pool'
  },
  {
    up: migration_20261203_100000_fingerprint_startup.up,
    down: migration_20261203_100000_fingerprint_startup.down,
    name: '20261203_100000_fingerprint_startup'
  },
  {
    up: migration_20261203_110000_gpu_any_kernel.up,
    down: migration_20261203_110000_gpu_any_kernel.down,
    name: '20261203_110000_gpu_any_kernel'
  },
  {
    up: migration_20261204_100000_platform_extensions.up,
    down: migration_20261204_100000_platform_extensions.down,
    name: '20261204_100000_platform_extensions'
  },
  {
    up: migration_20261205_100000_operations_pricing_audit.up,
    down: migration_20261205_100000_operations_pricing_audit.down,
    name: '20261205_100000_operations_pricing_audit'
  },
  {
    up: migration_20261205_120000_gpu_catalog_completion.up,
    down: migration_20261205_120000_gpu_catalog_completion.down,
    name: '20261205_120000_gpu_catalog_completion'
  },
  {
    up: migration_20261207_220000_task_orchestration.up,
    down: migration_20261207_220000_task_orchestration.down,
    name: '20261207_220000_task_orchestration'
  },
  {
    up: migration_20261208_120000_redemption_codes.up,
    down: migration_20261208_120000_redemption_codes.down,
    name: '20261208_120000_redemption_codes'
  },
  {
    up: migration_20261208_150000_task_notify.up,
    down: migration_20261208_150000_task_notify.down,
    name: '20261208_150000_task_notify'
  },
  {
    up: migration_20261208_200000_add_record_tidy_purpose.up,
    down: migration_20261208_200000_add_record_tidy_purpose.down,
    name: '20261208_200000_add_record_tidy_purpose'
  },
  {
    up: migration_20261208_210000_add_step_form_purpose.up,
    down: migration_20261208_210000_add_step_form_purpose.down,
    name: '20261208_210000_add_step_form_purpose'
  },
  {
    up: migration_20261209_100000_single_use_redemption_codes.up,
    down: migration_20261209_100000_single_use_redemption_codes.down,
    name: '20261209_100000_single_use_redemption_codes'
  },
  {
    up: migration_20261210_100000_free_plan_all_triggers.up,
    down: migration_20261210_100000_free_plan_all_triggers.down,
    name: '20261210_100000_free_plan_all_triggers'
  },
  {
    up: migration_20261210_110000_proxy_pool_nodes.up,
    down: migration_20261210_110000_proxy_pool_nodes.down,
    name: '20261210_110000_proxy_pool_nodes'
  },
  {
    up: migration_20261210_230000_conversation_source_script.up,
    down: migration_20261210_230000_conversation_source_script.down,
    name: '20261210_230000_conversation_source_script'
  },
  {
    up: migration_20261211_100000_model_pricing_redesign.up,
    down: migration_20261211_100000_model_pricing_redesign.down,
    name: '20261211_100000_model_pricing_redesign'
  },
  {
    up: migration_20261211_230000_credits_billing_cleanup.up,
    down: migration_20261211_230000_credits_billing_cleanup.down,
    name: '20261211_230000_credits_billing_cleanup'
  },
  {
    up: migration_20261212_110000_task_workflows.up,
    down: migration_20261212_110000_task_workflows.down,
    name: '20261212_110000_task_workflows'
  },
  {
    up: migration_20261212_144000_platform_upload_cleanup.up,
    down: migration_20261212_144000_platform_upload_cleanup.down,
    name: '20261212_144000_platform_upload_cleanup'
  },
  {
    up: migration_20261212_150000_cloud_quota.up,
    down: migration_20261212_150000_cloud_quota.down,
    name: '20261212_150000_cloud_quota'
  },
  {
    up: migration_20261212_151000_cloud_transfers.up,
    down: migration_20261212_151000_cloud_transfers.down,
    name: '20261212_151000_cloud_transfers'
  },
  {
    up: migration_20261212_152000_resource_parts.up,
    down: migration_20261212_152000_resource_parts.down,
    name: '20261212_152000_resource_parts'
  },
  {
    up: migration_20261212_160000_system_message_receipts.up,
    down: migration_20261212_160000_system_message_receipts.down,
    name: '20261212_160000_system_message_receipts'
  },
  {
    up: migration_20261212_170000_resource_allowances.up,
    down: migration_20261212_170000_resource_allowances.down,
    name: '20261212_170000_resource_allowances'
  },
  {
    up: migration_20261212_171000_redemption_items.up,
    down: migration_20261212_171000_redemption_items.down,
    name: '20261212_171000_redemption_items'
  },
  {
    up: migration_20261212_180000_usage_spend.up,
    down: migration_20261212_180000_usage_spend.down,
    name: '20261212_180000_usage_spend'
  },
  {
    up: migration_20261212_185000_commercial_policy.up,
    down: migration_20261212_185000_commercial_policy.down,
    name: '20261212_185000_commercial_policy'
  },
  {
    up: migration_20261212_190000_member_pricing.up,
    down: migration_20261212_190000_member_pricing.down,
    name: '20261212_190000_member_pricing'
  },
  {
    up: migration_20261212_191000_member_progress.up,
    down: migration_20261212_191000_member_progress.down,
    name: '20261212_191000_member_progress'
  },
  {
    up: migration_20261212_192000_cloud_budget.up,
    down: migration_20261212_192000_cloud_budget.down,
    name: '20261212_192000_cloud_budget'
  },
  {
    up: migration_20261212_193000_operating_expenses.up,
    down: migration_20261212_193000_operating_expenses.down,
    name: '20261212_193000_operating_expenses'
  },
  {
    up: migration_20261212_194000_customer_adjustments.up,
    down: migration_20261212_194000_customer_adjustments.down,
    name: '20261212_194000_customer_adjustments'
  },
  {
    up: migration_20261212_195000_preserve_usage_on_model_delete.up,
    down: migration_20261212_195000_preserve_usage_on_model_delete.down,
    name: '20261212_195000_preserve_usage_on_model_delete'
  },
  {
    up: migration_20261213_100000_model_access_policy.up,
    down: migration_20261213_100000_model_access_policy.down,
    name: '20261213_100000_model_access_policy'
  },
  {
    up: migration_20261213_110000_workbench_campaigns.up,
    down: migration_20261213_110000_workbench_campaigns.down,
    name: '20261213_110000_workbench_campaigns'
  },
  {
    up: migration_20261213_120000_remove_task_load_images.up,
    down: migration_20261213_120000_remove_task_load_images.down,
    name: '20261213_120000_remove_task_load_images'
  },
  {
    up: migration_20261213_130000_product_feedback.up,
    down: migration_20261213_130000_product_feedback.down,
    name: '20261213_130000_product_feedback'
  },
  {
    up: migration_20261213_140000_invitation_stages.up,
    down: migration_20261213_140000_invitation_stages.down,
    name: '20261213_140000_invitation_stages'
  },
  {
    up: migration_20261213_150000_campaign_frequency.up,
    down: migration_20261213_150000_campaign_frequency.down,
    name: '20261213_150000_campaign_frequency'
  },
  {
    up: migration_20261213_160000_task_browser_limits.up,
    down: migration_20261213_160000_task_browser_limits.down,
    name: '20261213_160000_task_browser_limits'
  },
  {
    up: migration_20261213_170000_fingerprint_quotas.up,
    down: migration_20261213_170000_fingerprint_quotas.down,
    name: '20261213_170000_fingerprint_quotas'
  },
  {
    up: migration_20261213_180000_daily_checkin.up,
    down: migration_20261213_180000_daily_checkin.down,
    name: '20261213_180000_daily_checkin'
  },
  {
    up: migration_20261213_190000_universal_credits.up,
    down: migration_20261213_190000_universal_credits.down,
    name: '20261213_190000_universal_credits'
  },
  {
    up: migration_20261213_200000_fingerprint_sync_controls.up,
    down: migration_20261213_200000_fingerprint_sync_controls.down,
    name: '20261213_200000_fingerprint_sync_controls'
  },
  {
    up: migration_20261213_210000_pause_website_indexeddb.up,
    down: migration_20261213_210000_pause_website_indexeddb.down,
    name: '20261213_210000_pause_website_indexeddb'
  },
  {
    up: migration_20261213_215000_dynamic_membership.up,
    down: migration_20261213_215000_dynamic_membership.down,
    name: '20261213_215000_dynamic_membership'
  },
  {
    up: migration_20261213_220000_model_plan_access.up,
    down: migration_20261213_220000_model_plan_access.down,
    name: '20261213_220000_model_plan_access'
  },
  {
    up: migration_20261213_230000_resource_packs.up,
    down: migration_20261213_230000_resource_packs.down,
    name: '20261213_230000_resource_packs'
  },
  {
    up: migration_20261213_235000_api_usage.up,
    down: migration_20261213_235000_api_usage.down,
    name: '20261213_235000_api_usage'
  },
  {
    up: migration_20261213_235500_strict_membership.up,
    down: migration_20261213_235500_strict_membership.down,
    name: '20261213_235500_strict_membership'
  },
  {
    up: migration_20261213_235900_task_notifications.up,
    down: migration_20261213_235900_task_notifications.down,
    name: '20261213_235900_task_notifications'
  },
  {
    up: migration_20261213_235950_run_admissions.up,
    down: migration_20261213_235950_run_admissions.down,
    name: '20261213_235950_run_admissions'
  },
  {
    up: migration_20261213_235955_run_attempts.up,
    down: migration_20261213_235955_run_attempts.down,
    name: '20261213_235955_run_attempts'
  },
  {
    up: migration_20261214_000000_model_catalog_visibility.up,
    down: migration_20261214_000000_model_catalog_visibility.down,
    name: '20261214_000000_model_catalog_visibility'
  },
  {
    up: migration_20261216_100000_agent_kernel.up,
    down: migration_20261216_100000_agent_kernel.down,
    name: '20261216_100000_agent_kernel'
  },
  {
    up: migration_20261217_120000_browser_kernel_engine.up,
    down: migration_20261217_120000_browser_kernel_engine.down,
    name: '20261217_120000_browser_kernel_engine'
  },
  {
    up: migration_20261217_150000_gpu_samples.up,
    down: migration_20261217_150000_gpu_samples.down,
    name: '20261217_150000_gpu_samples'
  },
  {
    up: migration_20261218_160000_retire_refine.up,
    down: migration_20261218_160000_retire_refine.down,
    name: '20261218_160000_retire_refine'
  },
  {
    up: migration_20261221_193000_desktop_conversations.up,
    down: migration_20261221_193000_desktop_conversations.down,
    name: '20261221_193000_desktop_conversations'
  },
  {
    up: migration_20261222_100000_javascript_steps.up,
    down: migration_20261222_100000_javascript_steps.down,
    name: '20261222_100000_javascript_steps'
  },
  {
    up: migration_20261223_100000_restore_ai_step_purpose.up,
    down: migration_20261223_100000_restore_ai_step_purpose.down,
    name: '20261223_100000_restore_ai_step_purpose'
  },
  {
    up: migration_20261223_110000_script_v5_cleanup.up,
    down: migration_20261223_110000_script_v5_cleanup.down,
    name: '20261223_110000_script_v5_cleanup'
  },
  {
    up: migration_20261223_120000_agent_purposes.up,
    down: migration_20261223_120000_agent_purposes.down,
    name: '20261223_120000_agent_purposes'
  },
  {
    up: migration_20261229_150000_desktop_auth.up,
    down: migration_20261229_150000_desktop_auth.down,
    name: '20261229_150000_desktop_auth'
  },
  {
    up: migration_20261229_160000_browser_leases.up,
    down: migration_20261229_160000_browser_leases.down,
    name: '20261229_160000_browser_leases'
  },
  {
    up: migration_20261229_170000_cloud_workspace.up,
    down: migration_20261229_170000_cloud_workspace.down,
    name: '20261229_170000_cloud_workspace'
  },
  {
    up: migration_20261229_180000_browser_lease_v2.up,
    down: migration_20261229_180000_browser_lease_v2.down,
    name: '20261229_180000_browser_lease_v2'
  },
  {
    up: migration_20261230_110000_ai_catalog.up,
    down: migration_20261230_110000_ai_catalog.down,
    name: '20261230_110000_ai_catalog'
  },
];
