import { lstat, readdir, readlink, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { CHROMIUM_CACHE_PATHS, isChromiumProfileDir } from './catalog'

/** 目录（或文件）占多少字节。不跟符号链接；读不了的算 0。 */
export async function sizeOf(target: string): Promise<number> {
  const info = await lstat(target).catch(() => null)
  if (!info) return 0
  if (!info.isDirectory()) return info.size
  const names = await readdir(target).catch(() => [] as string[])
  let total = 0
  // 一层里并发读，层与层之间顺着来：几万个文件的缓存目录也不会一下子打开太多文件。
  for (let start = 0; start < names.length; start += 64) {
    const sizes = await Promise.all(names.slice(start, start + 64).map((name) => sizeOf(path.join(target, name))))
    total += sizes.reduce((sum, size) => sum + size, 0)
  }
  return total
}

/** 删掉一项，返回删之前多大；删不掉的（被占着）返回 0。 */
export async function removeEntry(target: string): Promise<number> {
  const size = await sizeOf(target)
  if (!size && !(await lstat(target).catch(() => null))) return 0
  try {
    await rm(target, { recursive: true, force: true, maxRetries: 2 })
    return size
  } catch {
    return 0
  }
}

export async function mtimeOf(target: string): Promise<number | null> {
  return (await stat(target).catch(() => null))?.mtimeMs ?? null
}

export async function directories(target: string): Promise<string[]> {
  return (await readdir(target, { withFileTypes: true }).catch(() => [])).filter((item) => item.isDirectory()).map((item) => item.name)
}

/** Chromium 数据目录里所有缓存的位置（`CHROMIUM_CACHE_PATHS`）。 */
export async function chromiumCachePaths(userDataDir: string): Promise<string[]> {
  const profiles = (await directories(userDataDir)).filter(isChromiumProfileDir)
  return [
    ...CHROMIUM_CACHE_PATHS.root.map((relative) => path.join(userDataDir, relative)),
    ...profiles.flatMap((profile) => CHROMIUM_CACHE_PATHS.profile.map((relative) => path.join(userDataDir, profile, relative))),
  ]
}

export async function sizeOfAll(targets: readonly string[]) {
  return (await Promise.all(targets.map(sizeOf))).reduce((sum, size) => sum + size, 0)
}

/**
 * Chromium 数据目录有没有浏览器开着。macOS、Linux 上看 `SingletonLock`（指向“主机名-进程号”）：同一台电脑上那个进程还在才算，
 * 崩溃后留下的旧锁不算；别的主机名的（同步盘里的目录）当作开着。Windows 上浏览器独占打开 `lockfile`，删得掉就没人用。
 */
export async function browserRunning(userDataDir: string): Promise<boolean> {
  if (process.platform === 'win32')
    return rm(path.join(userDataDir, 'lockfile'), { force: true }).then(() => false, () => true)
  const target = await readlink(path.join(userDataDir, 'SingletonLock')).catch(() => null)
  if (target === null) return false
  const match = /^(.*)-(\d+)$/.exec(target)
  if (!match) return true
  if (match[1] !== os.hostname()) return true
  try {
    process.kill(Number(match[2]), 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}
