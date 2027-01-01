import type { AnySchema, ContractProcedure, InferContractRouterOutputs, InferSchemaOutput } from '@orpc/contract'
import { browserLaunchContract } from './browser-launch.js'
import { devicesContract } from './devices.js'
import { kernelsContract } from './kernels.js'
import { fingerprintsContract } from './fingerprints.js'
import { fingerprintLabelsContract } from './fingerprint-labels.js'
import { fingerprintLeasesContract } from './fingerprint-leases.js'
import { fingerprintSnapshotsContract } from './fingerprint-snapshots.js'
import { fingerprintExtensionsContract } from './fingerprint-extensions.js'
import { proxyPoolContract } from './proxy-pool.js'
import { sessionContract } from './session.js'

export * from './common.js'
export * from './session.js'
export * from './devices.js'
export * from './kernels.js'
export * from './fingerprints.js'
export * from './fingerprint-labels.js'
export * from './fingerprint-leases.js'
export * from './fingerprint-snapshots.js'
export * from './fingerprint-extensions.js'
export * from './proxy-pool.js'
export * from './browser-launch.js'
export * from './errors.js'
export * from './events.js'

export type ServerContract = {
  session: typeof sessionContract
  devices: typeof devicesContract
  kernels: typeof kernelsContract
  browserLaunch: typeof browserLaunchContract
  fingerprints: typeof fingerprintsContract
  fingerprintLabels: typeof fingerprintLabelsContract
  fingerprintLeases: typeof fingerprintLeasesContract
  fingerprintSnapshots: typeof fingerprintSnapshotsContract
  fingerprintExtensions: typeof fingerprintExtensionsContract
  proxyPool: typeof proxyPoolContract
}

/**
 * Server contract for Electron Core and Cloud, served by apps/cloud at `SERVER_RPC_PATH`
 * with the oRPC RPC protocol. Authenticated procedures accept `Authorization: Bearer <access JWT>`
 * (Electron Core, see `session`) or an authenticated Cloud product cookie.
 */
export const serverContract: ServerContract = {
  session: sessionContract,
  devices: devicesContract,
  kernels: kernelsContract,
  browserLaunch: browserLaunchContract,
  fingerprints: fingerprintsContract,
  fingerprintLabels: fingerprintLabelsContract,
  fingerprintLeases: fingerprintLeasesContract,
  fingerprintSnapshots: fingerprintSnapshotsContract,
  fingerprintExtensions: fingerprintExtensionsContract,
  proxyPool: proxyPoolContract,
}
type ParsedInputs<T> =
  T extends ContractProcedure<infer TInput extends AnySchema, AnySchema, infer _E, infer _M> ? InferSchemaOutput<TInput>
    : { [K in keyof T]: ParsedInputs<T[K]> }
/** Validated inputs as handlers receive them, e.g. `ServerInputs['fingerprints']['save']`. */
export type ServerInputs = ParsedInputs<ServerContract>
export type ServerOutputs = InferContractRouterOutputs<ServerContract>

export const SERVER_RPC_PATH = '/api/rpc'
