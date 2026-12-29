#!/usr/bin/env node
/**
 * 网页版构建脚本：把当前快照（miniprogram/data/seed.js）打包成一个自包含的 H5 页面 web/index.html
 *
 * 用法：
 *   node scripts/build-web.js            构建 web/index.html（封面优先用 web/assets-hosted.json 里的托管地址）
 *   node scripts/build-web.js --fetch    先把封面图下载到 web/assets/（缺哪张下哪张）
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const MP = path.join(ROOT, 'miniprogram');
const WEB = path.join(ROOT, 'web');
const ASSETS = path.join(WEB, 'assets');
const MAP_FILE = path.join(WEB, 'assets-map.json'); // 原图 URL → 本地文件名
const HOSTED_FILE = path.join(WEB, 'assets-hosted.json'); // 本地文件名 → 托管 URL

const seed = require(path.join(MP, 'data', 'seed.js'));
const feedUtil = require(path.join(MP, 'utils', 'feed.js'));

fs.mkdirSync(ASSETS, { recursive: true });

function fileNameFor(url) {
  const clean = String(url).split('?')[0];
  const m = clean.match(/\.(jpe?g|png|webp|gif|avif)$/i);
  const ext = m ? m[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
  const hash = crypto.createHash('md5').update(clean).digest('hex').slice(0, 10);
  return 'cover-' + hash + '.' + ext;
}

function download(url, dest, redirects) {
  return new Promise((resolve, reject) => {
    const hop = redirects || 0;
    if (hop > 4) return reject(new Error('too many redirects'));
    const lib = /^https:/i.test(url) ? https : http;
    const req = lib.get(
      url,
      {
        timeout: 20000,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
        }
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          const next = new URL(res.headers.location, url).toString();
          download(next, dest, hop + 1).then(resolve, reject);
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error('HTTP ' + res.statusCode));
          return;
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          if (buf.length < 500) return reject(new Error('too small: ' + buf.length));
          fs.writeFileSync(dest, buf);
          resolve(buf.length);
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function fetchCovers() {
  const map = fs.existsSync(MAP_FILE) ? JSON.parse(fs.readFileSync(MAP_FILE, 'utf8')) : {};
  const urls = [];
  seed.articles.forEach((it) => {
    if (it.cover && /^https?:\/\//i.test(it.cover)) urls.push(it.cover);
  });
  const unique = Array.from(new Set(urls));
  let ok = 0;
  let skip = 0;
  let fail = 0;
  const queue = unique.slice();
  const worker = async () => {
    while (queue.length) {
      const url = queue.shift();
      let name = map[url];
      if (!name) {
        name = fileNameFor(url);
        map[url] = name;
      }
      const dest = path.join(ASSETS, name);
      if (fs.existsSync(dest) && fs.statSync(dest).size > 500) {
        skip++;
        continue;
      }
      try {
        const size = await download(url, dest);
        ok++;
        console.log('  [OK ] ' + name + ' ' + Math.round(size / 1024) + 'KB ← ' + url.slice(0, 80));
      } catch (e) {
        fail++;
        delete map[url];
        console.log('  [FAIL] ' + url.slice(0, 90) + ' → ' + e.message);
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, () => worker()));
  fs.writeFileSync(MAP_FILE, JSON.stringify(map, null, 2), 'utf8');
  console.log('封面下载：新增 ' + ok + '，已存在 ' + skip + '，失败 ' + fail + '（共 ' + unique.length + ' 个唯一封面）');
}

function build() {
  const map = fs.existsSync(MAP_FILE) ? JSON.parse(fs.readFileSync(MAP_FILE, 'utf8')) : {};
  const hosted = fs.existsSync(HOSTED_FILE) ? JSON.parse(fs.readFileSync(HOSTED_FILE, 'utf8')) : {};
  const feed = feedUtil.normalizeFeed(seed);

  let replaced = 0;
  const withCover = (it) => {
    const out = Object.assign({}, it);
    const name = it.cover ? map[it.cover] : '';
    if (name && hosted[name]) {
      out.cover = hosted[name];
      replaced++;
    } else if (it.cover && !name) {
      out.cover = it.cover; // 未下载成功的保留原始外链
    } else if (name) {
      out.cover = it.cover; // 尚未上传托管，构建期内先用原图
    }
    return out;
  };

  const payload = {
    appName: feed.appName,
    intervalMinutes: feed.intervalMinutes,
    intervalHours: feed.intervalHours,
    batchId: feed.batchId,
    generatedAt: feed.generatedAt,
    generatedAtText: feed.generatedAtText,
    nextUpdateAt: feed.nextUpdateAt,
    nextUpdateAtText: feed.nextUpdateAtText,
    sources: feed.sources,
    counts: feed.counts,
    articles: feed.articles.map((a) => Object.assign(withCover(a), { type: 'article' })),
    ads: feed.ads.map((a) => Object.assign(withCover(a), { type: 'ad' }))
  };

  const tpl = fs.readFileSync(path.join(__dirname, 'web-template.html'), 'utf8');
  const json = JSON.stringify(payload).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const html = tpl.replace('/*__FEED_JSON__*/', () => json);
  fs.mkdirSync(WEB, { recursive: true });
  fs.writeFileSync(path.join(WEB, 'index.html'), html, 'utf8');
  fs.writeFileSync(path.join(WEB, 'version.json'), JSON.stringify({ batchId: payload.batchId, generatedAt: payload.generatedAt, generatedAtText: payload.generatedAtText, articles: payload.articles.length, ads: payload.ads.length }), 'utf8');
  console.log(
    '已生成 web/index.html：' + Math.round(Buffer.byteLength(html) / 1024) + 'KB · 批次 ' + payload.batchId +
      ' · 文章 ' + payload.articles.length + ' 篇 · 广告 ' + payload.ads.length + ' 条 · 封面已托管 ' + replaced + ' 张'
  );
}

(async () => {
  if (process.argv.includes('--fetch')) await fetchCovers();
  build();
})();
