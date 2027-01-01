import { lstat, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fingerprintCacheTypes, type FingerprintCacheType, type FingerprintCacheUsage } from '@solipaw/contracts'
import { COOKIE_REFRESH } from './config-snapshots'

/**
 * 配置数据目录（Chromium 的 user-data-dir，配置文件夹是 `Default`）里每类数据对应的文件。配置管理的“缓存数据”
 * 按类列出大小、按类清空。路径相对数据目录；不存在的跳过。
 */
const entries: Record<FingerprintCacheType, readonly string[]> = {
  cookies: ['Default/Cookies', 'Default/Cookies-journal', 'Default/Network/Cookies', 'Default/Network/Cookies-journal', 'Default/Extension Cookies'],
  localStorage: ['Default/Local Storage', 'Default/Session Storage', 'Default/WebStorage'],
  indexedDB: ['Default/IndexedDB', 'Default/blob_storage'],
  cache: ['Default/Cache', 'Default/Code Cache', 'Default/GPUCache', 'Default/DawnGraphiteCache', 'Default/DawnWebGPUCache', 'Default/Service Worker/CacheStorage', 'GrShaderCache', 'GraphiteDawnCache', 'ShaderCache'],
  history: ['Default/History', 'Default/History-journal', 'Default/Visited Links', 'Default/Top Sites', 'Default/Top Sites-journal', 'Default/Shortcuts', 'Default/Shortcuts-journal', 'Default/Favicons', 'Default/Favicons-journal', 'Default/Sessions'],
  extensions: ['Default/Extensions', 'Default/Local Extension Settings', 'Default/Sync Extension Settings', 'Default/Extension State', 'Default/Extension Rules', 'Default/Extension Scripts'],
}

/** 一个文件或目录（递归）的大小和最近改动时间；不存在时为 null。符号链接不跟进。 */
async function measure(target: string): Promise<{ bytes: number; updatedAt: number } | null> {
  let info
  try {
    info = await lstat(target)
  } catch {
    return null
  }
  if (!info.isDirectory()) return { bytes: info.isFile() ? info.size : 0, updatedAt: info.mtimeMs }
  let bytes = 0
  let updatedAt = info.mtimeMs
  for (const name of await readdir(target).catch(() => [] as string[])) {
    const child = await measure(path.join(target, name))
    if (!child) continue
    bytes += child.bytes
    updatedAt = Math.max(updatedAt, child.updatedAt)
  }
  return { bytes, updatedAt }
}

export async function fingerprintCacheUsage(userDataDir: string): Promise<FingerprintCacheUsage[]> {
  return Promise.all(fingerprintCacheTypes.map(async (type) => {
    let bytes = 0
    let updatedAt: number | null = null
    for (const entry of entries[type]) {
      const found = await measure(path.join(userDataDir, entry))
      if (!found) continue
      bytes += found.bytes
      updatedAt = Math.max(updatedAt ?? 0, Math.round(found.updatedAt))
    }
    return { type, bytes, updatedAt }
  }))
}

/** Chromium 开着这个数据目录时留下的锁；开着时删文件会弄坏数据。 */
export async function fingerprintDataInUse(userDataDir: string) {
  return lstat(path.join(userDataDir, 'SingletonLock')).then(() => true, () => false)
}

/** 缓存清理不撤销初始版本。先标记本机需要恢复 Cookie，避免清空后把空集合上传。 */
export async function clearFingerprintCache(userDataDir: string, type: FingerprintCacheType) {
  if (type === 'cookies') {
    try {
      await writeFile(path.join(userDataDir, COOKIE_REFRESH), '', { mode: 0o600 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
  }
  await Promise.all(entries[type].map((entry) => rm(path.join(userDataDir, entry), { recursive: true, force: true })))
}
