import { oc } from '@orpc/contract'
import {
  fingerprintProxyExitSchema,
  fingerprintProxyServerSchema,
  MAX_POOL_IMPORT,
  nativeProxyConnectionSchema,
  proxyConnectionSchema,
  proxyNodeSchema,
  proxyPoolCheckSchema,
  proxyPoolEntrySchema,
  proxyPoolGroupSchema,
  proxyPoolNameSchema,
  proxyPoolQualitySchema,
  proxyPoolSourceSchema,
  proxyPoolTypeSchema,
} from '@solipaw/contracts'
import { z } from 'zod'
import { idSchema } from './common.js'

export type { ProxyPoolEntry, ProxyPoolSource } from '@solipaw/contracts'

/**
 * 代理配置（docs/proxy-pool-design.md）：跟账号走。列表、增改、导入、移分组、设前置代理、删除、订阅的增改删由页面直接调用
 * （Cookie 或桌面端都行）；明文（密码、节点、订阅地址）、检测结果和订阅内容的写入只接受桌面端（检测和拉取订阅在桌面端做）。
 * 同一账号里连接相同（原生代理是地址加账号，节点是整个内容）的只有一条。
 */
const ids = z.array(idSchema).min(1).max(MAX_POOL_IMPORT)
const remark = z.string().trim().max(500)
/**
 * 保存时的连接：原生代理修改时省略 `password` 并带上已保存的 `credentialId` 表示沿用密码；节点修改时省略 `node`、带上
 * `credentialId` 表示沿用内容。
 */
const savedConnectionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('native'),
    server: fingerprintProxyServerSchema,
    username: z.string().min(1).max(255).optional(),
    password: z.string().min(1).max(255).optional(),
    credentialId: idSchema.optional(),
  }),
  z.strictObject({ kind: z.literal('node'), node: proxyNodeSchema.optional(), credentialId: idSchema.optional() }),
])
const importItemSchema = z.strictObject({ name: proxyPoolNameSchema.optional(), connection: proxyConnectionSchema })
const sourceUrlSchema = z.string().trim().max(2048).refine((value) => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}, '订阅地址要是 http 或 https 网址')

export const proxyPoolContract = {
  /** 按 ID 直接读取单条记录或分页；不返回连接凭据。 */
  search: oc
    .input(z.union([
      z.strictObject({ id: idSchema }),
      z.strictObject({
        group: proxyPoolGroupSchema.optional(),
        limit: z.number().int().min(1).max(200),
        afterId: idSchema.optional(),
      }),
    ]))
    .output(z.strictObject({ items: z.array(proxyPoolEntrySchema), hasMore: z.boolean() })),
  /** 在持有账号写锁时合并修改，省略连接就沿用；替换连接限原生代理。 */
  patch: oc
    .input(z.strictObject({
      id: idSchema,
      name: proxyPoolNameSchema.optional(),
      group: proxyPoolGroupSchema.nullable().optional(),
      remark: remark.optional(),
      connection: nativeProxyConnectionSchema.optional(),
    }).refine((value) => Object.keys(value).some((key) => key !== 'id'), '请填写修改内容'))
    .output(proxyPoolEntrySchema),
  /** 全部代理，按创建先后。 */
  list: oc.output(z.array(proxyPoolEntrySchema)),
  /**
   * 省略 `id` 是新建，否则修改。原生代理有账号时要有密码（新填的或沿用的）。连接和别的代理重复、前置代理成环或超过层数时
   * `BAD_REQUEST`。改了连接，旧的检测结果作废。
   */
  save: oc
    .input(z.strictObject({
      id: idSchema.optional(),
      name: proxyPoolNameSchema.optional(),
      group: proxyPoolGroupSchema.nullable(),
      connection: savedConnectionSchema,
      upstreamId: idSchema.nullable(),
      remark: remark.optional(),
    }))
    .output(proxyPoolEntrySchema),
  /**
   * 批量导入到 `group`（null 为未分组），可以统一设前置代理；连接已在池里的跳过。超出上限时整批拒绝。
   * `source`：这些节点是从这个订阅地址拉取后选出来的，导入的代理属于这个订阅（同一地址已有订阅时沿用它并改成这里的设置，
   * 否则新建），之后更新订阅时只更新它们（`sources.sync`）。
   */
  import: oc
    .input(z.strictObject({
      group: proxyPoolGroupSchema.nullable(),
      upstreamId: idSchema.nullable(),
      items: z.array(importItemSchema).min(1).max(MAX_POOL_IMPORT),
      source: z.strictObject({
        name: proxyPoolSourceSchema.shape.name,
        url: sourceUrlSchema,
        autoRefresh: z.boolean(),
        intervalMinutes: proxyPoolSourceSchema.shape.intervalMinutes,
        fetchVia: idSchema.nullable(),
      }).nullable(),
    }))
    .output(z.strictObject({ added: z.number().int().nonnegative(), skipped: z.number().int().nonnegative() })),
  /** 移到分组（null 为未分组）。 */
  move: oc
    .input(z.strictObject({ ids, group: proxyPoolGroupSchema.nullable() }))
    .output(z.strictObject({ moved: z.number().int().nonnegative() })),
  /** 设前置代理（null 为不用）；任何一个会成环或超过层数时整批拒绝。 */
  chain: oc
    .input(z.strictObject({ ids, upstreamId: idSchema.nullable() }))
    .output(z.strictObject({ updated: z.number().int().nonnegative() })),
  /**
   * 删除；有配置直接引用、或被别的代理当前置代理（不在这批里的）时整批拒绝（`CONFLICT` + `in_use`）。
   */
  remove: oc.input(z.strictObject({ ids })).output(z.strictObject({ removed: z.number().int().nonnegative() })),
  /** 连接用的明文，顺序同 `ids`，不存在的不返回。只接受桌面端。 */
  secrets: oc
    .input(z.strictObject({ ids: z.array(idSchema).min(1).max(100) }))
    .output(z.array(z.strictObject({
      id: idSchema,
      name: z.string(),
      type: proxyPoolTypeSchema,
      connection: proxyConnectionSchema,
      upstreamId: idSchema.nullable(),
    }))),
  /** 记下检测结果；`exit` 同时记进出口记录（按代理的连接键，配置列表共用）。不存在的 id 忽略。只接受桌面端。 */
  recordChecks: oc
    .input(z.strictObject({
      results: z.array(z.strictObject({
        id: idSchema,
        check: proxyPoolCheckSchema,
        quality: proxyPoolQualitySchema.optional(),
        exit: fingerprintProxyExitSchema.optional(),
      })).min(1).max(100),
    }))
    .output(z.strictObject({ recorded: z.number().int().nonnegative() })),
  sources: {
    list: oc.output(z.array(proxyPoolSourceSchema)),
    /** 省略 `id` 是新建（要有 `url`），否则修改（省略 `url` 沿用）。 */
    save: oc
      .input(z.strictObject({
        id: idSchema.optional(),
        name: proxyPoolSourceSchema.shape.name,
        url: sourceUrlSchema.optional(),
        group: proxyPoolGroupSchema.nullable(),
        autoRefresh: z.boolean(),
        intervalMinutes: proxyPoolSourceSchema.shape.intervalMinutes,
        fetchVia: idSchema.nullable(),
      }))
      .output(proxyPoolSourceSchema),
    /** 删除订阅；它导入的代理里没在用的一起删，在用的留下、不再属于订阅。 */
    remove: oc
      .input(z.strictObject({ id: idSchema }))
      .output(z.strictObject({ removed: z.number().int().nonnegative(), kept: z.number().int().nonnegative() })),
    /** 订阅地址和拉取时经过的代理。只接受桌面端。 */
    secret: oc
      .input(z.strictObject({ id: idSchema }))
      .output(z.strictObject({ id: idSchema, url: z.string(), fetchVia: idSchema.nullable() })),
    /**
     * 记下一次更新：成功时给拉到的全部节点，按名称、其次按地址对上订阅里已有的代理并更新它们（沿用 id）；订阅里新出现的
     * 节点不加（导入时是用户挑的，要再拉取挑选），没对上的旧代理标记“订阅中已移除”，不删。失败时只给 `error`。只接受桌面端。
     */
    sync: oc
      .input(z.strictObject({
        id: idSchema,
        result: z.discriminatedUnion('ok', [
          z.strictObject({ ok: z.literal(true), items: z.array(importItemSchema.extend({ name: proxyPoolNameSchema })).max(MAX_POOL_IMPORT) }),
          z.strictObject({ ok: z.literal(false), error: z.string().max(300) }),
        ]),
      }))
      .output(z.strictObject({ updated: z.number().int().nonnegative(), missing: z.number().int().nonnegative() })),
    /**
     * 把重新拉取的订阅节点和这个订阅已导入的代理对齐（依次按完整连接键、订阅内原名、地址），返回每条对应的代理 id、
     * 是否已在池里属于别处、内容是否变化，以及本次订阅里已没有的旧代理 id。
     */
    match: oc
      .input(z.strictObject({
        id: idSchema,
        items: z.array(importItemSchema.extend({ name: proxyPoolNameSchema })).max(MAX_POOL_IMPORT),
      }))
      .output(z.strictObject({
        matches: z.array(z.strictObject({
          entryId: idSchema.nullable(),
          inOther: z.boolean(),
          changed: z.boolean(),
        })),
        missingIds: z.array(idSchema),
      })),
    /**
     * 按用户重新勾选的结果更新已保存的订阅（同一个事务）：同时更新订阅设置；移除取消勾选且未在用的旧代理（有配置引用或
     * 被批外代理设为前置代理时整批拒绝 `CONFLICT` + `in_use`），保留勾选的旧代理并同步变化，导入新勾选的节点归到这个订阅，
     * 保留但订阅里已没有的旧代理标记 `source_missing`。
     */
    apply: oc
      .input(z.strictObject({
        id: idSchema,
        name: proxyPoolSourceSchema.shape.name,
        group: proxyPoolGroupSchema.nullable(),
        autoRefresh: z.boolean(),
        intervalMinutes: proxyPoolSourceSchema.shape.intervalMinutes,
        fetchVia: idSchema.nullable(),
        upstreamId: idSchema.nullable(),
        selected: z.array(z.strictObject({
          entryId: idSchema.optional(),
          name: proxyPoolNameSchema,
          connection: proxyConnectionSchema,
        })).max(MAX_POOL_IMPORT),
        removeIds: z.array(idSchema).max(MAX_POOL_IMPORT),
        missingIds: z.array(idSchema).max(MAX_POOL_IMPORT),
      }))
      .output(z.strictObject({
        added: z.number().int().nonnegative(),
        updated: z.number().int().nonnegative(),
        removed: z.number().int().nonnegative(),
        skipped: z.number().int().nonnegative(),
      })),
  },
}
