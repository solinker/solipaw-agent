import { readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  compareReleaseVersions, desktopInstallerUrl, desktopPolicyPath, desktopPolicySchema, desktopReleaseTargets, desktopUpdateIdHeader,
  requiresDesktopUpdate, type DesktopPolicy,
} from '@solipaw/contracts/desktop-release'
import type { UpdateState } from '@solipaw/api/desktop/bridge'

export type UpdateDecision = { status: 'offline' | 'missing' | 'current' } | { status: 'update'; version: string }
export type Admission = NonNullable<UpdateState['gate']> | { status: 'allowed' }

export function decideUpdate(policy: DesktopPolicy, version: string, contract: number) {
  const { minimumVersion, offeredVersion } = policy
  const required = requiresDesktopUpdate(version, contract, policy)
  const admission: Admission = required ? { status: 'required', minimumVersion, offeredVersion } : { status: 'allowed' }
  const decision: UpdateDecision = !offeredVersion || (minimumVersion && compareReleaseVersions(offeredVersion, minimumVersion) < 0)
    ? { status: 'missing' }
    : compareReleaseVersions(offeredVersion, version) > 0
      ? { status: 'update', version: offeredVersion }
      : { status: required ? 'missing' : 'current' }
  return { admission, decision }
}

/** Only a fresh response authorizes installation. A cached policy can admit the installed binary offline. */
export function createUpdatePolicy(options: {
  server: URL
  directory: string
  platform: string
  arch: string
  version: string
  contract: number
  updateId: string
  fetch(url: string, init: RequestInit): Promise<Response>
  onAdmission(admission: Admission): void
  onCacheError(): void
}) {
  const file = path.join(options.directory, 'desktop-policy.json')
  const url = new URL(desktopPolicyPath, options.server)
  url.search = new URLSearchParams({ platform: options.platform, arch: options.arch }).toString()
  let last: DesktopPolicy | undefined
  let pending: Promise<UpdateDecision> | undefined
  let disposed = false
  async function read(): Promise<UpdateDecision> {
    let policy: DesktopPolicy
    try {
      const response = await options.fetch(url.href, {
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8_000),
        headers: { [desktopUpdateIdHeader]: options.updateId },
      })
      if (!response.ok) throw new Error('policy unavailable')
      policy = desktopPolicySchema.parse(await response.json())
    } catch {
      if (!last) {
        try {
          const cached = JSON.parse(await readFile(file, 'utf8'))
          if (cached.origin === options.server.origin) last = desktopPolicySchema.parse(cached.policy)
        } catch { /* A missing or invalid cache never grants access. */ }
      }
      if (!disposed) options.onAdmission(last ? decideUpdate(last, options.version, options.contract).admission : { status: 'unavailable' })
      return { status: 'offline' }
    }
    if (disposed) return { status: 'offline' }
    const { admission, decision } = decideUpdate(policy, options.version, options.contract)
    last = policy
    options.onAdmission(admission)
    try {
      await writeFile(file + '.tmp', JSON.stringify({ origin: options.server.origin, policy }), { mode: 0o600 })
      await rename(file + '.tmp', file)
    } catch { options.onCacheError() }
    return decision
  }
  return {
    refresh() {
      pending ??= read().finally(() => { pending = undefined })
      return pending
    },
    installerURL() {
      const target = desktopReleaseTargets.find(t => t.platform === options.platform && t.arch === options.arch)
      if (!target || !last) return
      const { decision } = decideUpdate(last, options.version, options.contract)
      if (decision.status !== 'update') return
      return desktopInstallerUrl(decision.version, target)
    },
    dispose() { disposed = true },
  }
}
