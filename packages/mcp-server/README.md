# SoliPaw MCP Server

通过标准输入输出向客户端提供桌面端已授权标签页的八个工具。适用 Node.js 24 或更新版本。桌面端负责浏览器启动及并发授权、标签页选择、互斥、审批与接管。MCP 服务无需访问浏览器资料目录、CDP 端口或模型密钥。

## 配置

1. 在完整仓库根目录运行 `pnpm install --frozen-lockfile`。将 MCP 服务配置为命令 `node`，唯一参数为本目录的 `src/stdio.js` 绝对路径。也可在单独目录中运行 `npm install --ignore-scripts /path/to/solipaw-mcp-server-0.1.0.tgz`，使用安装后的 `node_modules/@solipaw/mcp-server/src/stdio.js` 绝对路径。
2. 在 Electron 打开「Agent 插件 → 连接外部 Agent」，选择配置和标签页，启动连接。将本次授权串放进 MCP 子进程环境变量 `SOLIPAW_SESSION`。最长 15 分钟，保持连接页面打开，随时可手动断开。客户端的单次工具超时建议至少 125 秒。
3. 先请求 `browser_snapshot`，确认页面无敏感数据后在桌面批准。客户端及其模型可能记录返回内容。使用最近快照里的元素引用，每次只执行一个动作。任何操作结果不明确时先核对页面，避免重复提交。

[外部客户端配置与临时环境变量示例](../../integrations/README.md)包括 Codex、Claude Code、Pi 和 DeepSeek Harness。仅使用受信任的本机客户端。不要把授权串写入配置、传给模型或粘贴进对话。

| 工具 | 参数 |
| --- | --- |
| `browser_snapshot` | `{}` |
| `browser_navigate` | `{"url":"https://example.org"}` |
| `browser_click` | `{"target":"e4"}` |
| `browser_hover` | `{"target":"e4"}` |
| `browser_type` | `{"target":"e5","text":"公开示例"}` |
| `browser_select_option` | `{"target":"e6","values":["Blue"]}` |
| `browser_scroll` | `{"direction":"down"}`，也支持 `up` |
| `browser_wait_for` | `{"text":"Ready","timeoutMs":4000}`，可选超时范围 100–10000 毫秒 |

服务只会向预先指定的本机回环地址发送授权请求。不会自动重试或跟随重定向。每次操作完成后桌面端会另行请求读取结果，拒绝读取无法撤销操作。取消工具调用或关闭客户端会中止挂起请求，请在桌面端核对连接状态。

## 验证

`pnpm --filter @solipaw/mcp-server test` 运行真实 MCP SDK 客户端及 stdio 子进程，使用隔离回环端点检查协议、授权、断连和失败处理。此测试不使用模型或用户的真实浏览器。真实 m159 集成测试需要单独提供 `SOLIPAW_TEST_BROWSER_EXECUTABLE`。
