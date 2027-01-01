# Pi 外部浏览器扩展

适用于本机的 Pi Coding Agent。此扩展只访问 Electron 中由用户选定的标签页。它和桌面端内置的 Pi 浏览器插件分别运行。已使用 Pi Coding Agent SDK 1.12.0 验证。

1. 在 SoliPaw 桌面端打开「Agent 插件 → 连接外部 Agent」，选择 m159 和目标网页，启动连接并保持该页打开。
2. 按[连接说明](../README.md)定义临时授权函数。用下方命令启动一次只包含本扩展的 Pi。安装包用户将文件路径替换成解压后的 `package/index.js`。
3. 要求 Pi 读取网页。先在桌面端确认页面内容，再批准快照。外部 Pi 和模型服务可能记录这些内容。每次操作和后续核验分别审批。发生断线、超时或拒绝时先核对结果，切勿直接重试。

```sh
run_solipaw_agent pi --no-extensions --no-builtin-tools --no-mcp --no-skills --no-session -e /absolute/path/to/solipaw/integrations/pi/index.js
```

单独启动时也可通过受信任的进程环境提供 `SOLIPAW_SESSION`。缺少该变量时扩展不加载工具。启动后注册 `solipaw_browser_snapshot`、`solipaw_browser_navigate`、`solipaw_browser_click`、`solipaw_browser_type`、`solipaw_browser_select_option`、`solipaw_browser_scroll`、`solipaw_browser_hover` 和 `solipaw_browser_wait_for`。手动退出、切换或重新载入 Pi 会结束当前授权的使用，重新授权后重启客户端。请在 SoliPaw 中结束连接。

仓库中运行 `pnpm --filter @solipaw/mcp-server bundle` 可生成含会话模块的独立安装包。要在临时目录验证，请解压该包，复制本目录的 `verify-host.mjs` 到解压出的 `package/` 中，进入该目录后运行下面的命令。测试只使用模拟的回环服务。

```sh
npm install --no-save --ignore-scripts --no-package-lock @earendil-works/pi-coding-agent@1.12.0
PI_OFFLINE=1 DO_NOT_TRACK=1 node verify-host.mjs
```
