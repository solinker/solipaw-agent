import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs) {
  await db.execute(sql`
    CREATE TABLE solipaw_browser_keys (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      guest_host text UNIQUE,
      owner_id integer UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      max_concurrency integer NOT NULL DEFAULT 1 CHECK (max_concurrency BETWEEN 1 AND 10000),
      revoked boolean NOT NULL DEFAULT false,
      revision integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(),
      CHECK ((guest_host IS NULL) <> (owner_id IS NULL)),
      CHECK (owner_id IS NOT NULL OR max_concurrency=1)
    );
    CREATE TABLE solipaw_browser_leases (
      token_hash text PRIMARY KEY,
      key_id uuid NOT NULL REFERENCES solipaw_browser_keys(id) ON DELETE CASCADE,
      host_hash text NOT NULL,
      instance_id uuid NOT NULL,
      version text NOT NULL,
      expires_at timestamptz NOT NULL,
      UNIQUE (host_hash, instance_id)
    );
    CREATE INDEX solipaw_browser_lease_expiry ON solipaw_browser_leases(expires_at);
    CREATE INDEX solipaw_browser_lease_key ON solipaw_browser_leases(key_id,host_hash);
    CREATE TABLE solipaw_browser_license_log (
      id bigserial PRIMARY KEY, key_id uuid NOT NULL, admin_id integer NOT NULL,
      max_concurrency integer NOT NULL, revoked boolean NOT NULL, reason text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    UPDATE public.solinker_schema SET version='20261229_160000_browser_leases' WHERE id=1;
  `)
}

export async function down({ db }: MigrateDownArgs) {
  await db.execute(sql`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM solipaw_browser_keys) OR EXISTS (SELECT 1 FROM solipaw_browser_license_log)
      THEN RAISE EXCEPTION 'Browser licenses are still in use'; END IF;
    END $$;
    DROP TABLE solipaw_browser_license_log, solipaw_browser_leases, solipaw_browser_keys;
    UPDATE public.solinker_schema SET version='20261229_150000_desktop_auth' WHERE id=1;
  `)
}
