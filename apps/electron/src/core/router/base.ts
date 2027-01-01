import type { FileImports } from '../agent/files'
import type { DataViews } from '../agent/data-views'
import type { DatasetRegistry } from '../agent/dataset-registry'
import type { ProviderDirectory } from '../ai/provider-directory'
import { implement, type Implementer } from '@orpc/server'
import { coreContract, type CoreContract } from '@solipaw/api/desktop'
import type { CoreConfig } from '../../shared/core-protocol'
import type { AccountService } from '../account/account'
import type { ChatBrowsers } from '../browsers/chat-browsers'
import type { BrowserKernel } from '../browsers/browser-kernel'
import type { BrowserDevices } from '../browsers/devices'
import type { ProxyCore } from '../browsers/proxy-core'
import type { BrowserMirror } from '../browsers/mirror'
import type { Workspace } from '../workspace/workspace'
import type { KeyValueRepository, SecretRepository } from '../storage/repositories'
import type { ConfigConflicts } from '../sync/config-conflicts'
import type { ModelProviders } from '../ai/providers'
import type { ChatRuns } from '../ai/chat-runs'
import type { AgentPlugins } from '../agent/plugins'
import type { ExternalSessions } from '../agent/external'
import type { Workflows } from '../agent/workflows'

export interface CoreServices {
  providerDirectory: ProviderDirectory
  models: ModelProviders
  chatRuns: ChatRuns
  datasets: DatasetRegistry
  files: FileImports
  dataViews: DataViews
  chatBrowsers: ChatBrowsers
  plugins: AgentPlugins
  external: ExternalSessions
  workflows: Workflows
  portSignal?: AbortSignal
  workspace: Workspace
  signOut(): Promise<void>
  keyValues: KeyValueRepository
  fingerprintBrowsers: { restrictForUpdate(blocked: boolean): void }
  config: CoreConfig
  secrets: SecretRepository
  account: AccountService
  devices: BrowserDevices
  browserMirror: BrowserMirror
  proxyCore: ProxyCore
  kernel: BrowserKernel
  conflicts: ConfigConflicts
  reveal(path: string): void
}

export const os: Implementer<CoreContract, CoreServices, CoreServices> = implement(coreContract).$context<CoreServices>()
