import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs) {
  await db.execute(sql`
    ALTER TABLE solinker_desktop_logins DROP CONSTRAINT solinker_desktop_logins_kind_check,
      ADD CONSTRAINT solinker_desktop_logins_kind_check CHECK (kind IN ('registration','handoff','google','email','github'));
    CREATE TABLE solipaw_desktop_auth (
      id uuid PRIMARY KEY REFERENCES solinker_desktop_logins(id) ON DELETE CASCADE,
      purpose text NOT NULL CHECK (purpose IN ('register','login','github')),
      email text,
      code_digest varchar(64),
      attempts smallint NOT NULL DEFAULT 0,
      launch_digest varchar(64),
      state_digest varchar(64) UNIQUE,
      github_id varchar(32),
      email_confirmed boolean NOT NULL DEFAULT false,
      verified boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE solipaw_github_accounts (
      github_id varchar(32) PRIMARY KEY,
      owner_id integer NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      linked_at timestamptz NOT NULL DEFAULT now()
    );
    UPDATE public.solinker_schema SET version='20261229_150000_desktop_auth' WHERE id=1;
  `)
}

export async function down({ db }: MigrateDownArgs) {
  await db.execute(sql`
    -- Refuse to silently discard a linked provider or an active authorization.
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM solipaw_github_accounts) OR EXISTS (
        SELECT 1 FROM solinker_desktop_logins WHERE kind IN ('email','github') AND expires_at > now()
      ) THEN RAISE EXCEPTION 'Desktop sign-in records are still in use'; END IF;
    END $$;
    DELETE FROM solinker_desktop_logins WHERE kind IN ('email','github') AND expires_at<=now();
    DROP TABLE solipaw_desktop_auth, solipaw_github_accounts;
    ALTER TABLE solinker_desktop_logins DROP CONSTRAINT solinker_desktop_logins_kind_check,
      ADD CONSTRAINT solinker_desktop_logins_kind_check CHECK (kind IN ('registration','handoff','google'));
    UPDATE public.solinker_schema SET version='20261223_120000_agent_purposes' WHERE id=1;
  `)
}
