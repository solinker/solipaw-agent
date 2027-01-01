import { oc } from '@orpc/contract'
import { fingerprintExtensionSchema, MAX_FINGERPRINT_EXTENSIONS } from '@solipaw/contracts'
import { z } from 'zod'

/**
 * 配置用的扩展：按账号存，同一账号同一份内容（`id` 是解开后内容的摘要）只存一条。
 * 文件是桌面端打好的包（`application/octet-stream`），在私有桶 `browser-data` 分区；数据库只记元数据。配置里引用 `id`，
 * 保存配置时服务器核对这些扩展都已上传。
 */
/** 一个扩展打包后的上限。 */
export const FINGERPRINT_EXTENSION_MAX_BYTES = 50 * 1024 * 1024
/** 一个账号最多存多少个扩展。 */
export const MAX_ACCOUNT_EXTENSIONS = 500
/** 图标（data URL）最长多少字符：48px 左右的 PNG 足够。 */
export const FINGERPRINT_EXTENSION_ICON_MAX = 64 * 1024

/** 写进 manifest 的打包公钥（DER 的 SubjectPublicKeyInfo，base64），Chrome 扩展 ID 由它算出。 */
const keySchema = z.string().min(40).max(2048).regex(/^[A-Za-z0-9+/]+={0,2}$/)
/** 扩展的详情，添加时从 manifest.json 读出，只用于显示。 */
const detailShape = {
  /** 添加时的来源：本机 `.crx`、`.zip`、解压后的文件夹，或 Chrome 应用商店。 */
  source: z.enum(['crx', 'zip', 'folder', 'store']),
  description: z.string().max(500).optional(),
  /** `data:image/...;base64,...`。 */
  icon: z.string().max(FINGERPRINT_EXTENSION_ICON_MAX).regex(/^data:image\/(png|jpeg|webp|gif);base64,/).optional(),
}

export const fingerprintExtensionRecordSchema = z.strictObject({
  ...fingerprintExtensionSchema.shape,
  key: keySchema,
  ...detailShape,
  /** 包的字节数和 SHA-256。 */
  size: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** 毫秒。 */
  createdAt: z.number().int(),
})
export type FingerprintExtensionRecord = z.infer<typeof fingerprintExtensionRecordSchema>

/** 扩展列表的一项：另带引用它的配置数（没删除的）。 */
export const fingerprintExtensionListItemSchema = z.strictObject({
  ...fingerprintExtensionRecordSchema.shape,
  configs: z.number().int().nonnegative(),
})
export type FingerprintExtensionListItem = z.infer<typeof fingerprintExtensionListItemSchema>

const id = fingerprintExtensionSchema.shape.id

/** 一个配置装着一个扩展版本（`usage` 的一行）。 */
export const fingerprintExtensionUsageSchema = z.strictObject({
  fingerprintId: z.uuid(),
  serial: z.number().int(),
  name: z.string(),
  extensionId: id,
})
export type FingerprintExtensionUsage = z.infer<typeof fingerprintExtensionUsageSchema>

export const fingerprintExtensionsContract = {
  /** 这个账号已有的扩展里，`ids` 中的那些（没有的不返回）。只接受桌面端。 */
  get: oc
    .input(z.strictObject({ ids: z.array(id).min(1).max(MAX_FINGERPRINT_EXTENSIONS) }))
    .output(z.array(fingerprintExtensionRecordSchema)),
  /** 这个账号的全部扩展，新添加的在前。 */
  list: oc.output(z.array(fingerprintExtensionListItemSchema)),
  /** 没删除的配置各装了哪些扩展版本，按配置序号排（扩展管理页看引用、批量升级用）。 */
  usage: oc.output(z.array(fingerprintExtensionUsageSchema)),
  /**
   * 上传一个扩展。`chromeId` 由服务器从 `key` 算出（`key` 不是有效公钥时 `BAD_REQUEST`）。已有同一 `id` 时不再写入，
   * 返回已有的那条。`sha256` 和内容对不上 `BAD_REQUEST` + `invalid_file`；账号的扩展数到了 `MAX_ACCOUNT_EXTENSIONS` 时
   * `BAD_REQUEST`。只接受桌面端。
   */
  upload: oc
    .input(
      z.strictObject({
        id,
        name: fingerprintExtensionSchema.shape.name,
        version: fingerprintExtensionSchema.shape.version,
        key: keySchema,
        ...detailShape,
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        content: z.file(),
      }).superRefine((input, context) => {
        if (input.content.size < 1 || input.content.size > FINGERPRINT_EXTENSION_MAX_BYTES)
          context.addIssue({ code: 'custom', path: ['content'], message: `扩展大小须在 1–${FINGERPRINT_EXTENSION_MAX_BYTES} 字节之间` })
      })
    )
    .output(fingerprintExtensionRecordSchema),
  /** 下载扩展的包。不是这个账号的或不存在 `NOT_FOUND`。只接受桌面端。 */
  download: oc.input(z.strictObject({ id })).output(z.file()),
  /** 删除扩展（连同桶里的包）。还有没删除的配置引用时 `CONFLICT` + `in_use`，一个都不删；不存在的忽略。 */
  remove: oc.input(z.strictObject({ ids: z.array(id).min(1).max(100) })).output(z.void()),
}
