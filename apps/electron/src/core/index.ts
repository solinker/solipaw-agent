import { net } from 'electron'
import { createKernelPicker } from './browsers/kernel-picker'
import { appendFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { coreToMainSchema, mainToCoreSchema, type CoreToMain } from '../shared/core-protocol'
import { createCore, type Core } from './core'
import type { FetchLike } from './sync/server-client'

export { createCore } from './core'

/** utility process 中用 Electron net.fetch（Chromium 网络栈，系统代理）；不可用时退回 Node fetch。 */
function electronFetch(): FetchLike {
  // ELECTRON_RUN_AS_NODE 下 require('electron') 只是可执行文件路径，net 为 undefined。
  if (net?.fetch) return (input, init) => net.fetch(input as never, init as never)
  return (input, init) => fetch(input, init)
}

/** Electron utility process 入口。没有 parentPort 时（冒烟测试在 ELECTRON_RUN_AS_NODE 下加载）只导出 createCore。 */
function start(parentPort: Electron.ParentPort) {
  let core: Core | undefined
  let logFile: string | undefined
  const send = (message: CoreToMain) => parentPort.postMessage(coreToMainSchema.parse(message))
  const log = (level: 'info' | 'warn' | 'error', event: string, detail?: string) => {
    if (logFile)
      void appendFile(logFile, JSON.stringify({ time: new Date().toISOString(), level, event, detail }) + '\n').catch(() => undefined)
    if (level !== 'info') send({ type: 'log', level, event, ...(detail ? { detail: detail.slice(0, 2000) } : {}) })
  }
  const picker = createKernelPicker((id, family) => send({ type: 'chooseKernelFile', id, family }))
  parentPort.on('message', (event) => {
    const parsed = mainToCoreSchema.safeParse(event.data)
    if (!parsed.success) return
    const message = parsed.data
    if (message.type === 'init') {
      if (core) return
      logFile = path.join(message.config.logsDirectory, 'core.log')
      void mkdir(message.config.logsDirectory, { recursive: true }).catch(() => undefined)
      core = createCore(message.config, {
        notify: (title, body) => send({ type: 'notify', title, body }),
        revealPath: (path) => send({ type: 'revealPath', path }),
        ...(message.config.development && { pickKernelFile: picker.choose }),
        openExternal: (url) => send({ type: 'openExternal', url }),
        kernelState: (state) =>
          send({
            type: 'kernelState',
            status: state.status,
            ...(state.status === 'downloading' ? { fraction: Math.min(1, state.received / state.total) } : {}),
            ...(state.status === 'failed' ? { error: state.error } : {}),
            ...((state.status === 'downloading' || state.status === 'installing') && state.quiet ? { quiet: true as const } : {}),
          }),
        onActivity: (blocked, count) => send({ type: 'activity', blocked, count }),
        fetch: electronFetch(),
        log,
      })
      log('info', 'core.started')
      send({ type: 'ready' })
    } else if (message.type === 'kernelFile') {
      picker.receive(message.id, message.selection)
    } else if (message.type === 'connect') {
      const port = event.ports[0]
      if (core && port) core.connect(port)
    } else if (message.type === 'updateAdmission') {
      core?.services.fingerprintBrowsers.restrictForUpdate(message.blocked)
    } else if (message.type === 'wake') {
      core?.wake()
    } else if (message.type === 'desktopCallback') {
      core?.receiveDesktopCallback(message.url)
    } else if (message.type === 'shutdown') {
      picker.cancel()
      const closing = core?.close() ?? Promise.resolve()
      core = undefined
      // 由 CoreHost.stop 统一限制退出时间，避免打断仍在保存的配置。
      void closing
        .catch(() => undefined)
        .finally(() => {
          send({ type: 'closed' })
          process.exit(0)
        })
    }
  })
}

if (process.parentPort) start(process.parentPort)
