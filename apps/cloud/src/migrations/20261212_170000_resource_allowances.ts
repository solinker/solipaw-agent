import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    -- quota_bytes stays the fixed base. A reservation can temporarily use more than that base.
    ALTER TABLE solinker_cloud_quotas DROP CONSTRAINT solinker_cloud_quotas_check,
      ADD COLUMN reservation_limit_bytes bigint CHECK (reservation_limit_bytes > 0),
      ADD CHECK (used_bytes + reserved_bytes <= coalesce(reservation_limit_bytes, quota_bytes));
    ALTER TABLE solinker_subscriptions ADD COLUMN terminated_at timestamptz;
    UPDATE solinker_subscriptions SET terminated_at=updated_at WHERE status='canceled';

    CREATE TABLE solinker_entitlement_versions (
      owner_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      version bigint NOT NULL CHECK (version > 0)
    );
    CREATE TABLE solinker_resource_allowances (
      source_id uuid PRIMARY KEY, owner_id integer NOT NULL REFERENCES users(id),
      kind text NOT NULL CHECK (kind IN ('runs','storage')),
      amount bigint NOT NULL CHECK (amount > 0 AND amount <= 9007199254740991),
      starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL, revoked_at timestamptz,
      CHECK (ends_at > starts_at),
      UNIQUE (owner_id,source_id)
    );
    CREATE INDEX solinker_resource_active ON solinker_resource_allowances(owner_id,kind,ends_at)
      WHERE revoked_at IS NULL;
    CREATE TABLE solinker_run_allowance_periods (
      owner_id integer NOT NULL, source_id uuid NOT NULL, ordinal integer NOT NULL CHECK (ordinal>0),
      period_start timestamptz NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
      runs integer NOT NULL CHECK (runs>=0), used_runs integer NOT NULL DEFAULT 0 CHECK (used_runs BETWEEN 0 AND runs),
      base_runs integer NOT NULL CHECK (base_runs>=0), free boolean NOT NULL,
      CHECK (period_start<=starts_at AND starts_at<ends_at),
      PRIMARY KEY(source_id,ordinal), UNIQUE(source_id,period_start) DEFERRABLE INITIALLY DEFERRED,
      FOREIGN KEY(owner_id,source_id) REFERENCES solinker_resource_allowances(owner_id,source_id)
    );
    CREATE INDEX solinker_run_period_current ON solinker_run_allowance_periods(owner_id,ends_at);
    CREATE TABLE solinker_run_allowance_changes (
      source_id uuid NOT NULL, ordinal integer NOT NULL, changed_at timestamptz NOT NULL,
      old_starts_at timestamptz NOT NULL, old_ends_at timestamptz NOT NULL,
      new_starts_at timestamptz NOT NULL, new_ends_at timestamptz NOT NULL,
      old_runs integer NOT NULL, old_used_runs integer NOT NULL, reason text NOT NULL,
      FOREIGN KEY(source_id,ordinal) REFERENCES solinker_run_allowance_periods(source_id,ordinal)
    );
    CREATE INDEX solinker_run_change_source ON solinker_run_allowance_changes(source_id,ordinal);

    -- Task, script and run rows are disposable. Metering evidence has no FK to any of them.
    CREATE TABLE solinker_run_usage (
      owner_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE, run_id varchar NOT NULL,
      occurred_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      source_id uuid, ordinal integer,
      PRIMARY KEY(owner_id,run_id),
      FOREIGN KEY(source_id,ordinal) REFERENCES solinker_run_allowance_periods(source_id,ordinal) MATCH FULL
    );
    CREATE INDEX solinker_run_usage_period ON solinker_run_usage(owner_id,occurred_at);
    CREATE INDEX solinker_run_usage_source ON solinker_run_usage(source_id,ordinal) WHERE source_id IS NOT NULL;
    INSERT INTO solinker_run_usage(owner_id,run_id,occurred_at)
      SELECT owner_id,id,created_at FROM runs WHERE task_id IS NOT NULL AND status IN ('succeeded','failed');

    CREATE FUNCTION solinker_meter_task_run() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      grant_period solinker_run_allowance_periods%ROWTYPE;
      base integer;
    BEGIN
      INSERT INTO solinker_run_usage(owner_id,run_id,occurred_at)
        VALUES (NEW.owner_id,NEW.id,NEW.created_at) ON CONFLICT DO NOTHING;
      IF NOT FOUND THEN RETURN NEW; END IF;
      -- Serialize the last unit with another completion, a reallocation or a reversal.
      PERFORM pg_advisory_xact_lock(hashtext('solinker_run_allowance'),NEW.owner_id);
      SELECT p.* INTO grant_period FROM solinker_run_allowance_periods p
        JOIN solinker_resource_allowances a ON a.source_id=p.source_id
        WHERE p.owner_id=NEW.owner_id AND p.starts_at<=NEW.created_at AND p.ends_at>NEW.created_at
          AND p.used_runs<p.runs AND a.revoked_at IS NULL
        ORDER BY p.ends_at,p.starts_at,a.created_at,p.source_id LIMIT 1 FOR UPDATE OF p;
      IF NOT FOUND THEN RETURN NEW; END IF;
      base := grant_period.base_runs;
      IF grant_period.free THEN
        SELECT coalesce((v.config->'limits'->>'runsPerPeriod')::integer,0) INTO base
          FROM subscription_plans s JOIN subscription_plan_versions v ON v.id=s.active_version_id WHERE s.code='free';
      END IF;
      IF (SELECT count(*) FROM solinker_run_usage WHERE owner_id=NEW.owner_id
          AND occurred_at>=grant_period.period_start AND occurred_at<grant_period.ends_at) > base THEN
        UPDATE solinker_run_allowance_periods SET used_runs=used_runs+1
          WHERE source_id=grant_period.source_id AND ordinal=grant_period.ordinal;
        UPDATE solinker_run_usage SET source_id=grant_period.source_id,ordinal=grant_period.ordinal
          WHERE owner_id=NEW.owner_id AND run_id=NEW.id;
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER solinker_task_run_meter AFTER INSERT OR UPDATE OF status ON runs
      FOR EACH ROW WHEN (NEW.task_id IS NOT NULL AND NEW.status IN ('succeeded','failed'))
      EXECUTE FUNCTION solinker_meter_task_run();

    UPDATE public.solinker_schema SET version = '20261212_170000_resource_allowances' WHERE id = 1;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM solinker_resource_allowances) OR EXISTS (
        SELECT 1 FROM solinker_run_usage u WHERE NOT EXISTS (
          SELECT 1 FROM runs r WHERE r.owner_id=u.owner_id AND r.id=u.run_id AND r.task_id IS NOT NULL
            AND r.status IN ('succeeded','failed'))) THEN
        RAISE EXCEPTION '已有独立权益或无法从任务恢复的运行用量，不能降级';
      END IF;
    END $$;
    DROP TRIGGER solinker_task_run_meter ON runs;
    DROP FUNCTION solinker_meter_task_run();
    DROP TABLE solinker_run_usage,solinker_run_allowance_changes,solinker_run_allowance_periods,
      solinker_resource_allowances,solinker_entitlement_versions;
    ALTER TABLE solinker_subscriptions DROP COLUMN terminated_at;
    UPDATE solinker_cloud_quotas SET quota_bytes=reservation_limit_bytes WHERE follows_plan AND reservation_limit_bytes IS NOT NULL;
    ALTER TABLE solinker_cloud_quotas DROP COLUMN reservation_limit_bytes,
      ADD CONSTRAINT solinker_cloud_quotas_check CHECK (used_bytes+reserved_bytes<=quota_bytes);
    UPDATE public.solinker_schema SET version = '20261212_160000_system_message_receipts' WHERE id = 1;
  `)
}
