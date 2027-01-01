import { FileImports } from './agent/files'
import { dataPluginId } from '@solipaw/api/desktop'
import { dataChat } from './agent/data'
import { DataViews } from './agent/data-views'
import { DatasetRegistry } from './agent/dataset-registry'
import { OpenRouterAuth } from './ai/openrouter-auth'
import { ProviderDirectory } from './ai/provider-directory'
import { BrowserTasks } from './agent/browser-task'
import { browserToolPermission, browserManifest } from '@solipaw/browser-use'
import { browserChat } from './agent/browser'
import type { AgentPlugins } from './agent/plugins'
import { AgentHost } from './agent/host'
import { ExternalSessions } from './agent/external'
import { Workflows } from './agent/workflows'
import { modelScope } from './ai/scope'
import { ORPCError } from '@orpc/server'
import { RPCHandler } from '@orpc/server/message-port'
import { onMessagePortClose, type SupportedMessagePort } from '@orpc/client/message-port'
import path from 'node:path'
import type { BrowserKernelState } from '@solipaw/api/desktop'
import { CHROMIUM_KERNEL, startPageInfo, startPageUrl, type FingerprintGpu, type KernelFamily } from '@solipaw/contracts'
import { FileLeaseCache, getLaunchTicket } from '@solipaw/engine'
import type { CoreConfig } from '../shared/core-protocol'
import { migrateChatPluginIds } from './ai/conversations'
import { ChatRuns } from './ai/chat-runs'
import { ModelProviders } from './ai/providers'
import { AccountService } from './account/account'
import { DeviceIdentityStore } from './account/session/device-identity'
import { BROWSER_KERNEL_UPDATE_INTERVAL, BrowserKernel } from './browsers/browser-kernel'
import { BrowserSettingsStore, accountKeyOf, identityKeyOf } from './browsers/browser-settings-store'
import { ChatBrowsers } from './browsers/chat-browsers'
import { BrowserDevices } from './browsers/devices'
import { FingerprintBrowsers } from './browsers/fingerprint-browsers'
import { launchKeyClient } from './browsers/launch-key'
import { FingerprintLauncher } from './browsers/fingerprint-launch'
import { BrowserMirror } from './browsers/mirror'
import { EXTENSION_CACHE_TTL, ExtensionStore, serverExtensions } from './browsers/extension-store'
import { ProxyBridges } from './browsers/proxy-bridge'
import { ProxyCore } from './browsers/proxy-core'
import { ProxyPool, serverProxyPool } from './browsers/proxy-pool'
import { ConfigLeases, serverConfigLeases } from './browsers/config-leases'
import { ConfigSnapshots, serverConfigSnapshots } from './browsers/config-snapshots'
import { serverFingerprintLibrary } from './browsers/fingerprint-library'
import type { WidevineSetting } from './browsers/widevine'
import { StorageSpace } from './storage-space/service'
import { openLocalDatabase } from './storage/db/database'
import { fingerprintCache, KeyValueRepository, SecretRepository } from './storage/repositories'
import { SecretBox } from './storage/secret-box'
import { coreRouter } from './router'
import type { CoreServices } from './router/base'
import { ServerApi } from './sync/server-api'
import type { FetchLike } from './sync/server-client'
import { ConfigConflicts } from './sync/config-conflicts'
import { localEditorCatalog } from './workspace/editor-catalog'
import { LocalRecords } from './workspace/records'
import { LocalProfiles } from './workspace/profiles'
import { LocalProxies } from './workspace/proxies'
import { LocalExtensions } from './workspace/extensions'
import { Workspace } from './workspace/workspace'
import { ConfigSyncHistory } from './sync/config-sync-history'

const LOCAL_KERNELS_KEY = 'browserKernel.development'
const WIDEVINE_KEY = 'browserKernel.widevine'
const KERNEL_AUTO_UPDATE_KEY = 'browserKernel.autoUpdate'
const POOL_CHECK_SETTINGS_KEY = 'proxyPool.checkSettings'

export interface CoreHostPorts {
  notify(title: string, body: string): void
  revealPath(path: string): void
  openExternal(url: string): void
  fetch: FetchLike
  log(level: 'info' | 'warn' | 'error', event: string, detail?: string): void
  kernelState?(state: BrowserKernelState): void
  pickKernelFile?(family: KernelFamily): Promise<string | null>
  onActivity?(blocked: boolean, count: number): void
}

export function createCore(config: CoreConfig, host: CoreHostPorts) {
  const { db, rebuilt } = openLocalDatabase(path.join(config.dataDirectory, 'core'))
  if (rebuilt) host.log('info', 'database.browser_state_imported')
  const keyValues = new KeyValueRepository(db)
  migrateChatPluginIds(db, keyValues)
  const secretBox = config.localKey ? SecretBox.fromBase64(config.localKey) : null
  const providerDirectory = new ProviderDirectory(keyValues, config.serverOrigin, config.version, host.fetch)
  const openRouter = new OpenRouterAuth(url => host.openExternal(url))
  const models = new ModelProviders(db, secretBox, () => providerDirectory.current().catalog, openRouter)
  const secrets = new SecretRepository(db, secretBox)
  const localSecrets = new SecretRepository(db, secretBox, Date.now, 'localBrowser')
  const deviceIdentity = new DeviceIdentityStore(config.dataDirectory)
  const account = new AccountService({
    origin: config.serverOrigin,
    dataDirectory: config.dataDirectory,
    device: deviceIdentity,
    fetch: host.fetch,
    openExternal: host.openExternal,
    log: host.log,
    onOwnerChange(owner) {
      workspace.setUser(owner)
    },
    onSession(session) {
      if (session) {
        prepareKernel()
        if (!workspace.local) ensureDevice()
      }
    },
  })
  const server = new ServerApi(account)
  const devices = new BrowserDevices({
    config, keyValues, server, identity: deviceIdentity, owner: () => account.owner(),
    token: () => account.accessToken(), fetch: host.fetch, log: host.log,
  })
  const kernel = new BrowserKernel(config.dataDirectory, {
    resolve: async (milestone, platform) => {
      if (!await account.owner()) throw new Error('请登录后下载内核，或选择已安装的本机内核')
      return server.call((client, options) => client.kernels.resolve({ milestone, platform }, options))
    },
    list: async () => await account.owner() ? server.call((client, options) => client.kernels.list(undefined, options)) : [],
    gpus: async () => {
      if (!await account.owner()) return keyValues.get<FingerprintGpu[]>('browserKernel.gpus') ?? []
      const entries = await server.call((client, options) => client.kernels.gpus(undefined, options))
      keyValues.set('browserKernel.gpus', entries)
      return entries
    },
    fetch: host.fetch,
    log: host.log,
  }, {
    ...(config.development && host.pickKernelFile && {
      local: {
        pick: host.pickKernelFile,
        get: () => keyValues.get<Record<string, string>>(LOCAL_KERNELS_KEY) ?? {},
        set: (entries) => keyValues.set(LOCAL_KERNELS_KEY, entries),
      },
    }),
    widevine: {
      get: () => keyValues.get<WidevineSetting>(WIDEVINE_KEY) ?? { mode: 'off' },
      set: (value) => keyValues.set(WIDEVINE_KEY, value),
    },
    autoUpdate: {
      get: () => keyValues.get<boolean>(KERNEL_AUTO_UPDATE_KEY) ?? true,
      set: (enabled) => keyValues.set(KERNEL_AUTO_UPDATE_KEY, enabled),
    },
  })
  const proxyCore = new ProxyCore(config.dataDirectory, host.fetch, host.log)
  const proxyBridges = new ProxyBridges(() => proxyCore.executable(), path.join(config.dataDirectory, 'proxy-bridges'), {
    log: (event, detail) => host.log('warn', event, detail),
  })
  void proxyBridges.clean()
  const poolConfig = {
    bridges: proxyBridges,
    settings: {
      get: () => keyValues.get<unknown>(POOL_CHECK_SETTINGS_KEY),
      set: (value: unknown) => keyValues.set(POOL_CHECK_SETTINGS_KEY, value),
    },
  }
  const proxyPool = new ProxyPool(serverProxyPool(server), undefined, undefined, poolConfig)
  const history = new ConfigSyncHistory(keyValues)
  const browsers = new BrowserSettingsStore(config.dataDirectory, secrets, kernel, serverFingerprintLibrary(server), fingerprintCache(keyValues), proxyPool, history)
  const configLeases = new ConfigLeases({
    port: serverConfigLeases(server),
    deviceId: (refresh) => devices.ensure(refresh),
    log: host.log,
  })
  const conflicts = new ConfigConflicts(keyValues, () => browsers.fingerprintNames())
  const configSnapshots = new ConfigSnapshots({
    conflicts, history, port: serverConfigSnapshots(server),
    deviceId: () => devices.ensure().catch(() => null),
    log: host.log,
    notify: host.notify,
  })
  const localDirectory = path.join(config.dataDirectory, 'local')
  const records = new LocalRecords(db, keyValues, localSecrets)
  const localProfiles = new LocalProfiles(records)
  const localProxies = new LocalProxies(records)
  const localExtensions = new LocalExtensions(records, path.join(localDirectory, 'packages'))
  const localPool = new ProxyPool(localProxies, undefined, undefined, poolConfig)
  const localSettings = new BrowserSettingsStore(
    localDirectory, localSecrets, kernel, localProfiles, null, localPool, null, localEditorCatalog
  )

  const requestLaunchKey = launchKeyClient(config.serverOrigin, !!config.development, host.fetch)
  const launchTicketCache = new FileLeaseCache(path.join(config.dataDirectory, 'launch-tickets'))
  const activeCount = (): number => cloud.fingerprintBrowsers.activeCount() + local.fingerprintBrowsers.activeCount() + chatBrowsers.activeCount()
  function resources(localOnly: boolean, settings: BrowserSettingsStore, pool: ProxyPool, extensions: ExtensionStore) {
    const owner = localOnly ? async () => 'local' : () => account.owner()
    const launcher = new FingerprintLauncher({
      localOnly, settings, kernel, leases: configLeases, snapshots: configSnapshots, extensions,
      notify: host.notify,
      attestation: {
        enabled: async () => !localOnly || Boolean(await account.owner()),
        requestLaunchKey: async input => requestLaunchKey(input, await account.owner() ? await account.accessToken() : undefined),
        hostId: async () => (await deviceIdentity.read()).machineHash ?? '',
        requestTicket: (input) => getLaunchTicket(
          input,
          (request) => server.call((client, options) => client.browserLaunch.ticket(request, options)).then((result) => result.ticket),
          launchTicketCache
        ),
      },
    })
    const fingerprintBrowsers = new FingerprintBrowsers(
      settings, launcher, owner,
      localOnly ? undefined : (profile) => startPageUrl(config.serverOrigin, startPageInfo(profile, CHROMIUM_KERNEL, Date.now())),
      blocked => host.onActivity?.(blocked, activeCount())
    )
    const storage = new StorageSpace({
      dataDirectory: config.dataDirectory, logsDirectory: config.logsDirectory,
      profilesRoot: localOnly ? path.join(localDirectory, 'profiles') : undefined,
      owner, accountKey: accountKeyOf, identityKey: identityKeyOf,
      configs: () => settings.fingerprintNames(), kernel, extensions, activeBrowsers: activeCount,
      log: host.log,
    })
    return { browsers: settings, fingerprintBrowsers, storage, extensions, proxyPool: pool, launcher }
  }
  const cloud = resources(false, browsers, proxyPool, new ExtensionStore(config.dataDirectory, serverExtensions(server), host.log))
  const local = resources(true, localSettings, localPool, new ExtensionStore(localDirectory, localExtensions, host.log))
  const chatBrowsers = new ChatBrowsers(path.join(config.dataDirectory, 'chat-browsers'), keyValues,
    new SecretRepository(db, secretBox, Date.now, 'chatBrowser'), blocked => host.onActivity?.(blocked, activeCount()), local.launcher)
  local.fingerprintBrowsers.setMirrorOwner('local')
  const workspace = new Workspace(server, records, { cloud, local }, localProfiles, localProxies, localExtensions, () => {
    chatRuns.stopAll()
    void chatBrowsers.reset()
    external.reset()
    workflows.reset()
    browserMirror.reset()
    devices.stop()
    if (!workspace.local) ensureDevice()
  })
  const browserMirror: BrowserMirror = new BrowserMirror({ context: id => workspace.active.fingerprintBrowsers.mirrorContext(id) })
  const browserTasks: BrowserTasks = new BrowserTasks(() => workspace.active.fingerprintBrowsers, browserMirror, {
    allowed: (scope, tool) => plugins.allowed(scope, browserManifest.id, browserToolPermission(tool)),
    record: (...args) => workflows.record(...args),
  }, chatBrowsers)
  const dataViews = new DataViews()
  const datasets = new DatasetRegistry(
    (scope, id, permission) => plugins.allowed(scope, id, permission),
    datasetId => dataViews.invalidate(datasetId),
  )
  const files = new FileImports(datasets)
  const builtIns = [
    browserChat(browserTasks, datasets.register(browserManifest.id, 'read')),
    dataChat(datasets, dataViews, () => plugins),
    files.plugin,
  ]
  const agentHost = new AgentHost(keyValues, builtIns, (scope, id) => {
    chatRuns.revoke(scope, id)
    datasets.revoke(scope, id)
    if (id === dataPluginId) dataViews.clear(scope)
    if (id === browserManifest.id) {
      external.reset()
      workflows.reset()
    }
  })
  const plugins: AgentPlugins = agentHost.catalog
  const chatRuns = new ChatRuns(agentHost, (scope, thread) => {
    if (scope === undefined) files.reset()
    datasets.clear(scope, thread)
  })
  const workflows = new Workflows(keyValues, browserTasks, () => modelScope(services), host.notify)
  const external = new ExternalSessions(browserTasks)
  const fingerprintBrowsers = {
    restrictForUpdate(blocked: boolean) {
      chatBrowsers.restrictForUpdate(blocked)
      local.fingerprintBrowsers.restrictForUpdate(blocked)
      cloud.fingerprintBrowsers.restrictForUpdate(blocked)
    },
  }
  fingerprintBrowsers.restrictForUpdate(config.updateBlocked ?? false)
  const extensionCleanup = setTimeout(() => {
    for (const space of [cloud, local]) void space.extensions.clean({ unusedFor: EXTENSION_CACHE_TTL })
      .catch((error: unknown) => host.log('warn', 'extension.clean_failed', String(error)))
  }, 60_000)
  extensionCleanup.unref()
  const kernelWatch = new AbortController()
  if (host.kernelState) {
    const forward = host.kernelState
    void (async () => {
      for await (const state of kernel.watch(kernelWatch.signal)) forward(state)
    })().catch((error: unknown) => host.log('warn', 'browser_kernel.watch_failed', String(error)))
  }

  let kernelPrepared = false
  function prepareKernel() {
    if (kernelPrepared) return
    kernelPrepared = true
    void kernel.background()
  }
  function ensureDevice() {
    void devices.ensure().catch((error: unknown) => host.log('warn', 'device.register_failed', String(error)))
  }
  const signedIn = async () => (await account.state()).status === 'signedIn'
  const kernelTimer = setInterval(() => {
    void signedIn().then(async (yes) => {
      if (yes) await kernel.background()
    }).catch((error: unknown) => host.log('warn', 'browser_kernel.check_failed', String(error)))
  }, BROWSER_KERNEL_UPDATE_INTERVAL)
  kernelTimer.unref()
  localPool.startAuto({
    signedIn: async () => workspace.local,
    log: message => host.log('warn', 'proxy_pool.local_check_failed', message),
  })
  proxyPool.startAuto({
    signedIn: async () => !workspace.local && await signedIn(),
    log: (message) => host.log('warn', 'proxy_pool.auto_check_failed', message),
  })
  void account.restore().catch((error: unknown) => host.log('warn', 'session.restore_failed', String(error)))

  void providerDirectory.refresh()
  const catalogTimer = setInterval(() => void providerDirectory.refresh(), 6 * 60 * 60 * 1000)
  catalogTimer.unref()
  const services: CoreServices = {
    providerDirectory,
    config, account, devices, workspace, signOut, models, chatRuns, keyValues, fingerprintBrowsers, browserMirror,
    plugins, workflows, external, chatBrowsers, datasets, dataViews, files,
    proxyCore, kernel, conflicts, secrets, reveal: host.revealPath,
  }
  const handler = new RPCHandler(coreRouter, {
    clientInterceptors: [
      async ({ next, path }) => {
        try {
          return await next()
        } catch (error) {
          // AI requests can contain credentials or private messages, including inside validation issues.
          if (['models', 'chat', 'external', 'workflows', 'plugins'].includes(path[0])) {
            host.log('warn', 'rpc.failed', path.join('.'))
            throw error
          }
          const issues = error instanceof ORPCError ? (error.data as { issues?: unknown } | undefined)?.issues : undefined
          host.log('error', 'rpc.failed', JSON.stringify({
            path: path.join('.'),
            message: error instanceof Error ? error.message : String(error),
            ...(issues ? { issues } : {}),
          }))
          throw error
        }
      },
    ],
  })

  async function closeCloudBrowsers() {
    browserMirror.reset()
    await cloud.fingerprintBrowsers.closeAll()
    await configSnapshots.flush()
    await configLeases.releaseAll()
    devices.stop()
  }

  async function signOut() {
    await closeCloudBrowsers()
    await account.signOut()
    await workspace.select('local')
  }

  return {
    services,
    connect(port: SupportedMessagePort & { start?: () => void }) {
      const mirror = browserMirror.connection()
      const lifetime = new AbortController()
      onMessagePortClose(port, () => {
        lifetime.abort()
        mirror.close()
      })
      handler.upgrade(port, { context: { ...services, browserMirror: mirror, portSignal: lifetime.signal } })
      port.start?.()
    },
    wake() {
      account.wake()
      void providerDirectory.refresh()
      if (!workspace.local) ensureDevice()
    },
    receiveDesktopCallback(url: string) {
      return account.receiveDesktopCallback(url)
    },
    signOut,
    async close() {
      chatRuns.stopAll()
      workflows.close()
      external.reset()
      openRouter.close()
      providerDirectory.close()
      clearInterval(catalogTimer)
      clearInterval(kernelTimer)
      clearTimeout(extensionCleanup)
      proxyPool.stopAuto()
      kernelWatch.abort()
      localPool.stopAuto()
      await Promise.all([closeCloudBrowsers(), local.fingerprintBrowsers.closeAll(), chatBrowsers.reset()])
      await proxyBridges.stopAll()
      account.dispose()
      db.$client.close()
    },
  }
}

export type Core = ReturnType<typeof createCore>
