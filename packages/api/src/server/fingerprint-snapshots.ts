import { oc } from '@orpc/contract'
import { fingerprintSnapshotItemSchema, fingerprintSyncSelectionSchema } from '@solipaw/contracts'
import { z } from 'zod'
import { idSchema } from './common.js'

/**
 * 配置的同步快照（`docs/fingerprint-sync-design.md`）：浏览器关掉后桌面端把勾选的数据打包、压缩、用这个配置的数据密钥
 * 加密后上传，打开前比较版本、需要时下载写回。内容在私有桶（`browser-data` 分区），数据库只记元数据和加密过的数据密钥；
 * 每个配置只留最新一份。上传要求这台设备正占着这个配置（`fingerprintLeases`），所以不会两处同时写。
 */
/** 一份快照（压缩加密后）的上限；超过时桌面端不上传，这次的数据只留在本机。 */
export const FINGERPRINT_SNAPSHOT_MAX_BYTES = 50 * 1024 * 1024

export const fingerprintSnapshotSchema = z.strictObject({
  /** 配置 id。 */
  id: idSchema,
  /** 每次上传加一，从 1 开始。 */
  revision: z.number().int().positive(),
  /** 上传的内容（密文）的字节数和 SHA-256。 */
  size: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** 写这份数据的内核的 Chromium 版本：比它旧的内核不写回网站数据、历史和会话（文件格式只向上兼容）。 */
  chromium: z.string().regex(/^\d+\.\d+\.\d+\.\d+$/),
  /** 快照里有哪些项。 */
  items: z.array(fingerprintSnapshotItemSchema),
  /** 上传它的电脑（`devices.name`）。 */
  deviceName: z.string(),
  /** 毫秒。 */
  updatedAt: z.number().int(),
})
export type FingerprintSnapshot = z.infer<typeof fingerprintSnapshotSchema>

const ref = { id: idSchema }

export const fingerprintSnapshotsContract = {
  /** 仅清理用户看到的版本，要求已保存关闭全部同步且没有有效占用。 */
  clear: oc.input(z.strictObject({ ...ref, revision: z.number().int().positive() }))
    .output(z.strictObject({ cleared: z.literal(true) })),
  /**
   * 打开前调用：这个配置的数据密钥（base64 的 32 字节，第一次调用时生成，之后不变）和最新快照的元数据（没有时 null）。
   * 配置不是这个账号的 `NOT_FOUND`。只接受桌面端。
   */
  open: oc
    .input(z.strictObject(ref))
    .output(z.strictObject({ key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/), snapshot: fingerprintSnapshotSchema.nullable(), clearedRevision: z.number().int().nonnegative() })),
  /** 下载这一版的内容（密文，`application/octet-stream`）。已经不是最新一版时 `CONFLICT` + `stale_snapshot`。只接受桌面端。 */
  download: oc.input(z.strictObject({ ...ref, revision: z.number().int().positive() })).output(z.file()),
  /**
   * 上传新的一版（整份替换，旧对象删除）。`deviceId` 必须正占着这个配置，否则 `FORBIDDEN` + `not_leased`；
   * 当前版本不是 `baseRevision`（没有快照时是 0）时 `CONFLICT` + `stale_snapshot`；`sha256` 和内容对不上 `BAD_REQUEST` +
   * `invalid_file`。只接受桌面端。
   */
  upload: oc
    .input(
      z.strictObject({
        ...ref,
        deviceId: idSchema,
        baseRevision: z.number().int().min(0),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        chromium: z.string().regex(/^\d+\.\d+\.\d+\.\d+$/),
        items: fingerprintSyncSelectionSchema.min(1),
        content: z.file(),
      }).superRefine((input, context) => {
        if (input.content.size < 1 || input.content.size > FINGERPRINT_SNAPSHOT_MAX_BYTES)
          context.addIssue({ code: 'custom', path: ['content'], message: `快照大小须在 1–${FINGERPRINT_SNAPSHOT_MAX_BYTES} 字节之间` })
      })
    )
    .output(fingerprintSnapshotSchema),
}
