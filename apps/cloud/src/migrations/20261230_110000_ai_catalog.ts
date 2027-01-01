import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'
import { bundledAiCatalog } from '@solipaw/contracts/ai-catalog-seed'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs) {
  await db.execute(sql`
    CREATE TABLE public.solipaw_ai_providers (
      id text PRIMARY KEY, data jsonb NOT NULL CHECK (data->>'id' = id)
    );
    CREATE TABLE public.solipaw_ai_models (
      provider_id text NOT NULL REFERENCES public.solipaw_ai_providers(id) ON DELETE CASCADE,
      id text NOT NULL, data jsonb NOT NULL CHECK (data->>'id' = id), PRIMARY KEY(provider_id, id)
    );
    CREATE TABLE public.solipaw_ai_catalog_releases (
      revision integer PRIMARY KEY CHECK (revision > 0), created_at timestamptz NOT NULL DEFAULT now(),
      admin_id integer, note text NOT NULL, rollback_from integer REFERENCES public.solipaw_ai_catalog_releases(revision),
      body text NOT NULL, signature text, provider_count integer NOT NULL, model_count integer NOT NULL,
      CHECK (revision = 1 OR (signature IS NOT NULL AND admin_id IS NOT NULL))
    );
  `)
  for (const { models, ...provider } of bundledAiCatalog.providers) {
    await db.execute(sql`INSERT INTO public.solipaw_ai_providers VALUES (${provider.id}, ${JSON.stringify(provider)}::jsonb)`)
    await db.execute(sql`INSERT INTO public.solipaw_ai_models
      SELECT ${provider.id}, item->>'id', item FROM jsonb_array_elements(${JSON.stringify(models)}::jsonb) item`)
  }
  await db.execute(sql`INSERT INTO public.solipaw_ai_catalog_releases(revision,note,body,provider_count,model_count)
    VALUES (1,'初始目录',${JSON.stringify(bundledAiCatalog)},${bundledAiCatalog.providers.length},
      (SELECT count(*) FROM public.solipaw_ai_models))`)
  await db.execute(sql`UPDATE public.solinker_schema SET version='20261230_110000_ai_catalog' WHERE id=1`)
}

export async function down({ db }: MigrateDownArgs) {
  await db.execute(sql`
    DO $$ BEGIN RAISE EXCEPTION 'Preserve catalog drafts and history. Roll back the application independently.'; END $$;
  `)
}
