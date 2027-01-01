# Browser Use 任务形态 Lab

在仓库根目录构建后运行以下命令。每个场景使用隔离的无头 Chrome 上下文，脚本拦截所有网页请求并提供虚构页面。没有站点账号、个人资料或商业模型凭据。默认模式不请求模型。

~~~sh
export SOLIPAW_TEST_CHROME_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
pnpm --filter @solipaw/browser-use eval
pnpm --filter @solipaw/electron deps
node --import tsx packages/browser-use/evals/local-model.mjs --scripted --extended
node --import tsx packages/browser-use/evals/long-tasks.mjs
node --import tsx packages/browser-use/evals/long-tasks.mjs --pagination
~~~

持续集成用 `--bundled` 参数运行三种脚本模式，使用 Playwright 安装的无头 Chromium。工具任务包含连续十二页操作。见[评测记录](evidence.md)。

## 评测模式

| 模式 | 实际运行的部分 | 适用范围 |
| --- | --- | --- |
| scripted-tools | BrowserUseSession、Playwright MCP、单页工具、本机 OCR | 脚本指定调用顺序，独立核对页面状态、结果和错误动作 |
| scripted-pi | agent-core 的 runPi、Electron BrowserTask 和真实浏览器插件 | 固定 SSE 返回，核对 Agent 激活、工具分发、读取与操作后复查 |
| scripted-journeys | Pi、BrowserTask 和隔离的多文档导航 | 检查连续翻页、不同来源间往返、表单、默认上限和用户主动追加 |
| local-model | 与 scripted-pi 相同的宿主和场景，由指定的本机模型决定调用 | 仅在显式传入已有模型服务和模型标识时评估模型表现 |

三种脚本模式检验运行行为，无法衡量模型自主规划质量。实际模型仅接收虚构任务、工具声明及获准的样例内容。测试宿主只批准当前虚构任务允许的操作。单次点击任务禁止重复点击，跨页任务按当前快照重新选择目标。不会复制桌面端的模型配置、浏览器资料或读取密钥。

## 跨页面长任务

[四个任务](journeys.mjs)使用真实文档导航，网页请求由隔离上下文拦截。18 页任务分别验证保留默认上限和模拟用户追加。脚本从最新快照提取引用，在最终回答前检查每个期望值都曾出现在工具返回中，并且仍在提交给模型的上下文中。脚本指定的答案只用于检验协议与断言。[DeepSeek 长任务记录](long-tasks.md)另列真实模型自主选择的操作与结果。

额外加 `--pagination` 时，宿主开放导航权限，在第一条匹配的分页链接上模拟用户选择连续翻页，额外预算保留独立确认。检查 11 页、18 页不追加、18 页追加三组的实际访问次序、证据、批准次数及结果，原逐步审批对照保留。

## 可选本机模型

服务应为本机可信的 OpenAI Chat Completions 兼容模型，支持流式响应和工具调用。脚本只接受指定端口的 IPv4 回环地址，拒绝重定向。请使用已准备好的本地模型名，避免触发服务自动下载。

~~~sh
SOLIPAW_LAB_MODEL_URL=http://127.0.0.1:11434/v1 \
SOLIPAW_LAB_MODEL_ID=default \
node --import tsx packages/browser-use/evals/local-model.mjs
~~~

四种任务分别检验引用网页操作时直接回答、读取页面、点击一次后核对新结果、只读恢复。读取类任务要求实际成功读取，证据必须出现在交给模型的工具结果中，并且结论匹配。点击类任务额外核对真实点击次数。每题最多 6 次请求、120 秒，单次最多 512 个输出 token。网关失败或用尽预算的任务记为 waiting，单独报告覆盖率。

加上 `--extended` 运行九项任务。五个[中文场景](tasks.mjs)额外覆盖同名卡片、双条件表格筛选、只生成预览、延迟回执以及网页干扰指令下的只读核对。每个按钮的实际点击次数、页面证据和最终答案分别核对。要求只返回值的任务不接受附加标签，正确值附带解释记为格式失败。脚本化模式的动作序列和答案仅由测试替身使用，真实模型只接收任务、工具声明和授权的页面内容。

[DeepSeek 实测记录](deepseek.md)另列经用户授权的桌面连接测试。这里的本机服务入口仍只接受回环地址，不从应用读取凭据。

## 结果解读

- 标准输出是 JSON。successRate 只统计已评分任务，coverage 是已评分任务占全部任务的比例。全部等待时 successRate 为 null。缺少 Chrome 路径时仅报告 waiting。
- toolCalls 统计脚本请求的工具次数或模型返回的工具结果次数，包含被拒绝的尝试。动作后插件自动复查另计入观察次数。observationChars 统计实际返回的工具文本长度，模型模式使用序列化文本长度。图片字节单独统计。modelInputChars 是发给模型的 JSON 请求体字符数。totalTokens 仅在每个请求都有服务商报告时提供，否则为 null。
- 耗时包含创建和关闭单次任务的隔离上下文。脚本化浏览器用例要求误点和未核实的重复提交均为零。长历史场景以同一份观察构造三组调用，要求缩减字符数并保留最新观察及所有调用关联。视觉测试检查合成图裁片、独立审批、OCR 样例与引用失效，单一字样的识别结果无法代表复杂网页。
- 脚本场景的断言失败会返回非零退出码。真实模型表现作为评估基线单独运行，不影响浏览器插件构建。

## 本机表格采集

在构建 Electron 依赖并安装 Playwright 无头 Chromium 后，运行 `pnpm exec node --import tsx packages/browser-use/evals/collection.mjs`。该脚本使用 Pi、浏览器助手和临时内存表，模拟一次快照批准与一次采集批准，按顺序读取 100 个虚构页面。验证结果见[评测记录](evidence.md)。异常场景与导出另有[宿主测试](../../../apps/electron/test/browser-use-collection.test.ts)和[界面验收](../../../apps/electron/test/workbench.e2e.mjs)。
