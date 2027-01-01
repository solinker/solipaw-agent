#!/bin/sh
# Prepare an Ubuntu or Debian server (x86_64 or arm64) for the Cloud deployment. Runs on the server as root; start it
# from the development machine with `pnpm run deploy provision <server>`, which copies this directory's files to a
# temporary directory there and runs:
#   sh provision.sh --domain <domain> [--issue-cert [--email address]] [--keep-password-login] [--key-login]
#                   [--timezone Asia/Shanghai] [--swap 4G|0]
# Every step checks what is already in place, so it can run again (and should, after the first deploy: that enables the
# backup timers and loads the egress rules). It never writes runtime.env and never touches the database.
#   system      time zone, swap (--swap 0 for none), unattended security updates
#   Docker      Engine and Compose from download.docker.com, logs capped, live restore
#   /opt/solinker  .env with a new database password; runtime.env is left to you (migrate-server copies it)
#   Nginx       the site for --domain, HTTPS once its certificate exists; Certbot reloads Nginx after renewing
#   ufw         SSH, 80 and 443 only
#   SSH         password login off, root only with a key (--key-login says key login was just used; not with
#               --keep-password-login)
#   systemd     daily backup, weekly backup check, egress rules: once a deploy has put their inputs in place
# The last line is PROVISION_READY=<0|1>: 1 when nothing is left for the operator to do.
set -eu
issue_cert=false
keep_password=false
key_login=false
email=
domain=
timezone=Asia/Shanghai
swap=4G
while [ $# -gt 0 ]; do
  case $1 in
    --issue-cert) issue_cert=true; shift ;;
    --keep-password-login) keep_password=true; shift ;;
    --key-login) key_login=true; shift ;;
    --email) email=${2:?--email 需要一个值}; shift 2 ;;
    --domain) domain=${2:?--domain 需要一个值}; shift 2 ;;
    --timezone) timezone=${2:?--timezone 需要一个值}; shift 2 ;;
    --swap) swap=${2:?--swap 需要一个值}; shift 2 ;;
    *) echo "未知参数：$1" >&2; exit 2 ;;
  esac
done
step() { printf '\n== %s\n' "$*"; }
note() { printf '   %s\n' "$*"; }
fail() { printf '✗ %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail '需要以 root 运行。'
[ -n "$domain" ] || fail '需要 --domain。'
case $domain in *[!a-z0-9.-]*) fail "域名只能有小写字母、数字、点和连字符：$domain" ;; esac
here=$(cd "$(dirname "$0")" && pwd)
root=/opt/solinker
project=solinker-production
. /etc/os-release
case ${ID:-} in ubuntu|debian) ;; *) fail "只支持 Ubuntu 与 Debian，这台是 ${PRETTY_NAME:-未知系统}。" ;; esac
architecture=$(dpkg --print-architecture)
case $architecture in amd64|arm64) ;; *) fail "运行时镜像只构建 amd64 与 arm64，这台是 ${architecture}。" ;; esac
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
ready=true

step "系统（${PRETTY_NAME}，${architecture}）"
[ "$(timedatectl show -p Timezone --value 2> /dev/null)" = "$timezone" ] || timedatectl set-timezone "$timezone"
note "时区 ${timezone}：每日备份在当地 03:20 左右"
if [ "$swap" != 0 ]; then
  if [ -z "$(swapon --show --noheadings)" ]; then
    [ -f /swapfile ] || fallocate -l "$swap" /swapfile 2> /dev/null ||
      dd if=/dev/zero of=/swapfile bs=1M count="$(numfmt --from=iec "$swap" | awk '{ print int($1 / 1048576) }')" status=none
    chmod 600 /swapfile
    mkswap /swapfile > /dev/null
    swapon /swapfile
  fi
  if swapon --show=NAME --noheadings | grep -qx /swapfile && ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
  echo 'vm.swappiness=10' > /etc/sysctl.d/90-solinker.conf
  sysctl -q -p /etc/sysctl.d/90-solinker.conf
  note "swap $(swapon --show=SIZE --noheadings | head -n 1 | tr -d ' ')，swappiness 10"
else
  note '不设置 swap（--swap 0）'
fi
apt-get update -q > /dev/null
apt-get install -y -q ca-certificates curl gnupg openssl rsync sudo util-linux iptables nginx certbot ufw \
  unattended-upgrades > /dev/null
# Security updates only (the default origins); Docker's own repository is not among them, so it never restarts by itself.
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
note '已安装 Nginx、Certbot、rsync、curl、ufw，打开自动安全更新'

step 'Docker'
if ! command -v docker > /dev/null 2>&1 || ! docker compose version > /dev/null 2>&1; then
  install -m 755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$architecture signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID ${VERSION_CODENAME:?} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q > /dev/null
  apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin > /dev/null
fi
if [ ! -f /etc/docker/daemon.json ]; then
  install -d -m 755 /etc/docker
  printf '{\n  "log-driver": "json-file",\n  "log-opts": { "max-size": "10m", "max-file": "3" },\n  "live-restore": true\n}\n' \
    > /etc/docker/daemon.json
  systemctl restart docker
fi
systemctl enable -q --now docker
docker compose up --help 2> /dev/null | grep -q -- --wait-timeout || fail 'Docker Compose 太旧：deploy.sh 需要 2.17 以上。'
note "Docker $(docker version --format '{{.Server.Version}}')，Compose $(docker compose version --short)"

step "$root"
install -d -m 700 "$root" "$root/logs" "$root/releases"
if [ -f "$root/.env" ]; then
  note '.env 已存在，不改动'
else
  (umask 077 && printf '%s\nSOLINKER_WEB_PORT=3100\nPOSTGRES_PASSWORD=%s\n' \
    '# SOLINKER_IMAGE and SOLINKER_RELEASE_DIR are written by deploy.sh.' "$(openssl rand -hex 24)" > "$root/.env")
  note '已创建 .env：新生成的数据库密码，Cloud 本机端口 3100'
fi
port=$(sed -n 's/^SOLINKER_WEB_PORT=//p' "$root/.env" | tail -n 1)
if [ ! -f "$root/runtime.env" ]; then
  ready=false
  note '✗ 还没有 runtime.env：换服务器由 migrate-server 从旧服务器原样复制（PAYLOAD_SECRET 必须一致），全新部署按 deploy/cloud/runtime.env.example 创建'
elif ! grep -q '^PAYLOAD_SECRET=.' "$root/runtime.env"; then
  ready=false
  note '✗ runtime.env 的 PAYLOAD_SECRET 是空的'
else
  chmod 600 "$root/runtime.env"
  served=$(sed -n 's/^NEXT_PUBLIC_SERVER_URL=//p' "$root/runtime.env" | tail -n 1)
  case ${served%/} in
    "https://$domain"|"http://$domain") note "runtime.env 已就绪（${served}）" ;;
    *) ready=false; note "✗ runtime.env 的 NEXT_PUBLIC_SERVER_URL 是 ${served:-（空）}，这台服务器的域名是 $domain" ;;
  esac
fi

step "Nginx（$domain）"
# The proxy follows the Cloud port in .env.
sed "s/127.0.0.1:3100/127.0.0.1:${port:-3100}/" "$here/nginx-proxy.conf" > /etc/nginx/snippets/solinker-proxy.conf
install -d -m 755 /var/www/solinker-acme
site=/etc/nginx/sites-available/solinker.conf
use_site() {
  [ ! -f "$site" ] || cp -p "$site" "$site.previous"
  sed "s/__DOMAIN__/$domain/g" "$here/$1" > "$site"
  chmod 644 "$site"
  ln -sf "$site" /etc/nginx/sites-enabled/solinker.conf
  if ! nginx -t -q; then
    if [ -f "$site.previous" ]; then mv "$site.previous" "$site"; else rm -f "$site" /etc/nginx/sites-enabled/solinker.conf; fi
    fail "Nginx 配置检查没有通过，已撤回：$1"
  fi
  rm -f "$site.previous"
  systemctl enable -q nginx
  systemctl reload-or-restart nginx
}
certificate=/etc/letsencrypt/live/$domain/fullchain.pem
# Certbot answers the HTTP-01 challenge from /var/www/solinker-acme, which the HTTP site serves.
[ -f "$certificate" ] || use_site nginx-http.conf
if $issue_cert && [ ! -f "$certificate" ]; then
  set -- --register-unsafely-without-email
  [ -z "$email" ] || set -- --email "$email"
  certbot certonly --webroot -w /var/www/solinker-acme -d "$domain" -d "www.$domain" --cert-name "$domain" \
    --non-interactive --agree-tos "$@" || fail "签发证书失败：确认 $domain 与 www.$domain 已解析到这台服务器、80 端口可以访问。"
fi
install -d -m 755 /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\nsystemctl reload nginx\n' > /etc/letsencrypt/renewal-hooks/deploy/solinker-nginx-reload
chmod 755 /etc/letsencrypt/renewal-hooks/deploy/solinker-nginx-reload
if [ -f "$certificate" ]; then
  use_site nginx-https.conf
  note "HTTPS，证书到期 $(openssl x509 -enddate -noout -in "$certificate" | cut -d= -f2)"
elif issuer=$(echo | timeout 10 openssl s_client -connect 127.0.0.1:443 -servername "$domain" 2> /dev/null |
  openssl x509 -noout -issuer 2> /dev/null) && [ -n "$issuer" ]; then
  # A hand-written site already serves HTTPS for the domain (e.g. with a CDN origin certificate): leave it alone.
  note "HTTPS 由另一个 Nginx 站点提供（${issuer#issuer=}），不改动它；solinker.conf 只管 80 端口"
else
  case $(sed -n 's/^NEXT_PUBLIC_SERVER_URL=//p' "$root/runtime.env" 2> /dev/null | tail -n 1) in
    https://*) ready=false; note '✗ 只有 HTTP：域名解析到这台服务器后加 --issue-cert 再运行，或由 migrate-server 从旧服务器复制证书' ;;
    http://*) note '只有 HTTP（runtime.env 的站点地址是 http://）' ;;
    *) note '只有 HTTP：有了 runtime.env 后再运行一次；站点地址是 https:// 时还要证书' ;;
  esac
fi

step '防火墙（ufw）'
ssh_ports=$(sshd -T 2> /dev/null | awk '$1 == "port" { print $2 }')
for port in ${ssh_ports:-22} 80 443; do ufw allow "$port/tcp" > /dev/null; done
ufw --force enable > /dev/null
note "只放行 TCP ${ssh_ports:-22}（SSH）、80、443；Cloud 与数据库不对外"

step 'SSH'
hardening=/etc/ssh/sshd_config.d/00-solinker.conf
if $keep_password; then
  note '保留密码登录（--keep-password-login）'
elif ! $key_login; then
  note '没有经本机的密钥登录确认，不改 SSH 设置'
elif ! grep -q '^Include /etc/ssh/sshd_config.d/' /etc/ssh/sshd_config; then
  note 'sshd_config 没有包含 sshd_config.d，不改 SSH 设置'
else
  printf 'PubkeyAuthentication yes\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n' \
    > "$hardening.new"
  if cmp -s "$hardening.new" "$hardening"; then
    rm -f "$hardening.new"
  else
    [ ! -f "$hardening" ] || cp -p "$hardening" "$hardening.previous"
    mv "$hardening.new" "$hardening"
    if sshd -t; then
      rm -f "$hardening.previous"
      systemctl reload ssh 2> /dev/null || systemctl reload sshd
    else
      if [ -f "$hardening.previous" ]; then mv "$hardening.previous" "$hardening"; else rm -f "$hardening"; fi
      note 'sshd 配置检查没有通过，已撤销，SSH 设置不变'
    fi
  fi
fi
note "密码登录：$(sshd -T 2> /dev/null | awk '$1 == "passwordauthentication" { print $2 }')，root 登录：$(sshd -T 2> /dev/null | awk '$1 == "permitrootlogin" { print $2 }')"

step '备份、备份校验与出站限制'
install -m 644 "$here/solinker-backup.service" "$here/solinker-backup.timer" "$here/solinker-backup-verify.service" \
  "$here/solinker-backup-verify.timer" "$here/solinker-egress.service" /etc/systemd/system/
install -m 755 "$here/egress-firewall.sh" "$root/egress-firewall.sh"
# deploy.sh puts the release's copy in place after each deploy; this one only fills a gap.
[ -f "$root/verify-backup.sh" ] || install -m 700 "$here/verify-backup.sh" "$root/verify-backup.sh"
systemctl daemon-reload
if [ -f "$root/backup.sh" ]; then
  systemctl enable -q --now solinker-backup.timer solinker-backup-verify.timer
  note '每日备份已启用：/var/backups/solinker，保留七天；每周恢复最新备份到临时库验证'
else
  ready=false
  note '✗ 还没有部署过：首次部署后再运行一次，启用每日备份与每周校验'
fi
if docker network inspect "${project}_web" > /dev/null 2>&1; then
  systemctl enable -q solinker-egress.service
  systemctl restart solinker-egress.service
  note 'Cloud 容器的出站限制已加载，开机自动加载'
else
  ready=false
  note '✗ Cloud 还没有启动过：首次部署后再运行一次，加载出站限制'
fi

if $ready; then echo; note '都已就绪。'; echo PROVISION_READY=1; else echo PROVISION_READY=0; fi
