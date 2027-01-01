# Cloud 部署手册

发布入口为仓库根目录的 `pnpm run deploy`。本机测试环境见[开发说明](../../docs/operations.md)。

## 服务器清单

全新检出没有默认远程目标。仅开发桌面端、使用本机测试库或构建桌面安装包时，无需配置服务器。

需要部署 Cloud 时，在本机创建 `.local-data/deploy/servers.json`，或用 `SOLIPAW_DEPLOY_SERVERS` 指向仓库外的 JSON 文件。显式指定的文件优先，读取失败会停止。下面的虚构地址需要换成自己的目标。

```json
{
  "servers": [
    {
      "name": "demo",
      "host": "deploy@demo.example.invalid",
      "role": "production",
      "domain": "demo.example.invalid",
      "primary": true
    }
  ],
  "retired": []
}
```

清单只保存目标信息，SSH 密钥由本机 SSH 管理。请保留退役记录，避免误选旧主机。[字段和校验规则](../../scripts/deploy/servers.mjs)包括可选的 Admin 与数据库隧道。请勿提交真实清单、登录凭据或运行日志。

## 发布计划

1. 确认要部署的提交、目标和现有运行版本。从 `pnpm run deploy --help` 查看 `--cloud`、`--electron` 和 `--electron-version` 的选项。发布 CLI 将本机构建、上传和切换分成不同阶段。
2. 核对新版本的 [迁移清单](../../apps/cloud/src/services/database-schema.ts)及部署计划输出。服务器 [deploy.sh](deploy.sh) 使用发布里的代码检查数据库状态及迁移影响。删除数据需要确认具体迁移；兼容性不足需要按计划处理维护窗口。发布前核对可恢复的备份。
3. 运行状态、健康和发布验证。Cloud 变更先于依赖它的新 Electron 发布。灰度和最低版本记录来自服务端更新策略。参见 [CLI](../../scripts/deploy/cli.mjs)、[部署实现](../../scripts/deploy/cloud.mjs)、[桌面发布规则](../../docs/operations.md)。

Cloud 发布只包含 `apps/cloud` 的账号页面、用户控制台、API 和所需依赖。官网由 [GitHub Pages 工作流](../../.github/workflows/pages.yml)单独部署。`apps/cloud/admin` 是独立运营后台，与 Electron 一起排除在公开站点的发布包之外。服务器继续使用原有 Compose 项目、`web` 服务和 `SOLINKER_WEB_PORT`。状态检查通过每个发布目录中的唯一 Next 构建标识识别版本，回滚沿用对应版本自带的 Compose 文件与部署脚本。

## 数据库变更

在 [Cloud 迁移目录](../../apps/cloud/src/migrations/) 追加迁移，在迁移索引和 `DATABASE_SCHEMA_VERSIONS` 同步登记。迁移的 `effect.compatible` 表明旧版本能否继续运行，涉及数据删除或不可逆改写时用 `effect.deletes` 写明影响。先运行 `pnpm test:cloud` 验证空库与升级路径，再按部署计划核对是否需要维护窗口。新库初始化与已有数据的处理边界见[数据库变更说明](../../docs/operations.md#数据库变更)。

## 新服务器

使用 CLI 的 `provision` 子命令确认目标、系统依赖和域名配置。有现有站点的数据时，`migrate-server --rehearse` 可使用备份做迁移演练，正式切换需要单独授权。全新环境在服务器运行 [provision.sh](provision.sh) 对应的配置步骤，设置 Compose 与 runtime 环境后再部署并验证启动。检查 [Dockerfile](Dockerfile)、[Compose 文件](compose.yaml)、[runtime 模板](runtime.env.example)、[环境配置来源](../../scripts/deploy/runtime-env.mjs)。

## 备份与回滚

- 用 CLI 的 `backup list`、`backup now`、`backup verify` 或 `backup copy` 查询、创建、演练恢复或转存。参见 [备份脚本](backup.sh)、[恢复验证](verify-backup.sh)、[备份定时器](solinker-backup.timer)。
- CLI 的 `rollback` 在目标版本上重新检查数据库兼容性，再执行该版本自带的部署脚本。记录回滚目标、数据库现状和确认过的发布计划。涉及回退数据库的操作，按目标恢复到隔离库验证后，再确认生产处置。参见 [回滚实现](../../scripts/deploy/ops.mjs)、[恢复脚本](restore.sh)。
- `status`、`logs` 和 `doctor` 用于查目标状态、部署日志、证书和健康。实际运行前确认目标来自本轮授权。参见 [命令定义](../../scripts/deploy/cli.mjs)、[健康探针](probe.sh)。
