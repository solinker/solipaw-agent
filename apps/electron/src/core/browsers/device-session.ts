import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PROFILE_COOKIES_MARKER, ProfileBusyError, withClosedBrowserProfiles } from '@solipaw/engine'
import { chromiumProfileInUse, COOKIE_REFRESH, hasPendingUpload, SYNC_MARKER } from './config-snapshots'

const binding = 'Fingerprint Binding'
// 连续两次换机之间可能还没打开过内核。此标记只用于确认来源，不替代内核自己的绑定。
const prepared = 'solipaw-session'
const busy = '请先关闭此配置的浏览器，等待同步完成后再换设备。'
const unsafe = '无法安全保留本机网站数据，请检查浏览器数据目录后重试。'
const common = [PROFILE_COOKIES_MARKER, SYNC_MARKER, COOKIE_REFRESH, 'start-page-shown']
const sqlite = (name: string) => ['', '-wal', '-shm', '-journal'].map(suffix => name + suffix)
// 只在本机复制浏览器自己的文件，不解密 Cookie。Chromium 的本机加密信息在 Local State 中。
const chromium = [
  'Local State', ...['Cookies', 'Network/Cookies', 'History', 'Favicons', 'Shortcuts', 'Top Sites'].flatMap(sqlite)
    .map(name => 'Default/' + name),
  ...['Preferences', 'Secure Preferences', 'Local Storage', 'Session Storage', 'Sessions', 'IndexedDB',
    'WebStorage', 'blob_storage', 'File System', 'Bookmarks', 'Visited Links', 'Local Extension Settings',
    'Sync Extension Settings', 'Managed Extension Settings', 'Extension State', 'Extension Rules', 'Extension Scripts']
    .map(name => 'Default/' + name),
]
const firefox = [
  ...['cookies.sqlite', 'storage.sqlite', 'webappsstore.sqlite', 'permissions.sqlite', 'places.sqlite', 'favicons.sqlite'].flatMap(sqlite),
  'storage', 'containers.json', 'sessionstore.jsonlz4', 'sessionstore-backups', 'sessionCheckpoints.json',
]

async function inspect(file: string) {
  return lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
}

async function marker(dir: string, name: string) {
  const file = path.join(dir, name)
  const info = await inspect(file)
  if (!info) return undefined
  if (!info.isFile() || info.nlink !== 1 || info.size > 512) throw new Error(unsafe)
  return readFile(file, 'utf8')
}

/** 逐层校验相对路径，不跟随链接。选中目录后递归保留其内容。 */
async function copyData(source: string, target: string, entries: readonly string[]) {
  for (const entry of await readdir(source)) {
    const nested = entries.filter(name => name.startsWith(entry + '/')).map(name => name.slice(entry.length + 1))
    if (entries.length && !entries.includes(entry) && !nested.length) continue
    const from = path.join(source, entry)
    const to = path.join(target, entry)
    const info = await lstat(from)
    if (info.isDirectory()) {
      await mkdir(to, { mode: 0o700 })
      await copyData(from, to, nested)
    } else if (!nested.length && info.isFile() && info.nlink === 1) {
      await copyFile(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
    } else throw new Error(unsafe)
  }
}

type SessionDirectory = { dir: string; profileId: string }

/** 两个目录均由本机根据同一账号、同一配置计算。先准备好完整数据，再提交新种子。 */
export async function saveWithDeviceSession<T>(
  source: SessionDirectory, target: SessionDirectory, gecko: boolean,
  save: () => Promise<T>, stillOriginal: () => Promise<boolean>
): Promise<T> {
  const parent = path.dirname(source.dir)
  if (source.dir === target.dir || parent !== path.dirname(target.dir)) throw new Error(unsafe)
  return withClosedBrowserProfiles([source.dir, target.dir], async () => {
    const account = path.dirname(parent)
    for (const dir of [path.dirname(account), account, parent]) {
      const info = await inspect(dir)
      if (!info) return save()
      if (!info.isDirectory()) throw new Error(unsafe)
    }
    if (await inspect(target.dir)) throw new Error(unsafe)
    if (await hasPendingUpload(source.dir)) throw new Error(busy)
    const info = await inspect(source.dir)
    if (!info) return save()
    if (!info.isDirectory()) throw new Error(unsafe)
    if (gecko ? await inspect(path.join(source.dir, 'lock')) : await chromiumProfileInUse(source.dir))
      throw new Error(busy)
    const native = await marker(source.dir, binding)
    const prefix = 'v1 ' + source.profileId + ' '
    const verified = native === undefined
      ? await marker(source.dir, prepared) === source.profileId
      : native.startsWith(prefix) && /^[0-9a-f]{64}\n$/.test(native.slice(prefix.length))
    if (!verified) {
      if (!(await readdir(source.dir)).length) return save()
      throw new Error(unsafe)
    }
    const stage = await mkdtemp(path.join(parent, '.session-'))
    try {
      await copyData(source.dir, stage, [...common, ...(gecko ? firefox : chromium)])
      await writeFile(path.join(stage, prepared), target.profileId, { flag: 'wx', mode: 0o600 })
      await rename(stage, target.dir)
    } catch (error) {
      await rm(stage, { recursive: true, force: true })
      throw new Error(unsafe, { cause: error })
    }
    try {
      return await save()
    } catch (error) {
      // 超时可能发生在服务器提交之后。仅确认仍为旧版本时清理本次准备的副本。
      if (await stillOriginal().catch(() => false) && !await inspect(path.join(target.dir, binding)) &&
        await marker(target.dir, prepared) === target.profileId)
        await rm(target.dir, { recursive: true, force: true })
      throw error
    }
  }).catch((error: unknown) => {
    if (error instanceof ProfileBusyError) throw new Error(busy)
    throw error
  })
}
