# 开发官方内置 Agent 插件

插件和工作台一起编译、测试和发布。插件可提供工具、使用说明、按状态加载的技能、上下文裁剪及核验。工作台统一管理界面和资源授权。Core 只装配受信任的代码，不扫描用户目录或动态安装 npm 包。进程内接口没有隔离恶意代码的能力。

## 本地操作和对话工具

插件目录支持仅由用户操作的 `BuiltInPlugin`。例如 [File Tools](../packages/file-tools/src/index.ts) 提供清单与本机解析能力，由桌面宿主调用 `datasets.registerLocal(pluginId, permission)` 取得本机发布接口，按工作空间和对话发布表格。工作台负责文件选择和确认，宿主验证权限，不向模型注册文件系统入口。

以下步骤适用于提供模型工具的 `ChatPlugin`。这类插件可以使用 `datasets.register(pluginId, permission)` 将数据集绑定到本次回复。

## 接入步骤

1. 在能力包里实现 [AgentPlugin](../packages/agent-core/src/plugins.ts)。每轮创建一个实例，定义唯一的插件 ID 和带命名空间的工具名。入口声明只包含名称、描述、标签和参数，不能提前获取设备、读取数据或发起网络请求。
2. 在 Electron 中提供 [ChatPlugin](../apps/electron/src/core/agent/host.ts)。声明清单、初始开关、初始权限以及工具到权限的映射。未知工具返回 `undefined`，只有确实无需权限的工具才显式返回 `null`。宿主按工作空间、插件 ID 和能力名核验授权。执行设备操作前还须由实际资源所有者复核目标、锁和一次性审批。
3. 将定义加入 [Core 的静态列表](../apps/electron/src/core/core.ts)。目录和会话从同一份列表构建。配置更新时让相关资源所有者撤销旧授权，停止在用任务。增加工具或插件不需要改 Pi 循环。
4. 在[官方界面](../apps/electron/src/renderer/src/plugins/index.tsx)补齐中英文说明。基础进度用 `{ type: 'plugin', pluginId, progress: { description } }`，仅发送可展示的简短说明。需要交互时先扩展[桌面契约](../packages/api/src/desktop/chat.ts)，再在 Renderer 实现对应界面。不要把组件、脚本或工具原始返回值交给页面执行。

## 组合多个插件

[Data Tools](../packages/data-tools/README.md) 通过 [DataToolsHost](../packages/data-tools/src/types.ts) 接收来源元数据、按需读取、权限查询和结果回调。插件只依赖 [Task Data](../packages/task-data/README.md) 执行表格计算。浏览器与数据工具互不导入，新增数据来源时由宿主提供已授权的表格快照。

[桌面绑定](../apps/electron/src/core/agent/data.ts)用 `include` 在写入问题前检查本轮选择、工作空间权限和目录版本。设置 `requiresTools` 可以在模型不支持工具时明确失败。只有同轮采集完成后才允许读取新表，`available` 在下一次模型请求前开放入口。插件用临时别名引用表格，`verifyFinal` 复核来源，宿主仅在整轮成功结束时发布最后一份结果。此流程无需在通用内核中添加数据类型或特定工具判断。

## 接入数据来源

在 [Electron 宿主](../apps/electron/src/core/core.ts) 的静态装配处注册来源，权限名必须在来源插件的清单中声明。把返回的 `DatasetPublisher` 交给桌面绑定。以下库存来源是[测试用例](../apps/electron/test/chat-data.test.ts)，未在产品中启用。

```ts
const publisher = datasets.register('test.inventory', 'stock')

// 在桌面绑定内使用本轮实际的工作空间、对话和回复，完成来源授权和采集后执行。
const table = new TaskTable()
if (table.append({ headers: ['Item', 'Units'], rows: [['A17', '4']] }) === 'ok') {
  publisher.publish({ scope: input.scope, id: thread, replyId: reply.id }, table, false)
}
```

- 每个来源每轮发布一次。最后一个参数表示数据是否部分完成。停止时封存已有的完整页，忽略迟到的写入。来源插件负责实际资源的访问审批，注册表在发布和使用时复核绑定权限。
- 已发布的表自动进入本对话的选择器。若允许预先选择尚未生成的本轮新表，工作台还需明确展示来源并提交对应的 `currentPluginId`。来源插件不能自行授予数据工具访问权限。
- `chat.dataSources` 仅提供元数据。不要把发布句柄、数据集 ID、回复 ID 或原始记录作为工具返回值发送给模型。详情见[注册表生命周期](architecture.md#dataset-registry)和[隔离测试](../apps/electron/test/chat-dataset-registry.test.ts)。

## 最小示例

下面的测试插件只有一个无参数的工具，不会访问设备。它展示了入口声明和实际工具如何共用参数结构。产品内的正式工具还应说明数据来源和失效条件。

```ts
import type { AgentPlugin, EntryTool } from '@solipaw/agent-core'

const entry: EntryTool = {
  name: 'fixture_status', label: '查看样例状态', description: 'Read the fixture status.',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
}

export function createFixture(): AgentPlugin {
  return {
    id: 'solipaw.fixture',
    async entryTools() { return [entry] },
    async open() {
      return { tools: [{
        ...entry,
        async execute() {
          return { content: [{ type: 'text', text: 'ready' }], details: undefined }
        },
      }] }
    },
  }
}
```

## 生命周期与回归

- `entryTools` 提供入口。Pi 校验参数后才调用 `open`。激活后可提供更完整的工具集，必须保留触发激活的工具。各插件共享一轮预算，每次模型响应最多执行一个工具。
- `available` 和 `beforeTool` 可按资源状态进一步收窄权限。提示词和技能不参与授权。浏览器插件按[注册表](../packages/browser-use/src/tools/registry.ts)映射权限，站点知识放在 [site-skills](../packages/browser-use/site-skills/)。
- `beforeRequest`、`instructions` 和 `compact` 按注册顺序参与请求构建。裁剪只处理本插件的工具结果，保留其他插件的数据和消息配对。
- 交付前调用已激活插件的 `verifyFinal`。声明 `requiresVerification` 的插件即使没有激活也要验证。取消、异常、部分激活和正常退出都调用 `close`。关闭要等已发出的动作结束，再释放资源。
- 参考 [BrowserAgentPlugin](../packages/browser-use/src/agent.ts)、[浏览器对话绑定](../apps/electron/src/core/agent/browser.ts)和[浏览器宿主](../apps/electron/src/core/agent/browser-task.ts)。外部客户端与工作流复用页面绑定和审批，不能继承对话中的连续授权。

在仓库根目录运行 `pnpm test:agents` 和 `pnpm check`。界面变化运行 `pnpm test:electron`。浏览器的可选环境变量见[工具验收](../packages/browser-use/README.md#验收)。改动工具暴露、决策或技能时更新[决策表](agent-kernel.md#2-模型用户和程序各决定什么)，执行[任务形态 Lab](../packages/browser-use/evals/README.md)。
