import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

/** Append-only operational receipts. An adjustment never changes the customer's paid principal. */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE INDEX solinker_orders_by_creation ON solinker_payment_orders(created_at DESC,id DESC);
    CREATE TABLE solinker_customer_adjustments (
      request_id uuid PRIMARY KEY, owner_id integer NOT NULL REFERENCES users(id),
      admin_id integer NOT NULL, kind text NOT NULL CHECK(kind IN ('credits','runs','storage','transfer')),
      amount integer NOT NULL CHECK(amount>0), reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 2 AND 200),
      source_id uuid UNIQUE NOT NULL, created_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
      CHECK(expires_at>created_at)
    );
    CREATE INDEX solinker_adjustment_history ON solinker_customer_adjustments(owner_id,created_at DESC);
    CREATE TRIGGER solinker_customer_adjustment_history BEFORE UPDATE OR DELETE ON solinker_customer_adjustments
      FOR EACH ROW EXECUTE FUNCTION solinker_wallet_immutable();
    UPDATE public.solinker_schema SET version = '20261212_194000_customer_adjustments' WHERE id = 1;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DO $$ BEGIN
      IF EXISTS (SELECT FROM solinker_customer_adjustments)
      THEN RAISE EXCEPTION 'Customer adjustments must be preserved'; END IF;
    END $$;
    DROP TABLE solinker_customer_adjustments;
    DROP INDEX solinker_orders_by_creation;
    UPDATE public.solinker_schema SET version = '20261212_193000_operating_expenses' WHERE id = 1;
  `)
}
