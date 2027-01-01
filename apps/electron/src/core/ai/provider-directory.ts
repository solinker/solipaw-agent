import { createPublicKey, verify, type KeyObject } from 'node:crypto'
import { z } from 'zod'
import { aiCatalogLimit, aiCatalogPath, aiCatalogSchema, aiCatalogSignatureHeader } from '@solipaw/contracts/ai-catalog'
import { bundledAiCatalog } from '@solipaw/contracts/ai-catalog-seed'
import { compareReleaseVersions, desktopReleaseVersionSchema } from '@solipaw/contracts/desktop-release'
import type { ProviderDirectoryState } from '@solipaw/api/desktop'
import type { KeyValueRepository } from '../storage/repositories'
import type { FetchLike } from '../sync/server-client'

declare const __AI_CATALOG_PUBLIC_KEY__: string
const checkInterval = 6 * 60 * 60 * 1000
const cached = z.strictObject({
  body: z.string().max(aiCatalogLimit), signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
  checkedAt: z.int().nonnegative(),
})
type Cached = z.infer<typeof cached>

async function readBody(response: Response) {
  if (!response.body || Number(response.headers.get('content-length')) > aiCatalogLimit) {
    await response.body?.cancel()
    throw new Error()
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > aiCatalogLimit) throw new Error()
      chunks.push(value)
    }
  } finally { await reader.cancel().catch(() => undefined) }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
}

// Public metadata is independent of the account and never enters the private model configuration.
export class ProviderDirectory {
  private readonly key?: KeyObject
  private readonly cacheKey: string
  private readonly stop = new AbortController()
  private pending?: Promise<ProviderDirectoryState>
  private entry?: Cached
  private retryAfter = 0
  private state: ProviderDirectoryState = { catalog: bundledAiCatalog, source: 'bundled', checkedAt: 0, status: 'ready' }

  constructor(private values: Pick<KeyValueRepository, 'get' | 'set'>, private origin: string, private version: string,
    private request: FetchLike, publicKey = typeof __AI_CATALOG_PUBLIC_KEY__ === 'string' ? __AI_CATALOG_PUBLIC_KEY__ : '') {
    this.cacheKey = 'public:ai-catalog:1:' + new URL(origin).origin
    if (!publicKey) { this.state.status = 'unconfigured'; return }
    this.key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), type: 'spki', format: 'der' })
    try {
      const data = values.get<unknown>(this.cacheKey)
      if (data) this.accept(cached.parse(data), false)
    } catch { this.state.status = 'invalid' }
  }

  private accept(entry: Cached, persist: boolean) {
    const bytes = Buffer.from(entry.body)
    if (!this.key || this.key.asymmetricKeyType !== 'ed25519' || bytes.length > aiCatalogLimit ||
        !verify(null, bytes, this.key, Buffer.from(entry.signature, 'base64url'))) throw new Error()
    const catalog = aiCatalogSchema.parse(JSON.parse(entry.body))
    if (catalog.revision < this.state.catalog.revision ||
        (this.entry && catalog.revision === this.state.catalog.revision && this.entry.body !== entry.body)) throw new Error()
    const version = desktopReleaseVersionSchema.safeParse(this.version)
    catalog.providers = catalog.providers.filter(p => !p.minVersion ||
      (version.success && compareReleaseVersions(version.data, p.minVersion) >= 0))
    if (persist) this.values.set(this.cacheKey, entry)
    this.entry = entry
    this.state = { catalog, source: 'cache', checkedAt: entry.checkedAt, status: 'ready' }
  }

  current() { return this.state }
  close() { this.stop.abort() }

  refresh(force = false) {
    if (this.pending) return this.pending
    const now = Date.now()
    const age = now - this.state.checkedAt
    if (!this.key || this.stop.signal.aborted || (!force && (now < this.retryAfter ||
        (this.entry && age >= 0 && age < checkInterval)))) return Promise.resolve(this.state)
    this.pending = this.check().finally(() => { this.pending = undefined })
    return this.pending
  }

  private async check() {
    const signal = AbortSignal.any([this.stop.signal, AbortSignal.timeout(8000)])
    let status: ProviderDirectoryState['status'] = 'offline'
    try {
      const response = await this.request(new URL(aiCatalogPath, this.origin).href, {
        signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
        headers: this.entry ? { 'If-None-Match': '"catalog-' + this.state.catalog.revision + '"' } : {},
      })
      if (response.status === 304 && this.entry) {
        signal.throwIfAborted()
        this.accept({ ...this.entry, checkedAt: Date.now() }, true)
      } else {
        if (response.status !== 200) { await response.body?.cancel(); throw new Error() }
        status = 'invalid'
        const body = await readBody(response)
        signal.throwIfAborted()
        this.accept(cached.parse({ body, signature: response.headers.get(aiCatalogSignatureHeader), checkedAt: Date.now() }), true)
      }
      this.retryAfter = 0
    } catch {
      this.retryAfter = Date.now() + 60_000
      this.state = { ...this.state, status: signal.aborted ? 'offline' : status }
    }
    return this.state
  }
}
