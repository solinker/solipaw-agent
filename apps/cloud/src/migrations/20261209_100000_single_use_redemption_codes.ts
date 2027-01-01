import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Every redemption code is single use (docs/redemption-codes.md): a unique index on the redemption's code replaces the
// per-code use counter, and batch modes go. Shared campaign codes, which an operator could name and many accounts could
// use, are stopped; their past redemptions stay. A code already used more than once cannot be kept under the new rule,
// so the migration refuses and leaves that decision to the operator.
// Not compatible: the release before this one reads `mode`, `max_uses` and `used_count`.
export const effect: MigrationEffect = { compatible: false }

const guard = (unused: string) => sql.raw(`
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
            AND ${unused} AND (b.expires_at IS NULL OR b.expires_at > transaction_timestamp())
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
`)

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  DO $$
  BEGIN
    IF EXISTS (SELECT 1 FROM public.solinker_redemption_redemptions GROUP BY code_id HAVING count(*) > 1) THEN
      RAISE EXCEPTION 'Some redemption codes were used more than once; decide how to handle them before this migration'
        USING ERRCODE='23514';
    END IF;
  END $$;

  UPDATE public.solinker_redemption_batches SET status = 'disabled', updated_at = clock_timestamp()
    WHERE mode = 'shared_code' AND status = 'active';

  DROP INDEX public.solinker_redemption_redemptions_code_owner_idx;
  CREATE UNIQUE INDEX solinker_redemption_redemptions_code_idx
    ON public.solinker_redemption_redemptions USING btree (code_id);

  ALTER TABLE public.solinker_redemption_batches DROP COLUMN mode, DROP COLUMN max_uses_per_code;
  ALTER TABLE public.solinker_redemption_codes DROP COLUMN max_uses, DROP COLUMN used_count;
  `)
  await db.execute(guard('NOT EXISTS(SELECT 1 FROM solinker_redemption_redemptions r WHERE r.code_id=c.id)'))
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261209_100000_single_use_redemption_codes' WHERE id = 1`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE public.solinker_redemption_batches
    ADD COLUMN mode varchar(24) NOT NULL DEFAULT 'single_use_batch' CHECK (mode IN ('single_use_batch', 'shared_code')),
    ADD COLUMN max_uses_per_code integer NOT NULL DEFAULT 1 CHECK (max_uses_per_code >= 1);
  ALTER TABLE public.solinker_redemption_batches ALTER COLUMN mode DROP DEFAULT, ALTER COLUMN max_uses_per_code DROP DEFAULT;
  ALTER TABLE public.solinker_redemption_codes
    ADD COLUMN max_uses integer NOT NULL DEFAULT 1 CHECK (max_uses >= 1),
    ADD COLUMN used_count integer NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses);
  ALTER TABLE public.solinker_redemption_codes ALTER COLUMN max_uses DROP DEFAULT;
  UPDATE public.solinker_redemption_codes c SET used_count = 1
    WHERE EXISTS (SELECT 1 FROM public.solinker_redemption_redemptions r WHERE r.code_id = c.id);

  DROP INDEX public.solinker_redemption_redemptions_code_idx;
  CREATE INDEX solinker_redemption_redemptions_code_owner_idx
    ON public.solinker_redemption_redemptions USING btree (code_id, owner_id);
  `)
  await db.execute(guard('c.used_count < c.max_uses'))
  await db.execute(sql`UPDATE public.solinker_schema SET version = '20261208_210000_add_step_form_purpose' WHERE id = 1`)
}
