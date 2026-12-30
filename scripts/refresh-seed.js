#!/usr/bin/env node
/**
 * 本地抓取脚本：
 *   node scripts/refresh-seed.js
 *
 * 作用：
 *  1. 直接调用云函数同一套抓取核心，产出最新 50 篇文章 + 20 条品牌广告（每 10 分钟一期，内容范围 2025 年至今）；
 *  2. 写入 miniprogram/data/seed.js，供小程序在未部署云函数时直接预览；
 *  3. 维护 data/latest-snapshot.json（含 recentIds）与 data/snapshots/ 历史归档；
 *  4. 打印每个数据源的抓取结果，方便排查。
 */
const fs = require('fs');
const path = require('path');
const { buildSnapshot, toPublicFeed, bestCategory, CATEGORY_META, CATEGORY_ORDER, ARTICLE_TOTAL, AD_TOTAL, INTERVAL_MINUTES } = require('../cloudfunctions/feedCrawler/lib/crawler');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const SNAP_DIR = path.join(DATA_DIR, 'snapshots');
const LATEST_FILE = path.join(DATA_DIR, 'latest-snapshot.json');
const SEED_FILE = path.join(ROOT, 'miniprogram', 'data', 'seed.js');

function readPrev() {
  try {
    return JSON.parse(fs.readFileSync(LATEST_FILE, 'utf8'));
  } catch (e) {
    return null;
  }
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function printReport(report) {
  console.log('\n数据源抓取情况：');
  report.forEach((r) => {
    const flag = r.ok ? 'OK ' : 'ERR';
    console.log('  [' + flag + '] ' + r.name.padEnd(20, ' ') + String(r.count).padStart(3, ' ') + (r.error ? '  ' + r.error : ''));
  });
}

function printSnapshot(snap) {
  console.log('\n批次：' + snap.batchId + '  生成时间：' + snap.generatedAtText + '  下次更新：' + snap.nextUpdateAtText);
  console.log('文章 ' + snap.articles.length + ' 篇  ' + JSON.stringify(snap.counts.byCategory));
  console.log('广告 ' + snap.ads.length + ' 条');
  const groups = {};
  snap.articles.forEach((a) => {
    (groups[a.category] = groups[a.category] || []).push(a);
  });
  Object.keys(groups).forEach((cat) => {
    console.log('\n【' + groups[cat][0].categoryLabel + '】');
    groups[cat].forEach((a, i) => {
      const t = a.publishedAt ? new Date(a.publishedAt + 8 * 3600000).toISOString().slice(5, 16).replace('T', ' ') : '  --  ';
      console.log('  ' + (i + 1) + '. [' + a.source + ' ' + t + '] ' + a.title + (a.cover ? '  [图]' : ''));
    });
  });
  console.log('\n【品牌广告】');
  snap.ads.forEach((ad, i) => {
    const t = ad.publishedAt ? new Date(ad.publishedAt + 8 * 3600000).toISOString().slice(5, 16).replace('T', ' ') : '  --  ';
    console.log('  ' + (i + 1) + '. [' + ad.source + ' | ' + (ad.brand || '-') + ' | ' + t + '] ' + ad.title + (ad.cover ? '  [图]' : ''));
  });
}

async function main() {
  const t0 = Date.now();
  const prev = readPrev();
  const { snapshot, report, elapsedMs } = await buildSnapshot({ prev });

  // 防抖：某个版块抓取量较上一期骤降（数据源临时失败/限流）时，沿用上一期该版块内容补齐，避免整块内容凭空消失
  if (prev && Array.isArray(prev.articles) && prev.articles.length) {
    const byCatPrev = {};
    prev.articles.forEach((a) => {
      if (!a || !a.category || !a.title) return;
      // 版块规则可能已升级：先用当前分类器重排上一期文章，再按新版块判断是否需要补齐
      const best = bestCategory(a, a.category);
      if (!best || !CATEGORY_META[best]) return;
      const fixed = Object.assign({}, a, { category: best, categoryLabel: CATEGORY_META[best].label });
      (byCatPrev[best] = byCatPrev[best] || []).push(fixed);
    });
    const haveId = {};
    const haveTitle = {};
    snapshot.articles.forEach((a) => {
      haveId[a.id] = 1;
      haveTitle[(a.title || '').replace(/\s+/g, '').slice(0, 30)] = 1;
    });
    let merged = 0;
    Object.keys(byCatPrev).forEach((cat) => {
      const prevList = byCatPrev[cat];
      const nowCount = snapshot.articles.filter((a) => a.category === cat).length;
      if (nowCount < prevList.length * 0.7) {
        prevList.forEach((a) => {
          const tk = (a.title || '').replace(/\s+/g, '').slice(0, 30);
          if (haveId[a.id] || haveTitle[tk]) return;
          snapshot.articles.push(a);
          haveId[a.id] = 1;
          haveTitle[tk] = 1;
          merged++;
        });
      }
    });
    if (merged) {
      snapshot.articles.sort((a, b) => {
        const ci = CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category);
        if (ci !== 0) return ci;
        return (b.publishedAt || 0) - (a.publishedAt || 0);
      });
      const bc = {};
      snapshot.articles.forEach((a) => { bc[a.category] = (bc[a.category] || 0) + 1; });
      snapshot.counts = snapshot.counts || {};
      snapshot.counts.articles = snapshot.articles.length;
      snapshot.counts.byCategory = bc;
      console.log('\n部分版块抓取量骤降，已沿用上一期内容补齐 ' + merged + ' 篇。');
    }
  }

  printReport(report);
  printSnapshot(snapshot);
  console.log('\n耗时 ' + elapsedMs + 'ms');

  if (snapshot.articles.length < 10 || snapshot.ads.length < 10) {
    console.error('\n抓取结果过少（文章 ' + snapshot.articles.length + '，广告 ' + snapshot.ads.length + '），已中止写入，请检查网络或数据源。');
    process.exitCode = 1;
    return;
  }
  if (snapshot.articles.length < 100 || snapshot.ads.length < 100) {
    console.warn('\n提示：本次抓取结果与预期有出入（文章 ' + snapshot.articles.length + ' 篇，广告 ' + snapshot.ads.length + ' 条），已按实际数量写入。');
  }

  ensureDir(DATA_DIR);
  ensureDir(SNAP_DIR);
  ensureDir(path.dirname(SEED_FILE));

  const publicFeed = toPublicFeed(snapshot);
  const archiveFile = path.join(SNAP_DIR, 'feed-' + snapshot.batchId + '.json');

  fs.writeFileSync(LATEST_FILE, JSON.stringify(snapshot, null, 2), 'utf8');
  fs.writeFileSync(archiveFile, JSON.stringify(publicFeed, null, 2), 'utf8');

  const seedSource =
    '/* 自动生成，请勿手改。执行 npm run refresh 可重新抓取。生成时间：' +
    snapshot.generatedAtText +
    ' (北京时间) */\n' +
    'module.exports = ' +
    JSON.stringify(publicFeed, null, 2) +
    ';\n';
  fs.writeFileSync(SEED_FILE, seedSource, 'utf8');

  // 只保留最近 40 份归档
  const files = fs
    .readdirSync(SNAP_DIR)
    .filter((f) => /^feed-.*\.json$/.test(f))
    .sort();
  while (files.length > 40) {
    const old = files.shift();
    try {
      fs.unlinkSync(path.join(SNAP_DIR, old));
    } catch (e) {
      /* ignore */
    }
  }

  console.log('\n已写入：');
  console.log('  ' + path.relative(ROOT, SEED_FILE));
  console.log('  ' + path.relative(ROOT, LATEST_FILE));
  console.log('  ' + path.relative(ROOT, archiveFile));
  console.log('总耗时 ' + (Date.now() - t0) + 'ms');
}

main().catch((err) => {
  console.error('抓取失败：', err);
  process.exit(1);
});