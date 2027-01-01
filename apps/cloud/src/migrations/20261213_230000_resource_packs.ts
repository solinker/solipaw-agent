import { sql, type MigrateUpArgs } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

export const effect: MigrationEffect = { compatible: false }

export async function up({ db }: MigrateUpArgs) {
  await db.execute(sql`
    -- Pending payments still need the old fulfilment rules. Never rewrite an accepted quote.
    LOCK TABLE solinker_payment_orders, solinker_resource_allowances IN SHARE MODE;
    DO $$ BEGIN
      IF EXISTS (SELECT FROM solinker_payment_orders WHERE kind='resource' AND status='pending') THEN
        RAISE EXCEPTION '请先完成对账并关闭待支付的资源包订单，再更新商品规则';
      END IF;
      IF EXISTS (SELECT FROM solinker_resource_allowances WHERE kind='transfer' AND refund_hold) THEN
        RAISE EXCEPTION '请先核对并完成传输加量包退款，再更新商品规则';
      END IF;
    END $$;

    -- Keep accounting evidence, including the original catalogue and snapshots, outside the live policy.
    DROP VIEW solinker_cloud_periods;
    ALTER TABLE solinker_cloud_slices RENAME TO solinker_cloud_slices_archive;
    ALTER TABLE solinker_cloud_carry RENAME TO solinker_cloud_carry_archive;
    ALTER TABLE solinker_cloud_policy RENAME TO solinker_cloud_policy_archive;
    CREATE TABLE solinker_cloud_budget_archive AS
      SELECT id,period_start,recovery,enforced FROM solinker_cloud_meter;
    ALTER TABLE solinker_cloud_meter DROP COLUMN period_start, DROP COLUMN recovery, DROP COLUMN enforced;
    ALTER TABLE solinker_cloud_meter RENAME COLUMN charged TO unique_bytes;
    ALTER TABLE solinker_cloud_meter RENAME COLUMN held TO expected_bytes;

    -- NOT VALID preserves immutable pre-release receipts. New rows must use a current resource kind.
    ALTER TABLE solinker_resource_allowances
      DROP CONSTRAINT solinker_resource_allowances_kind_check,
      ADD CONSTRAINT solinker_resource_current_kind CHECK (kind IN ('runs','storage','api')) NOT VALID,
      ADD COLUMN used_api_calls bigint NOT NULL DEFAULT 0
        CHECK (used_api_calls BETWEEN 0 AND amount AND (kind='api' OR used_api_calls=0));
    ALTER TABLE solinker_customer_adjustments
      DROP CONSTRAINT solinker_customer_adjustments_kind_check,
      ADD CONSTRAINT solinker_adjustment_current_kind CHECK (kind IN ('credits','runs','storage','api')) NOT VALID;

    ALTER TABLE solinker_resource_packs RENAME TO solinker_resource_packs_archive;
    CREATE TABLE solinker_resource_packs (
      code text PRIMARY KEY, name text NOT NULL, kind text NOT NULL CHECK (kind IN ('runs','storage','api')),
      amount integer NOT NULL CHECK(amount BETWEEN 1 AND 1000000),
      price_cny numeric(8,2) NOT NULL CHECK(price_cny>0),
      validity integer NOT NULL CHECK(validity BETWEEN 1 AND CASE WHEN kind='api' THEN 3650 ELSE 36 END),
      revision integer NOT NULL DEFAULT 1 CHECK(revision>0), enabled boolean NOT NULL DEFAULT false
    );
    CREATE TABLE solinker_resource_pack_changes (
      code text NOT NULL REFERENCES solinker_resource_packs(code), revision integer NOT NULL,
      admin_id integer REFERENCES admin_users(id) ON DELETE SET NULL, detail jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY (code,revision)
    );
    INSERT INTO solinker_resource_packs(code,name,kind,amount,price_cny,validity) VALUES
      ('runs_200','轻量运行包','runs',200,3,1), ('runs_1000','标准运行包','runs',1000,8.9,1),
      ('runs_5000','高频运行包','runs',5000,29,1),
      ('api_1000','轻量 API 包','api',1000,2,90), ('api_10000','标准 API 包','api',10000,9,90),
      ('api_50000','高频 API 包','api',50000,29,90), ('api_200000','大容量 API 包','api',200000,79,90),
      ('storage_200mb','200 MB 云空间','storage',200,1.9,1), ('storage_500mb','500 MB 云空间','storage',500,3.9,1),
      ('storage_1gb','1 GB 云空间','storage',1000,5.9,1), ('storage_2gb','2 GB 云空间','storage',2000,9.9,1),
      ('storage_5gb','5 GB 云空间','storage',5000,19.9,1);
    -- Do not silently reprice anything already on sale.
    INSERT INTO solinker_resource_packs(code,name,kind,amount,price_cny,validity,enabled)
      SELECT code,name,kind,amount,price_cny,1,true FROM solinker_resource_packs_archive
      WHERE enabled AND kind IN ('runs','storage')
      ON CONFLICT (code) DO UPDATE SET name=excluded.name,kind=excluded.kind,amount=excluded.amount,
        price_cny=excluded.price_cny,enabled=true;
    INSERT INTO solinker_resource_pack_changes(code,revision,detail)
      SELECT code,revision,to_jsonb(p) FROM solinker_resource_packs p;
    UPDATE public.solinker_schema SET version = '20261213_230000_resource_packs' WHERE id = 1;
  `)
}

export async function down(): Promise<void> {
  throw new Error('API 加量包与已生效商品条款不能无损降级，请从迁移前备份恢复')
}
