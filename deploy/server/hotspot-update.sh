#!/usr/bin/env bash
# 热点雷达服务器更新入口（供 cron / systemd timer 调用）
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${HOTSPOT_APP_DIR:-$(cd "$SCRIPT_DIR/../.." && pwd)}"
WEB_ROOT="${HOTSPOT_WEB_ROOT:-/var/www/hotspot}"
LOG_DIR="${HOTSPOT_LOG_DIR:-$APP_DIR/data/logs}"
LOG_FILE="$LOG_DIR/update.log"

NODE_BIN="${NODE_BIN:-$(command -v node 2>/dev/null || true)}"
if [ -z "$NODE_BIN" ]; then
  for c in /usr/bin/node /usr/local/bin/node /opt/node/bin/node; do
    if [ -x "$c" ]; then NODE_BIN="$c"; break; fi
  done
fi

mkdir -p "$LOG_DIR" "$WEB_ROOT"

if [ -z "$NODE_BIN" ]; then
  echo "[$(date '+%F %T')] 找不到 node，请先安装 Node.js 22" >> "$LOG_FILE"
  exit 1
fi

# 简单日志轮转：超过 5MB 保留一份旧日志
if [ -f "$LOG_FILE" ] && [ "$(stat -c%s "$LOG_FILE" 2>/dev/null || echo 0)" -gt 5242880 ]; then
  mv -f "$LOG_FILE" "$LOG_FILE.1"
fi

# 防止上一轮未结束时重复执行
exec 9>/tmp/hotspot-update.lock
if ! flock -n 9; then
  echo "[$(date '+%F %T')] 上一轮更新仍在运行，本次跳过" >> "$LOG_FILE"
  exit 0
fi

rc=0
{
  echo "===== [$(date '+%F %T')] 开始更新 ====="
  HOTSPOT_WEB_ROOT="$WEB_ROOT" "$NODE_BIN" "$APP_DIR/scripts/server-update.js" || rc=$?
  echo "===== [$(date '+%F %T')] 结束 rc=$rc ====="
} >> "$LOG_FILE" 2>&1

exit $rc