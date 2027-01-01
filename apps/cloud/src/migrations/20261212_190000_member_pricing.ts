import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: true }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE public.solinker_model_prices
      ADD COLUMN tier_multipliers jsonb,
      ADD COLUMN campaign jsonb,
      ADD CONSTRAINT solinker_model_price_tiers CHECK (tier_multipliers IS NULL OR
        (sales_mode = 'priced' AND jsonb_typeof(tier_multipliers) = 'array' AND jsonb_array_length(tier_multipliers) = 3)),
      ADD CONSTRAINT solinker_model_price_campaign CHECK (campaign IS NULL OR
        (sales_mode = 'free' AND jsonb_typeof(campaign) = 'object' AND procurement_input IS NOT NULL));
    CREATE INDEX solinker_usage_campaign_idx ON public.solinker_usage_pricing ((snapshot->>'campaignPriceId'))
      WHERE snapshot->>'campaignPriceId' IS NOT NULL;
    CREATE UNIQUE INDEX solinker_usage_accepted_quote_idx ON public.solinker_usage_pricing ((snapshot->>'acceptedQuoteId'))
      WHERE snapshot->>'acceptedQuoteId' IS NOT NULL;
    UPDATE public.solinker_schema SET version = '20261212_190000_member_pricing' WHERE id = 1;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX public.solinker_usage_accepted_quote_idx;
    DROP INDEX public.solinker_usage_campaign_idx;
    ALTER TABLE public.solinker_model_prices DROP COLUMN campaign, DROP COLUMN tier_multipliers;
    UPDATE public.solinker_schema SET version = '20261212_185000_commercial_policy' WHERE id = 1;
  `)
}
