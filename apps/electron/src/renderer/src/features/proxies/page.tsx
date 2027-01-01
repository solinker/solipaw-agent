import type { ProxySetupRequest } from '../_components/proxy-setup'
import { ProxyPoolManager } from './_components/proxy-pool-manager'

export function ProxiesPage({ setup = null }: { setup?: ProxySetupRequest | null }) {
  return <ProxyPoolManager setup={setup} />
}
