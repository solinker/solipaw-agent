# Browser Use Pi 独立兼容性实验

此实验仅用于比较，桌面端无需安装 Browser Use Pi。已经有安装依赖的完整仓库、Docker 和 macOS m159 FingerprintDev 构建后，从仓库根目录运行以下命令。

```sh
pnpm --filter @solipaw/electron deps
SOLIPAW_TEST_BROWSER_EXECUTABLE="/绝对路径/FingerprintDev/SoliBrowser.app/Contents/MacOS/SoliBrowser" pnpm exec node scripts/experiments/browser-use-pi/run.mjs
```

运行器在临时目录里通过 npm 安装 `@browser_use/pi@0.1.0` 与 `@earendil-works/pi-ai@0.85.1`，禁用安装脚本和 SDK 遥测。需要 npm 网络访问和 PostgreSQL 16 Alpine 镜像。独立临时数据库运行真实 Cloud 迁移及授权路由。浏览器通过 SoliPaw 引擎启动，只在测试边界开启无头模式和本机随机 CDP 端口。运行结束移除容器、依赖、浏览器资料和 Agent 日志。

## 验证范围

在 macOS arm64、Node 24.18.0、SoliBrowser 159.0.8154.59 上，使用 Pi Faux 固定工具序列驱动 SDK 的真实 JavaScript worker。它通过 CDP 和指定的标签 ID 读取本机测试页的无障碍快照，定位按钮并点击。随后通过 `followUp` 续聊，在工具边界暂停，原 Playwright 控制器模拟人工点击。恢复后 Agent 读取到了新值。取消下一轮没有造成重复点击。关闭 Agent 后两个原有标签均保留，选定的标签仍可操作。只发生一次 Key 申请、一次获取租约和一次释放。

一次独立安装包含 264 个包，本机依赖目录约 563 MiB，不能当作发行包增量。一次实测首轮 94 ms，续聊 42 ms，仅反映模拟模型与本机页面的执行耗时。未测试真实模型推理质量、Token 消耗、Windows、Electron 打包或生产服务。

`Browser.chrome` 需要可连接的 CDP 地址。本实验不向用户配置开放端口。该 SDK 具有可执行 Node 代码的持久 worker，域名白名单无法隔离宿主系统权限。测试只运行本目录中写死的代码，禁止替换为网页或外部模型提供的代码。

参考 [Browser Use Pi 会话文档](https://github.com/browser-use/browser-use-pi/blob/main/docs/sessions.md) 和 [API](https://github.com/browser-use/browser-use-pi/blob/main/docs/api.md)。执行结果以 npm 发布版为准。
