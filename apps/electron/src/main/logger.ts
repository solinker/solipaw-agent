import { appendFile, mkdir } from 'node:fs/promises'
import path from 'node:path'

/** JSON 行日志，写在系统日志目录（“打开日志文件夹”可见）。只记录事件名与经过裁剪的说明，不记录凭据。 */
export function createLogger(directory: string, name = 'main.log') {
  const file = path.join(directory, name)
  const ready = mkdir(directory, { recursive: true }).catch(() => undefined)
  return (level: 'info' | 'warn' | 'error', event: string, detail?: unknown) => {
    const text = detail instanceof Error ? detail.message : detail === undefined ? undefined : String(detail)
    const line = JSON.stringify({ time: new Date().toISOString(), level, event, ...(text ? { detail: text.slice(0, 2000) } : {}) })
    void ready.then(() => appendFile(file, line + '\n')).catch(() => undefined)
  }
}
export type Logger = ReturnType<typeof createLogger>
