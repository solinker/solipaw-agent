import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    LOCK TABLE subscription_plan_versions,solinker_subscriptions,solinker_subscription_terms,
      solinker_payment_orders,solinker_redemption_batch_items,solinker_redemption_items,
      solinker_redemption_confirmations,solinker_member_periods,solinker_upgrade_quotes IN SHARE ROW EXCLUSIVE MODE;

    -- The existing CHECK constraints call this function on each updated row.
    CREATE OR REPLACE FUNCTION public.solinker_subscription_config_valid(cfg jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE AS $$
      SELECT jsonb_typeof(cfg)='object'
        AND (cfg - ARRAY['currency','priceCny','termMonths','grantEveryMonths','creditsPerGrant','creditExpiry','tier','limits',
          'displayOrder','purchasable','visible','recommended','upgradeThresholdCredits'])='{}'::jsonb
        AND cfg ?& ARRAY['currency','priceCny','termMonths','grantEveryMonths','creditsPerGrant','creditExpiry','tier','limits',
          'displayOrder','purchasable','visible','recommended','upgradeThresholdCredits']
        AND cfg->>'currency'='CNY'
        AND jsonb_typeof(cfg->'priceCny')='string' AND cfg->>'priceCny' ~ '^(0|[1-9][0-9]{0,11})[.][0-9]{2}$'
        AND jsonb_typeof(cfg->'termMonths')='number' AND jsonb_typeof(cfg->'grantEveryMonths')='number'
        AND cfg->>'termMonths' IN ('1','12') AND cfg->>'grantEveryMonths'='1'
        AND jsonb_typeof(cfg->'creditsPerGrant')='string' AND cfg->>'creditsPerGrant' ~ '^(0|[1-9][0-9]{0,41})[.][0-9]{6}$'
        AND (cfg->>'creditsPerGrant')::numeric > 0 AND cfg->>'creditExpiry' IN ('period_end','term_end')
        AND jsonb_typeof(cfg->'tier')='number' AND cfg->>'tier' ~ '^[0-9]+$'
        AND (cfg->>'tier')::numeric <= 2147483647 AND (cfg->>'displayOrder')::numeric <= 2147483647
        AND jsonb_typeof(cfg->'limits')='object'
        AND (SELECT array_agg(key ORDER BY key COLLATE "C") FROM jsonb_object_keys(cfg->'limits') key) =
          ARRAY['aiConcurrentRequests','apiCallsPerPeriod','apiRequestsPerSecond','cloudStorageMB','commercial',
            'dataRetentionDays','externalNotifications','graceDays','httpWebhookOutput','maxRunMinutes','maxTaskBrowsers','minScheduleMinutes',
            'modelSaleMultiplier','runDevices','runsOveragePercent','runsPerPeriod','triggers']
        AND NOT EXISTS (SELECT FROM jsonb_each(cfg->'limits') l WHERE jsonb_typeof(l.value) <>
          CASE WHEN l.key='triggers' THEN 'array' WHEN l.key IN ('commercial','externalNotifications','httpWebhookOutput') THEN 'boolean' ELSE 'number' END)
        AND NOT EXISTS (
          SELECT FROM (VALUES
            ('aiConcurrentRequests',1,6), ('apiCallsPerPeriod',0,100000000), ('apiRequestsPerSecond',1,10000),
            ('cloudStorageMB',0,1000000), ('dataRetentionDays',1,3650), ('graceDays',0,90),
            ('maxRunMinutes',1,1440), ('maxTaskBrowsers',1,20), ('minScheduleMinutes',1,44640),
            ('runDevices',1,1000), ('runsOveragePercent',0,100), ('runsPerPeriod',0,100000000)
          ) AS bounds(field,lo,hi)
          WHERE cfg->'limits'->>field !~ '^[0-9]+$' OR (cfg->'limits'->>field)::numeric NOT BETWEEN lo AND hi
        )
        AND (cfg#>>'{limits,modelSaleMultiplier}')::numeric BETWEEN 0.000001 AND 1
        AND mod((cfg#>>'{limits,modelSaleMultiplier}')::numeric,0.000001)=0
        AND cfg#>'{limits,triggers}' <@ '["schedule","webhook","localApi"]'::jsonb
        AND NOT EXISTS (SELECT FROM jsonb_array_elements(cfg#>'{limits,triggers}') item
          GROUP BY item HAVING count(*)>1)
        AND NOT EXISTS (SELECT FROM jsonb_each(cfg) e WHERE
          (e.key IN ('purchasable','visible','recommended') AND jsonb_typeof(e.value)<>'boolean') OR
          (e.key='displayOrder' AND (jsonb_typeof(e.value)<>'number' OR e.value::text !~ '^[0-9]+$')) OR
          (e.key='upgradeThresholdCredits' AND e.value<>'null'::jsonb AND
            (jsonb_typeof(e.value)<>'string' OR cfg->>'upgradeThresholdCredits' !~ '^[1-9][0-9]{0,7}[.]000000$')));
    $$;

    -- Grant the new benefit by the tier in each frozen agreement, independent of today's catalog.
    CREATE FUNCTION pg_temp.notification_terms(cfg jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT AS $$
      SELECT jsonb_set(cfg,'{limits,externalNotifications}',to_jsonb((cfg->>'tier')::integer > 0))
    $$;
    CREATE FUNCTION pg_temp.notification_offer(plan jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT AS $$
      SELECT jsonb_set(plan,'{config}',pg_temp.notification_terms(plan->'config'))
    $$;

    ALTER TABLE subscription_plan_versions DISABLE TRIGGER solinker_subscription_version_guard;
    UPDATE subscription_plan_versions SET config=pg_temp.notification_terms(config);
    ALTER TABLE subscription_plan_versions ENABLE TRIGGER solinker_subscription_version_guard;
    ALTER TABLE solinker_subscriptions DISABLE TRIGGER solinker_subscription_identity_guard;
    ALTER TABLE solinker_subscription_terms DISABLE TRIGGER solinker_subscription_terms_immutable;
    ALTER TABLE solinker_payment_orders DISABLE TRIGGER solinker_payment_order_guard;
    ALTER TABLE solinker_redemption_batch_items DISABLE TRIGGER solinker_frozen_benefit;
    ALTER TABLE solinker_redemption_items DISABLE TRIGGER solinker_redemption_items_immutable;
    ALTER TABLE solinker_redemption_confirmations DISABLE TRIGGER solinker_confirmation_immutable;

    UPDATE solinker_subscriptions SET frozen_config=pg_temp.notification_terms(frozen_config);
    UPDATE solinker_subscription_terms SET config=pg_temp.notification_terms(config);
    UPDATE solinker_payment_orders SET frozen_config=CASE WHEN kind='subscription'
      THEN pg_temp.notification_offer(frozen_config)
      ELSE jsonb_set(frozen_config,'{plan}',pg_temp.notification_offer(frozen_config->'plan')) END
      WHERE kind IN ('subscription','upgrade');
    UPDATE solinker_redemption_batch_items SET benefit=jsonb_set(benefit,'{plan}',pg_temp.notification_offer(benefit->'plan'))
      WHERE kind='subscription';
    UPDATE solinker_redemption_items SET frozen_plan=pg_temp.notification_offer(frozen_plan) WHERE kind='subscription';
    -- A repeated confirmation reads the original receipt. Its offer comes from the same frozen batch.
    UPDATE solinker_redemption_confirmations c SET result=jsonb_set(c.result,'{items}',(
      SELECT jsonb_agg(CASE WHEN item->>'kind'='subscription' THEN jsonb_set(item,'{plan}',b.benefit->'plan')
        ELSE item END ORDER BY n) FROM jsonb_array_elements(c.result->'items') WITH ORDINALITY AS entries(item,n)
    )) FROM solinker_redemption_redemptions r JOIN solinker_redemption_batch_items b ON b.batch_id=r.batch_id
      WHERE c.redemption_id=r.id AND b.kind='subscription';
    UPDATE solinker_upgrade_quotes SET quote=jsonb_set(quote,'{plan}',pg_temp.notification_offer(quote->'plan'));
    UPDATE solinker_member_periods p SET plans=(
      SELECT jsonb_agg(pg_temp.notification_offer(plan) ORDER BY n)
      FROM jsonb_array_elements(p.plans) WITH ORDINALITY AS item(plan,n)
    ) WHERE jsonb_array_length(p.plans)>0;

    SET CONSTRAINTS solinker_paid_order_conservation,solinker_paid_subscription_conservation,solinker_subscriptions_conservation IMMEDIATE;
    ALTER TABLE solinker_subscriptions ENABLE TRIGGER solinker_subscription_identity_guard;
    ALTER TABLE solinker_subscription_terms ENABLE TRIGGER solinker_subscription_terms_immutable;
    ALTER TABLE solinker_payment_orders ENABLE TRIGGER solinker_payment_order_guard;
    ALTER TABLE solinker_redemption_batch_items ENABLE TRIGGER solinker_frozen_benefit;
    ALTER TABLE solinker_redemption_items ENABLE TRIGGER solinker_redemption_items_immutable;
    ALTER TABLE solinker_redemption_confirmations ENABLE TRIGGER solinker_confirmation_immutable;
    SET CONSTRAINTS solinker_paid_order_conservation,solinker_paid_subscription_conservation,solinker_subscriptions_conservation DEFERRED;
    DROP FUNCTION pg_temp.notification_offer(jsonb);
    DROP FUNCTION pg_temp.notification_terms(jsonb);

    UPDATE public.solinker_schema SET version = '20261213_235900_task_notifications' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('任务通知权益已写入套餐条款，请从迁移前备份恢复。')
}
