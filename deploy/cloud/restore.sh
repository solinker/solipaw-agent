#!/bin/sh
# Replace the production database with a backup archive. Run on the server as root:
#   sh /opt/solinker/releases/<release>/restore.sh /var/backups/solinker/solinker-<time>.dump
# Stops web and leaves it stopped: then deploy the release that matches the backup with its own deploy.sh.
# deploy.sh calls this itself when a release fails to start after its migrations. The archive is restored into a new
# database that then takes the name `solinker`, so a failed restore leaves the current database as it was; the
# replaced one is kept as `solinker_replaced` until the next restore.
set -eu
archive=${1:?用法：restore.sh <备份文件>}
[ -s "$archive" ] || { echo "备份文件不存在或为空：$archive" >&2; exit 1; }
root=${SOLINKER_ROOT:-/opt/solinker}
project=${COMPOSE_PROJECT_NAME:-solinker-production}
if [ -z "${SOLINKER_LOCKED:-}" ]; then
  exec 9> "$root/.lock"
  flock -n 9 || { echo '另一个部署、恢复或备份正在进行，稍后再试。' >&2; exit 1; }
fi
container() { docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$1"; }
db=$(container db)
[ -n "$db" ] || { echo '数据库容器没有运行。' >&2; exit 1; }
admin() { docker exec -i -e PGOPTIONS="-c client_min_messages=warning" "$db" psql -U solinker -d postgres -v ON_ERROR_STOP=1 -Atq "$@"; }
docker exec -i "$db" pg_restore --list < "$archive" > /dev/null || { echo "备份文件无法读取：$archive" >&2; exit 1; }

web=$(container web)
[ -z "$web" ] || docker stop "$web" > /dev/null
echo "恢复 $archive 到新库 solinker_restoring …"
admin -c 'DROP DATABASE IF EXISTS solinker_restoring' -c 'CREATE DATABASE solinker_restoring'
if ! docker exec -i "$db" pg_restore -U solinker -d solinker_restoring --no-owner --exit-on-error < "$archive"; then
  admin -c 'DROP DATABASE IF EXISTS solinker_restoring' || true
  echo '恢复失败，现有数据库没有变化。' >&2
  exit 1
fi
# Cloud is stopped and the lock keeps backups and deploys out; end any leftover session before the names change.
admin -c 'DROP DATABASE IF EXISTS solinker_replaced' \
  -c "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = 'solinker' AND pid <> pg_backend_pid()" \
  -c 'ALTER DATABASE solinker RENAME TO solinker_replaced' \
  -c 'ALTER DATABASE solinker_restoring RENAME TO solinker' > /dev/null
echo "已恢复数据库；被替换的库保留为 solinker_replaced，web 保持停止。"
