# 模型服务目录

[运营后台](../apps/cloud/admin/)的「模型管理」维护所有用户可见的服务商模板。运营后台只通过管理网关访问 Cloud。桌面端用本机保存的连接直连厂商，公共目录接口不需要登录，不接收用户的 API Key、账号模型列表、系统提示词或对话。

## 日常操作

1. 在「服务商」中新建或编辑。标识创建后固定，地址使用 API 根地址，不带查询参数、密钥或结尾斜杠。每个区域、付费计划或独立端点单独建一条记录，名称标明区别。可选内置图标，也可以上传不超过 16 KB 的 PNG，服务端重新编码后随签名快照分发。
2. 点击「管理模型」，填写真正用于调用的模型 ID。显示名、上下文、输出上限、视觉、工具调用和推理能力是目录信息。默认预选排序靠前且未弃用的推荐项，没有推荐项时用第一个未弃用的模型。可保持空列表，由用户在设置中手动获取或填写模型 ID。
3. 保存草稿不影响在线版本。发布前核对变更清单、接口地址和密钥申请链接，填入说明并确认。发布排除下架服务商及下架模型。后台检测到并发修改时会拒绝旧表单，刷新后再编辑。
4. 在「发布记录」选择要恢复的版本并填写原因。回滚会把历史公开内容以更高版本号重新发布，草稿保持原样，继续发布前请重新检查差异。
5. 桌面端「设置 → 模型服务 → 刷新目录」可立即检查。自动检查间隔为 6 小时。云端变更不会改写已有连接。官方地址变更时，在编辑窗口确认切换并重新输入或清除原密钥。已下架的服务商仍可从本机编辑和删除。

## 本地联调

运行 `pnpm dev`，选择本地测试库、Cloud、Admin 和 Electron。开发启动器在忽略目录 `.local-runtime/ai-catalog-dev/` 创建专用 Ed25519 测试密钥对，Cloud 使用私钥，桌面开发构建只收到公钥。单独启动时先运行 `pnpm dev:cloud`，再运行 `pnpm dev:electron`。请勿将开发密钥用于正式环境。

`pnpm test:cloud` 使用隔离的 PostgreSQL 检查迁移、草稿、并发写入、发布、签名与回滚。`pnpm test:electron` 检查目录缓存和设置操作。真实浏览器内核测试另需 `SOLIPAW_TEST_BROWSER_EXECUTABLE`。

## 首次上线

1. 在受控环境生成专用密钥对，使用工作区外的新目录。不要复用浏览器签票或租约密钥。

   ```sh
   node scripts/ai-catalog-keys.mjs "$HOME/.config/solipaw/ai-catalog-production"
   ```

2. 将 `signing.key` 的内容作为 Cloud 的 `AI_CATALOG_SIGNING_KEY`（Base64 PKCS8 DER）放入密钥管理系统和服务器的 `runtime.env`。所有服务副本使用相同密钥，私钥不进入 Admin、桌面构建或仓库。只将 `public.key` 的内容作为桌面构建变量 `AI_CATALOG_PUBLIC_KEY`（Base64 SPKI DER）。GitHub 桌面发布工作流读取同名 Actions 仓库变量。
3. 先部署 Cloud，执行标准数据库迁移，再部署 Admin。迁移 `20261230_110000_ai_catalog` 新增三张表，预置 27 个服务商、60 个模型和初始快照 v1。v1 只允许为与随包基线完全相同的正文即时签名。此后发布和回滚在同一事务内写入新快照和签名。无需修改本机 SQLite 表结构。
4. 核对公共接口的正文、ETag 和签名头。只有配置好对应公钥的新客户端才能接收在线目录。未配置公钥的普通构建只使用随包目录。换签名前要先安排客户端公钥更新，现有客户端会拒绝其他密钥的签名。

   ```sh
   curl -i "$NEXT_PUBLIC_SERVER_URL/api/public/ai/catalog"
   ```

## 同步约定

公共 GET 返回 UTF-8 JSON，`X-Solipaw-Catalog-Signature` 是对原始正文的 Ed25519 签名，使用 Base64URL 编码。代理应保留该头并避免改写 JSON。桌面 Core 使用 `If-None-Match: "catalog-<revision>"`，未变化返回 304。目录协议版本 `schemaVersion` 与递增发布号 `revision` 独立。

Core 在启动、唤醒和进入模型设置时按需检查更新，合并并发请求。按服务源在 SQLite 的 `key_values` 保存最近一次有效的签名正文，重新启动时再次验签。下载超过 2 MiB、签名错误、协议不符、版本倒退或网络异常均保留有效缓存。无可用缓存时使用[随包目录](../packages/contracts/src/ai-catalog-seed.ts)。目录刷新只更新公共模板，已打开的编辑表单保持原内容。

## 接口协议与授权

后台在服务商编辑窗口选择协议。首次迁移的 v1 基线保留原始 Chat Completions 配置。需要为新连接默认启用原生 API 时，先部署支持新协议的 Cloud、Admin 和桌面端，再通过后台变更预设并发布。旧客户端遇到不认识的协议或字段会拒绝整份更新，继续使用之前的有效目录。不要修改初始迁移引用的 v1 基线。

| 后台协议 | API 根地址示例 | 请求路径 | 鉴权 |
|---|---|---|---|
| OpenAI Chat Completions | `https://api.openai.com/v1` | `/chat/completions` | Bearer |
| OpenAI Responses | `https://api.openai.com/v1` | `/responses` | Bearer |
| Anthropic Messages | `https://api.anthropic.com/v1` | `/messages` | `x-api-key` |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta` | `/models/{id}:generateContent` 或 `:streamGenerateContent` | `x-goog-api-key` |

桌面端在添加服务商时可以选择协议。OpenAI、Anthropic 和 Gemini 官方地址提供「使用原生接口」快捷操作。切换 Gemini 官方协议会一并切换官方地址；使用代理时请检查代理文档中的版本前缀。Gemini 的模型列表只显示支持 `generateContent` 的条目，手动输入时省略 `models/` 前缀。既有连接的协议不会因目录更新改变。更换地址或协议时需重新填写或清除密钥，原对话需重新选择目标。

OpenRouter 的官方 Chat Completions 端点支持 [OAuth PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth)。点击「使用 OpenRouter 授权」，在系统浏览器中确认后返回应用，选择模型并保存。授权回调仅监听 IPv4 回环地址，等待 3 分钟。授权成功后，待保存的密钥在 Core 内存中保留最多 10 分钟，保存时进入本机加密存储。取消未保存的授权或移除本地配置不会撤销服务商侧的密钥，如需撤销请前往 [OpenRouter 密钥管理](https://openrouter.ai/settings/keys)。其他协议可使用手动填写的 API Key。

## 模型能力与浏览器助手

目录提供视觉、推理、工具调用、上下文和输出上限信息。工具调用可以明确标记为支持、不支持或未声明。未填写能力时，客户端只为已知官方地址的部分模型补充提示。已明确不支持工具的模型仍可以进行文字对话，浏览器助手会提示用户切换到已配置的可用模型。用户必须亲自选择，系统不会自动向其他服务商发送历史消息。自定义或能力未知的模型仍可尝试调用工具。对话输入框仍接收文字。具备视觉标记的模型可在用户逐次授权后接收浏览器局部截图。未声明视觉能力的模型可使用获批的本机 OCR 文字结果。
