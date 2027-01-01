# @solipaw/task-data

[TaskTable](src/index.ts) 为每个任务保留一张有界内存表。只接收已授权的字符串表头和数据行。包内无浏览器、模型、网络或存储依赖。宿主控制数据访问、过期和清理。Agent 工具和本轮授权接口见 [Data Tools](../data-tools/README.md)。手动预览与插件共享 [summaryTable](src/summary.ts) 生成的汇总表和容量检查。

```ts
import { TaskTable } from '@solipaw/task-data'

const table = new TaskTable()
const result = table.append({ headers: ['编号', '货位'], rows: [['001', 'A'], ['001', 'A']] })
if (result === 'ok') {
  const { pages, rows, duplicates, columns } = table.stats
  const { headers, rows: distinctRows, pageNumbers } = table.snapshot(true)
}
```

- `capture()` 固定当前已经追加的页面，返回一个按需生成快照的读取函数。后续追加、编辑读取结果都不会改变已发布的数据。读取时可传 `true` 去重，保留首次出现的来源页。
- 每次 `append` 接收一页，成功返回 `ok`。没有数据行返回 `empty`，表头或行结构不符返回 `schema`，超过容量返回 `limit`。任何失败都保留之前整页接收的数据，不消耗页号。
- 表头至少有一个非空标题。后续页面逐列匹配原始表头，保留重复列名、空单元格、空白和前导零。每行必须与表头等宽。
- `stats` 只含页数、数据行数、重复次数和列数。逐列字符串完全一致的行从第二次出现起计为重复。`snapshot()` 复制全部行，`snapshot(true)` 只复制每组第一次出现的行。两种视图都保持输入顺序，`pageNumbers` 每项对应一条返回行，按任务内接收页从 1 开始编号。
- 容量与[工作簿导出](../../apps/electron/src/renderer/src/chat/table-export.ts)一致。含一次表头最多 5,000 行、128 列、20,000 个单元格、512,000 个 UTF-16 单元，单格最多 32,767 个 UTF-16 单元。按未去重的完整数据计量。
- 在仓库根目录执行 `pnpm --filter @solipaw/task-data test` 验证 100 页汇总、来源、重复、容量与失败回滚。

## 查询、关联和统计

输入是有页序的快照，列索引从 0 开始。包只做内存计算，不访问聊天、网络、文件或模型。以下示例将两个已授权数据集按第一列精确匹配，查找金额至少为 10 的明细，按金额降序排列，最后按地区汇总。

```ts
import { TaskTable, joinTables, queryTable, summarizeTable } from '@solipaw/task-data'

const orders = new TaskTable()
orders.append({ headers: ['编号', '金额'], rows: [['001', '10.50'], ['002', '20'], ['003', '8']] })
const regions = new TaskTable()
regions.append({ headers: ['编号', '地区'], rows: [['001', '北区'], ['002', '北区']] })

const joined = joinTables(orders.snapshot(), regions.snapshot(), {
  leftColumn: 0, rightColumn: 0, kind: 'inner',
})
const view = queryTable(joined, {
  filters: [{ column: 1, op: 'gte', value: '10' }],
  sort: [{ column: 1, mode: 'number', direction: 'desc' }],
})
const totals = summarizeTable(view, 1, 3)
// 北区共 2 行，合计 30.5，平均 15.25。
```

- [queryTable](src/query.ts) 在整张表执行搜索、筛选与稳定排序。最多 16 条筛选同时成立，最多 8 个排序键，前面的规则优先。文本排序按 JavaScript 字符串顺序。大小写敏感的原文相等与忽略大小写的包含匹配分别对应 `equals` 和 `contains`。
- [summarizeTable](src/query.ts) 接受统计列以及可选的分组列，返回行数、非空数、非空文本去重数、数值数量、合计、均值、最小值和最大值。分组按输入中首次出现顺序，纯空白归入空值组。空输入返回空数组。
- [数字规则](src/numeric.ts) 对去除首尾空白后最多 128 个字符的十进制文本进行精确计算。数字可带正负号和小数部分。编号形式的前导零、多余分隔符、科学计数法、货币符号和公式均不纳入数值运算。均值按至少 6 位小数或输入最大小数位数取较大者四舍五入，省略小数末尾的零。无数值的组返回空字符串作为合计、均值、最小值和最大值。
- [joinTables](src/join.ts) 接受两张原始表，支持左关联 `left` 和内关联 `inner`。使用单列精确文本键，空白键不匹配。保留原始列，右表重名列加 `B · ` 前缀，必要时再编号。同键重复的记录按左表行序、右表匹配顺序全部展开。左表未匹配的右来源页为 `null`。关联前预估整个结果容量，超限抛出 RangeError。不能再次关联已含双来源页序的结果。

[查询与组合测试](test/query.test.mjs)覆盖两张各 100 页、2,000 行的表，关联后筛选得到 500 行，再按地区分为两组，每组 250 行，合计 425，均值 1.7。[关联测试](test/join.test.mjs)检查空白键、重复键、来源页序、列名冲突与展开上限。
