import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createCloudObjectStore, putVerifiedObject } from '../src/services/cloud-object-store'

const info = (bytes: Uint8Array) => ({
  size: bytes.byteLength, mimeType: 'application/octet-stream', sha256: createHash('sha256').update(bytes).digest('hex'),
})

/** 只使用本次创建的随机路径，不读业务数据，不创建账号或消耗账号配额。 */
async function check(size: number) {
  const store = createCloudObjectStore()
  const id = randomUUID()
  const key = `${store.keyPrefix}storage-check/${id}/sample.bin`
  const bytes = randomBytes(size)
  let cleanup = false
  let step = 'check-empty'
  try {
    if (await store.head(key)) throw new Error('路径已存在')
    step = 'upload'
    const start = performance.now()
    cleanup = true
    await putVerifiedObject(store, key, bytes, info(bytes))
    const stored = performance.now()
    step = 'reject-overwrite'
    const other = randomBytes(32)
    const status = await store.put(key, other, info(other)).then(() => 200, (error: unknown) =>
      (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode)
    if (status !== 304 && status !== 409 && status !== 412) throw new Error('未确认拒绝覆盖')
    step = 'download'
    const read = performance.now()
    if (!bytes.equals(await store.get(key, size))) throw new Error('内容不一致')
    const end = performance.now()
    step = 'delete'
    await store.delete(key) // 含 HEAD 确认不存在
    cleanup = false
    console.info(JSON.stringify({
      size, status, uploadAndVerifyMs: Math.round(stored - start), downloadMs: Math.round(end - read), deleted: true,
    }))
  } catch {
    if (cleanup && step !== 'delete') {
      try {
        await store.delete(key)
        cleanup = false
      } catch { /* 只输出本次生成的路径标识，SDK 错误可能包含请求详情。 */ }
    }
    console.error(JSON.stringify({ step, ...(cleanup && { checkId: id, cleanupPending: true }) }))
    process.exitCode = 1
  } finally {
    store.close?.()
  }
}

if (process.argv[2] !== '--write-test') {
  console.error('此检查会向配置的私有桶写入临时测试文件。确认执行请传入 --write-test。')
  process.exitCode = 1
} else {
  await check(1024 * 1024)
}
