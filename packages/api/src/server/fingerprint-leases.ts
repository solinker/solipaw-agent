import { oc } from '@orpc/contract'
import { z } from 'zod'
import { idSchema } from './common.js'

/**
 * 配置的“占用”（`docs/fingerprint-storage-design.md` 的“同一时间只在一台电脑上打开”）：一个配置同一时间只能在一台
 * 电脑上打开它的浏览器。桌面端打开前申请（`acquire`），开着时每 `FINGERPRINT_LEASE_HEARTBEAT_MS` 续一次，关掉时释放
 * （`release`）；最后一次续期超过 `FINGERPRINT_LEASE_TTL_MS` 的占用算已失效（客户端崩溃、断网没释放的），谁都可以接着申请。
 * 设备是 `devices` 里登记的这台电脑（`devices.register` 的 id），名字跟着设备改名走。
 */
export const FINGERPRINT_LEASE_HEARTBEAT_MS = 30_000
/** 约四次续期：一两次网络抖动不至于让占用失效。 */
export const FINGERPRINT_LEASE_TTL_MS = 120_000

export const fingerprintLeaseSchema = z.strictObject({
  /** 配置 id。 */
  id: idSchema,
  deviceId: idSchema,
  deviceName: z.string(),
  /** 这台设备开始占用的时间（同一台设备续期不变），毫秒。 */
  since: z.number().int(),
  /** 最后一次续期，毫秒。 */
  heartbeatAt: z.number().int(),
})
export type FingerprintLease = z.infer<typeof fingerprintLeaseSchema>

const leaseInput = z.strictObject({ id: idSchema, deviceId: idSchema })
export const fingerprintLeaseListSchema = z.strictObject({ ids: z.array(idSchema).min(1).max(50) })

export const fingerprintLeasesContract = {
  /**
   * 申请或续期：没人占、占用已失效或就是这台设备占着时成功；别的设备占着时 `CONFLICT` + `in_use`（消息里有那台电脑的名字）。
   * 配置或设备不是这个账号的 `NOT_FOUND`。只接受桌面端。
   */
  acquire: oc.input(leaseInput).output(fingerprintLeaseSchema),
  /** 释放这台设备的占用；不是它占着（已被别的设备接手、早已释放）时什么也不做，`released: false`。只接受桌面端。 */
  release: oc.input(leaseInput).output(z.strictObject({ released: z.boolean() })),
  /** 这些配置当前有效的占用（顺序同 `ids`，没人占的不返回）：配置列表显示“在别的电脑上打开”。页面直接调用。 */
  list: oc.input(fingerprintLeaseListSchema).output(z.array(fingerprintLeaseSchema)),
}
