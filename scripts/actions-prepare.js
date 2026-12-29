#!/usr/bin/env node
/**
 * GitHub Actions 专用：从仓库根目录上一版 index.html 中提取 window.__FEED__，
 * 还原成 refresh-seed.js / buildSnapshot 需要的“上一期快照”（用于去重与版块防抖）。
 * 本地运行时 data/latest-snapshot.json 已存在则直接跳过。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const LATEST = path.join(ROOT, 'data', 'latest-snapshot.json');

function main() {
  if (process.argv.includes('--force') === false && fs.existsSync(LATEST)) {
    try {
      const cur = JSON.parse(fs.readFileSync(LATEST, 'utf8'));
      if (cur && Array.isArray(cur.articles) && cur.articles.length) {
        console.log('已存在上一期快照，跳过还原');
        return;
      }
    } catch (e) {}
  }
  const candidates = [
    path.join(ROOT, 'data', 'prev-live.html'),
    path.join(ROOT, 'index.html'),
    path.join(ROOT, 'web', 'index.html')
  ];
  const htmlFile = candidates.find((f) => fs.existsSync(f));
  if (!htmlFile) {
    console.log('未找到上一版 index.html，将按首次抓取处理');
    return;
  }
  const html = fs.readFileSync(htmlFile, 'utf8');
  const m = html.match(/window\.__FEED__ = (\{[\s\S]*\});\s*\n\s*\(function \(\)/);
  if (!m) {
    console.log('未从上一版 index.html 解析到 FEED，将按首次抓取处理');
    return;
  }
  let feed;
  try {
    feed = JSON.parse(m[1]);
  } catch (e) {
    console.log('解析上一版 FEED 失败：' + e.message);
    return;
  }
  const generatedAt = Number(feed.generatedAt) || Date.now();
  const recentIds = {};
  (feed.articles || []).forEach((a) => { if (a && a.id) recentIds[a.id] = generatedAt; });
  (feed.ads || []).forEach((a) => { if (a && a.id) recentIds[a.id] = generatedAt; });
  const snapshot = {
    version: feed.version || 1,
    batchId: feed.batchId || '',
    generatedAt,
    generatedAtText: feed.generatedAtText || '',
    articles: feed.articles || [],
    ads: feed.ads || [],
    counts: feed.counts || {},
    sources: feed.sources || [],
    history: [],
    recentIds
  };
  fs.mkdirSync(path.dirname(LATEST), { recursive: true });
  fs.writeFileSync(LATEST, JSON.stringify(snapshot), 'utf8');
  console.log('已从上一版 index.html 还原快照：文章 ' + snapshot.articles.length + ' 篇，广告 ' + snapshot.ads.length + ' 条');
}

main();