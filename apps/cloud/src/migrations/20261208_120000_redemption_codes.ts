import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Adds redemption code tables, a nullable `redemption_id` on subscription terms, and widens the
// actual-term conservation guard to accept redeemed subscription terms alongside paid ones.
export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE public.solinker_redemption_batches (
    id uuid NOT NULL PRIMARY KEY,
    name varchar(120) NOT NULL,
    kind varchar(16) NOT NULL CHECK (kind IN ('credits', 'subscription')),
    mode varchar(24) NOT NULL CHECK (mode IN ('single_use_batch', 'shared_code')),
    status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
    credits numeric(48,6),
    valid_days integer,
    plan_version_id integer REFERENCES public.subscription_plan_versions(id) ON DELETE RESTRICT,
    frozen_plan jsonb,
    max_uses_per_code integer NOT NULL CHECK (max_uses_per_code >= 1),
    max_uses_per_user integer CHECK (max_uses_per_user IS NULL OR max_uses_per_user >= 1),
    expires_at timestamp with time zone,
    note text NOT NULL DEFAULT '',
    created_by_admin_id integer REFERENCES public.admin_users(id) ON DELETE SET NULL,
    created_at timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT solinker_redemption_batches_payload_check CHECK (
      (kind = 'credits' AND credits IS NOT NULL AND credits > 0
        AND (valid_days IS NULL OR (valid_days >= 1 AND valid_days <= 3650))
        AND plan_version_id IS NULL AND frozen_plan IS NULL)
      OR
      (kind = 'subscription' AND credits IS NULL AND valid_days IS NULL
        AND plan_version_id IS NOT NULL AND frozen_plan IS NOT NULL)
    )
  );
  CREATE INDEX solinker_redemption_batches_created_idx
    ON public.solinker_redemption_batches USING btree (created_at DESC, id DESC);

  CREATE TABLE public.solinker_redemption_codes (
    id uuid NOT NULL PRIMARY KEY,
    batch_id uuid NOT NULL REFERENCES public.solinker_redemption_batches(id) ON DELETE RESTRICT,
    code varchar(64) NOT NULL,
    normalized_code varchar(64) NOT NULL UNIQUE,
    status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
    max_uses integer NOT NULL CHECK (max_uses >= 1),
    used_count integer NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses),
    created_at timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamp with time zone NOT NULL DEFAULT clock_timestamp()
  );
  CREATE INDEX solinker_redemption_codes_batch_idx
    ON public.solinker_redemption_codes USING btree (batch_id, created_at DESC, id DESC);

  CREATE TABLE public.solinker_redemption_redemptions (
    id uuid NOT NULL PRIMARY KEY,
    code_id uuid NOT NULL REFERENCES public.solinker_redemption_codes(id) ON DELETE RESTRICT,
    batch_id uuid NOT NULL REFERENCES public.solinker_redemption_batches(id) ON DELETE RESTRICT,
    owner_id integer NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    kind varchar(16) NOT NULL CHECK (kind IN ('credits', 'subscription')),
    credits numeric(48,6),
    credits_expires_at timestamp with time zone,
    wallet_lot_id uuid REFERENCES public.solinker_wallet_lots(id) ON DELETE RESTRICT,
    subscription_id uuid REFERENCES public.solinker_subscriptions(id) ON DELETE RESTRICT,
    subscription_effect varchar(16),
    subscription_starts_at timestamp with time zone,
    subscription_ends_at timestamp with time zone,
    frozen_config jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT solinker_redemption_redemptions_payload_check CHECK (
      (kind = 'credits' AND credits IS NOT NULL AND credits > 0 AND wallet_lot_id IS NOT NULL
        AND subscription_id IS NULL AND subscription_effect IS NULL
        AND subscription_starts_at IS NULL AND subscription_ends_at IS NULL)
      OR
      (kind = 'subscription' AND credits IS NULL AND credits_expires_at IS NULL AND wallet_lot_id IS NULL
        AND subscription_id IS NOT NULL AND subscription_effect IN ('activate', 'extend', 'queue')
        AND subscription_starts_at IS NOT NULL AND subscription_ends_at IS NOT NULL
        AND subscription_ends_at > subscription_starts_at)
    )
  );
  CREATE INDEX solinker_redemption_redemptions_owner_idx
    ON public.solinker_redemption_redemptions USING btree (owner_id, created_at DESC, id DESC);
  CREATE INDEX solinker_redemption_redemptions_batch_owner_idx
    ON public.solinker_redemption_redemptions USING btree (batch_id, owner_id);
  CREATE INDEX solinker_redemption_redemptions_code_owner_idx
    ON public.solinker_redemption_redemptions USING btree (code_id, owner_id);
  CREATE TRIGGER solinker_redemption_redemptions_immutable
    BEFORE DELETE OR UPDATE ON public.solinker_redemption_redemptions
    FOR EACH ROW EXECUTE FUNCTION public.solinker_wallet_immutable();

  ALTER TABLE public.solinker_subscription_terms
    ADD COLUMN redemption_id uuid REFERENCES public.solinker_redemption_redemptions(id) ON DELETE RESTRICT;
  CREATE UNIQUE INDEX solinker_subscription_terms_redemption_id_idx
    ON public.solinker_subscription_terms USING btree (redemption_id) WHERE (redemption_id IS NOT NULL);

  ALTER TABLE public.solinker_subscription_terms DROP CONSTRAINT solinker_subscription_terms_source_check;
  ALTER TABLE public.solinker_subscription_terms ADD CONSTRAINT solinker_subscription_terms_source_check CHECK (
    (((source)::text = 'manual'::text) AND (actor_admin_id IS NOT NULL) AND (payment_order_id IS NULL) AND (redemption_id IS NULL))
    OR (((source)::text = 'auto'::text) AND (actor_admin_id IS NULL) AND (payment_order_id IS NULL) AND (redemption_id IS NULL))
    OR (((source)::text = 'payment'::text) AND (actor_admin_id IS NULL) AND (payment_order_id IS NOT NULL) AND (redemption_id IS NULL))
    OR (((source)::text = 'redeem'::text) AND (actor_admin_id IS NULL) AND (payment_order_id IS NULL) AND (redemption_id IS NOT NULL))
  );

  CREATE OR REPLACE FUNCTION public.solinker_paid_term_conservation() RETURNS trigger
      LANGUAGE plpgsql
      AS $$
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
      WHERE s.id=sid AND s.mode='actual' AND NOT (
        (t.source='payment' AND o.id IS NOT NULL AND o.status='paid'
          AND o.owner_id=s.owner_id AND o.subscription_id=s.id AND o.kind='subscription'
          AND o.frozen_config->'config'=t.config AND o.frozen_config->>'versionId'=s.plan_version_id::text)
        OR
        (t.source='redeem' AND r.id IS NOT NULL
          AND r.owner_id=s.owner_id AND r.subscription_id=s.id AND r.kind='subscription'
          AND r.frozen_config->'config'=t.config AND r.frozen_config->>'versionId'=s.plan_version_id::text)
      )
    ) THEN
      RAISE EXCEPTION 'Each actual subscription term requires a distinct fulfilled payment or redemption' USING ERRCODE='23514';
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

  CREATE OR REPLACE FUNCTION public.solinker_subscription_identity_guard() RETURNS trigger
      LANGUAGE plpgsql
      AS $$
  BEGIN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Subscription history is immutable' USING ERRCODE='23514'; END IF;
    IF TG_OP='INSERT' THEN
      IF NEW.mode='shadow' AND NOT EXISTS(SELECT 1 FROM subscription_plan_versions v JOIN subscription_plans p ON p.id=v.plan_id
        WHERE v.id=NEW.plan_version_id AND v.published AND p.enabled AND p.active_version_id=v.id
          AND v.config=NEW.frozen_config AND p.code=NEW.plan_code AND p.name=NEW.plan_name AND v.revision=NEW.plan_revision) THEN
        RAISE EXCEPTION 'Subscription must freeze the current published plan' USING ERRCODE='23514'; END IF;
      IF NEW.mode='actual' AND NOT (
        EXISTS(SELECT 1 FROM solinker_payment_orders o WHERE o.owner_id=NEW.owner_id
          AND o.kind='subscription' AND o.status='pending' AND o.frozen_config->>'versionId'=NEW.plan_version_id::text
          AND o.frozen_config->'config'=NEW.frozen_config AND o.frozen_config->>'code'=NEW.plan_code
          AND o.frozen_config->>'name'=NEW.plan_name AND o.frozen_config->>'revision'=NEW.plan_revision::text)
        OR
        EXISTS(SELECT 1 FROM solinker_redemption_batches b JOIN solinker_redemption_codes c ON c.batch_id=b.id
          WHERE b.kind='subscription' AND b.status='active' AND c.status='active'
            AND c.used_count < c.max_uses AND (b.expires_at IS NULL OR b.expires_at > transaction_timestamp())
            AND b.frozen_plan->>'versionId'=NEW.plan_version_id::text
            AND b.frozen_plan->'config'=NEW.frozen_config AND b.frozen_plan->>'code'=NEW.plan_code
            AND b.frozen_plan->>'name'=NEW.plan_name AND b.frozen_plan->>'revision'=NEW.plan_revision::text)
      ) THEN
        RAISE EXCEPTION 'Actual subscription must originate from a frozen payment order or redemption batch' USING ERRCODE='23514'; END IF;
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

  CREATE CONSTRAINT TRIGGER solinker_redeemed_subscription_conservation
    AFTER INSERT ON public.solinker_redemption_redemptions
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.solinker_paid_term_conservation();
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261208_120000_redemption_codes' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DROP TRIGGER IF EXISTS solinker_redeemed_subscription_conservation ON public.solinker_redemption_redemptions;

  CREATE OR REPLACE FUNCTION public.solinker_subscription_identity_guard() RETURNS trigger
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

  CREATE OR REPLACE FUNCTION public.solinker_paid_term_conservation() RETURNS trigger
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

  ALTER TABLE public.solinker_subscription_terms DROP CONSTRAINT solinker_subscription_terms_source_check;
  DROP INDEX IF EXISTS public.solinker_subscription_terms_redemption_id_idx;
  ALTER TABLE public.solinker_subscription_terms DROP COLUMN redemption_id;
  ALTER TABLE public.solinker_subscription_terms ADD CONSTRAINT solinker_subscription_terms_source_check CHECK (
    (((source)::text = 'manual'::text) AND (actor_admin_id IS NOT NULL) AND (payment_order_id IS NULL))
    OR (((source)::text = 'auto'::text) AND (actor_admin_id IS NULL) AND (payment_order_id IS NULL))
    OR (((source)::text = 'payment'::text) AND (actor_admin_id IS NULL) AND (payment_order_id IS NOT NULL))
  );

  DROP TABLE public.solinker_redemption_redemptions;
  DROP TABLE public.solinker_redemption_codes;
  DROP TABLE public.solinker_redemption_batches;
  `)
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261207_220000_task_orchestration' WHERE id = 1`)
}
