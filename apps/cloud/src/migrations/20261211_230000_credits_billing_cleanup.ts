import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = {
  compatible: false,
  deletes: '删除历史影子账簿（mode=shadow 的钱包账户/批次/预留/事件及影子订阅）、删除旧邀请中间表 solinker_credit_ledger、删除冗余计价快照列（sales_snapshot、wallet_reservations.quote），并将 solinker_usage_shadow_pricing 重命名为 solinker_usage_pricing。',
}

/**
 * 积分与计费体系收口（P1 + P2，2026-12-11）：
 *
 * 1. 清除历史 shadow 双轨：删除 mode='shadow' 的钱包与订阅记录；移除 wallet_accounts.mode 与
 *    subscriptions 的 mode/auto_renew/cancel_at_end/created_by_admin_id；收敛 subscription_terms.source
 *    与 subscription_commands.kind 约束并更新触发器。
 * 2. 消除冗余快照与误导命名：solinker_usage_shadow_pricing → solinker_usage_pricing，
 *    shadow_credits → priced_credits，删除冗余列 sales_snapshot 与 solinker_wallet_reservations.quote。
 * 3. 统一积分来源：solinker_wallet_lots 增加显式 source_type 与 invitation_id 外键，删除中间表
 *    solinker_credit_ledger 及 legacy_entry_id。
 * 4. 独立计费设置：新建单行表 solinker_billing_settings（承载相对消耗基准模型与邀请奖励额度），
 *    从 model_policy 移除 cost_baseline_model_id。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  -- 1. Disable wallet/subscription/pricing immutability & conservation triggers during migration.
  ALTER TABLE solinker_wallet_accounts DISABLE TRIGGER ALL;
  ALTER TABLE solinker_wallet_lots DISABLE TRIGGER ALL;
  ALTER TABLE solinker_wallet_events DISABLE TRIGGER ALL;
  ALTER TABLE solinker_wallet_reservations DISABLE TRIGGER ALL;
  ALTER TABLE solinker_wallet_allocations DISABLE TRIGGER ALL;
  ALTER TABLE solinker_wallet_refunds DISABLE TRIGGER ALL;
  ALTER TABLE solinker_subscriptions DISABLE TRIGGER ALL;
  ALTER TABLE solinker_subscription_terms DISABLE TRIGGER ALL;
  ALTER TABLE solinker_subscription_periods DISABLE TRIGGER ALL;
  ALTER TABLE solinker_subscription_commands DISABLE TRIGGER ALL;
  ALTER TABLE solinker_usage_shadow_pricing DISABLE TRIGGER ALL;

  -- 2. Remove any historical shadow-mode wallet and subscription data.
  DELETE FROM solinker_wallet_refunds
  WHERE reservation_id IN (
    SELECT r.id FROM solinker_wallet_reservations r
    JOIN solinker_wallet_accounts a ON a.id = r.account_id
    WHERE a.mode = 'shadow'
  );
  DELETE FROM solinker_wallet_events
  WHERE account_id IN (SELECT id FROM solinker_wallet_accounts WHERE mode = 'shadow');
  DELETE FROM solinker_wallet_allocations
  WHERE account_id IN (SELECT id FROM solinker_wallet_accounts WHERE mode = 'shadow');
  DELETE FROM solinker_wallet_reservations
  WHERE account_id IN (SELECT id FROM solinker_wallet_accounts WHERE mode = 'shadow');
  DELETE FROM solinker_wallet_lots
  WHERE account_id IN (SELECT id FROM solinker_wallet_accounts WHERE mode = 'shadow');
  DELETE FROM solinker_wallet_accounts WHERE mode = 'shadow';

  DELETE FROM solinker_subscription_commands
  WHERE subscription_id IN (SELECT id FROM solinker_subscriptions WHERE mode = 'shadow');
  DELETE FROM solinker_subscription_reminders
  WHERE subscription_id IN (SELECT id FROM solinker_subscriptions WHERE mode = 'shadow');
  DELETE FROM solinker_subscription_periods
  WHERE subscription_id IN (SELECT id FROM solinker_subscriptions WHERE mode = 'shadow');
  DELETE FROM solinker_subscription_terms
  WHERE subscription_id IN (SELECT id FROM solinker_subscriptions WHERE mode = 'shadow');
  DELETE FROM solinker_subscriptions WHERE mode = 'shadow';

  -- 3. Single-book wallet accounts.
  ALTER TABLE solinker_wallet_accounts
    DROP CONSTRAINT solinker_wallet_accounts_owner_id_mode_key,
    DROP CONSTRAINT solinker_wallet_accounts_mode_check,
    DROP COLUMN mode,
    ADD CONSTRAINT solinker_wallet_accounts_owner_id_key UNIQUE (owner_id);

  CREATE OR REPLACE FUNCTION public.solinker_wallet_account_identity() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF ROW(NEW.id, NEW.owner_id, NEW.created_at) IS DISTINCT FROM ROW(OLD.id, OLD.owner_id, OLD.created_at) THEN
      RAISE EXCEPTION 'Wallet account identity is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END; $$;

  -- 4. Single-book subscriptions (paid / redeemed only; no shadow simulation or auto-renew).
  DROP INDEX solinker_subscriptions_one_active_idx;
  DROP INDEX solinker_subscriptions_one_scheduled_idx;
  ALTER TABLE solinker_subscriptions
    DROP CONSTRAINT solinker_subscriptions_creator_check,
    DROP CONSTRAINT solinker_subscriptions_mode_check,
    DROP CONSTRAINT solinker_subscriptions_check1,
    DROP CONSTRAINT solinker_subscriptions_created_by_admin_id_fkey,
    DROP COLUMN mode,
    DROP COLUMN auto_renew,
    DROP COLUMN cancel_at_end,
    DROP COLUMN created_by_admin_id;
  CREATE UNIQUE INDEX solinker_subscriptions_one_active_idx ON public.solinker_subscriptions USING btree (owner_id) WHERE ((status)::text = 'active'::text);
  CREATE UNIQUE INDEX solinker_subscriptions_one_scheduled_idx ON public.solinker_subscriptions USING btree (owner_id) WHERE ((status)::text = 'scheduled'::text);

  ALTER TABLE solinker_subscription_terms
    DROP CONSTRAINT solinker_subscription_terms_source_check,
    DROP CONSTRAINT solinker_subscription_terms_actor_admin_id_fkey,
    DROP COLUMN actor_admin_id,
    ADD CONSTRAINT solinker_subscription_terms_source_check CHECK (
      ((source)::text = 'payment'::text AND payment_order_id IS NOT NULL AND redemption_id IS NULL)
      OR ((source)::text = 'redeem'::text AND payment_order_id IS NULL AND redemption_id IS NOT NULL)
    );

  ALTER TABLE solinker_subscription_commands
    DROP CONSTRAINT solinker_subscription_commands_kind_check,
    ADD CONSTRAINT solinker_subscription_commands_kind_check CHECK ((kind)::text = 'terminate'::text);

  CREATE OR REPLACE FUNCTION public.solinker_subscription_identity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Subscription history is immutable' USING ERRCODE='23514'; END IF;
    IF TG_OP='INSERT' THEN
      IF NOT (
        EXISTS(SELECT 1 FROM solinker_payment_orders o WHERE o.owner_id=NEW.owner_id
          AND o.kind='subscription' AND o.status='pending' AND o.frozen_config->>'versionId'=NEW.plan_version_id::text
          AND o.frozen_config->'config'=NEW.frozen_config AND o.frozen_config->>'code'=NEW.plan_code
          AND o.frozen_config->>'name'=NEW.plan_name AND o.frozen_config->>'revision'=NEW.plan_revision::text)
        OR
        EXISTS(SELECT 1 FROM solinker_redemption_batches b JOIN solinker_redemption_codes c ON c.batch_id=b.id
          WHERE b.kind='subscription' AND b.status='active' AND c.status='active'
            AND NOT EXISTS(SELECT 1 FROM solinker_redemption_redemptions r WHERE r.code_id=c.id)
            AND (b.expires_at IS NULL OR b.expires_at > transaction_timestamp())
            AND b.frozen_plan->>'versionId'=NEW.plan_version_id::text
            AND b.frozen_plan->'config'=NEW.frozen_config AND b.frozen_plan->>'code'=NEW.plan_code
            AND b.frozen_plan->>'name'=NEW.plan_name AND b.frozen_plan->>'revision'=NEW.plan_revision::text)
      ) THEN
        RAISE EXCEPTION 'Subscription must originate from a frozen payment order or redemption batch' USING ERRCODE='23514'; END IF;
    ELSE
      IF ROW(NEW.id,NEW.owner_id,NEW.plan_version_id,NEW.plan_code,NEW.plan_name,NEW.plan_revision,NEW.frozen_config,NEW.anchor_at,NEW.created_at)
        IS DISTINCT FROM ROW(OLD.id,OLD.owner_id,OLD.plan_version_id,OLD.plan_code,OLD.plan_name,OLD.plan_revision,OLD.frozen_config,OLD.anchor_at,OLD.created_at)
        OR NEW.coverage_end_at<OLD.coverage_end_at THEN
        RAISE EXCEPTION 'Subscription accepted terms are immutable' USING ERRCODE='23514'; END IF;
      IF OLD.status IN ('expired','canceled') AND ROW(NEW.status,NEW.coverage_end_at)
        IS DISTINCT FROM ROW(OLD.status,OLD.coverage_end_at) THEN
        RAISE EXCEPTION 'Ended subscriptions cannot be renewed' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
  END; $$;

  CREATE OR REPLACE FUNCTION public.solinker_paid_term_conservation() RETURNS trigger LANGUAGE plpgsql AS $$
  DECLARE sid uuid;
  BEGIN
    IF TG_TABLE_NAME IN ('solinker_payment_orders', 'solinker_redemption_redemptions') THEN sid=NEW.subscription_id;
    ELSIF TG_TABLE_NAME='solinker_subscriptions' THEN sid=NEW.id;
    ELSE sid=NEW.subscription_id; END IF;
    IF sid IS NOT NULL AND EXISTS(
      SELECT 1 FROM solinker_subscriptions s
      JOIN solinker_subscription_terms t ON t.subscription_id=s.id
      LEFT JOIN solinker_payment_orders o ON o.id=t.payment_order_id
      LEFT JOIN solinker_redemption_redemptions r ON r.id=t.redemption_id
      WHERE s.id=sid AND NOT (
        (t.source='payment' AND o.id IS NOT NULL AND o.status='paid'
          AND o.owner_id=s.owner_id AND o.subscription_id=s.id AND o.kind='subscription'
          AND o.frozen_config->'config'=t.config AND o.frozen_config->>'versionId'=s.plan_version_id::text)
        OR
        (t.source='redeem' AND r.id IS NOT NULL
          AND r.owner_id=s.owner_id AND r.subscription_id=s.id AND r.kind='subscription'
          AND r.frozen_config->'config'=t.config AND r.frozen_config->>'versionId'=s.plan_version_id::text)
      )
    ) THEN
      RAISE EXCEPTION 'Each subscription term requires a distinct fulfilled payment or redemption' USING ERRCODE='23514';
    END IF;
    IF TG_TABLE_NAME='solinker_payment_orders' THEN
      IF NEW.status='paid' AND NEW.kind='subscription' AND
      NOT EXISTS(SELECT 1 FROM solinker_subscription_terms WHERE payment_order_id=NEW.id AND subscription_id=NEW.subscription_id) THEN
        RAISE EXCEPTION 'Paid subscription order requires its term' USING ERRCODE='23514';
      END IF;
    END IF;
    IF TG_TABLE_NAME='solinker_redemption_redemptions' THEN
      IF NEW.kind='subscription' AND
      NOT EXISTS(SELECT 1 FROM solinker_subscription_terms WHERE redemption_id=NEW.id AND subscription_id=NEW.subscription_id) THEN
        RAISE EXCEPTION 'Redeemed subscription requires its term' USING ERRCODE='23514';
      END IF;
    END IF;
    RETURN NULL;
  END; $$;

  -- 5. Rename solinker_usage_shadow_pricing → solinker_usage_pricing & remove duplicate JSON snapshots.
  DROP TRIGGER solinker_protect_shadow_pricing_snapshot ON solinker_usage_shadow_pricing;
  DROP FUNCTION solinker_protect_shadow_pricing_snapshot();
  ALTER TABLE solinker_usage_shadow_pricing RENAME TO solinker_usage_pricing;
  ALTER TABLE solinker_usage_pricing RENAME COLUMN shadow_credits TO priced_credits;
  ALTER TABLE solinker_usage_pricing DROP COLUMN sales_snapshot;

  CREATE FUNCTION public.solinker_protect_usage_pricing_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF ROW(NEW.usage_id, NEW.snapshot, NEW.created_at)
      IS DISTINCT FROM ROW(OLD.usage_id, OLD.snapshot, OLD.created_at) THEN
      RAISE EXCEPTION 'Usage pricing snapshots are immutable' USING ERRCODE='23514'; END IF;
    IF OLD.settled_at IS NOT NULL AND ROW(NEW.priced_credits, NEW.procurement_cost, NEW.sales_state, NEW.procurement_state,
      NEW.sales_unknown_reason, NEW.procurement_unknown_reason, NEW.settled_at) IS DISTINCT FROM
      ROW(OLD.priced_credits, OLD.procurement_cost, OLD.sales_state, OLD.procurement_state,
      OLD.sales_unknown_reason, OLD.procurement_unknown_reason, OLD.settled_at) THEN
      RAISE EXCEPTION 'Settled usage pricing results are immutable' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END; $$;
  CREATE TRIGGER solinker_protect_usage_pricing_snapshot BEFORE UPDATE ON solinker_usage_pricing
    FOR EACH ROW EXECUTE FUNCTION solinker_protect_usage_pricing_snapshot();

  DROP TRIGGER solinker_wallet_shadow_only ON solinker_wallet_reservations;
  DROP FUNCTION solinker_wallet_shadow_only();
  ALTER TABLE solinker_wallet_reservations
    DROP CONSTRAINT solinker_wallet_reservations_quote_check,
    DROP COLUMN quote;

  CREATE FUNCTION public.solinker_wallet_reservation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NOT EXISTS(
      SELECT 1 FROM solinker_wallet_accounts a JOIN solinker_api_usage_requests u ON u.id=NEW.usage_id
      WHERE a.id=NEW.account_id AND u.scope='workspace' AND u.actor_user_id=a.owner_id
    ) THEN RAISE EXCEPTION 'Wallet usage owner mismatch' USING ERRCODE='23514'; END IF;
    IF TG_OP='UPDATE' AND ROW(NEW.account_id, NEW.usage_id, NEW.requested_credits)
      IS DISTINCT FROM ROW(OLD.account_id, OLD.usage_id, OLD.requested_credits) THEN
      RAISE EXCEPTION 'Wallet reservation identity is immutable' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' AND NEW.deadline_at>OLD.deadline_at THEN
      RAISE EXCEPTION 'Wallet reconciliation deadline cannot be extended' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' AND OLD.status NOT IN ('reserved','pending_reconciliation') AND
      ROW(NEW.status, NEW.settled_credits, NEW.unfunded_credits, NEW.settled_at) IS DISTINCT FROM
      ROW(OLD.status, OLD.settled_credits, OLD.unfunded_credits, OLD.settled_at) THEN
      RAISE EXCEPTION 'Wallet settlement decision is final' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END; $$;
  CREATE TRIGGER solinker_wallet_reservation_guard BEFORE INSERT OR UPDATE ON solinker_wallet_reservations
    FOR EACH ROW EXECUTE FUNCTION solinker_wallet_reservation_guard();

  -- 6. Unify wallet lot sources (explicit source_type + invitation_id) and drop solinker_credit_ledger.
  ALTER TABLE solinker_wallet_lots
    ADD COLUMN source_type varchar(24),
    ADD COLUMN invitation_id uuid REFERENCES solinker_invitations(id) ON DELETE RESTRICT;

  UPDATE solinker_wallet_lots l
  SET invitation_id = c.invitation_id
  FROM solinker_credit_ledger c
  WHERE l.legacy_entry_id = c.id;

  UPDATE solinker_wallet_lots SET source_type = CASE
    WHEN subscription_period_id IS NOT NULL THEN 'subscription'
    WHEN legacy_entry_id IS NOT NULL OR invitation_id IS NOT NULL OR source_key LIKE 'invitation:%' THEN 'invitation'
    WHEN source_key LIKE 'adjustment:free:%' OR source_key LIKE 'free_monthly:%' THEN 'free_monthly'
    WHEN source_key LIKE 'payment:%' THEN 'payment'
    WHEN source_key LIKE 'redemption:%' THEN 'redemption'
    ELSE 'adjustment'
  END;

  ALTER TABLE solinker_wallet_lots
    ALTER COLUMN source_type SET NOT NULL,
    ADD CONSTRAINT solinker_wallet_lots_source_type_check
      CHECK (source_type IN ('subscription', 'free_monthly', 'payment', 'redemption', 'invitation', 'adjustment')),
    ADD CONSTRAINT solinker_wallet_lots_subscription_source_check
      CHECK ((source_type = 'subscription') = (subscription_period_id IS NOT NULL)),
    ADD CONSTRAINT solinker_wallet_lots_invitation_source_check
      CHECK (source_type = 'invitation' OR invitation_id IS NULL);
  CREATE INDEX solinker_wallet_lots_invitation_idx ON solinker_wallet_lots (invitation_id) WHERE invitation_id IS NOT NULL;

  ALTER TABLE solinker_wallet_lots
    DROP CONSTRAINT solinker_wallet_lots_legacy_entry_id_fkey,
    DROP COLUMN legacy_entry_id;
  ALTER TABLE solinker_wallet_events
    DROP CONSTRAINT solinker_wallet_events_legacy_entry_id_fkey,
    DROP COLUMN legacy_entry_id;
  DROP TABLE solinker_credit_ledger;
  DROP FUNCTION solinker_credit_ledger_immutable();

  CREATE OR REPLACE FUNCTION public.solinker_wallet_lot_identity() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF ROW(NEW.id, NEW.account_id, NEW.source_type, NEW.source_key, NEW.subscription_period_id, NEW.invitation_id, NEW.granted_credits, NEW.expires_at, NEW.created_at)
      IS DISTINCT FROM ROW(OLD.id, OLD.account_id, OLD.source_type, OLD.source_key, OLD.subscription_period_id, OLD.invitation_id, OLD.granted_credits, OLD.expires_at, OLD.created_at) THEN
      RAISE EXCEPTION 'Wallet lot grant identity and expiry are immutable' USING ERRCODE='23514';
    END IF;
    IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
      RAISE EXCEPTION 'Wallet lot revocation is final' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END; $$;

  CREATE OR REPLACE FUNCTION public.solinker_subscription_wallet_guard() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP='UPDATE' AND NEW.subscription_period_id IS DISTINCT FROM OLD.subscription_period_id THEN
      RAISE EXCEPTION 'Wallet subscription source is immutable' USING ERRCODE='23514'; END IF;
    IF NEW.subscription_period_id IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM solinker_subscription_periods p JOIN solinker_subscriptions s ON s.id=p.subscription_id
        JOIN solinker_wallet_accounts a ON a.id=NEW.account_id
      WHERE p.id=NEW.subscription_period_id AND p.owner_id=a.owner_id
        AND NEW.source_type='subscription' AND NEW.invitation_id IS NULL AND NEW.source_key='subscription:'||p.id
        AND p.state='granted' AND p.granted_at IS NOT NULL AND NEW.granted_credits=p.credits AND NEW.expires_at=p.expires_at
    ) THEN RAISE EXCEPTION 'Subscription wallet grant does not match its frozen period' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END; $$;

  -- Allow zero inviter reward if configured off in billing settings.
  ALTER TABLE solinker_invitations
    DROP CONSTRAINT solinker_invitations_reward_credits_check,
    ADD CONSTRAINT solinker_invitations_reward_credits_check CHECK (reward_credits >= 0);

  -- 7. Standalone billing settings table (moves cost_baseline_model_id out of model_policy & stores invitation rewards).
  CREATE TABLE solinker_billing_settings (
    id integer PRIMARY KEY CHECK (id = 1),
    cost_baseline_model_id integer REFERENCES ai_models(id) ON DELETE SET NULL,
    invitation_reward_credits integer NOT NULL DEFAULT 500 CHECK (invitation_reward_credits >= 0),
    invitee_reward_credits integer NOT NULL DEFAULT 200 CHECK (invitee_reward_credits >= 0),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_by_admin_id integer REFERENCES admin_users(id) ON DELETE SET NULL
  );
  INSERT INTO solinker_billing_settings (id, cost_baseline_model_id, invitation_reward_credits, invitee_reward_credits)
  VALUES (1, (SELECT cost_baseline_model_id FROM model_policy WHERE id = 1), 500, 200);

  DROP INDEX IF EXISTS model_policy_cost_baseline_model_idx;
  ALTER TABLE model_policy
    DROP CONSTRAINT IF EXISTS model_policy_cost_baseline_model_id_ai_models_id_fk,
    DROP COLUMN cost_baseline_model_id;

  -- 8. Re-enable all triggers and advance schema version.
  ALTER TABLE solinker_wallet_accounts ENABLE TRIGGER ALL;
  ALTER TABLE solinker_wallet_lots ENABLE TRIGGER ALL;
  ALTER TABLE solinker_wallet_events ENABLE TRIGGER ALL;
  ALTER TABLE solinker_wallet_reservations ENABLE TRIGGER ALL;
  ALTER TABLE solinker_wallet_allocations ENABLE TRIGGER ALL;
  ALTER TABLE solinker_wallet_refunds ENABLE TRIGGER ALL;
  ALTER TABLE solinker_subscriptions ENABLE TRIGGER ALL;
  ALTER TABLE solinker_subscription_terms ENABLE TRIGGER ALL;
  ALTER TABLE solinker_subscription_periods ENABLE TRIGGER ALL;
  ALTER TABLE solinker_subscription_commands ENABLE TRIGGER ALL;
  ALTER TABLE solinker_usage_pricing ENABLE TRIGGER ALL;

  UPDATE public.solinker_schema SET version = '20261211_230000_credits_billing_cleanup' WHERE id = 1;
  `)
}

export async function down(_: MigrateDownArgs): Promise<void> {
  throw new Error('积分与计费体系收口不可回退：影子账簿与旧邀请账本已删除，请从迁移前备份恢复')
}
