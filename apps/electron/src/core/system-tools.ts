import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)

/**
 * 系统自带的工具一律写绝对路径，不靠 PATH 找：PATH 里排在前面的可能是同名的别的程序。
 * Windows 上 Git、MSYS2 带的 GNU tar 解不了 zip，还会把 `C:\…` 当成远程主机；从 Git Bash 启动、或装 Git 时选了
 * “把 Unix 工具加进 PATH”的机器上就会这样。
 */
export function windowsTool(name: 'tar' | 'icacls') {
  return path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', `${name}.exe`)
}

/** 外部命令失败的原因，供写日志：程序、退出码（找不到程序时是 ENOENT）和 stderr 末尾。 */
export function commandFailure(command: string, error: unknown) {
  const failure = error as { code?: unknown; stderr?: unknown; message?: unknown }
  const stderr = typeof failure.stderr === 'string' ? failure.stderr.trim().slice(-1000) : ''
  return `${command} ${String(failure.code ?? failure.message ?? error)}${stderr ? `: ${stderr}` : ''}`
}

/**
 * 系统自带的解压：macOS `ditto`（保留 .app 里的符号链接和权限），Windows 10 起自带的 `tar`（bsdtar 认 zip），Linux `unzip`。
 * 浏览器内核、代理核心、扩展共用。失败时界面只显示 `failure`，真实原因交给 `log`。
 */
export async function extractZip(archive: string, directory: string, failure: string, log?: (detail: string) => void) {
  await mkdir(directory, { recursive: true })
  const [command, args] =
    process.platform === 'darwin' ? ['/usr/bin/ditto', ['-x', '-k', archive, directory]]
    : process.platform === 'win32' ? [windowsTool('tar'), ['-xf', archive, '-C', directory]]
    : ['unzip', ['-q', archive, '-d', directory]]
  await execute(command, args, { maxBuffer: 1024 * 1024 }).catch((error: unknown) => {
    log?.(commandFailure(command, error))
    throw new Error(failure)
  })
}
