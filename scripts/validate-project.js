#!/usr/bin/env node
/**
 * 项目自检：不依赖微信开发者工具，提前发现配置 / 语法 / 资源 / 数据问题。
 * 运行：npm run validate
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const MP = path.join(ROOT, 'miniprogram');
const CF = path.join(ROOT, 'cloudfunctions', 'feedCrawler');

const errors = [];
const warnings = [];
const ok = (msg) => console.log('  ✓ ' + msg);
const fail = (msg) => {
  errors.push(msg);
  console.log('  ✗ ' + msg);
};
const warn = (msg) => {
  warnings.push(msg);
  console.log('  ! ' + msg);
};

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function walk(dir, exts, skipDirs, out) {
  const result = out || [];
  if (!fs.existsSync(dir)) return result;
  fs.readdirSync(dir).forEach((name) => {
    if (skipDirs && skipDirs.indexOf(name) !== -1) return;
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) walk(full, exts, skipDirs, result);
    else if (!exts || exts.indexOf(path.extname(name)) !== -1) result.push(full);
  });
  return result;
}

function checkJson(file) {
  try {
    JSON.parse(read(file));
    return true;
  } catch (e) {
    fail('JSON 解析失败：' + path.relative(ROOT, file) + ' → ' + e.message);
    return false;
  }
}

function checkJsSyntax(file) {
  try {
    new vm.Script(read(file), { filename: file });
    return true;
  } catch (e) {
    fail('JS 语法错误：' + path.relative(ROOT, file) + ' → ' + e.message);
    return false;
  }
}

function checkWxss(file) {
  const text = read(file);
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') depth++;
    if (text[i] === '}') depth--;
    if (depth < 0) break;
  }
  if (depth !== 0) fail('WXSS 花括号不配对：' + path.relative(ROOT, file));
  else return true;
  return false;
}

function checkRequires(file) {
  const text = read(file);
  const re = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = re.exec(text))) {
    const target = m[1];
    if (target.charAt(0) !== '.') continue;
    const base = path.resolve(path.dirname(file), target);
    const candidates = [base, base + '.js', path.join(base, 'index.js'), base + '.json'];
    if (!candidates.some((c) => fs.existsSync(c))) {
      fail('require 路径不存在：' + path.relative(ROOT, file) + ' → ' + target);
    }
  }
}

function checkWxml(file, scriptFile, tag) {
  const wxml = read(file);
  const js = fs.existsSync(scriptFile) ? read(scriptFile) : '';

  // wx:for 必须带 wx:key
  const forTags = wxml.match(/<[^>]*\bwx:for=[^>]*>/g) || [];
  forTags.forEach((t) => {
    if (!/\bwx:key=/.test(t)) fail('wx:for 缺少 wx:key：' + path.relative(ROOT, file) + ' → ' + t.slice(0, 80).replace(/\s+/g, ' '));
  });

  // 事件处理函数必须在 JS 中定义
  const handlerRe = /\b(?:bind|catch|capture-bind|capture-catch):?([a-zA-Z]+)="([a-zA-Z0-9_$]+)"/g;
  let m;
  const seen = {};
  while ((m = handlerRe.exec(wxml))) {
    const name = m[2];
    if (seen[name]) continue;
    seen[name] = 1;
    if (!new RegExp('\\b' + name + '\\s*\\(').test(js)) {
      fail('事件处理函数未定义：' + path.relative(ROOT, file) + ' → ' + name);
    }
  }

  // 简单标签闭合检查（view / text / block / scroll-view）
  const openCount = (wxml.match(/<view[\s>]/g) || []).length;
  const closeCount = (wxml.match(/<\/view>/g) || []).length;
  if (openCount !== closeCount) fail('view 标签数量不配对：' + path.relative(ROOT, file) + ' (' + openCount + '/' + closeCount + ')');
  const openText = (wxml.match(/<text[\s>]/g) || []).length;
  const closeText = (wxml.match(/<\/text>/g) || []).length;
  if (openText !== closeText) fail('text 标签数量不配对：' + path.relative(ROOT, file) + ' (' + openText + '/' + closeText + ')');
  ok(tag + ' WXML 检查通过：' + path.relative(ROOT, file));
}

/* ============================== 1. 配置文件 ============================== */
console.log('\n[1/5] 配置文件');
['project.config.json', 'package.json', 'miniprogram/app.json', 'miniprogram/sitemap.json'].forEach((f) => {
  if (!fs.existsSync(path.join(ROOT, f))) fail('缺少 ' + f);
  else checkJson(path.join(ROOT, f));
});
walk(MP, ['.json'], null).forEach(checkJson);
walk(CF, ['.json'], ['node_modules']).forEach(checkJson);
ok('JSON 配置文件解析完成');

const projectConfig = JSON.parse(read(path.join(ROOT, 'project.config.json')));
if (projectConfig.miniprogramRoot !== 'miniprogram/') fail('project.config.json miniprogramRoot 应为 miniprogram/');
if (projectConfig.cloudfunctionRoot !== 'cloudfunctions/') fail('project.config.json cloudfunctionRoot 应为 cloudfunctions/');

/* ============================== 2. 页面与组件完整性 ============================== */
console.log('\n[2/5] 页面与组件');
const appJson = JSON.parse(read(path.join(MP, 'app.json')));
appJson.pages.forEach((p) => {
  ['.js', '.json', '.wxml', '.wxss'].forEach((ext) => {
    const file = path.join(MP, p + ext);
    if (!fs.existsSync(file)) fail('缺少页面文件：' + p + ext);
  });
});
(appJson.tabBar.list || []).forEach((t) => {
  if (appJson.pages.indexOf(t.pagePath) === -1) fail('tabBar 页面未在 pages 中注册：' + t.pagePath);
  ['iconPath', 'selectedIconPath'].forEach((k) => {
    if (t[k] && !fs.existsSync(path.join(MP, t[k]))) fail('tabBar 图标不存在：' + t[k]);
  });
});

const jsonFiles = walk(MP, ['.json'], null);
const componentDirs = new Set();
jsonFiles.forEach((f) => {
  const obj = JSON.parse(read(f));
  if (obj.component && obj.component === true) {
    componentDirs.add(path.dirname(f));
  }
  if (obj.usingComponents) {
    Object.keys(obj.usingComponents).forEach((name) => {
      const ref = obj.usingComponents[name];
      const target = ref.charAt(0) === '/' ? path.join(MP, ref) : path.resolve(path.dirname(f), ref);
      ['.js', '.json', '.wxml', '.wxss'].forEach((ext) => {
        if (!fs.existsSync(target + ext)) fail('组件文件缺失：' + path.relative(ROOT, f) + ' → ' + name + ' (' + ref + ext + ')');
      });
    });
  }
});
ok('页面与组件文件齐全');

/* ============================== 3. JS / WXSS / WXML 检查 ============================== */
console.log('\n[3/5] 代码静态检查');
const jsFiles = walk(MP, ['.js'], ['data']).concat(walk(CF, ['.js'], ['node_modules'])).concat(walk(path.join(ROOT, 'scripts'), ['.js'], null));
let jsCount = 0;
jsFiles.forEach((f) => {
  if (checkJsSyntax(f)) jsCount++;
  if (f.indexOf(path.join(ROOT, 'scripts')) !== 0) checkRequires(f);
});
ok(jsCount + ' 个 JS 文件语法通过');

const wxssFiles = walk(MP, ['.wxss'], ['data']);
let wxssOk = 0;
wxssFiles.forEach((f) => {
  if (checkWxss(f)) wxssOk++;
});
ok(wxssOk + ' 个 WXSS 文件花括号配对');

appJson.pages.forEach((p) => {
  checkWxml(path.join(MP, p + '.wxml'), path.join(MP, p + '.js'), '页面');
});
componentDirs.forEach((dir) => {
  checkWxml(path.join(dir, 'index.wxml'), path.join(dir, 'index.js'), '组件');
});

/* ============================== 4. 种子数据 ============================== */
console.log('\n[4/5] 种子数据（miniprogram/data/seed.js）');
const seedFile = path.join(MP, 'data', 'seed.js');
if (!fs.existsSync(seedFile)) {
  fail('缺少 miniprogram/data/seed.js，请先执行 npm run refresh');
} else {
  delete require.cache[require.resolve(seedFile)];
  const seed = require(seedFile);
  const articles = seed.articles || [];
  const ads = seed.ads || [];
  if (articles.length < 50) fail('文章数量应不少于 50 篇（全量收录 2025 至今），实际 ' + articles.length);
  if (ads.length < 20) fail('品牌广告数量应不少于 20，实际 ' + ads.length);
  if (seed.archiveFrom !== '2025-01-01') fail('archiveFrom 应为 2025-01-01，实际 ' + seed.archiveFrom);

  const catCount = {};
  articles.forEach((a) => {
    catCount[a.category] = (catCount[a.category] || 0) + 1;
  });
  ['politics', 'society', 'market', 'tech', 'marketing', 'creative', 'copy', 'script'].forEach((cat) => {
    if (!(catCount[cat] > 0)) fail('文章领域 ' + cat + ' 没有内容');
  });

  const ids = {};
  let dup = 0;
  articles.concat(ads).forEach((it) => {
    if (ids[it.id]) dup++;
    ids[it.id] = 1;
    if (!it.id || !it.title || !it.url || !it.source) fail('条目字段缺失：' + JSON.stringify(it).slice(0, 90));
    if (!/^https:\/\//.test(it.url)) fail('链接不是 https：' + it.url);
    if (it.cover && !/^https:\/\//.test(it.cover)) fail('封面不是 https：' + it.cover);
  });
  if (dup > 0) fail('存在重复 ID ' + dup + ' 个');
  if (seed.intervalMinutes !== 10) fail('intervalMinutes 应为 10');
  if (seed.nextUpdateAt - seed.generatedAt !== 10 * 60 * 1000) fail('nextUpdateAt 与 generatedAt 相差应为 10 分钟');

  const noSummary = articles.filter((a) => !a.summary).length;
  const noCover = ads.filter((a) => !a.cover).length;
  if (noSummary) warn('有 ' + noSummary + ' 篇文章没有摘要');
  if (noCover) warn('有 ' + noCover + ' 条广告没有封面图');
  ok('批次 ' + seed.batchId + ' · 文章 ' + articles.length + ' 篇（' + JSON.stringify(catCount) + '）· 广告 ' + ads.length + ' 条');
}

/* ============================== 5. 云函数定时配置 ============================== */
console.log('\n[5/5] 云函数配置');
const cfConfigFile = path.join(CF, 'config.json');
if (!fs.existsSync(cfConfigFile)) fail('缺少 cloudfunctions/feedCrawler/config.json');
else {
  const cfConfig = JSON.parse(read(cfConfigFile));
  const trigger = (cfConfig.triggers || []).filter((t) => t.type === 'timer')[0];
  if (!trigger) fail('config.json 未配置 timer 触发器');
  else if (trigger.config !== '0 */10 * * * * *') fail('定时触发器 cron 应为 0 */10 * * * * *，实际 ' + trigger.config);
  else ok('定时触发器：' + trigger.config + '（每 10 分钟）');
}
const cfPkgFile = path.join(CF, 'package.json');
if (!fs.existsSync(cfPkgFile)) fail('缺少云函数 package.json');
else {
  const cfPkg = JSON.parse(read(cfPkgFile));
  if (!cfPkg.dependencies || !cfPkg.dependencies['wx-server-sdk']) fail('云函数 package.json 缺少 wx-server-sdk 依赖');
  else ok('云函数依赖：wx-server-sdk ' + cfPkg.dependencies['wx-server-sdk']);
}

/* ============================== 结果 ============================== */
console.log('\n========================================');
if (errors.length === 0) {
  console.log('校验通过' + (warnings.length ? '（' + warnings.length + ' 条提示）' : '') + '。');
  process.exit(0);
} else {
  console.log('发现 ' + errors.length + ' 个问题：');
  errors.forEach((e) => console.log('  - ' + e));
  process.exit(1);
}