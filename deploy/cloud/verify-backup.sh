#!/bin/sh
# Prove that a backup restores: load it into a throwaway PostgreSQL container (no network, removed afterwards) and count
# what came back. Never touches the production database. Run on the server as root: weekly by
# solinker-backup-verify.timer, and by `pnpm run deploy backup verify <server>`.
#   sh verify-backup.sh [archive]     default: the newest /var/backups/solinker/solinker-*.dump
# Writes the result to /var/backups/solinker/.verified (key=value, shown by pnpm run deploy status) and prints it.
set -eu
root=${SOLINKER_ROOT:-/opt/solinker}
directory=${SOLINKER_BACKUP_DIR:-/var/backups/solinker}
archive=${1:-$(ls -t "$directory"/solinker-*.dump 2> /dev/null | head -n 1)}
[ -n "$archive" ] && [ -s "$archive" ] || { echo "没有可验证的备份：${archive:-$directory 里没有 solinker-*.dump}" >&2; exit 1; }
# The same major version as production (compose.yaml), so the check says something about a real restore.
image=$(sed -n 's/^ *image: *\(postgres:[^ ]*\) *$/\1/p' "$root/compose.yaml" 2> /dev/null | head -n 1)
image=${image:-postgres:16-alpine}
name=solinker-verify-$$
trap 'docker rm -f "$name" > /dev/null 2>&1 || true' EXIT
trap 'exit 130' INT TERM HUP
started=$(date +%s)
docker run -d --name "$name" --network none --memory 1g -e POSTGRES_USER=solinker -e POSTGRES_DB=solinker \
  -e POSTGRES_PASSWORD=verify -v "$archive:/backup.dump:ro" "$image" > /dev/null
tries=0
# Only the final server listens on TCP; the one the image's init script runs first does not.
until docker exec "$name" pg_isready -h 127.0.0.1 -U solinker -d solinker > /dev/null 2>&1; do
  tries=$((tries + 1)); [ $tries -lt 90 ] || { echo '临时数据库没有就绪。' >&2; exit 1; }
  sleep 1
done
ok=1
docker exec "$name" pg_restore -U solinker -d solinker --no-owner --exit-on-error /backup.dump || ok=0
query() { docker exec "$name" psql -U solinker -d solinker -Atqc "$1" 2> /dev/null || true; }
tables=$(query "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")
users=$(query 'SELECT count(*) FROM public.users')
schema=$(query 'SELECT version FROM public.solinker_schema WHERE id = 1')
[ "${tables:-0}" -gt 0 ] || ok=0
result=$(printf 'time=%s\narchive=%s\nok=%s\ntables=%s\nusers=%s\nschema=%s\nseconds=%s\n' "$(date +%s)" \
  "$(basename "$archive")" "$ok" "${tables:-0}" "$users" "$schema" "$(($(date +%s) - started))")
(umask 077 && printf '%s\n' "$result" > "$directory/.verified.next") && mv "$directory/.verified.next" "$directory/.verified"
printf '%s\n' "$result"
[ "$ok" = 1 ] || { echo "备份 $archive 没能完整恢复。" >&2; exit 1; }
