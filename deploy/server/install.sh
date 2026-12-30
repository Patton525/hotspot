#!/usr/bin/env bash
# 热点雷达国内服务器一键安装脚本（Ubuntu 22.04 / 24.04，需 root 执行）
# 用法：
#   sudo HOTSPOT_APP_DIR=/opt/hotspot HOTSPOT_WEB_ROOT=/var/www/hotspot bash deploy/server/install.sh
# 可选：HOTSPOT_SERVER_NAME=radar.example.com
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${HOTSPOT_APP_DIR:-$(cd "$SCRIPT_DIR/../.." && pwd)}"
WEB_ROOT="${HOTSPOT_WEB_ROOT:-/var/www/hotspot}"
SERVER_NAME="${HOTSPOT_SERVER_NAME:-_}"
NODE_BIN="${NODE_BIN:-$(command -v node 2>/dev/null || true)}"

if [ "$(id -u)" -ne 0 ]; then
  echo "请用 root 执行：sudo bash $0"
  exit 1
fi

if [ -z "$NODE_BIN" ]; then
  echo "未找到 Node.js。请先安装 Node.js 22，例如 Ubuntu："
  echo "  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash -"
  echo "  sudo apt-get install -y nodejs"
  exit 1
fi
NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "当前 Node 版本过低：$("$NODE_BIN" -v)，需要 Node.js 20+（推荐 22）"
  exit 1
fi

if ! command -v nginx >/dev/null 2>&1; then
  echo "安装 nginx..."
  apt-get update -y
  apt-get install -y nginx
fi

chmod +x "$APP_DIR/deploy/server/hotspot-update.sh" "$APP_DIR/deploy/server/hotspot-watchdog.sh"
mkdir -p "$WEB_ROOT" "$APP_DIR/data/logs"

# 停用 Nginx 默认欢迎页，避免抢占 80 端口默认站点
if [ -f /etc/nginx/sites-enabled/default ]; then
  rm -f /etc/nginx/sites-enabled/default
fi

# 写入站点配置
sed -e "s|__WEB_ROOT__|$WEB_ROOT|g" \
    -e "s|__SERVER_NAME__|$SERVER_NAME|g" \
    "$APP_DIR/deploy/server/nginx-hotspot.conf" > /etc/nginx/conf.d/hotspot.conf
nginx -t
systemctl enable --now nginx
systemctl reload nginx

# 写入每 10 分钟更新 + 每小时看门狗
cat > /etc/cron.d/hotspot <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
*/10 * * * * root HOTSPOT_APP_DIR=$APP_DIR HOTSPOT_WEB_ROOT=$WEB_ROOT NODE_BIN=$NODE_BIN /bin/bash $APP_DIR/deploy/server/hotspot-update.sh
7 * * * * root HOTSPOT_APP_DIR=$APP_DIR HOTSPOT_WEB_ROOT=$WEB_ROOT HOTSPOT_LOG_DIR=$APP_DIR/data/logs /bin/bash $APP_DIR/deploy/server/hotspot-watchdog.sh
EOF
chmod 644 /etc/cron.d/hotspot

echo "首次更新（可能需要 1 分钟左右）..."
if ! HOTSPOT_APP_DIR="$APP_DIR" HOTSPOT_WEB_ROOT="$WEB_ROOT" NODE_BIN="$NODE_BIN" /bin/bash "$APP_DIR/deploy/server/hotspot-update.sh"; then
  echo "首次更新失败，请查看日志：$APP_DIR/data/logs/update.log"
  tail -n 30 "$APP_DIR/data/logs/update.log" || true
fi

echo ""
echo "安装完成："
echo "  项目目录：$APP_DIR"
echo "  网站目录：$WEB_ROOT"
echo "  更新日志：$APP_DIR/data/logs/update.log"
echo "  定时任务：/etc/cron.d/hotspot（每 10 分钟更新）"
echo "  访问测试：curl -s http://127.0.0.1/version.json"
echo "  如需 HTTPS / 域名：解析域名后执行 apt-get install -y certbot python3-certbot-nginx && certbot --nginx -d 你的域名"