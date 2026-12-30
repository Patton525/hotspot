#!/usr/bin/env bash
# 热点雷达服务器看门狗：检查线上 last-run.json 是否超时
set -u

WEB_ROOT="${HOTSPOT_WEB_ROOT:-/var/www/hotspot}"
LOG_DIR="${HOTSPOT_LOG_DIR:-/var/log}"
LOG_FILE="$LOG_DIR/hotspot-watchdog.log"
MAX_AGE="${HOTSPOT_MAX_AGE_SEC:-1800}"
FILE="$WEB_ROOT/last-run.json"

mkdir -p "$LOG_DIR"

if [ ! -f "$FILE" ]; then
  echo "[$(date '+%F %T')] 异常：找不到 $FILE，页面可能尚未发布" >> "$LOG_FILE"
  exit 1
fi

mtime="$(stat -c %Y "$FILE" 2>/dev/null || echo 0)"
now="$(date +%s)"
age=$((now - mtime))
if [ "$age" -gt "$MAX_AGE" ]; then
  echo "[$(date '+%F %T')] 异常：last-run.json 已 ${age}s 未更新（阈值 ${MAX_AGE}s），请检查 update.log" >> "$LOG_FILE"
  exit 1
fi

echo "[$(date '+%F %T')] 正常：${age}s 前更新" >> "$LOG_FILE"
exit 0