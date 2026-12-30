/**
 * 内容源适配层：每个函数返回统一结构的原始条目
 * { title, url, summary, cover, publishedAt, source, sourceKey, heat, brand, agency, tags, author }
 *
 * 所有源都无需登录、无需 API Key。单个源失败不影响整体，由 crawler 统一容错。
 */
const fs = require('fs');
const path = require('path');
const { fetchText, fetchJson, fetchPostJson } = require('./http');
const T = require('./text');

/* ----------------------------- 通用 RSS 解析 ----------------------------- */

function pickTag(block, tag) {
  const re = new RegExp('<' + tag.replace(':', '\\:') + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + tag.replace(':', '\\:') + '>', 'i');
  const m = block.match(re);
  return m ? m[1] : '';
}

function firstImg(html) {
  if (!html) return '';
  const m = String(html).match(/<img[^>]+(?:data-src|data-original|src)=["']([^"']+)["']/i);
  if (!m) return '';
  const src = T.decodeHtmlAttr(m[1]);
  if (!src || src.indexOf('data:') === 0 || /(?:^|\/)(?:loading|placeholder|spacer)\.(?:gif|png)/i.test(src)) return '';
  return src.indexOf('//') === 0 ? 'https:' + src : src;
}

function parseRss(xml) {
  const items = [];
  const re = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const block = m[1];
    items.push({
      title: T.cleanText(T.stripCdata(pickTag(block, 'title'))),
      link: T.stripCdata(pickTag(block, 'link')).trim(),
      guid: T.cleanText(pickTag(block, 'guid')),
      description: pickTag(block, 'description'),
      content: pickTag(block, 'content:encoded'),
      pubDate: T.cleanText(pickTag(block, 'pubDate')),
      author: T.cleanText(pickTag(block, 'dc:creator') || pickTag(block, 'author')),
      category: T.cleanText(pickTag(block, 'category')),
      thumbnail: T.decodeHtmlAttr(T.stripCdata(pickTag(block, 'thumbnail'))),
      viewCount: parseInt(T.cleanText(pickTag(block, 'viewCount')) || '0', 10) || 0
    });
  }
  return items;
}

/* ----------------------------- 社会 / 时政 ----------------------------- */

async function fetchChinanewsRss(feedUrl, sourceKey, sourceName) {
  const res = await fetchText(feedUrl, { timeout: 11000 });
  return parseRss(res.body).map((it) => ({
    title: it.title,
    url: it.link,
    summary: T.truncate(T.cleanText(it.description), 220),
    cover: firstImg(it.description),
    publishedAt: T.parseDate(it.pubDate),
    source: sourceName,
    sourceKey
  }));
}

const fetchSociety = () =>
  fetchChinanewsRss('https://www.chinanews.com.cn/rss/society.xml', 'chinanews_society', '中国新闻网');

const fetchPoliticsCn = () =>
  fetchChinanewsRss('https://www.chinanews.com.cn/rss/china.xml', 'chinanews_china', '中国新闻网');

/* ---------- 扩展信源：主流媒体与垂直媒体 RSS ---------- */
const fetchChinanewsScroll = () =>
  fetchChinanewsRss('https://www.chinanews.com.cn/rss/scroll-news.xml', 'chinanews_scroll', '中国新闻网');
const fetchChinanewsImport = () =>
  fetchChinanewsRss('https://www.chinanews.com.cn/rss/importnews.xml', 'chinanews_import', '中国新闻网');
const fetchPeoplePolitics = () =>
  fetchChinanewsRss('http://www.people.com.cn/rss/politics.xml', 'people_politics', '人民网');
const fetchPeopleSociety = () =>
  fetchChinanewsRss('http://www.people.com.cn/rss/society.xml', 'people_society', '人民网');
const fetchPeopleFinance = () =>
  fetchChinanewsRss('http://www.people.com.cn/rss/finance.xml', 'people_finance', '人民网');
const fetchCyzone = () =>
  fetchChinanewsRss('https://www.cyzone.cn/rss/', 'cyzone', '创业邦');
const fetchQbitai = () =>
  fetchChinanewsRss('https://www.qbitai.com/feed', 'qbitai', '量子位');
const fetchIfanr = () =>
  fetchChinanewsRss('https://www.ifanr.com/feed', 'ifanr', '爱范儿');
const fetchWoshipm = () =>
  fetchChinanewsRss('https://www.woshipm.com/feed', 'woshipm', '人人都是产品经理');
const fetchYunyingpai = () =>
  fetchChinanewsRss('https://www.yunyingpai.com/feed', 'yunyingpai', '运营派');

/** 中国政府网「要闻」列表（JSON 数据源） */
async function fetchGovCn() {
  const list = await fetchJson('https://www.gov.cn/yaowen/liebiao/YAOWENLIEBIAO.json', { timeout: 11000 });
  if (!Array.isArray(list)) return [];
  return list
    .filter((it) => /^https?:\/\/(?:www\.)?gov\.cn\//i.test(String(it.URL || '').trim())) // 过滤外链视频（如 tv.cctv.com），保留图文稿
    .slice(0, 60)
    .map((it) => ({
      title: T.cleanText(it.TITLE),
      url: String(it.URL || '').trim(),
      summary: '',
      cover: '',
      publishedAt: T.parseDate(it.DOCRELPUBTIME),
      source: '中国政府网',
      sourceKey: 'gov_cn'
    }));
}

/** 为选中的中国政府网文章补充摘要与精确发布时间（按需调用，数量很少） */
async function enrichGovItem(item) {
  if (!item || !/^https?:\/\/(?:www\.)?gov\.cn\//i.test(item.url)) return item;
  try {
    const res = await fetchText(item.url, { timeout: 8000 });
    const html = res.body;
    const desc =
      html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
    if (desc) {
      const text = T.cleanText(desc[1]);
      if (text && text.length >= 8) item.summary = T.truncate(text, 220);
    }
    const time = html.match(/<meta[^>]+name=["']firstpublishedtime["'][^>]+content=["']([^"']+)["']/i);
    if (time) {
      const ts = T.parseDate(time[1]);
      if (ts) item.publishedAt = ts;
    }
    if (!item.summary) {
      const p = html.match(/<div[^>]+class=["'][^"']*(?:pages_content|TRS_Editor|content)[^"']*["'][^>]*>[\s\S]*?<p[^>]*>([\s\S]{20,400}?)<\/p>/i);
      if (p) item.summary = T.truncate(T.cleanText(p[1]), 220);
    }
  } catch (e) {
    // 详情页失败不影响列表数据
  }
  return item;
}

/* ----------------------------- 市场 ----------------------------- */

async function fetch36KrFlash() {
  const res = await fetchText('https://www.36kr.com/feed-newsflash', { timeout: 11000 });
  return parseRss(res.body).map((it) => ({
    title: it.title,
    url: it.link.replace(/\?f=rss$/, ''),
    summary: T.truncate(T.cleanText(it.description), 220),
    cover: '',
    publishedAt: T.parseDate(it.pubDate),
    source: '36氪',
    sourceKey: 'kr36_flash'
  }));
}

async function fetchHuxiu() {
  const res = await fetchText('https://www.huxiu.com/rss/0.xml', { timeout: 11000 });
  return parseRss(res.body).map((it) => {
    const text = T.cleanText(it.description || it.content);
    return {
      title: it.title,
      url: it.link.replace(/\?f=rss$/, ''),
      summary: T.truncate(text, 220),
      cover: firstImg(it.content || it.description) || it.thumbnail || '',
      publishedAt: T.parseDate(it.pubDate),
      source: '虎嗅',
      sourceKey: 'huxiu',
      heat: it.viewCount || 0
    };
  });
}

async function fetchTmtpost() {
  const res = await fetchText('https://www.tmtpost.com/rss.xml', { timeout: 11000 });
  return parseRss(res.body).map((it) => ({
    title: it.title,
    url: it.link,
    summary: T.truncate(T.cleanText(it.description) || T.cleanText(it.content), 220),
    cover: firstImg(it.content) || firstImg(it.description),
    publishedAt: T.parseDate(it.pubDate),
    source: '钛媒体',
    sourceKey: 'tmtpost',
    author: it.author
  }));
}

/* ----------------------------- 营销 / 文案（HTML 列表） ----------------------------- */

function absUrl(url, base) {
  const u = T.decodeHtmlAttr(url);
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  if (u.indexOf('//') === 0) return 'https:' + u;
  return base.replace(/\/$/, '') + (u.charAt(0) === '/' ? '' : '/') + u;
}

/** 数英网 · 热文（品牌营销文章池） */
async function fetchDigitalingHot() {
  const res = await fetchText('https://www.digitaling.com/articles/hot', { timeout: 12000 });
  const html = res.body;
  const out = [];
  const re = /<li[^>]*class="[^"]*\bcon_(\d+)\b[^"]*"[^>]*>([\s\S]*?)<\/li>/g;
  let m;
  while ((m = re.exec(html))) {
    const block = m[2];
    const a = block.match(/<h3[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!a) continue;
    const titleAttr = a[0].match(/\btitle="([^"]*)"/);
    const title = T.cleanText(titleAttr ? titleAttr[1] : a[2]);
    if (!title) continue;
    const sum = block.match(/<p class="font_14[^"]*color_666"[^>]*>([\s\S]*?)<\/p>/);
    const cover =
      (block.match(/data-original="([^"]+)"/) || block.match(/<img[^>]+src="(https:\/\/file\.digitaling\.com\/eImg\/cover\/[^"]+)"/) || [])[1] || '';
    const date = block.match(/<label[^>]*>(\d{4}-\d{2}-\d{2})<\/label>/);
    const likes = block.match(/gbs_fav[^>]*>[\s\S]*?<em[^>]*>(\d+)<\/em>/);
    const favs = block.match(/gbs_coll[^>]*>[\s\S]*?<em[^>]*>(\d+)<\/em>/);
    out.push({
      title,
      url: absUrl(a[1], 'https://www.digitaling.com'),
      summary: T.truncate(T.cleanText(sum ? sum[1] : ''), 220),
      cover: absUrl(cover, 'https://www.digitaling.com'),
      publishedAt: date ? T.parseDate(date[1]) : null,
      source: '数英网',
      sourceKey: 'digitaling_hot',
      heat: (likes ? parseInt(likes[1], 10) : 0) + (favs ? parseInt(favs[1], 10) : 0)
    });
  }
  return out;
}

/** 数英网 · 多关键词搜索（文案 / 广告语 / 金句 / 广告片 / 品牌文案 / slogan），按最新排序 */
const COPY_KEYWORDS = ['文案', '广告语', '金句', '广告片', '品牌文案', 'slogan', '广告文案', '文案策划', '神文案'];

async function fetchDigitalingCopyOne(keyword, sourceKey) {
  const url = 'https://www.digitaling.com/search/articles/?kw=' + encodeURIComponent(keyword);
  const res = await fetchText(url, { timeout: 12000 });
  const html = res.body;
  const out = [];
  const re = /<li class="flex">([\s\S]*?)<\/li>/g;
  let m;
  while ((m = re.exec(html))) {
    const block = m[1];
    const urlM = block.match(/https:\/\/www\.digitaling\.com\/articles\/\d+\.html/);
    const h5 = block.match(/<h5[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/);
    if (!urlM || !h5) continue;
    const desc = block.match(/<p class="desc[^"]*">[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/);
    const cover = block.match(/<img[^>]+src="([^"]+)"/);
    const date = block.match(/<span class="color_969[^"]*">(\d{4}-\d{2}-\d{2})<\/span>/);
    const author = block.match(/class="mxw_140[^"]*"[^>]*>([^<]+)</);
    const likes = block.match(/gicon_zan_fill"><\/i>(\d+)/);
    const title = T.cleanText(h5[1]);
    if (!title) continue;
    out.push({
      title,
      url: urlM[0],
      summary: T.truncate(T.cleanText(desc ? desc[1] : ''), 220),
      cover: absUrl(cover ? cover[1] : '', 'https://www.digitaling.com'),
      publishedAt: date ? T.parseDate(date[1]) : null,
      source: '数英网',
      sourceKey: sourceKey || 'digitaling_copy',
      author: author ? T.cleanText(author[1]) : '',
      keyword,
      heat: likes ? parseInt(likes[1], 10) : 0
    });
  }
  return out;
}

/** 数英网 · 脚本 / 影视剧 / AI 剧作相关检索 */
const SCRIPT_KEYWORDS = ['短剧', '微短剧', 'AI短剧', '剧本', '编剧', 'AI编剧', 'AI剧作', '影视剧', '剧集', 'AI漫剧', '漫剧', '网文改编', '短剧出海', '剧本创作', '短剧营销', '影视营销', 'AI影视', 'AI剧本', '小说改编', 'AIGC短剧', '真人短剧', '分镜', '品牌短剧', '短剧行业', '影视制作', '影视创作'];

async function fetchDigitalingScript() {
  const results = await Promise.all(
    SCRIPT_KEYWORDS.map((kw) => fetchDigitalingCopyOne(kw, 'digitaling_script').catch(() => []))
  );
  const all = [];
  results.forEach((list) => all.push.apply(all, list));
  return all;
}

/** 中新网 · 文化 / 创意频道（用于补充剧作、影视文化类信息） */
const fetchCultureRss = () =>
  fetchChinanewsRss('https://www.chinanews.com.cn/rss/culture.xml', 'chinanews_culture', '中国新闻网');
const fetchCreativeRss = () =>
  fetchChinanewsRss('https://www.chinanews.com.cn/rss/chuangyi.xml', 'chinanews_creative', '中国新闻网');

async function fetchDigitalingCopy() {
  const results = await Promise.all(
    COPY_KEYWORDS.map((kw) => fetchDigitalingCopyOne(kw).catch(() => []))
  );
  const all = [];
  results.forEach((list) => all.push.apply(all, list));
  return all;
}

/** 数英网 · 多关键词搜索（品牌营销 / 广告案例 / 创意），用于扩充品牌营销文章池并覆盖 2025 年以来的内容 */
const MARKETING_KEYWORDS = ['营销', '品牌', '广告', '案例', '创意', '联名', '代言', '洞察', '海报', '短片', '视觉设计', '广告创意'];

async function fetchDigitalingMarketing() {
  const results = await Promise.all(
    MARKETING_KEYWORDS.map((kw) => fetchDigitalingCopyOne(kw).catch(() => []))
  );
  const all = [];
  results.forEach((list) => all.push.apply(all, list));
  return all;
}

/** 数英网 · 项目库（品牌广告案例池） */
async function fetchDigitalingProjects() {
  const res = await fetchText('https://www.digitaling.com/projects', { timeout: 12000 });
  const html = res.body;
  const parts = html.split('<div class="f_l work_item').slice(1);
  const out = [];
  for (const raw of parts) {
    const block = raw.slice(0, 4500);
    const urlM = block.match(/\/projects\/(\d+)\.html/);
    const h3 = block.match(/<h3[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!urlM || !h3) continue;
    const titleAttr = h3[0].match(/\btitle="([^"]*)"/);
    const title = T.cleanText(titleAttr ? titleAttr[1] : h3[2]);
    if (!title) continue;
    const cover =
      (block.match(/data-original="([^"]+)"/) || block.match(/<img[^>]+src="(https:\/\/file\.digitaling\.com\/eImg\/cover\/[^"]+)"/) || [])[1] || '';
    const brandM = block.match(/\/company\/\d+"[^>]*\btitle="([^"]+)"/);
    const brandText = block.match(/<em>Brand:<\/em>\s*([^<]+)</);
    const agencyM = block.match(/<em>By:<\/em>\s*<a[^>]*>([\s\S]*?)<\/a>/);
    const date = block.match(/<label[^>]*>(\d{4}-\d{2}-\d{2})<\/label>/);
    const score = block.match(/gbs_star[^>]*>[\s\S]*?<em[^>]*>(\d+)<\/em>/);
    out.push({
      title,
      url: 'https://www.digitaling.com/projects/' + urlM[1] + '.html',
      summary: '',
      cover: absUrl(cover, 'https://www.digitaling.com'),
      publishedAt: date ? T.parseDate(date[1]) : null,
      source: '数英网',
      sourceKey: 'digitaling_projects',
      brand: brandM ? T.cleanText(brandM[1]) : brandText ? T.cleanText(brandText[1]) : '',
      agency: agencyM ? T.cleanText(agencyM[1]) : '',
      heat: score ? parseInt(score[1], 10) : 0
    });
  }
  return out;
}

/** 广告门 · 首页热文（品牌营销文章池，带图） */
async function fetchAdquan() {
  const res = await fetchText('https://www.adquan.com/', { timeout: 12000 });
  const html = res.body;
  const parts = html.split('<div class="article_1">').slice(1);
  const out = [];
  const seen = {};
  for (const raw of parts) {
    const block = raw.slice(0, 2600);
    const urlM = block.match(/href="(https:\/\/www\.adquan\.com\/article\/\d+)"/);
    const titleM = block.match(/<p class="article_2_p">([\s\S]*?)<\/p>/);
    if (!urlM || !titleM) continue;
    const url = urlM[1];
    if (seen[url]) continue;
    seen[url] = 1;
    const img = block.match(/class="article_1_img"[^>]+src="([^"]+)"/) || block.match(/<img[^>]+src="(https:\/\/oss\.adquan\.com\/[^"]+)"/);
    const date = block.match(/<div class="article_1_fu">[\s\S]*?<p>(\d{4}\/\d{1,2}\/\d{1,2})<\/p>/);
    const summary = block.match(/<div class="article_1_fu">\s*<p>([\s\S]*?)<\/p>/);
    out.push({
      title: T.cleanText(titleM[1]),
      url,
      summary: summary ? T.truncate(T.cleanText(summary[1]), 220) : '',
      cover: img ? absUrl(img[1], 'https://www.adquan.com') : '',
      publishedAt: date ? T.parseDate(date[1]) : null,
      source: '广告门',
      sourceKey: 'adquan_hot'
    });
  }
  return out.filter((x) => x.title);
}

/* ----------------------------- 广告门案例库历史归档（用于每日品牌广告精选） ----------------------------- */
const AQ_ARCHIVE_FILE = path.join(__dirname, '..', '..', '..', 'data', 'ads-adquan-archive.json');
const AQ_ARCHIVE_START = Date.UTC(2025, 0, 1, 0, 0, 0) - 8 * 3600000;
const AQ_MAX_PAGES = 95;
const AQ_REFRESH_PAGES = 2;

function parseAdquanHtml(html) {
  const parts = html.split('<div class="article_1">').slice(1);
  const out = [];
  const seen = {};
  for (const raw of parts) {
    const block = raw.slice(0, 2600);
    const urlM = block.match(/href="(https:\/\/www\.adquan\.com\/article\/\d+)"/);
    const titleM = block.match(/<p class="article_2_p">([\s\S]*?)<\/p>/);
    if (!urlM || !titleM) continue;
    const url = urlM[1];
    if (seen[url]) continue;
    seen[url] = 1;
    const img = block.match(/class="article_1_img"[^>]+src="([^"]+)"/) || block.match(/<img[^>]+src="(https:\/\/oss\.adquan\.com\/[^"]+)"/);
    const date = block.match(/<div class="article_1_fu">[\s\S]*?<p>(\d{4}\/\d{1,2}\/\d{1,2})<\/p>/);
    const summary = block.match(/<div class="article_1_fu">\s*<p>([\s\S]*?)<\/p>/);
    out.push({
      title: T.cleanText(titleM[1]),
      url,
      summary: summary ? T.truncate(T.cleanText(summary[1]), 220) : '',
      cover: img ? absUrl(img[1], 'https://www.adquan.com') : '',
      publishedAt: date ? T.parseDate(date[1]) : null,
      source: '广告门',
      sourceKey: 'adquan_archive'
    });
  }
  return out.filter((x) => x.title);
}

async function fetchAdquanArchive(now) {
  const cur = now || Date.now();
  let cache = { updatedAt: 0, items: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(AQ_ARCHIVE_FILE, 'utf8'));
    if (raw && Array.isArray(raw.items)) cache = raw;
  } catch (e) { /* 首次无缓存 */ }
  const cacheFresh = cache.updatedAt && cur - cache.updatedAt < 7 * 24 * 3600 * 1000 && cache.items.length > 0;
  if (cacheFresh) return cache.items;
  const maxPages = 4;
  const fetched = [];
  let stop = false;
  for (let start = 1; start <= maxPages && !stop; start += 3) {
    const pages = [];
    for (let p = start; p < start + 3 && p <= maxPages; p++) pages.push(p);
    const results = await Promise.all(
      pages.map((p) =>
        fetchText('https://www.adquan.com/case_library/index?page=' + p, { timeout: 15000 })
          .then((r) => parseAdquanHtml(r.body))
          .catch(() => [])
      )
    );
    for (const items of results) {
      if (!items.length) continue;
      let sawOld = false;
      items.forEach((it) => {
        if (!it.publishedAt) return;
        if (it.publishedAt < AQ_ARCHIVE_START) { sawOld = true; return; }
        fetched.push(it);
      });
      if (sawOld) stop = true;
    }
  }
  const merged = new Map();
  const add = (it) => {
    if (!it || !it.url || !it.publishedAt || it.publishedAt < AQ_ARCHIVE_START) return;
    if (!merged.has(it.url)) merged.set(it.url, it);
  };
  fetched.forEach(add);
  (cache.items || []).forEach(add);
  const all = [...merged.values()].sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));
  if (fetched.length || !cache.items.length) {
    try {
      fs.mkdirSync(path.dirname(AQ_ARCHIVE_FILE), { recursive: true });
      const tmp = AQ_ARCHIVE_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ updatedAt: cur, items: all }), 'utf8');
      fs.renameSync(tmp, AQ_ARCHIVE_FILE);
    } catch (e) {}
  }
  return all;
}

/* ----------------------------- SocialBeta 品牌广告快讯 ----------------------------- */

function beijingDayStart(ms) {
  const p = T.beijingParts(ms);
  return Date.UTC(p.year, p.month - 1, p.day, 0, 0, 0) - 8 * 3600000;
}

function parseSocialBetaDate(text, now) {
  const s = String(text || '').trim();
  if (!s) return null;
  let m;
  if ((m = s.match(/^(\d+)\s*分钟前/))) return now - parseInt(m[1], 10) * 60000;
  if ((m = s.match(/^(\d+)\s*小时前/))) return now - parseInt(m[1], 10) * 3600000;
  if (s === '刚刚') return now;
  if ((m = s.match(/^(今天|昨天|前天)\s*(\d{1,2}):(\d{2})/))) {
    const offsetDays = m[1] === '今天' ? 0 : m[1] === '昨天' ? 1 : 2;
    return beijingDayStart(now) - offsetDays * 86400000 + (parseInt(m[2], 10) * 60 + parseInt(m[3], 10)) * 60000;
  }
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/))) {
    const hh = parseInt(m[4] || '0', 10);
    const mm = parseInt(m[5] || '0', 10);
    return Date.UTC(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10), hh, mm, 0) - 8 * 3600000;
  }
  if ((m = s.match(/^(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/))) {
    const nowP = T.beijingParts(now);
    let year = nowP.year;
    if (parseInt(m[1], 10) > nowP.month + 1) year -= 1;
    const hh = parseInt(m[3] || '0', 10);
    const mm = parseInt(m[4] || '0', 10);
    return Date.UTC(year, parseInt(m[1], 10) - 1, parseInt(m[2], 10), hh, mm, 0) - 8 * 3600000;
  }
  return T.parseDate(s);
}

function parseSocialBetaHtml(html, now) {
  const re = /<li[^>]*>\s*<a[^>]*class="pic"[^>]*href="(https:\/\/socialbeta\.com\/campaign\/\d+)"[^>]*>([\s\S]*?)<\/li>/g;
  const out = [];
  let m;
  while ((m = re.exec(html))) {
    const url = m[1];
    const block = m[2];
    const img = block.match(/<img[^>]+src="([^"]+)"/);
    const tit = block.match(/<div class="tit">[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/);
    if (!tit) continue;
    const meta = block.match(/<div class="meta[^"]*">([\s\S]*?)<\/div>/);
    const date = block.match(/<div class="date">([\s\S]*?)<\/div>/);
    const brand = block.match(/\/brand\/([^"]+)"[^>]*>([^<]+)</);
    const tags = [];
    const tagRe = /\/tag\/[^"]+"[^>]*>([^<]+)</g;
    let tm;
    while ((tm = tagRe.exec(block))) tags.push(T.decodeEntities(tm[1]).trim());
    const title = T.cleanText(tit[1]);
    if (!title) continue;
    out.push({
      title,
      url,
      summary: T.truncate(T.cleanText(meta ? meta[1] : ''), 140),
      cover: img ? absUrl(img[1], 'https://socialbeta.com') : '',
      publishedAt: parseSocialBetaDate(T.cleanText(date ? date[1] : ''), now),
      source: 'SocialBeta',
      sourceKey: 'socialbeta_campaign',
      brand: brand ? T.decodeEntities(brand[2]).trim() : '',
      tags
    });
  }
  return out;
}

async function fetchSocialBetaCampaigns(now) {
  const res = await fetchText('https://socialbeta.com/campaign', { timeout: 12000 });
  return parseSocialBetaHtml(res.body, now || Date.now());
}

/* ----------------------------- SocialBeta 2025 至今品牌广告档案 ----------------------------- */
const SB_ARCHIVE_FILE = path.join(__dirname, '..', '..', '..', 'data', 'ads-archive.json');
const SB_ARCHIVE_START = Date.UTC(2025, 0, 1, 0, 0, 0) - 8 * 3600000;
const SB_MAX_PAGES = 175;
const SB_REFRESH_PAGES = 4;

async function fetchSocialBetaArchive(now) {
  const cur = now || Date.now();
  let cache = { updatedAt: 0, items: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(SB_ARCHIVE_FILE, 'utf8'));
    if (raw && Array.isArray(raw.items)) cache = raw;
  } catch (e) { /* 首次无缓存 */ }
  const cacheFresh = cache.updatedAt && cur - cache.updatedAt < 12 * 3600 * 1000 && cache.items.length > 0;

  let firstHtml = '';
  let dateParam = '';
  try {
    const res = await fetchText('https://socialbeta.com/campaign', { timeout: 15000 });
    firstHtml = res.body;
    const dm = firstHtml.match(/class="more"[\s\S]*?date="(\d+)"/);
    if (dm) dateParam = dm[1];
  } catch (e) { /* 首页失败则仅用缓存 */ }
  if (!dateParam) dateParam = String(Math.floor(cur / 1000));

  const fetched = [];
  const pushPage = (html) => {
    const items = parseSocialBetaHtml(html, cur);
    items.forEach((it) => {
      if (it.publishedAt && it.publishedAt >= SB_ARCHIVE_START) fetched.push(it);
    });
    return items;
  };
  if (firstHtml) pushPage(firstHtml);

  const lastPage = cacheFresh ? SB_REFRESH_PAGES : SB_MAX_PAGES;
  const pageSize = 5;
  for (let start = 2; start <= lastPage; start += pageSize) {
    const nums = [];
    for (let p = start; p < start + pageSize && p <= lastPage; p++) nums.push(p);
    const results = await Promise.all(
      nums.map((p) =>
        fetchText('https://socialbeta.com/get/campaign?page=' + p + '&date=' + dateParam, { timeout: 15000 })
          .then((r) => parseSocialBetaHtml(r.body, cur))
          .catch(() => [])
      )
    );
    let stop = false;
    results.forEach((items) => {
      if (!items.length) { stop = true; return; }
      items.forEach((it) => {
        if (it.publishedAt && it.publishedAt >= SB_ARCHIVE_START) fetched.push(it);
      });
      const minTs = Math.min.apply(null, items.map((it) => it.publishedAt || cur));
      if (minTs < SB_ARCHIVE_START) stop = true;
    });
    if (stop) break;
  }

  const merged = new Map();
  const add = (it) => {
    if (!it || !it.url || !it.publishedAt || it.publishedAt < SB_ARCHIVE_START) return;
    if (!merged.has(it.url)) merged.set(it.url, it);
  };
  fetched.forEach(add);
  (cache.items || []).forEach(add); // 新抓取的优先；旧缓存补全历史
  const all = [...merged.values()].sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));

  if (fetched.length || !cache.items.length) {
    try {
      fs.mkdirSync(path.dirname(SB_ARCHIVE_FILE), { recursive: true });
      const tmp = SB_ARCHIVE_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ updatedAt: cur, items: all }), 'utf8');
      fs.renameSync(tmp, SB_ARCHIVE_FILE);
    } catch (e) { /* 写入失败不影响本次返回 */ }
  }
  return all;
}

/* ----------------------------- 数英项目库历史归档（用于每日品牌广告精选） ----------------------------- */
const DL_ARCHIVE_FILE = path.join(__dirname, '..', '..', '..', 'data', 'ads-digitaling-archive.json');
const DL_ARCHIVE_START = SB_ARCHIVE_START;
const DL_MAX_PAGES = 260;
const DL_CACHE_FRESH_MS = 5 * 60 * 1000;

function mapDigitalingApiItem(it) {
  if (!it || !it.proId || !it.title) return null;
  const ts = Number(it.publishTime) ? Number(it.publishTime) * 1000 : null;
  return {
    title: T.cleanText(it.title),
    url: 'https://www.digitaling.com/projects/' + it.proId + '.html',
    summary: '',
    cover: T.decodeHtmlAttr(String(it.cover || '').trim()),
    publishedAt: ts,
    source: '数英网',
    sourceKey: 'digitaling_archive',
    brand: T.cleanText(it.brandName || ''),
    agency: T.cleanText(it.agencyName || ''),
    tags: String(it.tags || '').split(',').map((s) => T.cleanText(s)).filter(Boolean).slice(0, 4),
    heat: Number(it.viewCount) || 0
  };
}

async function fetchDigitalingArchive(now) {
  const cur = now || Date.now();
  let cache = { updatedAt: 0, items: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(DL_ARCHIVE_FILE, 'utf8'));
    if (raw && Array.isArray(raw.items)) cache = raw;
  } catch (e) { /* 首次无缓存 */ }
  const cacheFresh = cache.updatedAt && cur - cache.updatedAt < DL_CACHE_FRESH_MS && cache.items.length > 0;
  if (cacheFresh) return cache.items;

  const stamp = String(Math.floor(cur / 1000));

  const existingUrls = new Set((cache.items || []).map((it) => it.url).filter(Boolean));
  const cacheNewest = (cache.items || []).reduce((m, it) => Math.max(m, it.publishedAt || 0), 0);
  const maxPages = DL_MAX_PAGES;
  const fetched = [];
  let stop = false;
  let fetchFailed = false;
  const fetchOne = async (page) => {
    const body = 'page=' + page + '&type=projects/all&indu=0&stamp=' + encodeURIComponent(stamp);
    const opts = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: 'https://www.digitaling.com/projects/all',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36'
      },
      body
    };
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) opts.signal = AbortSignal.timeout(12000);
    const r = await fetch('https://www.digitaling.com/api/projectList', opts);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (!j || j.isSuccess != 1) return { ok:false, items: [] };
    return { ok:true, items: Array.isArray(j.content) ? j.content : [] };
  };
  // 从第 1 页开始抓取（此前从第 2 页起跳，导致漏掉最新一期项目）；
  // 已归档时抓到「本页最新时间不晚于缓存最新时间」即停止，避免每次重复全量翻页。
  for (let start = 1; start <= maxPages && !stop; start += 2) {
    const pages = [];
    for (let p = start; p < start + 2 && p <= maxPages; p++) pages.push(p);
    const results = await Promise.all(
      pages.map((p) => fetchOne(p)
        .then((r) => Object.assign({ page: p }, r))
        .catch((err) => ({ ok: false, items: [], page: p, err: err && err.message ? err.message : String(err) })))
    );
    for (const r of results) {
      if (!r.ok || !r.items.length) {
        if (!r.ok) {
          fetchFailed = true;
          console.warn('[digitalingArchive] page ' + r.page + ' failed: ' + (r.err || 'empty response'));
        }
        stop = true;
        continue;
      }
      let pageMax = 0;
      let sawOld = false;
      r.items.forEach((raw) => {
        const it = mapDigitalingApiItem(raw);
        if (!it || !it.publishedAt) return;
        if (it.publishedAt > pageMax) pageMax = it.publishedAt;
        if (it.publishedAt < DL_ARCHIVE_START) { sawOld = true; return; }
        if (!existingUrls.has(it.url)) fetched.push(it);
      });
      if (sawOld) stop = true;
      if (cacheNewest && pageMax && pageMax <= cacheNewest) stop = true;
    }
  }

  const merged = new Map();
  const add = (it) => {
    if (!it || !it.url || !it.publishedAt || it.publishedAt < DL_ARCHIVE_START) return;
    if (!merged.has(it.url)) merged.set(it.url, it);
  };
  fetched.forEach(add);
  (cache.items || []).forEach(add);
  const all = [...merged.values()].sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));
  console.log('[digitalingArchive] refreshed: fetched=' + fetched.length + ', total=' + all.length);
  if (fetchFailed) console.warn('[digitalingArchive] 本次抓取失败（云端 IP 可能被数英网限制），保留已有归档 ' + all.length + ' 条');

  if (fetched.length || !cache.items.length) {
    try {
      fs.mkdirSync(path.dirname(DL_ARCHIVE_FILE), { recursive: true });
      const tmp = DL_ARCHIVE_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ updatedAt: cur, items: all }), 'utf8');
      fs.renameSync(tmp, DL_ARCHIVE_FILE);
    } catch (e) { /* 写入失败不影响本次返回 */ }
  }
  return all;
}

/* ----------------------------- 梅花网作品库历史归档（用于每日品牌广告精选） ----------------------------- */
const MH_ARCHIVE_FILE = path.join(__dirname, '..', '..', '..', 'data', 'ads-meihua-archive.json');
const MH_ARCHIVE_START = SB_ARCHIVE_START;
const MH_MAX_PAGES = 130;
const MH_PAGE_SIZE = 45;
const MH_CACHE_FRESH_MS = 5 * 60 * 1000;
const MH_CLIENT_FALLBACK = '6e34b1d3c1966e2ad0e3341fba0d904a';

function mapMeihuaApiItem(it) {
  if (!it || !it.compositionId || !it.title) return null;
  const ts = Number(it.gmtPublish) || null;
  const cover = String(it.cover || '').trim();
  let tags = [];
  if (Array.isArray(it.tags)) {
    tags = it.tags.map((tag) => {
      if (typeof tag === 'string') return tag;
      if (tag && typeof tag === 'object') return tag.name || tag.tagName || tag.title || '';
      return '';
    }).map((s) => T.cleanText(s)).filter(Boolean).slice(0, 4);
  }
  return {
    title: T.cleanText(it.title),
    url: 'https://www.meihua.info/shots/' + it.compositionId,
    summary: T.truncate(T.cleanText(it.summary || ''), 140),
    cover: cover ? cover + '?imageMogr2/thumbnail/!640x480r/size-limit/80k/gravity/center/crop/640x480' : '',
    publishedAt: ts,
    source: '梅花网',
    sourceKey: 'meihua_archive',
    brand: T.cleanText(it.brandName || ''),
    agency: T.cleanText(it.orgAuthorName || it.authorName || ''),
    tags,
    heat: Number(it.views) || 0
  };
}

async function fetchMeihuaPage(page, client) {
  const terms = {
    term: { type: 2 },
    recommended: false,
    page,
    limit: MH_PAGE_SIZE,
    sort: [{ key: 'gmtPublish', value: 'desc' }]
  };
  const body = 'client=' + encodeURIComponent(client) + '&terms=' + encodeURIComponent(JSON.stringify(terms));
  const opts = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      Referer: 'https://www.meihua.info/shots!2!0!0!0!0',
      Origin: 'https://www.meihua.info'
    },
    body
  };
  if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) opts.signal = AbortSignal.timeout(16000);
  const r = await fetch('https://rest.meihua.info/composition/compositions', opts);
  if (!r.ok) return { ok: false, items: [] };
  const j = await r.json();
  if (!j || !j.success || !j.data) return { ok: false, items: [] };
  return { ok: true, items: Array.isArray(j.data.list) ? j.data.list : [] };
}

async function fetchMeihuaArchive(now) {
  const cur = now || Date.now();
  let cache = { updatedAt: 0, items: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(MH_ARCHIVE_FILE, 'utf8'));
    if (raw && Array.isArray(raw.items)) cache = raw;
  } catch (e) { /* 首次无缓存 */ }
  const cacheFresh = cache.updatedAt && cur - cache.updatedAt < MH_CACHE_FRESH_MS && cache.items.length > 0;
  if (cacheFresh) return cache.items;

  let client = '';
  try {
    const res = await fetchText('https://www.meihua.info/shots!2!0!0!0!0', { timeout: 4000 });
    const m = res.body.match(/"clientCode":"([a-zA-Z0-9]+)"/);
    if (m) client = m[1];
  } catch (e) {
    console.warn('[meihuaArchive] 列表页获取 clientCode 失败，使用兜底 client：' + (e && e.message ? e.message : String(e)));
  }
  if (!client) client = MH_CLIENT_FALLBACK;

  const existingUrls = new Set((cache.items || []).map((it) => it.url).filter(Boolean));
  const cacheNewest = (cache.items || []).reduce((m, it) => Math.max(m, it.publishedAt || 0), 0);
  const fetched = [];
  let stop = false;

  for (let start = 1; start <= MH_MAX_PAGES && !stop; start += 3) {
    const pages = [];
    for (let p = start; p < start + 3 && p <= MH_MAX_PAGES; p++) pages.push(p);
    const results = await Promise.all(
      pages.map((p) => fetchMeihuaPage(p, client)
        .then((r) => Object.assign({ page: p }, r))
        .catch((err) => ({ ok: false, items: [], page: p, err: err && err.message ? err.message : String(err) })))
    );
    for (const r of results) {
      if (!r.ok || !r.items.length) {
        if (!r.ok) console.warn('[meihuaArchive] page ' + r.page + ' failed: ' + (r.err || 'empty response'));
        stop = true;
        continue;
      }
      let pageMax = 0;
      let sawOld = false;
      r.items.forEach((raw) => {
        const it = mapMeihuaApiItem(raw);
        if (!it || !it.publishedAt) return;
        if (it.publishedAt > pageMax) pageMax = it.publishedAt;
        if (it.publishedAt < MH_ARCHIVE_START) { sawOld = true; return; }
        if (!existingUrls.has(it.url)) fetched.push(it);
      });
      if (sawOld) stop = true;
      if (cacheNewest && pageMax && pageMax <= cacheNewest) stop = true;
    }
  }

  const merged = new Map();
  const add = (it) => {
    if (!it || !it.url || !it.publishedAt || it.publishedAt < MH_ARCHIVE_START) return;
    if (!merged.has(it.url)) merged.set(it.url, it);
  };
  fetched.forEach(add);
  (cache.items || []).forEach(add);
  const all = [...merged.values()].sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));
  console.log('[meihuaArchive] refreshed: fetched=' + fetched.length + ', total=' + all.length);

  if (fetched.length || !cache.items.length) {
    try {
      fs.mkdirSync(path.dirname(MH_ARCHIVE_FILE), { recursive: true });
      const tmp = MH_ARCHIVE_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ updatedAt: cur, items: all }), 'utf8');
      fs.renameSync(tmp, MH_ARCHIVE_FILE);
    } catch (e) { /* 写入失败不影响本次返回 */ }
  }
  return all;
}

module.exports = {
  parseRss,
  fetchChinanewsRss,
  fetchSociety,
  fetchPoliticsCn,
  fetchChinanewsScroll,
  fetchChinanewsImport,
  fetchPeoplePolitics,
  fetchPeopleSociety,
  fetchPeopleFinance,
  fetchCyzone,
  fetchQbitai,
  fetchIfanr,
  fetchWoshipm,
  fetchYunyingpai,
  fetchGovCn,
  enrichGovItem,
  fetch36KrFlash,
  fetchHuxiu,
  fetchTmtpost,
  fetchDigitalingHot,
  fetchDigitalingCopy,
  fetchDigitalingCopyOne,
  fetchDigitalingMarketing,
  fetchDigitalingScript,
  fetchDigitalingProjects,
  fetchCultureRss,
  fetchCreativeRss,
  fetchAdquan,
  fetchAdquanArchive,
  fetchSocialBetaCampaigns,
  fetchSocialBetaArchive,
  fetchDigitalingArchive,
  fetchMeihuaArchive,
  parseSocialBetaDate
};
