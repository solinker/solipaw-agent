# <img src="apps/site/mark.svg" width="34" alt=""> SoliPaw · 巧狸

本地优先的 AI 浏览器助手，支持独立浏览器环境、任务授权和 Excel 导出。

[English](README.md) · [快速开始](#快速开始) · [示例](docs/quickstart.zh-CN.md) · [贡献指南](CONTRIBUTING.md) · [问题反馈](https://github.com/solinker/solipaw-agent/issues)

![SoliPaw 从两页目录采集四件商品，关联库存后筛选出两件需要补货的商品](docs/images/catalog.png)

*桌面端运行[库存示例](docs/quickstart.zh-CN.md)的截图，使用虚构数据和脚本模拟的模型回复。*

## 快速开始

需要 [Node.js 24.18.0](.node-version) 和 [pnpm 11.1.1](package.json)。

```sh
git clone https://github.com/solinker/solipaw-agent.git
cd solipaw-agent
pnpm install --frozen-lockfile
pnpm dev:electron
```

选择「跳过登录，直接使用」。无需部署 Cloud 或启动数据库服务。

- **本地预览，无需模型。** 在「Agent 插件」启用「文件工具」，从「新建对话 → 文件」打开 [inventory.csv](examples/inventory.csv)。预览应有 4 行数据，首行编号为 `001`。
- **浏览器任务。** 使用本机 Chrome、Edge 或 Chromium，配置支持流式输出和工具调用的模型，按[示例采集两页商品并导出补货清单](docs/quickstart.zh-CN.md)。可选的 m159 指纹浏览器需要在线授权。

## 授权与数据

助手可直接打开首个网址。读取页面需要授权，你可以随时接管浏览器。文件导入在本机完成。模型服务商会收到对话上下文和已批准的页面快照。授权分析后，列名、分组名称和统计值也可能发给模型。

[系统架构](docs/architecture.md) · [插件开发](docs/plugin-development.md) · [外部集成](integrations/README.md) · [安全问题](SECURITY.md)

## 许可证

SoliPaw 自有源码采用 [MIT 许可证](LICENSE)，覆盖 Cloud、Admin 和部署脚本。[Moltskin](packages/engine/catalog/Moltskin-LICENSE) 和 [Google Sans](apps/electron/src/renderer/public/brand/google-sans-OFL.txt) 保留各自的许可声明。
