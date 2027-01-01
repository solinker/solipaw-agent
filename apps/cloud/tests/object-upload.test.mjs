// Only runs against a disposable PostgreSQL database on loopback. No external object store.
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { FINGERPRINT_EXTENSION_MAX_BYTES, FINGERPRINT_SNAPSHOT_MAX_BYTES } from '@solipaw/api'

const port = Number(process.env.SOLIPAW_UPLOAD_TEST_PORT)
const { File } = globalThis

function file(text) {
  const content = new File([text], 'data.bin', { type: 'application/octet-stream' })
  return { content, sha256: createHash('sha256').update(text).digest('hex') }
}

test('snapshot and extension commits keep their integrity, version, and cleanup guarantees', { skip: !port }, async t => {
  assert(Number.isInteger(port) && port > 1024 && port <= 65535)
  Object.assign(process.env, {
    NODE_ENV: 'test', DATABASE_URL: 'postgresql://postgres:local-upload-test@127.0.0.1:' + port + '/solipaw_upload_check',
    PAYLOAD_SECRET: randomBytes(32).toString('hex'), NEXT_PUBLIC_SERVER_URL: 'http://127.0.0.1:3010',
    NEXT_TELEMETRY_DISABLED: '1', PAYLOAD_TELEMETRY_DISABLED: '1',
  })
  const { loadMigrations, runMigrations } = await import('../src/services/migration-runner.ts')
  await runMigrations(process.env.DATABASE_URL, await loadMigrations(), { report: false, log() {} })
  const { getAppPayload } = await import('../src/services/app-payload.ts')
  const payload = await getAppPayload()
  t.after(() => payload.destroy())
  const { createLocalReq } = await import('payload')
  const { provisionPersonalAccount } = await import('../src/services/register.ts')
  const { registerDevice } = await import('../src/services/business/devices.ts')
  const { saveFingerprint } = await import('../src/services/business/fingerprints.ts')
  const { acquireFingerprintLease } = await import('../src/services/business/fingerprint-leases.ts')
  const { openFingerprintSnapshot, uploadFingerprintSnapshot, downloadFingerprintSnapshot, releaseSnapshotObjects } =
    await import('../src/services/business/fingerprint-snapshots.ts')
  const { uploadFingerprintExtension, downloadFingerprintExtension } = await import('../src/services/business/fingerprint-extensions.ts')
  const req = await createLocalReq({ context: { provisionAccount: true } }, payload)
  const { id: ownerId } = await provisionPersonalAccount(payload, req, {
    name: 'Upload test', email: randomUUID() + '@example.com', password: randomUUID(), emailVerified: false,
  })
  const pool = payload.db.pool
  const owner = { ownerId, pool }
  const objects = new Map()
  const store = {
    async put(key, bytes, info) { objects.set(key, { bytes, info }) },
    async get(key) { return objects.get(key).bytes },
    async head(key) { return objects.get(key)?.info ?? null },
    async delete(key) { objects.delete(key) },
  }
  const release = () => releaseSnapshotObjects(pool, store, { ownerId })

  // Existing account content exceeds 1 GiB. Store only metadata for the unrelated objects.
  await pool.query(`INSERT INTO solinker_fingerprint_extensions(owner_id,id,chrome_id,name,version,key,source,size,sha256,object_key)
    SELECT $1,md5(n::text),repeat('a',32),'Existing','1','test','folder',$2,repeat('a',64),$3||n
    FROM generate_series(1,22) n`, [ownerId, FINGERPRINT_EXTENSION_MAX_BYTES, 'existing-' + randomUUID()])
  const extension = {
    id: randomBytes(16).toString('hex'), version: '1.0', name: 'Extension', source: 'folder',
    key: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    ...file('extension'),
  }
  const upload = (input, target = store) => uploadFingerprintExtension(owner, input, () => target)
  await assert.rejects(upload({ ...extension, content: { size: FINGERPRINT_EXTENSION_MAX_BYTES + 1 } }), /扩展大小/)
  await assert.rejects(upload({ ...extension, sha256: '0'.repeat(64) }), /SHA-256/)
  const [first, second] = await Promise.all([upload(extension), upload(extension)])
  assert.deepEqual(first, second)
  assert.equal(await (await downloadFingerprintExtension(owner, { id: extension.id }, () => store)).text(), 'extension')
  await release()
  assert.equal(objects.size, 1)
  const unused = { ...extension, id: randomBytes(16).toString('hex') }
  await assert.rejects(upload(unused, { ...store, head: async () => null }), /对象校验失败/)
  assert.equal((await release()).deleted, 1)
  await assert.rejects(upload(unused, { ...store, async head(key) {
    await pool.query('UPDATE solinker_fingerprint_snapshot_deletions SET not_before=now() WHERE object_key=$1', [key])
    return store.head(key)
  } }), /上传超时/)
  assert.equal((await release()).deleted, 1)
  await assert.rejects(downloadFingerprintExtension(owner, { id: unused.id }, () => store), /扩展/)

  const id = randomUUID()
  await saveFingerprint(owner, { profile: {
    id, name: 'Cloud', kernel: 'm159', revision: 1, config: { os: 'windows', seed: randomBytes(32).toString('hex') },
    sync: ['bookmarks'],
  } }, payload.secret)
  const device = await registerDevice(owner, { installationId: randomUUID(), name: 'One', platform: 'darwin', appVersion: '1.0.0' })
  const input = { id, deviceId: device.id, items: ['bookmarks'], chromium: '159.0.0.0', baseRevision: 0, ...file('bookmark') }
  const save = value => uploadFingerprintSnapshot(owner, value, () => store)
  await openFingerprintSnapshot(owner, { id }, payload.secret)
  await assert.rejects(save(input), /未被本机占用/)
  await acquireFingerprintLease(owner, { id, deviceId: device.id })
  await assert.rejects(save({ ...input, content: { size: FINGERPRINT_SNAPSHOT_MAX_BYTES + 1 } }), /快照大小/)
  const writes = await Promise.allSettled([save(input), save(input)])
  assert.equal(writes.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(writes.find(result => result.status === 'rejected').reason.data.reason, 'stale_snapshot')
  assert.equal((await save({ ...input, baseRevision: 1, ...file('later') })).revision, 2)
  await release()
  assert.equal(objects.size, 2)
  assert.equal(await (await downloadFingerprintSnapshot(owner, { id, revision: 2 }, () => store)).text(), 'later')
  assert.equal((await pool.query('SELECT 1 FROM solinker_fingerprint_snapshot_deletions WHERE owner_id=$1', [ownerId])).rowCount, 0)
})
