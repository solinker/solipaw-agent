#!/bin/sh
# Delete ALL production data and rebuild the database from this release's migrations, then deploy it.
# Only for the first deployment or an explicitly approved clean-up. Run on the server as root:
#   sh /opt/solinker/releases/<release>/reset.sh --delete-all-data
set -eu
[ "${1:-}" = --delete-all-data ] || { echo '会删除全部生产数据；确认后加 --delete-all-data 重新执行。' >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd -P)
. "$here/release.env"
root=${SOLINKER_ROOT:-/opt/solinker}
exec 9> "$root/.lock"
flock -n 9 || { echo '另一个部署、恢复或备份正在进行，稍后再试。' >&2; exit 1; }
export SOLINKER_LOCKED=1
# This release's compose.yaml: on the first deployment $root has none yet.
compose() {
  env SOLINKER_IMAGE="$SOLINKER_IMAGE" SOLINKER_RELEASE_DIR="$here/app" \
    docker compose --project-directory "$root" -f "$here/compose.yaml" "$@"
}
compose up -d --wait db
echo "清库前备份：$(sh "$here/backup.sh" | tail -n 1)"
compose stop web
compose exec -T db psql -U solinker -d solinker -v ON_ERROR_STOP=1 \
  -c 'DROP SCHEMA public CASCADE' -c 'CREATE SCHEMA public'
sh "$here/deploy.sh" --foreground
echo '数据库已按当前迁移重建。初始配置数据用 pnpm run deploy seed <服务器> 从本机开发库导入。'
