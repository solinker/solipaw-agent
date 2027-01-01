import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'

const keys = (prefix, names) => names.map(name => prefix + '_' + name)

// Only file names and key names are shared. Consumers read one role at a time.
export const profiles = {
  devDatabase: { file: 'dev/production.env', keys: ['DATABASE_NAME', 'DATABASE_USER', 'DATABASE_PASSWORD', 'PAYLOAD_SECRET'] },
  captcha: { file: 'services/aliyun-captcha.env', keys: keys('ALIYUN_CAPTCHA',
    ['PREFIX', 'SCENE_ID', 'REGION', 'ACCESS_KEY_ID', 'ACCESS_KEY_SECRET']) },
}

const root = () => join(homedir(), '.config', 'solipaw')
export const configFile = role => join(root(), profiles[role].file)
const owned = stat => !process.getuid || stat.uid === process.getuid()

// Check the managed directories, never chmod user-supplied override paths.
function checkDirectories(file) {
  const base = root()
  let folder = dirname(resolve(file))
  while (folder === base || folder.startsWith(base + sep)) {
    const stat = lstatSync(folder, { throwIfNoEntry: false })
    if (stat && (!stat.isDirectory() || !owned(stat) || (stat.mode & 0o777) !== 0o700))
      throw new Error('项目配置须使用当前用户私有的普通目录，权限 700')
    folder = dirname(folder)
  }
}

// Keep literal #, $ and backslashes in single-line runtime.env values.
export function parseAssignments(text) {
  const values = {}
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*?)\s*$/.exec(line)
    if (!match) continue
    const value = match[2].trim()
    const quoted = /^(['"])(.*)\1$/.exec(value)
    values[match[1]] = quoted ? quoted[2] : value
  }
  return values
}

export function readPrivateEnv(role, file = configFile(role)) {
  checkDirectories(file)
  let fd
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const stat = fstatSync(fd)
    if (!stat.isFile() || !owned(stat) || stat.nlink !== 1 || (stat.mode & 0o777) !== 0o600)
      throw new Error()
    const text = readFileSync(fd, 'utf8')
    return parseAssignments(text)
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw new Error('无法读取私有配置，请使用当前用户的普通文件，权限 600')
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

// Docker Compose runtime.env accepts unquoted key=value lines only.
export const safeValue = /^[^\s'"#$\\]+$/
export function validateDevDatabase(values) {
  for (const key of profiles.devDatabase.keys) {
    if (!values?.[key]?.trim()) throw new Error('正式库私有配置缺少 ' + key)
  }
  if (!/^[a-zA-Z0-9_-]{1,63}$/.test(values.DATABASE_NAME))
    throw new Error('DATABASE_NAME 只能包含字母、数字、下划线和连字符，最长 63 字符')
  if (values.DATABASE_URL !== undefined)
    throw new Error('正式库仅通过 SSH 转发，请移除 DATABASE_URL')
}
