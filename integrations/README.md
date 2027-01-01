# 在外部 Agent 中使用 SoliPaw

请在与 Electron 相同的本机桌面环境运行外部 Agent。先打开「Agent 插件 → 连接外部 Agent」，选择 m159 配置，点「启动连接」，按提示指定标签页并复制临时授权串。保留这个页面。授权有效期最长 15 分钟，最多接受 120 次工具请求。离开连接页、手动断开、关闭目标标签页或取消尚未完成的外部请求，均可能需要重新授权。

| 使用环境 | 接入方式 |
| --- | --- |
| Codex CLI | 合并 [config.toml](codex/config.toml) 到受信任的配置中，替换示例绝对路径。使用 `env_vars` 透传临时环境变量。详见 [Codex MCP](https://developers.openai.com/codex/mcp/)。 |
| Claude Code | 将 [mcp.json](claude-code/mcp.json) 中的配置合并到该项目的 `.mcp.json`，替换示例绝对路径。在客户端检查并批准该 MCP 服务。详见 [Claude Code MCP](https://code.claude.com/docs/en/mcp)。 |
| 其他 MCP 客户端 | 使用 [stdio MCP 服务](../packages/mcp-server/README.md)，设置该服务进程的临时环境变量。 |
| Pi | 加载[本机扩展](pi/README.md)，使用 `solipaw_browser_*` 工具。 |
| DeepSeek Harness | 安装[Cordis 插件](deepseek-harness/README.md)，在一个对话中选择 `/solipaw connect`。 |

## 设置临时授权

给受信任的客户端进程提供 `SOLIPAW_SESSION`。避免将授权串放进聊天、启动参数、项目配置、版本库或日志。以下 Bash/Zsh 函数从终端隐藏输入，并只给本次启动的命令传入变量。

```sh
run_solipaw_agent() {
  local connection
  printf '%s' '粘贴 SoliPaw 临时授权串后按回车 ' >&2
  IFS= read -r -s connection || return 1
  printf '\n' >&2
  SOLIPAW_SESSION="$connection" "$@"
}
```

配置完成后按需运行一个客户端，例如 `run_solipaw_agent codex`、`run_solipaw_agent claude` 或 `run_solipaw_agent dsh web`。若客户端可以单独设置 MCP 子进程环境，优先只传给该子进程。SoliPaw 适配器会在启动时读出并移除本进程的这个变量，外层客户端和其他插件仍可能有权限读取环境。建议只在可信的本地工作区使用，禁用无关扩展。每次换授权串需要重启相应进程。

## 首次验证与数据边界

先在测试网页上请求“读取所选网页，列出三个可见标题”。回到 Electron 确认目标网页和操作并批准。批准读取会把页面可见内容发送给这个客户端，它可能保存到历史或转交给其模型。不要选择包含私人资料或凭据的页面。填写敏感内容请由本人接管。

非读取操作需要单独批准执行及之后的核验。拒绝核验不会撤销已经执行的操作。超时、断线或重复提示时，先确认网页实际状态。适配器不会自动重放操作。完成后在 Electron 中结束连接，即可使旧授权失效。浏览器保持打开。

## 构建本地安装包

在完整仓库中运行 `pnpm --filter @solipaw/mcp-server bundle`，即可在 `output/solipaw-agent/` 生成三个独立的 npm 压缩包。Pi 和 DeepSeek Harness 的源码共用 MCP 包的本地会话模块，打包脚本会把它一同放进两个适配器。请使用这个命令打包，单独复制一个源码目录会缺少共享模块。每个适配器安装到独立目录，无需在用户环境下载另一个 SoliPaw npm 包。
