/**
 * 数据规范化与展示字段装饰
 */
const fmt = require('./format');

const CATEGORIES = [
  { key: 'all', label: '全部' },
  { key: 'politics', label: '时政要闻' },
  { key: 'society', label: '社会民生' },
  { key: 'market', label: '财经商业' },
  { key: 'tech', label: '科技与AI' },
  { key: 'marketing', label: '品牌营销' },
  { key: 'creative', label: '广告创意' },
  { key: 'copy', label: '文案表达' },
  { key: 'script', label: '影视短剧' }
];

const CATEGORY_LABEL = {
  politics: '时政要闻',
  society: '社会民生',
  market: '财经商业',
  tech: '科技与AI',
  marketing: '品牌营销',
  creative: '广告创意',
  copy: '文案表达',
  script: '影视短剧'
};

/** 统一快照结构，补齐缺省字段，避免页面层写大量判空 */
function normalizeFeed(raw) {
  const src = raw || {};
  const articles = Array.isArray(src.articles) ? src.articles : [];
  const ads = Array.isArray(src.ads) ? src.ads : [];
  const intervalMinutes = Number(src.intervalMinutes) || Math.round((Number(src.intervalHours) || 10 / 60) * 60) || 10;
  const intervalHours = Number(src.intervalHours) || intervalMinutes / 60;
  const generatedAt = Number(src.generatedAt) || Date.now();
  const nextUpdateAt = Number(src.nextUpdateAt) || generatedAt + intervalMinutes * 60000;
  const byCategory = {};
  CATEGORIES.forEach((c) => {
    if (c.key !== 'all') byCategory[c.key] = 0;
  });
  articles.forEach((a) => {
    if (byCategory[a.category] != null) byCategory[a.category] += 1;
  });
  return {
    version: src.version || 1,
    batchId: src.batchId || '',
    generatedAt,
    generatedAtText: src.generatedAtText || fmt.formatDateTime(generatedAt),
    nextUpdateAt,
    nextUpdateAtText: src.nextUpdateAtText || fmt.formatDateTime(nextUpdateAt),
    intervalMinutes,
    intervalHours,
    timezone: src.timezone || 'Asia/Shanghai',
    articles,
    ads,
    counts: {
      articles: articles.length,
      ads: ads.length,
      byCategory
    },
    sources: Array.isArray(src.sources) ? src.sources : [],
    failedSources: Array.isArray(src.failedSources) ? src.failedSources : [],
    history: Array.isArray(src.history) ? src.history : []
  };
}

function decorateArticle(item, index, now) {
  const ts = now || Date.now();
  return Object.assign({}, item, {
    seq: fmt.padIndex(index),
    timeText: fmt.relativeTime(item.publishedAt, ts),
    dateTimeText: fmt.formatDateTime(item.publishedAt) || '时间未知',
    catClass: 'cat--' + (item.category || 'marketing'),
    catLabel: item.categoryLabel || CATEGORY_LABEL[item.category] || '热点',
    hasCover: !!item.cover,
    hasSummary: !!item.summary
  });
}

function decorateAd(item, index, now) {
  const ts = now || Date.now();
  return Object.assign({}, item, {
    seq: fmt.padIndex(index),
    timeText: fmt.relativeTime(item.publishedAt, ts),
    dateTimeText: fmt.formatDateTime(item.publishedAt) || '时间未知',
    hasCover: !!item.cover,
    brandText: item.brand || '品牌案例',
    agencyText: item.agency ? '代理商 · ' + item.agency : '',
    tags: Array.isArray(item.tags) ? item.tags : []
  });
}

/** 过滤文章：分类 + 关键词（标题 / 摘要 / 来源） */
function filterArticles(list, category, keyword) {
  const kw = String(keyword || '').trim().toLowerCase();
  return list.filter((it) => {
    if (category && category !== 'all' && it.category !== category) return false;
    if (!kw) return true;
    const text = (it.title + ' ' + (it.summary || '') + ' ' + (it.source || '')).toLowerCase();
    return text.indexOf(kw) !== -1;
  });
}

module.exports = {
  CATEGORIES,
  CATEGORY_LABEL,
  normalizeFeed,
  decorateArticle,
  decorateAd,
  filterArticles
};