import { ORPCError } from '@orpc/server'
import type { ExtensionDownloadProxy } from '@solipaw/api/desktop'
import { CHROMIUM_KERNEL, isFirefoxKernel } from '@solipaw/contracts'
import { BrowserCredentialsUnavailableError } from '../browsers/browser-settings-store'
import type { WorkspaceResources } from '../workspace/workspace'
import { os, type CoreServices } from './base'
import { business } from './errors'

async function requireOwner(context: CoreServices) {
  return context.workspace.owner()
}

async function requireMirror(context: CoreServices) {
  await requireOwner(context)
  return context.browserMirror
}

/**
 * 下载扩展走的代理换成连接用的：代理配置里的按 `ProxyPool.resolve`（分组时挑连得通的），手动填写的按
 * `resolveProxy`（没重填的密码用已保存的）。省略时直连。
 */
async function downloadProxy(scope: WorkspaceResources, proxy: ExtensionDownloadProxy | undefined) {
  if (!proxy) return { proxy: undefined }
  if (proxy.kind === 'manual') return { proxy: await scope.browsers.resolveProxy(proxy) }
  // 节点和链式代理租用本机桥接：下载完就释放。
  const resolved = await scope.proxyPool.resolve(proxy.ref)
  return { proxy: { ...resolved.proxy, ...(resolved.password && { password: resolved.password }) }, release: resolved.release }
}
export const browsersRouter = os.browsers.router({
  manage: os.browsers.manage.handler(async ({ context, input }) => {
    try {
      const scope = context.workspace.active
      const owner = await requireOwner(context)
      // 删除前先关掉它打开着的浏览器，删除后再删它自己的数据目录。
      if (input.action === 'deleteFingerprint') await scope.fingerprintBrowsers.close(input.id)
      const result = await scope.browsers.command(owner, input)
      if (input.action === 'deleteFingerprint') await scope.fingerprintBrowsers.removeData(owner, input.id)
      if (input.action === 'clearFingerprintSnapshot') {
        scope.fingerprintBrowsers.clearSyncRetry(input.id)
        context.conflicts.clear(input.id)
      }
      return result
    } catch (error) {
      if (error instanceof BrowserCredentialsUnavailableError) throw new ORPCError('PRECONDITION_FAILED', { message: error.message })
      throw new ORPCError('BAD_REQUEST', { message: error instanceof Error ? error.message : '读取浏览器配置失败' })
    }
  }),
  open: os.browsers.open.handler(({ context, input }) => business(() => context.workspace.active.fingerprintBrowsers.open(input.id))),
  close: os.browsers.close.handler(({ context, input }) => business(async () => {
    await context.workspace.active.fingerprintBrowsers.close(input.id)
  })),
  cacheUsage: os.browsers.cacheUsage.handler(({ context, input }) => business(() => context.workspace.active.fingerprintBrowsers.cacheUsage(input.id))),
  clearCache: os.browsers.clearCache.handler(({ context, input }) => business(async () => {
    await context.workspace.active.fingerprintBrowsers.clearCache(input.id, input.type)
  })),
  importExtensions: os.browsers.importExtensions.handler(({ context, input }) => business(() => context.workspace.active.extensions.import(input.paths))),
  stageExtensions: os.browsers.stageExtensions.handler(({ context, input }) => business(() => context.workspace.active.extensions.stage(input.paths))),
  stageWebStoreExtension: os.browsers.stageWebStoreExtension.handler(({ context, input }) => business(async () => {
    const scope = context.workspace.active
    // 商店按请求中的浏览器版本返回兼容的扩展包，优先覆盖配置中可能使用的最旧 Chromium。
    const options = await context.kernel.kernels().catch(() => [])
    const majors = [CHROMIUM_KERNEL, ...options.filter(({ milestone }) => !isFirefoxKernel(milestone)).map(({ milestone }) => milestone)]
    const major = Math.min(...majors.map((milestone) => Number(milestone.slice(1))))
    const { proxy, release } = await downloadProxy(scope, input.proxy)
    try {
      return await scope.extensions.stageFromWebStore(input.url, { chromeVersion: `${major}.0.0.0`, proxy })
    } finally {
      release?.()
    }
  })),
  commitExtensions: os.browsers.commitExtensions.handler(({ context, input }) => business(() => context.workspace.active.extensions.commit(input.ids))),
  extensionCache: os.browsers.extensionCache.handler(({ context }) => context.workspace.active.extensions.cacheUsage()),
  checkPoolProxies: os.browsers.checkPoolProxies.handler(({ context, input }) => business(async () => {
    await requireOwner(context)
    const results = await context.workspace.active.proxyPool.check(input.ids)
    return results.map(({ id, check }) => ({
      id, ok: check.ok, ...(check.latencyMs !== undefined && { latencyMs: check.latencyMs }), ...(check.error && { error: check.error }),
    }))
  })),
  testPoolProxy: os.browsers.testPoolProxy.handler(({ context, input }) => business(async () => {
    await requireOwner(context)
    const { check, exit, quality } = await context.workspace.active.proxyPool.test(input)
    return {
      ok: check.ok,
      ...(check.latencyMs !== undefined && { latencyMs: check.latencyMs }),
      ...(check.error && { error: check.error }),
      ...(exit && { exit }),
      ...(quality && { quality }),
    }
  })),
  parsePoolImport: os.browsers.parsePoolImport.handler(({ context, input }) => business(async () =>
    context.workspace.active.proxyPool.parseImport(input.text, input.scheme))),
  poolCheckSettings: os.browsers.poolCheckSettings.handler(({ context, input }) => business(async () =>
    input.settings && Object.keys(input.settings).length ? context.workspace.active.proxyPool.updateSettings(input.settings) : context.workspace.active.proxyPool.settings())),
  fetchPoolSource: os.browsers.fetchPoolSource.handler(({ context, input }) => business(async () => {
    await requireOwner(context)
    return context.workspace.active.proxyPool.fetchSource(input.url, input.fetchVia)
  })),
  fetchSavedPoolSource: os.browsers.fetchSavedPoolSource.handler(({ context, input }) => business(async () => {
    await requireOwner(context)
    return context.workspace.active.proxyPool.fetchSavedSource(input.id, input.fetchVia)
  })),
  refreshPoolSources: os.browsers.refreshPoolSources.handler(({ context, input }) => business(async () => {
    const pool = context.workspace.active.proxyPool
    const results = []
    for (const id of input.ids) results.push(await pool.refreshSource(id))
    return results
  })),
  proxyCore: os.browsers.proxyCore.handler(({ context }) => context.proxyCore.state()),
  installProxyCore: os.browsers.installProxyCore.handler(({ context }) => business(async () => {
    await context.proxyCore.executable()
  })),
  clearExtensionCache: os.browsers.clearExtensionCache.handler(({ context }) => business(() => context.workspace.active.extensions.clean())),
  activity: os.browsers.activity.handler(({ context, signal }) => context.workspace.active.fingerprintBrowsers.watch(signal)),
  mirrorAvailable: os.browsers.mirrorAvailable.handler(async ({ context }) => context.workspace.local || Boolean(await context.account.owner())),
  mirrorPreview: os.browsers.mirrorPreview.handler(async function* ({ context, input, signal }) {
    const mirror = await requireMirror(context)
    yield* mirror.watch(input.id, input.pageId, signal, true)
  }),
  mirrorWatch: os.browsers.mirrorWatch.handler(async function* ({ context, input, signal }) {
    const mirror = await requireMirror(context)
    yield* mirror.watch(input.id, input.pageId, signal)
  }),
  mirrorFrameAck: os.browsers.mirrorFrameAck.handler(async ({ context, input }) => {
    const mirror = await requireMirror(context)
    mirror.ack(input.sessionId, input.seq, input.painted)
  }),
  mirrorTakeover: os.browsers.mirrorTakeover.handler(async ({ context, input }) => {
    const mirror = await requireMirror(context)
    return { takeoverId: mirror.takeover(input.sessionId) }
  }),
  mirrorCommand: os.browsers.mirrorCommand.handler(async ({ context, input }) => {
    const mirror = await requireMirror(context)
    return { ok: await mirror.command(input) }
  }),
  mirrorRelease: os.browsers.mirrorRelease.handler(async ({ context, input }) => {
    const mirror = await requireMirror(context)
    await mirror.release(input.takeoverId)
  }),
  leaseChanges: os.browsers.leaseChanges.handler(async function* ({ context, input, signal }) {
    if (!context.workspace.local) yield* context.devices.leaseChanges.watch(input.ids, signal)
  }),
  kernel: os.browsers.kernel.handler(async function* ({ context, signal }) {
    yield* context.kernel.watch(signal)
  }),
  localKernel: os.browsers.localKernel.handler(({ context, input }) => business(async () => {
    await requireOwner(context)
    return context.kernel.localKernel(input)
  })),
  kernelOverview: os.browsers.kernelOverview.handler(({ context }) => business(() => context.kernel.overview())),
  kernelCommand: os.browsers.kernelCommand.handler(({ context, input }) => business(async () => {
    const kernel = context.kernel
    switch (input.action) {
      case 'install': return kernel.startInstall(input.milestone)
      case 'update': return kernel.startUpdate(input.milestone)
      case 'unregisterLocal':
      case 'usePublished':
        await requireOwner(context)
        return kernel.manageRegisteredFirefox(input.milestone, input.action)
      case 'unregisterFile':
        await requireOwner(context)
        return kernel.unregisterFile(input.milestone)
      case 'reinstall': return kernel.reinstall(input.milestone)
      case 'remove': return kernel.remove(input.milestone)
      case 'cancel': return kernel.cancel(input.milestone)
      case 'check': return kernel.check()
      case 'clean': return kernel.clean()
      case 'reveal': return context.reveal(await kernel.location(input.milestone))
      case 'widevine':
        await requireOwner(context)
        return kernel.setWidevine(input.mode, input.directory)
      case 'autoUpdate': return kernel.setAutoUpdate(input.enabled)
    }
  })),
  kernelConfigs: os.browsers.kernelConfigs.handler(({ context }) => business(async () => {
    await requireOwner(context)
    return context.workspace.active.browsers.fingerprintsByKernel()
  })),
  // 页面取消（signal）时只是不再等，下载在后台继续。
  prepareKernel: os.browsers.prepareKernel.handler(({ context, input, signal }) => business(async () => {
    await context.kernel.executable(input?.milestone, signal ? { signal } : {})
  })),
})
