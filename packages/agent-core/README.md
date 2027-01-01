# @solipaw/agent-core

[runPi](src/pi.ts) 在一个 Pi 循环里运行一轮对话。调用方提供消息、模型信息、受控请求函数和本轮插件实例。未传入插件时可以直接进行文字对话。内核不持有工作空间、浏览器、数据库或服务商密钥。

[插件注册表](src/plugins.ts) 按轮校验 ID 和工具名归属，组合入口与已打开插件的声明。宿主的 `PluginPolicy` 和插件自身的可用性判断都通过，工具才可执行。多个插件共享请求预算，追加额度不叠加。每个已激活插件都能核验最终交付。

新增能力见[插件开发](../../docs/plugin-development.md)和[多插件测试](test/kernel.test.mjs)。从仓库根目录运行 `pnpm test:agents`。包内[边界测试](test/boundary.test.mjs)检查内核依赖。
