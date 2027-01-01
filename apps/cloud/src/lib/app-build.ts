import { readFileSync } from 'node:fs'
import path from 'node:path'

let cached: string | undefined

/**
 * 当前构建的标识：Next 每次构建都会把它写进 `.next/BUILD_ID`，发布目录里的构建产物与运行的服务是同一份。
 * 开发模式没有构建，返回 `dev`；读不到时返回 `unknown`。/api/app-version 使用这个标识。
 */
export function appBuildId(): string {
  if (cached !== undefined) return cached
  if (process.env.NODE_ENV !== 'production') return 'dev'
  try {
    cached =
      readFileSync(
        path.join(process.env.SOLIPAW_WEB_BUILD_DIR || '.next', 'BUILD_ID'),
        'utf8'
      ).trim() || 'unknown'
  } catch {
    cached = 'unknown'
  }
  return cached
}
