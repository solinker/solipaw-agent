#!/bin/sh
# Back up the production database and print the archive's path. Runs daily (solinker-backup.timer), from deploy.sh and
# reset.sh before they change anything, and from `pnpm run deploy backup now`. Keeps SOLINKER_BACKUP_DAYS days (7).
set -eu
umask 077
root=${SOLINKER_ROOT:-/opt/solinker}
directory=${SOLINKER_BACKUP_DIR:-/var/backups/solinker}
project=${COMPOSE_PROJECT_NAME:-solinker-production}
days=${SOLINKER_BACKUP_DAYS:-7}
# Backups, deploys and restores take turns; a script started by one of them already holds the lock.
if [ -z "${SOLINKER_LOCKED:-}" ]; then
  exec 9> "$root/.lock"
  flock -w 3600 9 || { echo '一小时内没有等到正在进行的部署或恢复结束，本次不备份。' >&2; exit 1; }
fi
db=$(docker ps -q --filter "label=com.docker.compose.project=$project" --filter label=com.docker.compose.service=db)
[ -n "$db" ] || { echo '数据库容器没有运行，无法备份。' >&2; exit 1; }
install -d -m 700 "$directory"
temporary=$(mktemp "$directory/.backup.XXXXXX")
trap 'rm -f "$temporary"' EXIT
trap 'exit 130' INT TERM HUP
docker exec "$db" pg_dump -U solinker -d solinker -Fc > "$temporary"
test -s "$temporary"
docker exec -i "$db" pg_restore --list < "$temporary" > /dev/null
archive=$directory/solinker-$(date -u +%Y%m%dT%H%M%SZ).dump
mv "$temporary" "$archive"
find "$directory" -name 'solinker-*.dump' -type f -mtime +"$days" -delete
echo "$archive"
