#!/usr/bin/env node
/**
 * 国内节点专用：只同步数英网归档到 GitHub，其余抓取/构建仍由 GitHub Actions 完成。
 *
 * 运行环境：Node.js 18+（推荐 20/22），单文件无依赖，可放腾讯云云函数 SCF、阿里云函数计算 FC、
 * 国内轻量服务器或长期在线的电脑（Windows 任务计划 / Linux cron 每 10 分钟执行一次）。
 *
 * 必填环境变量：
 *   GITHUB_TOKEN   具有 Patton525/hotspot 仓库 Contents 读写权限的 fine-grained PAT
 * 可选环境变量：
 *   GITHUB_OWNER   默认 Patton525
 *   GITHUB_REPO    默认 hotspot
 *   GITHUB_BRANCH  默认 main
 *   GITHUB_PATH    默认 data/ads-digitaling-archive.json
 *   DL_MAX_PAGES   单次最多翻页数，默认 8（首次或长时间未同步时会翻多页）
 *   DRY_RUN        设为 1 时只抓取并打印，不上传 GitHub
 */
const TOKEN = process.env.GITHUB_TOKEN || '';
const OWNER = process.env.GITHUB_OWNER || 'Patton525';
const REPO = process.env.GITHUB_REPO || 'hotspot';
const BRANCH = process.env.GITHUB_BRANCH || 'main';
const ARCHIVE_PATH = process.env.GITHUB_PATH || 'data/ads-digitaling-archive.json';
const MAX_PAGES = Math.max(1, Number(process.env.DL_MAX_PAGES) || 8);
const DRY_RUN = process.env.DRY_RUN === '1';
const ARCHIVE_START = Date.UTC(2024, 11, 31, 16, 0, 0); // 2025-01-01 00:00 北京时间

if (!TOKEN && !DRY_RUN) {
  console.error('缺少环境变量 GITHUB_TOKEN');
  process.exit(1);
}

function timeout(ms) {
  if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) return AbortSignal.timeout(ms);
  return undefined;
}

function cleanText(s) {
  return String(s == null ? '' : s)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function mapItem(it) {
  if (!it || !it.proId || !it.title) return null;
  const ts = Number(it.publishTime) ? Number(it.publishTime) * 1000 : null;
  if (!ts) return null;
  let tags = [];
  if (Array.isArray(it.tags)) {
    tags = it.tags.map((t) => (typeof t === 'string' ? t : (t && (t.name || t.title)) || ''));
  } else {
    tags = String(it.tags || '').split(',');
  }
  tags = tags.map(cleanText).filter(Boolean).slice(0, 4);
  return {
    title: cleanText(it.title),
    url: 'https://www.digitaling.com/projects/' + it.proId + '.html',
    summary: '',
    cover: String(it.cover || '').trim().replace(/&amp;/g, '&'),
    publishedAt: ts,
    source: '数英网',
    sourceKey: 'digitaling_archive',
    brand: cleanText(it.brandName || ''),
    agency: cleanText(it.agencyName || ''),
    tags,
    heat: Number(it.viewCount) || 0
  };
}

async function fetchDigitalingPage(page) {
  const stamp = Math.floor(Date.now() / 1000);
  const body = 'page=' + page + '&type=projects/all&indu=0&stamp=' + encodeURIComponent(stamp);
  let lastErr = null;
  try {
    const r = await fetch('https://www.digitaling.com/api/projectList', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: 'https://www.digitaling.com/projects/all',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36'
      },
      body,
      signal: timeout(12000)
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (!j || j.isSuccess != 1) throw new Error('isSuccess != 1');
    return Array.isArray(j.content) ? j.content : [];
  } catch (e) {
    lastErr = e;
  }
  // POST 接口偶发失败时尝试移动端 GET 接口（字段结构一致）
  const r2 = await fetch('https://m.digitaling.com/api/getProjects/p/' + page, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      Referer: 'https://m.digitaling.com/projects'
    },
    signal: timeout(12000)
  });
  if (!r2.ok) throw new Error('POST ' + (lastErr && lastErr.message ? lastErr.message : '?') + '；移动端 HTTP ' + r2.status);
  const j2 = await r2.json();
  if (!j2 || j2.isSuccess != 1) throw new Error('移动端 isSuccess != 1');
  return Array.isArray(j2.content) ? j2.content : [];
}

function ghHeaders(extra) {
  return Object.assign({
    Authorization: 'Bearer ' + TOKEN,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'hotspot-digitaling-sync'
  }, extra || {});
}

async function gh(apiPath, opts) {
  const o = opts || {};
  const res = await fetch('https://api.github.com' + apiPath, {
    method: o.method || 'GET',
    headers: ghHeaders(o.body ? { 'Content-Type': 'application/json' } : undefined),
    body: o.body ? JSON.stringify(o.body) : undefined,
    signal: timeout(25000)
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { /* ignore */ }
  return { status: res.status, ok: res.ok, json, text };
}

const contentsApiPath = '/repos/' + OWNER + '/' + REPO + '/contents/' + ARCHIVE_PATH.split('/').map(encodeURIComponent).join('/');

async function loadRemoteArchive() {
  const meta = await gh(contentsApiPath + '?ref=' + encodeURIComponent(BRANCH));
  if (meta.status === 404) return { sha: null, archive: { updatedAt: 0, items: [] } };
  if (!meta.ok) throw new Error('读取仓库归档失败 HTTP ' + meta.status + ' ' + meta.text.slice(0, 200));
  const sha = meta.json && meta.json.sha;
  let text = '';
  if (meta.json && meta.json.encoding === 'base64' && meta.json.content) {
    text = Buffer.from(meta.json.content.replace(/\n/g, ''), 'base64').toString('utf8');
  } else {
    // 文件超过 1MB 时 Contents API 可能不返回 content，改用 Blob API
    if (!sha) throw new Error('仓库归档缺少 sha');
    const blob = await gh('/repos/' + OWNER + '/' + REPO + '/git/blobs/' + sha);
    if (!blob.ok || !blob.json || !blob.json.content) throw new Error('读取 Blob 失败 HTTP ' + blob.status);
    text = Buffer.from(blob.json.content.replace(/\n/g, ''), 'base64').toString('utf8');
  }
  let raw = null;
  try { raw = JSON.parse(text); } catch (e) { throw new Error('仓库归档不是合法 JSON：' + e.message); }
  return {
    sha,
    archive: {
      updatedAt: Number(raw && raw.updatedAt) || 0,
      items: raw && Array.isArray(raw.items) ? raw.items : []
    }
  };
}

async function uploadArchive(archive, message) {
  const content = Buffer.from(JSON.stringify(archive), 'utf8').toString('base64');
  let lastErr = '';
  for (let attempt = 1; attempt <= 4; attempt++) {
    const meta = await gh(contentsApiPath + '?ref=' + encodeURIComponent(BRANCH));
    if (!meta.ok) throw new Error('上传前读取 sha 失败 HTTP ' + meta.status + ' ' + meta.text.slice(0, 160));
    const sha = meta.json && meta.json.sha;
    const put = await gh(contentsApiPath, {
      method: 'PUT',
      body: { message, content, sha, branch: BRANCH }
    });
    if (put.ok) {
      const commit = put.json && put.json.commit && put.json.commit.sha;
      return commit ? commit.slice(0, 7) : 'ok';
    }
    lastErr = 'HTTP ' + put.status + ' ' + put.text.slice(0, 160);
    // 409/422 多为刚好有新的 commit 修改了文件（例如 GitHub Actions 心跳提交），重读 sha 后重试
    if (put.status === 409 || put.status === 422 || put.status >= 500) {
      await new Promise((r) => setTimeout(r, 1200 * attempt));
      continue;
    }
    throw new Error('上传 GitHub 失败：' + lastErr);
  }
  throw new Error('上传 GitHub 重试仍失败：' + lastErr);
}

(async () => {
  const t0 = Date.now();
  const { archive: cache } = await loadRemoteArchive();
  console.log('[digitaling-sync] 仓库归档：' + cache.items.length + ' 条，最新 ' + (cache.items.reduce((m, it) => Math.max(m, it.publishedAt || 0), 0) ? new Date(cache.items.reduce((m, it) => Math.max(m, it.publishedAt || 0), 0)).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '-'));

  const existing = new Set(cache.items.map((it) => it.url).filter(Boolean));
  const cacheNewest = cache.items.reduce((m, it) => Math.max(m, it.publishedAt || 0), 0);
  const fetched = [];
  const seen = new Set();
  let failed = false;

  for (let page = 1; page <= MAX_PAGES; page++) {
    let rows;
    try {
      rows = await fetchDigitalingPage(page);
    } catch (e) {
      failed = true;
      console.error('[digitaling-sync] 第 ' + page + ' 页抓取失败：' + (e && e.message ? e.message : String(e)));
      break;
    }
    if (!rows.length) break;
    let pageMax = 0;
    let sawOld = false;
    for (const raw of rows) {
      const it = mapItem(raw);
      if (!it) continue;
      if (it.publishedAt > pageMax) pageMax = it.publishedAt;
      if (it.publishedAt < ARCHIVE_START) { sawOld = true; continue; }
      if (!existing.has(it.url) && !seen.has(it.url)) {
        seen.add(it.url);
        fetched.push(it);
      }
    }
    console.log('[digitaling-sync] 第 ' + page + ' 页：' + rows.length + ' 条，页内最新 ' + new Date(pageMax).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) + '，新增 ' + fetched.length);
    if (sawOld) break;
    if (cacheNewest && pageMax && pageMax <= cacheNewest) break;
  }

  if (!fetched.length) {
    if (failed) {
      console.error('[digitaling-sync] 抓取失败且没有新增内容，保留原归档');
      process.exit(1);
    }
    console.log('[digitaling-sync] 没有新增项目，无需上传；耗时 ' + (Date.now() - t0) + 'ms');
    return;
  }

  const merged = new Map();
  const add = (it) => {
    if (!it || !it.url || !it.publishedAt || it.publishedAt < ARCHIVE_START) return;
    if (!merged.has(it.url)) merged.set(it.url, it);
  };
  fetched.forEach(add);
  cache.items.forEach(add);
  const all = [...merged.values()].sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));
  const newest = all[0];
  console.log('[digitaling-sync] 新增 ' + fetched.length + ' 条，总计 ' + all.length + ' 条，最新：' + (newest ? newest.title + '（' + new Date(newest.publishedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) + '）' : '-'));

  if (DRY_RUN) {
    console.log('[digitaling-sync] DRY_RUN=1，不上传');
    return;
  }

  const archive = { updatedAt: Date.now(), items: all };
  const message = 'chore: 数英网归档同步 ' + new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const commit = await uploadArchive(archive, message);
  console.log('[digitaling-sync] 已提交到 GitHub ' + OWNER + '/' + REPO + '@' + BRANCH + '，commit ' + commit + '，耗时 ' + (Date.now() - t0) + 'ms');
})().catch((e) => {
  console.error('[digitaling-sync] 失败：' + (e && e.message ? e.message : String(e)));
  process.exit(1);
});