import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`

    -- Normalize every persisted caller once. Runtime schemas only accept complete terms.
    LOCK TABLE subscription_plans,subscription_plan_versions,solinker_subscriptions,solinker_subscription_terms,
      solinker_payment_orders,solinker_redemption_batch_items,solinker_redemption_items,solinker_member_periods,
      solinker_upgrade_quotes IN SHARE ROW EXCLUSIVE MODE;
    INSERT INTO solinker_membership_terms_archive(source,source_id,original)
      SELECT 'version',v.id::text,v.config FROM subscription_plan_versions v
        JOIN subscription_plans p ON p.id=v.plan_id
        WHERE p.code<>'free' OR v.revision>3 OR EXISTS (SELECT 1 FROM users)
          OR EXISTS (SELECT 1 FROM admin_users) OR EXISTS (SELECT 1 FROM solinker_commercial_releases)
      UNION ALL SELECT 'subscription',id::text,frozen_config FROM solinker_subscriptions
      UNION ALL SELECT 'term',id::text,config FROM solinker_subscription_terms
      UNION ALL SELECT 'order',id::text,frozen_config FROM solinker_payment_orders WHERE kind IN ('subscription','upgrade')
      UNION ALL SELECT 'redemption_batch',batch_id::text,benefit FROM solinker_redemption_batch_items WHERE kind='subscription'
      UNION ALL SELECT 'redemption_item',id::text,frozen_plan FROM solinker_redemption_items WHERE kind='subscription'
      UNION ALL SELECT 'period',jsonb_build_array(owner_id,starts_at)::text,plans FROM solinker_member_periods
      UNION ALL SELECT 'quote',id::text,quote FROM solinker_upgrade_quotes
      ON CONFLICT (source,source_id) DO NOTHING;

    -- Materialize the values already promised to historical subscribers and discard retired keys.
    CREATE FUNCTION pg_temp.complete_membership(cfg jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT AS $$
      WITH defaults(limits) AS (VALUES ('{
        "commercial":false,"modelSaleMultiplier":1,"aiConcurrentRequests":6,"runsPerPeriod":0,
        "runsOveragePercent":0,"runDevices":1,"maxTaskBrowsers":20,"minScheduleMinutes":60,"maxRunMinutes":30,
        "triggers":["schedule"],"httpWebhookOutput":false,"cloudStorageMB":100,"apiCallsPerPeriod":100,
        "apiRequestsPerSecond":1,"dataRetentionDays":7,"graceDays":0
      }'::jsonb))
      SELECT jsonb_build_object('displayOrder',cfg->'tier','visible',true,'recommended',false,
        'purchasable',cfg->>'priceCny'<>'0.00','upgradeThresholdCredits',null) || cfg ||
        jsonb_build_object('limits',(SELECT jsonb_object_agg(key,coalesce(cfg->'limits'->key,value))
          FROM jsonb_each(defaults.limits))) FROM defaults
    $$;
    CREATE FUNCTION pg_temp.complete_offer(plan jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT AS $$
      SELECT jsonb_set(plan,'{config}',pg_temp.complete_membership(plan->'config'))
    $$;

    ALTER TABLE subscription_plan_versions DISABLE TRIGGER solinker_subscription_version_guard;
    UPDATE subscription_plan_versions SET config=pg_temp.complete_membership(config)
      WHERE config IS DISTINCT FROM pg_temp.complete_membership(config);
    ALTER TABLE subscription_plan_versions ENABLE TRIGGER solinker_subscription_version_guard;
    ALTER TABLE solinker_subscriptions DISABLE TRIGGER solinker_subscription_identity_guard;
    ALTER TABLE solinker_subscription_terms DISABLE TRIGGER solinker_subscription_terms_immutable;
    ALTER TABLE solinker_payment_orders DISABLE TRIGGER solinker_payment_order_guard;
    ALTER TABLE solinker_redemption_batch_items DISABLE TRIGGER solinker_frozen_benefit;
    ALTER TABLE solinker_redemption_items DISABLE TRIGGER solinker_redemption_items_immutable;
    UPDATE solinker_subscriptions SET frozen_config=pg_temp.complete_membership(frozen_config)
      WHERE frozen_config IS DISTINCT FROM pg_temp.complete_membership(frozen_config);
    UPDATE solinker_subscription_terms SET config=pg_temp.complete_membership(config)
      WHERE config IS DISTINCT FROM pg_temp.complete_membership(config);
    UPDATE solinker_payment_orders SET frozen_config=CASE WHEN kind='subscription'
      THEN pg_temp.complete_offer(frozen_config)
      ELSE jsonb_set(frozen_config,'{plan}',pg_temp.complete_offer(frozen_config->'plan')) END
      WHERE kind IN ('subscription','upgrade');
    UPDATE solinker_redemption_batch_items SET benefit=jsonb_set(benefit,'{plan}',pg_temp.complete_offer(benefit->'plan'))
      WHERE kind='subscription';
    UPDATE solinker_redemption_items SET frozen_plan=pg_temp.complete_offer(frozen_plan) WHERE kind='subscription';
    UPDATE solinker_upgrade_quotes SET quote=jsonb_set(quote,'{plan}',pg_temp.complete_offer(quote->'plan'));
    UPDATE solinker_member_periods p SET plans=(
      SELECT jsonb_agg(pg_temp.complete_offer(plan) ORDER BY n)
      FROM jsonb_array_elements(p.plans) WITH ORDINALITY AS item(plan,n)
    ) WHERE jsonb_array_length(p.plans)>0;
    SET CONSTRAINTS solinker_paid_order_conservation,solinker_paid_subscription_conservation,solinker_subscriptions_conservation IMMEDIATE;
    ALTER TABLE solinker_subscriptions ENABLE TRIGGER solinker_subscription_identity_guard;
    ALTER TABLE solinker_subscription_terms ENABLE TRIGGER solinker_subscription_terms_immutable;
    ALTER TABLE solinker_payment_orders ENABLE TRIGGER solinker_payment_order_guard;
    ALTER TABLE solinker_redemption_batch_items ENABLE TRIGGER solinker_frozen_benefit;
    ALTER TABLE solinker_redemption_items ENABLE TRIGGER solinker_redemption_items_immutable;
    SET CONSTRAINTS solinker_paid_order_conservation,solinker_paid_subscription_conservation,solinker_subscriptions_conservation DEFERRED;
    DROP FUNCTION pg_temp.complete_offer(jsonb);
    DROP FUNCTION pg_temp.complete_membership(jsonb);

    UPDATE subscription_plans SET enabled=true,updated_at=now() WHERE code='free' AND NOT enabled;

    -- Replace the built-in, pre-launch free preset. Keep administrator-created offers and historical versions.
    WITH preset AS (
      INSERT INTO subscription_plan_versions(name,plan_id,revision,published,config)
      SELECT left(p.name,80)||' · v'||r.next,p.id,r.next,true,
        v.config || jsonb_build_object('creditsPerGrant','20.000000','purchasable',false,
          'limits',(v.config->'limits') || '{"aiConcurrentRequests":1,"maxTaskBrowsers":1,"cloudStorageMB":5,
          "dataRetentionDays":3,"triggers":["schedule","localApi"]}'::jsonb)
      FROM subscription_plans p JOIN subscription_plan_versions v ON v.id=p.active_version_id
      CROSS JOIN LATERAL (SELECT max(revision)+1 AS next FROM subscription_plan_versions WHERE plan_id=p.id) r
      WHERE p.code='free' AND v.revision=3 AND v.config->>'creditsPerGrant'='1000.000000'
        AND v.config#>>'{limits,commercial}'='false'
      RETURNING id,plan_id
    ) UPDATE subscription_plans p SET active_version_id=v.id,updated_at=now() FROM preset v WHERE v.plan_id=p.id;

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
            'dataRetentionDays','graceDays','httpWebhookOutput','maxRunMinutes','maxTaskBrowsers','minScheduleMinutes',
            'modelSaleMultiplier','runDevices','runsOveragePercent','runsPerPeriod','triggers']
        AND NOT EXISTS (SELECT FROM jsonb_each(cfg->'limits') l WHERE jsonb_typeof(l.value) <>
          CASE WHEN l.key='triggers' THEN 'array' WHEN l.key IN ('commercial','httpWebhookOutput') THEN 'boolean' ELSE 'number' END)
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

    -- Reserve fractional free grants at the exact same precision as the wallet lot.
    ALTER TABLE solinker_commercial_releases ALTER COLUMN monthly_reward_limit TYPE numeric(48,6);
    ALTER TABLE solinker_reward_budgets ALTER COLUMN committed TYPE numeric(48,6);

    UPDATE public.solinker_schema SET version = '20261213_235500_strict_membership' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('完整套餐条款不可无损降级，请从迁移前备份恢复。')
}
