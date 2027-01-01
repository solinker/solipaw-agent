import { after } from 'next/server'
import * as devices from '../business/devices'
import { fingerprintCapacity } from '../business/fingerprint-quotas'
import * as fingerprints from '../business/fingerprints'
import * as fingerprintLabels from '../business/fingerprint-labels'
import * as fingerprintLeases from '../business/fingerprint-leases'
import * as fingerprintSnapshots from '../business/fingerprint-snapshots'
import * as fingerprintExtensions from '../business/fingerprint-extensions'
import * as proxyPool from '../business/proxy-pool'
import { signLaunchTicket } from '../launch-attestation'
import { listBrowserKernels, resolveBrowserKernel } from '../browser-kernels'
import { listFingerprintGpus } from '../fingerprint-gpus'
import type { Owner } from '../business/db'
import { authed, pub } from './base'
import { sessionRouter } from './session'


/** Runs `work` once the response is sent (Next.js `after`), or right away outside a request scope. */
const defer = (work: () => Promise<unknown>) => {
  try {
    after(work)
  } catch {
    void work()
  }
}
/** The request replaced or released browser data snapshots: delete their old objects after the response. */
const releasingSnapshots = async <T>(owner: Owner, result: Promise<T>) => {
  const value = await result
  fingerprintSnapshots.releaseAccountSnapshotObjects(owner, defer)
  return value
}

/** Implementation of `serverContract` (packages/api) for the Electron Core. Services check ownership. */
export const serverRouter = pub.router({
  session: sessionRouter,
  devices: {
    register: authed.devices.register.handler(({ input, context }) => devices.registerDevice(context.owner, input)),
    list: authed.devices.list.handler(({ context }) => devices.listDevices(context.owner)),
    rename: authed.devices.rename.handler(({ input, context }) => devices.renameDevice(context.owner, input)),
    remove: authed.devices.remove.handler(({ input, context }) => devices.removeDevice(context.owner, input)),
  },
  kernels: {
    list: authed.kernels.list.handler(({ context }) => listBrowserKernels(context.payload)),
    resolve: authed.kernels.resolve.handler(({ context, input }) => resolveBrowserKernel(context.payload, input.milestone, input.platform)),
    gpus: authed.kernels.gpus.handler(({ context }) => listFingerprintGpus(context.payload)),
  },
  browserLaunch: {
    ticket: authed.browserLaunch.ticket.handler(({ input }) => signLaunchTicket(input)),
  },
  fingerprints: {
    syncDefaults: authed.fingerprints.syncDefaults.handler(({ context }) => fingerprints.syncDefaults(context.owner)),
    setSyncDefaults: authed.fingerprints.setSyncDefaults.handler(({ input, context }) => fingerprints.setSyncDefaults(context.owner, input)),
    capacity: authed.fingerprints.capacity.handler(({ context }) => fingerprintCapacity(context.owner)),
    search: authed.fingerprints.search.handler(({ input, context }) => fingerprints.searchFingerprints(context.owner, input)),
    list: authed.fingerprints.list.handler(({ input, context }) => fingerprints.listFingerprints(context.owner, input)),
    options: authed.fingerprints.options.handler(({ context }) => fingerprints.fingerprintOptions(context.owner)),
    get: authed.fingerprints.get.handler(({ input, context }) => fingerprints.getFingerprints(context.owner, input)),
    save: authed.fingerprints.save.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return fingerprints.saveFingerprint(context.owner, input, context.payload.secret)
    }),
    remove: authed.fingerprints.remove.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return releasingSnapshots(context.owner, fingerprints.removeFingerprint(context.owner, input))
    }),
    markOpened: authed.fingerprints.markOpened.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return fingerprints.markFingerprintOpened(context.owner, input)
    }),
    proxyPassword: authed.fingerprints.proxyPassword.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return fingerprints.fingerprintProxyPassword(context.owner, input, context.payload.secret)
    }),
    recordExit: authed.fingerprints.recordExit.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return fingerprints.recordProxyExit(context.owner, input)
    }),
  },
  fingerprintLabels: {
    list: authed.fingerprintLabels.list.handler(({ context }) => fingerprintLabels.listFingerprintLabels(context.owner)),
    save: authed.fingerprintLabels.save.handler(({ input, context }) => fingerprintLabels.saveFingerprintLabel(context.owner, input)),
    remove: authed.fingerprintLabels.remove.handler(({ input, context }) => fingerprintLabels.removeFingerprintLabel(context.owner, input)),
    annotations: authed.fingerprintLabels.annotations.handler(({ input, context }) =>
      fingerprintLabels.fingerprintAnnotations(context.owner, input)),
    annotate: authed.fingerprintLabels.annotate.handler(({ input, context }) =>
      fingerprintLabels.annotateFingerprints(context.owner, input)),
  },
  fingerprintLeases: {
    acquire: authed.fingerprintLeases.acquire.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return fingerprintLeases.acquireFingerprintLease(context.owner, input)
    }),
    release: authed.fingerprintLeases.release.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return fingerprintLeases.releaseFingerprintLease(context.owner, input)
    }),
    list: authed.fingerprintLeases.list.handler(({ input, context }) => fingerprintLeases.listFingerprintLeases(context.owner, input)),
  },
  fingerprintSnapshots: {
    clear: authed.fingerprintSnapshots.clear.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return releasingSnapshots(context.owner, fingerprintSnapshots.clearFingerprintSnapshot(context.owner, input))
    }),
    open: authed.fingerprintSnapshots.open.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return fingerprintSnapshots.openFingerprintSnapshot(context.owner, input, context.payload.secret)
    }),
    download: authed.fingerprintSnapshots.download.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return fingerprintSnapshots.downloadFingerprintSnapshot(context.owner, input)
    }),
    upload: authed.fingerprintSnapshots.upload.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return releasingSnapshots(context.owner, fingerprintSnapshots.uploadFingerprintSnapshot(context.owner, input))
    }),
  },
  proxyPool: {
    search: authed.proxyPool.search.handler(({ input, context }) => proxyPool.searchPoolProxies(context.owner, input)),
    patch: authed.proxyPool.patch.handler(({ input, context }) => proxyPool.savePoolProxy(context.owner, { patch: input }, context.payload.secret)),
    list: authed.proxyPool.list.handler(({ context }) => proxyPool.listPoolProxies(context.owner)),
    save: authed.proxyPool.save.handler(({ input, context }) => proxyPool.savePoolProxy(context.owner, input, context.payload.secret)),
    import: authed.proxyPool.import.handler(({ input, context }) =>
      proxyPool.importPoolProxies(context.owner, input, context.payload.secret)),
    move: authed.proxyPool.move.handler(({ input, context }) => proxyPool.movePoolProxies(context.owner, input)),
    chain: authed.proxyPool.chain.handler(({ input, context }) => proxyPool.chainPoolProxies(context.owner, input)),
    remove: authed.proxyPool.remove.handler(({ input, context }) => proxyPool.removePoolProxies(context.owner, input)),
    secrets: authed.proxyPool.secrets.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return proxyPool.poolProxySecrets(context.owner, input, context.payload.secret)
    }),
    recordChecks: authed.proxyPool.recordChecks.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return proxyPool.recordPoolChecks(context.owner, input)
    }),
    sources: {
      list: authed.proxyPool.sources.list.handler(({ context }) => proxyPool.listPoolSources(context.owner)),
      save: authed.proxyPool.sources.save.handler(({ input, context }) =>
        proxyPool.savePoolSource(context.owner, input, context.payload.secret)),
      remove: authed.proxyPool.sources.remove.handler(({ input, context }) => proxyPool.removePoolSource(context.owner, input)),
      secret: authed.proxyPool.sources.secret.handler(({ input, context }) => {
        fingerprints.requireDesktop(context.request)
        return proxyPool.poolSourceSecret(context.owner, input, context.payload.secret)
      }),
      sync: authed.proxyPool.sources.sync.handler(({ input, context }) => {
        fingerprints.requireDesktop(context.request)
        return proxyPool.syncPoolSource(context.owner, input, context.payload.secret)
      }),
      match: authed.proxyPool.sources.match.handler(({ input, context }) =>
        proxyPool.matchPoolSource(context.owner, input)),
      apply: authed.proxyPool.sources.apply.handler(({ input, context }) =>
        proxyPool.applyPoolSource(context.owner, input, context.payload.secret)),
    },
  },
  fingerprintExtensions: {
    get: authed.fingerprintExtensions.get.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return fingerprintExtensions.getFingerprintExtensions(context.owner, input)
    }),
    // 列表和删除只动记录（删包走删除队列），页面直接调。
    list: authed.fingerprintExtensions.list.handler(({ context }) => fingerprintExtensions.listFingerprintExtensions(context.owner)),
    usage: authed.fingerprintExtensions.usage.handler(({ context }) => fingerprintExtensions.fingerprintExtensionUsage(context.owner)),
    remove: authed.fingerprintExtensions.remove.handler(({ input, context }) =>
      releasingSnapshots(context.owner, fingerprintExtensions.removeFingerprintExtensions(context.owner, input))),
    upload: authed.fingerprintExtensions.upload.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return releasingSnapshots(context.owner, fingerprintExtensions.uploadFingerprintExtension(context.owner, input))
    }),
    download: authed.fingerprintExtensions.download.handler(({ input, context }) => {
      fingerprints.requireDesktop(context.request)
      return fingerprintExtensions.downloadFingerprintExtension(context.owner, input)
    }),
  },
})
