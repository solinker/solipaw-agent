import { type MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = {
  compatible: false,
  deletes: '原单项批次和兑换字段转入逐项明细。组合兑换无法降级为单项，恢复前请核对备份和新增权益。',
}

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE solinker_redemption_batches
    ADD COLUMN request_id uuid NOT NULL DEFAULT gen_random_uuid(),
    ADD COLUMN request_hash text NOT NULL DEFAULT '',
    ADD UNIQUE (created_by_admin_id,request_id);
  ALTER TABLE solinker_redemption_codes ADD UNIQUE(id,batch_id);
  ALTER TABLE solinker_redemption_redemptions
    ADD COLUMN request_id uuid NOT NULL DEFAULT gen_random_uuid(),
    ADD COLUMN request_hash text NOT NULL DEFAULT '',
    ADD UNIQUE (owner_id,request_id), ADD UNIQUE(id,batch_id,owner_id),
    ADD FOREIGN KEY(code_id,batch_id) REFERENCES solinker_redemption_codes(id,batch_id);

  CREATE TABLE solinker_redemption_batch_items (
    batch_id uuid NOT NULL REFERENCES solinker_redemption_batches(id),
    kind text NOT NULL CHECK (kind IN ('credits','subscription','runs','storage')),
    benefit jsonb NOT NULL CHECK (jsonb_typeof(benefit)='object' AND benefit ? 'kind' AND benefit->>'kind'=kind),
    plan_version_id integer REFERENCES subscription_plan_versions(id),
    PRIMARY KEY(batch_id,kind),
    CHECK ((kind='subscription')=(plan_version_id IS NOT NULL))
  );
  INSERT INTO solinker_redemption_batch_items (batch_id,kind,benefit,plan_version_id)
    SELECT id,kind,CASE WHEN kind='credits' THEN
      jsonb_build_object('kind',kind,'credits',credits::text,'validDays',valid_days)
      ELSE jsonb_build_object('kind',kind,'plan',frozen_plan) END,plan_version_id
    FROM solinker_redemption_batches;
  CREATE FUNCTION solinker_freeze_issued_benefits() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF EXISTS(SELECT 1 FROM solinker_redemption_codes WHERE batch_id=NEW.batch_id)
      THEN RAISE EXCEPTION 'Issued benefits are immutable' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END; $$;
  CREATE TRIGGER solinker_freeze_issued_benefits BEFORE INSERT ON solinker_redemption_batch_items
    FOR EACH ROW EXECUTE FUNCTION solinker_freeze_issued_benefits();
  CREATE TRIGGER solinker_frozen_benefit BEFORE UPDATE OR DELETE ON solinker_redemption_batch_items
    FOR EACH ROW EXECUTE FUNCTION solinker_wallet_immutable();

  CREATE TABLE solinker_redemption_items (
    id uuid PRIMARY KEY, redemption_id uuid NOT NULL, batch_id uuid NOT NULL, owner_id integer NOT NULL,
    kind text NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz,
    wallet_lot_id uuid UNIQUE REFERENCES solinker_wallet_lots(id),
    subscription_id uuid REFERENCES solinker_subscriptions(id),
    subscription_effect text CHECK (subscription_effect IN ('activate','extend','queue')),
    frozen_plan jsonb,
    UNIQUE (redemption_id,kind),
    FOREIGN KEY (redemption_id,batch_id,owner_id) REFERENCES solinker_redemption_redemptions(id,batch_id,owner_id),
    FOREIGN KEY (batch_id,kind) REFERENCES solinker_redemption_batch_items(batch_id,kind),
    CHECK ((kind='credits')=(wallet_lot_id IS NOT NULL)),
    CHECK ((kind='subscription')=(subscription_id IS NOT NULL)
       AND (kind='subscription')=(subscription_effect IS NOT NULL) AND (kind='subscription')=(frozen_plan IS NOT NULL)),
    CHECK ((kind='credits' AND ends_at IS NULL) OR (ends_at IS NOT NULL AND ends_at>starts_at))
  );
  -- Reuse the original receipt UUID as its sole item's UUID. Every existing term keeps its source.
  INSERT INTO solinker_redemption_items
    SELECT id,id,batch_id,owner_id,kind,coalesce(subscription_starts_at,created_at),
      coalesce(subscription_ends_at,credits_expires_at),wallet_lot_id,subscription_id,subscription_effect,
      CASE WHEN kind='subscription' THEN frozen_config END FROM solinker_redemption_redemptions;
  CREATE TRIGGER solinker_redemption_items_immutable BEFORE UPDATE OR DELETE ON solinker_redemption_items
    FOR EACH ROW EXECUTE FUNCTION solinker_wallet_immutable();

  ALTER TABLE solinker_subscription_terms DROP CONSTRAINT solinker_subscription_terms_redemption_id_fkey;
  ALTER TABLE solinker_subscription_terms RENAME COLUMN redemption_id TO redemption_item_id;
  ALTER TABLE solinker_subscription_terms ADD FOREIGN KEY(redemption_item_id)
    REFERENCES solinker_redemption_items(id) DEFERRABLE INITIALLY DEFERRED;
  ALTER INDEX solinker_subscription_terms_redemption_id_idx RENAME TO solinker_subscription_terms_redemption_item_idx;
  DROP TRIGGER solinker_redeemed_subscription_conservation ON solinker_redemption_redemptions;
  ALTER TABLE solinker_redemption_redemptions
    DROP COLUMN kind, DROP COLUMN credits, DROP COLUMN credits_expires_at, DROP COLUMN wallet_lot_id,
    DROP COLUMN subscription_id, DROP COLUMN subscription_effect, DROP COLUMN subscription_starts_at,
    DROP COLUMN subscription_ends_at, DROP COLUMN frozen_config,
    ALTER COLUMN request_id DROP DEFAULT, ALTER COLUMN request_hash DROP DEFAULT;
  ALTER TABLE solinker_redemption_batches DROP COLUMN kind, DROP COLUMN credits, DROP COLUMN valid_days,
    DROP COLUMN plan_version_id, DROP COLUMN frozen_plan,
    ALTER COLUMN request_id DROP DEFAULT, ALTER COLUMN request_hash DROP DEFAULT;

  -- The confirmation is what the client originally received. History projects the current state separately.
  CREATE TABLE solinker_redemption_confirmations (
    redemption_id uuid PRIMARY KEY REFERENCES solinker_redemption_redemptions(id), result jsonb NOT NULL,
    CHECK (result ? 'id' AND result ? 'items' AND result->>'id'=redemption_id::text AND jsonb_typeof(result->'items')='array')
  );
  CREATE TRIGGER solinker_confirmation_immutable BEFORE UPDATE OR DELETE ON solinker_redemption_confirmations
    FOR EACH ROW EXECUTE FUNCTION solinker_wallet_immutable();

  CREATE TABLE solinker_redemption_actions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), batch_id uuid NOT NULL REFERENCES solinker_redemption_batches(id),
    code_id uuid REFERENCES solinker_redemption_codes(id), item_id uuid REFERENCES solinker_redemption_items(id),
    admin_id integer REFERENCES admin_users(id) ON DELETE SET NULL, action text NOT NULL,
    reason text NOT NULL DEFAULT '', request_id uuid, replacement_id uuid UNIQUE REFERENCES solinker_redemption_items(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(admin_id,request_id), UNIQUE(item_id,action),
    CHECK (action IN ('create','enable','disable','reveal','export','copy','reverse','reissue')),
    CHECK ((action='reissue')=(replacement_id IS NOT NULL)),
    CHECK ((action IN ('reverse','reissue'))=(item_id IS NOT NULL)),
    CHECK (item_id IS NULL OR (request_id IS NOT NULL AND code_id IS NOT NULL AND length(trim(reason))>0))
  );
  CREATE INDEX solinker_redemption_actions_batch_idx ON solinker_redemption_actions(batch_id,created_at DESC);

  CREATE FUNCTION solinker_redemption_complete() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM solinker_redemption_confirmations WHERE redemption_id=NEW.id)
      OR NOT EXISTS (SELECT 1 FROM solinker_redemption_batch_items WHERE batch_id=NEW.batch_id)
      OR EXISTS (SELECT 1 FROM solinker_redemption_batch_items b
        LEFT JOIN solinker_redemption_items i ON i.redemption_id=NEW.id AND i.kind=b.kind
        LEFT JOIN solinker_resource_allowances a ON a.source_id=i.id
        LEFT JOIN solinker_wallet_lots l ON l.id=i.wallet_lot_id
        LEFT JOIN solinker_wallet_accounts w ON w.id=l.account_id
        WHERE b.batch_id=NEW.batch_id AND (i.id IS NULL
          OR (i.kind IN ('runs','storage') AND (a.owner_id IS DISTINCT FROM NEW.owner_id OR a.kind<>i.kind
            OR a.starts_at<>i.starts_at OR a.ends_at<>i.ends_at
            OR a.amount<>CASE WHEN i.kind='runs' THEN (b.benefit->>'runs')::bigint ELSE (b.benefit->>'storageMB')::bigint*1000000 END))
          OR (i.kind='runs' AND (SELECT count(*) FROM solinker_run_allowance_periods p
                WHERE p.source_id=i.id AND p.owner_id=NEW.owner_id AND p.runs=a.amount)<>(b.benefit->>'periods')::integer)
          OR (i.kind='credits' AND (w.owner_id IS DISTINCT FROM NEW.owner_id OR l.source_type<>'redemption'
            OR l.granted_credits<>(b.benefit->>'credits')::numeric OR l.expires_at IS DISTINCT FROM i.ends_at))
          OR (i.kind='subscription' AND (i.frozen_plan->>'versionId' IS DISTINCT FROM b.plan_version_id::text
            OR (i.subscription_effect<>'extend' AND i.frozen_plan IS DISTINCT FROM b.benefit->'plan')
            OR NOT EXISTS(SELECT 1 FROM solinker_subscription_terms t WHERE t.redemption_item_id=i.id
              AND t.subscription_id=i.subscription_id AND t.starts_at=i.starts_at AND t.ends_at=i.ends_at)))))
    THEN RAISE EXCEPTION 'Incomplete redemption' USING ERRCODE='23514'; END IF;
    RETURN NULL;
  END; $$;
  CREATE CONSTRAINT TRIGGER solinker_redemption_complete AFTER INSERT ON solinker_redemption_redemptions
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION solinker_redemption_complete();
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
        EXISTS(SELECT 1 FROM solinker_redemption_batch_items i
          JOIN solinker_redemption_redemptions r ON r.batch_id=i.batch_id
          JOIN solinker_redemption_codes c ON c.id=r.code_id JOIN solinker_redemption_batches b ON b.id=i.batch_id
          WHERE i.kind='subscription' AND r.owner_id=NEW.owner_id AND b.status='active' AND c.status='active'
            AND (b.expires_at IS NULL OR b.expires_at > transaction_timestamp())
            AND i.plan_version_id=NEW.plan_version_id AND i.benefit->'plan'->'config'=NEW.frozen_config
            AND i.benefit->'plan'->>'code'=NEW.plan_code AND i.benefit->'plan'->>'name'=NEW.plan_name
            AND i.benefit->'plan'->>'revision'=NEW.plan_revision::text)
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
    IF TG_TABLE_NAME='solinker_subscriptions' THEN sid=NEW.id;
    ELSE sid=NEW.subscription_id; END IF;
    IF sid IS NOT NULL AND EXISTS(
      SELECT 1 FROM solinker_subscriptions s
      JOIN solinker_subscription_terms t ON t.subscription_id=s.id
      LEFT JOIN solinker_payment_orders o ON o.id=t.payment_order_id
      LEFT JOIN solinker_redemption_items r ON r.id=t.redemption_item_id
      WHERE s.id=sid AND NOT (
        (t.source='payment' AND o.id IS NOT NULL AND o.status='paid'
          AND o.owner_id=s.owner_id AND o.subscription_id=s.id AND o.kind='subscription'
          AND o.frozen_config->'config'=t.config AND o.frozen_config->>'versionId'=s.plan_version_id::text)
        OR
        (t.source='redeem' AND r.id IS NOT NULL
          AND r.owner_id=s.owner_id AND r.subscription_id=s.id AND r.kind='subscription'
          AND r.frozen_plan->'config'=t.config AND r.frozen_plan->>'versionId'=s.plan_version_id::text)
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
    RETURN NULL;
  END; $$;
  UPDATE public.solinker_schema SET version = '20261212_171000_redemption_items' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('组合兑换无法转换为单项，请从迁移前备份恢复。')
}
