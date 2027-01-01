import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { FingerprintSnapshot } from '@solipaw/api'
import { RequestError } from '@solipaw/contracts'
import { ConfigSnapshots, hasPendingUpload } from '../src/core/browsers/config-snapshots'
import { ConfigSyncHistory } from '../src/core/sync/config-sync-history'

test('snapshot retries keep encrypted local edits and never overwrite a newer remote version', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'solipaw-snapshot-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const id = randomUUID()
  const folder = path.join(root, 'browser')
  const file = path.join(folder, 'Default', 'Bookmarks')
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, 'Private bookmark')
  const key = randomBytes(32).toString('base64')
  const deviceId = randomUUID()
  const chromium = '159.0.0.0'
  let snapshot: FingerprintSnapshot | null = null
  let writes = 0
  let encrypted = new Uint8Array()
  const sync = new ConfigSnapshots({
    deviceId: async () => deviceId,
    port: {
      open: async () => ({ key, snapshot, clearedRevision: 0 }),
      download: async () => encrypted,
      async upload(input) {
        writes++
        if (writes === 1 || writes === 3) throw new RequestError('offline', 0)
        encrypted = new Uint8Array(input.content)
        return snapshot = {
          id, chromium, revision: input.baseRevision + 1, size: input.content.length, items: input.items,
          sha256: input.sha256, updatedAt: Date.now(), deviceName: 'Fixture',
        }
      },
    },
  })
  const open = (dir = folder) => sync.prepare(id, dir, ['bookmarks'], chromium)
  const first = await open()
  await first.ready()
  await first.finish()
  assert.equal(await hasPendingUpload(folder), true)
  assert.equal((await readFile(folder + '.sync-pending')).includes('Private bookmark'), false)
  const second = await open()
  await second.ready()
  await second.finish()
  assert.equal(writes, 2)
  assert.equal(await hasPendingUpload(folder), false)
  const other = path.join(root, 'other')
  const restored = await open(other)
  await restored.ready()
  assert.equal(await readFile(path.join(other, 'Default', 'Bookmarks'), 'utf8'), 'Private bookmark')
  await restored.finish()
  assert.equal(writes, 2)
  const third = await open()
  await third.ready()
  await writeFile(file, 'New bookmark')
  await third.finish()
  assert.equal(await hasPendingUpload(folder), true)
  snapshot = { id, chromium, revision: 2, size: 3, items: ['bookmarks'], sha256: 'f'.repeat(64), updatedAt: Date.now(), deviceName: 'Other' }
  await assert.rejects(open(), /冲突/)
  assert.equal(writes, 3)
  assert.equal(await readFile(file, 'utf8'), 'New bookmark')
  assert.equal(await hasPendingUpload(folder), true)
})

test('one obsolete sync history item does not hide the rest of the profile history', () => {
  const entries = [{ at: 3, kind: 'uploaded', reason: null }, { at: 2, kind: 'failed', reason: 'obsolete' }, { at: 1, kind: 'pending', reason: 'network' }]
  const history = new ConfigSyncHistory({
    get: <T>() => entries as T,
    set: () => undefined,
    remove: () => undefined,
  })
  assert.deepEqual(history.list('test'), [entries[0], entries[2]])
})
