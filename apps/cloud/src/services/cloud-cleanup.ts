import { getAppPayload } from './app-payload'
import { releaseSnapshotObjects } from './business/fingerprint-snapshots'
import { createCloudObjectStore } from './cloud-object-store'

const objects = createCloudObjectStore()
const payload = await getAppPayload()
try {
  const cleanup = { deleted: 0, failed: 0 }
  for (let round = 0; round < 5; round++) {
    const batch = await releaseSnapshotObjects(payload.db.pool, objects, { limit: 100 })
    cleanup.deleted += batch.deleted
    cleanup.failed += batch.failed
    if (batch.deleted + batch.failed < 100) break
  }
  if (cleanup.failed) process.exitCode = 1
  console.info(JSON.stringify(cleanup))
} finally {
  objects.close?.()
  await payload.destroy()
}
