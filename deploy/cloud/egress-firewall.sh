#!/bin/sh
# 限制 Cloud 容器的出站流量（在服务器上以 root 运行）。
#   sh /opt/solinker/egress-firewall.sh apply    加载规则，可重复执行
#   sh /opt/solinker/egress-firewall.sh remove   撤销规则
# 规则加在 DOCKER-USER 与 INPUT 链上，带注释标记，只动自己的规则。
# Cloud 只允许：同一网络内通信、公网的 443（对象存储、邮件 HTTP 接口、阿里云验证码等）与 DNS；内网、云元数据、本机服务一律拒绝。
# 注意：Cloud 容器重建、网络子网变化后要重新执行 apply。规则不持久化，由 solinker-egress.service 开机加载。
set -eu
action=${1:-apply}
project=${COMPOSE_PROJECT_NAME:-solinker-production}
tag=solinker-egress
web_net=${project}_web
db_net=${project}_database
private='0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.168.0.0/16 198.18.0.0/15 224.0.0.0/4 240.0.0.0/4'

subnet_of() {
  subnet=$(docker network inspect "$1" --format '{{range .IPAM.Config}}{{.Subnet}} {{end}}' | awk '{print $1}')
  [ -n "$subnet" ] || { echo "找不到网络 $1，先部署 Cloud 再执行" >&2; exit 1; }
  echo "$subnet"
}

clear_rules() {
  for chain in DOCKER-USER INPUT; do
    iptables -S "$chain" | grep -- "$tag" | while IFS= read -r rule; do
      eval "iptables -D $chain ${rule#-A $chain }"
    done
  done
}

if [ "$action" = remove ]; then
  clear_rules
  echo "已撤销出站规则"
  exit 0
fi

[ "$action" = apply ] || { echo "用法：$0 apply|remove" >&2; exit 2; }
web=$(subnet_of "$web_net")
db=$(subnet_of "$db_net")
clear_rules

# 规则按顺序插到 DOCKER-USER 最前（它末尾已有 RETURN，必须插在前面）。
n=1
add() { iptables -I DOCKER-USER "$n" -s "$web" "$@" -m comment --comment "$tag" -j "$target"; n=$((n + 1)); }
target=ACCEPT; add -d "$web"
target=ACCEPT; add -d "$db"
target=DROP
for net in $private; do add -d "$net"; done
target=ACCEPT; add -p tcp --dport 443
target=ACCEPT; add -p tcp --dport 53
target=ACCEPT; add -p udp --dport 53
target=DROP; add
# 容器不能连宿主机上的服务（如 SSH）。只拦容器发起的新连接：宿主机经端口映射连 Cloud 时，容器的回包也走 INPUT。
iptables -I INPUT 1 -s "$web" -m conntrack --ctstate NEW -m comment --comment "$tag" -j DROP
echo "已加载出站规则：网络 ${web}，数据库 $db"
