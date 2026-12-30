# 混合方案：国内节点只同步数英网，其余继续交给 GitHub

## 架构

```
国内节点（10 分钟一次）                      GitHub Actions（保持原样，10 分钟一次）
  抓取数英网最新项目                            抓取社会/时政/品牌广告等其他来源
  → 更新 ads-digitaling-archive.json            → 数英网云端 403 时保留仓库里的归档
  → 通过 GitHub API 提交到 main        ──►      → 构建 web/index.html
                                                 → 发布 GitHub Pages
```

- 国内节点只跑一个单文件脚本：`deploy/domestic-node/digitaling-sync.js`
- 不需要改 GitHub Actions 工作流，也不需要改网页模板
- 数英归档提交后，GitHub 下一轮（最多约 10 分钟）构建时会自动带上新项目
- 云端日志仍会显示数英网 `HTTP 403`，但会保留国内节点同步过来的归档，不影响页面展示

## 国内节点放哪里

推荐 **腾讯云云函数 SCF / 阿里云函数计算 FC**（按量计费/免费额度，7×24 不用开电脑）；也可以放国内轻量服务器或长期在线的电脑。

### 方式 A：腾讯云 SCF（推荐）

1. 新建函数：运行环境选 **Node.js 20**（Node 18+ 均可），执行方法 `index.main`，超时时间 60 秒。
2. 把 `digitaling-sync.js` 的内容作为函数代码上传（单文件，无 npm 依赖）。
3. 环境变量配置：

| 变量 | 值 |
|---|---|
| `GITHUB_TOKEN` | GitHub fine-grained PAT，仅授权 `Patton525/hotspot` 的 **Contents: Read and write** |
| `GITHUB_OWNER` | `Patton525` |
| `GITHUB_REPO` | `hotspot` |
| `GITHUB_BRANCH` | `main` |
| `GITHUB_PATH` | `data/ads-digitaling-archive.json`（可省略，默认就是它） |
| `DL_MAX_PAGES` | `8`（可省略） |

4. 创建定时触发器：Cron 表达式 `0 */10 * * * *`（每 10 分钟执行一次）。
5. 先手动测试一次，日志应出现：
   - `[digitaling-sync] 仓库归档：2729 条...`
   - `没有新增项目，无需上传` 或 `已提交到 GitHub ... commit xxxxxxx`

> 如果云函数要求入口导出，直接用 `digitaling-sync.js` 作为 `index.js` 即可；脚本执行完会自行退出。

### 方式 B：阿里云函数计算 FC

流程类似：新建 Node.js 20 函数 → 粘贴 `digitaling-sync.js` → 配置同样的环境变量 → 创建每 10 分钟定时触发器。

### 方式 C：国内轻量服务器 / 长期在线电脑

```bash
# Linux 服务器：每 10 分钟执行一次
*/10 * * * * GITHUB_TOKEN=你的token GITHUB_OWNER=Patton525 GITHUB_REPO=hotspot GITHUB_BRANCH=main /usr/bin/node /opt/hotspot-sync/digitaling-sync.js >> /var/log/digitaling-sync.log 2>&1
```

Windows 电脑可用「任务计划程序」每 10 分钟运行：

```powershell
node C:\hotspot-sync\digitaling-sync.js
```

并配置上面同样的环境变量。

## 验证是否生效

1. 国内节点日志出现 `已提交到 GitHub ... commit` 说明归档已写入仓库。
2. 在国内节点或本地执行一次 dry-run（只抓取不上传）：

```bash
DRY_RUN=1 GITHUB_TOKEN=你的token node digitaling-sync.js
```

3. 等 GitHub Actions 下一轮运行后，查看 `data/ads-digitaling-archive.json` 的最新项目是否已出现在线上品牌广告页。

## 注意

- `GITHUB_TOKEN` 只给仓库 Contents 读写权限，不要填 GitHub 密码，也不要提交到代码仓库。
- 脚本遇到 GitHub Actions 心跳提交导致的 409/422 冲突会自动重读 sha 并重试。
- 数英网按当前 24 条/页抓取；正常情况下每轮只请求第 1 页（约 2 秒），只有归档落后较多时才继续翻页，最多 8 页。
- 如果国内节点本身位于香港/海外，数英网可能仍会限制，建议用中国大陆地域的函数或服务器。