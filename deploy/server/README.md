# 热点雷达 · 国内服务器部署说明（不依赖 GitHub）

适用：Ubuntu 22.04 / 24.04 云服务器，建议选**中国大陆地域**（广州 / 上海 / 北京等），服务器 IP 可直接访问数英网、梅花网。

## 一、服务器准备

1. 安全组放行 `80`、`443` 端口。
2. 安装 Node.js 22（推荐）：

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash -
sudo apt-get install -y nodejs
node -v   # 应为 v22.x
```

3. 把整个项目上传到服务器 `/opt/hotspot`（可用 scp / rsync / 宝塔等）。至少需要：
   - `scripts/`、`cloudfunctions/`、`miniprogram/`
   - `data/`（保留 `ads-*.json`、`latest-snapshot.json` 等归档）
   - `web/`（保留 `assets-hosted.json`、`assets-map.json`、favicon 等；`web/assets/` 约 287MB，可不上传，不影响现有远程封面）
   - `package.json`、`deploy/server/`

## 二、一键安装

```bash
cd /opt/hotspot
sudo HOTSPOT_APP_DIR=/opt/hotspot \
     HOTSPOT_WEB_ROOT=/var/www/hotspot \
     HOTSPOT_SERVER_NAME=你的域名或IP \
     bash deploy/server/install.sh
```

脚本会完成：

- 安装/启用 Nginx，写入 `/etc/nginx/conf.d/hotspot.conf`
- 停用 Nginx 默认欢迎页
- 写入 `/etc/cron.d/hotspot`：每 10 分钟更新一次，每小时看门狗检查一次
- 立即执行一次更新并发布到 `/var/www/hotspot`

如果暂时没有域名，`HOTSPOT_SERVER_NAME` 写服务器公网 IP 即可；之后配置域名再重新执行即可。

## 三、验证

```bash
curl -s http://127.0.0.1/version.json
curl -s http://127.0.0.1/last-run.json
tail -n 80 /opt/hotspot/data/logs/update.log
```

日志里应能看到：

- `[digitalingArchive] refreshed: fetched=... total=...`（国内服务器可直接抓到数英网最新项目）
- `[meihuaArchive] refreshed: fetched=... total=...`
- `发布完成：/var/www/hotspot · 批次 ...`

浏览器打开 `http://服务器IP/` 即可访问；页面右上角「品牌广告」来源筛选应包含 SocialBeta、数英网、梅花网、广告门。

## 四、可选：HTTPS 域名

域名解析到服务器后：

```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d 你的域名
```

## 五、不依赖 GitHub 后的替换关系

| 原 GitHub 环节 | 现在服务器版 |
|---|---|
| GitHub Actions 每 10 分钟调度 | `/etc/cron.d/hotspot` 调用 `deploy/server/hotspot-update.sh` |
| Actions 上传 `index.html` / `version.json` | `scripts/server-update.js` 原子复制到 `/var/www/hotspot/` |
| GitHub Pages 发布 | Nginx 直接托管 `/var/www/hotspot/` |
| `curl github.io` 获取上一期页面 | 直接复用服务器 `data/latest-snapshot.json` |
| GitHub Pages 缓存刷新 | Nginx 对 `index.html`、`version.json` 设置 `no-store` |
| 数英网云端 403，需本地补同步 | 国内服务器直接抓取数英网，不再需要 `scripts/sync-digitaling.js` |
| `data/github-config.json` / `HOTSPOT_PAT` | 服务器版不使用，可保留也可删除 |

## 六、日常维护

- 更新日志：`/opt/hotspot/data/logs/update.log`
- 看门狗日志：`/opt/hotspot/data/logs/hotspot-watchdog.log`
- 手动立即更新：`sudo /bin/bash /opt/hotspot/deploy/server/hotspot-update.sh`
- 查看定时任务：`cat /etc/cron.d/hotspot`
- 停止自动更新：`sudo rm -f /etc/cron.d/hotspot`

> 注意：`scripts/sync-digitaling.js` 是原 GitHub 方案的本地补同步工具，服务器版不需要运行它；`scripts/github-deploy.js`、`.github/workflows/*` 也不会被服务器 cron 使用。原 GitHub Pages 可保留作为备用，确认国内服务器稳定后再决定是否停用。