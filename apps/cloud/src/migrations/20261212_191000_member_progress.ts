import { type MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = {
  compatible: false,
  deletes: '新增会员账期、达标流水、补差和现金退款。既有订单和权益保留，旧应用不认识新增订单类型。',
}

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE solinker_member_accounts (
    owner_id integer PRIMARY KEY REFERENCES users(id),
    anchor_at timestamptz NOT NULL,
    carried_runs integer NOT NULL CHECK (carried_runs >= 0)
  );
  CREATE TABLE solinker_member_periods (
    owner_id integer NOT NULL REFERENCES solinker_member_accounts(owner_id),
    starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
    plans jsonb NOT NULL CHECK (jsonb_typeof(plans)='array'),
    settled_at timestamptz,
    PRIMARY KEY (owner_id,starts_at)
  );
  CREATE INDEX solinker_member_periods_due ON solinker_member_periods(ends_at,owner_id) WHERE settled_at IS NULL;
  CREATE FUNCTION solinker_member_calendar_guard() RETURNS trigger LANGUAGE plpgsql AS $$
  DECLARE anchor timestamp; offset_months integer;
  BEGIN
    SELECT anchor_at AT TIME ZONE 'UTC' INTO anchor FROM solinker_member_accounts WHERE owner_id=NEW.owner_id;
    offset_months := (date_part('year',NEW.starts_at AT TIME ZONE 'UTC')-date_part('year',anchor))*12
      + date_part('month',NEW.starts_at AT TIME ZONE 'UTC')-date_part('month',anchor);
    IF offset_months < 0 OR (NEW.starts_at AT TIME ZONE 'UTC')<>anchor+make_interval(months=>offset_months)
      OR (NEW.ends_at AT TIME ZONE 'UTC')<>anchor+make_interval(months=>offset_months+1) THEN
      RAISE EXCEPTION 'Invalid personal period' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END; $$;
  CREATE TRIGGER solinker_member_calendar BEFORE INSERT OR UPDATE ON solinker_member_periods
    FOR EACH ROW EXECUTE FUNCTION solinker_member_calendar_guard();
  CREATE TRIGGER solinker_member_anchor_immutable BEFORE DELETE OR UPDATE ON solinker_member_accounts
    FOR EACH ROW EXECUTE FUNCTION solinker_wallet_immutable();

  CREATE TABLE solinker_member_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id integer NOT NULL, starts_at timestamptz NOT NULL,
    source text NOT NULL CHECK(source IN ('subscription','upgrade','usage')),
    source_id uuid NOT NULL, lot_id uuid REFERENCES solinker_wallet_lots(id),
    delta_credits numeric(48,6) NOT NULL, original_id bigint REFERENCES solinker_member_events(id),
    event_key text UNIQUE NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY(owner_id, starts_at) REFERENCES solinker_member_periods(owner_id,starts_at),
    CHECK ((original_id IS NULL AND delta_credits>0) OR (original_id IS NOT NULL AND delta_credits<0)),
    CHECK ((source='usage')=(lot_id IS NOT NULL))
  );
  CREATE INDEX solinker_member_events_period ON solinker_member_events(owner_id,starts_at,id);
  CREATE INDEX solinker_member_events_source ON solinker_member_events(source,source_id);
  CREATE INDEX solinker_member_events_lot ON solinker_member_events(lot_id) WHERE lot_id IS NOT NULL;
  CREATE INDEX solinker_member_events_reversal ON solinker_member_events(original_id) WHERE original_id IS NOT NULL;
  CREATE TRIGGER solinker_member_events_immutable BEFORE DELETE OR UPDATE ON solinker_member_events
    FOR EACH ROW EXECUTE FUNCTION solinker_wallet_immutable();
  CREATE FUNCTION solinker_member_reversal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
  DECLARE original solinker_member_events%ROWTYPE;
  BEGIN
    SELECT * INTO original FROM solinker_member_events WHERE id=NEW.original_id FOR UPDATE;
    IF NOT FOUND OR original.original_id IS NOT NULL
      OR ROW(NEW.owner_id,NEW.starts_at,NEW.source,NEW.source_id,NEW.lot_id)
        IS DISTINCT FROM ROW(original.owner_id,original.starts_at,original.source,original.source_id,original.lot_id)
      OR original.delta_credits+NEW.delta_credits+
        COALESCE((SELECT sum(delta_credits) FROM solinker_member_events WHERE original_id=original.id),0)<0 THEN
      RAISE EXCEPTION 'Invalid membership reversal' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END; $$;
  CREATE TRIGGER solinker_member_reversal BEFORE INSERT ON solinker_member_events
    FOR EACH ROW WHEN (NEW.original_id IS NOT NULL) EXECUTE FUNCTION solinker_member_reversal_guard();

  ALTER TABLE solinker_wallet_lots ADD COLUMN refund_pending boolean NOT NULL DEFAULT false;
  ALTER TABLE solinker_payment_orders DROP CONSTRAINT solinker_payment_orders_kind_check,
    ADD CONSTRAINT solinker_payment_orders_kind_check CHECK (kind IN ('subscription','topup','upgrade','resource'));
  DROP INDEX solinker_payment_orders_one_subscription_pending_idx;
  CREATE UNIQUE INDEX solinker_payment_orders_one_subscription_pending_idx ON solinker_payment_orders(owner_id)
    WHERE kind IN ('subscription','upgrade') AND status='pending';
  CREATE TABLE solinker_upgrade_quotes (
    id uuid PRIMARY KEY, owner_id integer NOT NULL REFERENCES users(id), quote jsonb NOT NULL,
    expires_at timestamptz NOT NULL,
    CHECK (quote->>'id'=id::text AND jsonb_typeof(quote)='object')
  );
  CREATE INDEX solinker_upgrade_quotes_expiry ON solinker_upgrade_quotes(expires_at);
  CREATE UNIQUE INDEX solinker_upgrade_order_quote ON solinker_payment_orders((request->>'quoteId')) WHERE kind='upgrade';
  CREATE TABLE solinker_upgrade_splits (
    order_id uuid PRIMARY KEY REFERENCES solinker_payment_orders(id),
    period_credits numeric(48,6) NOT NULL CHECK(period_credits>=0),
    principal_credits numeric(48,6) NOT NULL CHECK(principal_credits>=0)
  );
  CREATE TRIGGER solinker_upgrade_splits_immutable BEFORE DELETE OR UPDATE ON solinker_upgrade_splits
    FOR EACH ROW EXECUTE FUNCTION solinker_wallet_immutable();
  CREATE TABLE solinker_payment_refunds (
    order_id uuid PRIMARY KEY REFERENCES solinker_payment_orders(id),
    channel_no varchar(32) UNIQUE NOT NULL DEFAULT replace(gen_random_uuid()::text,'-',''),
    claim_id uuid, processing boolean NOT NULL DEFAULT false, channel_closed boolean NOT NULL DEFAULT false,
    request_id uuid UNIQUE NOT NULL, admin_id integer REFERENCES admin_users(id), reason text NOT NULL,
    status text NOT NULL CHECK(status IN ('pending','retry','review','refunded')),
    audit jsonb NOT NULL, attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz DEFAULT clock_timestamp(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(), refunded_at timestamptz,
    CHECK ((status='refunded')=(refunded_at IS NOT NULL))
  );
  CREATE INDEX solinker_payment_refunds_due ON solinker_payment_refunds(next_attempt_at) WHERE status IN ('pending','retry');
  -- A late verified upgrade receipt on a closed order can only be returned to the payer.
CREATE OR REPLACE FUNCTION public.solinker_payment_order_guard() RETURNS trigger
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
    OR OLD.status='closed' AND NEW.status<>'closed' AND NOT
      (OLD.kind='upgrade' AND NEW.status='paid' AND EXISTS(SELECT 1 FROM solinker_payment_refunds r
        WHERE r.order_id=OLD.id AND r.audit @> '{"unfulfilled":true}'::jsonb)) THEN
    RAISE EXCEPTION 'Payment accepted terms and final decisions are immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;

  CREATE TABLE solinker_payment_refund_log (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id uuid NOT NULL REFERENCES solinker_payment_refunds(order_id),
    status text NOT NULL, admin_id integer REFERENCES admin_users(id), reason text NOT NULL,
    request_id uuid UNIQUE, fingerprint text, channel_no varchar(32) NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
  );
  CREATE TRIGGER solinker_payment_refund_log_immutable BEFORE DELETE OR UPDATE ON solinker_payment_refund_log
    FOR EACH ROW EXECUTE FUNCTION solinker_wallet_immutable();

  -- A different plan can begin on a clipped month end while keeping the account's original UTC day.
  ALTER TABLE solinker_subscriptions ADD COLUMN calendar_anchor_at timestamptz;
  CREATE TRIGGER solinker_subscription_calendar_immutable BEFORE UPDATE OF calendar_anchor_at ON solinker_subscriptions
    FOR EACH ROW WHEN (NEW.calendar_anchor_at IS DISTINCT FROM OLD.calendar_anchor_at)
    EXECUTE FUNCTION solinker_wallet_immutable();
  CREATE FUNCTION solinker_subscription_month(start_at timestamptz,anchor_at timestamptz,n integer)
    RETURNS timestamptz LANGUAGE sql IMMUTABLE AS $$
      SELECT (anchor + make_interval(months => n + (
        (date_part('year',initial)-date_part('year',anchor))*12 +
        date_part('month',initial)-date_part('month',anchor))::integer)) AT TIME ZONE 'UTC'
        FROM (SELECT COALESCE(anchor_at,start_at) AT TIME ZONE 'UTC' AS anchor,
          start_at AT TIME ZONE 'UTC' AS initial) p;
  $$;
CREATE OR REPLACE FUNCTION public.solinker_subscription_conservation() RETURNS trigger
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
      OR t.starts_at<>solinker_subscription_month(s.anchor_at,s.calendar_anchor_at,t.ordinal*(t.config->>'termMonths')::integer)
      OR t.ends_at<>solinker_subscription_month(s.anchor_at,s.calendar_anchor_at,(t.ordinal+1)*(t.config->>'termMonths')::integer)
      OR (SELECT count(*) FROM solinker_subscription_periods p WHERE p.term_id=t.id)
        <>(t.config->>'termMonths')::integer/(t.config->>'grantEveryMonths')::integer)) THEN
    RAISE EXCEPTION 'Subscription calendar invariant failed' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM solinker_subscription_periods p JOIN solinker_subscription_terms t ON t.id=p.term_id
    JOIN solinker_subscriptions s ON s.id=t.subscription_id WHERE s.id=subscription_id_value AND
    (p.ordinal>=(t.config->>'termMonths')::integer/(t.config->>'grantEveryMonths')::integer
      OR p.credits<>(t.config->>'creditsPerGrant')::numeric
      OR p.starts_at<>solinker_subscription_month(s.anchor_at,s.calendar_anchor_at,t.ordinal*(t.config->>'termMonths')::integer+p.ordinal*(t.config->>'grantEveryMonths')::integer)
      OR p.ends_at<>solinker_subscription_month(s.anchor_at,s.calendar_anchor_at,t.ordinal*(t.config->>'termMonths')::integer+(p.ordinal+1)*(t.config->>'grantEveryMonths')::integer)
      OR p.expires_at<>CASE WHEN t.config->>'creditExpiry'='period_end' THEN p.ends_at ELSE t.ends_at END
      OR (p.state='granted')<>(EXISTS(SELECT 1 FROM solinker_wallet_lots l WHERE l.subscription_period_id=p.id)))) THEN
    RAISE EXCEPTION 'Subscription period grant invariant failed' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END; $$;

  -- Wake a pending reward on payment or reversal, including corrections after distribution.
  CREATE FUNCTION solinker_recheck_invitation() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    UPDATE solinker_invitations SET check_after=clock_timestamp()
      WHERE invitee_id=NEW.owner_id AND commercial AND activated_at IS NOT NULL AND succeeded_at IS NOT NULL
        AND reward_denied_reason IS NULL AND reward_reversed_at IS NULL
        AND (rewarded_at IS NULL OR NEW.delta_credits<0);
    RETURN NEW;
  END; $$;
  CREATE TRIGGER solinker_invitation_progress AFTER INSERT ON solinker_member_events
    FOR EACH ROW EXECUTE FUNCTION solinker_recheck_invitation();

  UPDATE public.solinker_schema SET version = '20261212_191000_member_progress' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('降级前请核对补差、退款和达标流水并从迁移前备份恢复。')
}
