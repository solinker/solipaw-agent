import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// Drops the pricing policy tables, the model's policy and historical CNY columns, and the usage CNY estimate that the
// previous release reads and writes.
export const effect: MigrationEffect = {
  compatible: false,
  deletes: '删除旧计价策略与版本（pricing_policies、pricing_policy_versions、solinker_pricing_changes）、模型上的“历史人民币预估价”，以及用量记录里按历史人民币价估算的费用列（estimated_cost 等）。现有生效价格转换为官方价目与模型价格记录；用量与钱包里的计价快照逐字段转换为 v2，金额不变。',
}

/**
 * 模型计价重新设计（docs/model-pricing-redesign.md，2026-12-11）。
 *
 * 1. 新表：积分面值 `solinker_credit_rates`、官方价目 `solinker_price_sheets` 及其价格记录 `solinker_price_sheet_revisions`、
 *    模型价格记录 `solinker_model_prices`。价格记录只追加：不能修改，只能删除还没生效的记录（取消预约调价）。
 * 2. 转换现有生效价格：全站积分面值取生效销售版本里最常见的 creditsPerCny，其余模型把差异折进售价倍率；被生效销售／采购
 *    版本引用的每个基础价版本成为一张官方价目；每个模型写第 1 条价格记录。没有关联销售策略的模型（此前按免费处理）写“免费”；
 *    关联了但价格不可用的模型不写记录并停用。转换报告打印到标准错误：deploy.sh 在生产库副本上演练迁移时就能看到。
 * 3. 用量影子计价与钱包报价里的 v1 快照逐字段转换为 v2（值不变）。
 * 4. 删除旧表、旧列、触发器，以及用量记录的人民币估算列。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE solinker_credit_rates (
    id serial PRIMARY KEY,
    credits_per_cny numeric(15,6) NOT NULL CHECK (credits_per_cny > 0),
    effective_from timestamptz NOT NULL UNIQUE,
    note varchar(200),
    admin_id integer,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
  );
  CREATE TABLE solinker_price_sheets (
    id serial PRIMARY KEY,
    code varchar(100) NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'),
    name varchar(100) NOT NULL CHECK (btrim(name) <> ''),
    vendor varchar(32) NOT NULL,
    source_url varchar(2048),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
  );
  CREATE TABLE solinker_price_sheet_revisions (
    id serial PRIMARY KEY,
    sheet_id integer NOT NULL REFERENCES solinker_price_sheets(id) ON DELETE CASCADE,
    revision integer NOT NULL CHECK (revision > 0),
    effective_from timestamptz NOT NULL,
    config jsonb NOT NULL CHECK (jsonb_typeof(config) = 'object' AND config->>'currency' = 'CNY' AND config->>'mode' IN ('fixed','scheduled')),
    note varchar(200),
    admin_id integer,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (sheet_id, revision),
    UNIQUE (sheet_id, effective_from)
  );
  CREATE INDEX solinker_price_sheet_revisions_current_idx ON solinker_price_sheet_revisions (sheet_id, effective_from DESC);
  CREATE TABLE solinker_model_prices (
    id serial PRIMARY KEY,
    model_id integer NOT NULL REFERENCES ai_models(id) ON DELETE CASCADE,
    revision integer NOT NULL CHECK (revision > 0),
    effective_from timestamptz NOT NULL,
    sheet_id integer REFERENCES solinker_price_sheets(id) ON DELETE RESTRICT,
    sales_mode varchar(8) NOT NULL CHECK (sales_mode IN ('priced','free')),
    sales_input numeric(15,6), sales_cache_read numeric(15,6), sales_output numeric(15,6),
    procurement_input numeric(15,6), procurement_cache_read numeric(15,6), procurement_output numeric(15,6),
    batch_id uuid,
    note varchar(200),
    admin_id integer,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (model_id, revision),
    UNIQUE (model_id, effective_from),
    CONSTRAINT solinker_model_prices_free CHECK ((sales_mode = 'free') = (sales_input IS NULL AND sales_cache_read IS NULL AND sales_output IS NULL)),
    CONSTRAINT solinker_model_prices_priced CHECK (sales_mode = 'free' OR (sheet_id IS NOT NULL
      AND sales_input IS NOT NULL AND sales_cache_read IS NOT NULL AND sales_output IS NOT NULL
      AND sales_input >= 0 AND sales_cache_read >= 0 AND sales_output >= 0 AND sales_input + sales_cache_read + sales_output > 0)),
    CONSTRAINT solinker_model_prices_procurement CHECK ((procurement_input IS NULL AND procurement_cache_read IS NULL AND procurement_output IS NULL)
      OR (sheet_id IS NOT NULL AND procurement_input >= 0 AND procurement_cache_read >= 0 AND procurement_output >= 0))
  );
  CREATE INDEX solinker_model_prices_current_idx ON solinker_model_prices (model_id, effective_from DESC);
  CREATE INDEX solinker_model_prices_sheet_idx ON solinker_model_prices (sheet_id);

  -- Price records are append-only: no updates, and only a record not yet in force may be deleted (cancelling a scheduled
  -- change). Deleting its model or sheet removes them all; snapshots keep their own copy of every price.
  CREATE FUNCTION solinker_protect_price_record() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'Price records are immutable' USING ERRCODE = '23514'; END IF;
    IF OLD.effective_from > now() THEN RETURN OLD; END IF;
    -- Each branch reads only the columns of its own table.
    IF TG_TABLE_NAME = 'solinker_model_prices' THEN
      IF NOT EXISTS (SELECT 1 FROM ai_models WHERE id = OLD.model_id) THEN RETURN OLD; END IF;
    ELSIF TG_TABLE_NAME = 'solinker_price_sheet_revisions' THEN
      IF NOT EXISTS (SELECT 1 FROM solinker_price_sheets WHERE id = OLD.sheet_id) THEN RETURN OLD; END IF;
    END IF;
    RAISE EXCEPTION 'Price records in force cannot be deleted' USING ERRCODE = '23514';
  END; $$;
  CREATE TRIGGER solinker_protect_credit_rate BEFORE UPDATE OR DELETE ON solinker_credit_rates
    FOR EACH ROW EXECUTE FUNCTION solinker_protect_price_record();
  CREATE TRIGGER solinker_protect_sheet_revision BEFORE UPDATE OR DELETE ON solinker_price_sheet_revisions
    FOR EACH ROW EXECUTE FUNCTION solinker_protect_price_record();
  CREATE TRIGGER solinker_protect_model_price BEFORE UPDATE OR DELETE ON solinker_model_prices
    FOR EACH ROW EXECUTE FUNCTION solinker_protect_price_record();

  CREATE TEMP TABLE pricing_migration_report (model_code text, model_name text, note text NOT NULL) ON COMMIT DROP;

  -- The active sales and procurement versions of every model, with the versions they depend on.
  CREATE TEMP TABLE legacy_prices ON COMMIT DROP AS
  SELECT m.id AS model_id, m.code, m.name, m.vendor, m.enabled,
    m.sales_policy_id, sv.id AS sales_version_id, sv.config->'multipliers' AS sales_multipliers,
    sref.id AS sales_ref, credit.config->>'creditsPerCny' AS credits_per_cny,
    m.procurement_policy_id, pv.config->'multipliers' AS procurement_multipliers, pref.id AS procurement_ref
  FROM ai_models m
  LEFT JOIN pricing_policies sp ON sp.id = m.sales_policy_id AND sp.kind = 'sales'
  LEFT JOIN pricing_policy_versions sv ON sv.id = sp.active_version_id AND sv.policy_id = sp.id AND sv.published AND sv.kind = 'sales'
  LEFT JOIN pricing_policy_versions sref ON sv.config->>'referenceVersionId' ~ '^[0-9]{1,9}$'
    AND sref.id = (sv.config->>'referenceVersionId')::integer AND sref.published AND sref.kind = 'reference'
  LEFT JOIN pricing_policy_versions credit ON sv.config->>'creditVersionId' ~ '^[0-9]{1,9}$'
    AND credit.id = (sv.config->>'creditVersionId')::integer AND credit.published AND credit.kind = 'credits'
  LEFT JOIN pricing_policies pp ON pp.id = m.procurement_policy_id AND pp.kind = 'procurement'
  LEFT JOIN pricing_policy_versions pv ON pv.id = pp.active_version_id AND pv.policy_id = pp.id AND pv.published AND pv.kind = 'procurement'
  LEFT JOIN pricing_policy_versions pref ON pv.config->>'referenceVersionId' ~ '^[0-9]{1,9}$'
    AND pref.id = (pv.config->>'referenceVersionId')::integer AND pref.published AND pref.kind = 'reference';
  ALTER TABLE legacy_prices ADD COLUMN sales_usable boolean, ADD COLUMN procurement_usable boolean;
  UPDATE legacy_prices SET sales_usable = sales_ref IS NOT NULL AND credits_per_cny IS NOT NULL AND sales_multipliers IS NOT NULL,
    procurement_usable = procurement_ref IS NOT NULL AND procurement_multipliers IS NOT NULL;
  -- Procurement counts only on the sales price's sheet (or on its own sheet for a model that was free).
  UPDATE legacy_prices SET procurement_usable = false
    WHERE procurement_usable AND sales_usable AND procurement_ref <> sales_ref;

  -- One credit face value for the site: the most common among active sales versions (100 when there is none).
  INSERT INTO solinker_credit_rates (credits_per_cny, effective_from, note)
  SELECT COALESCE((SELECT credits_per_cny::numeric FROM legacy_prices WHERE sales_usable
    GROUP BY credits_per_cny::numeric ORDER BY count(*) DESC, credits_per_cny::numeric LIMIT 1), 100), now(), '迁移自旧积分尺度';

  -- Every reference version a model still prices with becomes an official sheet.
  CREATE TEMP TABLE legacy_sheets ON COMMIT DROP AS
  WITH used AS (
    SELECT sales_ref AS ref, vendor FROM legacy_prices WHERE sales_usable
    UNION ALL SELECT procurement_ref, vendor FROM legacy_prices WHERE procurement_usable AND sales_policy_id IS NULL
  )
  SELECT v.id AS ref, v.policy_id, v.revision, v.config, p.code AS policy_code, p.name AS policy_name, min(used.vendor::text) AS vendor,
    count(*) OVER (PARTITION BY v.policy_id) AS siblings, NULL::integer AS sheet_id
  FROM used JOIN pricing_policy_versions v ON v.id = used.ref JOIN pricing_policies p ON p.id = v.policy_id
  GROUP BY v.id, v.policy_id, v.revision, v.config, p.code, p.name;
  UPDATE legacy_sheets SET sheet_id = nextval(pg_get_serial_sequence('solinker_price_sheets', 'id'));
  INSERT INTO solinker_price_sheets (id, code, name, vendor)
  SELECT sheet_id,
    CASE WHEN siblings = 1 THEN policy_code ELSE left(policy_code, 90) || '.v' || revision END,
    CASE WHEN siblings = 1 THEN policy_name ELSE left(policy_name, 90) || ' · v' || revision END,
    COALESCE(vendor, 'other')
  FROM legacy_sheets;
  INSERT INTO solinker_price_sheet_revisions (sheet_id, revision, effective_from, config, note)
  SELECT sheet_id, 1, now(), config, '迁移自旧基础价 ' || policy_code || ' v' || revision FROM legacy_sheets;
  INSERT INTO pricing_migration_report (model_code, model_name, note)
  SELECT NULL, NULL, '基础价策略 ' || policy_code || ' 被引用到多个版本，拆成了多张价目：' || policy_name || ' · v' || revision
  FROM legacy_sheets WHERE siblings > 1;

  -- Sales multipliers folded onto the site's face value: multiplier × own creditsPerCny ÷ site creditsPerCny.
  CREATE TEMP TABLE legacy_folded ON COMMIT DROP AS
  SELECT l.model_id, k.key,
    (l.sales_multipliers->>k.key)::numeric * l.credits_per_cny::numeric / r.credits_per_cny AS exact
  FROM legacy_prices l CROSS JOIN (VALUES ('input'), ('cacheRead'), ('output')) AS k(key)
  CROSS JOIN (SELECT credits_per_cny FROM solinker_credit_rates) r
  WHERE l.sales_usable;
  INSERT INTO pricing_migration_report (model_code, model_name, note)
  SELECT DISTINCT l.code, l.name, '积分尺度与全站面值不同，售价倍率按比例换算后超过六位小数，已四舍五入'
  FROM legacy_folded f JOIN legacy_prices l USING (model_id) WHERE round(f.exact, 6) <> f.exact;
  INSERT INTO pricing_migration_report (model_code, model_name, note)
  SELECT l.code, l.name, '积分尺度为 ' || l.credits_per_cny || '，已换算到全站面值 ' || r.credits_per_cny
  FROM legacy_prices l CROSS JOIN (SELECT credits_per_cny FROM solinker_credit_rates) r
  WHERE l.sales_usable AND l.credits_per_cny::numeric <> r.credits_per_cny;

  INSERT INTO solinker_model_prices (model_id, revision, effective_from, sheet_id, sales_mode,
    sales_input, sales_cache_read, sales_output, procurement_input, procurement_cache_read, procurement_output, note)
  SELECT l.model_id, 1, now(),
    s.sheet_id,
    CASE WHEN l.sales_usable AND (fi.v + fc.v + fo.v) > 0 THEN 'priced' ELSE 'free' END,
    CASE WHEN l.sales_usable AND (fi.v + fc.v + fo.v) > 0 THEN fi.v END,
    CASE WHEN l.sales_usable AND (fi.v + fc.v + fo.v) > 0 THEN fc.v END,
    CASE WHEN l.sales_usable AND (fi.v + fc.v + fo.v) > 0 THEN fo.v END,
    CASE WHEN l.procurement_usable THEN (l.procurement_multipliers->>'input')::numeric END,
    CASE WHEN l.procurement_usable THEN (l.procurement_multipliers->>'cacheRead')::numeric END,
    CASE WHEN l.procurement_usable THEN (l.procurement_multipliers->>'output')::numeric END,
    '迁移自旧计价策略'
  FROM legacy_prices l
  LEFT JOIN legacy_sheets s ON s.ref = CASE WHEN l.sales_usable THEN l.sales_ref WHEN l.procurement_usable AND l.sales_policy_id IS NULL THEN l.procurement_ref END
  LEFT JOIN LATERAL (SELECT round(exact, 6) AS v FROM legacy_folded WHERE model_id = l.model_id AND key = 'input') fi ON true
  LEFT JOIN LATERAL (SELECT round(exact, 6) AS v FROM legacy_folded WHERE model_id = l.model_id AND key = 'cacheRead') fc ON true
  LEFT JOIN LATERAL (SELECT round(exact, 6) AS v FROM legacy_folded WHERE model_id = l.model_id AND key = 'output') fo ON true
  WHERE l.sales_usable OR l.sales_policy_id IS NULL;

  INSERT INTO pricing_migration_report (model_code, model_name, note)
  SELECT code, name, '没有关联销售策略，此前按免费处理：已明确设为免费' FROM legacy_prices WHERE sales_policy_id IS NULL;
  INSERT INTO pricing_migration_report (model_code, model_name, note)
  SELECT code, name, '关联的销售策略没有可用的生效版本：未写价格记录' || CASE WHEN enabled THEN '，已停用模型' ELSE '' END
  FROM legacy_prices WHERE sales_policy_id IS NOT NULL AND NOT sales_usable;
  INSERT INTO pricing_migration_report (model_code, model_name, note)
  SELECT code, name, '采购策略与销售引用的基础价不同（或采购版本不可用），采购倍率未迁移，请在后台补填'
  FROM legacy_prices WHERE procurement_policy_id IS NOT NULL AND NOT procurement_usable;

  -- v1 snapshots → v2, field by field (ids, codes and revisions keep pointing at the old policy versions they came from).
  CREATE FUNCTION pg_temp.pricing_v2(s jsonb, p jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $f$
    SELECT CASE WHEN s IS NULL OR jsonb_typeof(s) <> 'object' THEN NULL ELSE jsonb_build_object(
      'version', 2,
      'pricedAt', s->'pricedAt',
      'sheet', jsonb_build_object('id', s->'referenceVersion'->'id', 'code', s->'referenceVersion'->'policyCode',
        'name', s->'referenceVersion'->'policyCode', 'revisionId', s->'referenceVersion'->'id',
        'revision', s->'referenceVersion'->'revision', 'mode', s->'referenceMode', 'schedule', s->'schedule', 'baseRates', s->'baseRates'),
      'price', jsonb_build_object('id', s->'salesVersion'->'id', 'revision', s->'salesVersion'->'revision'),
      'creditRate', jsonb_build_object('id', s->'creditVersion'->'id', 'creditsPerCny', s->'creditsPerCny'),
      'sales', CASE WHEN (s->'effectiveCreditsPerMillion'->>'input')::numeric = 0
          AND (s->'effectiveCreditsPerMillion'->>'cacheRead')::numeric = 0 AND (s->'effectiveCreditsPerMillion'->>'output')::numeric = 0
        THEN jsonb_build_object('mode', 'free')
        ELSE jsonb_build_object('mode', 'priced', 'multipliers', s->'multipliers', 'creditsPerMillion', s->'effectiveCreditsPerMillion') END,
      'procurement', CASE WHEN p IS NULL OR jsonb_typeof(p) <> 'object' THEN NULL
        ELSE jsonb_build_object('multipliers', p->'multipliers', 'cnyPerMillion', p->'effectiveRates') END
    ) END
  $f$;
  ALTER TABLE solinker_usage_shadow_pricing DISABLE TRIGGER solinker_protect_shadow_pricing_snapshot;
  UPDATE solinker_usage_shadow_pricing SET
    snapshot = jsonb_build_object('version', 2, 'at', snapshot->'at',
      'pricing', pg_temp.pricing_v2(snapshot->'sales', snapshot->'procurement'),
      'unknownReason', CASE WHEN jsonb_typeof(snapshot->'sales') = 'object' THEN NULL
        ELSE COALESCE(snapshot->>'salesUnknownReason', 'sales_not_configured') END),
    sales_snapshot = pg_temp.pricing_v2(sales_snapshot, NULL) - 'procurement'
  WHERE snapshot->>'version' = '1';
  ALTER TABLE solinker_usage_shadow_pricing ENABLE TRIGGER solinker_protect_shadow_pricing_snapshot;
  ALTER TABLE solinker_wallet_reservations DISABLE TRIGGER solinker_wallet_shadow_only;
  ALTER TABLE solinker_wallet_reservations DISABLE TRIGGER solinker_wallet_reservations_conservation;
  UPDATE solinker_wallet_reservations SET quote = pg_temp.pricing_v2(quote, NULL) - 'procurement' WHERE quote ? 'salesVersion';
  ALTER TABLE solinker_wallet_reservations ENABLE TRIGGER solinker_wallet_reservations_conservation;
  ALTER TABLE solinker_wallet_reservations ENABLE TRIGGER solinker_wallet_shadow_only;

  -- The old policy model and the historical CNY estimate.
  DROP TRIGGER solinker_validate_model_pricing_policy ON ai_models;
  DROP FUNCTION solinker_validate_model_pricing_policy();
  ALTER TABLE ai_models DROP COLUMN sales_policy_id, DROP COLUMN procurement_policy_id,
    DROP COLUMN input_price_per_million, DROP COLUMN output_price_per_million, DROP COLUMN cache_read_price_per_million;
  ALTER TABLE payload_locked_documents_rels DROP COLUMN pricing_policies_id, DROP COLUMN pricing_policy_versions_id;
  DROP TABLE solinker_pricing_changes;
  ALTER TABLE pricing_policies DROP CONSTRAINT pricing_policies_active_version_fk;
  DROP TABLE pricing_policy_versions;
  DROP TABLE pricing_policies;
  DROP FUNCTION solinker_validate_pricing_policy();
  DROP FUNCTION solinker_validate_pricing_version();
  DROP TYPE enum_pricing_policies_kind;
  ALTER TABLE solinker_api_usage_requests DROP COLUMN cost_state, DROP COLUMN currency, DROP COLUMN estimated_cost,
    DROP COLUMN input_cost, DROP COLUMN cache_read_cost, DROP COLUMN output_cost, DROP COLUMN pricing, DROP COLUMN cost_unknown_reason;
  UPDATE ai_models SET enabled = false
  WHERE id IN (SELECT model_id FROM legacy_prices WHERE sales_policy_id IS NOT NULL AND NOT sales_usable) AND enabled;

  UPDATE public.solinker_schema SET version = '20261211_100000_model_pricing_redesign' WHERE id = 1;`)
  // The runner logs to stderr; deploy.sh's rehearsal on a copy of production shows this report before anything changes.
  const report = await db.execute<{ model_code: string | null; model_name: string | null; note: string }>(
    sql`SELECT model_code, model_name, note FROM pricing_migration_report ORDER BY model_code NULLS FIRST, note`)
  for (const row of report.rows)
    console.error(`  计价迁移：${row.model_code ? `${row.model_name}（${row.model_code}）：` : ''}${row.note}`)
}

export async function down(_: MigrateDownArgs): Promise<void> {
  throw new Error('模型计价重新设计不可回退：旧计价策略已转换并删除，请从迁移前的备份恢复')
}
