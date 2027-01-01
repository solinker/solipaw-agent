import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    -- The ledger stores the model code and name at dispatch. The catalog can be deleted independently of that history.
    ALTER TABLE public.solinker_api_usage_requests DROP CONSTRAINT solinker_usage_model_id_fkey;

    CREATE FUNCTION public.solinker_check_usage_model() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'UPDATE' THEN
        IF NEW.model_id IS NOT DISTINCT FROM OLD.model_id THEN RETURN NEW; END IF;
      END IF;
      -- Keep the same row lock as the former FK check so a new dispatch and model deletion serialize.
      PERFORM 1 FROM public.ai_models WHERE code = NEW.model_id FOR KEY SHARE;
      IF NOT FOUND THEN
        RAISE foreign_key_violation USING MESSAGE = 'Usage attribution requires an existing model';
      END IF;
      RETURN NEW;
    END; $$;
    CREATE TRIGGER solinker_check_usage_model AFTER INSERT OR UPDATE OF model_id ON public.solinker_api_usage_requests
      FOR EACH ROW WHEN (NEW.model_id IS NOT NULL) EXECUTE FUNCTION public.solinker_check_usage_model();

    UPDATE public.solinker_schema SET version = '20261212_195000_preserve_usage_on_model_delete' WHERE id = 1;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    -- Restoring the original constraint requires that every historical model still exists.
    ALTER TABLE public.solinker_api_usage_requests ADD CONSTRAINT solinker_usage_model_id_fkey
      FOREIGN KEY (model_id) REFERENCES public.ai_models(code) ON DELETE RESTRICT;
    DROP TRIGGER solinker_check_usage_model ON public.solinker_api_usage_requests;
    DROP FUNCTION public.solinker_check_usage_model();
    UPDATE public.solinker_schema SET version = '20261212_194000_customer_adjustments' WHERE id = 1;
  `)
}
