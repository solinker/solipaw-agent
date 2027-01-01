# @solipaw/data-tools

官方内置的本机数据插件。每个对话轮次创建一个 [DataToolsPlugin](src/index.ts)，由桌面宿主提供已授权表格、即时权限校验和本机预览。插件只使用 [Task Data](../task-data/README.md) 的纯计算能力，不读取数据库、文件系统、浏览器或模型连接。

桌面宿主通过 [Dataset Registry](../../docs/architecture.md#dataset-registry) 提供来源。每个来源插件的读取权限与数据工具的读取、分析和导出权限分别验证。已有表格按数据集 ID 授权，本轮新表额外限定发布插件和回复。接入流程见[来源开发说明](../../docs/plugin-development.md#接入数据来源)。

## 调用范围

- 入口是 `data_list`。只有出现本轮授权的有效表格时才向模型公开。首次调用完成后，插件在本轮为每份来源分配随机别名。后来完成的采集结果可通过再次列出取得新别名。宿主私有键、路径、原始记录及页码不会作为工具结果交给模型。
- 模型能看到所选表格的序号、维度、部分完成标志、经限制的列名和汇总结果。表头和分组名称视为不可信数据，每项最多 80 个 UTF-16 单元，去除控制字符。每次汇总最多返回 10 组，并注明是否截断。数字和分组标签本身仍可能包含私人信息。用户应只选择愿意提供这些信息的表格。
- 操作保留输入顺序和页面来源，汇总结果不附加虚构页号。宿主接收最新成功结果并决定如何提供预览。任何来源缺失、过期、变更版本或撤权时，旧别名和依赖它的计算均不能继续交付。中间表只在当轮内存中保留最近 8 份。
- 在 [AgentPlugin](../agent-core/src/plugins.ts) 的请求和执行边界复核权限，执行前校验与工具声明相同的严格参数结构。撤销后即使持有旧工具引用也不能继续读取。只有宿主能决定数据来源和权限，模型没有打开文件或指定下载位置的入口。

## 工具

列号从 0 开始，表格参数使用本轮工具返回的 `id`。筛选、排序、关联和汇总保留原始来源完整性标记，返回新别名。带有 `partial` 标记的结果只覆盖已采集的部分。

| 工具 | 权限 | 参数 |
| --- | --- | --- |
| `data_list` | read | `{}` |
| `data_describe` | read | `{table}` |
| `data_filter` | analyze | `{table,search?,filters?}`，搜索和条件至少有一项，所有条件同时成立 |
| `data_sort` | analyze | `{table,sort:[{column,mode,direction}]}` |
| `data_aggregate` | analyze | `{table,column,groupBy?}`，按列汇总，可分组 |
| `data_join` | analyze | `{left,right,leftColumn,rightColumn,kind}`，两份不同来源的明细，支持 `left` 或 `inner` |
| `data_export` | export | `{table}`，准备当前明细或汇总的本机预览，用户手动保存 Excel |

所有工具都要求基础读取权限。汇总表只可继续查看结构或准备导出。工具执行不会将数据自动上传或写入文件。

## 验证

从仓库根目录运行 `pnpm test:agents`，或构建依赖后运行 `pnpm --filter @solipaw/data-tools test`。 [测试](test/plugin.test.mjs)使用虚构源表和模拟模型响应，检查七个工具、空入口到同轮激活、权限撤回、别名隔离、来源过期、统计边界和多插件协作。
