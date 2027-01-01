# 开发与发布

- `pnpm dev` 默认只启 Electron，可同时选择 Cloud 和 Admin。日常开发选本机数据库。连接正式 API 或数据库走启动器的独立目标。参见 [目标选择](../scripts/dev-targets.mjs)、[本机初始化](../scripts/setup-local.mjs)。
- `pnpm check` 运行类型检查与 lint。依赖构建由 Turbo 按工作区关系执行。参见 [工作区构建](../turbo.json)。
- 发布使用 `pnpm run deploy`。Cloud 与 Electron 分阶段发布，部署前核对数据库兼容性、桌面契约和安装包。备份、回滚和服务器迁移入口见 [部署手册](../deploy/cloud/README.md)。
- 运行时配置字段参见 [模板](../deploy/cloud/runtime.env.example)。公开安装包和内核由 GitHub Releases 提供。配置同步和用户扩展使用私有 S3 兼容存储，需支持条件写入、SHA-256 校验和未启用版本控制的桶。

## 官网和下载发布

本仓库首发提供源码。安装包、更新和浏览器内核使用[发行配置](../packages/contracts/src/desktop-release.ts)中的独立渠道。公开仓库的推送只运行 CI，桌面发布工作流限发行仓库使用。

- [官网静态文件](../apps/site/)可在本机直接预览。要部署独立站点，请先配置站点地址和下载目标，在 Settings → Pages 选择 GitHub Actions，再手动运行 [Pages 工作流](../.github/workflows/pages.yml)。
- 本地交互检查需要 Playwright Chromium，首次可用 `pnpm exec playwright-core install chromium --only-shell` 安装。运行 `pnpm test:site` 检查子路径、中英文、窄屏和限流场景。运行 `pnpm test:releases` 检查更新地址、文件校验和内核解析，测试不会发布或下载真实安装包。

### 桌面发布

1. 在 Mac 上执行 `pnpm run deploy --electron build --electron-version patch` 生成下一版，也可以手动更新 [桌面版本号](../apps/electron/package.json)后用 `--electron-version current` 构建。默认构建两种 macOS 架构、Windows x64 与 Linux x64。沿用 macOS ad-hoc 签名和未签名的 Windows、Linux 包。
2. 确认源码和版本号已提交，在同一提交上创建并推送 `desktop-v<版本>` 标签。可在发行仓库的 Actions 中手动运行 [Desktop release](../.github/workflows/desktop-release.yml)，从 `main` 发起并输入不带前缀的版本号。工作流检出该标签，在 macOS 上重新打包和发布。

   若在本地发布，请使用有该仓库发布权限的 [GitHub CLI](https://cli.github.com/manual/gh_release_create)。用 `pnpm run deploy --electron upload --dry-run` 核对标签和计划，再用 `pnpm run deploy --electron upload` 发布该提交的暂存产物。已有标签时也可直接用 `pnpm run deploy --electron release` 重新构建并发布。命令不会提交代码或推送标签。
3. [发布脚本](../apps/electron/scripts/publish-github.mjs)复核分发审计与安装包摘要，创建草稿并比对每个附件的大小与 SHA-256，全部匹配后才公开。四个平台齐全时标记为最新正式版，部分平台仅作为预发布版。上传中断时先检查 GitHub 草稿和附件，已有发布不会被覆盖。不要把本机审计报告、配置文件或用户数据附到 Release。
4. 官网和应用安装包直接从 GitHub 下载。客户端默认跟随最新正式版，Cloud 最多缓存清单一分钟。需要灰度时先在 Admin 固定全平台稳定版本，再配置候选版本、分组比例或最低版本。也可单独使用 `pnpm run deploy --electron rollout`。切换已有环境前，核对旧策略里固定的版本均有对应 GitHub 清单。旧客户端若仍依赖已移除的下载接口，需从 GitHub 手动安装新版。

### 浏览器内核

内核发布方在发行仓库创建预发布版，标签为 `browser-<里程碑>-<详细版本>`，例如 `browser-m159-159.0.8154.59`。附上 `version.json` 与 `solibrowser-<平台>.zip`，清单字段、可执行文件路径、大小和摘要遵循[内核契约](../packages/contracts/src/browser-kernel-release.ts)。不得标记为最新正式版。确认有权公开分发后上传，在 Admin 启用相同的版本和平台。桌面用户仍需登录以在应用内查询内核，启动授权规则保持不变。

## 数据库变更

使用 `pnpm db:migrate` 和[统一迁移器](../apps/cloud/src/services/migration-runner.ts)。冻结的基线和历史迁移保持不变。迁移器先在同一事务内取得锁并检查 public 模式。只有从空库开始完整执行基线时，`20261229_170000_cloud_workspace` 才会移除旧工作台、钱包、计费和存储计量的历史结构。已有数据库升级时保留原表、字段及数据。服务不再读取或更新历史计费信息。线上数据清理需单独决定。

该迁移保守地声明为不兼容，发布前应演练升级与回滚并预留维护窗口。旧版依赖远程工作台页面的客户端需要提前安排本地工作台版本的更新。站点停用旧路由，用户控制台入口为 `/dashboard`。已部署服务的 Compose 服务名、`SOLIPAW_WEB_URL`、`SOLIPAW_WEB_BUILD_DIR`、`/api/desktop` 和本地数据路径保持原值。

## 桌面登录联调

桌面端使用邮箱六位验证码、Google 或 GitHub。部署前先将数据库迁移到当前版本，包括 `20261229_150000_desktop_auth`，再发布 Cloud 登录接口和桌面客户端。沿用邮件、Google 与人机验证配置。GitHub 登录和首次创建账号由 `GITHUB_AUTH_ENABLED`、`GITHUB_REGISTRATION_ENABLED` 分别控制，服务端配置 `GITHUB_CLIENT_ID` 和 `GITHUB_CLIENT_SECRET`。OAuth 应用的回调地址使用 `NEXT_PUBLIC_SERVER_URL` 对应来源下的 `/api/account/github/callback`。第三方凭据仅放在服务端。

[认证集成测试](../apps/cloud/tests/desktop-auth.test.mjs)需要独立临时 PostgreSQL，邮件、验证码服务和 OAuth 上游均使用模拟响应。运行方法和数据库隔离条件见文件开头。官方服务不可用时仍可进入本机工作空间。

## m159 启动授权

Electron 只对声明支持 `launch_auth.protocol_version = 2` 的 Chromium 内核申请在线授权。以二进制能力声明为准，同一版本号的旧包可能没有这个协议。编辑和保存配置不占名额。Core 对即将写入临时配置的原始 UTF-8 字节计算 SHA-256，用 `POST /api/browser/key` 申请一次性 Key。Core 通过目标子进程的 `SOLIBROWSER_KEY` 传递，V2 不申请旧配置票据。内核直连 `POST /api/browser/leases/acquire`、`renew`、`release`。浏览器资料、代理密码、配置明文不随授权请求发送。授权服务会收到设备标识摘要和直连 IP。

- 注册时分配免费授权，已有账号和游客在首次启动时可自动创建授权。每次启动申请的凭据限用一次，有效期 60 秒。并发上限按授权和设备分别计算，免费授权默认 1 个。不同主进程分别占用，窗口、标签和复用已启动的配置不新增占用。
- 申请与续期的响应使用 Ed25519 签名，绑定授权、设备、实例、版本、配置摘要和每次请求的随机数。租约有效期为 90 秒，内核约每 30 秒续期，正常关闭时释放。意外退出后过期记录不计入额度。授权连接长时间中断或撤销授权会导致内核关闭，发布前应评估可用性和断线提示。
- 在 Admin 的「账号与设备」打开用户详情，使用「并发授权」查看当前活跃数量、设备数量、调整上限或停用。调整会记录管理员、原因和变更版本。调低上限只限制新启动，停用会拒绝续期。
- 先按顺序应用包含 `20261229_180000_browser_lease_v2` 的全部迁移，配置稳定的 `PAYLOAD_SECRET` 和可信反向代理覆盖的 `TRUSTED_CLIENT_IP_HEADER`，再发布 Cloud、Admin、Electron 和对应内核。生产内核固定请求 `https://solipaw.com/api/browser/leases/`，需要确保所有节点连接同一 PostgreSQL 数据库。新的授权路由不应被缓存或重定向。
- 正式环境在 Cloud 配置 `BROWSER_LEASE_SIGNING_KID` 与 `BROWSER_LEASE_SIGNING_KEY`，生产标识为 `so-prod-2026-11`。Cloud 校验签名私钥与内核已有生产公钥一致。签名类型固定为 `solibrowser-lease-v2`，不能把旧配置票据当作租约。配置见[服务模板](../deploy/cloud/runtime.env.example)。开发与测试仅在回环地址使用临时签名身份。
- 本地联调用 m159 Dev，Cloud 绑定 127.0.0.1，Electron 通过 `SOLIPAW_WEB_URL` 指向该服务。Core 只为回环开发服务传递授权端口和临时验签公钥。多个开发进程需配置一致的开发签名身份 `so-dev-lease-v2`，单进程可使用内存中的临时签名对。不要在本地服务测试中使用生产 Key。

### 自动验收

完整回归使用 `pnpm test:cloud`，需要 Docker。它在隔离的 PostgreSQL 中检查新库和升级、验证码与 OAuth 交接、快照与扩展上传、并发授权。邮件、OAuth 和对象存储均使用测试替身。指定 `SOLIPAW_TEST_BROWSER_EXECUTABLE` 即可加入真实内核测试。

仅运行迁移、并发授权和 m159 FingerprintDev 启动测试时，在仓库根目录执行以下命令。

```sh
SOLIPAW_TEST_BROWSER_EXECUTABLE="/绝对路径/FingerprintDev/SoliBrowser.app/Contents/MacOS/SoliBrowser" pnpm test:browser-leases
```

脚本创建独立的 PostgreSQL 16 临时容器，执行迁移，使用实际 Cloud 路由和临时账号测试授权，再用 Electron Core 启动真实无头内核。结束时移除测试容器。不传可执行文件时只运行服务端和迁移检查，真实启动会标为跳过。
