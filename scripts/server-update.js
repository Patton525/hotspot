#!/usr/bin/env node
/**
 * 国内服务器 / 自建服务器一键更新脚本（不依赖 GitHub）
 *
 * 用法：
 *   HOTSPOT_WEB_ROOT=/var/www/hotspot node scripts/server-update.js
 *
 * 流程：
 *   1. 复用上一期快照（data/latest-snapshot.json；缺失时从已发布 index.html 尝试还原）
 *   2. 抓取最新热点 / 品牌广告（含数英网、梅花网）
 *   3. 生成 web/index.html、web/version.json
 *   4. 原子发布到 HOTSPOT_WEB_ROOT（默认 /var/www/hotspot）
 *
 * 任一步失败都不会覆盖线上旧页面；日志可直接重定向到文件。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const DATA = path.join(ROOT, 'data');
const OUT = path.resolve(process.env.HOTSPOT_WEB_ROOT || '/var/www/hotspot');
const LOCK = path.join(DATA, '.server-update.lock');
const LOCK_STALE_MS = 30 * 60 * 1000;
const STATIC_FILES = [
  'favicon.ico',
  'favicon-16x16.png',
  'favicon-32x32.png',
  'favicon-48x48.png',
  'favicon-192.png',
  'favicon-512.png',
  'apple-touch-icon.png'
];

function log(msg) {
  console.log('[' + new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) + '] ' + msg);
}

function acquireLock() {
  fs.mkdirSync(DATA, { recursive: true });
  try {
    const stat = fs.statSync(LOCK);
    if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
      log('发现超过 30 分钟的旧锁文件，自动清理：' + LOCK);
      fs.unlinkSync(LOCK);
    }
  } catch (e) { /* 没有旧锁 */ }
  try {
    const fd = fs.openSync(LOCK, 'wx');
    fs.writeSync(fd, String(process.pid) + '\n' + new Date().toISOString() + '\n');
    fs.closeSync(fd);
  } catch (e) {
    if (e && e.code === 'EEXIST') {
      log('已有更新任务正在运行（锁文件 ' + LOCK + '），本次跳过');
      process.exit(0);
    }
    throw e;
  }
}

function releaseLock() {
  try { fs.unlinkSync(LOCK); } catch (e) { /* ignore */ }
}

function runNode(scriptRel, args) {
  log('执行 ' + scriptRel);
  const r = spawnSync(process.execPath, [path.join(ROOT, scriptRel)].concat(args || []), {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(scriptRel + ' 退出码 ' + r.status);
}

function atomicCopy(src, dest) {
  const tmp = dest + '.tmp-' + process.pid;
  fs.copyFileSync(src, tmp);
  try {
    fs.renameSync(tmp, dest);
  } catch (e) {
    // Windows 下 rename 覆盖已存在文件可能失败，退化为先删后改名；Linux 不会走到这里
    try { fs.unlinkSync(dest); } catch (e2) { /* ignore */ }
    fs.renameSync(tmp, dest);
  }
}

function publish() {
  fs.mkdirSync(OUT, { recursive: true });

  const indexPath = path.join(WEB, 'index.html');
  const versionPath = path.join(WEB, 'version.json');
  if (!fs.existsSync(indexPath) || !fs.existsSync(versionPath)) {
    throw new Error('web/index.html 或 web/version.json 不存在，无法发布');
  }
  const version = JSON.parse(fs.readFileSync(versionPath, 'utf8'));

  // 先发布页面，再发布版本号；单文件均为原子替换，更新过程中不会出现半截文件
  atomicCopy(indexPath, path.join(OUT, 'index.html'));
  atomicCopy(versionPath, path.join(OUT, 'version.json'));

  STATIC_FILES.forEach((name) => {
    const src = path.join(WEB, name);
    if (fs.existsSync(src)) atomicCopy(src, path.join(OUT, name));
  });

  const lastRun = {
    lastRun: new Date().toISOString(),
    batchId: version.batchId || '',
    generatedAt: version.generatedAt || 0,
    generatedAtText: version.generatedAtText || '',
    articles: version.articles || 0,
    ads: version.ads || 0
  };
  try {
    fs.writeFileSync(path.join(DATA, 'last-run.json'), JSON.stringify(lastRun, null, 2) + '\n', 'utf8');
  } catch (e) { /* 不影响发布 */ }
  try {
    fs.writeFileSync(path.join(OUT, 'last-run.json'), JSON.stringify(lastRun, null, 2) + '\n', 'utf8');
  } catch (e) { /* 不影响发布 */ }

  log('发布完成：' + OUT + ' · 批次 ' + lastRun.batchId + ' · 文章 ' + lastRun.articles + ' 篇 · 广告 ' + lastRun.ads + ' 条');
}

(function main() {
  const t0 = Date.now();
  acquireLock();
  process.on('exit', releaseLock);
  process.on('SIGINT', () => { releaseLock(); process.exit(130); });
  process.on('SIGTERM', () => { releaseLock(); process.exit(143); });
  try {
    log('开始更新，项目目录 ' + ROOT + '，发布目录 ' + OUT);
    runNode('scripts/actions-prepare.js');
    runNode('scripts/refresh-seed.js');
    runNode('scripts/build-web.js');
    publish();
    log('全部完成，总耗时 ' + Math.round((Date.now() - t0) / 1000) + 's');
  } catch (e) {
    log('更新失败：' + (e && e.message ? e.message : String(e)));
    process.exitCode = 1;
  }
})();