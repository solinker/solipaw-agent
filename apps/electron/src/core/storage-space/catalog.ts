import type { StorageAreaId } from '@solipaw/api/desktop'

/**
 * 存储登记表：数据目录顶层的每一项归哪一类。设置 → 存储空间都从这里走。
 *
 * - 类别（`StorageAreaId`）：能在设置 → 存储空间里看到大小、能清理的；
 * - `kept`：账号、本地库、密钥、设置这类不能清的；Electron 自己的文件也在这里（Cookie、Local Storage）。
 *
 * 新加的目录在这里登记，运行时未登记的目录归入“其他”。
 */
export const DATA_DIRECTORY_ENTRIES: Readonly<Record<string, StorageAreaId | 'kept'>> = {
  profiles: 'profiles',
  'browser-kernels': 'kernels',
  WidevineCdm: 'kept',
  extensions: 'extensions',
  'browser-temp': 'temporary',
  // Electron 窗口（工作台页面）的缓存；`Partitions` 里只有缓存那几项算，见 `CHROMIUM_CACHE_PATHS`。
  Cache: 'client',
  'Code Cache': 'client',
  GPUCache: 'client',
  DawnGraphiteCache: 'client',
  DawnWebGPUCache: 'client',
  GraphiteDawnCache: 'client',
  GPUPersistentCache: 'client',
  ShaderCache: 'client',
  GrShaderCache: 'client',
  'Shared Dictionary': 'client',
  Partitions: 'client',
  // 不能清的。
  core: 'kept',
  local: 'kept',
  'proxy-core': 'kept', // ProxyCore 安装新版本时自行回收旧版本。
  'proxy-bridges': 'kept', // 由桥接进程按使用周期清理。
  'launch-tickets': 'kept',
  'browser-kernel.json': 'kept',
  'appearance.json': 'kept',
  'background.json': 'kept',
  'a4f7.bin': 'kept',
  'b8e2.bin': 'kept',
  'local-key.bin': 'kept',
  'desktop-login-key.bin': 'kept',
  'device-installation-id': 'kept',
  '.updaterId': 'kept',
  'Local State': 'kept',
  Preferences: 'kept',
  Cookies: 'kept',
  'Cookies-journal': 'kept',
  'Local Storage': 'kept',
  'Session Storage': 'kept',
  IndexedDB: 'kept',
  WebStorage: 'kept',
  blob_storage: 'kept',
  'Network Persistent State': 'kept',
  'Trust Tokens': 'kept',
  'Trust Tokens-journal': 'kept',
  'TransportSecurity': 'kept',
  'Service Worker': 'kept',
  'DIPS': 'kept',
  'DIPS-wal': 'kept',
  'DIPS-journal': 'kept',
  'SharedStorage': 'kept',
  'SharedStorage-wal': 'kept',
  'declarative_performance_observer.db': 'kept',
  'declarative_performance_observer.db-journal': 'kept',
  'Crashpad': 'kept',
  'SingletonCookie': 'kept',
  'SingletonLock': 'kept',
  'SingletonSocket': 'kept',
  'lockfile': 'kept',
  '.DS_Store': 'kept',
}

/** 账号段、身份段（`browser-settings-store` 的 `accountKeyOf`、`identityKeyOf`）。 */
export const ACCOUNT_KEY = /^[0-9a-f]{8}$/
export const IDENTITY_KEY = /^(default|[0-9a-f]{12})$/

/**
 * 旧版本留下、现在的代码不再读写的：按账号或服务器分开的旧数据目录（16 位十六进制）、旧的浏览器数据目录、旧版本的浏览器设置。
 * 新的不会再产生，只在设置 → 存储空间里让用户删（不自动删）。
 */
export function isLegacyEntry(name: string, directory: boolean) {
  if (directory) return /^[0-9a-f]{16}$/.test(name) || name === 'browser-bindings'
  return /^browser-settings\.v[0-3]\.json$/.test(name)
}

/** 一项归哪一类：登记过的按登记，旧版本的算 `legacy`，其余算 `other`。 */
export function classifyEntry(name: string, directory: boolean): StorageAreaId | 'kept' {
  const registered = DATA_DIRECTORY_ENTRIES[name]
  if (registered) return registered
  if (isLegacyEntry(name, directory)) return 'legacy'
  // Chromium 运行时的临时文件（`.com.github.Electron.*`、`*.tmp`）不算“其他”。
  if (name.startsWith('.com.') || name.endsWith('.tmp')) return 'kept'
  return 'other'
}

/**
 * Chromium 数据目录里的缓存（删了浏览器下次自己重建，不丢登录状态、网站数据和扩展数据）：
 * `profile` 是每个用户资料目录（`Default`、`Profile 1`…）里的，`root` 是数据目录顶层的。
 * 内置浏览器的数据目录、Electron 的 `Partitions/<名字>` 和 Electron 数据目录本身都按这个清。
 */
export const CHROMIUM_CACHE_PATHS = {
  profile: [
    'Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache',
    'Service Worker/CacheStorage', 'Service Worker/ScriptCache', 'Shared Dictionary/cache',
  ],
  root: ['GraphiteDawnCache', 'GrShaderCache', 'ShaderCache', 'GPUPersistentCache', 'component_crx_cache', 'extensions_crx_cache', 'BrowserMetrics'],
} as const

/** Chromium 数据目录里的用户资料目录。 */
export const isChromiumProfileDir = (name: string) => name === 'Default' || /^Profile \d+$/.test(name)
