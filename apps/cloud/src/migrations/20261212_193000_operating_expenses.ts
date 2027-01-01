import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE solinker_expense_batches (
      request_id uuid PRIMARY KEY,
      period text NOT NULL CHECK (period ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
      revision integer NOT NULL CHECK (revision>0),
      actor_id integer NOT NULL,
      fingerprint text NOT NULL,
      reason text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE (period,revision), UNIQUE(period,request_id)
    );
    CREATE TRIGGER solinker_expense_batches_immutable BEFORE DELETE OR UPDATE ON solinker_expense_batches
      FOR EACH ROW EXECUTE FUNCTION solinker_wallet_immutable();

    -- Originals keep every amount, provider, reference, operator and timestamp. Corrections append a new leaf.
    ALTER TABLE solinker_monthly_expenses
      DROP CONSTRAINT solinker_monthly_expenses_pkey,
      ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
      ADD COLUMN batch_id uuid,
      ADD COLUMN supersedes uuid UNIQUE,
      ADD COLUMN voided boolean NOT NULL DEFAULT false,
      ADD UNIQUE(period,id),
      ADD FOREIGN KEY(period,batch_id) REFERENCES solinker_expense_batches(period,request_id),
      ADD CHECK (NOT voided OR supersedes IS NOT NULL);
    ALTER TABLE solinker_monthly_expenses
      ADD FOREIGN KEY(period,supersedes) REFERENCES solinker_monthly_expenses(period,id);
    CREATE TRIGGER solinker_expense_rows_immutable BEFORE DELETE OR UPDATE OF
      id,period,provider,item,reference,kind,amount,included_gb,created_at,batch_id,supersedes,voided
      ON solinker_monthly_expenses FOR EACH ROW EXECUTE FUNCTION solinker_wallet_immutable();

    CREATE INDEX solinker_orders_by_payment_time ON solinker_payment_orders(paid_at,owner_id) WHERE status='paid';
    CREATE INDEX solinker_current_member_period ON solinker_member_periods(ends_at,starts_at,owner_id);
    CREATE INDEX solinker_successful_task_owner ON runs(owner_id,created_at) WHERE task_id IS NOT NULL AND status='succeeded';
    UPDATE public.solinker_schema SET version = '20261212_193000_operating_expenses' WHERE id = 1;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DO $$ BEGIN
      IF EXISTS (SELECT FROM solinker_expense_batches)
      THEN RAISE EXCEPTION 'Operating expense revisions must be preserved'; END IF;
    END $$;
    DROP INDEX solinker_orders_by_payment_time,solinker_current_member_period,solinker_successful_task_owner;
    DROP TRIGGER solinker_expense_rows_immutable ON solinker_monthly_expenses;
    ALTER TABLE solinker_monthly_expenses DROP COLUMN supersedes, DROP COLUMN batch_id, DROP COLUMN voided, DROP COLUMN id;
    ALTER TABLE solinker_monthly_expenses ADD PRIMARY KEY(period,provider,item,reference,kind);
    DROP TABLE solinker_expense_batches;
    UPDATE public.solinker_schema SET version = '20261212_192000_cloud_budget' WHERE id = 1;
  `)
}
