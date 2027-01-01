import type { BrowserKernelState, KernelVersionInfo } from '@solipaw/api/desktop'

/** 字节数写成 MB / GB（内核一般几百 MB）。 */
export function formatBytes(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

/** 构建号 `159.0.8154.59-0.25.0` 的内核版本部分（`0.25.0`）；没有 `-` 时原样返回。 */
export function kernelRelease(build: string) {
  const index = build.indexOf('-')
  return index < 0 ? build : build.slice(index + 1)
}

/** 主目录写成 `~`。 */
export function homeRelative(file: string) {
  return file.replace(/^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/, '~')
}

/**
 * 一行内核现在的样子：推送来的下载、安装进度优先（后台的预下载、自动更新也显示），
 * 其次是装着的构建有没有新的，最后是没装。
 */
export type KernelRowStatus =
  | { kind: 'downloading'; received: number; total: number }
  | { kind: 'installing' }
  | { kind: 'manual' }
  | { kind: 'localMissing' }
  | { kind: 'outdated'; latest: string }
  | { kind: 'latest' }
  | { kind: 'installed' }
  | { kind: 'failed'; error: string }
  | { kind: 'missing' }

export function kernelRowStatus(version: KernelVersionInfo, live: BrowserKernelState | undefined): KernelRowStatus {
  if (live?.status === 'downloading') return { kind: 'downloading', received: live.received, total: live.total }
  if (live?.status === 'installing') return { kind: 'installing' }
  const installed = version.installed
  if (installed) {
    if (!installed.managed || installed.build === null) return { kind: 'manual' }
    if (version.latest && version.latest !== installed.build) return { kind: 'outdated', latest: version.latest }
    return version.latest ? { kind: 'latest' } : { kind: 'installed' }
  }
  if (version.localRegistration || version.fileRegistration) return { kind: 'localMissing' }
  const error = live?.status === 'failed' ? live.error : version.error
  return error ? { kind: 'failed', error } : { kind: 'missing' }
}
