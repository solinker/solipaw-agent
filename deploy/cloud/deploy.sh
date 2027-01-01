#!/bin/sh
# Deploy the release this script belongs to. Run on the server as root (pnpm run deploy does it over SSH):
#   sh /opt/solinker/releases/<release>/deploy.sh [--plan] [--accept-deletes=<migrations>]
#   --plan            say what a deploy would do (pending migrations, their effects, a rehearsal of them on a copy of
#                     the database) and change nothing but starting the database container if it is down
#   --accept-deletes  the pending migrations that delete user data, comma-separated; without it such migrations do not
#                     run. A list that names every one of them (in any order, more names allowed) accepts them.
#   --foreground      run in this process (reset.sh); otherwise the deploy runs in the background (its own systemd
#                     unit) with the output in $root/logs and this process only follows the log, so a dropped SSH
#                     connection stops the following, never the deploy half way
# Order: checks → rehearsal on a copy → backup → all pending migrations in one transaction → switch → health check
# (the container's own, then /api/app-version must serve this release's build).
#   No migrations: a release that fails its health check is replaced by the previous one again.
#   Migrations the running release can use (MigrationEffect.compatible): they run while it serves; a failed start
#   switches back to it, the database keeps the migrations.
#   Otherwise: web stops, then the backup, then the migrations; a failed migration rolls back and the previous release
#   starts again, a failed start restores that backup (restore.sh) and starts the previous release.
# Running an older release's deploy.sh is the rollback (refused when the database has migrations it cannot run on).
# Refused on a server migrate-server moved the site away from ($root/RETIRED).
# Every deploy appends one line to $root/history.log: time, release, result, mode, previous release, backup.
# Lines starting with an upper-case KEY= are for pnpm run deploy: DEPLOY_LOG, PLAN_MODE, PLAN_PENDING, ACCEPT_DELETES.
set -eu
run=follow
accept=
log=
for argument; do
  case $argument in
    --plan) run=plan ;;
    --foreground) run=foreground ;;
    --accept-deletes=*) accept=${argument#*=} ;;
    --log=*) log=${argument#*=}; run=foreground ;;
    *) echo "未知参数：$argument" >&2; exit 2 ;;
  esac
done
here=$(cd "$(dirname "$0")" && pwd -P)
. "$here/release.env"
release=$here/app
name=$(basename "$here")
root=${SOLINKER_ROOT:-/opt/solinker}
project=${COMPOSE_PROJECT_NAME:-solinker-production}
say() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*"; }

if [ "$run" = follow ]; then
  install -d -m 700 "$root/logs"
  log=$root/logs/deploy-$(date -u +%Y%m%dT%H%M%SZ)-$name.log
  (umask 077 && : > "$log")
  set -- --log="$log"
  [ -z "$accept" ] || set -- "$@" --accept-deletes="$accept"
  unit=
  if [ -d /run/systemd/system ] && command -v systemd-run > /dev/null 2>&1; then
    # A unit of its own, outside the SSH session: neither a hang-up nor logind's session cleanup reaches it.
    unit=solinker-deploy-$(date +%s)
    set -- --quiet --collect --unit="$unit" --setenv=HOME="${HOME:-/root}" /bin/sh "$here/deploy.sh" "$@"
    for variable in SOLINKER_ROOT SOLINKER_BACKUP_DIR COMPOSE_PROJECT_NAME; do
      eval "value=\${$variable:-}"
      [ -z "$value" ] || set -- "--setenv=$variable=$value" "$@"
    done
    systemd-run "$@"
  else
    setsid nohup sh "$here/deploy.sh" "$@" < /dev/null > /dev/null 2>&1 &
    pid=$!
  fi
  echo "DEPLOY_LOG=$log"
  say "部署在后台运行，断开连接不影响它；日志 ${log}，重新查看：sudo tail -f $log"
  tail -n +1 -f "$log" &
  follower=$!
  alive() { if [ -n "$unit" ]; then systemctl is-active --quiet "$unit"; else kill -0 "$pid" 2> /dev/null; fi; }
  while [ ! -e "$log.status" ] && alive; do sleep 1; done
  sleep 1
  kill "$follower" 2> /dev/null || true
  [ -e "$log.status" ] || { say '部署进程意外结束，没有写下结果；查看上面的日志。' >&2; exit 1; }
  exit "$(cat "$log.status")"
fi

work=$(mktemp -d)
rehearsing=false
changing=false
mode=
backup_file=
current_name=无
database=
container() { docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$1"; }
admin() { docker exec -i -e PGOPTIONS="-c client_min_messages=warning" "$(container db)" psql -U solinker -d postgres -v ON_ERROR_STOP=1 -Atq "$@"; }
record() {
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$name" "$1" "${mode:-?}" "$current_name" \
    "$(basename "${backup_file:-无}")" >> "$root/history.log" 2> /dev/null || true
}
cleanup() {
  code=$?
  if $rehearsing; then admin -c 'DROP DATABASE IF EXISTS solinker_rehearsal' > /dev/null 2>&1 || true; fi
  if $changing && [ "$code" != 0 ]; then record failed; fi
  rm -rf "$work"
  if [ -n "$log" ]; then echo "$code" > "$log.status"; fi
}
if [ -n "$log" ]; then exec >> "$log" 2>&1; fi
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
fail() { say "$*" >&2; exit 1; }

# Deploys, restores and backups take turns (reset.sh already holds the lock when it calls this).
if [ -z "${SOLINKER_LOCKED:-}" ]; then
  exec 9> "$root/.lock"
  flock -n 9 || fail '另一个部署、恢复或备份正在进行，稍后再试。'
  export SOLINKER_LOCKED=1
fi

# --- Checks: nothing below changes the server until the rehearsal has passed.
# migrate-server leaves RETIRED behind on the server it moved the site away from: its database stopped at the cut-over.
[ ! -f "$root/RETIRED" ] ||
  fail "这台服务器的站点已迁走（$(sed -n 's/^moved_to=//p' "$root/RETIRED")），数据库停在切换那一刻，不再部署；确需重新启用先删掉 $root/RETIRED。"
[ -d "$release/apps/cloud/.next" ] || fail "发布目录不完整：$release"
[ -f "$root/.env" ] && [ -f "$root/runtime.env" ] ||
  fail "缺少 $root/.env 或 $root/runtime.env：换服务器用 pnpm run deploy migrate-server 从旧服务器复制，全新部署见 deploy/cloud/README.md“新服务器”。"
grep -q '^PAYLOAD_SECRET=.' "$root/runtime.env" || fail "$root/runtime.env 没有 PAYLOAD_SECRET。"
# NEXT_PUBLIC_SERVER_URL is inlined at build time: a release built for another site must not run here.
if [ -n "${SERVER_URL:-}" ]; then
  served=$(sed -n 's/^NEXT_PUBLIC_SERVER_URL=//p' "$root/runtime.env" | tail -n 1)
  [ "${served%/}" = "${SERVER_URL%/}" ] ||
    fail "这个发布按 ${SERVER_URL} 构建，这台服务器的 runtime.env 是 NEXT_PUBLIC_SERVER_URL=${served:-（空）}：清单里的域名与服务器不一致。"
fi
label=$(docker image inspect --format '{{ index .Config.Labels "solinker.dependencies" }}' "$SOLINKER_IMAGE" 2> /dev/null) ||
  fail "服务器没有运行时镜像 ${SOLINKER_IMAGE}，请用 pnpm run deploy 重新上传。"
[ "$label" = "$DEPENDENCY_KEY" ] || fail "运行时镜像的依赖（${label}）与发布（${DEPENDENCY_KEY}）不一致。"
docker compose up --help 2> /dev/null | grep -q -- --wait-timeout || fail 'Docker Compose 太旧：需要 2.17 以上（up --wait-timeout）。'

setting() { sed -n "s/^$1=//p" "$root/.env" | tail -n 1; }
# Rewrite one key of .env through a temporary file, so a crash never leaves it half written.
write() {
  { grep -v "^$1=" "$root/.env" || true; echo "$1=$2"; } > "$root/.env.next"
  chmod 600 "$root/.env.next"
  mv "$root/.env.next" "$root/.env"
}
previous_image=$(setting SOLINKER_IMAGE)
previous_release=$(setting SOLINKER_RELEASE_DIR)
[ -z "$previous_release" ] || [ -d "$previous_release" ] || previous_release=
running_version=
if [ -n "$previous_release" ]; then
  current_name=$(basename "$(dirname "$previous_release")")
  # Releases before the migration runner carry no SCHEMA_VERSION: they only run on their exact version.
  running_version=$(sed -n 's/^SCHEMA_VERSION=//p' "$(dirname "$previous_release")/release.env")
fi
port=$(setting SOLINKER_WEB_PORT)
port=${port:-3100}
# The installed compose.yaml stays the running release's until this one is healthy.
live_compose=$root/compose.yaml
[ -f "$live_compose" ] || live_compose=$here/compose.yaml

# compose <file> <image> <artifact> <arguments>: the project in $root with that release mounted; $database switches
# one-off runs to the rehearsal copy (compose.yaml).
compose() {
  compose_file=$1 compose_image=$2 compose_artifact=$3
  shift 3
  env SOLINKER_IMAGE="$compose_image" SOLINKER_RELEASE_DIR="$compose_artifact" SOLINKER_DATABASE="${database:-solinker}" \
    docker compose --project-directory "$root" -f "$compose_file" "$@"
}
new() { compose "$here/compose.yaml" "$SOLINKER_IMAGE" "$release" "$@"; }
old() { compose "$live_compose" "$previous_image" "$previous_release" "$@"; }
# The release's migration runner (apps/cloud/scripts/migrate.ts) against $database.
migrate() { new run --rm -T --no-deps web node --import tsx scripts/migrate.ts "$@"; }

new config --quiet || fail "这个发布的 compose.yaml 不能用：$here/compose.yaml"
db_image=$(sed -n 's/^ *image: *\(postgres:[^ ]*\) *$/\1/p' "$here/compose.yaml" | head -n 1)
image_major=${db_image#postgres:}
image_major=${image_major%%[!0-9]*}
if docker volume inspect "${project}_database" > /dev/null 2>&1; then
  data_major=$(docker run --rm -v "${project}_database:/data:ro" --entrypoint cat "$db_image" /data/PG_VERSION 2> /dev/null || true)
  [ -z "$data_major" ] || [ "$data_major" = "$image_major" ] ||
    fail "数据目录是 PostgreSQL ${data_major}，这个发布用 ${db_image}：大版本升级不在部署里做（见 README“数据库大版本升级”）。"
fi
[ -n "$(container db)" ] || new up -d --wait db
web_running=false
[ -z "$(container web)" ] || web_running=true

set -- status
[ -z "$running_version" ] || set -- "$@" --running="$running_version"
migrate "$@" > "$work/status" || fail '读取迁移状态失败。'
value() { sed -n "s/^$1=//p" "$work/status"; }
pending=$(value pending)
deletes=$(value deletes)
problem=$(value problem)
[ -z "$problem" ] || fail "$problem"
[ "$(value admits)" = 1 ] ||
  fail "数据库已执行这个发布不认识、也不兼容它的迁移（$(value unknown)），不能切换到这个较旧的发布；需要回到它时先按 README“回滚”恢复备份。"
if [ -z "$pending" ]; then
  mode=switch
elif [ "$(value running_admits)" = 1 ] && $web_running; then
  mode=online
else
  mode=offline
fi

# Space for the rehearsal copy and the backup, with a margin: a full disk half way through is the worst place to stop.
megabytes() { df -Pk "$1" | awk 'NR == 2 { print int($4 / 1024) }'; }
size=$(admin -c "SELECT pg_database_size('solinker') / 1048576" 2> /dev/null || echo 0)
backups=${SOLINKER_BACKUP_DIR:-/var/backups/solinker}
install -d -m 700 "$backups"
need=$((size + 1024))
free=$(megabytes "$(docker info --format '{{.DockerRootDir}}' 2> /dev/null || echo /)")
[ "$free" -ge "$need" ] || fail "Docker 数据盘只剩 ${free} MB，演练与备份需要约 ${need} MB（数据库 ${size} MB）：先清理磁盘。"
free=$(megabytes "$backups")
[ "$free" -ge "$need" ] || fail "备份目录 $backups 只剩 ${free} MB，需要约 ${need} MB：先清理磁盘。"

say "发布 ${name}（数据库结构 ${SCHEMA_VERSION}），当前发布 ${current_name}。"
[ -z "$(value unknown)" ] || say "数据库有这个发布不认识的迁移（$(value unknown)），它们兼容这个发布，直接切换。"
case $mode in
  switch) say '没有待执行的迁移：备份，切换；新发布起不来时回到当前发布。' ;;
  online) say '待执行的迁移当前发布也能用：当前发布继续服务时迁移，再切换；新发布起不来时切回当前发布，不用恢复备份。' ;;
  offline) say '待执行的迁移当前发布不能用：停 web、备份、迁移、启动新发布，站点会停一会儿；迁移失败时回到当前发布，新发布起不来时用这份备份恢复数据库并回到当前发布。' ;;
esac
accepted=true
for migration in $(printf '%s' "$deletes" | tr ',' ' '); do
  case ",$accept," in *",$migration,"*) ;; *) accepted=false ;; esac
done
if ! $accepted; then
  say "其中会删除数据的迁移（说明见上）：$deletes"
  [ "$run" = plan ] || fail "确认后加 --accept-deletes=$deletes 重新执行；服务器没有任何变化。"
fi

rehearse() {
  say '演练：把数据库复制为 solinker_rehearsal，在副本上执行迁移 …'
  rehearsing=true
  admin -c 'DROP DATABASE IF EXISTS solinker_rehearsal' -c 'CREATE DATABASE solinker_rehearsal'
  docker exec "$(container db)" sh -c 'set -o pipefail
    pg_dump -U solinker -d solinker -Fc | pg_restore -U solinker -d solinker_rehearsal --no-owner --exit-on-error' ||
    fail '复制数据库失败，生产库没有任何变化。'
  database=solinker_rehearsal
  migrate up --report || fail '演练失败：迁移在副本上没有通过，生产库没有任何变化。'
  database=
  admin -c 'DROP DATABASE solinker_rehearsal'
  rehearsing=false
  say '演练通过。'
}
[ -z "$pending" ] || rehearse
if [ "$run" = plan ]; then
  echo "PLAN_MODE=$mode"
  echo "PLAN_PENDING=$pending"
  echo "ACCEPT_DELETES=$deletes"
  exit 0
fi

# --- Changes from here on.
changing=true
backup() {
  backup_file=$(sh "$here/backup.sh" | tail -n 1)
  [ -s "$backup_file" ] || fail '备份失败，没有做任何改动。'
  say "已备份：$backup_file"
}
start_previous() {
  if ! $web_running; then say 'web 在部署前就没有运行，保持停止。'; return; fi
  if [ -z "$previous_release" ]; then say '没有上一发布可以回去。'; return; fi
  if old up -d --wait --wait-timeout 300 db web; then say "已回到 ${current_name}。"; else say "回到 ${current_name} 也失败了，站点停着，需要人工处理。"; fi
}
# The release answers on the published port with its own build: the container is healthy and this is the build it serves.
serves() {
  [ -n "${BUILD_ID:-}" ] || return 0
  command -v curl > /dev/null 2>&1 || return 0
  tries=0
  while :; do
    body=$(curl -fsS --max-time 10 "http://127.0.0.1:$port/api/app-version" 2> /dev/null || true)
    case $body in *"\"build\":\"$BUILD_ID\""*) return 0 ;; esac
    tries=$((tries + 1))
    [ $tries -lt 6 ] || { say "127.0.0.1:$port/api/app-version 没有返回这个发布的构建 ${BUILD_ID}：${body:-无响应}"; return 1; }
    sleep 5
  done
}
case $mode in
  offline)
    # The running release passed its schema check at start; it stops before the schema changes, and the backup is
    # taken after it stopped so that restoring it loses nothing.
    if $web_running; then say '停止 web …'; new stop web; fi
    backup
    say '迁移（一个事务）…'
    if ! migrate up; then
      say '迁移失败，事务已回滚，数据库没有变化。'
      start_previous
      exit 1
    fi
    ;;
  online)
    backup
    say '迁移（一个事务，当前发布继续服务；等锁超过 10 秒就放弃）…'
    migrate up --lock-timeout=10s || fail '迁移失败，事务已回滚，数据库没有变化，当前发布继续服务。'
    ;;
  switch) backup ;;
esac

say "启动 ${name}，等待健康检查 …"
if ! { new up -d --wait --wait-timeout 300 db web && serves; }; then
  new logs --tail 80 web >&2 || true
  if [ "$mode" = offline ]; then
    say "新发布没有通过健康检查；数据库已迁移、当前发布用不了，用部署前的备份恢复 …"
    new stop web || true
    if sh "$here/restore.sh" "$backup_file"; then
      start_previous
    else
      say "恢复失败，站点停着：按 README“回滚”用 $backup_file 手动恢复。"
    fi
  else
    say '新发布没有通过健康检查。'
    start_previous
  fi
  exit 1
fi

write SOLINKER_IMAGE "$SOLINKER_IMAGE"
write SOLINKER_RELEASE_DIR "$release"
changing=false
record ok
# compose.yaml and the timers' scripts follow the release once it runs; the replaced copies stay in the release directory.
for file in compose.yaml backup.sh verify-backup.sh; do
  [ -f "$here/$file" ] || continue
  cmp -s "$here/$file" "$root/$file" && continue
  note=
  if [ -f "$root/$file" ]; then cp -p "$root/$file" "$here/$file.replaced"; note="（原文件：$here/$file.replaced）"; fi
  install -m "$([ "$file" = compose.yaml ] && echo 600 || echo 700)" "$here/$file" "$root/$file"
  say "已放入 $root/$file$note"
done
new ps
# The egress rules name the web network's subnet; reload them in case compose recreated the network.
if systemctl is-enabled --quiet solinker-egress.service 2> /dev/null; then
  systemctl restart solinker-egress.service || say '⚠ 出站限制没有重新加载：sudo systemctl status solinker-egress'
fi

# Release files carry fixed mtimes; the directory's own mtime records when it was last deployed.
touch "$here"
# Keep the five most recently deployed releases (and the previous one); drop runtime images none of them uses.
for directory in $(ls -dt "$root"/releases/*/ | tail -n +6); do
  directory=${directory%/}
  [ "$directory/app" = "$previous_release" ] || [ "$directory" = "$here" ] || rm -rf "$directory"
done
for unused in $(docker image ls solinker-runtime --format '{{.Repository}}:{{.Tag}}'); do
  grep -qxF "SOLINKER_IMAGE=$unused" "$root"/releases/*/release.env || docker image rm "$unused" > /dev/null || true
done
for old_log in $(ls -t "$root"/logs/deploy-*.log 2> /dev/null | tail -n +21); do rm -f "$old_log" "$old_log.status"; done
say "已切换到 ${name}（上一发布：${current_name}）。"
