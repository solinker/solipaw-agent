import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE solinker_run_admissions (
      owner_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id varchar NOT NULL,
      run_id varchar NOT NULL,
      reserved_at timestamptz NOT NULL,
      period_end timestamptz NOT NULL,
      state text NOT NULL CHECK (state IN ('standby','held','released','used')),
      PRIMARY KEY(owner_id,run_id)
    );
    CREATE INDEX solinker_run_outstanding ON solinker_run_admissions(owner_id,period_end)
      WHERE state IN ('standby','held');
    ALTER TABLE runs ADD COLUMN execution_started boolean NOT NULL DEFAULT false;
    DROP TRIGGER solinker_task_run_meter ON runs;
    CREATE OR REPLACE FUNCTION solinker_meter_task_run() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      grant_period solinker_run_allowance_periods%ROWTYPE;
      base integer;
      metered_at timestamptz;
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtext('solinker_run_allowance'),NEW.owner_id);
      SELECT reserved_at INTO metered_at FROM solinker_run_admissions
        WHERE owner_id=NEW.owner_id AND run_id=NEW.id AND state='held';
      metered_at := coalesce(metered_at,NEW.created_at);
      INSERT INTO solinker_run_usage(owner_id,run_id,occurred_at)
        VALUES (NEW.owner_id,NEW.id,metered_at) ON CONFLICT DO NOTHING;
      IF NOT FOUND THEN RETURN NEW; END IF;
      SELECT p.* INTO grant_period FROM solinker_run_allowance_periods p
        JOIN solinker_resource_allowances a ON a.source_id=p.source_id
        WHERE p.owner_id=NEW.owner_id AND p.starts_at<=metered_at AND p.ends_at>metered_at
          AND p.used_runs<p.runs AND a.revoked_at IS NULL
        ORDER BY p.ends_at,p.starts_at,a.created_at,p.source_id LIMIT 1 FOR UPDATE OF p;
      IF NOT FOUND THEN RETURN NEW; END IF;
      base := grant_period.base_runs;
      IF grant_period.free THEN
        SELECT floor(coalesce((v.config->'limits'->>'runsPerPeriod')::numeric,0)
          *(100+coalesce((v.config->'limits'->>'runsOveragePercent')::numeric,0))/100) INTO base
          FROM subscription_plans s JOIN subscription_plan_versions v ON v.id=s.active_version_id WHERE s.code='free';
      END IF;
      -- First personal month includes earlier free usage. Other months have a full base again.
      base := base - coalesce((SELECT carried_runs FROM solinker_member_accounts
        WHERE owner_id=NEW.owner_id AND anchor_at=grant_period.period_start),0);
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
      FOR EACH ROW WHEN ((NEW.task_id IS NOT NULL OR NEW.trigger='trial')
        AND (NEW.status='succeeded' OR (NEW.status='failed' AND NEW.execution_started)))
      EXECUTE FUNCTION solinker_meter_task_run();
    UPDATE public.solinker_schema SET version = '20261213_235950_run_admissions' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('运行预占和结算记录不可无损降级，请从迁移前备份恢复。')
}
