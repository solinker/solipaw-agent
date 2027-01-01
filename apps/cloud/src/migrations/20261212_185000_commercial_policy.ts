import { type MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// An older dispatch worker cannot enforce lot restrictions. Drain it before admitting the new code.
export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE solinker_wallet_lots
      DROP CONSTRAINT solinker_wallet_lots_source_type_check,
      ADD COLUMN principal boolean NOT NULL DEFAULT false,
      ADD COLUMN flash_only boolean NOT NULL DEFAULT false,
      ADD CONSTRAINT solinker_wallet_lots_source_type_check CHECK
        (source_type IN ('subscription','free_monthly','payment','redemption','invitation','adjustment','onboarding')),
      ADD CHECK (NOT principal OR source_type='payment'),
      ADD CHECK (NOT flash_only OR source_type IN ('invitation','free_monthly','onboarding')),
      ADD CHECK (source_type<>'onboarding' OR flash_only);
    -- Only verified, face-value cash refills. No previous allocations are replayed.
    UPDATE solinker_wallet_lots l SET principal=true
      FROM solinker_wallet_accounts a JOIN solinker_payment_orders o ON o.owner_id=a.owner_id
      WHERE l.account_id=a.id AND l.source_type='payment' AND l.source_key='payment:'||o.id
        AND o.status='paid' AND o.kind='topup' AND o.amount_cents=l.granted_credits;
    CREATE TRIGGER solinker_wallet_scope_immutable BEFORE UPDATE OF principal,flash_only ON solinker_wallet_lots
      FOR EACH ROW WHEN (OLD.principal<>NEW.principal OR OLD.flash_only<>NEW.flash_only)
      EXECUTE FUNCTION solinker_wallet_immutable();

    CREATE TABLE solinker_commercial_releases (
      id uuid PRIMARY KEY, fingerprint text UNIQUE NOT NULL,
      activated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      reason text NOT NULL CHECK (length(btrim(reason))>0), preview jsonb NOT NULL,
      monthly_reward_limit integer NOT NULL CHECK (monthly_reward_limit>=0)
    );
    CREATE TRIGGER solinker_release_immutable BEFORE UPDATE OR DELETE ON solinker_commercial_releases
      FOR EACH ROW EXECUTE FUNCTION solinker_wallet_immutable();
    CREATE TABLE solinker_reward_budgets (
      month_key char(7) PRIMARY KEY, committed integer NOT NULL CHECK (committed>=0)
    );
    CREATE TABLE solinker_onboarding (
      owner_id integer PRIMARY KEY REFERENCES users(id),
      machine_key char(64) NOT NULL UNIQUE,
      activated_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK (ends_at>activated_at),
      script_version_id text, run_id text
    );
    CREATE INDEX solinker_free_grants_machine ON solinker_free_grants(machine_key);
    CREATE INDEX solinker_reward_authoring ON solinker_api_usage_requests(actor_user_id,conversation_id,finished_at)
      WHERE scope='workspace' AND source='turn' AND status='succeeded';
    ALTER TABLE solinker_invitations ADD COLUMN commercial boolean NOT NULL DEFAULT false,
      ADD COLUMN activated_at timestamptz, ADD COLUMN succeeded_at timestamptz,
      ADD COLUMN qualified_at timestamptz, ADD COLUMN check_after timestamptz;
    CREATE INDEX solinker_invitation_due ON solinker_invitations(check_after,id)
      WHERE commercial AND reward_denied_reason IS NULL AND reward_reversed_at IS NULL;
    UPDATE public.solinker_schema SET version = '20261212_185000_commercial_policy' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('涉及受限批次和新手奖励，禁止丢弃已发权益。请停写后前向修复。')
}
