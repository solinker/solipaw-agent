import { execFile } from 'node:child_process'
import path from 'node:path'

/**
 * 应用怎样装上新版本：
 * - `auto`：electron-updater 后台下载并自动重启安装（Windows / 已签名 macOS）。
 * - `manual`：无签名 macOS 后台静默下载并校验 DMG，普通更新由用户确认后打开并退出，强制更新自动打开 DMG 并提示拖入“应用程序”替换。
 *
 * macOS 的 Squirrel.Mac 只接受和当前应用同一开发者签名的更新；ad-hoc 签名每次构建都不同，
 * 没有 Developer ID（TeamIdentifier）的包下载了也装不上，所以改为引导下载。
 */
export type UpdateInstallMode = 'auto' | 'manual'

type ExecFile = (file: string, args: string[], callback: (error: Error | null, stdout: string, stderr: string) => void) => void

export function updateInstallMode(options: {
  platform?: NodeJS.Platform
  exePath: string
  execFile?: ExecFile
}): Promise<UpdateInstallMode> {
  if ((options.platform ?? process.platform) !== 'darwin') return Promise.resolve('auto')
  // <App>.app/Contents/MacOS/<exe> → <App>.app
  const bundle = path.resolve(options.exePath, '../../..')
  const run: ExecFile = options.execFile ?? ((file, args, callback) => {
    execFile(file, args, { timeout: 10_000 }, (error, stdout, stderr) => callback(error, String(stdout), String(stderr)))
  })
  return new Promise((resolve) => {
    run('/usr/bin/codesign', ['-dv', '--verbose=2', bundle], (error, stdout, stderr) => {
      if (error) return resolve('manual')
      const team = /^TeamIdentifier=(.+)$/m.exec(`${stderr}\n${stdout}`)?.[1]?.trim()
      resolve(team && team !== 'not set' ? 'auto' : 'manual')
    })
  })
}
