import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    DROP TRIGGER solinker_task_run_meter ON runs;
    ALTER FUNCTION solinker_meter_task_run() RENAME TO solinker_meter_task_run_before_budget;
    CREATE FUNCTION solinker_meter_task_run() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      grant_period solinker_run_allowance_periods%ROWTYPE;
      base integer;
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtext('solinker_run_allowance'),NEW.owner_id);
      INSERT INTO solinker_run_usage(owner_id,run_id,occurred_at)
        VALUES (NEW.owner_id,NEW.id,NEW.created_at) ON CONFLICT DO NOTHING;
      IF NOT FOUND THEN RETURN NEW; END IF;
      SELECT p.* INTO grant_period FROM solinker_run_allowance_periods p
        JOIN solinker_resource_allowances a ON a.source_id=p.source_id
        WHERE p.owner_id=NEW.owner_id AND p.starts_at<=NEW.created_at AND p.ends_at>NEW.created_at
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
      FOR EACH ROW WHEN (NEW.task_id IS NOT NULL AND NEW.status IN ('succeeded','failed'))
      EXECUTE FUNCTION solinker_meter_task_run();

    ALTER TABLE solinker_resource_allowances
      DROP CONSTRAINT solinker_resource_allowances_kind_check,
      ADD CHECK (kind IN ('runs','storage','transfer')),
      ADD COLUMN refund_hold boolean NOT NULL DEFAULT false CHECK (NOT refund_hold OR revoked_at IS NOT NULL),
      ADD COLUMN storage_used_at timestamptz;
    CREATE TABLE solinker_resource_packs (
      code text PRIMARY KEY, name text NOT NULL, kind text NOT NULL CHECK (kind IN ('runs','storage','transfer')),
      amount integer NOT NULL CHECK(amount>0), price_cny numeric(8,2) NOT NULL CHECK(price_cny>0),
      enabled boolean NOT NULL DEFAULT false
    );
    INSERT INTO solinker_resource_packs(code,name,kind,amount,price_cny) VALUES
      ('runs_200','200 次运行 · 本期有效','runs',200,3),
      ('runs_1000','1,000 次运行 · 本期有效','runs',1000,12),
      ('transfer_5gb','5 GB 传输 · 90 天','transfer',5000,6),
      ('storage_5gb','5 GB 容量 · 一个月','storage',5000,3);

    CREATE TABLE solinker_cloud_policy (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      admin_id integer REFERENCES admin_users(id) ON DELETE SET NULL, action text NOT NULL,
      starts_at timestamptz, detail jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );
    CREATE TABLE solinker_cloud_meter (
      id uuid PRIMARY KEY, owner_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      period_start timestamptz NOT NULL, operation text NOT NULL, object_ref text, category text NOT NULL,
      direction text NOT NULL CHECK (direction IN ('upload','download','verification')),
      offset_bytes bigint NOT NULL CHECK (offset_bytes>=0), size bigint NOT NULL CHECK(size>0),
      recovery boolean NOT NULL, enforced boolean NOT NULL,
      held bigint NOT NULL CHECK (held BETWEEN 0 AND size),
      charged bigint NOT NULL DEFAULT 0 CHECK (charged BETWEEN 0 AND held),
      physical bigint NOT NULL DEFAULT 0 CHECK (physical>=0),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '15 minutes',
      status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','settled','interrupted','expired')),
      CHECK ((direction='verification')=(object_ref IS NULL))
    );
    CREATE INDEX cloud_meter_period ON solinker_cloud_meter(owner_id,period_start);
    CREATE INDEX cloud_meter_operation ON solinker_cloud_meter(owner_id,operation);
    CREATE INDEX cloud_meter_days ON solinker_cloud_meter(created_at);
    CREATE INDEX cloud_meter_recovery ON solinker_cloud_meter(expires_at) WHERE status='pending';
    CREATE TABLE solinker_cloud_slices (
      event_id uuid NOT NULL REFERENCES solinker_cloud_meter(id) ON DELETE CASCADE,
      source_id uuid NOT NULL REFERENCES solinker_resource_allowances(source_id),
      ordinal integer NOT NULL, bytes bigint NOT NULL CHECK(bytes>0),
      PRIMARY KEY(event_id,source_id), UNIQUE(event_id,ordinal)
    );
    CREATE INDEX cloud_slice_grant ON solinker_cloud_slices(source_id);
    CREATE VIEW solinker_cloud_periods AS
      SELECT owner_id,period_start,
        sum(charged) AS used, sum(CASE WHEN status='pending' THEN held ELSE 0 END) AS reserved,
        sum(CASE WHEN recovery THEN physical ELSE 0 END) AS recovery,
        sum(coalesce(s.bytes,0)) AS extra
      FROM solinker_cloud_meter m LEFT JOIN LATERAL
        (SELECT sum(bytes) AS bytes FROM solinker_cloud_slices WHERE event_id=m.id) s ON true
      WHERE direction<>'verification'
      GROUP BY owner_id,period_start;
    CREATE TABLE solinker_cloud_carry (
      owner_id integer REFERENCES users(id) ON DELETE CASCADE,
      previous_start timestamptz NOT NULL, next_start timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(owner_id,previous_start)
    );
    CREATE TABLE solinker_monthly_expenses (
      period text NOT NULL, provider text NOT NULL, item text NOT NULL, reference text NOT NULL,
      kind text NOT NULL CHECK(kind IN ('actual','estimate')), amount numeric(15,6) NOT NULL CHECK(amount>=0),
      included_gb integer CHECK(included_gb>=0), admin_id integer REFERENCES admin_users(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY(period,provider,item,reference,kind)
    );
    UPDATE public.solinker_schema SET version = '20261212_192000_cloud_budget' WHERE id = 1;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DO $$ BEGIN
      IF EXISTS (SELECT FROM solinker_cloud_meter) OR EXISTS (SELECT FROM solinker_monthly_expenses)
        OR EXISTS (SELECT FROM solinker_cloud_policy) OR EXISTS (SELECT FROM solinker_cloud_carry)
        OR EXISTS (SELECT FROM solinker_resource_allowances WHERE refund_hold OR kind='transfer' OR storage_used_at IS NOT NULL)
      THEN RAISE EXCEPTION 'Cloud accounting records must be preserved'; END IF;
    END $$;
    DROP TRIGGER solinker_task_run_meter ON runs;
    DROP FUNCTION solinker_meter_task_run();
    ALTER FUNCTION solinker_meter_task_run_before_budget() RENAME TO solinker_meter_task_run;
    CREATE TRIGGER solinker_task_run_meter AFTER INSERT OR UPDATE OF status ON runs
      FOR EACH ROW WHEN (NEW.task_id IS NOT NULL AND NEW.status IN ('succeeded','failed'))
      EXECUTE FUNCTION solinker_meter_task_run();
    DROP VIEW solinker_cloud_periods;
    DROP TABLE solinker_cloud_slices, solinker_cloud_meter, solinker_cloud_carry, solinker_monthly_expenses,
      solinker_cloud_policy, solinker_resource_packs;
    ALTER TABLE solinker_resource_allowances DROP CONSTRAINT solinker_resource_allowances_kind_check,
      ADD CHECK (kind IN ('runs','storage')), DROP COLUMN refund_hold, DROP COLUMN storage_used_at;
    UPDATE public.solinker_schema SET version = '20261212_191000_member_progress' WHERE id = 1;
  `)
}
