import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE OR REPLACE FUNCTION public.solinker_subscription_config_valid(cfg jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE AS $$
      SELECT jsonb_typeof(cfg)='object'
        AND (cfg - ARRAY['currency','priceCny','termMonths','grantEveryMonths','creditsPerGrant','creditExpiry','tier','limits',
          'displayOrder','purchasable','visible','recommended','upgradeThresholdCredits'])='{}'::jsonb
        AND cfg->>'currency'='CNY'
        AND jsonb_typeof(cfg->'priceCny')='string' AND cfg->>'priceCny' ~ '^(0|[1-9][0-9]{0,11})[.][0-9]{2}$'
        AND jsonb_typeof(cfg->'termMonths')='number' AND jsonb_typeof(cfg->'grantEveryMonths')='number'
        AND cfg->>'termMonths' IN ('1','12') AND cfg->>'grantEveryMonths'='1'
        AND jsonb_typeof(cfg->'creditsPerGrant')='string' AND cfg->>'creditsPerGrant' ~ '^(0|[1-9][0-9]{0,41})[.][0-9]{6}$'
        AND (cfg->>'creditsPerGrant')::numeric > 0 AND cfg->>'creditExpiry' IN ('period_end','term_end')
        AND jsonb_typeof(cfg->'tier')='number' AND cfg->>'tier' ~ '^[0-9]+$'
        AND jsonb_typeof(cfg->'limits')='object'
        AND NOT EXISTS (SELECT FROM jsonb_each(cfg) e WHERE
          (e.key IN ('purchasable','visible','recommended') AND jsonb_typeof(e.value)<>'boolean') OR
          (e.key='displayOrder' AND (jsonb_typeof(e.value)<>'number' OR e.value::text !~ '^[0-9]+$')) OR
          (e.key='upgradeThresholdCredits' AND e.value<>'null'::jsonb AND
            (jsonb_typeof(e.value)<>'string' OR cfg->>'upgradeThresholdCredits' !~ '^[1-9][0-9]{0,7}[.]000000$')));
    $$;

    -- Offer changes apply to new purchases. Existing published versions stay untouched.
    WITH launch(code,windows,mb,days,calls,rps,multiplier,threshold,output) AS (VALUES
      ('free',1,5,3,100,1,1.0,NULL,false),
      ('member.personal',2,200,15,3000,5,0.50,'900.000000',false),
      ('member.professional',10,500,30,30000,10,0.48,'2900.000000',true),
      ('member.max',20,2000,90,300000,20,0.45,'9900.000000',true)
    ), published AS (
      INSERT INTO subscription_plan_versions(name,plan_id,revision,published,config)
      SELECT left(p.name,80)||' · v'||r.next,p.id,r.next,true,
        v.config || jsonb_build_object('displayOrder',v.config->'tier','visible',true,'purchasable',p.code<>'free',
          'recommended',p.code='member.professional','upgradeThresholdCredits',l.threshold,
          'limits',((v.config->'limits')-'cloudTransferMB'::text) || jsonb_build_object(
            'modelSaleMultiplier',coalesce(l.multiplier,1),'apiCallsPerPeriod',coalesce(l.calls,100),
            'apiRequestsPerSecond',coalesce(l.rps,1)) ||
          CASE WHEN l.code IS NOT NULL AND v.config#>>'{limits,commercial}'='true' THEN
            jsonb_build_object('maxTaskBrowsers',l.windows,'cloudStorageMB',l.mb,'dataRetentionDays',l.days,
              'httpWebhookOutput',l.output,'triggers',CASE WHEN p.code='free' THEN '["schedule","localApi"]'::jsonb
                ELSE '["schedule","localApi","webhook"]'::jsonb END)
          ELSE '{}'::jsonb END)
      FROM subscription_plans p JOIN subscription_plan_versions v ON v.id=p.active_version_id AND v.published
      CROSS JOIN LATERAL (SELECT max(revision)+1 AS next FROM subscription_plan_versions WHERE plan_id=p.id) r
      LEFT JOIN launch l ON p.code=l.code
      WHERE v.config#>>'{limits,commercial}'='true' OR p.code<>'free'
      RETURNING id,plan_id
    )
    UPDATE subscription_plans p SET active_version_id=v.id,updated_at=now() FROM published v WHERE v.plan_id=p.id;

    -- Existing contracts predate membership-level multipliers. Freeze their last Flash rate once,
    -- including the matching payment/redemption proof and every renewal period. Existing values win.
    LOCK TABLE solinker_subscriptions,solinker_subscription_terms,solinker_payment_orders,
      solinker_redemption_batch_items,solinker_redemption_items,solinker_member_periods,
      solinker_upgrade_quotes IN SHARE ROW EXCLUSIVE MODE;
    CREATE TABLE public.solinker_membership_terms_archive AS
      SELECT 'subscription' AS source,id::text AS source_id,frozen_config AS original FROM solinker_subscriptions
      UNION ALL SELECT 'term',id::text,config FROM solinker_subscription_terms
      UNION ALL SELECT 'order',id::text,frozen_config FROM solinker_payment_orders WHERE kind IN ('subscription','upgrade')
      UNION ALL SELECT 'redemption_batch',batch_id::text,benefit FROM solinker_redemption_batch_items WHERE kind='subscription'
      UNION ALL SELECT 'redemption_item',id::text,frozen_plan FROM solinker_redemption_items WHERE kind='subscription'
      UNION ALL SELECT 'period',jsonb_build_array(owner_id,starts_at)::text,plans FROM solinker_member_periods
      UNION ALL SELECT 'quote',id::text,quote FROM solinker_upgrade_quotes;
    ALTER TABLE public.solinker_membership_terms_archive ADD PRIMARY KEY(source,source_id);

    -- A plan-level scalar must be lossless. A split rate or disagreement between live channels
    -- requires a pricing decision before migrating. Without a live Flash price use the original launch rates.
    CREATE TEMP TABLE frozen_grade_limits ON COMMIT DROP AS
      WITH grades(rank,calls,rps,default_rate) AS (VALUES
        (0,100,1,1.0),(1,3000,5,0.48),(2,30000,10,0.46),(3,300000,20,0.45)
      ), flash AS (
        SELECT p.* FROM ai_models m CROSS JOIN LATERAL (
          SELECT * FROM solinker_model_prices WHERE model_id=m.id AND effective_from<=now()
          ORDER BY effective_from DESC LIMIT 1
        ) p WHERE m.upstream_model='deepseek-v4.1-flash' AND m.audience='user' AND m.enabled AND p.sales_mode='priced'
      )
      SELECT g.rank,jsonb_build_object('apiCallsPerPeriod',g.calls,'apiRequestsPerSecond',g.rps,
        'modelSaleMultiplier',coalesce(r.low,g.default_rate)) AS limits,r.low,r.high
      FROM grades g CROSS JOIN LATERAL (
        SELECT min(v.rate) AS low,max(v.rate) AS high FROM flash f
        CROSS JOIN LATERAL (VALUES
          (coalesce((f.tier_multipliers->(g.rank-1)->>'input')::numeric,f.sales_input)),
          (coalesce((f.tier_multipliers->(g.rank-1)->>'cacheRead')::numeric,f.sales_cache_read)),
          (coalesce((f.tier_multipliers->(g.rank-1)->>'output')::numeric,f.sales_output))
        ) v(rate) WHERE g.rank>0
      ) r;
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM frozen_grade_limits WHERE low<>high OR low<0.000001 OR high>1 OR low<>round(low,6)) THEN
        RAISE EXCEPTION '历史 Flash 会员倍率存在分项、渠道差异或超出范围，请先核对并统一后再迁移';
      END IF;
    END $$;

    CREATE FUNCTION pg_temp.enrich_terms(code text,cfg jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT jsonb_set(cfg,'{limits}',g.limits || (cfg->'limits')) FROM frozen_grade_limits g
      WHERE g.rank=CASE
        WHEN cfg#>>'{limits,commercial}'='true' AND cfg->>'tier' IN ('1','2','3') THEN (cfg->>'tier')::int
        WHEN code IN ('member.personal','member.basic') THEN 1
        WHEN code IN ('member.professional','member.standard') THEN 2
        WHEN code IN ('member.max','member.pro') THEN 3
        ELSE 0 END
    $$;
    CREATE FUNCTION pg_temp.enrich_plan(plan jsonb,progress boolean) RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT jsonb_set(plan,'{config}',CASE WHEN progress THEN
        jsonb_build_object('upgradeThresholdCredits',plan#>'{config,creditsPerGrant}') ELSE '{}'::jsonb END
        || pg_temp.enrich_terms(plan->>'code',plan->'config'))
    $$;

    -- Pause only the write-once checks, within this transaction. Keep all conservation checks enabled.
    ALTER TABLE solinker_subscriptions DISABLE TRIGGER solinker_subscription_identity_guard;
    ALTER TABLE solinker_subscription_terms DISABLE TRIGGER solinker_subscription_terms_immutable;
    ALTER TABLE solinker_payment_orders DISABLE TRIGGER solinker_payment_order_guard;
    ALTER TABLE solinker_redemption_batch_items DISABLE TRIGGER solinker_frozen_benefit;
    ALTER TABLE solinker_redemption_items DISABLE TRIGGER solinker_redemption_items_immutable;
    UPDATE solinker_subscriptions SET frozen_config=pg_temp.enrich_terms(plan_code,frozen_config);
    UPDATE solinker_subscription_terms t SET config=pg_temp.enrich_terms(s.plan_code,t.config)
      FROM solinker_subscriptions s WHERE s.id=t.subscription_id;
    UPDATE solinker_payment_orders SET frozen_config=CASE WHEN kind='subscription'
      THEN pg_temp.enrich_plan(frozen_config,false)
      ELSE jsonb_set(frozen_config,'{plan}',pg_temp.enrich_plan(frozen_config->'plan',true)) END
      WHERE kind IN ('subscription','upgrade');
    UPDATE solinker_redemption_batch_items SET benefit=jsonb_set(benefit,'{plan}',pg_temp.enrich_plan(benefit->'plan',false))
      WHERE kind='subscription';
    UPDATE solinker_redemption_items SET frozen_plan=pg_temp.enrich_plan(frozen_plan,false) WHERE kind='subscription';
    UPDATE solinker_upgrade_quotes SET quote=jsonb_set(quote,'{plan}',pg_temp.enrich_plan(quote->'plan',true));
    UPDATE solinker_member_periods p SET plans=(
      SELECT jsonb_agg(pg_temp.enrich_plan(plan,true) ORDER BY n)
      FROM jsonb_array_elements(p.plans) WITH ORDINALITY AS item(plan,n)
    ) WHERE jsonb_array_length(p.plans)>0;
    SET CONSTRAINTS solinker_paid_order_conservation,solinker_paid_subscription_conservation,solinker_subscriptions_conservation IMMEDIATE;
    ALTER TABLE solinker_subscriptions ENABLE TRIGGER solinker_subscription_identity_guard;
    ALTER TABLE solinker_subscription_terms ENABLE TRIGGER solinker_subscription_terms_immutable;
    ALTER TABLE solinker_payment_orders ENABLE TRIGGER solinker_payment_order_guard;
    ALTER TABLE solinker_redemption_batch_items ENABLE TRIGGER solinker_frozen_benefit;
    ALTER TABLE solinker_redemption_items ENABLE TRIGGER solinker_redemption_items_immutable;
    SET CONSTRAINTS solinker_paid_order_conservation,solinker_paid_subscription_conservation,solinker_subscriptions_conservation DEFERRED;
    DROP FUNCTION pg_temp.enrich_plan(jsonb,boolean);
    DROP FUNCTION pg_temp.enrich_terms(text,jsonb);
    UPDATE public.solinker_schema SET version = '20261213_215000_dynamic_membership' WHERE id = 1;
  `)
}

export async function down(): Promise<never> {
  throw new Error('动态等级与独立升档门槛无法无损降级，请恢复迁移前备份。')
}
