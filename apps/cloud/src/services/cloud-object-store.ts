import {
  DeleteObjectCommand,
  GetBucketVersioningCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { APIError } from 'payload'

export interface CloudObjectInfo {
  size: number
  mimeType: string
  sha256: string
}
export interface CloudObjectStore {
  readonly keyPrefix: string
  put(key: string, body: Uint8Array, info: CloudObjectInfo): Promise<void>
  head(key: string): Promise<CloudObjectInfo | null>
  get(key: string, maxBytes: number): Promise<Uint8Array>
  delete(key: string): Promise<void>
  close?(): void
}

export function matchesCloudObject(actual: CloudObjectInfo | null, expected: CloudObjectInfo) {
  return actual !== null && actual.size === expected.size && actual.mimeType === expected.mimeType && actual.sha256 === expected.sha256
}

/** PUT 的响应丢失时，对象可能已完整落盘。用同一次 HEAD 核实结果，不重写对象。 */
export async function putVerifiedObject(store: CloudObjectStore, key: string, bytes: Uint8Array, info: CloudObjectInfo) {
  try {
    await store.put(key, bytes, info)
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode
    if (error instanceof APIError || (status && status >= 400 && status < 500 && status !== 409 && status !== 412))
      throw error
    if (!matchesCloudObject(await store.head(key).catch(() => null), info)) throw error
    return
  }
  if (!matchesCloudObject(await store.head(key), info))
    throw new APIError('对象校验失败，文件尚不可下载', 503)
}

export function cloudStorageConfigured(): boolean {
  return Boolean(process.env.CLOUD_S3_BUCKET && process.env.CLOUD_S3_REGION)
}

/** Private object namespace for browser snapshots and extensions. */
export function createCloudObjectStore(): CloudObjectStore {
  const bucket = process.env.CLOUD_S3_BUCKET
  if (!bucket || !process.env.CLOUD_S3_REGION)
    throw new APIError('浏览器数据存储尚未配置', 503)
  if (
    Boolean(process.env.CLOUD_S3_ACCESS_KEY_ID) !== Boolean(process.env.CLOUD_S3_SECRET_ACCESS_KEY)
  )
    throw new APIError('同步存储凭据配置不完整', 503)
  const endpoint = process.env.CLOUD_S3_ENDPOINT
  const client = new S3Client({
    region: process.env.CLOUD_S3_REGION,
    endpoint: endpoint || undefined,
    forcePathStyle: process.env.CLOUD_S3_FORCE_PATH_STYLE === 'true',
    credentials:
      process.env.CLOUD_S3_ACCESS_KEY_ID && process.env.CLOUD_S3_SECRET_ACCESS_KEY
        ? {
            accessKeyId: process.env.CLOUD_S3_ACCESS_KEY_ID,
            secretAccessKey: process.env.CLOUD_S3_SECRET_ACCESS_KEY,
          }
        : undefined,
    maxAttempts: 2,
  })
  const sendOptions = () => ({ abortSignal: AbortSignal.timeout(30_000) })
  const keyPrefix = 'browser-data/'
  const assertKey = (key: string) => {
    if (!key.startsWith(keyPrefix))
      throw new APIError('资源所属存储配置已变化，请恢复原存储配置或完成资源迁移', 503)
  }
  const assertUnversioned = async () => {
    const state = await client
      .send(new GetBucketVersioningCommand({ Bucket: bucket }), sendOptions())
    // A delete marker is not physical deletion. Until retained versions are modeled, refuse versioned buckets.
    if (state.Status) throw new APIError('浏览器数据需要未启用版本控制的专用存储桶', 503)
  }
  return {
    keyPrefix,
    close() {
      client.destroy()
    },
    async put(key, body, info) {
      assertKey(key)
      await assertUnversioned()
      const put = new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentLength: body.byteLength,
        ContentType: info.mimeType,
        ChecksumSHA256: Buffer.from(info.sha256, 'hex').toString('base64'),
        Metadata: { sha256: info.sha256 },
        IfNoneMatch: '*',
      })
      await client.send(put, sendOptions())
    },
    async head(key) {
      assertKey(key)
      try {
        const response = await client.send(
          new HeadObjectCommand({ Bucket: bucket, Key: key }),
          sendOptions()
        )
        return {
          size: response.ContentLength ?? -1,
          mimeType: response.ContentType ?? '',
          sha256: response.Metadata?.sha256 ?? '',
        }
      } catch (error) {
        if (
          error &&
          typeof error === 'object' &&
          '$metadata' in error &&
          (error.$metadata as { httpStatusCode?: number }).httpStatusCode === 404
        )
          return null
        throw error
      }
    },
    async get(key, maxBytes) {
      assertKey(key)
      const options = sendOptions()
      // SDK 收到响应头就结束重试。流中途断开时，丢弃半份内容，在原时限内只重读一次同一不可变对象。
      for (let attempt = 0; ; attempt++) {
        const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), options)
        if (!response.Body) throw new APIError('资源内容不可用', 503)
        const request = new Request('https://cloud-resource.invalid', {
          method: 'PUT',
          body: response.Body.transformToWebStream(),
          duplex: 'half',
          signal: options.abortSignal,
        } as RequestInit)
        try {
          return await readCloudUpload(request, maxBytes)
        } catch (error) {
          const code = (error as NodeJS.ErrnoException | null)?.code
          if (attempt || options.abortSignal.aborted || (code !== 'ECONNRESET' && code !== 'ERR_STREAM_PREMATURE_CLOSE'))
            throw error
        }
      }
    },
    async delete(key) {
      assertKey(key)
      await assertUnversioned()
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), sendOptions())
      if (await this.head(key)) throw new APIError('资源删除尚未完成，请重试', 503)
    },
  }
}

export async function readCloudUpload(request: Request, size: number): Promise<Uint8Array> {
  const declared = request.headers.get('content-length')
  if (declared && Number(declared) !== size) throw new APIError('上传大小与预留大小不符', 400)
  if (!request.body) throw new APIError('文件内容不能为空', 400)
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  const timeout = AbortSignal.timeout(60_000)
  const signal = AbortSignal.any([timeout, request.signal])
  const abort = () => {
    void reader.cancel().catch(() => {})
  }
  signal.addEventListener('abort', abort, { once: true })
  try {
    while (true) {
      signal.throwIfAborted()
      const { value, done } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      length += value.byteLength
      if (length > size) throw new APIError('上传内容超过预留大小', 413)
      chunks.push(value)
    }
    if (length !== size) throw new APIError('上传文件不完整', 400)
    return Buffer.concat(chunks, length)
  } finally {
    signal.removeEventListener('abort', abort)
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
