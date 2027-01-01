import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs) {
  await db.execute(sql`
    -- Works for all registration paths and rolls back with the users row.
    -- Existing licenses keep their limits and revocation status. An account
    -- registered before this migration can create its license on first use.
    CREATE FUNCTION public.solipaw_provision_browser_key() RETURNS trigger
      LANGUAGE plpgsql AS $key$
      BEGIN
        INSERT INTO public.solipaw_browser_keys(owner_id) VALUES (NEW.id);
        RETURN NEW;
      END;
      $key$;
    CREATE TRIGGER solipaw_provision_browser_key
      AFTER INSERT ON public.users
      FOR EACH ROW EXECUTE FUNCTION public.solipaw_provision_browser_key();

    CREATE TABLE public.solipaw_browser_launch_keys (
      token_hash text PRIMARY KEY,
      key_id uuid NOT NULL REFERENCES public.solipaw_browser_keys(id) ON DELETE CASCADE,
      host_hash text NOT NULL,
      payload_sha256 text NOT NULL,
      expires_at timestamptz NOT NULL
    );
    CREATE INDEX solipaw_browser_launch_expiry ON public.solipaw_browser_launch_keys(expires_at);
    CREATE INDEX solipaw_browser_launch_license ON public.solipaw_browser_launch_keys(key_id);

    -- Legacy rows are still counted until expiry but cannot be renewed as v2.
    ALTER TABLE public.solipaw_browser_leases ADD COLUMN payload_sha256 text;
    CREATE TABLE public.solipaw_browser_lease_nonces (
      token_hash text NOT NULL REFERENCES public.solipaw_browser_leases(token_hash) ON DELETE CASCADE,
      nonce uuid NOT NULL,
      PRIMARY KEY (token_hash, nonce)
    );
    UPDATE public.solinker_schema SET version='20261229_180000_browser_lease_v2' WHERE id=1;
  `)
}

export async function down({ db }: MigrateDownArgs) {
  await db.execute(sql`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM public.solipaw_browser_launch_keys WHERE expires_at>now())
        OR EXISTS (SELECT 1 FROM public.solipaw_browser_leases WHERE payload_sha256 IS NOT NULL AND expires_at>now())
      THEN RAISE EXCEPTION 'Browser v2 credentials are still in use'; END IF;
    END $$;
    DROP TRIGGER solipaw_provision_browser_key ON public.users;
    DROP FUNCTION public.solipaw_provision_browser_key();
    DROP TABLE public.solipaw_browser_launch_keys, public.solipaw_browser_lease_nonces;
    ALTER TABLE public.solipaw_browser_leases DROP COLUMN payload_sha256;
    UPDATE public.solinker_schema SET version='20261229_170000_cloud_workspace' WHERE id=1;
  `)
}
