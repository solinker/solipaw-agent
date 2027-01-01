import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Older workers would grant the full two-stage maximum as a single payment.
export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE solinker_billing_settings
      ADD COLUMN invitation_revision integer NOT NULL DEFAULT 1,
      ADD COLUMN invitation_rules jsonb NOT NULL DEFAULT '{
        "activity":{"enabled":true,"days":3,"windowDays":30,"rewardCredits":100,"inviteeRewardCredits":50},
        "spend":{"enabled":true,"netSpendCny":9,"observationDays":7,"rewardCredits":400,"inviteeRewardCredits":100},
        "rewardLimit":5,"expiryDays":30
      }'::jsonb;

    -- NULL identifies single-payment invitations. Their terms, wallet lots and dates remain unchanged.
    ALTER TABLE solinker_invitations ADD COLUMN rules jsonb, ADD COLUMN activity_qualified_at timestamptz,
      ADD CONSTRAINT solinker_invitation_rules_commercial CHECK (rules IS NULL OR commercial);
    -- A denied second stage must still allow a refund review on the first one.
    DROP INDEX solinker_invitation_due;
    CREATE INDEX solinker_invitation_due ON solinker_invitations(check_after,id)
      WHERE commercial AND activated_at IS NOT NULL AND reward_reversed_at IS NULL AND check_after IS NOT NULL;
    CREATE TABLE solinker_invitation_days (
      invitation_id uuid NOT NULL REFERENCES solinker_invitations(id) ON DELETE CASCADE,
      active_on date NOT NULL,
      PRIMARY KEY (invitation_id,active_on)
    );
    CREATE TABLE solinker_invitation_awards (
      invitation_id uuid NOT NULL REFERENCES solinker_invitations(id) ON DELETE RESTRICT,
      stage text NOT NULL CHECK (stage IN ('activity','spend')),
      reward_credits integer NOT NULL CHECK (reward_credits >= 0),
      invitee_reward_credits integer NOT NULL CHECK (invitee_reward_credits >= 0),
      rewarded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      seen_at timestamptz, reversed_at timestamptz,
      PRIMARY KEY (invitation_id,stage),
      CHECK (reward_credits + invitee_reward_credits > 0)
    );
    -- One row per payment, including already-issued single rewards, without rewriting history.
    CREATE VIEW solinker_invitation_payouts AS
      SELECT id AS invitation_id, inviter_id, 'single'::text AS stage, reward_credits, invitee_reward_credits,
        rewarded_at,reward_seen_at AS seen_at,reward_reversed_at AS reversed_at
      FROM solinker_invitations WHERE rules IS NULL AND rewarded_at IS NOT NULL
      UNION ALL
      SELECT a.invitation_id,i.inviter_id,a.stage,a.reward_credits,a.invitee_reward_credits,
        a.rewarded_at,a.seen_at,a.reversed_at
      FROM solinker_invitation_awards a JOIN solinker_invitations i ON i.id=a.invitation_id;

    -- Wake spend review even when the activity reward was already granted. New invitations
    -- have no successful-task condition. A refund still wakes an already paid spend stage.
    CREATE OR REPLACE FUNCTION solinker_recheck_invitation() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      UPDATE solinker_invitations i SET check_after=clock_timestamp()
        WHERE i.invitee_id=NEW.owner_id AND i.commercial AND i.activated_at IS NOT NULL
          AND (i.reward_denied_reason IS NULL OR (i.rewarded_at IS NOT NULL AND NEW.delta_credits<0))
          AND i.reward_reversed_at IS NULL
          AND ((i.rules IS NULL AND i.succeeded_at IS NOT NULL AND (i.rewarded_at IS NULL OR NEW.delta_credits<0))
            OR ((i.rules->'spend'->>'enabled')::boolean AND NOT EXISTS (
              SELECT FROM solinker_invitation_awards a WHERE a.invitation_id=i.id AND a.stage='spend'
                AND (a.reversed_at IS NOT NULL OR NEW.delta_credits>=0))));
      RETURN NEW;
    END; $$;
    UPDATE public.solinker_schema SET version = '20261213_140000_invitation_stages' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('分阶段邀请奖励已有独立流水，降级前请恢复迁移前备份。')
}
