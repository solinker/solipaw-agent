import { oc } from '@orpc/contract'
import {
  fingerprintOptionSchema,
  fingerprintPageInputShape,
  fingerprintProfileWriteSchema,
  fingerprintProxyExitRecordSchema,
  fingerprintProxyExitSchema,
  fingerprintRecordSchema,
  fingerprintSyncSelectionSchema,
} from '@solipaw/contracts'
import { z } from 'zod'
import { byIdInput, idSchema, removedOutput } from './common.js'

export type { FingerprintOption, FingerprintRecord } from '@solipaw/contracts'

const proxyExitKeySchema = z.string().min(1).max(600)

/**
 * “配置管理”里的配置（指纹配置），跟账号走（`docs/fingerprint-storage-design.md`）。保存前的内核校验在桌面端做，
 * 服务器只校验形状、版本号、上限和代理密码。代理密码只经 `proxyPassword` 以明文返回给桌面端；
 * Cookie 内容在保存它的那台电脑上，这里只有引用。
 */
export const fingerprintsContract = {
  syncDefaults: oc.output(fingerprintSyncSelectionSchema),
  setSyncDefaults: oc.input(z.strictObject({ items: fingerprintSyncSelectionSchema })).output(fingerprintSyncSelectionSchema),
  /** 剩余名额及当前瓶颈。两项均不限时都为 null，保存时仍逐个复核。 */
  capacity: oc.output(z.union([
    z.strictObject({ remaining: z.null(), limiting: z.null() }),
    z.strictObject({ remaining: z.number().int().nonnegative(), limiting: z.enum(['total', 'daily', 'paused']) }),
  ])),
  /** 本机自动化接口按序号直查或向后翻页。只搜索名称和备注，不会随出口或代理变化。 */
  search: oc
    .input(z.union([
      z.strictObject({ serial: z.number().int().positive().max(9_999_999) }),
      z.strictObject({
        afterSerial: z.number().int().nonnegative().max(9_999_999),
        limit: z.number().int().min(1).max(200),
        query: z.string().trim().max(100).optional(),
      }),
    ]))
    .output(z.strictObject({
      items: z.array(fingerprintRecordSchema), total: z.number().int().nonnegative(), hasMore: z.boolean(),
    })),
  /** 按序号从小到大。 */
  list: oc
    .input(z.strictObject(fingerprintPageInputShape))
    .output(z.strictObject({ items: z.array(fingerprintRecordSchema), total: z.number().int().nonnegative() })),
  /** 全部配置的名字和序号，按序号从小到大：下拉框和显示名字用。 */
  options: oc.output(z.array(fingerprintOptionSchema)),
  /** 这些配置的完整内容，顺序同 `ids`；已删除或不存在的不返回。 */
  get: oc
    .input(z.strictObject({ ids: z.array(idSchema).min(1).max(50) }))
    .output(z.array(fingerprintRecordSchema)),
  /**
   * 新建（id 没见过）或修改（`profile.revision` 要等于已保存的版本，否则 `CONFLICT` + `stale_version`）。已删除或别的账号
   * 用过的 id 回 `CONFLICT` + `id_reused`。`proxyPassword` 是新的代理密码：服务器换一个 `credentialId` 加密保存；省略时
   * 沿用已保存的密码，要求 `config.proxy.credentialId` 等于已保存的。代理没有账号时清掉密码。只接受桌面端。
   */
  save: oc
    .input(z.strictObject({ profile: fingerprintProfileWriteSchema, proxyPassword: z.string().min(1).max(255).optional() }))
    .output(fingerprintRecordSchema),
  /** 标记删除：之后这个 id 不能再保存，序号不复用。只接受桌面端。 */
  remove: oc.input(byIdInput).output(removedOutput),
  /** 记下在配置管理里（或本机接口）打开了它的浏览器（`openedAt`）。只接受桌面端。 */
  markOpened: oc.input(byIdInput).output(z.strictObject({ opened: z.literal(true) })),
  /** 配置当前的代理密码和它的引用 id；没有时为 null。只接受桌面端。 */
  proxyPassword: oc
    .input(byIdInput)
    .output(z.strictObject({ credentialId: idSchema, password: z.string() }).nullable()),
  /** 记下一个代理查到的出口（键是 `fingerprintProxyExitKey`），每个账号只留最近 1000 条。只接受桌面端。 */
  recordExit: oc
    .input(z.strictObject({ key: proxyExitKeySchema, exit: fingerprintProxyExitSchema }))
    .output(z.strictObject({ key: proxyExitKeySchema, exit: fingerprintProxyExitRecordSchema })),
}
