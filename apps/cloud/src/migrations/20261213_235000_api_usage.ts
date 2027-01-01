import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE solinker_local_api_periods (
      owner_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      period_start timestamptz NOT NULL,
      base_used bigint NOT NULL CHECK (base_used>=0),
      extra_used bigint NOT NULL CHECK (extra_used>=0),
      PRIMARY KEY(owner_id,period_start)
    );
    -- Short-lived receipts for account-wide rate limiting and retry deduplication.
    CREATE TABLE solinker_local_api_receipts (
      owner_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      request_id uuid NOT NULL,
      accepted_at timestamptz NOT NULL,
      PRIMARY KEY(owner_id,request_id)
    );
    CREATE INDEX solinker_local_api_rate ON solinker_local_api_receipts(owner_id,accepted_at);
    CREATE INDEX solinker_local_api_expiry ON solinker_local_api_receipts(accepted_at);

    -- Drafts need no saved script or task. The existing run meter only consumes these three fields.
    CREATE TABLE solinker_trial_receipts (
      owner_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      id varchar NOT NULL,
      status text NOT NULL CHECK (status IN ('done','failed')),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY(owner_id,id)
    );
    CREATE TRIGGER solinker_trial_meter AFTER INSERT ON solinker_trial_receipts
      FOR EACH ROW EXECUTE FUNCTION solinker_meter_task_run();
    DROP TRIGGER solinker_task_run_meter ON runs;
    CREATE TRIGGER solinker_task_run_meter AFTER INSERT OR UPDATE OF status ON runs
      FOR EACH ROW WHEN ((NEW.task_id IS NOT NULL OR NEW.trigger='trial') AND NEW.status IN ('succeeded','failed'))
      EXECUTE FUNCTION solinker_meter_task_run();
    UPDATE public.solinker_schema SET version = '20261213_235000_api_usage' WHERE id = 1;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM solinker_local_api_periods) OR EXISTS (SELECT 1 FROM solinker_trial_receipts) THEN
        RAISE EXCEPTION '已有本机 API 或试跑用量，不允许删除计量数据';
      END IF;
    END $$;
    DROP TRIGGER solinker_task_run_meter ON runs;
    CREATE TRIGGER solinker_task_run_meter AFTER INSERT OR UPDATE OF status ON runs
      FOR EACH ROW WHEN (NEW.task_id IS NOT NULL AND NEW.status IN ('succeeded','failed'))
      EXECUTE FUNCTION solinker_meter_task_run();
    DROP TABLE solinker_trial_receipts,solinker_local_api_receipts,solinker_local_api_periods;
    UPDATE public.solinker_schema SET version = '20261213_230000_resource_packs' WHERE id = 1;
  `)
}
