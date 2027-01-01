import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  desktopUpdateFailurePath,
  desktopUpdateIdSchema,
  type DesktopUpdateFailure,
} from '@solipaw/contracts/desktop-release'

/**
 * 这台电脑检查更新用的 ID，服务器按它分灰度组。electron-updater 自己读写
 * userData/.updaterId，每次检查更新作为 `x-user-staging-id` 发出；这里在它第一次检查之前确保文件存在，
 * core 登记设备时带上同一个 ID。写入不带换行：electron-updater 不去空白，认不出就会另生成一个。
 */
export function readUpdateId(userData: string): string {
  const file = path.join(userData, '.updaterId')
  try {
    const id = readFileSync(file, 'utf8')
    if (desktopUpdateIdSchema.safeParse(id).success) return id
  } catch {
    // Missing or unreadable: create it below.
  }
  const id = randomUUID()
  try {
    mkdirSync(userData, { recursive: true })
    writeFileSync(file, id)
  } catch {
    // electron-updater cannot write it either; this start still reports one consistent ID.
  }
  return id
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>

/** 把一次更新失败报给服务器（只记到已登记的设备上）。不重试、不等结果，失败只写日志。 */
export function reportUpdateFailure(
  options: { server: URL; updateId: string; fetch: Fetch; log: (event: string, detail?: unknown) => void },
  failure: Omit<DesktopUpdateFailure, 'updateId'>,
): Promise<void> {
  const body: DesktopUpdateFailure = { updateId: options.updateId, ...failure, message: failure.message.slice(0, 2000) }
  return options.fetch(new URL(desktopUpdateFailurePath, options.server).href, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  }).then((response) => {
    if (!response.ok) options.log('update.report_failed', `HTTP ${response.status}`)
  }, (error: unknown) => options.log('update.report_failed', error instanceof Error ? error.message : String(error)))
}
