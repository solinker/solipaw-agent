import { eventIterator, oc } from '@orpc/contract'
import { z } from 'zod'
import { fingerprintsContract as profiles } from '../server/fingerprints.js'
import { fingerprintLabelsContract } from '../server/fingerprint-labels.js'
import { fingerprintLeasesContract } from '../server/fingerprint-leases.js'
import { proxyPoolContract as proxies } from '../server/proxy-pool.js'
import { fingerprintExtensionsContract as extensions } from '../server/fingerprint-extensions.js'

// 只向桌面工作台提供实际使用的数据操作。凭据、上传下载、签票等始终由 Core 持有。
const location = z.enum(['local', 'cloud'])
export const workspaceContract = {
  location: oc.output(location),
  changes: oc.output(eventIterator(location)),
  select: oc.input(z.strictObject({ location })).output(z.void()),
  signOut: oc.output(z.void()),
  fingerprints: {
    options: profiles.options,
    capacity: profiles.capacity,
    syncDefaults: profiles.syncDefaults,
    setSyncDefaults: profiles.setSyncDefaults,
  },
  fingerprintLabels: fingerprintLabelsContract,
  fingerprintLeases: { list: fingerprintLeasesContract.list },
  fingerprintExtensions: { list: extensions.list, usage: extensions.usage, remove: extensions.remove },
  proxyPool: {
    list: proxies.list,
    save: proxies.save,
    remove: proxies.remove,
    move: proxies.move,
    chain: proxies.chain,
    import: proxies.import,
    sources: {
      list: proxies.sources.list,
      save: proxies.sources.save,
      remove: proxies.sources.remove,
      match: proxies.sources.match,
      apply: proxies.sources.apply,
    },
  },
}
