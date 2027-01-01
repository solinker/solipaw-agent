import { oc } from '@orpc/contract'
import { z } from 'zod'
import { byIdInput, idSchema, removedOutput } from './common.js'

/**
 * 配置管理列表里的“状态”和“标签”（`docs/fingerprint-storage-design.md` 的“状态与标签”）。跟账号走，页面直接调用
 * （Cookie 或桌面端都行）；只是列表上的记号，不进配置内容（`FingerprintProfile`），改了不升配置的版本号，也不影响启动。
 * 一个配置最多一个状态、若干标签；删掉状态或标签时从配置上一并去掉。
 */
export const FINGERPRINT_LABEL_KINDS = ['status', 'tag'] as const
export type FingerprintLabelKind = (typeof FINGERPRINT_LABEL_KINDS)[number]
/** 每个账号每类最多这么多个。 */
export const MAX_FINGERPRINT_LABELS = 50
/** 一个配置最多这么多个标签。 */
export const MAX_FINGERPRINT_TAGS = 20

export const fingerprintLabelSchema = z.strictObject({
  id: idSchema,
  kind: z.enum(FINGERPRINT_LABEL_KINDS),
  name: z.string().trim().min(1).max(30),
  /** `#rrggbb`，小写。 */
  color: z.string().regex(/^#[0-9a-f]{6}$/),
})
export type FingerprintLabel = z.infer<typeof fingerprintLabelSchema>

export const fingerprintAnnotationSchema = z.strictObject({
  /** 配置 id。 */
  id: idSchema,
  statusId: idSchema.nullable(),
  /** 按添加的先后。 */
  tagIds: z.array(idSchema),
})
export type FingerprintAnnotation = z.infer<typeof fingerprintAnnotationSchema>

const fingerprintIds = z.array(idSchema).min(1).max(100)

const fingerprintTagDeltaSchema = z.strictObject({
  add: z.array(idSchema).max(MAX_FINGERPRINT_LABELS),
  remove: z.array(idSchema).max(MAX_FINGERPRINT_LABELS),
}).refine(({ add, remove }) => add.length > 0 || remove.length > 0, {
  message: '至少添加或移除一个标签',
}).refine(({ add, remove }) => {
  const additions = new Set(add)
  return !remove.some(id => additions.has(id))
}, { path: ['remove'], message: '同一标签不能同时添加和移除' })

export const fingerprintAnnotationInputSchema = z.strictObject({
  ids: fingerprintIds,
  statusId: idSchema.nullable().optional(),
  tagIds: z.array(idSchema).max(MAX_FINGERPRINT_TAGS).optional(),
  tagDelta: fingerprintTagDeltaSchema.optional(),
  remark: z.string().trim().max(500).optional(),
}).refine(({ tagIds, tagDelta }) => tagIds === undefined || tagDelta === undefined, {
  path: ['tagDelta'], message: '不能同时替换整组标签和增减标签',
})

export const fingerprintLabelsContract = {
  /** 全部状态和标签：先状态后标签，各自按创建先后。 */
  list: oc.output(z.array(fingerprintLabelSchema)),
  /** 省略 `id` 是新建，否则改名字和颜色（`kind` 不能改）。同一类里名字不能重复（`BAD_REQUEST`）。 */
  save: oc
    .input(z.strictObject({
      id: idSchema.optional(),
      kind: fingerprintLabelSchema.shape.kind,
      name: fingerprintLabelSchema.shape.name,
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    }))
    .output(fingerprintLabelSchema),
  /** 删掉，并从所有配置上去掉。 */
  remove: oc.input(byIdInput).output(removedOutput),
  /** 这些配置的状态和标签，顺序同 `ids`；已删除或不存在的不返回。 */
  annotations: oc.input(z.strictObject({ ids: fingerprintIds })).output(z.array(fingerprintAnnotationSchema)),
  /**
   * 设置状态、替换整组标签或原子增减标签，以及修改备注；省略的不动。
   * 增减标签保留未涉及的标签及其先后，新增标签按输入顺序附加；不能同时提交替换和增减。
   * 引用的必须是本账号对应类的记号，有一个配置不存在就整批不改（`NOT_FOUND`）。备注是配置内容的一部分（列表里直接改，
   * 不用经桌面端做内核校验）：真的变了时配置的版本号加一，编辑器里打开着的旧版本再保存会 `stale_version`。
   * 返回改后的，顺序同 `ids`。
   */
  annotate: oc
    .input(fingerprintAnnotationInputSchema)
    .output(z.array(fingerprintAnnotationSchema)),
}
