/**
 * 配置列表的列宽与显示断点。表格是 `table-fixed`：名称以外每列定宽，名称拿剩下的，
 * 所以每一列的显示断点必须 = 名称保底宽度 + 固定列 + 已显示列宽之和，名称才不会被挤。
 *
 * Tailwind 只认源码里的完整类名，`show` 不能拼接，写成字面量；`fingerprint-columns.test.ts`
 * 校验字面量与这里的宽度一致，改列宽时测试会提醒同步改断点。
 * 藏的顺序（宽度不够时先藏）：创建时间 > 最近打开 > 序号 > 标签 > 备注 > 代理 > 状态。
 */

/**
 * 名称列的保底宽度（px，= 12.5rem）。名称单行省略、悬停看全名，保底不用太宽：省下的宽度先让代理、备注这些列露出来。
 */
export const NAME_MIN = 200
/** 复选框、启停、编辑三个固定列的宽度（px）。 */
export const FIXED_WIDTH = 40 + 40 + 48

/** 按显示优先级从高到低；`width` 与对应 `ListHead` 的 `w-*` 一致。 */
export const columnSpecs = [
  { key: 'status', width: 96, show: 'hidden @min-[424px]:table-cell' },
  { key: 'proxy', width: 216, show: 'hidden @min-[640px]:table-cell' },
  { key: 'remark', width: 112, show: 'hidden @min-[752px]:table-cell' },
  { key: 'tags', width: 128, show: 'hidden @min-[880px]:table-cell' },
  { key: 'serial', width: 56, show: 'hidden @min-[936px]:table-cell' },
  { key: 'opened', width: 160, show: 'hidden @min-[1096px]:table-cell' },
  { key: 'created', width: 160, show: 'hidden @min-[1256px]:table-cell' },
] as const

export type ColumnKey = (typeof columnSpecs)[number]['key']

export const columns = Object.fromEntries(columnSpecs.map((spec) => [spec.key, spec.show])) as Record<ColumnKey, string>

/** 表格最小宽度：名称保底 + 固定列；比它还窄（手机）就在表格里横向滚动。 */
export const TABLE_MIN_CLASS = 'min-w-[328px]'
