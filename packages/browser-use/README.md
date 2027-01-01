# SoliPaw Browser Use

`@solipaw/browser-use` 为现有 Pi Agent 提供绑定单个标签页的浏览器工具，支持跨文档导航和站点间往返。包内没有模型请求、Agent 循环、浏览器启动、数据库或遥测。使用桌面端时，插件仍使用 `solipaw.browser` 标识，按工作空间迁移授权，旧版停用或卸载的插件保持关闭。

[BrowserAgentPlugin](src/agent.ts) 实现 [AgentPlugin](../agent-core/src/plugins.ts)，在一个 Pi 轮次中按需连接宿主。它负责工具声明、上下文、核验和释放。下层的 BrowserUseSession 也可单独调用。工作流通过[录制和回放解析](src/observation/replay.ts)使用相同的目标格式。

## 会话与宿主

1. 为每次任务创建一个 [BrowserUseSession](src/plugin.ts)。模型请求前，`entryTools()` 只返回已获授权的快照和导航声明。恢复任务使用 `readOnly: true`，宿主将 `entryInstructions` 加入首轮提示词并遵循 `requiresVerification`。
2. 在模型调用可用入口工具后，宿主才选择并锁定页面，调用 `activate()` 加载内置技能并绑定单页工具。对话、工作流和外部客户端各自持有独立会话。
3. 宿主在每次模型请求前用 `available(name)` 过滤工具，执行前重新检查操作权限、页面归属和审批有效性。导航、交互和等待执行后，插件会再申请一次快照。拒绝复查不会撤销已执行的操作。
4. 人工接管时调用 `invalidate()`，撤销旧的元素引用和观察结果。返回浏览器任务结论前检查 `observed` 和宿主的接管状态。结束时等待 `close()` 释放监听器和 MCP 连接，再释放操作锁。原浏览器和标签页由宿主管理。

以下示例演示宿主已经选页并取得控制权后的接入。宿主提供 `allowed`、`confirmOnce` 和 `useTools`，并在批准后复核授权。

```ts
import { BrowserUseSession } from '@solipaw/browser-use'

const session = new BrowserUseSession({ allowed })
try {
  const plugin = await session.activate({
    context, page,
    async run(action, perform, signal) {
      const approved = await confirmOnce(action, signal)
      signal?.throwIfAborted()
      if (!approved || !allowed(action.name)) throw new Error('Action denied')
      return perform()
    },
  })
  await useTools(plugin.tools, plugin.instructions)
} finally {
  await session.close()
}
```

Pi Coding Agent SDK 的宿主可以通过 `extensionFactories: [plugin.register]` 注册同一组工具，见 [SDK 隔离验证](test/verify-pi-host.mjs)。`browserTools()` 只返回八个工具的静态声明，供契约对照，实际分发须按会话过滤。

| 工具 | 能力 |
| --- | --- |
| `browser_snapshot` | 读取主页面可访问性快照，返回可操作元素引用 |
| `browser_navigate` | 按宿主授权导航到 HTTP(S) 地址 |
| `browser_click` | 点击当前快照中的目标 |
| `browser_type` | 填写非敏感字段 |
| `browser_select_option` | 选择下拉项 |
| `browser_scroll` | 向上或向下滚动一页 |
| `browser_hover` | 将鼠标移到最新快照中的目标以显示更多选项 |
| `browser_wait_for` | 等待指定文字出现在当前页面，最多十秒 |

### 内置对话扩展

桌面普通对话使用 `extended: true`。默认 SDK 注册、工作流、外部 MCP 和只读恢复沿用各自的原有工具范围。查看全部声明可调用 `browserTools(true)`，实际可用性由 `session.available()` 在请求和执行时核定。

| 工具 | 数据范围与限制 |
| --- | --- |
| `browser_find` | 在已批准的快照中匹配名称、文字、区域标题或列名。可以用角色和区域引用限定范围。 |
| `browser_extract` | 从同一个索引提取 rows、items 或 text。每次最多 50 条，按 nextOffset 翻页，返回 snapshotTruncated。 |
| `browser_collect` | 普通对话的本机表格采集。参数 `pages` 含当前页，范围 1 至 100，多页必须给出首个下一页链接引用 `next`。专用审批后逐页核验，返回状态和计数。 |
| `browser_ocr` | 使用单次批准的 vN 图像引用，本机 Tesseract.js 识别中英文，返回有长度上限的文字与置信度。 |
| `browser_screenshot` | 仅向具备视觉能力的模型发送一次批准的单张 PNG。只有宿主明确授权且 activate 的第二个参数包含 vision: true 时可用。 |

查找和提取不会触发第二次页面读取。视觉目标须为主文档内完整可见的图片或画布，每次观察最多 12 个，最大 1600 × 1200 CSS 像素且不超过 100 万像素。插件在取图前后核对位置、来源、遮挡及敏感控件。识别结果仍可能不准确。视觉引用只用于读取，能通过 DOM 身份确认时一并给出同一节点的页面引用。动作仍需最新页面引用和宿主批准。

### 局部快照和长页续读

普通对话激活后的 `browser_snapshot` 支持以下调用。首次调用、外部客户端、工作流和只读恢复继续使用空参数。用户直接描述目标，无需输入工具名称。

| 调用 | 读取范围 |
| --- | --- |
| `{}` | 从主文档开头读取，重新建立全页观察 |
| `{"within":"e12"}` | 仅刷新当前已批准的容器及后代，亦可展开标记为 `[collapsed]` 的区域 |
| `{"within":"e12","offset":420}` | 示例中的上一段返回了 `nextOffset=420`。同一范围续读须使用实际返回值。全页续读省略 `within` |

[区域读取](src/observation/region.ts)按主文档中的真实元素身份调用 Playwright 的局部可访问性快照。每次实时读取都走原有快照审批，最新范围替换旧引用和查询索引。局部及续读快照不枚举视觉目标。元素操作在同一范围重新检查目标并另行申请复查。目标容器消失时不自动扩展到整页，也不重放动作。

[快照压缩](src/observation/compact.ts)移除无内容或单子节点的无名普通容器，保留有状态或指针线索的节点。相邻相同的静态段落标注 `[repeated=N]`，控件、列表项和表格行不合并。大型具名纯文字区域可折叠。每段结构文本和位置提示共用 24,000 字符预算，保留必要的祖先路径，普通行和卡片尽量整条换段。仍有限深和单项长度限制。

续读会重新读取相同的 DOM 范围并在本机校验已过滤的前文。前文变化时需要从头读取。续读只覆盖当前已加载的 DOM，不会自动翻页或加载虚拟列表。查询结果中的 `nextOffset` 只用于当前索引翻页，`nextSnapshotOffset` 才用于下一次实时快照。局部范围和续读位置分别见 `snapshotWithin`、`snapshotOffset`。验证见[区域回归](test/region.test.mjs)。

### DOM 分析与元素定位

- [结构分析](src/observation/structure.ts)只使用本次已过滤的记录。嵌套标题可以标识卡片，同一行的按钮可用列名区分。仅在单层表头、列数及位置对应时推断列关系。查找结果的 `regionRef` 可用于下一次 `within` 查询，`columnRef` 指向表头。
- [位置提示](src/observation/location.ts)复用同一次 Playwright 快照的边界框。对话快照为重复控件标注区域、列引用，同名且同区域同列或缺少名称时补充 `[box=x,y,width,height]`。单位为相对视口的 CSS 像素。查找结果的 `viewport` 表示在视口内、部分相交或完全在外，不能据此确定目标未被遮挡。`cursor=pointer` 只是鼠标样式线索。原始结构优先占用快照预算。
- [操作前检查](src/observation/target.ts)在批准后核对控件身份、所属区域及列信息。依靠位置区分的目标移动后需要重新观察。目标在视口内的部分会检查中心点是否命中目标或其后代。完全在视口外时由 Playwright 自动滚动和检查。操作仍要求有效引用，不能传入坐标。位置变化不作为操作成功的证据。

### 长表格任务

[采集工具](src/tools/collect.ts)只在普通对话宿主提供采集服务且完整快照包含唯一受支持的表格时开放。例如 `{"pages":10,"next":"e8"}`。模型不能提供行内容、目标 URL 或授权。多页任务要求同时具有读取、导航和交互权限。单页省略 `next`。

[结构化提取](src/observation/table.ts)只接受单层非空且不重名的表头、规则的行和可核对的单元格。缺列、编辑区域、嵌套、截断、歧义或表头变化时停止。续页只在当前已观察链接中匹配相同标签和目标规则，同时复核实际主文档。候选过多时保守停止。页面可能把编辑器文字聚合进父控件名称，因此过滤也覆盖相关祖先。一次观察最多检查 64 个匹配编辑区和 128 个相关祖先。

[采集](src/collection.ts)只向宿主提交本机数据，返回进度摘要。每页使用经宿主授权的导航和快照，不调用模型，不能退回普通点击或隐式重新授权。任务结束后禁止模型继续查询本轮的本机快照。中途停止可查看已完成的整页。见[百页 Lab](evals/collection.mjs)。

### 受控连续操作与结果核验

- [分页分析](src/observation/pagination.ts)只在完整观察、主文档普通链接符合递增地址规则时提供内存元数据。授权由 Electron 宿主掌握。用户批准普通点击时仍调用点击工具；选择连续翻页时传入专门的授权检查回调，只允许访问已复核的下一页地址，逐页单独核对。模型不能传入此回调。详见[本轮授权](../../docs/plugins.md#本轮授权)。
- [观察有效性](src/verification/freshness.ts)在当前文档或局部范围跟踪结构、文字、ARIA 状态以及提示区域的显隐变化。监听器由最新快照替换，在失效或关闭时释放。交付时只返回布尔状态。计时器和部分样式变化会被忽略。该检查不能覆盖所有视觉变化、未呈现的服务端结果或最终检查之后的更新。
- [插件核验](src/agent.ts)在普通对话和只读恢复的最终回答之前检查观察有效性。外部客户端、工作流沿用即时工具结果和独立审批。

### 运行状态

- [提示词组合](src/prompts.ts)在模型请求时依据可用工具、观察、接管和预算选择内置技能。站点知识只接受随包 [来源清单](site-skills/index.json) 的精确匹配。示例域名为虚构的测试站点。
- [观察索引](src/observation/snapshot.ts)记录元素角色、状态、标题和所属区域。操作前复查身份。弹窗、提示、控件状态和局部内容变化用于[复查](src/verification/evidence.ts)，焦点变化和元素编号变化不计为进展。
- [防重规则](src/recovery/guard.ts)按本轮动作和经过过滤的目标与区域标识阻止不确定的重放。首次点击无变化即在本轮阻止同页相同目标重放，忽略元素编号和地址片段变化。填写和选择连续两次无变化后阻止重复。滚动、悬停及等待不套用写操作限制。
- [历史页面摘要](src/context/pages.ts)只在普通扩展对话中启用。按不含片段的地址摘要统计已读页面，最多保存 24 份快照摘要。跨页时将较早的快照投影为不可信证据，保留行列顺序和截断信息。最新快照仍保留完整可操作引用。宿主决定请求上限及是否接受用户的追加审批。
- [上下文预算](src/context/budget.ts)根据模型容量、输出预留和剩余请求数计算字符软上限。[裁剪](src/context/compact.ts)保留最新观察和成对的工具消息。检查点仅保存状态与计数，不持久化网页正文或图片。
- [任务形态 Lab](evals/README.md)提供脚本化工具、Pi 循环和本机真实模型三类验证，见[评测记录](evals/evidence.md)。

## 设计边界

- [工具注册表](src/tools/registry.ts)统一入口声明、权限和参数校验。每个工具在 `src/tools/` 下独立定义。参数校验库按需加载，首次获批执行时再连接 MCP。
- [提示词](src/prompts.ts)集中定义只读限制、工具反馈和复查提示。[技能说明](skills/solipaw-browser/SKILL.md)只在启用插件的轮次加载。宿主将模型、签名、浏览器启动和凭据留在插件外。没有动态执行模型生成的 JavaScript、Python 或终端命令。
- [MCP 适配](src/drivers/playwright.ts)使用锁定的 `playwright-core@1.64.1` 内置 MCP 实现，通过内存传输连接，不新增调试端口。它依赖上游内部入口。升级 Playwright 或项目补丁时需重跑真实浏览器验证。
- [快照过滤](src/observation/snapshot.ts)限制输出大小，排除输入值、内嵌框架及浏览器诊断信息。可见正文仍可能包含敏感数据。宿主应告知用户模型服务地址，获取授权后才允许读取。
- [动作执行](src/actions.ts)只接受新鲜的页面引用。页面变化或操作结果不明确时重新观察，禁止自动重放。Playwright MCP 不提供安全沙箱，勿将原始 MCP 接口、凭据或操作系统权限交给未知扩展。
- SoliPaw 的会话绑定、逐步审批和人工接管见 [Electron 宿主](../../apps/electron/src/core/agent/browser-task.ts)。新增插件应实现窄接口，通过可信宿主显式加载，避免自动扫描用户的 Pi 或 npm 配置。

## 验收

```sh
pnpm --filter @solipaw/browser-use build
SOLIPAW_TEST_CHROME_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" pnpm --filter @solipaw/browser-use test
SOLIPAW_TEST_BROWSER_EXECUTABLE="/绝对路径/FingerprintDev/SoliBrowser.app/Contents/MacOS/SoliBrowser" pnpm test:browser-leases
```

第二条使用隔离的无头 Chrome。第三条使用 Docker 中的临时 PostgreSQL、真实授权和 m159 Dev，通过脚本化 OpenAI SSE 响应验证两轮 Pi 操作、同源多标签隔离、暂停接管和并发名额。未设置对应可执行文件时会跳过真实浏览器部分。另见 [Browser Use Pi 对照实验](../../scripts/experiments/browser-use-pi/README.md)。

真实内核套件同时验证录制回放、外部 MCP stdio、撤销和授权名额。要验证完整 Electron 界面，先执行 `pnpm --filter @solipaw/electron compile`，再为第三条命令设置 `SOLIPAW_TEST_AGENT_UI=1`。还可设置以下测试参数。

- `SOLIPAW_AGENT_EVIDENCE` 指向保存界面截图的绝对目录。测试使用临时窗口与模拟剪贴板。
- `SOLIPAW_TEST_DSH_VERIFY` 和 `SOLIPAW_TEST_PI_VERIFY` 分别指向[DeepSeek Harness](../../integrations/deepseek-harness/README.md) 和 [Pi](../../integrations/pi/README.md) 隔离测试目录中已安装宿主依赖的 `verify-host.mjs` 绝对路径。测试只对本地的模拟保存按钮执行一次点击。仅使用本仓库的探针，探针进程能收到临时连接授权。
