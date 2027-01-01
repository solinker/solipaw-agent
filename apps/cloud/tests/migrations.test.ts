import assert from 'node:assert/strict'
import test from 'node:test'
import pg from 'pg'
import { CURRENT_DATABASE_SCHEMA, DATABASE_SCHEMA_VERSIONS } from '../src/services/database-schema'
import { BASELINE_MIGRATION, loadMigrations, runMigrations } from '../src/services/migration-runner'

test('Cloud schema admission versions and registered migrations agree', async () => {
  const migrations = await loadMigrations()
  // The frozen baseline writes the first marker, which predates individually named migrations.
  assert.equal(migrations[0]?.name, BASELINE_MIGRATION)
  assert.equal(DATABASE_SCHEMA_VERSIONS[0], '20261109_remove_tidy')
  assert.deepEqual(migrations.slice(1).map(item => item.name), DATABASE_SCHEMA_VERSIONS.slice(1))
  assert.equal(migrations.at(-1)?.name, CURRENT_DATABASE_SCHEMA)
})

const port = Number(process.env.SOLIPAW_MIGRATION_TEST_PORT)
test('upgrading an existing database keeps historical records and upload metadata', { skip: !port }, async () => {
  assert(Number.isInteger(port) && port > 1024 && port <= 65535)
  const connectionString = 'postgresql://postgres:local-lease-test@127.0.0.1:' + port + '/solipaw_upgrade_check'
  const migrations = await loadMigrations()
  const split = migrations.findIndex(m => m.name === '20261229_170000_cloud_workspace')
  assert(split > 0)
  const options = { log() {} }
  await runMigrations(connectionString, migrations.slice(0, split), options)
  const client = new pg.Client({ connectionString })
  await client.connect()
  try {
    const history = async () => (await client.query('SELECT * FROM public.solinker_credit_rates ORDER BY id')).rows
    const before = await history()
    assert(before.length > 0)
    const { changes } = await runMigrations(connectionString, migrations.slice(0, split + 1), { ...options, report: true })
    assert.deepEqual(changes.map(change => change.table), ['payload_migrations'])
    assert.deepEqual(await history(), before)
    await client.query('SELECT reserved_bytes FROM public.solinker_fingerprint_snapshot_deletions LIMIT 0')
    assert.deepEqual((await runMigrations(connectionString, migrations.slice(0, split + 1), options)).applied, [])

    // The v2 trigger only provisions new accounts. Preserve an older user's
    // operator changes and allow existing leases to expire on their own.
    const legacy = (await client.query(`INSERT INTO users(name,email) VALUES ('Legacy','legacy@example.com') RETURNING id`)).rows[0].id
    const license = (await client.query(`INSERT INTO solipaw_browser_keys(owner_id,max_concurrency,revoked,revision)
      VALUES ($1,4,true,7) RETURNING *`, [legacy])).rows[0]
    await client.query(`INSERT INTO solipaw_browser_leases(token_hash,key_id,host_hash,instance_id,version,expires_at)
      VALUES ('legacy',$1,'host',gen_random_uuid(),'159.0.8154.59',now()+interval '90 seconds')`, [license.id])
    const leaseV2 = migrations.findIndex(item => item.name === '20261229_180000_browser_lease_v2')
    assert(leaseV2 > split)
    const upgraded = await runMigrations(connectionString, migrations.slice(0, leaseV2 + 1), { ...options, report: true })
    assert.deepEqual(upgraded.changes.map(change => change.table), ['payload_migrations'])
    assert.deepEqual((await client.query('SELECT * FROM solipaw_browser_keys WHERE owner_id=$1', [legacy])).rows, [license])
    assert.deepEqual((await client.query(`SELECT payload_sha256 FROM solipaw_browser_leases WHERE token_hash='legacy'`)).rows, [{ payload_sha256: null }])
    await client.query('BEGIN')
    const pending = (await client.query(`INSERT INTO users(name,email) VALUES ('Pending','pending@example.com') RETURNING id`)).rows[0].id
    const query = 'SELECT max_concurrency, revoked FROM solipaw_browser_keys WHERE owner_id=$1'
    assert.deepEqual((await client.query(query, [pending])).rows, [{ max_concurrency: 1, revoked: false }])
    await client.query('ROLLBACK')
    const catalog = migrations.findIndex(item => item.name === '20261230_110000_ai_catalog')
    assert(catalog > leaseV2)
    await runMigrations(connectionString, migrations.slice(0, catalog + 1), options)
    assert.equal((await client.query('SELECT * FROM solipaw_ai_providers')).rowCount, 27)
    assert.equal((await client.query('SELECT * FROM solipaw_ai_models')).rowCount, 60)
    assert.deepEqual((await client.query('SELECT revision FROM solipaw_ai_catalog_releases')).rows, [{ revision: 1 }])
    assert.deepEqual(await history(), before)
    assert.deepEqual((await runMigrations(connectionString, migrations.slice(0, catalog + 1), options)).applied, [])
    assert.equal((await client.query(query, [pending])).rowCount, 0)
  } finally {
    await client.end()
  }
})
