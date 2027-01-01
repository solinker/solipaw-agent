import { fingerprintStartupOf, fingerprintSyncOf, isFirefoxKernel, type FingerprintProfile } from '@solipaw/contracts'
import { describeFingerprintBrowser, type BrowserLaunch, type LaunchKeyProvider } from '@solipaw/engine'
import type { BrowserKernelPort, BrowserSettingsStore } from './browser-settings-store'
import type { ConfigLeases } from './config-leases'
import type { ConfigSnapshots } from './config-snapshots'
import type { ExtensionStore } from './extension-store'

export interface LaunchAttestation {
  requestLaunchKey: LaunchKeyProvider
  enabled?(): Promise<boolean>
  hostId(): Promise<string>
  requestTicket(input: { payloadStr: string; psha: string; profileId: string; hostId: string }): Promise<string>
}

export class FingerprintLauncher {
  constructor(private readonly options: {
    settings: BrowserSettingsStore
    localOnly?: boolean
    kernel: BrowserKernelPort
    attestation: LaunchAttestation
    leases: ConfigLeases
    snapshots: ConfigSnapshots
    extensions: ExtensionStore
    notify(title: string, body: string): void
  }) {}

  async resolve(owner: string, profile: FingerprintProfile): Promise<Extract<BrowserLaunch, { kind: 'builtin' }>> {
    const { settings, kernel, attestation, leases, snapshots, extensions, notify } = this.options
    if (this.options.localOnly && await kernel.unregistered(profile.kernel))
      throw new Error('当前配置尚未安装浏览器内核，请在设置中安装对应版本后再启动')
    const releaseLease = this.options.localOnly ? undefined : await leases.acquire(profile.id)
    let releaseProxy: (() => void) | undefined
    const release = () => {
      try {
        releaseProxy?.()
      } finally {
        releaseLease?.()
      }
    }
    try {
      const { release: proxy, ...environment } = await settings.resolve(owner, profile)
      releaseProxy = proxy
      const firefox = isFirefoxKernel(profile.kernel)
      if (firefox && profile.extensions?.length) throw new Error('Firefox 不支持加载 Chromium 扩展')
      const executablePath = await kernel.executable(profile.kernel)
      const dirs = profile.extensions?.length ? await extensions.ensure(profile.extensions.map(({ id }) => id)) : []
      const gpus = firefox ? undefined : await kernel.gpusFor(environment.fingerprint)
      const startup = fingerprintStartupOf(profile)
      const items = this.options.localOnly ? [] : fingerprintSyncOf(profile)
      const sign = !attestation.enabled || await attestation.enabled()
      return {
        kind: 'builtin',
        executablePath,
        ...environment,
        ...(!firefox && kernel.widevinePath && { resolveWidevine: kernel.widevinePath.bind(kernel) }),
        ...(gpus && { gpus }),
        ...(profile.launchArgs?.length && { launchArgs: profile.launchArgs }),
        ...(dirs.length && { extensions: dirs }),
        hostId: await attestation.hostId(),
        requestLaunchKey: attestation.requestLaunchKey,
        ...(sign && { requestTicket: attestation.requestTicket }),
        ...(startup.mode === 'restore' && {
          restoreSession: true,
          ...(firefox && startup.firefoxRestoreOnDemand && { firefoxRestoreOnDemand: true }),
        }),
        ...(items.length && {
          prepareSync: async () => {
            const { chromiumVersion } = await describeFingerprintBrowser(executablePath)
            const { noteCookies, ...session } = await snapshots.prepare(profile.id, environment.userDataDir, items, chromiumVersion)
            return items.includes('cookies') ? { ...session, noteCookies } : session
          },
        }),
        onReady: async (skippedRestore) => {
          if (skippedRestore) notify('已更新 Cookie', '当前内核无法在更新 Cookie 后恢复标签页，本次已跳过自动恢复。')
        },
        onClosed: release,
      }
    } catch (error) {
      release()
      throw error
    }
  }
}
