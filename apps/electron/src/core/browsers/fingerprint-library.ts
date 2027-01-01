import {
  RequestError,
  type FingerprintOption,
  type FingerprintPage,
  type FingerprintPageSize,
  type FingerprintProfile,
  type FingerprintProxyExit,
  type FingerprintProxyExitRecord,
  type FingerprintRecord,
} from '@solipaw/contracts'
import type { ServerApi } from '../sync/server-api'

/** Core 经登录会话读写服务端配置库。 */
export interface FingerprintLibrary {
  page(input: { page: number; pageSize: FingerprintPageSize; query?: string }): Promise<FingerprintPage>
  options(): Promise<FingerprintOption[]>
  get(ids: string[]): Promise<FingerprintRecord[]>
  save(profile: FingerprintProfile, proxyPassword?: string): Promise<FingerprintRecord>
  remove(id: string): Promise<void>
  clearSnapshot(id: string, revision: number): Promise<void>
  /** 记下在配置管理里打开了它的浏览器。 */
  markOpened(id: string): Promise<void>
  proxyPassword(id: string): Promise<{ credentialId: string; password: string } | null>
  recordExit(key: string, exit: FingerprintProxyExit): Promise<{ key: string; exit: FingerprintProxyExitRecord }>
}

export function serverFingerprintLibrary(server: Pick<ServerApi, 'call'>): FingerprintLibrary {
  return {
    page: (input) => server.call((client, options) => client.fingerprints.list(input, options)),
    options: () => server.call((client, options) => client.fingerprints.options(undefined, options)),
    get: (ids) => server.call((client, options) => client.fingerprints.get({ ids }, options)),
    save: (profile, proxyPassword) =>
      server.call((client, options) => client.fingerprints.save({ profile, ...(proxyPassword ? { proxyPassword } : {}) }, options)),
    clearSnapshot: async (id, revision) => {
      await server.call((client, options) => client.fingerprintSnapshots.clear({ id, revision }, options))
    },
    remove: async (id) => {
      await server.call((client, options) => client.fingerprints.remove({ id }, options))
    },
    markOpened: async (id) => {
      await server.call((client, options) => client.fingerprints.markOpened({ id }, options))
    },
    proxyPassword: (id) => server.call((client, options) => client.fingerprints.proxyPassword({ id }, options)),
    recordExit: (key, exit) => server.call((client, options) => client.fingerprints.recordExit({ key, exit }, options)),
  }
}

/** 网络错误（服务器连不上）：可以退回本机缓存的配置。 */
export const offline = (error: unknown) => error instanceof RequestError && error.status === 0
