#!/bin/sh
# Read-only look at one server for pnpm run deploy (status, doctor, sync, rollback, migrate-server). The CLI sends this
# file over SSH on stdin and runs it as root; it works on a server in any state, from bare to running, and changes
# nothing. Output: key=value lines (scripts/deploy/probe.mjs parses them). Never prints a secret: PAYLOAD_SECRET only
# as a 16-character SHA-256 prefix, which migrate-server compares between two servers.
set -u
root=${SOLINKER_ROOT:-/opt/solinker}
project=${COMPOSE_PROJECT_NAME:-solinker-production}
backups=${SOLINKER_BACKUP_DIR:-/var/backups/solinker}
kv() { printf '%s=%s\n' "$1" "$(printf '%s' "$2" | tr '\n\t' '  ')"; }
has() { command -v "$1" > /dev/null 2>&1; }

kv probe 1
. /etc/os-release 2> /dev/null && kv os "${PRETTY_NAME:-}"
kv arch "$(dpkg --print-architecture 2> /dev/null || uname -m)"
kv now "$(date +%s)"
kv timezone "$(timedatectl show -p Timezone --value 2> /dev/null || true)"
kv memory_available_mb "$(awk '/^MemAvailable:/ { print int($2 / 1024) }' /proc/meminfo 2> /dev/null)"
kv swap_mb "$(awk '/^SwapTotal:/ { print int($2 / 1024) }' /proc/meminfo 2> /dev/null)"
kv disk_free_mb "$(df -Pk / | awk 'NR == 2 { print int($4 / 1024) }')"

docker_ok=false
if has docker && docker info > /dev/null 2>&1; then
  docker_ok=true
  kv docker "$(docker version --format '{{.Server.Version}}' 2> /dev/null)"
  kv compose "$(docker compose version --short 2> /dev/null)"
  if docker compose up --help 2> /dev/null | grep -q -- --wait-timeout; then kv compose_wait 1; else kv compose_wait 0; fi
  kv docker_free_mb "$(df -Pk "$(docker info --format '{{.DockerRootDir}}')" | awk 'NR == 2 { print int($4 / 1024) }')"
else
  kv docker ''
fi
for tool in rsync curl flock nginx certbot; do if has $tool; then kv "tool_$tool" 1; else kv "tool_$tool" 0; fi; done

if [ -d "$root" ]; then kv root 1; else kv root 0; fi
[ ! -f "$root/RETIRED" ] || kv moved_to "$(sed -n 's/^moved_to=//p' "$root/RETIRED")"
if [ -f "$root/.env" ]; then kv env 1; else kv env 0; fi
setting() { sed -n "s/^$1=//p" "$root/.env" 2> /dev/null | tail -n 1; }
port=$(setting SOLINKER_WEB_PORT)
port=${port:-3100}
kv port "$port"
if [ -f "$root/runtime.env" ]; then
  kv runtime 1
  kv server_url "$(sed -n 's/^NEXT_PUBLIC_SERVER_URL=//p' "$root/runtime.env" | tail -n 1)"
  secret=$(sed -n 's/^PAYLOAD_SECRET=//p' "$root/runtime.env" | tail -n 1)
  if [ -n "$secret" ]; then kv secret "$(printf '%s\n' "$secret" | sha256sum | cut -c1-16)"; else kv secret ''; fi
else
  kv runtime 0
fi

# The release in service (.env), then every release directory, the most recently deployed first.
# A release contains a single top-level Next app. Its directory name can change between releases.
release_build() {
  set -- "$1"/app/apps/*/.next/BUILD_ID
  [ "$#" -eq 1 ] && [ -f "$1" ] && cat "$1"
}
current=$(setting SOLINKER_RELEASE_DIR)
[ -z "$current" ] || kv release "$(basename "$(dirname "$current")")"
index=0
for directory in $(ls -dt "$root"/releases/*/ 2> /dev/null); do
  directory=${directory%/}
  file=$directory/release.env
  complete=0
  build=$(release_build "$directory" 2> /dev/null || true)
  [ -f "$file" ] && [ -n "$build" ] && complete=1
  schema=$(sed -n 's/^SCHEMA_VERSION=//p' "$file" 2> /dev/null)
  url=$(sed -n 's/^SERVER_URL=//p' "$file" 2> /dev/null)
  image=$(sed -n 's/^SOLINKER_IMAGE=//p' "$file" 2> /dev/null)
  kv "releases.$index" "$(basename "$directory")|$(stat -c %Y "$directory")|$complete|$build|$schema|$url|$image"
  index=$((index + 1))
done

if $docker_ok; then
  for service in db web; do
    id=$(docker ps -aq --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$service" | head -n 1)
    if [ -n "$id" ]; then
      kv "$service" "$(docker inspect --format '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}|{{.State.StartedAt}}|{{.Config.Image}}' "$id")"
    else
      kv "$service" absent
    fi
  done
  db=$(docker ps -q --filter "label=com.docker.compose.project=$project" --filter label=com.docker.compose.service=db | head -n 1)
  if [ -n "$db" ]; then
    kv database_mb "$(docker exec "$db" psql -U solinker -d postgres -Atqc "SELECT pg_database_size('solinker') / 1048576" 2> /dev/null)"
    kv schema "$(docker exec "$db" psql -U solinker -d solinker -Atqc 'SELECT version FROM public.solinker_schema WHERE id = 1' 2> /dev/null)"
  fi
  if docker network inspect "${project}_web" > /dev/null 2>&1; then kv web_network 1; else kv web_network 0; fi
fi
if has curl; then
  body=$(curl -fsS --max-time 8 "http://127.0.0.1:$port/api/app-version" 2> /dev/null || true)
  kv live_build "$(printf '%s' "$body" | sed -n 's/.*"build":"\([^"]*\)".*/\1/p')"
  kv live_contract "$(printf '%s' "$body" | sed -n 's/.*"contract":\([0-9]*\).*/\1/p')"
fi

# Deploys, restores and backups share one lock; a deploy also has its own systemd unit. Look at /proc/locks rather
# than trying the lock: taking it even for a moment could make a deploy starting just then give up.
if [ -f "$root/.lock" ]; then
  inode=$(stat -c %i "$root/.lock")
  if grep -q ":$inode " /proc/locks 2> /dev/null; then kv lock busy; else kv lock free; fi
fi
kv deploying "$(systemctl list-units --type=service --state=active --no-legend --plain 'solinker-deploy-*' 2> /dev/null | awk '{ print $1 }' | head -n 1)"
kv deploy_log "$(ls -t "$root"/logs/deploy-*.log 2> /dev/null | head -n 1)"
index=0
tail -n 10 "$root/history.log" 2> /dev/null | while IFS= read -r line; do
  kv "history.$index" "$(printf '%s' "$line" | tr '\t' '|')"
  index=$((index + 1))
done

newest=$(ls -t "$backups"/solinker-*.dump 2> /dev/null | head -n 1)
kv backup_count "$(ls "$backups"/solinker-*.dump 2> /dev/null | wc -l | tr -d ' ')"
if [ -n "$newest" ]; then
  kv backup_last "$(basename "$newest")|$(stat -c %Y "$newest")|$(stat -c %s "$newest")"
fi
if [ -f "$backups/.verified" ]; then
  sed -n 's/^\([a-z_]*\)=\(.*\)$/verify_\1=\2/p' "$backups/.verified"
fi
for unit in solinker-backup.timer solinker-backup-verify.timer solinker-egress.service nginx.service certbot.timer; do
  key=$(printf '%s' "$unit" | tr '.-' '__')
  kv "unit_$key" "$(systemctl is-active "$unit" 2> /dev/null || true)"
done
if has iptables; then kv egress_rules "$(iptables -S DOCKER-USER 2> /dev/null | grep -c solinker-egress)"; fi

site=/etc/nginx/sites-enabled/solinker.conf
if [ -f "$site" ]; then
  kv site_domain "$(awk '$1 == "server_name" { sub(/;$/, "", $2); print $2; exit }' "$site")"
fi
url=$(sed -n 's/^NEXT_PUBLIC_SERVER_URL=//p' "$root/runtime.env" 2> /dev/null | tail -n 1)
domain=${url#*://}
domain=${domain%%/*}
# The certificate Nginx actually serves for the domain, whichever site provides it: Let's Encrypt from provision, or a
# hand-written site with a CDN origin certificate (Cloudflare Origin CA).
if [ -n "$domain" ] && has openssl; then
  served=$(echo | timeout 10 openssl s_client -connect 127.0.0.1:443 -servername "$domain" 2> /dev/null |
    openssl x509 -noout -enddate -issuer -nameopt multiline,-esc_msb 2> /dev/null || true)
  end=$(printf '%s\n' "$served" | sed -n 's/^notAfter=//p')
  if [ -n "$end" ]; then
    kv site_https 1
    kv cert_end "$(date -d "$end" +%s 2> /dev/null)"
    kv cert_issuer "$(printf '%s\n' "$served" | sed -n 's/^ *organizationName *= *//p' | head -n 1)"
  else
    kv site_https 0
  fi
fi
kv ssh_password "$(sshd -T 2> /dev/null | awk '$1 == "passwordauthentication" { print $2 }')"
kv ufw "$(ufw status 2> /dev/null | head -n 1 | awk '{ print $2 }')"
