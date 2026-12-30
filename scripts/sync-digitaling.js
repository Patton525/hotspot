/**
 * 本地同步数英网归档（可选工具）
 * 数英网会拦截 GitHub Actions 等海外云机房 IP（403），
 * 因此云端只能保留已有归档；需要补充最新数英项目时，在能访问数英网的电脑上运行：
 *   node scripts/sync-digitaling.js
 * 脚本会刷新 data/ads-digitaling-archive.json，并在有新项目时自动提交到 GitHub main。
 */
const fs = require('fs');
const path = require('path');
const sources = require('../cloudfunctions/feedCrawler/lib/sources.js');

const root = path.join(__dirname, '..');
const archiveRel = 'data/ads-digitaling-archive.json';
const archivePath = path.join(root, archiveRel);
const cfgPath = path.join(root, 'data', 'github-config.json');

function readArchive() {
  try {
    const raw = JSON.parse(fs.readFileSync(archivePath, 'utf8'));
    if (raw && Array.isArray(raw.items)) return raw;
  } catch (e) { /* ignore */ }
  return { updatedAt: 0, items: [] };
}

async function uploadToGithub() {
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const base = 'https://api.github.com/repos/' + cfg.owner + '/' + cfg.repo + '/contents/' + archiveRel;
  const headers = {
    Authorization: 'Bearer ' + cfg.token,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'hotspot-digitaling-sync'
  };
  const oldRes = await fetch(base + '?ref=' + (cfg.branch || 'main'), { headers });
  const old = await oldRes.json();
  if (!old || !old.sha) throw new Error('读取仓库归档失败：' + JSON.stringify(old).slice(0, 200));
  const body = {
    message: 'chore: 本地同步数英网归档 ' + new Date().toISOString().slice(0, 16).replace('T', ' '),
    content: fs.readFileSync(archivePath).toString('base64'),
    sha: old.sha,
    branch: cfg.branch || 'main'
  };
  const putRes = await fetch(base, { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: JSON.stringify(body) });
  const put = await putRes.json();
  if (!putRes.ok) throw new Error('上传失败：' + JSON.stringify(put).slice(0, 200));
  return put.commit && put.commit.sha ? put.commit.sha.slice(0, 7) : 'ok';
}

(async () => {
  const before = readArchive();
  const beforeUrls = new Set(before.items.map((it) => it.url));
  const beforeNewest = before.items.reduce((m, it) => Math.max(m, it.publishedAt || 0), 0);
  console.log('[sync-digitaling] 本地归档：' + before.items.length + ' 条，最新 ' + new Date(beforeNewest).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }));

  const all = await sources.fetchDigitalingArchive(Date.now());
  const after = readArchive();
  const added = after.items.filter((it) => !beforeUrls.has(it.url));
  const afterNewest = after.items.reduce((m, it) => Math.max(m, it.publishedAt || 0), 0);

  if (!added.length) {
    console.log('[sync-digitaling] 没有新增项目，无需上传。当前共 ' + all.length + ' 条。');
    return;
  }
  console.log('[sync-digitaling] 新增 ' + added.length + ' 条，最新：' + (after.items[0] ? after.items[0].title + '（' + new Date(after.items[0].publishedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) + '）' : '-'));
  console.log('[sync-digitaling] 归档总计 ' + after.items.length + ' 条，最新时间 ' + new Date(afterNewest).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }));
  const sha = await uploadToGithub();
  console.log('[sync-digitaling] 已上传到 GitHub main，commit ' + sha);
})().catch((e) => {
  console.error('[sync-digitaling] 失败：' + (e && e.message ? e.message : String(e)));
  process.exit(1);
});