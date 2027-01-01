import { randomUUID } from 'node:crypto'
import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import { builtinMarketScripts } from './fixtures/baseline-market-seed'

/**
 * Single baseline of the rewrite (docs/architecture.md §8): Payload collections, private business
 * tables (messages, conversation files and their object deletions, run events, dataset rows, webhooks, rate
 * limits, device connections) and the hand-written
 * billing tables (usage ledger and recovery, wallet, payments, subscriptions), plus the free plan and
 * the built-in script marketplace entries. It initializes an empty database only; there is no upgrade
 * path from earlier schemas.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  const existing = await db.execute(sql`SELECT tablename FROM pg_tables WHERE schemaname='public' LIMIT 1`)
  if (existing.rows.length) throw new Error('当前版本仅支持空数据库初始化，请配置独立的新数据库。')
  await db.execute(sql.raw(BASELINE))
  // 脚本市场的内置条目：只有展示内容，没有脚本 IR，页面显示“即将上线”；之后由后台维护。
  for (const entry of builtinMarketScripts)
    await db.execute(sql`INSERT INTO public.market_scripts
      (id,slug,name,summary,description,category,tags,icon,version,featured,sort_order,published,published_at,steps,params,outputs)
      VALUES (${randomUUID()},${entry.slug},${entry.name},${entry.summary},${entry.description},
        ${entry.category}::public.enum_market_scripts_category,${JSON.stringify(entry.tags)}::jsonb,
        ${entry.icon}::public.enum_market_scripts_icon,${entry.version},${entry.featured},${entry.sortOrder},true,now(),
        ${JSON.stringify(entry.steps)}::jsonb,${JSON.stringify(entry.params)}::jsonb,${entry.outputs})`)
}

export async function down(): Promise<void> {
  throw new Error('当前基线不提供降级或旧数据转换。')
}

const BASELINE = String.raw`
SET LOCAL check_function_bodies = false;

CREATE TYPE public.enum_ai_models_probe_status AS ENUM (
    'unchecked',
    'running',
    'succeeded',
    'failed'
);

CREATE TYPE public.enum_ai_models_protocol AS ENUM (
    'openai-compatible',
    'deepseek'
);

CREATE TYPE public.enum_devices_platform AS ENUM (
    'darwin',
    'win32',
    'linux'
);

CREATE TYPE public.enum_market_scripts_category AS ENUM (
    'orders',
    'inventory',
    'reports',
    'finance'
);

CREATE TYPE public.enum_market_scripts_icon AS ENUM (
    'receipt',
    'truck',
    'package',
    'upload',
    'chart',
    'megaphone'
);

CREATE TYPE public.enum_pricing_policies_kind AS ENUM (
    'reference',
    'procurement',
    'sales',
    'credits'
);

CREATE TYPE public.enum_runs_status AS ENUM (
    'running',
    'paused',
    'succeeded',
    'failed',
    'cancelled'
);

CREATE TYPE public.enum_runs_trigger AS ENUM (
    'manual',
    'schedule',
    'localApi',
    'webhook',
    'trial'
);

CREATE TYPE public.enum_script_versions_source AS ENUM (
    'authoring',
    'heal',
    'manual',
    'rollback',
    'market'
);

CREATE TYPE public.enum_tasks_on_unrecoverable AS ENUM (
    'pause',
    'fail'
);

CREATE TYPE public.enum_users_preferences_send_shortcut AS ENUM (
    'enter',
    'mod-enter'
);

CREATE TYPE public.enum_workspace_memberships_role AS ENUM (
    'owner'
);

CREATE TYPE public.enum_workspaces_type AS ENUM (
    'personal'
);

CREATE FUNCTION public.solinker_canonical_email(email text) RETURNS text
    LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
    AS $$
        SELECT CASE WHEN domain IN ('gmail.com', 'googlemail.com')
          THEN replace(local, '.', '') || '@gmail.com' ELSE local || '@' || domain END
        FROM (SELECT split_part(split_part(lower(btrim(email)), '@', 1), '+', 1) AS local,
                     split_part(lower(btrim(email)), '@', 2) AS domain) parts
      $$;

CREATE FUNCTION public.solinker_credit_ledger_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      RAISE EXCEPTION 'Credit ledger entries are immutable';
    END;
    $$;

CREATE FUNCTION public.solinker_paid_term_conservation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE sid uuid;
BEGIN
  IF TG_TABLE_NAME='solinker_payment_orders' THEN sid=NEW.subscription_id;
  ELSIF TG_TABLE_NAME='solinker_subscriptions' THEN sid=NEW.id;
  ELSE sid=NEW.subscription_id; END IF;
  IF sid IS NOT NULL AND EXISTS(SELECT 1 FROM solinker_subscriptions s JOIN solinker_subscription_terms t ON t.subscription_id=s.id
    LEFT JOIN solinker_payment_orders o ON o.id=t.payment_order_id
    WHERE s.id=sid AND s.mode='actual' AND (t.source<>'payment' OR o.id IS NULL OR o.status<>'paid'
      OR o.owner_id<>s.owner_id OR o.subscription_id<>s.id OR o.kind<>'subscription'
      OR o.frozen_config->'config'<>t.config OR o.frozen_config->>'versionId'<>s.plan_version_id::text)) THEN
    RAISE EXCEPTION 'Each actual subscription term requires a distinct fulfilled payment' USING ERRCODE='23514'; END IF;
  IF TG_TABLE_NAME='solinker_payment_orders' THEN
    IF NEW.status='paid' AND NEW.kind='subscription' AND
    NOT EXISTS(SELECT 1 FROM solinker_subscription_terms WHERE payment_order_id=NEW.id AND subscription_id=NEW.subscription_id) THEN
    RAISE EXCEPTION 'Paid subscription order requires its term' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NULL;
END; $$;

CREATE FUNCTION public.solinker_payment_configuration_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE config payment_settings%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('solinker:payment:configuration',0));
  IF TG_TABLE_NAME='payment_settings' THEN
    IF ROW(NEW.notify_base_u_r_l,NEW.alipay_app_id,NEW.alipay_seller_id,NEW.alipay_encrypted_private_key,NEW.alipay_public_key)
      IS DISTINCT FROM ROW(OLD.notify_base_u_r_l,OLD.alipay_app_id,OLD.alipay_seller_id,OLD.alipay_encrypted_private_key,OLD.alipay_public_key)
      AND EXISTS(SELECT 1 FROM solinker_payment_orders WHERE method='alipay' AND status='pending') THEN
      RAISE EXCEPTION 'Resolve pending Alipay orders before changing merchant credentials' USING ERRCODE='23514';
    END IF;
    IF ROW(NEW.notify_base_u_r_l,NEW.wechat_app_id,NEW.wechat_merchant_id,NEW.wechat_certificate_serial,
      NEW.wechat_encrypted_private_key,NEW.wechat_encrypted_api_v3_key,NEW.wechat_platform_key_id,NEW.wechat_platform_public_key)
      IS DISTINCT FROM ROW(OLD.notify_base_u_r_l,OLD.wechat_app_id,OLD.wechat_merchant_id,OLD.wechat_certificate_serial,
      OLD.wechat_encrypted_private_key,OLD.wechat_encrypted_api_v3_key,OLD.wechat_platform_key_id,OLD.wechat_platform_public_key)
      AND EXISTS(SELECT 1 FROM solinker_payment_orders WHERE method='wechat' AND status='pending') THEN
      RAISE EXCEPTION 'Resolve pending WeChat orders before changing merchant credentials' USING ERRCODE='23514';
    END IF;
  ELSE
    SELECT * INTO config FROM payment_settings ORDER BY id LIMIT 1;
    IF NOT FOUND OR NEW.method='alipay' AND (config.alipay_enabled IS DISTINCT FROM true
      OR NEW.app_id IS DISTINCT FROM config.alipay_app_id OR NEW.merchant_id IS DISTINCT FROM config.alipay_seller_id)
      OR NEW.method='wechat' AND (config.wechat_enabled IS DISTINCT FROM true
      OR NEW.app_id IS DISTINCT FROM config.wechat_app_id OR NEW.merchant_id IS DISTINCT FROM config.wechat_merchant_id) THEN
      RAISE EXCEPTION 'Payment merchant configuration changed before checkout' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

CREATE FUNCTION public.solinker_payment_order_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Payment facts cannot be deleted' USING ERRCODE='23514'; END IF;
  IF ROW(NEW.id,NEW.order_no,NEW.owner_id,NEW.kind,NEW.method,NEW.title,NEW.amount_cents,NEW.currency,NEW.app_id,NEW.merchant_id,
    NEW.idempotency_key,NEW.request,NEW.frozen_config,NEW.expires_at,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.order_no,OLD.owner_id,OLD.kind,OLD.method,OLD.title,OLD.amount_cents,OLD.currency,OLD.app_id,OLD.merchant_id,
    OLD.idempotency_key,OLD.request,OLD.frozen_config,OLD.expires_at,OLD.created_at)
    OR OLD.status='paid' AND ROW(NEW.status,NEW.paid_at,NEW.fulfilled_at,NEW.provider_transaction_id,NEW.subscription_id)
      IS DISTINCT FROM ROW(OLD.status,OLD.paid_at,OLD.fulfilled_at,OLD.provider_transaction_id,OLD.subscription_id)
    OR OLD.status='closed' AND NEW.status<>'closed' THEN
    RAISE EXCEPTION 'Payment accepted terms and final decisions are immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;

CREATE FUNCTION public.solinker_protect_shadow_pricing_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF ROW(NEW.usage_id,NEW.snapshot,NEW.sales_snapshot,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.usage_id,OLD.snapshot,OLD.sales_snapshot,OLD.created_at) THEN
    RAISE EXCEPTION 'Shadow pricing snapshots are immutable' USING ERRCODE='23514'; END IF;
  IF OLD.settled_at IS NOT NULL AND ROW(NEW.shadow_credits,NEW.procurement_cost,NEW.sales_state,NEW.procurement_state,
    NEW.sales_unknown_reason,NEW.procurement_unknown_reason,NEW.settled_at) IS DISTINCT FROM
    ROW(OLD.shadow_credits,OLD.procurement_cost,OLD.sales_state,OLD.procurement_state,
    OLD.sales_unknown_reason,OLD.procurement_unknown_reason,OLD.settled_at) THEN
    RAISE EXCEPTION 'Settled shadow pricing results are immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;

CREATE FUNCTION public.solinker_subscription_config_valid(cfg jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $_$
  SELECT jsonb_typeof(cfg)='object' AND (SELECT count(*) FROM jsonb_object_keys(cfg))=8
    AND cfg->>'currency'='CNY'
    AND jsonb_typeof(cfg->'priceCny')='string' AND cfg->>'priceCny' ~ '^(0|[1-9][0-9]{0,11})[.][0-9]{2}$'
    AND jsonb_typeof(cfg->'termMonths')='number' AND jsonb_typeof(cfg->'grantEveryMonths')='number'
    AND cfg->>'termMonths' IN ('1','12') AND cfg->>'grantEveryMonths'='1'
    AND jsonb_typeof(cfg->'creditsPerGrant')='string' AND cfg->>'creditsPerGrant' ~ '^(0|[1-9][0-9]{0,41})[.][0-9]{6}$'
    AND (cfg->>'creditsPerGrant')::numeric > 0 AND cfg->>'creditExpiry' IN ('period_end','term_end')
    AND jsonb_typeof(cfg->'tier')='number' AND cfg->>'tier' ~ '^[0-9]+$'
    AND jsonb_typeof(cfg->'limits')='object';
$_$;

CREATE FUNCTION public.solinker_subscription_conservation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE subscription_id_value uuid;
BEGIN
  IF TG_TABLE_NAME='solinker_subscriptions' THEN subscription_id_value=NEW.id;
  ELSIF TG_TABLE_NAME='solinker_wallet_lots' THEN
    IF NEW.subscription_period_id IS NULL THEN RETURN NULL; END IF;
    SELECT subscription_id INTO subscription_id_value FROM solinker_subscription_periods WHERE id=NEW.subscription_period_id;
  ELSE subscription_id_value=NEW.subscription_id; END IF;
  IF EXISTS(SELECT 1 FROM solinker_subscriptions s WHERE s.id=subscription_id_value AND
    (s.coverage_end_at<>COALESCE((SELECT max(ends_at) FROM solinker_subscription_terms WHERE subscription_id=s.id),s.anchor_at)
      OR (SELECT count(*) FROM solinker_subscription_terms WHERE subscription_id=s.id)
        <>(SELECT max(ordinal)+1 FROM solinker_subscription_terms WHERE subscription_id=s.id))) THEN
    RAISE EXCEPTION 'Subscription term coverage invariant failed' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM solinker_subscription_terms t JOIN solinker_subscriptions s ON s.id=t.subscription_id
    WHERE s.id=subscription_id_value AND (t.config<>s.frozen_config
      OR t.starts_at<>((s.anchor_at AT TIME ZONE 'UTC')+make_interval(months=>t.ordinal*(t.config->>'termMonths')::integer)) AT TIME ZONE 'UTC'
      OR t.ends_at<>((s.anchor_at AT TIME ZONE 'UTC')+make_interval(months=>(t.ordinal+1)*(t.config->>'termMonths')::integer)) AT TIME ZONE 'UTC'
      OR (SELECT count(*) FROM solinker_subscription_periods p WHERE p.term_id=t.id)
        <>(t.config->>'termMonths')::integer/(t.config->>'grantEveryMonths')::integer)) THEN
    RAISE EXCEPTION 'Subscription calendar invariant failed' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM solinker_subscription_periods p JOIN solinker_subscription_terms t ON t.id=p.term_id
    JOIN solinker_subscriptions s ON s.id=t.subscription_id WHERE s.id=subscription_id_value AND
    (p.ordinal>=(t.config->>'termMonths')::integer/(t.config->>'grantEveryMonths')::integer
      OR p.credits<>(t.config->>'creditsPerGrant')::numeric
      OR p.starts_at<>((s.anchor_at AT TIME ZONE 'UTC')+make_interval(months=>t.ordinal*(t.config->>'termMonths')::integer+p.ordinal*(t.config->>'grantEveryMonths')::integer)) AT TIME ZONE 'UTC'
      OR p.ends_at<>((s.anchor_at AT TIME ZONE 'UTC')+make_interval(months=>t.ordinal*(t.config->>'termMonths')::integer+(p.ordinal+1)*(t.config->>'grantEveryMonths')::integer)) AT TIME ZONE 'UTC'
      OR p.expires_at<>CASE WHEN t.config->>'creditExpiry'='period_end' THEN p.ends_at ELSE t.ends_at END
      OR (p.state='granted')<>(EXISTS(SELECT 1 FROM solinker_wallet_lots l WHERE l.subscription_period_id=p.id)))) THEN
    RAISE EXCEPTION 'Subscription period grant invariant failed' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END; $$;

CREATE FUNCTION public.solinker_subscription_identity_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Subscription history is immutable' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.mode='shadow' AND NOT EXISTS(SELECT 1 FROM subscription_plan_versions v JOIN subscription_plans p ON p.id=v.plan_id
      WHERE v.id=NEW.plan_version_id AND v.published AND p.enabled AND p.active_version_id=v.id
        AND v.config=NEW.frozen_config AND p.code=NEW.plan_code AND p.name=NEW.plan_name AND v.revision=NEW.plan_revision) THEN
      RAISE EXCEPTION 'Subscription must freeze the current published plan' USING ERRCODE='23514'; END IF;
    IF NEW.mode='actual' AND NOT EXISTS(SELECT 1 FROM solinker_payment_orders o WHERE o.owner_id=NEW.owner_id
      AND o.kind='subscription' AND o.status='pending' AND o.frozen_config->>'versionId'=NEW.plan_version_id::text
      AND o.frozen_config->'config'=NEW.frozen_config AND o.frozen_config->>'code'=NEW.plan_code
      AND o.frozen_config->>'name'=NEW.plan_name AND o.frozen_config->>'revision'=NEW.plan_revision::text) THEN
      RAISE EXCEPTION 'Actual subscription must originate from a frozen payment order' USING ERRCODE='23514'; END IF;
  ELSE
    IF ROW(NEW.id,NEW.owner_id,NEW.mode,NEW.plan_version_id,NEW.plan_code,NEW.plan_name,NEW.plan_revision,NEW.frozen_config,NEW.anchor_at,NEW.created_by_admin_id,NEW.created_at)
      IS DISTINCT FROM ROW(OLD.id,OLD.owner_id,OLD.mode,OLD.plan_version_id,OLD.plan_code,OLD.plan_name,OLD.plan_revision,OLD.frozen_config,OLD.anchor_at,OLD.created_by_admin_id,OLD.created_at)
      OR NEW.coverage_end_at<OLD.coverage_end_at THEN
      RAISE EXCEPTION 'Subscription accepted terms are immutable' USING ERRCODE='23514'; END IF;
    IF OLD.status IN ('expired','canceled') AND ROW(NEW.status,NEW.auto_renew,NEW.cancel_at_end,NEW.coverage_end_at)
      IS DISTINCT FROM ROW(OLD.status,OLD.auto_renew,OLD.cancel_at_end,OLD.coverage_end_at) THEN
      RAISE EXCEPTION 'Ended subscriptions cannot be renewed' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END; $$;

CREATE FUNCTION public.solinker_subscription_period_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Subscription periods are immutable' USING ERRCODE='23514'; END IF;
  IF TG_OP='UPDATE' AND (ROW(NEW.id,NEW.subscription_id,NEW.term_id,NEW.owner_id,NEW.ordinal,NEW.starts_at,NEW.ends_at,NEW.expires_at,NEW.credits,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.subscription_id,OLD.term_id,OLD.owner_id,OLD.ordinal,OLD.starts_at,OLD.ends_at,OLD.expires_at,OLD.credits,OLD.created_at)
    OR (OLD.state<>'scheduled' AND ROW(NEW.state,NEW.granted_at) IS DISTINCT FROM ROW(OLD.state,OLD.granted_at))) THEN
    RAISE EXCEPTION 'Subscription grant decision is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;

CREATE FUNCTION public.solinker_subscription_plan_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.code<>OLD.code THEN RAISE EXCEPTION 'Subscription plan identity is immutable' USING ERRCODE='23514'; END IF;
  IF NEW.active_version_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM subscription_plan_versions
    WHERE id=NEW.active_version_id AND plan_id=NEW.id AND published) THEN
    RAISE EXCEPTION 'Active subscription version must be published and belong to its plan' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;

CREATE FUNCTION public.solinker_subscription_version_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.published THEN RAISE EXCEPTION 'Published subscription version is immutable' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' AND OLD.published AND ROW(NEW.id,NEW.name,NEW.plan_id,NEW.revision,NEW.published,NEW.config,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.name,OLD.plan_id,OLD.revision,OLD.published,OLD.config,OLD.created_at) THEN
    RAISE EXCEPTION 'Published subscription version is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;

CREATE FUNCTION public.solinker_subscription_wallet_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.subscription_period_id IS DISTINCT FROM OLD.subscription_period_id THEN
    RAISE EXCEPTION 'Wallet subscription source is immutable' USING ERRCODE='23514'; END IF;
  IF NEW.subscription_period_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM solinker_subscription_periods p JOIN solinker_subscriptions s ON s.id=p.subscription_id
      JOIN solinker_wallet_accounts a ON a.id=NEW.account_id
    WHERE p.id=NEW.subscription_period_id AND p.owner_id=a.owner_id AND a.mode=s.mode
      AND NEW.legacy_entry_id IS NULL AND NEW.source_key='subscription:'||p.id
      AND p.state='granted' AND p.granted_at IS NOT NULL AND NEW.granted_credits=p.credits AND NEW.expires_at=p.expires_at
  ) THEN RAISE EXCEPTION 'Subscription wallet grant does not match its frozen period' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;

CREATE FUNCTION public.solinker_validate_model_pricing_policy() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.sales_policy_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pricing_policies WHERE id=NEW.sales_policy_id AND kind='sales') THEN
    RAISE EXCEPTION 'Model sales policy has an invalid kind' USING ERRCODE='23514'; END IF;
  IF NEW.procurement_policy_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pricing_policies WHERE id=NEW.procurement_policy_id AND kind='procurement') THEN
    RAISE EXCEPTION 'Model procurement policy has an invalid kind' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;

CREATE FUNCTION public.solinker_validate_pricing_policy() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP='UPDATE' AND ROW(NEW.code,NEW.kind) IS DISTINCT FROM ROW(OLD.code,OLD.kind) THEN
    RAISE EXCEPTION 'Pricing policy identity is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.active_version_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pricing_policy_versions WHERE id=NEW.active_version_id AND policy_id=NEW.id AND published IS TRUE
  ) THEN RAISE EXCEPTION 'Active pricing version must be a published version of this policy' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;

CREATE FUNCTION public.solinker_validate_pricing_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
DECLARE dependency integer;
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.published IS TRUE THEN RAISE EXCEPTION 'Published pricing versions cannot be deleted' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' AND OLD.published IS TRUE AND
    ROW(NEW.id,NEW.name,NEW.policy_id,NEW.revision,NEW.published,NEW.kind,NEW.config,NEW.created_at)
      IS DISTINCT FROM ROW(OLD.id,OLD.name,OLD.policy_id,OLD.revision,OLD.published,OLD.kind,OLD.config,OLD.created_at) THEN
    RAISE EXCEPTION 'Published pricing versions are immutable' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pricing_policies WHERE id=NEW.policy_id AND kind::text=NEW.kind) THEN
    RAISE EXCEPTION 'Pricing version kind must match its policy' USING ERRCODE='23514';
  END IF;
  IF NEW.published IS TRUE AND NEW.kind IN ('procurement','sales') THEN
    IF (NEW.config->>'referenceVersionId' ~ '^[0-9]{1,10}$') IS NOT TRUE THEN
      RAISE EXCEPTION 'Published pricing version requires a reference version' USING ERRCODE='23514'; END IF;
    IF (NEW.config->>'referenceVersionId')::numeric NOT BETWEEN 1 AND 2147483647 THEN
      RAISE EXCEPTION 'Reference version ID is out of range' USING ERRCODE='23514'; END IF;
    dependency := (NEW.config->>'referenceVersionId')::integer;
    IF NOT EXISTS (SELECT 1 FROM pricing_policy_versions WHERE id=dependency AND kind='reference' AND published IS TRUE) THEN
      RAISE EXCEPTION 'Reference dependency must be published' USING ERRCODE='23514'; END IF;
    IF NEW.kind='sales' THEN
      IF (NEW.config->>'creditVersionId' ~ '^[0-9]{1,10}$') IS NOT TRUE THEN
        RAISE EXCEPTION 'Sales version requires a credit version' USING ERRCODE='23514'; END IF;
      IF (NEW.config->>'creditVersionId')::numeric NOT BETWEEN 1 AND 2147483647 THEN
        RAISE EXCEPTION 'Credit version ID is out of range' USING ERRCODE='23514'; END IF;
      dependency := (NEW.config->>'creditVersionId')::integer;
      IF NOT EXISTS (SELECT 1 FROM pricing_policy_versions WHERE id=dependency AND kind='credits' AND published IS TRUE) THEN
        RAISE EXCEPTION 'Credit dependency must be published' USING ERRCODE='23514'; END IF;
    END IF;
  END IF;
  RETURN NEW;
END; $_$;

CREATE FUNCTION public.solinker_wallet_account_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF ROW(NEW.id,NEW.owner_id,NEW.mode,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.owner_id,OLD.mode,OLD.created_at) THEN
    RAISE EXCEPTION 'Wallet account identity is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END; $$;

CREATE FUNCTION public.solinker_wallet_conservation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  wallet_id uuid;
  balance numeric;
  frozen numeric;
  debt numeric;
  event_balance numeric;
  event_frozen numeric;
  event_debt numeric;
  reservation_frozen numeric;
  allocation_frozen numeric;
BEGIN
  IF TG_TABLE_NAME='solinker_wallet_accounts' THEN
    IF TG_OP='DELETE' THEN wallet_id=OLD.id; ELSE wallet_id=NEW.id; END IF;
  ELSIF TG_TABLE_NAME='solinker_wallet_refunds' THEN
    SELECT account_id INTO wallet_id FROM solinker_wallet_reservations WHERE id=NEW.reservation_id;
  ELSE
    IF TG_OP='DELETE' THEN wallet_id=OLD.account_id; ELSE wallet_id=NEW.account_id; END IF;
  END IF;
  SELECT debt_credits INTO debt FROM solinker_wallet_accounts WHERE id=wallet_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT COALESCE(sum(remaining_credits),0),COALESCE(sum(reserved_credits),0)
    INTO balance,frozen FROM solinker_wallet_lots WHERE account_id=wallet_id;
  SELECT COALESCE(sum(delta_credits),0),COALESCE(sum(reserved_delta),0),COALESCE(sum(debt_delta),0)
    INTO event_balance,event_frozen,event_debt FROM solinker_wallet_events WHERE account_id=wallet_id;
  SELECT COALESCE(sum(reserved_credits),0) INTO reservation_frozen FROM solinker_wallet_reservations WHERE account_id=wallet_id;
  SELECT COALESCE(sum(reserved_credits),0) INTO allocation_frozen FROM solinker_wallet_allocations WHERE account_id=wallet_id;
  IF balance<>event_balance OR frozen<>event_frozen OR frozen<>reservation_frozen
    OR frozen<>allocation_frozen OR debt<>event_debt THEN
    RAISE EXCEPTION 'Wallet conservation invariant failed' USING ERRCODE='23514';
  END IF;
  IF EXISTS(
    SELECT 1 FROM solinker_wallet_lots l WHERE l.account_id=wallet_id AND
      (l.remaining_credits<>COALESCE((SELECT sum(e.delta_credits) FROM solinker_wallet_events e WHERE e.lot_id=l.id),0)
      OR l.reserved_credits<>COALESCE((SELECT sum(e.reserved_delta) FROM solinker_wallet_events e WHERE e.lot_id=l.id),0)
      OR l.reserved_credits<>COALESCE((SELECT sum(a.reserved_credits) FROM solinker_wallet_allocations a WHERE a.lot_id=l.id),0))
  ) THEN RAISE EXCEPTION 'Wallet lot conservation invariant failed' USING ERRCODE='23514'; END IF;
  IF EXISTS(
    SELECT 1 FROM solinker_wallet_reservations r
    LEFT JOIN LATERAL (SELECT COALESCE(sum(a.settled_credits),0) settled,
      COALESCE(sum(a.refunded_credits),0) refunded,COALESCE(sum(a.reserved_credits),0) reserved
      FROM solinker_wallet_allocations a WHERE a.reservation_id=r.id) totals ON true
    WHERE r.account_id=wallet_id AND (r.settled_credits<>totals.settled OR r.refunded_credits<>totals.refunded
      OR r.reserved_credits<>totals.reserved OR
      r.reserved_credits<>COALESCE((SELECT sum(e.reserved_delta) FROM solinker_wallet_events e WHERE e.reservation_id=r.id),0) OR
      r.settled_credits<>COALESCE((SELECT -sum(e.delta_credits) FROM solinker_wallet_events e WHERE e.reservation_id=r.id AND e.kind='settle'),0) OR
      (r.status NOT IN ('reserved','pending_reconciliation') AND r.reserved_credits<>0))
  ) THEN RAISE EXCEPTION 'Wallet allocation invariant failed' USING ERRCODE='23514'; END IF;
  IF EXISTS(
    SELECT 1 FROM solinker_wallet_reservations r WHERE r.account_id=wallet_id
      AND r.refunded_credits<>COALESCE((SELECT sum(credits) FROM solinker_wallet_refunds f WHERE f.reservation_id=r.id),0)
  ) THEN RAISE EXCEPTION 'Wallet refund invariant failed' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END; $$;

CREATE FUNCTION public.solinker_wallet_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'Wallet facts are immutable' USING ERRCODE='23514'; END; $$;

CREATE FUNCTION public.solinker_wallet_lot_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF ROW(NEW.id,NEW.account_id,NEW.source_key,NEW.legacy_entry_id,NEW.granted_credits,NEW.expires_at,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.account_id,OLD.source_key,OLD.legacy_entry_id,OLD.granted_credits,OLD.expires_at,OLD.created_at) THEN
    RAISE EXCEPTION 'Wallet lot grant identity and expiry are immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    RAISE EXCEPTION 'Wallet lot revocation is final' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END; $$;

CREATE FUNCTION public.solinker_wallet_shadow_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM solinker_wallet_accounts a JOIN solinker_api_usage_requests u ON u.id=NEW.usage_id
    WHERE a.id=NEW.account_id AND u.scope='workspace' AND u.actor_user_id=a.owner_id
  ) THEN RAISE EXCEPTION 'Wallet usage owner mismatch' USING ERRCODE='23514'; END IF;
  IF TG_OP='UPDATE' AND ROW(NEW.account_id,NEW.usage_id,NEW.quote,NEW.requested_credits)
    IS DISTINCT FROM ROW(OLD.account_id,OLD.usage_id,OLD.quote,OLD.requested_credits) THEN
    RAISE EXCEPTION 'Wallet quote is immutable' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND NEW.deadline_at>OLD.deadline_at THEN
    RAISE EXCEPTION 'Wallet reconciliation deadline cannot be extended' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND OLD.status NOT IN ('reserved','pending_reconciliation') AND
    ROW(NEW.status,NEW.settled_credits,NEW.unfunded_credits,NEW.settled_at) IS DISTINCT FROM
    ROW(OLD.status,OLD.settled_credits,OLD.unfunded_credits,OLD.settled_at) THEN
    RAISE EXCEPTION 'Wallet settlement decision is final' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END; $$;

CREATE TABLE public.admin_users (
    id integer NOT NULL,
    name character varying NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    email character varying NOT NULL,
    reset_password_token character varying,
    reset_password_expiration timestamp with time zone,
    salt character varying,
    hash character varying,
    login_attempts numeric DEFAULT 0,
    lock_until timestamp with time zone
);

CREATE SEQUENCE public.admin_users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.admin_users_id_seq OWNED BY public.admin_users.id;

CREATE TABLE public.admin_users_sessions (
    _order integer NOT NULL,
    _parent_id integer NOT NULL,
    id character varying NOT NULL,
    created_at timestamp with time zone,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE public.ai_models (
    id integer NOT NULL,
    name character varying NOT NULL,
    code character varying NOT NULL,
    vendor character varying,
    supports_tools boolean DEFAULT true,
    supports_vision boolean DEFAULT false,
    context_window numeric DEFAULT 64000 NOT NULL,
    max_output_tokens numeric DEFAULT 8192 NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    sort_order numeric DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    protocol public.enum_ai_models_protocol DEFAULT 'openai-compatible'::public.enum_ai_models_protocol NOT NULL,
    base_u_r_l character varying NOT NULL,
    encrypted_api_key character varying NOT NULL,
    upstream_model character varying NOT NULL,
    input_price_per_million numeric,
    output_price_per_million numeric,
    cache_read_price_per_million numeric,
    config_version character varying(36) DEFAULT (gen_random_uuid())::text NOT NULL,
    probe_config_version character varying(36),
    probe_status public.enum_ai_models_probe_status DEFAULT 'unchecked'::public.enum_ai_models_probe_status NOT NULL,
    last_probed_at timestamp with time zone,
    probe_error_code character varying(100),
    probe_upstream_status numeric,
    probe_attempt_id character varying(36),
    probe_deadline_at timestamp with time zone,
    procurement_policy_id integer,
    sales_policy_id integer,
    CONSTRAINT ai_models_cache_price_check CHECK (((cache_read_price_per_million IS NULL) OR ((cache_read_price_per_million >= (0)::numeric) AND (cache_read_price_per_million <= (1000000)::numeric) AND (cache_read_price_per_million = round(cache_read_price_per_million, 6))))),
    CONSTRAINT ai_models_code_check CHECK (((code)::text ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'::text)),
    CONSTRAINT ai_models_enabled_requires_probe CHECK (((NOT enabled) OR ((probe_status = 'succeeded'::public.enum_ai_models_probe_status) AND (NOT ((probe_config_version)::text IS DISTINCT FROM (config_version)::text))))),
    CONSTRAINT ai_models_input_price_check CHECK (((input_price_per_million IS NULL) OR ((input_price_per_million >= (0)::numeric) AND (input_price_per_million <= (1000000)::numeric) AND (input_price_per_million = round(input_price_per_million, 6))))),
    CONSTRAINT ai_models_output_price_check CHECK (((output_price_per_million IS NULL) OR ((output_price_per_million >= (0)::numeric) AND (output_price_per_million <= (1000000)::numeric) AND (output_price_per_million = round(output_price_per_million, 6))))),
    CONSTRAINT ai_models_probe_status_code_check CHECK (((probe_upstream_status IS NULL) OR ((probe_upstream_status >= (100)::numeric) AND (probe_upstream_status <= (599)::numeric) AND (probe_upstream_status = trunc(probe_upstream_status))))),
    CONSTRAINT ai_models_running_probe_check CHECK (((probe_status = 'running'::public.enum_ai_models_probe_status) = ((probe_attempt_id IS NOT NULL) AND (probe_deadline_at IS NOT NULL)))),
    CONSTRAINT ai_models_tokens_check CHECK (((context_window >= (1)::numeric) AND (context_window <= ('9007199254740991'::bigint)::numeric) AND (context_window = trunc(context_window)) AND (max_output_tokens >= (1)::numeric) AND (max_output_tokens <= ('9007199254740991'::bigint)::numeric) AND (max_output_tokens = trunc(max_output_tokens))))
);

CREATE SEQUENCE public.ai_models_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.ai_models_id_seq OWNED BY public.ai_models.id;

CREATE TABLE public.conversations (
    id character varying NOT NULL,
    owner_id integer NOT NULL,
    title character varying NOT NULL,
    project_id character varying,
    script_id character varying,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.devices (
    id character varying NOT NULL,
    owner_id integer NOT NULL,
    installation_key character varying NOT NULL,
    name character varying NOT NULL,
    platform public.enum_devices_platform NOT NULL,
    app_version character varying NOT NULL,
    last_seen_at timestamp(3) with time zone NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.market_scripts (
    id character varying NOT NULL,
    slug character varying NOT NULL,
    name character varying NOT NULL,
    summary character varying NOT NULL,
    description character varying NOT NULL,
    category public.enum_market_scripts_category NOT NULL,
    tags jsonb,
    icon public.enum_market_scripts_icon NOT NULL,
    version character varying NOT NULL,
    featured boolean DEFAULT false NOT NULL,
    sort_order numeric,
    published boolean DEFAULT false NOT NULL,
    published_at timestamp(3) with time zone,
    steps jsonb NOT NULL,
    params jsonb NOT NULL,
    outputs character varying NOT NULL,
    script jsonb,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.browser_kernels (
    id integer NOT NULL,
    milestone character varying NOT NULL,
    chromium character varying NOT NULL,
    mac_arm64 boolean DEFAULT false NOT NULL,
    mac_x64 boolean DEFAULT false NOT NULL,
    win_x64 boolean DEFAULT false NOT NULL,
    linux_x64 boolean DEFAULT false NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.browser_kernels_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.browser_kernels_id_seq OWNED BY public.browser_kernels.id;

CREATE TABLE public.model_policy (
    id integer NOT NULL,
    default_model_id integer,
    utility_model_id integer,
    updated_at timestamp(3) with time zone,
    created_at timestamp(3) with time zone,
    turn_model_id integer,
    heal_model_id integer,
    heal_escalation_model_id integer,
    ai_step_model_id integer,
    title_model_id integer,
    analyze_model_id integer,
    analyze_escalation_model_id integer
);

CREATE SEQUENCE public.model_policy_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.model_policy_id_seq OWNED BY public.model_policy.id;

CREATE TABLE public.payload_kv (
    id integer NOT NULL,
    key character varying NOT NULL,
    data jsonb NOT NULL
);

CREATE SEQUENCE public.payload_kv_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.payload_kv_id_seq OWNED BY public.payload_kv.id;

CREATE TABLE public.payload_locked_documents (
    id integer NOT NULL,
    global_slug character varying,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.payload_locked_documents_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.payload_locked_documents_id_seq OWNED BY public.payload_locked_documents.id;

CREATE TABLE public.payload_locked_documents_rels (
    id integer NOT NULL,
    "order" integer,
    parent_id integer NOT NULL,
    path character varying NOT NULL,
    users_id integer,
    workspaces_id integer,
    workspace_memberships_id integer,
    ai_models_id integer,
    admin_users_id integer,
    pricing_policies_id integer,
    pricing_policy_versions_id integer,
    subscription_plans_id integer,
    subscription_plan_versions_id integer,
    topup_products_id integer,
    devices_id character varying,
    projects_id character varying,
    conversations_id character varying,
    scripts_id character varying,
    script_versions_id character varying,
    tasks_id character varying,
    runs_id character varying,
    market_scripts_id character varying,
    browser_kernels_id integer
);

CREATE SEQUENCE public.payload_locked_documents_rels_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.payload_locked_documents_rels_id_seq OWNED BY public.payload_locked_documents_rels.id;

CREATE TABLE public.payload_migrations (
    id integer NOT NULL,
    name character varying,
    batch numeric,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.payload_migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.payload_migrations_id_seq OWNED BY public.payload_migrations.id;

CREATE TABLE public.payload_preferences (
    id integer NOT NULL,
    key character varying,
    value jsonb,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.payload_preferences_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.payload_preferences_id_seq OWNED BY public.payload_preferences.id;

CREATE TABLE public.payload_preferences_rels (
    id integer NOT NULL,
    "order" integer,
    parent_id integer NOT NULL,
    path character varying NOT NULL,
    users_id integer,
    admin_users_id integer
);

CREATE SEQUENCE public.payload_preferences_rels_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.payload_preferences_rels_id_seq OWNED BY public.payload_preferences_rels.id;

CREATE TABLE public.payment_settings (
    id integer NOT NULL,
    notify_base_u_r_l character varying,
    alipay_enabled boolean DEFAULT false,
    alipay_app_id character varying,
    alipay_seller_id character varying,
    alipay_encrypted_private_key character varying,
    alipay_public_key character varying,
    wechat_enabled boolean DEFAULT false,
    wechat_app_id character varying,
    wechat_merchant_id character varying,
    wechat_certificate_serial character varying,
    wechat_encrypted_private_key character varying,
    wechat_encrypted_api_v3_key character varying,
    wechat_platform_key_id character varying,
    wechat_platform_public_key character varying,
    updated_at timestamp with time zone,
    created_at timestamp with time zone
);

CREATE SEQUENCE public.payment_settings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.payment_settings_id_seq OWNED BY public.payment_settings.id;

CREATE TABLE public.pricing_policies (
    id integer NOT NULL,
    name character varying NOT NULL,
    code character varying NOT NULL,
    kind public.enum_pricing_policies_kind NOT NULL,
    active_version_id integer,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pricing_policies_code_check CHECK (((code)::text ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'::text))
);

CREATE SEQUENCE public.pricing_policies_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.pricing_policies_id_seq OWNED BY public.pricing_policies.id;

CREATE TABLE public.pricing_policy_versions (
    id integer NOT NULL,
    name character varying NOT NULL,
    policy_id integer NOT NULL,
    revision numeric NOT NULL,
    published boolean DEFAULT false NOT NULL,
    kind character varying NOT NULL,
    config jsonb NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pricing_policy_versions_config_check CHECK ((jsonb_typeof(config) = 'object'::text)),
    CONSTRAINT pricing_policy_versions_kind_check CHECK (((kind)::text = ANY (ARRAY[('reference'::character varying)::text, ('procurement'::character varying)::text, ('sales'::character varying)::text, ('credits'::character varying)::text]))),
    CONSTRAINT pricing_policy_versions_revision_check CHECK (((revision >= (1)::numeric) AND (revision = trunc(revision))))
);

CREATE SEQUENCE public.pricing_policy_versions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.pricing_policy_versions_id_seq OWNED BY public.pricing_policy_versions.id;

CREATE TABLE public.projects (
    id character varying NOT NULL,
    owner_id integer NOT NULL,
    name character varying NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.runs (
    id character varying NOT NULL,
    owner_id integer NOT NULL,
    task_id character varying,
    script_id character varying NOT NULL,
    script_version numeric NOT NULL,
    device_id character varying,
    trigger public.enum_runs_trigger NOT NULL,
    trigger_source character varying,
    status public.enum_runs_status NOT NULL,
    summary jsonb NOT NULL,
    started_at timestamp(3) with time zone NOT NULL,
    ended_at timestamp(3) with time zone,
    data_purged_at timestamp(3) with time zone,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.script_versions (
    id character varying NOT NULL,
    owner_id integer NOT NULL,
    script_id character varying NOT NULL,
    version numeric NOT NULL,
    base_version numeric,
    source public.enum_script_versions_source NOT NULL,
    note character varying,
    ir jsonb NOT NULL,
    patches jsonb,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.scripts (
    id character varying NOT NULL,
    owner_id integer NOT NULL,
    name character varying NOT NULL,
    description character varying,
    conversation_id character varying,
    market_slug character varying,
    market_version character varying,
    latest_version numeric NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.solinker_api_usage_requests (
    id uuid NOT NULL,
    scope character varying(16) NOT NULL,
    workspace_id integer,
    actor_user_id integer,
    conversation_id character varying(100),
    requested_model character varying(100) NOT NULL,
    resolved_model character varying(100),
    source character varying(32) NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    dispatched_at timestamp with time zone,
    finished_at timestamp with time zone,
    deadline_at timestamp with time zone NOT NULL,
    duration_ms bigint,
    status character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    upstream_http_status integer,
    provider_request_id character varying(200),
    finish_reason character varying(100),
    error_code character varying(100),
    error_stage character varying(100),
    business_outcome character varying(100),
    input_tokens bigint,
    output_tokens bigint,
    total_tokens bigint,
    cache_read_tokens bigint,
    cache_miss_tokens bigint,
    reasoning_tokens bigint,
    usage_state character varying(16) DEFAULT 'missing'::character varying NOT NULL,
    cost_state character varying(16) DEFAULT 'unknown'::character varying NOT NULL,
    currency character varying(3) DEFAULT 'CNY'::character varying NOT NULL,
    estimated_cost numeric(24,12),
    input_cost numeric(24,12),
    cache_read_cost numeric(24,12),
    output_cost numeric(24,12),
    pricing jsonb NOT NULL,
    cost_unknown_reason character varying(100),
    model_id character varying(100) NOT NULL,
    model_name character varying(100) NOT NULL,
    actor_admin_id integer,
    prompt_version character varying(16),
    interaction_calls smallint,
    run_id character varying(100),
    CONSTRAINT solinker_api_usage_requests_cache_miss_tokens_check CHECK ((cache_miss_tokens >= 0)),
    CONSTRAINT solinker_api_usage_requests_cache_read_cost_check CHECK ((cache_read_cost >= (0)::numeric)),
    CONSTRAINT solinker_api_usage_requests_cache_read_tokens_check CHECK ((cache_read_tokens >= 0)),
    CONSTRAINT solinker_api_usage_requests_check CHECK (((((scope)::text = 'workspace'::text) AND (workspace_id IS NOT NULL) AND ((source)::text <> 'admin_probe'::text)) OR (((scope)::text = 'platform'::text) AND (workspace_id IS NULL) AND ((source)::text = 'admin_probe'::text)))),
    CONSTRAINT solinker_api_usage_requests_check1 CHECK (((cache_read_tokens IS NULL) OR (input_tokens IS NULL) OR (cache_read_tokens <= input_tokens))),
    CONSTRAINT solinker_api_usage_requests_check2 CHECK (((reasoning_tokens IS NULL) OR (output_tokens IS NULL) OR (reasoning_tokens <= output_tokens))),
    CONSTRAINT solinker_api_usage_requests_cost_state_check CHECK (((cost_state)::text = ANY (ARRAY[('estimated'::character varying)::text, ('free'::character varying)::text, ('unknown'::character varying)::text]))),
    CONSTRAINT solinker_api_usage_requests_currency_check CHECK (((currency)::text = 'CNY'::text)),
    CONSTRAINT solinker_api_usage_requests_duration_ms_check CHECK ((duration_ms >= 0)),
    CONSTRAINT solinker_api_usage_requests_estimated_cost_check CHECK ((estimated_cost >= (0)::numeric)),
    CONSTRAINT solinker_api_usage_requests_input_cost_check CHECK ((input_cost >= (0)::numeric)),
    CONSTRAINT solinker_api_usage_requests_input_tokens_check CHECK ((input_tokens >= 0)),
    CONSTRAINT solinker_api_usage_requests_interaction_calls_check CHECK ((interaction_calls >= 0)),
    CONSTRAINT solinker_api_usage_requests_output_cost_check CHECK ((output_cost >= (0)::numeric)),
    CONSTRAINT solinker_api_usage_requests_output_tokens_check CHECK ((output_tokens >= 0)),
    CONSTRAINT solinker_api_usage_requests_prompt_version_check CHECK (((prompt_version)::text ~ '^[a-f0-9]{16}$'::text)),
    CONSTRAINT solinker_api_usage_requests_reasoning_tokens_check CHECK ((reasoning_tokens >= 0)),
    CONSTRAINT solinker_api_usage_requests_scope_check CHECK (((scope)::text = ANY (ARRAY[('workspace'::character varying)::text, ('platform'::character varying)::text]))),
    CONSTRAINT solinker_api_usage_requests_source_check CHECK (((source)::text = ANY (ARRAY[('turn'::character varying)::text, ('heal'::character varying)::text, ('ai_step'::character varying)::text, ('title'::character varying)::text, ('analyze'::character varying)::text, ('admin_probe'::character varying)::text]))),
    CONSTRAINT solinker_api_usage_requests_status_check CHECK (((status)::text = ANY (ARRAY[('pending'::character varying)::text, ('succeeded'::character varying)::text, ('failed'::character varying)::text, ('timed_out'::character varying)::text, ('cancelled'::character varying)::text, ('interrupted'::character varying)::text]))),
    CONSTRAINT solinker_api_usage_requests_total_tokens_check CHECK ((total_tokens >= 0)),
    CONSTRAINT solinker_api_usage_requests_upstream_http_status_check CHECK (((upstream_http_status >= 100) AND (upstream_http_status <= 599))),
    CONSTRAINT solinker_api_usage_requests_usage_state_check CHECK (((usage_state)::text = ANY (ARRAY[('reported'::character varying)::text, ('partial'::character varying)::text, ('missing'::character varying)::text, ('invalid'::character varying)::text]))),
    CONSTRAINT solinker_usage_pricing_check CHECK (((jsonb_typeof(pricing) = 'object'::text) AND (NOT ((pricing ->> 'currency'::text) IS DISTINCT FROM 'CNY'::text)))),
    CONSTRAINT solinker_usage_principal_check CHECK (((((scope)::text = 'workspace'::text) AND (actor_user_id IS NOT NULL) AND (actor_admin_id IS NULL)) OR (((scope)::text = 'platform'::text) AND (actor_user_id IS NULL) AND (actor_admin_id IS NOT NULL))))
);

CREATE TABLE public.solinker_cloud_quotas (
    owner_id integer NOT NULL,
    quota_bytes bigint NOT NULL,
    used_bytes bigint DEFAULT 0 NOT NULL,
    reserved_bytes bigint DEFAULT 0 NOT NULL,
    CONSTRAINT solinker_cloud_quotas_check CHECK (((used_bytes + reserved_bytes) <= quota_bytes)),
    CONSTRAINT solinker_cloud_quotas_quota_bytes_check CHECK ((quota_bytes > 0)),
    CONSTRAINT solinker_cloud_quotas_reserved_bytes_check CHECK ((reserved_bytes >= 0)),
    CONSTRAINT solinker_cloud_quotas_used_bytes_check CHECK ((used_bytes >= 0))
);

CREATE TABLE public.solinker_cloud_resources (
    id uuid NOT NULL,
    owner_id integer NOT NULL,
    request_id uuid NOT NULL,
    name character varying(180) NOT NULL,
    mime_type character varying(100) NOT NULL,
    declared_size bigint NOT NULL,
    actual_size bigint,
    sha256 character varying(64),
    object_key character varying(160) NOT NULL,
    state character varying(16) NOT NULL,
    charge character varying(8) DEFAULT 'reserved'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    expires_at timestamp with time zone DEFAULT (clock_timestamp() + '00:15:00'::interval) NOT NULL,
    CONSTRAINT solinker_cloud_resources_actual_size_check CHECK ((actual_size > 0)),
    CONSTRAINT solinker_cloud_resources_charge_check CHECK (((charge)::text = ANY (ARRAY[('reserved'::character varying)::text, ('used'::character varying)::text, ('none'::character varying)::text]))),
    CONSTRAINT solinker_cloud_resources_check CHECK ((((state)::text <> 'ready'::text) OR (((charge)::text = 'used'::text) AND (actual_size = declared_size) AND (sha256 IS NOT NULL)))),
    CONSTRAINT solinker_cloud_resources_check1 CHECK ((((state)::text <> ALL (ARRAY[('deleted'::character varying)::text, ('expired'::character varying)::text])) OR ((charge)::text = 'none'::text))),
    CONSTRAINT solinker_cloud_resources_declared_size_check CHECK ((declared_size > 0)),
    CONSTRAINT solinker_cloud_resources_state_check CHECK (((state)::text = ANY (ARRAY[('reserved'::character varying)::text, ('uploading'::character varying)::text, ('verifying'::character varying)::text, ('ready'::character varying)::text, ('failed'::character varying)::text, ('expired'::character varying)::text, ('deleting'::character varying)::text, ('deleted'::character varying)::text])))
);

CREATE TABLE public.solinker_conversation_drafts (
    conversation_id character varying NOT NULL,
    revision integer NOT NULL,
    draft jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    device_id character varying,
    CONSTRAINT solinker_conversation_drafts_draft_check CHECK ((jsonb_typeof(draft) = 'object'::text)),
    CONSTRAINT solinker_conversation_drafts_revision_check CHECK ((revision > 0))
);

CREATE TABLE public.solinker_step_snippets (
    id character varying NOT NULL,
    owner_id integer NOT NULL,
    name character varying(100) NOT NULL,
    snippet jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_step_snippets_snippet_check CHECK ((jsonb_typeof(snippet) = 'object'::text))
);

CREATE TABLE public.solinker_conversation_messages (
    conversation_id character varying NOT NULL,
    message_id character varying(200) NOT NULL,
    seq bigint NOT NULL,
    role character varying(16) NOT NULL,
    message jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_conversation_messages_message_check CHECK ((jsonb_typeof(message) = 'object'::text)),
    CONSTRAINT solinker_conversation_messages_message_id_check CHECK ((length((message_id)::text) > 0)),
    CONSTRAINT solinker_conversation_messages_role_check CHECK (((role)::text = ANY (ARRAY[('system'::character varying)::text, ('user'::character varying)::text, ('assistant'::character varying)::text]))),
    CONSTRAINT solinker_conversation_messages_seq_check CHECK ((seq > 0))
);

CREATE TABLE public.solinker_credit_ledger (
    id uuid NOT NULL,
    owner_id integer NOT NULL,
    invitation_id uuid NOT NULL,
    reason character varying(32) NOT NULL,
    delta_credits numeric(20,6) NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    reverses_entry_id uuid,
    CONSTRAINT solinker_credit_ledger_reason_check CHECK (((reason)::text = ANY (ARRAY[('invitation_reward'::character varying)::text, ('invitee_bonus'::character varying)::text, ('reversal'::character varying)::text]))),
    CONSTRAINT solinker_credit_ledger_reversal_check CHECK (((((reason)::text = 'reversal'::text) AND (reverses_entry_id IS NOT NULL) AND (delta_credits < (0)::numeric)) OR (((reason)::text <> 'reversal'::text) AND (reverses_entry_id IS NULL) AND (delta_credits > (0)::numeric))))
);

CREATE TABLE public.solinker_dataset_rows (
    run_id character varying NOT NULL,
    dataset character varying(100) NOT NULL,
    seq integer NOT NULL,
    data jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_dataset_rows_data_check CHECK ((jsonb_typeof(data) = 'object'::text)),
    CONSTRAINT solinker_dataset_rows_dataset_check CHECK ((length((dataset)::text) > 0)),
    CONSTRAINT solinker_dataset_rows_seq_check CHECK ((seq >= 0))
);

CREATE TABLE public.solinker_device_connections (
    id uuid NOT NULL,
    device_id character varying NOT NULL,
    connected_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    seen_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

CREATE TABLE public.solinker_device_sessions (
    id uuid NOT NULL,
    owner_id integer NOT NULL,
    session_id character varying NOT NULL,
    token_hash character varying(64) NOT NULL,
    previous_hash character varying(64),
    credentials_hash character varying(64) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    absolute_expires_at timestamp with time zone NOT NULL
);

CREATE TABLE public.solinker_email_preferences (
    user_id integer NOT NULL,
    reminders_opted_out_at timestamp with time zone,
    reminders_suppressed_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

CREATE TABLE public.solinker_desktop_logins (
    id uuid NOT NULL,
    kind character varying(16) NOT NULL,
    owner_id integer,
    source_id uuid,
    challenge character varying(43),
    credentials_hash character varying(64),
    code_hash character varying(64),
    code_expires_at timestamp with time zone,
    approved boolean DEFAULT false NOT NULL,
    session_id character varying,
    device_hash character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT solinker_desktop_logins_kind_check CHECK (((kind)::text = ANY (ARRAY[('registration'::character varying)::text, ('handoff'::character varying)::text, ('google'::character varying)::text])))
);

CREATE TABLE public.solinker_google_logins (
    id uuid NOT NULL,
    desktop_initiated boolean NOT NULL,
    ip_hash character varying(64) NOT NULL,
    launch_hash character varying(64) NOT NULL,
    browser_hash character varying(64),
    state_hash character varying(64),
    oauth_secret text,
    identity jsonb,
    owner_id integer,
    credentials_hash character varying(64),
    invitation_token text,
    status character varying DEFAULT 'pending'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    browser_session_id character varying,
    browser_completed_at timestamp with time zone,
    registration_verified boolean DEFAULT false NOT NULL,
    email_token_hash character varying(64),
    email_proof_email character varying,
    email_verified_at timestamp with time zone,
    email_sent boolean DEFAULT false NOT NULL,
    email_last_sent_at timestamp with time zone,
    CONSTRAINT solinker_google_logins_status_check CHECK (((status)::text = ANY (ARRAY[('pending'::character varying)::text, ('authorizing'::character varying)::text, ('verified'::character varying)::text, ('ready'::character varying)::text, ('cancelled'::character varying)::text])))
);

CREATE TABLE public.solinker_invitation_delivery_attempts (
    id uuid NOT NULL,
    inviter_id integer NOT NULL,
    invitation_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    provider_email_id character varying(128),
    provider_status character varying(16),
    provider_event_at timestamp with time zone,
    delivery_rank smallint DEFAULT 0 NOT NULL,
    CONSTRAINT solinker_invitation_delivery_attempts_delivery_rank_check CHECK (((delivery_rank >= 0) AND (delivery_rank <= 4))),
    CONSTRAINT solinker_invitation_delivery_attempts_provider_status_check CHECK (((provider_status)::text = ANY (ARRAY[('accepted'::character varying)::text, ('delivered'::character varying)::text, ('delayed'::character varying)::text, ('failed'::character varying)::text, ('bounced'::character varying)::text, ('complained'::character varying)::text, ('suppressed'::character varying)::text])))
);

CREATE TABLE public.solinker_invitation_reminders (
    id uuid NOT NULL,
    invitation_id uuid NOT NULL,
    recipient_id integer NOT NULL,
    kind character varying(32) NOT NULL,
    status character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    attempts smallint DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    provider_email_id character varying(128),
    provider_status character varying(16),
    delivery_rank smallint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    sent_at timestamp with time zone,
    CONSTRAINT solinker_invitation_reminders_attempts_check CHECK (((attempts >= 0) AND (attempts <= 10))),
    CONSTRAINT solinker_invitation_reminders_delivery_rank_check CHECK (((delivery_rank >= 0) AND (delivery_rank <= 4))),
    CONSTRAINT solinker_invitation_reminders_kind_check CHECK (((kind)::text ~ '^(activation_d[0-9]{1,2}|reward_credited)$'::text)),
    CONSTRAINT solinker_invitation_reminders_provider_status_check CHECK (((provider_status)::text = ANY (ARRAY[('accepted'::character varying)::text, ('delivered'::character varying)::text, ('delayed'::character varying)::text, ('failed'::character varying)::text, ('bounced'::character varying)::text, ('complained'::character varying)::text, ('suppressed'::character varying)::text]))),
    CONSTRAINT solinker_invitation_reminders_status_check CHECK (((status)::text = ANY (ARRAY[('pending'::character varying)::text, ('sending'::character varying)::text, ('sent'::character varying)::text, ('failed'::character varying)::text, ('skipped'::character varying)::text])))
);

CREATE TABLE public.solinker_invitations (
    id uuid NOT NULL,
    inviter_id integer NOT NULL,
    invited_email character varying(254) NOT NULL,
    invitee_id integer,
    token_hash character varying(64) NOT NULL,
    delivery_status character varying(16) DEFAULT 'failed'::character varying NOT NULL,
    delivery_attempt_id uuid NOT NULL,
    last_attempt_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    sent_at timestamp with time zone,
    registered_at timestamp with time zone,
    rewarded_at timestamp with time zone,
    reward_credits integer NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    email_suppressed boolean DEFAULT false NOT NULL,
    released_at timestamp with time zone,
    invitee_reward_credits integer DEFAULT 0 NOT NULL,
    reward_reversed_at timestamp with time zone,
    reward_deferred_at timestamp with time zone,
    reward_seen_at timestamp with time zone,
    source character varying(8) DEFAULT 'email'::character varying NOT NULL,
    reward_held_at timestamp with time zone,
    reward_hold_reason character varying(32),
    reward_hold_cleared_at timestamp with time zone,
    CONSTRAINT solinker_invitations_check CHECK (((invitee_id IS NULL) OR (invitee_id <> inviter_id))),
    CONSTRAINT solinker_invitations_check1 CHECK (((invitee_id IS NULL) = (registered_at IS NULL))),
    CONSTRAINT solinker_invitations_check2 CHECK (((rewarded_at IS NULL) OR (invitee_id IS NOT NULL))),
    CONSTRAINT solinker_invitations_delivery_status_check CHECK (((delivery_status)::text = ANY (ARRAY[('sending'::character varying)::text, ('sent'::character varying)::text, ('failed'::character varying)::text]))),
    CONSTRAINT solinker_invitations_hold_reason_check CHECK (((reward_held_at IS NULL) = (reward_hold_reason IS NULL))),
    CONSTRAINT solinker_invitations_invited_email_check CHECK (((invited_email)::text = lower(btrim((invited_email)::text)))),
    CONSTRAINT solinker_invitations_invitee_reward_credits_check CHECK ((invitee_reward_credits >= 0)),
    CONSTRAINT solinker_invitations_link_bound_check CHECK ((((source)::text = 'email'::text) OR (invitee_id IS NOT NULL))),
    CONSTRAINT solinker_invitations_released_unregistered_check CHECK (((released_at IS NULL) OR (invitee_id IS NULL))),
    CONSTRAINT solinker_invitations_reward_credits_check CHECK ((reward_credits > 0)),
    CONSTRAINT solinker_invitations_reward_hold_reason_check CHECK (((reward_hold_reason)::text = ANY (ARRAY[('shared_device'::character varying)::text, ('repeated_device'::character varying)::text]))),
    CONSTRAINT solinker_invitations_source_check CHECK (((source)::text = ANY (ARRAY[('email'::character varying)::text, ('link'::character varying)::text])))
);

CREATE TABLE public.solinker_model_admission_leases (
    id uuid NOT NULL,
    principal_kind character varying(16) NOT NULL,
    principal_id integer NOT NULL,
    purpose character varying(16) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    hard_deadline_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_model_admission_leases_check CHECK ((expires_at <= hard_deadline_at)),
    CONSTRAINT solinker_model_admission_leases_principal_id_check CHECK ((principal_id > 0)),
    CONSTRAINT solinker_model_admission_leases_principal_kind_check CHECK (((principal_kind)::text = ANY (ARRAY[('user'::character varying)::text, ('admin'::character varying)::text]))),
    CONSTRAINT solinker_model_admission_leases_purpose_check CHECK (((purpose)::text = ANY (ARRAY[('turn'::character varying)::text, ('heal'::character varying)::text, ('ai_step'::character varying)::text, ('title'::character varying)::text, ('analyze'::character varying)::text, ('admin_probe'::character varying)::text])))
);

CREATE TABLE public.solinker_model_admission_windows (
    principal_kind character varying(16) NOT NULL,
    principal_id integer NOT NULL,
    purpose character varying(16) NOT NULL,
    window_started_at timestamp with time zone NOT NULL,
    request_count integer NOT NULL,
    CONSTRAINT solinker_model_admission_windows_principal_id_check CHECK ((principal_id > 0)),
    CONSTRAINT solinker_model_admission_windows_principal_kind_check CHECK (((principal_kind)::text = ANY (ARRAY[('user'::character varying)::text, ('admin'::character varying)::text]))),
    CONSTRAINT solinker_model_admission_windows_purpose_check CHECK (((purpose)::text = ANY (ARRAY[('turn'::character varying)::text, ('heal'::character varying)::text, ('ai_step'::character varying)::text, ('title'::character varying)::text, ('analyze'::character varying)::text, ('admin_probe'::character varying)::text]))),
    CONSTRAINT solinker_model_admission_windows_request_count_check CHECK ((request_count >= 0))
);

CREATE TABLE public.solinker_payment_orders (
    id uuid NOT NULL,
    order_no character varying(32) NOT NULL,
    owner_id integer NOT NULL,
    kind character varying(16) NOT NULL,
    method character varying(8) NOT NULL,
    status character varying(8) DEFAULT 'pending'::character varying NOT NULL,
    title character varying(200) NOT NULL,
    amount_cents integer NOT NULL,
    currency character varying(3) DEFAULT 'CNY'::character varying NOT NULL,
    app_id text NOT NULL,
    merchant_id text NOT NULL,
    idempotency_key character varying(100) NOT NULL,
    request jsonb NOT NULL,
    frozen_config jsonb NOT NULL,
    code_url text,
    provider_transaction_id text,
    subscription_id uuid,
    expires_at timestamp with time zone NOT NULL,
    paid_at timestamp with time zone,
    fulfilled_at timestamp with time zone,
    last_query_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_payment_orders_amount_cents_check CHECK (((amount_cents > 0) AND (amount_cents <= 99999999))),
    CONSTRAINT solinker_payment_orders_check CHECK ((((status)::text = 'paid'::text) = ((paid_at IS NOT NULL) AND (provider_transaction_id IS NOT NULL) AND (fulfilled_at IS NOT NULL)))),
    CONSTRAINT solinker_payment_orders_check1 CHECK (((subscription_id IS NOT NULL) = (((kind)::text = 'subscription'::text) AND ((status)::text = 'paid'::text)))),
    CONSTRAINT solinker_payment_orders_currency_check CHECK (((currency)::text = 'CNY'::text)),
    CONSTRAINT solinker_payment_orders_kind_check CHECK (((kind)::text = ANY (ARRAY[('topup'::character varying)::text, ('subscription'::character varying)::text]))),
    CONSTRAINT solinker_payment_orders_method_check CHECK (((method)::text = ANY (ARRAY[('alipay'::character varying)::text, ('wechat'::character varying)::text]))),
    CONSTRAINT solinker_payment_orders_status_check CHECK (((status)::text = ANY (ARRAY[('pending'::character varying)::text, ('paid'::character varying)::text, ('closed'::character varying)::text])))
);

CREATE TABLE public.solinker_referral_codes (
    owner_id integer NOT NULL,
    code character varying(16) NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_referral_codes_code_check CHECK (((code)::text ~ '^[a-hjkmnp-z2-9]{8}$'::text))
);

CREATE TABLE public.solinker_registration_limits (
    ip_hash character varying(64) NOT NULL,
    attempts bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_registration_attempt_count CHECK ((cardinality(attempts) <= 10)),
    CONSTRAINT solinker_registration_limits_ip_hash_check CHECK (((ip_hash)::text ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.solinker_registration_verifications (
    user_id integer NOT NULL,
    token_hash character varying(64) NOT NULL,
    token_expires_at timestamp with time zone NOT NULL,
    pending_hash character varying(64) NOT NULL,
    pending_expires_at timestamp with time zone NOT NULL,
    credentials_hash character varying(64) NOT NULL,
    attempt_id uuid NOT NULL,
    email_sent boolean DEFAULT false NOT NULL,
    last_attempt_at timestamp with time zone NOT NULL,
    send_attempts bigint[] NOT NULL,
    activated_at timestamp with time zone,
    activation_session_id character varying
);

CREATE TABLE public.solinker_run_events (
    run_id character varying NOT NULL,
    seq integer NOT NULL,
    at timestamp with time zone NOT NULL,
    type character varying(32) NOT NULL,
    step_id character varying(32),
    data jsonb,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_run_events_data_check CHECK (((data IS NULL) OR (jsonb_typeof(data) = 'object'::text))),
    CONSTRAINT solinker_run_events_seq_check CHECK ((seq >= 0)),
    CONSTRAINT solinker_run_events_type_check CHECK (((type)::text = ANY (ARRAY[('step_start'::character varying)::text, ('step_done'::character varying)::text, ('healed'::character varying)::text, ('handler'::character varying)::text, ('failure'::character varying)::text, ('repair'::character varying)::text, ('pause'::character varying)::text, ('resume'::character varying)::text, ('log'::character varying)::text])))
);

CREATE TABLE public.solinker_schema (
    id integer NOT NULL,
    version character varying(80) NOT NULL,
    initialized_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_schema_id_check CHECK ((id = 1))
);

CREATE TABLE public.solinker_subscription_commands (
    id uuid NOT NULL,
    subscription_id uuid NOT NULL,
    actor_admin_id integer NOT NULL,
    kind character varying(16) NOT NULL,
    idempotency_key text NOT NULL,
    request jsonb NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_subscription_commands_kind_check CHECK (((kind)::text = ANY (ARRAY[('create'::character varying)::text, ('renew'::character varying)::text, ('renewal'::character varying)::text])))
);

CREATE TABLE public.solinker_subscription_periods (
    id uuid NOT NULL,
    subscription_id uuid NOT NULL,
    term_id uuid NOT NULL,
    owner_id integer NOT NULL,
    ordinal integer NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    credits numeric(48,6) NOT NULL,
    state character varying(16) DEFAULT 'scheduled'::character varying NOT NULL,
    granted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_subscription_periods_check CHECK ((ends_at > starts_at)),
    CONSTRAINT solinker_subscription_periods_check1 CHECK ((expires_at >= ends_at)),
    CONSTRAINT solinker_subscription_periods_check2 CHECK ((((state)::text = 'granted'::text) = (granted_at IS NOT NULL))),
    CONSTRAINT solinker_subscription_periods_credits_check CHECK ((credits > (0)::numeric)),
    CONSTRAINT solinker_subscription_periods_ordinal_check CHECK ((ordinal >= 0)),
    CONSTRAINT solinker_subscription_periods_state_check CHECK (((state)::text = ANY (ARRAY[('scheduled'::character varying)::text, ('granted'::character varying)::text, ('missed'::character varying)::text])))
);

CREATE TABLE public.solinker_subscription_terms (
    id uuid NOT NULL,
    subscription_id uuid NOT NULL,
    owner_id integer NOT NULL,
    ordinal integer NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    config jsonb NOT NULL,
    source character varying(8) NOT NULL,
    actor_admin_id integer,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    payment_order_id uuid,
    CONSTRAINT solinker_subscription_terms_check CHECK ((ends_at > starts_at)),
    CONSTRAINT solinker_subscription_terms_config_check CHECK ((public.solinker_subscription_config_valid(config) IS TRUE)),
    CONSTRAINT solinker_subscription_terms_ordinal_check CHECK ((ordinal >= 0)),
    CONSTRAINT solinker_subscription_terms_source_check CHECK (((((source)::text = 'manual'::text) AND (actor_admin_id IS NOT NULL) AND (payment_order_id IS NULL)) OR (((source)::text = 'auto'::text) AND (actor_admin_id IS NULL) AND (payment_order_id IS NULL)) OR (((source)::text = 'payment'::text) AND (actor_admin_id IS NULL) AND (payment_order_id IS NOT NULL))))
);

CREATE TABLE public.solinker_subscriptions (
    id uuid NOT NULL,
    owner_id integer NOT NULL,
    mode character varying(8) DEFAULT 'shadow'::character varying NOT NULL,
    plan_version_id integer NOT NULL,
    plan_code text NOT NULL,
    plan_name text NOT NULL,
    plan_revision integer NOT NULL,
    frozen_config jsonb NOT NULL,
    status character varying(16) NOT NULL,
    auto_renew boolean DEFAULT false NOT NULL,
    cancel_at_end boolean DEFAULT false NOT NULL,
    anchor_at timestamp with time zone NOT NULL,
    coverage_end_at timestamp with time zone NOT NULL,
    created_by_admin_id integer,
    plan_settled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_subscriptions_check CHECK ((coverage_end_at > anchor_at)),
    CONSTRAINT solinker_subscriptions_check1 CHECK ((NOT (auto_renew AND cancel_at_end))),
    CONSTRAINT solinker_subscriptions_creator_check CHECK (((((mode)::text = 'shadow'::text) AND (created_by_admin_id IS NOT NULL)) OR (((mode)::text = 'actual'::text) AND (created_by_admin_id IS NULL) AND (NOT auto_renew)))),
    CONSTRAINT solinker_subscriptions_frozen_config_check CHECK ((public.solinker_subscription_config_valid(frozen_config) IS TRUE)),
    CONSTRAINT solinker_subscriptions_mode_check CHECK (((mode)::text = ANY (ARRAY[('shadow'::character varying)::text, ('actual'::character varying)::text]))),
    CONSTRAINT solinker_subscriptions_status_check CHECK (((status)::text = ANY (ARRAY[('scheduled'::character varying)::text, ('active'::character varying)::text, ('expired'::character varying)::text, ('canceled'::character varying)::text])))
);

CREATE TABLE public.solinker_task_webhooks (
    task_id character varying NOT NULL,
    token_hash character(64) NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_task_webhooks_token_hash_check CHECK ((token_hash ~ '^[a-f0-9]{64}$'::text))
);

CREATE TABLE public.solinker_usage_recovery (
    usage_id uuid NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    terminal boolean DEFAULT false NOT NULL,
    fact jsonb NOT NULL,
    applied_revision bigint DEFAULT 0 NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    last_error_code character varying(100),
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    applied_at timestamp with time zone,
    CONSTRAINT solinker_usage_recovery_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT solinker_usage_recovery_check CHECK (((applied_revision >= 0) AND (applied_revision <= revision))),
    CONSTRAINT solinker_usage_recovery_fact_check CHECK ((jsonb_typeof(fact) = 'object'::text)),
    CONSTRAINT solinker_usage_recovery_revision_check CHECK ((revision > 0))
);

CREATE TABLE public.solinker_usage_shadow_pricing (
    usage_id uuid NOT NULL,
    snapshot jsonb NOT NULL,
    sales_snapshot jsonb,
    procurement_cost numeric(48,18),
    shadow_credits numeric(48,6),
    procurement_state character varying DEFAULT 'unknown'::character varying NOT NULL,
    sales_state character varying DEFAULT 'unknown'::character varying NOT NULL,
    procurement_unknown_reason character varying,
    sales_unknown_reason character varying,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    settled_at timestamp with time zone,
    CONSTRAINT solinker_usage_shadow_pricing_check CHECK ((((sales_state)::text = 'unknown'::text) = (shadow_credits IS NULL))),
    CONSTRAINT solinker_usage_shadow_pricing_check1 CHECK ((((procurement_state)::text = 'unknown'::text) = (procurement_cost IS NULL))),
    CONSTRAINT solinker_usage_shadow_pricing_procurement_cost_check CHECK ((procurement_cost >= (0)::numeric)),
    CONSTRAINT solinker_usage_shadow_pricing_procurement_state_check CHECK (((procurement_state)::text = ANY (ARRAY[('estimated'::character varying)::text, ('free'::character varying)::text, ('unknown'::character varying)::text]))),
    CONSTRAINT solinker_usage_shadow_pricing_sales_state_check CHECK (((sales_state)::text = ANY (ARRAY[('estimated'::character varying)::text, ('free'::character varying)::text, ('unknown'::character varying)::text]))),
    CONSTRAINT solinker_usage_shadow_pricing_shadow_credits_check CHECK ((shadow_credits >= (0)::numeric)),
    CONSTRAINT solinker_usage_shadow_pricing_snapshot_check CHECK ((jsonb_typeof(snapshot) = 'object'::text))
);

CREATE TABLE public.solinker_free_grants (
    owner_id integer NOT NULL,
    period_key character(7) NOT NULL,
    machine_key character(64) NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_free_grants_period_key_check CHECK ((period_key ~ '^[0-9]{4}-[0-9]{2}$'::text))
);

CREATE TABLE public.solinker_user_devices (
    user_id integer NOT NULL,
    installation_key character(64) NOT NULL,
    machine_key character(64),
    first_seen_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

CREATE TABLE public.solinker_wallet_accounts (
    id uuid NOT NULL,
    owner_id integer NOT NULL,
    mode character varying(8) NOT NULL,
    debt_credits numeric(48,6) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_wallet_accounts_debt_credits_check CHECK ((debt_credits >= (0)::numeric)),
    CONSTRAINT solinker_wallet_accounts_mode_check CHECK (((mode)::text = ANY (ARRAY[('actual'::character varying)::text, ('shadow'::character varying)::text])))
);

CREATE TABLE public.solinker_wallet_allocations (
    reservation_id uuid NOT NULL,
    lot_id uuid NOT NULL,
    account_id uuid NOT NULL,
    reserved_credits numeric(48,6) NOT NULL,
    settled_credits numeric(48,6) DEFAULT 0 NOT NULL,
    refunded_credits numeric(48,6) DEFAULT 0 NOT NULL,
    CONSTRAINT solinker_wallet_allocations_check CHECK (((refunded_credits >= (0)::numeric) AND (refunded_credits <= settled_credits))),
    CONSTRAINT solinker_wallet_allocations_reserved_credits_check CHECK ((reserved_credits >= (0)::numeric)),
    CONSTRAINT solinker_wallet_allocations_settled_credits_check CHECK ((settled_credits >= (0)::numeric))
);

CREATE TABLE public.solinker_wallet_events (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    lot_id uuid,
    reservation_id uuid,
    legacy_entry_id uuid,
    kind character varying(16) NOT NULL,
    delta_credits numeric(48,6) DEFAULT 0 NOT NULL,
    reserved_delta numeric(48,6) DEFAULT 0 NOT NULL,
    debt_delta numeric(48,6) DEFAULT 0 NOT NULL,
    idempotency_key text NOT NULL,
    reason character varying(100),
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_wallet_events_kind_check CHECK (((kind)::text = ANY (ARRAY[('grant'::character varying)::text, ('reversal'::character varying)::text, ('reserve'::character varying)::text, ('release'::character varying)::text, ('settle'::character varying)::text, ('refund'::character varying)::text, ('expire'::character varying)::text])))
);

CREATE TABLE public.solinker_wallet_lots (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    source_key text NOT NULL,
    legacy_entry_id uuid,
    granted_credits numeric(48,6) NOT NULL,
    remaining_credits numeric(48,6) NOT NULL,
    reserved_credits numeric(48,6) DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    subscription_period_id uuid,
    CONSTRAINT solinker_wallet_lots_check CHECK (((reserved_credits >= (0)::numeric) AND (reserved_credits <= remaining_credits))),
    CONSTRAINT solinker_wallet_lots_check1 CHECK ((remaining_credits <= granted_credits)),
    CONSTRAINT solinker_wallet_lots_granted_credits_check CHECK ((granted_credits > (0)::numeric)),
    CONSTRAINT solinker_wallet_lots_remaining_credits_check CHECK ((remaining_credits >= (0)::numeric))
);

CREATE TABLE public.solinker_wallet_refunds (
    id uuid NOT NULL,
    reservation_id uuid NOT NULL,
    idempotency_key text NOT NULL,
    credits numeric(48,6) NOT NULL,
    reason character varying(100) NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_wallet_refunds_credits_check CHECK ((credits > (0)::numeric))
);

CREATE TABLE public.solinker_wallet_reservations (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    usage_id uuid NOT NULL,
    quote jsonb NOT NULL,
    requested_credits numeric(48,6) NOT NULL,
    reserved_credits numeric(48,6) NOT NULL,
    settled_credits numeric(48,6) DEFAULT 0 NOT NULL,
    refunded_credits numeric(48,6) DEFAULT 0 NOT NULL,
    unfunded_credits numeric(48,6) DEFAULT 0 NOT NULL,
    status character varying(32) NOT NULL,
    deadline_at timestamp with time zone NOT NULL,
    reason character varying(100),
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    settled_at timestamp with time zone,
    CONSTRAINT solinker_wallet_reservations_check CHECK (((refunded_credits >= (0)::numeric) AND (refunded_credits <= settled_credits))),
    CONSTRAINT solinker_wallet_reservations_check1 CHECK ((reserved_credits <= requested_credits)),
    CONSTRAINT solinker_wallet_reservations_check2 CHECK ((settled_credits <= requested_credits)),
    CONSTRAINT solinker_wallet_reservations_quote_check CHECK ((jsonb_typeof(quote) = 'object'::text)),
    CONSTRAINT solinker_wallet_reservations_requested_credits_check CHECK ((requested_credits >= (0)::numeric)),
    CONSTRAINT solinker_wallet_reservations_reserved_credits_check CHECK ((reserved_credits >= (0)::numeric)),
    CONSTRAINT solinker_wallet_reservations_settled_credits_check CHECK ((settled_credits >= (0)::numeric)),
    CONSTRAINT solinker_wallet_reservations_status_check CHECK (((status)::text = ANY (ARRAY[('reserved'::character varying)::text, ('insufficient'::character varying)::text, ('unpriced'::character varying)::text, ('pending_reconciliation'::character varying)::text, ('settled'::character varying)::text, ('released'::character varying)::text, ('over_limit'::character varying)::text]))),
    CONSTRAINT solinker_wallet_reservations_unfunded_credits_check CHECK ((unfunded_credits >= (0)::numeric))
);

CREATE TABLE public.solinker_webhook_deliveries (
    id uuid NOT NULL,
    task_id character varying NOT NULL,
    device_id character varying NOT NULL,
    body jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    delivered_at timestamp with time zone
);

CREATE TABLE public.solinker_webhook_rate_limits (
    key character varying(100) NOT NULL,
    window_started_at timestamp with time zone NOT NULL,
    request_count integer NOT NULL,
    CONSTRAINT solinker_webhook_rate_limits_request_count_check CHECK ((request_count >= 0))
);

CREATE TABLE public.subscription_plan_versions (
    id integer NOT NULL,
    name character varying NOT NULL,
    plan_id integer NOT NULL,
    revision numeric NOT NULL,
    published boolean DEFAULT false NOT NULL,
    config jsonb NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT subscription_plan_versions_config_check CHECK ((public.solinker_subscription_config_valid(config) IS TRUE)),
    CONSTRAINT subscription_plan_versions_revision_check CHECK (((revision >= (1)::numeric) AND (revision = trunc(revision))))
);

CREATE SEQUENCE public.subscription_plan_versions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.subscription_plan_versions_id_seq OWNED BY public.subscription_plan_versions.id;

CREATE TABLE public.subscription_plans (
    id integer NOT NULL,
    name character varying NOT NULL,
    code character varying NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    active_version_id integer,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.subscription_plans_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.subscription_plans_id_seq OWNED BY public.subscription_plans.id;

CREATE TABLE public.tasks (
    id character varying NOT NULL,
    owner_id integer NOT NULL,
    name character varying NOT NULL,
    script_id character varying NOT NULL,
    device_id character varying NOT NULL,
    version_policy jsonb NOT NULL,
    browser_profile_id character varying NOT NULL,
    params jsonb NOT NULL,
    triggers jsonb NOT NULL,
    outputs jsonb NOT NULL,
    on_unrecoverable public.enum_tasks_on_unrecoverable NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    plan_paused boolean DEFAULT false NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.topup_products (
    id integer NOT NULL,
    name character varying NOT NULL,
    code character varying NOT NULL,
    enabled boolean DEFAULT false,
    config jsonb NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT topup_products_config_check CHECK (((jsonb_typeof(config) = 'object'::text) AND (jsonb_typeof((config -> 'priceCny'::text)) = 'string'::text) AND ((config ->> 'priceCny'::text) ~ '^(0|[1-9][0-9]{0,5})[.][0-9]{2}$'::text) AND (((config ->> 'priceCny'::text))::numeric > (0)::numeric) AND (jsonb_typeof((config -> 'credits'::text)) = 'string'::text) AND ((config ->> 'credits'::text) ~ '^(0|[1-9][0-9]{0,41})[.][0-9]{6}$'::text) AND (((config ->> 'credits'::text))::numeric > (0)::numeric) AND ((((config -> 'validDays'::text) = 'null'::jsonb) OR ((jsonb_typeof((config -> 'validDays'::text)) = 'number'::text) AND ((((config ->> 'validDays'::text))::numeric >= (1)::numeric) AND (((config ->> 'validDays'::text))::numeric <= (3650)::numeric)) AND (((config ->> 'validDays'::text))::numeric = trunc(((config ->> 'validDays'::text))::numeric)))) IS TRUE)))
);

CREATE SEQUENCE public.topup_products_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.topup_products_id_seq OWNED BY public.topup_products.id;

CREATE TABLE public.users (
    id integer NOT NULL,
    name character varying NOT NULL,
    preferences_send_shortcut public.enum_users_preferences_send_shortcut DEFAULT 'enter'::public.enum_users_preferences_send_shortcut NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    email character varying NOT NULL,
    reset_password_token character varying,
    reset_password_expiration timestamp(3) with time zone,
    salt character varying,
    hash character varying,
    login_attempts numeric DEFAULT 0,
    lock_until timestamp(3) with time zone,
    email_verified boolean DEFAULT false NOT NULL,
    google_sub character varying(255),
    google_email character varying,
    google_linked_at timestamp with time zone,
    has_local_password boolean DEFAULT true NOT NULL
);

CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;

CREATE TABLE public.users_sessions (
    _order integer NOT NULL,
    _parent_id integer NOT NULL,
    id character varying NOT NULL,
    created_at timestamp(3) with time zone,
    expires_at timestamp(3) with time zone NOT NULL
);

CREATE TABLE public.workspace_memberships (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    user_id integer NOT NULL,
    role public.enum_workspace_memberships_role DEFAULT 'owner'::public.enum_workspace_memberships_role NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.workspace_memberships_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.workspace_memberships_id_seq OWNED BY public.workspace_memberships.id;

CREATE TABLE public.workspaces (
    id integer NOT NULL,
    name character varying NOT NULL,
    type public.enum_workspaces_type DEFAULT 'personal'::public.enum_workspaces_type NOT NULL,
    owner_id integer NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.workspaces_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.workspaces_id_seq OWNED BY public.workspaces.id;

ALTER TABLE ONLY public.admin_users ALTER COLUMN id SET DEFAULT nextval('public.admin_users_id_seq'::regclass);

ALTER TABLE ONLY public.ai_models ALTER COLUMN id SET DEFAULT nextval('public.ai_models_id_seq'::regclass);

ALTER TABLE ONLY public.model_policy ALTER COLUMN id SET DEFAULT nextval('public.model_policy_id_seq'::regclass);

ALTER TABLE ONLY public.payload_kv ALTER COLUMN id SET DEFAULT nextval('public.payload_kv_id_seq'::regclass);

ALTER TABLE ONLY public.payload_locked_documents ALTER COLUMN id SET DEFAULT nextval('public.payload_locked_documents_id_seq'::regclass);

ALTER TABLE ONLY public.payload_locked_documents_rels ALTER COLUMN id SET DEFAULT nextval('public.payload_locked_documents_rels_id_seq'::regclass);

ALTER TABLE ONLY public.payload_migrations ALTER COLUMN id SET DEFAULT nextval('public.payload_migrations_id_seq'::regclass);

ALTER TABLE ONLY public.payload_preferences ALTER COLUMN id SET DEFAULT nextval('public.payload_preferences_id_seq'::regclass);

ALTER TABLE ONLY public.payload_preferences_rels ALTER COLUMN id SET DEFAULT nextval('public.payload_preferences_rels_id_seq'::regclass);

ALTER TABLE ONLY public.payment_settings ALTER COLUMN id SET DEFAULT nextval('public.payment_settings_id_seq'::regclass);

ALTER TABLE ONLY public.pricing_policies ALTER COLUMN id SET DEFAULT nextval('public.pricing_policies_id_seq'::regclass);

ALTER TABLE ONLY public.pricing_policy_versions ALTER COLUMN id SET DEFAULT nextval('public.pricing_policy_versions_id_seq'::regclass);

ALTER TABLE ONLY public.subscription_plan_versions ALTER COLUMN id SET DEFAULT nextval('public.subscription_plan_versions_id_seq'::regclass);

ALTER TABLE ONLY public.subscription_plans ALTER COLUMN id SET DEFAULT nextval('public.subscription_plans_id_seq'::regclass);

ALTER TABLE ONLY public.topup_products ALTER COLUMN id SET DEFAULT nextval('public.topup_products_id_seq'::regclass);

ALTER TABLE ONLY public.browser_kernels ALTER COLUMN id SET DEFAULT nextval('public.browser_kernels_id_seq'::regclass);

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);

ALTER TABLE ONLY public.workspace_memberships ALTER COLUMN id SET DEFAULT nextval('public.workspace_memberships_id_seq'::regclass);

ALTER TABLE ONLY public.workspaces ALTER COLUMN id SET DEFAULT nextval('public.workspaces_id_seq'::regclass);

ALTER TABLE ONLY public.admin_users
    ADD CONSTRAINT admin_users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.admin_users_sessions
    ADD CONSTRAINT admin_users_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ai_models
    ADD CONSTRAINT ai_models_code_key UNIQUE (code);

ALTER TABLE ONLY public.ai_models
    ADD CONSTRAINT ai_models_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.market_scripts
    ADD CONSTRAINT market_scripts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.browser_kernels
    ADD CONSTRAINT browser_kernels_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.model_policy
    ADD CONSTRAINT model_policy_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payload_kv
    ADD CONSTRAINT payload_kv_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payload_locked_documents
    ADD CONSTRAINT payload_locked_documents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payload_migrations
    ADD CONSTRAINT payload_migrations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payload_preferences
    ADD CONSTRAINT payload_preferences_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payload_preferences_rels
    ADD CONSTRAINT payload_preferences_rels_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payment_settings
    ADD CONSTRAINT payment_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pricing_policies
    ADD CONSTRAINT pricing_policies_code_key UNIQUE (code);

ALTER TABLE ONLY public.pricing_policies
    ADD CONSTRAINT pricing_policies_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pricing_policy_versions
    ADD CONSTRAINT pricing_policy_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pricing_policy_versions
    ADD CONSTRAINT pricing_policy_versions_policy_id_revision_key UNIQUE (policy_id, revision);

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.script_versions
    ADD CONSTRAINT script_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.scripts
    ADD CONSTRAINT scripts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_api_usage_requests
    ADD CONSTRAINT solinker_api_usage_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_cloud_quotas
    ADD CONSTRAINT solinker_cloud_quotas_pkey PRIMARY KEY (owner_id);

ALTER TABLE ONLY public.solinker_cloud_resources
    ADD CONSTRAINT solinker_cloud_resources_object_key_key UNIQUE (object_key);

ALTER TABLE ONLY public.solinker_cloud_resources
    ADD CONSTRAINT solinker_cloud_resources_owner_id_request_id_key UNIQUE (owner_id, request_id);

ALTER TABLE ONLY public.solinker_cloud_resources
    ADD CONSTRAINT solinker_cloud_resources_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_conversation_messages
    ADD CONSTRAINT solinker_conversation_messages_conversation_id_seq_key UNIQUE (conversation_id, seq);

ALTER TABLE ONLY public.solinker_conversation_messages
    ADD CONSTRAINT solinker_conversation_messages_pkey PRIMARY KEY (conversation_id, message_id);

ALTER TABLE ONLY public.solinker_credit_ledger
    ADD CONSTRAINT solinker_credit_ledger_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_credit_ledger
    ADD CONSTRAINT solinker_credit_ledger_reverses_entry_id_key UNIQUE (reverses_entry_id);

ALTER TABLE ONLY public.solinker_dataset_rows
    ADD CONSTRAINT solinker_dataset_rows_pkey PRIMARY KEY (run_id, dataset, seq);

ALTER TABLE ONLY public.solinker_device_connections
    ADD CONSTRAINT solinker_device_connections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_device_sessions
    ADD CONSTRAINT solinker_device_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_device_sessions
    ADD CONSTRAINT solinker_device_sessions_session_id_key UNIQUE (session_id);

ALTER TABLE ONLY public.solinker_email_preferences
    ADD CONSTRAINT solinker_email_preferences_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.solinker_desktop_logins
    ADD CONSTRAINT solinker_desktop_logins_challenge_key UNIQUE (challenge);

ALTER TABLE ONLY public.solinker_desktop_logins
    ADD CONSTRAINT solinker_desktop_logins_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_desktop_logins
    ADD CONSTRAINT solinker_desktop_logins_source_id_key UNIQUE (source_id);

ALTER TABLE ONLY public.solinker_google_logins
    ADD CONSTRAINT solinker_google_logins_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_google_logins
    ADD CONSTRAINT solinker_google_logins_state_hash_key UNIQUE (state_hash);

ALTER TABLE ONLY public.solinker_invitation_delivery_attempts
    ADD CONSTRAINT solinker_invitation_delivery_attempts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_invitation_delivery_attempts
    ADD CONSTRAINT solinker_invitation_delivery_attempts_provider_email_id_key UNIQUE (provider_email_id);

ALTER TABLE ONLY public.solinker_invitation_reminders
    ADD CONSTRAINT solinker_invitation_reminders_invitation_id_kind_key UNIQUE (invitation_id, kind);

ALTER TABLE ONLY public.solinker_invitation_reminders
    ADD CONSTRAINT solinker_invitation_reminders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_invitation_reminders
    ADD CONSTRAINT solinker_invitation_reminders_provider_email_id_key UNIQUE (provider_email_id);

ALTER TABLE ONLY public.solinker_invitations
    ADD CONSTRAINT solinker_invitations_invitee_id_key UNIQUE (invitee_id);

ALTER TABLE ONLY public.solinker_invitations
    ADD CONSTRAINT solinker_invitations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_invitations
    ADD CONSTRAINT solinker_invitations_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY public.solinker_model_admission_leases
    ADD CONSTRAINT solinker_model_admission_leases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_model_admission_windows
    ADD CONSTRAINT solinker_model_admission_windows_pkey PRIMARY KEY (principal_kind, principal_id, purpose);

ALTER TABLE ONLY public.solinker_payment_orders
    ADD CONSTRAINT solinker_payment_orders_method_merchant_id_provider_transac_key UNIQUE (method, merchant_id, provider_transaction_id);

ALTER TABLE ONLY public.solinker_payment_orders
    ADD CONSTRAINT solinker_payment_orders_order_no_key UNIQUE (order_no);

ALTER TABLE ONLY public.solinker_payment_orders
    ADD CONSTRAINT solinker_payment_orders_owner_id_idempotency_key_key UNIQUE (owner_id, idempotency_key);

ALTER TABLE ONLY public.solinker_payment_orders
    ADD CONSTRAINT solinker_payment_orders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_referral_codes
    ADD CONSTRAINT solinker_referral_codes_code_key UNIQUE (code);

ALTER TABLE ONLY public.solinker_referral_codes
    ADD CONSTRAINT solinker_referral_codes_pkey PRIMARY KEY (owner_id);

ALTER TABLE ONLY public.solinker_registration_limits
    ADD CONSTRAINT solinker_registration_limits_pkey PRIMARY KEY (ip_hash);

ALTER TABLE ONLY public.solinker_registration_verifications
    ADD CONSTRAINT solinker_registration_verifications_pending_hash_key UNIQUE (pending_hash);

ALTER TABLE ONLY public.solinker_registration_verifications
    ADD CONSTRAINT solinker_registration_verifications_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.solinker_registration_verifications
    ADD CONSTRAINT solinker_registration_verifications_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY public.solinker_run_events
    ADD CONSTRAINT solinker_run_events_pkey PRIMARY KEY (run_id, seq);

ALTER TABLE ONLY public.solinker_schema
    ADD CONSTRAINT solinker_schema_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_free_grants
    ADD CONSTRAINT solinker_free_grants_pkey PRIMARY KEY (owner_id, period_key);

ALTER TABLE ONLY public.solinker_free_grants
    ADD CONSTRAINT solinker_free_grants_machine_key_period_key_key UNIQUE (machine_key, period_key);

ALTER TABLE ONLY public.solinker_subscription_commands
    ADD CONSTRAINT solinker_subscription_command_actor_admin_id_idempotency_ke_key UNIQUE (actor_admin_id, idempotency_key);

ALTER TABLE ONLY public.solinker_subscription_commands
    ADD CONSTRAINT solinker_subscription_commands_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_subscription_periods
    ADD CONSTRAINT solinker_subscription_periods_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_subscription_periods
    ADD CONSTRAINT solinker_subscription_periods_term_id_ordinal_key UNIQUE (term_id, ordinal);

ALTER TABLE ONLY public.solinker_subscription_terms
    ADD CONSTRAINT solinker_subscription_terms_id_subscription_id_owner_id_key UNIQUE (id, subscription_id, owner_id);

ALTER TABLE ONLY public.solinker_subscription_terms
    ADD CONSTRAINT solinker_subscription_terms_payment_order_id_key UNIQUE (payment_order_id);

ALTER TABLE ONLY public.solinker_subscription_terms
    ADD CONSTRAINT solinker_subscription_terms_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_subscription_terms
    ADD CONSTRAINT solinker_subscription_terms_subscription_id_ordinal_key UNIQUE (subscription_id, ordinal);

ALTER TABLE ONLY public.solinker_subscriptions
    ADD CONSTRAINT solinker_subscriptions_id_owner_id_key UNIQUE (id, owner_id);

ALTER TABLE ONLY public.solinker_subscriptions
    ADD CONSTRAINT solinker_subscriptions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_task_webhooks
    ADD CONSTRAINT solinker_task_webhooks_pkey PRIMARY KEY (task_id);

ALTER TABLE ONLY public.solinker_task_webhooks
    ADD CONSTRAINT solinker_task_webhooks_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY public.solinker_usage_recovery
    ADD CONSTRAINT solinker_usage_recovery_pkey PRIMARY KEY (usage_id);

ALTER TABLE ONLY public.solinker_usage_shadow_pricing
    ADD CONSTRAINT solinker_usage_shadow_pricing_pkey PRIMARY KEY (usage_id);

ALTER TABLE ONLY public.solinker_user_devices
    ADD CONSTRAINT solinker_user_devices_pkey PRIMARY KEY (user_id, installation_key);

ALTER TABLE ONLY public.solinker_wallet_accounts
    ADD CONSTRAINT solinker_wallet_accounts_owner_id_mode_key UNIQUE (owner_id, mode);

ALTER TABLE ONLY public.solinker_wallet_accounts
    ADD CONSTRAINT solinker_wallet_accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_wallet_allocations
    ADD CONSTRAINT solinker_wallet_allocations_pkey PRIMARY KEY (reservation_id, lot_id);

ALTER TABLE ONLY public.solinker_wallet_events
    ADD CONSTRAINT solinker_wallet_events_account_id_idempotency_key_key UNIQUE (account_id, idempotency_key);

ALTER TABLE ONLY public.solinker_wallet_events
    ADD CONSTRAINT solinker_wallet_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_wallet_lots
    ADD CONSTRAINT solinker_wallet_lots_account_id_source_key_key UNIQUE (account_id, source_key);

ALTER TABLE ONLY public.solinker_wallet_lots
    ADD CONSTRAINT solinker_wallet_lots_id_account_id_key UNIQUE (id, account_id);

ALTER TABLE ONLY public.solinker_wallet_lots
    ADD CONSTRAINT solinker_wallet_lots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_wallet_lots
    ADD CONSTRAINT solinker_wallet_lots_subscription_period_id_key UNIQUE (subscription_period_id);

ALTER TABLE ONLY public.solinker_wallet_refunds
    ADD CONSTRAINT solinker_wallet_refunds_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY public.solinker_wallet_refunds
    ADD CONSTRAINT solinker_wallet_refunds_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_wallet_reservations
    ADD CONSTRAINT solinker_wallet_reservations_id_account_id_key UNIQUE (id, account_id);

ALTER TABLE ONLY public.solinker_wallet_reservations
    ADD CONSTRAINT solinker_wallet_reservations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_wallet_reservations
    ADD CONSTRAINT solinker_wallet_reservations_usage_id_key UNIQUE (usage_id);

ALTER TABLE ONLY public.solinker_webhook_deliveries
    ADD CONSTRAINT solinker_webhook_deliveries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_webhook_rate_limits
    ADD CONSTRAINT solinker_webhook_rate_limits_pkey PRIMARY KEY (key);

ALTER TABLE ONLY public.subscription_plan_versions
    ADD CONSTRAINT subscription_plan_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.subscription_plan_versions
    ADD CONSTRAINT subscription_plan_versions_plan_id_revision_key UNIQUE (plan_id, revision);

ALTER TABLE ONLY public.subscription_plans
    ADD CONSTRAINT subscription_plans_code_key UNIQUE (code);

ALTER TABLE ONLY public.subscription_plans
    ADD CONSTRAINT subscription_plans_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.topup_products
    ADD CONSTRAINT topup_products_code_key UNIQUE (code);

ALTER TABLE ONLY public.topup_products
    ADD CONSTRAINT topup_products_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.users_sessions
    ADD CONSTRAINT users_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_memberships
    ADD CONSTRAINT workspace_memberships_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_pkey PRIMARY KEY (id);

CREATE INDEX admin_users_created_at_idx ON public.admin_users USING btree (created_at);

CREATE UNIQUE INDEX admin_users_email_idx ON public.admin_users USING btree (email);

CREATE INDEX admin_users_sessions_order_idx ON public.admin_users_sessions USING btree (_order);

CREATE INDEX admin_users_sessions_parent_id_idx ON public.admin_users_sessions USING btree (_parent_id);

CREATE INDEX admin_users_updated_at_idx ON public.admin_users USING btree (updated_at);

CREATE INDEX ai_models_created_at_idx ON public.ai_models USING btree (created_at);

CREATE INDEX ai_models_procurement_policy_idx ON public.ai_models USING btree (procurement_policy_id);

CREATE INDEX ai_models_sales_policy_idx ON public.ai_models USING btree (sales_policy_id);

CREATE INDEX ai_models_updated_at_idx ON public.ai_models USING btree (updated_at);

CREATE INDEX conversations_created_at_idx ON public.conversations USING btree (created_at);

CREATE INDEX conversations_owner_idx ON public.conversations USING btree (owner_id);

CREATE INDEX conversations_project_idx ON public.conversations USING btree (project_id);

CREATE INDEX conversations_script_idx ON public.conversations USING btree (script_id);

CREATE INDEX conversations_updated_at_idx ON public.conversations USING btree (updated_at);

CREATE INDEX devices_created_at_idx ON public.devices USING btree (created_at);

CREATE INDEX devices_owner_idx ON public.devices USING btree (owner_id);

CREATE INDEX devices_updated_at_idx ON public.devices USING btree (updated_at);

CREATE INDEX market_scripts_category_idx ON public.market_scripts USING btree (category);

CREATE INDEX browser_kernels_created_at_idx ON public.browser_kernels USING btree (created_at);

CREATE UNIQUE INDEX browser_kernels_milestone_idx ON public.browser_kernels USING btree (milestone);

CREATE INDEX browser_kernels_updated_at_idx ON public.browser_kernels USING btree (updated_at);

CREATE INDEX market_scripts_created_at_idx ON public.market_scripts USING btree (created_at);

CREATE UNIQUE INDEX market_scripts_slug_idx ON public.market_scripts USING btree (slug);

CREATE INDEX market_scripts_updated_at_idx ON public.market_scripts USING btree (updated_at);

CREATE INDEX model_policy_ai_step_model_idx ON public.model_policy USING btree (ai_step_model_id);

CREATE INDEX model_policy_analyze_escalation_model_idx ON public.model_policy USING btree (analyze_escalation_model_id);

CREATE INDEX model_policy_analyze_model_idx ON public.model_policy USING btree (analyze_model_id);

CREATE INDEX model_policy_default_model_id_idx ON public.model_policy USING btree (default_model_id);

CREATE INDEX model_policy_default_model_idx ON public.model_policy USING btree (default_model_id);

CREATE INDEX model_policy_heal_escalation_model_idx ON public.model_policy USING btree (heal_escalation_model_id);

CREATE INDEX model_policy_heal_model_idx ON public.model_policy USING btree (heal_model_id);

CREATE INDEX model_policy_title_model_idx ON public.model_policy USING btree (title_model_id);

CREATE INDEX model_policy_turn_model_idx ON public.model_policy USING btree (turn_model_id);

CREATE INDEX model_policy_utility_model_id_idx ON public.model_policy USING btree (utility_model_id);

CREATE INDEX model_policy_utility_model_idx ON public.model_policy USING btree (utility_model_id);

CREATE UNIQUE INDEX "owner_installationKey_idx" ON public.devices USING btree (owner_id, installation_key);

CREATE UNIQUE INDEX "owner_marketSlug_idx" ON public.scripts USING btree (owner_id, market_slug);

CREATE UNIQUE INDEX payload_kv_key_idx ON public.payload_kv USING btree (key);

CREATE INDEX payload_locked_documents_created_at_idx ON public.payload_locked_documents USING btree (created_at);

CREATE INDEX payload_locked_documents_global_slug_idx ON public.payload_locked_documents USING btree (global_slug);

CREATE INDEX payload_locked_documents_rels_admin_users_id_idx ON public.payload_locked_documents_rels USING btree (admin_users_id);

CREATE INDEX payload_locked_documents_rels_ai_models_id_idx ON public.payload_locked_documents_rels USING btree (ai_models_id);

CREATE INDEX payload_locked_documents_rels_conversations_id_idx ON public.payload_locked_documents_rels USING btree (conversations_id);

CREATE INDEX payload_locked_documents_rels_devices_id_idx ON public.payload_locked_documents_rels USING btree (devices_id);

CREATE INDEX payload_locked_documents_rels_market_scripts_id_idx ON public.payload_locked_documents_rels USING btree (market_scripts_id);

CREATE INDEX payload_locked_documents_rels_browser_kernels_id_idx ON public.payload_locked_documents_rels USING btree (browser_kernels_id);

CREATE INDEX payload_locked_documents_rels_order_idx ON public.payload_locked_documents_rels USING btree ("order");

CREATE INDEX payload_locked_documents_rels_parent_idx ON public.payload_locked_documents_rels USING btree (parent_id);

CREATE INDEX payload_locked_documents_rels_path_idx ON public.payload_locked_documents_rels USING btree (path);

CREATE INDEX payload_locked_documents_rels_pricing_policies_idx ON public.payload_locked_documents_rels USING btree (pricing_policies_id);

CREATE INDEX payload_locked_documents_rels_pricing_policy_versions_idx ON public.payload_locked_documents_rels USING btree (pricing_policy_versions_id);

CREATE INDEX payload_locked_documents_rels_projects_id_idx ON public.payload_locked_documents_rels USING btree (projects_id);

CREATE INDEX payload_locked_documents_rels_runs_id_idx ON public.payload_locked_documents_rels USING btree (runs_id);

CREATE INDEX payload_locked_documents_rels_script_versions_id_idx ON public.payload_locked_documents_rels USING btree (script_versions_id);

CREATE INDEX payload_locked_documents_rels_scripts_id_idx ON public.payload_locked_documents_rels USING btree (scripts_id);

CREATE INDEX payload_locked_documents_rels_subscription_plans_idx ON public.payload_locked_documents_rels USING btree (subscription_plans_id);

CREATE INDEX payload_locked_documents_rels_subscription_versions_idx ON public.payload_locked_documents_rels USING btree (subscription_plan_versions_id);

CREATE INDEX payload_locked_documents_rels_tasks_id_idx ON public.payload_locked_documents_rels USING btree (tasks_id);

CREATE INDEX payload_locked_documents_rels_topup_products_idx ON public.payload_locked_documents_rels USING btree (topup_products_id);

CREATE INDEX payload_locked_documents_rels_users_id_idx ON public.payload_locked_documents_rels USING btree (users_id);

CREATE INDEX payload_locked_documents_rels_workspace_memberships_id_idx ON public.payload_locked_documents_rels USING btree (workspace_memberships_id);

CREATE INDEX payload_locked_documents_rels_workspaces_id_idx ON public.payload_locked_documents_rels USING btree (workspaces_id);

CREATE INDEX payload_locked_documents_updated_at_idx ON public.payload_locked_documents USING btree (updated_at);

CREATE INDEX payload_migrations_created_at_idx ON public.payload_migrations USING btree (created_at);

CREATE INDEX payload_migrations_updated_at_idx ON public.payload_migrations USING btree (updated_at);

CREATE INDEX payload_preferences_created_at_idx ON public.payload_preferences USING btree (created_at);

CREATE INDEX payload_preferences_key_idx ON public.payload_preferences USING btree (key);

CREATE INDEX payload_preferences_rels_admin_users_id_idx ON public.payload_preferences_rels USING btree (admin_users_id);

CREATE INDEX payload_preferences_rels_order_idx ON public.payload_preferences_rels USING btree ("order");

CREATE INDEX payload_preferences_rels_parent_idx ON public.payload_preferences_rels USING btree (parent_id);

CREATE INDEX payload_preferences_rels_path_idx ON public.payload_preferences_rels USING btree (path);

CREATE INDEX payload_preferences_rels_users_id_idx ON public.payload_preferences_rels USING btree (users_id);

CREATE INDEX payload_preferences_updated_at_idx ON public.payload_preferences USING btree (updated_at);

CREATE INDEX pricing_policies_created_at_idx ON public.pricing_policies USING btree (created_at);

CREATE INDEX pricing_policies_updated_at_idx ON public.pricing_policies USING btree (updated_at);

CREATE INDEX pricing_policy_versions_created_at_idx ON public.pricing_policy_versions USING btree (created_at);

CREATE INDEX pricing_policy_versions_policy_idx ON public.pricing_policy_versions USING btree (policy_id);

CREATE INDEX pricing_policy_versions_updated_at_idx ON public.pricing_policy_versions USING btree (updated_at);

CREATE INDEX projects_created_at_idx ON public.projects USING btree (created_at);

CREATE INDEX projects_owner_idx ON public.projects USING btree (owner_id);

CREATE INDEX projects_updated_at_idx ON public.projects USING btree (updated_at);

CREATE INDEX "published_sortOrder_idx" ON public.market_scripts USING btree (published, sort_order);

CREATE INDEX runs_created_at_idx ON public.runs USING btree (created_at);

CREATE INDEX "dataPurgedAt_endedAt_idx" ON public.runs USING btree (data_purged_at, ended_at);

CREATE INDEX runs_device_idx ON public.runs USING btree (device_id);

CREATE INDEX "owner_createdAt_idx" ON public.runs USING btree (owner_id, created_at);

CREATE INDEX runs_owner_idx ON public.runs USING btree (owner_id);

CREATE INDEX runs_script_idx ON public.runs USING btree (script_id);

CREATE INDEX runs_task_idx ON public.runs USING btree (task_id);

CREATE INDEX runs_updated_at_idx ON public.runs USING btree (updated_at);

CREATE UNIQUE INDEX script_version_idx ON public.script_versions USING btree (script_id, version);

CREATE INDEX script_versions_created_at_idx ON public.script_versions USING btree (created_at);

CREATE INDEX script_versions_owner_idx ON public.script_versions USING btree (owner_id);

CREATE INDEX script_versions_script_idx ON public.script_versions USING btree (script_id);

CREATE INDEX script_versions_updated_at_idx ON public.script_versions USING btree (updated_at);

CREATE INDEX scripts_conversation_idx ON public.scripts USING btree (conversation_id);

CREATE INDEX scripts_created_at_idx ON public.scripts USING btree (created_at);

CREATE INDEX scripts_owner_idx ON public.scripts USING btree (owner_id);

CREATE INDEX scripts_updated_at_idx ON public.scripts USING btree (updated_at);

CREATE INDEX solinker_cloud_cleanup_idx ON public.solinker_cloud_resources USING btree (state, expires_at) WHERE ((charge)::text <> 'none'::text);

CREATE INDEX solinker_cloud_owner_idx ON public.solinker_cloud_resources USING btree (owner_id, created_at DESC, id);

CREATE UNIQUE INDEX solinker_credit_ledger_invitation_reason_idx ON public.solinker_credit_ledger USING btree (invitation_id, reason) WHERE ((reason)::text <> 'reversal'::text);

CREATE INDEX solinker_credit_ledger_owner_idx ON public.solinker_credit_ledger USING btree (owner_id, created_at DESC);

CREATE INDEX solinker_device_connections_device_idx ON public.solinker_device_connections USING btree (device_id, seen_at DESC);

CREATE INDEX solinker_desktop_logins_expiry_idx ON public.solinker_desktop_logins USING btree (expires_at);

CREATE INDEX solinker_desktop_logins_owner_idx ON public.solinker_desktop_logins USING btree (owner_id, kind);

CREATE INDEX solinker_device_sessions_expiry_idx ON public.solinker_device_sessions USING btree (expires_at);

CREATE INDEX solinker_google_logins_expiry_idx ON public.solinker_google_logins USING btree (expires_at);

CREATE INDEX solinker_google_logins_ip_idx ON public.solinker_google_logins USING btree (ip_hash, created_at);

CREATE INDEX solinker_invitation_delivery_owner_time_idx ON public.solinker_invitation_delivery_attempts USING btree (inviter_id, created_at DESC);

CREATE INDEX solinker_invitation_reminders_due_idx ON public.solinker_invitation_reminders USING btree (next_attempt_at) WHERE ((status)::text = ANY (ARRAY[('pending'::character varying)::text, ('sending'::character varying)::text]));

CREATE UNIQUE INDEX solinker_invitations_active_email_idx ON public.solinker_invitations USING btree (invited_email) WHERE (released_at IS NULL);

CREATE INDEX solinker_invitations_canonical_email_idx ON public.solinker_invitations USING btree (public.solinker_canonical_email((invited_email)::text)) WHERE (released_at IS NULL);

CREATE INDEX solinker_invitations_owner_created_idx ON public.solinker_invitations USING btree (inviter_id, created_at DESC, id DESC);

CREATE INDEX solinker_model_admission_leases_expiry_idx ON public.solinker_model_admission_leases USING btree (expires_at);

CREATE INDEX solinker_model_admission_windows_expiry_idx ON public.solinker_model_admission_windows USING btree (window_started_at);

CREATE UNIQUE INDEX solinker_payment_orders_one_subscription_pending_idx ON public.solinker_payment_orders USING btree (owner_id) WHERE (((kind)::text = 'subscription'::text) AND ((status)::text = 'pending'::text));

CREATE INDEX solinker_payment_orders_owner_idx ON public.solinker_payment_orders USING btree (owner_id, created_at DESC, id DESC);

CREATE INDEX solinker_payment_orders_pending_idx ON public.solinker_payment_orders USING btree (COALESCE(last_query_at, created_at)) WHERE ((status)::text = 'pending'::text);

CREATE INDEX solinker_registration_expiry_idx ON public.solinker_registration_limits USING btree (updated_at);

CREATE INDEX solinker_subscription_commands_subscription_idx ON public.solinker_subscription_commands USING btree (subscription_id);

CREATE INDEX solinker_subscription_periods_due_idx ON public.solinker_subscription_periods USING btree (starts_at) WHERE ((state)::text = 'scheduled'::text);

CREATE INDEX solinker_subscription_periods_owner_idx ON public.solinker_subscription_periods USING btree (owner_id, created_at DESC, id DESC);

CREATE INDEX solinker_subscription_periods_subscription_idx ON public.solinker_subscription_periods USING btree (subscription_id);

CREATE INDEX solinker_subscriptions_maintenance_idx ON public.solinker_subscriptions USING btree (coverage_end_at) WHERE ((status)::text = ANY (ARRAY[('scheduled'::character varying)::text, ('active'::character varying)::text]));

CREATE UNIQUE INDEX solinker_subscriptions_one_open_idx ON public.solinker_subscriptions USING btree (owner_id, mode) WHERE ((status)::text = ANY (ARRAY[('scheduled'::character varying)::text, ('active'::character varying)::text]));

CREATE INDEX solinker_subscriptions_owner_idx ON public.solinker_subscriptions USING btree (owner_id, created_at DESC, id DESC);

CREATE INDEX solinker_usage_actor_time_idx ON public.solinker_api_usage_requests USING btree (actor_user_id, dispatched_at DESC, id DESC);

CREATE INDEX solinker_usage_admin_time_idx ON public.solinker_api_usage_requests USING btree (actor_admin_id, dispatched_at DESC, id DESC);

CREATE INDEX solinker_usage_model_time_idx ON public.solinker_api_usage_requests USING btree (model_id, dispatched_at DESC, id DESC);

CREATE INDEX solinker_usage_pending_idx ON public.solinker_api_usage_requests USING btree (deadline_at) WHERE ((status)::text = 'pending'::text);

CREATE INDEX solinker_usage_prompt_version_idx ON public.solinker_api_usage_requests USING btree (prompt_version, created_at) WHERE (prompt_version IS NOT NULL);

CREATE INDEX solinker_usage_recovery_pending_idx ON public.solinker_usage_recovery USING btree (next_attempt_at, updated_at) WHERE (applied_revision < revision);

CREATE INDEX solinker_usage_workspace_time_idx ON public.solinker_api_usage_requests USING btree (workspace_id, dispatched_at DESC, id DESC);

CREATE INDEX solinker_user_devices_installation_idx ON public.solinker_user_devices USING btree (installation_key);

CREATE INDEX solinker_user_devices_machine_idx ON public.solinker_user_devices USING btree (machine_key) WHERE (machine_key IS NOT NULL);

CREATE INDEX solinker_users_canonical_email_idx ON public.users USING btree (public.solinker_canonical_email((email)::text));

CREATE INDEX solinker_wallet_allocations_account_idx ON public.solinker_wallet_allocations USING btree (account_id);

CREATE INDEX solinker_wallet_allocations_lot_idx ON public.solinker_wallet_allocations USING btree (lot_id);

CREATE INDEX solinker_wallet_events_account_created_idx ON public.solinker_wallet_events USING btree (account_id, created_at DESC, id DESC);

CREATE INDEX solinker_wallet_events_lot_idx ON public.solinker_wallet_events USING btree (lot_id);

CREATE INDEX solinker_wallet_events_reservation_idx ON public.solinker_wallet_events USING btree (reservation_id);

CREATE INDEX solinker_wallet_lots_available_idx ON public.solinker_wallet_lots USING btree (account_id, expires_at, created_at, id);

CREATE INDEX solinker_wallet_refunds_reservation_idx ON public.solinker_wallet_refunds USING btree (reservation_id);

CREATE INDEX solinker_wallet_reservations_account_idx ON public.solinker_wallet_reservations USING btree (account_id);

CREATE INDEX solinker_wallet_reservations_deadline_idx ON public.solinker_wallet_reservations USING btree (deadline_at) WHERE ((status)::text = ANY (ARRAY[('reserved'::character varying)::text, ('pending_reconciliation'::character varying)::text]));

CREATE INDEX solinker_webhook_deliveries_created_idx ON public.solinker_webhook_deliveries USING btree (created_at);

CREATE INDEX solinker_webhook_rate_limits_window_idx ON public.solinker_webhook_rate_limits USING btree (window_started_at);

CREATE INDEX subscription_plan_versions_created_at_idx ON public.subscription_plan_versions USING btree (created_at);

CREATE INDEX subscription_plan_versions_plan_idx ON public.subscription_plan_versions USING btree (plan_id);

CREATE INDEX subscription_plan_versions_updated_at_idx ON public.subscription_plan_versions USING btree (updated_at);

CREATE INDEX subscription_plans_created_at_idx ON public.subscription_plans USING btree (created_at);

CREATE INDEX subscription_plans_updated_at_idx ON public.subscription_plans USING btree (updated_at);

CREATE INDEX tasks_created_at_idx ON public.tasks USING btree (created_at);

CREATE INDEX tasks_device_idx ON public.tasks USING btree (device_id);

CREATE INDEX tasks_owner_idx ON public.tasks USING btree (owner_id);

CREATE INDEX tasks_script_idx ON public.tasks USING btree (script_id);

CREATE INDEX tasks_updated_at_idx ON public.tasks USING btree (updated_at);

CREATE INDEX topup_products_created_at_idx ON public.topup_products USING btree (created_at);

CREATE INDEX topup_products_updated_at_idx ON public.topup_products USING btree (updated_at);

CREATE INDEX users_created_at_idx ON public.users USING btree (created_at);

CREATE UNIQUE INDEX users_email_idx ON public.users USING btree (email);

CREATE UNIQUE INDEX users_google_sub_idx ON public.users USING btree (google_sub);

CREATE INDEX users_sessions_order_idx ON public.users_sessions USING btree (_order);

CREATE INDEX users_sessions_parent_id_idx ON public.users_sessions USING btree (_parent_id);

CREATE INDEX users_updated_at_idx ON public.users USING btree (updated_at);

CREATE INDEX workspace_memberships_created_at_idx ON public.workspace_memberships USING btree (created_at);

CREATE INDEX workspace_memberships_updated_at_idx ON public.workspace_memberships USING btree (updated_at);

CREATE INDEX workspace_memberships_user_idx ON public.workspace_memberships USING btree (user_id);

CREATE INDEX workspace_memberships_workspace_idx ON public.workspace_memberships USING btree (workspace_id);

CREATE UNIQUE INDEX workspace_user_idx ON public.workspace_memberships USING btree (workspace_id, user_id);

CREATE INDEX workspaces_created_at_idx ON public.workspaces USING btree (created_at);

CREATE UNIQUE INDEX workspaces_owner_idx ON public.workspaces USING btree (owner_id);

CREATE INDEX workspaces_updated_at_idx ON public.workspaces USING btree (updated_at);

CREATE TRIGGER solinker_credit_ledger_immutable BEFORE DELETE OR UPDATE ON public.solinker_credit_ledger FOR EACH ROW EXECUTE FUNCTION public.solinker_credit_ledger_immutable();

CREATE CONSTRAINT TRIGGER solinker_paid_order_conservation AFTER INSERT OR UPDATE ON public.solinker_payment_orders DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.solinker_paid_term_conservation();

CREATE CONSTRAINT TRIGGER solinker_paid_subscription_conservation AFTER INSERT OR UPDATE ON public.solinker_subscriptions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.solinker_paid_term_conservation();

CREATE CONSTRAINT TRIGGER solinker_paid_term_conservation AFTER INSERT ON public.solinker_subscription_terms DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.solinker_paid_term_conservation();

CREATE TRIGGER solinker_payment_configuration_guard BEFORE UPDATE ON public.payment_settings FOR EACH ROW EXECUTE FUNCTION public.solinker_payment_configuration_guard();

CREATE TRIGGER solinker_payment_order_configuration_guard BEFORE INSERT ON public.solinker_payment_orders FOR EACH ROW EXECUTE FUNCTION public.solinker_payment_configuration_guard();

CREATE TRIGGER solinker_payment_order_guard BEFORE DELETE OR UPDATE ON public.solinker_payment_orders FOR EACH ROW EXECUTE FUNCTION public.solinker_payment_order_guard();

CREATE TRIGGER solinker_protect_shadow_pricing_snapshot BEFORE UPDATE ON public.solinker_usage_shadow_pricing FOR EACH ROW EXECUTE FUNCTION public.solinker_protect_shadow_pricing_snapshot();

CREATE TRIGGER solinker_subscription_commands_immutable BEFORE DELETE OR UPDATE ON public.solinker_subscription_commands FOR EACH ROW EXECUTE FUNCTION public.solinker_wallet_immutable();

CREATE TRIGGER solinker_subscription_identity_guard BEFORE INSERT OR DELETE OR UPDATE ON public.solinker_subscriptions FOR EACH ROW EXECUTE FUNCTION public.solinker_subscription_identity_guard();

CREATE TRIGGER solinker_subscription_period_guard BEFORE INSERT OR DELETE OR UPDATE ON public.solinker_subscription_periods FOR EACH ROW EXECUTE FUNCTION public.solinker_subscription_period_guard();

CREATE CONSTRAINT TRIGGER solinker_subscription_periods_conservation AFTER INSERT OR UPDATE ON public.solinker_subscription_periods DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.solinker_subscription_conservation();

CREATE TRIGGER solinker_subscription_plan_guard BEFORE INSERT OR UPDATE ON public.subscription_plans FOR EACH ROW EXECUTE FUNCTION public.solinker_subscription_plan_guard();

CREATE CONSTRAINT TRIGGER solinker_subscription_terms_conservation AFTER INSERT ON public.solinker_subscription_terms DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.solinker_subscription_conservation();

CREATE TRIGGER solinker_subscription_terms_immutable BEFORE DELETE OR UPDATE ON public.solinker_subscription_terms FOR EACH ROW EXECUTE FUNCTION public.solinker_wallet_immutable();

CREATE TRIGGER solinker_subscription_version_guard BEFORE INSERT OR DELETE OR UPDATE ON public.subscription_plan_versions FOR EACH ROW EXECUTE FUNCTION public.solinker_subscription_version_guard();

CREATE CONSTRAINT TRIGGER solinker_subscription_wallet_conservation AFTER INSERT OR UPDATE ON public.solinker_wallet_lots DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.solinker_subscription_conservation();

CREATE TRIGGER solinker_subscription_wallet_guard BEFORE INSERT OR UPDATE ON public.solinker_wallet_lots FOR EACH ROW EXECUTE FUNCTION public.solinker_subscription_wallet_guard();

CREATE CONSTRAINT TRIGGER solinker_subscriptions_conservation AFTER INSERT OR UPDATE ON public.solinker_subscriptions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.solinker_subscription_conservation();

CREATE TRIGGER solinker_validate_model_pricing_policy BEFORE INSERT OR UPDATE OF sales_policy_id, procurement_policy_id ON public.ai_models FOR EACH ROW EXECUTE FUNCTION public.solinker_validate_model_pricing_policy();

CREATE TRIGGER solinker_validate_pricing_policy BEFORE INSERT OR UPDATE ON public.pricing_policies FOR EACH ROW EXECUTE FUNCTION public.solinker_validate_pricing_policy();

CREATE TRIGGER solinker_validate_pricing_version BEFORE INSERT OR DELETE OR UPDATE ON public.pricing_policy_versions FOR EACH ROW EXECUTE FUNCTION public.solinker_validate_pricing_version();

CREATE TRIGGER solinker_wallet_account_identity BEFORE UPDATE ON public.solinker_wallet_accounts FOR EACH ROW EXECUTE FUNCTION public.solinker_wallet_account_identity();

CREATE CONSTRAINT TRIGGER solinker_wallet_accounts_conservation AFTER INSERT OR DELETE OR UPDATE ON public.solinker_wallet_accounts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.solinker_wallet_conservation();

CREATE CONSTRAINT TRIGGER solinker_wallet_allocations_conservation AFTER INSERT OR DELETE OR UPDATE ON public.solinker_wallet_allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.solinker_wallet_conservation();

CREATE CONSTRAINT TRIGGER solinker_wallet_events_conservation AFTER INSERT ON public.solinker_wallet_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.solinker_wallet_conservation();

CREATE TRIGGER solinker_wallet_events_immutable BEFORE DELETE OR UPDATE ON public.solinker_wallet_events FOR EACH ROW EXECUTE FUNCTION public.solinker_wallet_immutable();

CREATE TRIGGER solinker_wallet_lot_identity BEFORE UPDATE ON public.solinker_wallet_lots FOR EACH ROW EXECUTE FUNCTION public.solinker_wallet_lot_identity();

CREATE CONSTRAINT TRIGGER solinker_wallet_lots_conservation AFTER INSERT OR DELETE OR UPDATE ON public.solinker_wallet_lots DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.solinker_wallet_conservation();

CREATE CONSTRAINT TRIGGER solinker_wallet_refunds_conservation AFTER INSERT ON public.solinker_wallet_refunds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.solinker_wallet_conservation();

CREATE TRIGGER solinker_wallet_refunds_immutable BEFORE DELETE OR UPDATE ON public.solinker_wallet_refunds FOR EACH ROW EXECUTE FUNCTION public.solinker_wallet_immutable();

CREATE CONSTRAINT TRIGGER solinker_wallet_reservations_conservation AFTER INSERT OR DELETE OR UPDATE ON public.solinker_wallet_reservations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.solinker_wallet_conservation();

CREATE TRIGGER solinker_wallet_shadow_only BEFORE INSERT OR UPDATE ON public.solinker_wallet_reservations FOR EACH ROW EXECUTE FUNCTION public.solinker_wallet_shadow_only();

ALTER TABLE ONLY public.admin_users_sessions
    ADD CONSTRAINT admin_users_sessions__parent_id_fkey FOREIGN KEY (_parent_id) REFERENCES public.admin_users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_models
    ADD CONSTRAINT ai_models_procurement_policy_id_fkey FOREIGN KEY (procurement_policy_id) REFERENCES public.pricing_policies(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.ai_models
    ADD CONSTRAINT ai_models_sales_policy_id_fkey FOREIGN KEY (sales_policy_id) REFERENCES public.pricing_policies(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_owner_id_users_id_fk FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_script_id_scripts_id_fk FOREIGN KEY (script_id) REFERENCES public.scripts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_owner_id_users_id_fk FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.model_policy
    ADD CONSTRAINT model_policy_ai_step_model_id_ai_models_id_fk FOREIGN KEY (ai_step_model_id) REFERENCES public.ai_models(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.model_policy
    ADD CONSTRAINT model_policy_analyze_escalation_model_id_ai_models_id_fk FOREIGN KEY (analyze_escalation_model_id) REFERENCES public.ai_models(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.model_policy
    ADD CONSTRAINT model_policy_analyze_model_id_ai_models_id_fk FOREIGN KEY (analyze_model_id) REFERENCES public.ai_models(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.model_policy
    ADD CONSTRAINT model_policy_default_model_id_ai_models_id_fk FOREIGN KEY (default_model_id) REFERENCES public.ai_models(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.model_policy
    ADD CONSTRAINT model_policy_heal_escalation_model_id_ai_models_id_fk FOREIGN KEY (heal_escalation_model_id) REFERENCES public.ai_models(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.model_policy
    ADD CONSTRAINT model_policy_heal_model_id_ai_models_id_fk FOREIGN KEY (heal_model_id) REFERENCES public.ai_models(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.model_policy
    ADD CONSTRAINT model_policy_title_model_id_ai_models_id_fk FOREIGN KEY (title_model_id) REFERENCES public.ai_models(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.model_policy
    ADD CONSTRAINT model_policy_turn_model_id_ai_models_id_fk FOREIGN KEY (turn_model_id) REFERENCES public.ai_models(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.model_policy
    ADD CONSTRAINT model_policy_utility_model_id_ai_models_id_fk FOREIGN KEY (utility_model_id) REFERENCES public.ai_models(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_admin_users_id_fkey FOREIGN KEY (admin_users_id) REFERENCES public.admin_users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_ai_models_id_fkey FOREIGN KEY (ai_models_id) REFERENCES public.ai_models(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_conversations_fk FOREIGN KEY (conversations_id) REFERENCES public.conversations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_devices_fk FOREIGN KEY (devices_id) REFERENCES public.devices(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_market_scripts_fk FOREIGN KEY (market_scripts_id) REFERENCES public.market_scripts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_browser_kernels_fk FOREIGN KEY (browser_kernels_id) REFERENCES public.browser_kernels(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_parent_fk FOREIGN KEY (parent_id) REFERENCES public.payload_locked_documents(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_pricing_policies_id_fkey FOREIGN KEY (pricing_policies_id) REFERENCES public.pricing_policies(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_pricing_policy_versions_id_fkey FOREIGN KEY (pricing_policy_versions_id) REFERENCES public.pricing_policy_versions(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_projects_fk FOREIGN KEY (projects_id) REFERENCES public.projects(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_runs_fk FOREIGN KEY (runs_id) REFERENCES public.runs(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_script_versions_fk FOREIGN KEY (script_versions_id) REFERENCES public.script_versions(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_scripts_fk FOREIGN KEY (scripts_id) REFERENCES public.scripts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_subscription_plan_versions_i_fkey FOREIGN KEY (subscription_plan_versions_id) REFERENCES public.subscription_plan_versions(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_subscription_plans_id_fkey FOREIGN KEY (subscription_plans_id) REFERENCES public.subscription_plans(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_tasks_fk FOREIGN KEY (tasks_id) REFERENCES public.tasks(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_topup_products_id_fkey FOREIGN KEY (topup_products_id) REFERENCES public.topup_products(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_users_fk FOREIGN KEY (users_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_workspace_memberships_fk FOREIGN KEY (workspace_memberships_id) REFERENCES public.workspace_memberships(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_workspaces_fk FOREIGN KEY (workspaces_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_preferences_rels
    ADD CONSTRAINT payload_preferences_rels_admin_users_id_fkey FOREIGN KEY (admin_users_id) REFERENCES public.admin_users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_preferences_rels
    ADD CONSTRAINT payload_preferences_rels_parent_fk FOREIGN KEY (parent_id) REFERENCES public.payload_preferences(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payload_preferences_rels
    ADD CONSTRAINT payload_preferences_rels_users_fk FOREIGN KEY (users_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.pricing_policies
    ADD CONSTRAINT pricing_policies_active_version_fk FOREIGN KEY (active_version_id) REFERENCES public.pricing_policy_versions(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.pricing_policy_versions
    ADD CONSTRAINT pricing_policy_versions_policy_id_fkey FOREIGN KEY (policy_id) REFERENCES public.pricing_policies(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_owner_id_users_id_fk FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_device_id_devices_id_fk FOREIGN KEY (device_id) REFERENCES public.devices(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_owner_id_users_id_fk FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_script_id_scripts_id_fk FOREIGN KEY (script_id) REFERENCES public.scripts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_task_id_tasks_id_fk FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.script_versions
    ADD CONSTRAINT script_versions_owner_id_users_id_fk FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.script_versions
    ADD CONSTRAINT script_versions_script_id_scripts_id_fk FOREIGN KEY (script_id) REFERENCES public.scripts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.scripts
    ADD CONSTRAINT scripts_conversation_id_conversations_id_fk FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.scripts
    ADD CONSTRAINT scripts_owner_id_users_id_fk FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.solinker_api_usage_requests
    ADD CONSTRAINT solinker_api_usage_requests_actor_admin_id_fkey FOREIGN KEY (actor_admin_id) REFERENCES public.admin_users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_api_usage_requests
    ADD CONSTRAINT solinker_api_usage_requests_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_api_usage_requests
    ADD CONSTRAINT solinker_api_usage_requests_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_cloud_quotas
    ADD CONSTRAINT solinker_cloud_quotas_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_cloud_resources
    ADD CONSTRAINT solinker_cloud_resources_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.solinker_cloud_quotas(owner_id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_conversation_messages
    ADD CONSTRAINT solinker_conversation_messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_conversation_drafts
    ADD CONSTRAINT solinker_conversation_drafts_pkey PRIMARY KEY (conversation_id);

ALTER TABLE ONLY public.solinker_conversation_drafts
    ADD CONSTRAINT solinker_conversation_drafts_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_conversation_drafts
    ADD CONSTRAINT solinker_conversation_drafts_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.solinker_step_snippets
    ADD CONSTRAINT solinker_step_snippets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.solinker_step_snippets
    ADD CONSTRAINT solinker_step_snippets_owner_id_name_key UNIQUE (owner_id, name);

ALTER TABLE ONLY public.solinker_step_snippets
    ADD CONSTRAINT solinker_step_snippets_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;

CREATE TABLE public.solinker_conversation_files (
    conversation_id character varying NOT NULL,
    kind character varying(16) NOT NULL,
    id character varying(64) NOT NULL,
    owner_id integer NOT NULL,
    object_key character varying(300) NOT NULL,
    content_type character varying(32) NOT NULL,
    size integer NOT NULL,
    sha256 character varying(64) NOT NULL,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_conversation_files_pkey PRIMARY KEY (conversation_id, kind, id),
    CONSTRAINT solinker_conversation_files_object_key_key UNIQUE (object_key),
    CONSTRAINT solinker_conversation_files_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE,
    CONSTRAINT solinker_conversation_files_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE,
    CONSTRAINT solinker_conversation_files_id_check CHECK (((id)::text ~ '^[A-Za-z0-9_-]{1,64}$'::text)),
    CONSTRAINT solinker_conversation_files_size_check CHECK ((size > 0)),
    CONSTRAINT solinker_conversation_files_content_check CHECK (((((kind)::text = 'analysis_doc'::text) AND ((content_type)::text = 'text/markdown'::text) AND (size <= 524288)) OR (((kind)::text = ANY (ARRAY['element_shot'::text, 'analysis_shot'::text])) AND ((content_type)::text = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/webp'::text])) AND (size <= 2097152)))),
    CONSTRAINT solinker_conversation_files_sha256_check CHECK (((sha256)::text ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT solinker_conversation_files_meta_check CHECK ((jsonb_typeof(meta) = 'object'::text))
);

CREATE INDEX solinker_conversation_files_owner_idx ON public.solinker_conversation_files USING btree (owner_id);

CREATE TABLE public.solinker_conversation_file_deletions (
    object_key character varying(300) NOT NULL,
    owner_id integer NOT NULL,
    not_before timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT solinker_conversation_file_deletions_pkey PRIMARY KEY (object_key),
    CONSTRAINT solinker_conversation_file_deletions_attempts_check CHECK ((attempts >= 0))
);

CREATE INDEX solinker_conversation_file_deletions_due_idx ON public.solinker_conversation_file_deletions USING btree (not_before);

CREATE FUNCTION public.solinker_conversation_file_released() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF TG_OP = 'DELETE' OR OLD.object_key IS DISTINCT FROM NEW.object_key THEN
        INSERT INTO public.solinker_conversation_file_deletions(object_key, owner_id) VALUES (OLD.object_key, OLD.owner_id)
          ON CONFLICT (object_key) DO UPDATE SET not_before = LEAST(solinker_conversation_file_deletions.not_before, EXCLUDED.not_before);
      END IF;
      RETURN NULL;
    END;
    $$;

CREATE TRIGGER solinker_conversation_files_released AFTER DELETE OR UPDATE OF object_key ON public.solinker_conversation_files FOR EACH ROW EXECUTE FUNCTION public.solinker_conversation_file_released();

ALTER TABLE ONLY public.solinker_credit_ledger
    ADD CONSTRAINT solinker_credit_ledger_invitation_id_fkey FOREIGN KEY (invitation_id) REFERENCES public.solinker_invitations(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_credit_ledger
    ADD CONSTRAINT solinker_credit_ledger_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_credit_ledger
    ADD CONSTRAINT solinker_credit_ledger_reverses_entry_id_fkey FOREIGN KEY (reverses_entry_id) REFERENCES public.solinker_credit_ledger(id);

ALTER TABLE ONLY public.solinker_dataset_rows
    ADD CONSTRAINT solinker_dataset_rows_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.runs(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_device_connections
    ADD CONSTRAINT solinker_device_connections_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_device_sessions
    ADD CONSTRAINT solinker_device_sessions_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_email_preferences
    ADD CONSTRAINT solinker_email_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_desktop_logins
    ADD CONSTRAINT solinker_desktop_logins_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_desktop_logins
    ADD CONSTRAINT solinker_desktop_logins_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.solinker_google_logins(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_google_logins
    ADD CONSTRAINT solinker_google_logins_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_invitation_delivery_attempts
    ADD CONSTRAINT solinker_invitation_delivery_attempts_invitation_id_fkey FOREIGN KEY (invitation_id) REFERENCES public.solinker_invitations(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_invitation_delivery_attempts
    ADD CONSTRAINT solinker_invitation_delivery_attempts_inviter_id_fkey FOREIGN KEY (inviter_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_invitation_reminders
    ADD CONSTRAINT solinker_invitation_reminders_invitation_id_fkey FOREIGN KEY (invitation_id) REFERENCES public.solinker_invitations(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_invitation_reminders
    ADD CONSTRAINT solinker_invitation_reminders_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_invitations
    ADD CONSTRAINT solinker_invitations_invitee_id_fkey FOREIGN KEY (invitee_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_invitations
    ADD CONSTRAINT solinker_invitations_inviter_id_fkey FOREIGN KEY (inviter_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_payment_orders
    ADD CONSTRAINT solinker_payment_orders_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_payment_orders
    ADD CONSTRAINT solinker_payment_orders_subscription_fk FOREIGN KEY (subscription_id) REFERENCES public.solinker_subscriptions(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_referral_codes
    ADD CONSTRAINT solinker_referral_codes_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_registration_verifications
    ADD CONSTRAINT solinker_registration_verifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_run_events
    ADD CONSTRAINT solinker_run_events_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.runs(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_subscription_commands
    ADD CONSTRAINT solinker_subscription_commands_actor_admin_id_fkey FOREIGN KEY (actor_admin_id) REFERENCES public.admin_users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_subscription_commands
    ADD CONSTRAINT solinker_subscription_commands_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.solinker_subscriptions(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_subscription_periods
    ADD CONSTRAINT solinker_subscription_periods_term_id_subscription_id_owne_fkey FOREIGN KEY (term_id, subscription_id, owner_id) REFERENCES public.solinker_subscription_terms(id, subscription_id, owner_id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_subscription_terms
    ADD CONSTRAINT solinker_subscription_terms_actor_admin_id_fkey FOREIGN KEY (actor_admin_id) REFERENCES public.admin_users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_subscription_terms
    ADD CONSTRAINT solinker_subscription_terms_payment_order_id_fkey FOREIGN KEY (payment_order_id) REFERENCES public.solinker_payment_orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_subscription_terms
    ADD CONSTRAINT solinker_subscription_terms_subscription_id_owner_id_fkey FOREIGN KEY (subscription_id, owner_id) REFERENCES public.solinker_subscriptions(id, owner_id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_subscriptions
    ADD CONSTRAINT solinker_subscriptions_created_by_admin_id_fkey FOREIGN KEY (created_by_admin_id) REFERENCES public.admin_users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_subscriptions
    ADD CONSTRAINT solinker_subscriptions_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_subscriptions
    ADD CONSTRAINT solinker_subscriptions_plan_version_id_fkey FOREIGN KEY (plan_version_id) REFERENCES public.subscription_plan_versions(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_task_webhooks
    ADD CONSTRAINT solinker_task_webhooks_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_api_usage_requests
    ADD CONSTRAINT solinker_usage_model_id_fkey FOREIGN KEY (model_id) REFERENCES public.ai_models(code) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_usage_recovery
    ADD CONSTRAINT solinker_usage_recovery_usage_id_fkey FOREIGN KEY (usage_id) REFERENCES public.solinker_api_usage_requests(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_usage_shadow_pricing
    ADD CONSTRAINT solinker_usage_shadow_pricing_usage_id_fkey FOREIGN KEY (usage_id) REFERENCES public.solinker_api_usage_requests(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_user_devices
    ADD CONSTRAINT solinker_user_devices_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_wallet_accounts
    ADD CONSTRAINT solinker_wallet_accounts_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_wallet_allocations
    ADD CONSTRAINT solinker_wallet_allocations_lot_id_account_id_fkey FOREIGN KEY (lot_id, account_id) REFERENCES public.solinker_wallet_lots(id, account_id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_wallet_allocations
    ADD CONSTRAINT solinker_wallet_allocations_reservation_id_account_id_fkey FOREIGN KEY (reservation_id, account_id) REFERENCES public.solinker_wallet_reservations(id, account_id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_wallet_events
    ADD CONSTRAINT solinker_wallet_events_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.solinker_wallet_accounts(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_wallet_events
    ADD CONSTRAINT solinker_wallet_events_legacy_entry_id_fkey FOREIGN KEY (legacy_entry_id) REFERENCES public.solinker_credit_ledger(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_wallet_events
    ADD CONSTRAINT solinker_wallet_events_lot_id_account_id_fkey FOREIGN KEY (lot_id, account_id) REFERENCES public.solinker_wallet_lots(id, account_id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_wallet_events
    ADD CONSTRAINT solinker_wallet_events_reservation_id_account_id_fkey FOREIGN KEY (reservation_id, account_id) REFERENCES public.solinker_wallet_reservations(id, account_id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_wallet_lots
    ADD CONSTRAINT solinker_wallet_lots_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.solinker_wallet_accounts(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_wallet_lots
    ADD CONSTRAINT solinker_wallet_lots_legacy_entry_id_fkey FOREIGN KEY (legacy_entry_id) REFERENCES public.solinker_credit_ledger(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_wallet_lots
    ADD CONSTRAINT solinker_wallet_lots_subscription_period_id_fkey FOREIGN KEY (subscription_period_id) REFERENCES public.solinker_subscription_periods(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_wallet_refunds
    ADD CONSTRAINT solinker_wallet_refunds_reservation_id_fkey FOREIGN KEY (reservation_id) REFERENCES public.solinker_wallet_reservations(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_wallet_reservations
    ADD CONSTRAINT solinker_wallet_reservations_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.solinker_wallet_accounts(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_wallet_reservations
    ADD CONSTRAINT solinker_wallet_reservations_usage_id_fkey FOREIGN KEY (usage_id) REFERENCES public.solinker_api_usage_requests(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.solinker_free_grants
    ADD CONSTRAINT solinker_free_grants_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_webhook_deliveries
    ADD CONSTRAINT solinker_webhook_deliveries_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.solinker_webhook_deliveries
    ADD CONSTRAINT solinker_webhook_deliveries_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.subscription_plan_versions
    ADD CONSTRAINT subscription_plan_versions_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.subscription_plans(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.subscription_plans
    ADD CONSTRAINT subscription_plans_active_version_fk FOREIGN KEY (active_version_id) REFERENCES public.subscription_plan_versions(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_device_id_devices_id_fk FOREIGN KEY (device_id) REFERENCES public.devices(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_owner_id_users_id_fk FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_script_id_scripts_id_fk FOREIGN KEY (script_id) REFERENCES public.scripts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.users_sessions
    ADD CONSTRAINT users_sessions_parent_id_fk FOREIGN KEY (_parent_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_memberships
    ADD CONSTRAINT workspace_memberships_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.workspace_memberships
    ADD CONSTRAINT workspace_memberships_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_owner_id_users_id_fk FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE SET NULL;

INSERT INTO public.subscription_plans (name,code,enabled) VALUES ('免费版','free',true);

INSERT INTO public.subscription_plan_versions (name,plan_id,revision,published,config)
  SELECT '免费版 v1',id,1,true,'{"currency":"CNY","priceCny":"0.00","termMonths":1,"grantEveryMonths":1,"creditsPerGrant":"1000.000000","creditExpiry":"period_end","tier":0,"limits":{"runsPerPeriod":100,"runsOveragePercent":0,"concurrentRuns":1,"runDevices":1,"minScheduleMinutes":60,"maxRunMinutes":30,"triggers":["schedule"],"httpWebhookOutput":false,"dataRetentionDays":7,"graceDays":0}}'::jsonb
  FROM public.subscription_plans WHERE code='free';

UPDATE public.subscription_plans p SET active_version_id=v.id
  FROM public.subscription_plan_versions v WHERE v.plan_id=p.id AND p.code='free';

-- 已经发布的内核：桌面端自动下载用的 m156 有 Apple 芯片的安装包；之后由后台维护。
INSERT INTO public.browser_kernels (milestone,chromium,mac_arm64,enabled) VALUES ('m156','156.0.8078.80',true,true);

INSERT INTO public.solinker_schema (id,version) VALUES (1,'20261109_remove_tidy');
`
