import { access, realpath, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'

/** Validate the configured browser program. */
export async function resolveBrowserExecutable(executable: string) {
  if (!path.isAbsolute(executable)) throw new Error('浏览器程序必须为绝对路径')
  try {
    const resolved = await realpath(executable)
    if (!(await stat(resolved)).isFile()) throw new Error('not a file')
    if (process.platform !== 'win32') await access(resolved, constants.X_OK)
    return resolved
  } catch {
    throw new Error('内置浏览器内核程序不存在或无法运行')
  }
}
