# SoliPaw for DeepSeek Harness

面向 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的本地 Cordis 插件。用户可在指定的 DSH 对话中操作 SoliPaw 桌面端已授权的标签页。帮助、模型地址格式检查和并发排障离线可用。当前预览版适配 DSH `0.4.0-rc.1`，已验证 Node.js 24.18.0、26.15.1 和 pnpm 11.1.1。

## 安装和启动

在完整仓库根目录使用已安装的 `dsh` 执行以下命令。它会修改你选择的 Web 配置并链接本地目录，请保留此目录。独立安装可改为指向解压后的 `package` 目录。

```sh
dsh plugin --profile web add ./integrations/deepseek-harness
dsh --profile web --dump-config
```

配置应包含 `dsh-plugin-solipaw` 和 `solipaw-guide`。仅需查看帮助时，可直接启动 DSH Web，在输入框键入 `/solipaw`。

1. 在本机 SoliPaw 桌面端进入「Agent 插件 → 连接外部 Agent」，选择 m159 配置，启动连接并指定网页。保持该页打开，临时授权最长 15 分钟。
2. 通过 DSH 进程的 `SOLIPAW_SESSION` 环境变量提供临时授权。例如按[连接说明](../README.md)定义隐藏输入函数，运行 `run_solipaw_agent dsh web`。只用于可信的本地单用户配置。请勿将授权串粘贴进聊天或配置文件。
3. 在指定对话输入 `/solipaw connect`，再输入 `/solipaw snapshot`，在桌面端确认页面后批准读取。该对话也可以让模型通过工具操作页面。例如“请读取当前网页，查找保存按钮的位置”。
4. 结束时先输入 `/solipaw disconnect`，再在 Electron 中结束连接。授权失效或更换连接时，重新设置变量并重启 DSH。移除插件可运行 `dsh plugin --profile web remove dsh-plugin-solipaw`，然后重启 DSH。

## 权限与命令

插件在启动时读取并移除本进程的 `SOLIPAW_SESSION`。当前进程只允许第一个主动连接的 Agent 使用这些工具。其他对话、子 Agent 及无授权进程均无法执行。浏览器工具按当前操作和后续读取分别请求批准。拒绝读取无法撤销先前动作，超时或中断应先核对页面。DSH 命令设置 `recordInput: false`，返回结果以及模型工具参数和结果仍可能被记录。如涉及密码、验证码、支付或私人资料，请手动接管。

| 命令 | 功能 |
| --- | --- |
| `/solipaw connect` | 为当前对话启用模型工具和浏览器操作命令。首次读取前尚未确认连接有效。 |
| `/solipaw snapshot` | 请求读取桌面端所选页面，审批后展示结果。 |
| `/solipaw click e4` | 请求点击当前快照中与该引用对应的控件。 |
| `/solipaw disconnect` | 中止本插件未完成的请求并停用本进程的浏览器工具。 |
| `/solipaw setup` | 查看本机配置与内核的上手指引。 |
| `/solipaw model` | 配置 OpenAI 兼容模型服务。 |
| `/solipaw check http://127.0.0.1:11434/v1` | 离线检查地址格式，无 DNS、鉴权或连接探测。 |
| `/solipaw agent` | 查看 SoliPaw 内置 Pi 助手指引。 |
| `/solipaw 409` | 排查浏览器并发名额。 |
| `/solipaw download` | 按需显示官网链接。 |

支持与 [MCP 服务](../../packages/mcp-server/README.md)一致的八个工具，在 DSH 中工具名增加 `solipaw_` 前缀。可用性还受 DSH 当前的工具注册表和权限策略限制。接口见 [DSH 人工指令](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/commands.md) 和 [工具注册表](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/core/tools)。

## 构建和验证

在仓库根目录运行 `pnpm --filter @solipaw/mcp-server bundle`，构建包含共享会话模块的独立插件。可运行 `node --test integrations/deepseek-harness/test.mjs` 验证无授权时的离线行为。

在临时目录解压插件，把本目录的 `verify-host.mjs` 复制到解压出的 `package/` 中，进入该目录运行以下命令。测试使用真实 Cordis、DSH 命令及原生工具服务和模拟本机回环端点，不需要商业模型或 API Key。

```sh
npm install --ignore-scripts --no-save --no-package-lock @deepseek-ai/cordis@4.3.0 @deepseek-ai/dsh@0.4.0-rc.1 @deepseek-ai/dsh-agent-loop-testkit@0.4.0-rc.1
node verify-host.mjs
```

`--live` 仅供隔离集成测试使用。此模式会在手动授权后真实点击名为 Save 的测试按钮，预期出现 Saved，禁止在用户的日常页面运行。
