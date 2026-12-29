/**
 * 数据规范化与展示字段装饰
 */
const fmt = require('./format');

const CATEGORIES = [
  { key: 'all', label: '全部' },
  { key: 'society', label: '社会' },
  { key: 'politics', label: '时政' },
  { key: 'market', label: '市场' },
  { key: 'marketing', label: '品牌营销' },
  { key: 'copy', label: '文案' }
];

const CATEGORY_LABEL = {
  society: '社会',
  politics: '时政',
  market: '市场',
  marketing: '品牌营销',
  copy: '文案'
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