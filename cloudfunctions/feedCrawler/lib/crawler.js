/**
 * 聚合核心：抓取 → 归一化 → 打分 → 配额筛选 → 生成快照
 *
 * 规则：
 *  - 全量收录 2025-01-01 至今的热点文章（社会 / 时政 / 市场 / 品牌营销 / 文案 去重后全部保留）
 *  - 每次产出 20 条品牌广告（SocialBeta 品牌快讯 10 条 + 数英项目 10 条，不足时互相回填）
 *  - 每 10 分钟更新一次；抓取池覆盖 2025-01-01 至今的内容
 *  - 优先选近 10 分钟~24 小时的新内容，并避开最近 7 天已展示过的条目；确实不够时按新鲜度与热度回填
 */
const T = require('./text');
const S = require('./sources');

const INTERVAL_MINUTES = 10;
const INTERVAL_MS = INTERVAL_MINUTES * 60 * 1000;
const INTERVAL_HOURS = INTERVAL_MINUTES / 60;
const ARTICLE_TOTAL = 50;
const AD_TOTAL = 20;
const SEEN_TTL_MS = 7 * 24 * 3600 * 1000;
const DEFAULT_SOURCE_CAP = 4;
/** 抓取范围下限：2025-01-01 00:00（北京时间），早于该时间的文章不再纳入 */
const POOL_START_AT = Date.UTC(2025, 0, 1, 0, 0, 0) - 8 * 3600000;

const CATEGORY_META = {
  society: { label: '社会', quota: 10 },
  politics: { label: '时政', quota: 10 },
  market: { label: '市场', quota: 10 },
  marketing: { label: '品牌营销', quota: 10 },
  copy: { label: '文案', quota: 10 },
  script: { label: '脚本', quota: 10 }
};
const CATEGORY_ORDER = ['society', 'politics', 'market', 'marketing', 'copy', 'script'];

/* ----------------------------- 各版块内容筛选机制 ----------------------------- */
/** 所有版块通用黑名单：鸡汤、水文、健康猎奇、星座玄学等一律不收录 */
const COMMON_BLOCK = /鬼压床|睡眠瘫痪|鬼故事|灵异|恐怖|惊悚|UFO|未解之谜|转世|星座|运势|水逆|八字|风水|算命|面相|手相|塔罗|生肖|养生|保健|长寿|偏方|减肥|瘦身|美白|祛痘|脱发|心理解压|情感语录|两性|婆媳|鸡汤|治愈系|早安|晚安|晚安文案|内耗|情绪树洞|冷知识|揭秘|奇闻|猎奇/;
const CATEGORY_RULES = {
  society: {
    require: /警方|公安|通报|事故|案件|判决|法院|检察|火灾|爆炸|救援|遇难|死亡|受伤|诈骗|盗窃|拐卖|交通|车祸|地铁|公交|铁路|高铁|列车|航班|机场|暴雨|台风|暴雪|地震|洪水|应急|消防|医院|医保|学校|校园|高考|中考|招聘|就业|养老|社保|住房|物业|社区|民生|消费者|维权|食品安全|环境|污染|办法|规定|开通|建成|通车|提醒|辟谣|回应|调查|志愿|公益|慈善|救助|遇险|失联|溺水|坍塌|泄漏|治安|犯罪|嫌疑|市政|公共|惠民|大桥|隧道|景区|门票|预约|气温|天气|寒潮|降温|降雨|高温|交通管制|限行|户籍|身份证|办证|补贴|低保|残疾|儿童|老人|妇女|未成年人|教师|医生|患者|疾控|疫苗/,
    exclude: /作品展|画展|书法|摄影|非遗|艺术|演唱会|综艺|明星|电视剧|电影|票房|体育|比赛|球队|宠物|舞台剧|舞剧|青春华章|青春问答|工笔|牡丹|写生|阅读|读书|走进中国乡村|涨粉|八卦|恋情|红毯|新歌|专辑|MV|游戏|试玩|测评/,
    titleRequired: true
  },
  politics: {
    require: /习近平|总书记|中共中央|中央|国务院|国家主席|总理|李强|赵乐际|王沪宁|蔡奇|丁薛祥|李希|韩正|外交部|发言人|部委|发改委|工信部|商务部|财政部|央行|中国人民银行|税务总局|海关总署|农业农村部|住建部|交通运输部|水利部|文旅部|教育部|科技部|人社部|民政部|司法部|最高法|最高检|会议|全会|两会|规划|条例|法规|政策|意见|通知|部署|解读|政务|党建|纪委|监委|监察|反腐|人大|政协|省委|市委|自治区|省长|市长|书记|改革开放|改革|监管|治国|理政|讲话|述评|和音|钟声|新华述评|经济工作会议|五年规划|十五五|十四五|国新办|白皮书|外交|国际关系|峰会|主席|政府工作报告|党组|巡视|审查调查|双开|开除党籍|被查|落马|任免|任命|选举|表决|立法|修法|法治|依法|制度|体制|治理体系|国家安全|粮食安全|能源安全|意识形态|宣传|统战|港澳|台湾|西藏|新疆|民族|宗教|对外|中欧|中美|中俄|联合国|上合|金砖|G20|东盟|一带一路|进博会|自贸/,
    exclude: /鬼压床|鸡汤|情感|星座|娱乐|明星|综艺|体育|美食|旅游|景区|奢华|文物|帛书|书画|非遗|艺术|阅读|读书|青春|太空|航天|纪录被刷新|特稿|电影|电视剧|影片|剧目|文化|涨粉|游戏|试玩|测评|八卦|恋情/,
    titleRequired: true
  },
  market: {
    require: /营收|利润|财报|融资|IPO|上市|股价|市值|估值|投资|并购|收购|重组|裁员|降薪|关店|破产|倒闭|销量|出货|份额|增长|下滑|涨价|降价|消费|零售|电商|直播带货|跨境|出海|供应链|产能|工厂|制造|订单|企业|公司|行业|产业|赛道|市场|经济|GDP|CPI|PMI|出口|进口|关税|贸易|汇率|黄金|原油|楼市|房价|房地产|汽车|新能源|手机|芯片|大模型|机器人|互联网|平台|阿里|腾讯|字节|京东|拼多多|美团|小米|华为|苹果|特斯拉|比亚迪|品牌|新品|技术|AI|人工智能|云计算|算力|电池|光伏|储能|低空|商业航天/,
    exclude: /鬼压床|睡眠|健康|医学|医生|疾病|症状|科普|研究表明|科学家|研究发现|以案说法|解除合同|历史|文学|诗|书评|影评|剧评|游戏攻略|游戏|试玩|测评|美食|菜谱|旅游|风景|摄影|心理|脑科学|考古|养生|夜生活|生活感悟|睡大觉|大会在|论坛在|峰会.*举行|共话|时代记忆|AI为什么|人文|哲学|大赛|决赛|颁奖|创新大赛|涨粉|明星|八卦|王一博|产品经理|提示词|Vibe Coding|渲染|3D模型|工作流|AI Coding|面试|求职|教程/,
    titleRequired: true
  },
  marketing: {
    require: /营销|品牌|广告|案例|campaign|Campaign|联名|代言|短片|TVC|海报|快闪|事件营销|品牌传播|社交传播|传播案例|传播策略|传播力|公关|种草|带货|直播电商|增长黑客|洞察|消费者|Z世代|转化率|私域|IP|跨界|礼盒|包装|视觉|slogan|文案|刷屏|出圈|爆款|翻车|创意|策划|代理商|创意人|设计奖|视觉设计|包装设计|海报设计|市集|线下|户外广告|电梯广告|social|Social|市场部|CMO|生意|电商|直播|新品|复盘|操盘/,
    exclude: /鸡汤|情感|星座|健康|医学|医生|疾病|鬼压床|睡眠瘫痪|作品展|招聘启事|招生|游戏|试玩|测评|涨粉|产品经理|提示词|AI Coding|Vibe Coding|渲染|3D模型|工作流|教程|工具|插件|效率|编程|代码|开发|涨粉|明星|八卦/,
    titleRequired: true
  },
  copy: {
    require: /文案|广告语|金句|slogan|Slogan|SLOGAN|广告片|TVC|微电影|品牌片|台词|标语|宣传语|语录|神评论|谐音梗|押韵|写诗|野生文案|走心|扎心|标题|海报|短片/,
    exclude: /鸡汤|情感|星座|健康|医学|医生|疾病|鬼压床|作品展|招生|游戏|试玩|测评|涨粉|产品经理|AI Coding|提示词/,
    titleRequired: true
  },
  script: {
    require: /剧本|编剧|脚本|剧作|分镜|故事板|短剧|微短剧|影视剧|影视综|剧集|网剧|漫剧|网文|改编|AI编剧|AI剧作|AI短剧|AI漫剧|AI剧|剧作家|戏剧|话剧|舞台剧|长剧|古偶|影视行业|影视制作|影视产业|影视公司|电影产业|电影行业|制片人/,
    exclude: /鸡汤|情感|星座|健康|医学|鬼压床|作品展|招聘启事|招生|优惠券|票房|排片|定档|预告片|诈骗|骗局|涨粉|粉丝|游戏|试玩|玩了一周|停不下来|手游|评测|测评|明星|综艺|演唱会|恋情|红毯|穿搭|造型|体育|彩票|抽奖|福利|领取|免费看|资源|全集|退出|辞职|离职|股价|营收|融资|加盟/,
    titleRequired: true
  }
};
function matchCount(re, text) {
  const m = String(text || '').match(new RegExp(re.source, 'g'));
  return m ? m.length : 0;
}
const SCRIPT_STRONG = /剧本|编剧|脚本|剧作|分镜|故事板|短剧|微短剧|戏剧|话剧|舞台剧|漫剧|AI剧|影视剧|影视综|影视行业|影视制作|影视公司|影视产业|电影产业|制片人/;
/** 在所有版块规则中选出最匹配的版块；不符合任何版块规则则返回 null（丢弃） */
function bestCategory(item, preferred) {
  let best = null;
  let bestScore = -1;
  for (const cat of CATEGORY_ORDER) {
    if (!passesQuality(item, cat)) continue;
    const rule = CATEGORY_RULES[cat];
    let score = matchCount(rule.require, item.title || '') * 3 + matchCount(rule.require, item.summary || '') + (cat === preferred ? 0.5 : 0);
    if (cat === 'script' && SCRIPT_STRONG.test(item.title || '')) score += 12;
    if (score > bestScore) { best = cat; bestScore = score; }
  }
  return best;
}

function passesQuality(item, category) {
  if (!item) return false;
  const title = item.title || '';
  const summary = item.summary || '';
  if (title.length < 9) return false;
  const text = title + ' ' + summary;
  if (COMMON_BLOCK.test(text)) return false;
  const rule = CATEGORY_RULES[category];
  if (!rule) return false;
  if (rule.exclude && rule.exclude.test(title)) return false;
  if (rule.require && !rule.require.test(text)) return false;
  if (rule.titleRequired && !rule.require.test(title)) return false;
  return true;
}

/** 强文案特征词：命中的营销文章会归入「文案」池 */
const COPY_WORDS = /文案|广告语|金句|神评论|谐音梗|押韵|slogan|Slogan|SLOGAN|宣传片|广告片|TVC|微电影|品牌片|写诗|野生文案|短文案|长文案|标题党|海报文案|走心|扎心/;
/** 营销相关词：用于给「品牌营销」池里的文章加相关度分 */
const MARKETING_WORDS = /营销|品牌|广告|公关|传播|案例|campaign|Campaign|代言|联名|生意|增长|消费|洞察|趋势|创意|策划|TVC|短片|文案|海报|商战|翻车|刷屏/;

/** SocialBeta 部分快讯没有品牌标签，从标题开头猜一个品牌名（如「B 站 2026…」「Aesop 首入…」） */
function guessBrand(title) {
  const t = String(title || '').trim();
  const m = t.match(
    /^([A-Za-z0-9\u4e00-\u9fa5·&.\s]{1,18}?)(?=\s*(?:×|把|推出|携手|联合|官宣|上线|发布|开启|带来|请来|首入|首|开了|成为|20\d{2}|[：:，,｜|（(]))/
  );
  if (m) {
    const b = m[1].trim();
    if (b.length >= 2) return b;
  }
  return '';
}

function capKeyOf(item) {
  return item.source === '数英网' ? 'digitaling' : item.sourceKey;
}

function normalizeArticle(raw, category, now) {
  if (!raw || !raw.title) return null;
  const url = T.normalizeUrl(raw.url);
  if (!/^https?:\/\//i.test(url)) return null;
  let publishedAt = raw.publishedAt || null;
  if (publishedAt && publishedAt > now + 30 * 60000) publishedAt = null; // 时钟异常的未来时间
  if (publishedAt && publishedAt < POOL_START_AT) return null; // 早于 2025-01-01 的内容不纳入
  const title = T.cleanText(raw.title).slice(0, 90);
  if (!title) return null;
  return {
    id: T.makeId('a', url, title),
    type: 'article',
    category,
    categoryLabel: CATEGORY_META[category].label,
    title,
    summary: T.truncate(T.cleanText(raw.summary || ''), 220),
    source: raw.source || '',
    sourceKey: raw.sourceKey || '',
    url,
    cover: raw.cover || '',
    publishedAt,
    heat: raw.heat || 0
  };
}

function normalizeAd(raw, now) {
  if (!raw || !raw.title) return null;
  const url = T.normalizeUrl(raw.url);
  if (!/^https?:\/\//i.test(url)) return null;
  let publishedAt = raw.publishedAt || null;
  if (publishedAt && publishedAt > now + 30 * 60000) publishedAt = null;
  if (publishedAt && publishedAt < POOL_START_AT) return null;
  const title = T.cleanText(raw.title).slice(0, 90);
  if (!title) return null;
  const tags = Array.isArray(raw.tags) ? raw.tags.filter(Boolean).slice(0, 4) : [];
  let brand = T.cleanText(raw.brand || '');
  if (!brand && raw.source === 'SocialBeta') brand = guessBrand(title);
  if (!brand) brand = raw.source === 'SocialBeta' ? '品牌快讯' : '品牌案例';
  return {
    id: T.makeId('ad', url, title),
    type: 'ad',
    title,
    brand,
    summary: T.truncate(T.cleanText(raw.summary || ''), 140),
    agency: T.cleanText(raw.agency || ''),
    tags,
    source: raw.source || '',
    sourceKey: raw.sourceKey || '',
    url,
    cover: raw.cover || '',
    publishedAt,
    heat: raw.heat || 0
  };
}

function dedupe(list) {
  const seenIds = {};
  const seenTitles = {};
  const out = [];
  for (const it of list) {
    if (!it) continue;
    const titleKey = it.title.replace(/\s+/g, '').slice(0, 30);
    if (seenIds[it.id] || seenTitles[titleKey]) continue;
    seenIds[it.id] = 1;
    seenTitles[titleKey] = 1;
    out.push(it);
  }
  return out;
}

function scoreOf(item, now, recentIds) {
  let score = 0;
  const ageH = item.publishedAt ? (now - item.publishedAt) / 3600000 : 10;
  if (ageH <= 3) score += 96;
  else if (ageH <= 6) score += 88;
  else if (ageH <= 12) score += 72;
  else if (ageH <= 24) score += 56;
  else if (ageH <= 48) score += 38;
  else if (ageH <= 72) score += 24;
  else if (ageH <= 168) score += 8;
  else if (ageH <= 336) score -= 8;
  else if (ageH <= 2160) score -= 20;
  else if (ageH <= 8760) score -= 34;
  else score -= 60;
  if (recentIds[item.id]) score -= 90;
  const heat = Number(item.heat) || 0;
  if (heat > 0) score += Math.min(12, Math.log(1 + heat) * 2.6);
  if (item.category === 'marketing' && MARKETING_WORDS.test(item.title + ' ' + item.summary)) score += 18;
  return score;
}

function sortByScore(list, now, recentIds) {
  return list.slice().sort((a, b) => {
    const diff = scoreOf(b, now, recentIds) - scoreOf(a, now, recentIds);
    if (Math.abs(diff) > 1e-9) return diff;
    return (b.publishedAt || 0) - (a.publishedAt || 0);
  });
}

/**
 * 每个分类按配额选文：先「新内容 + 来源上限」，再「允许重复 + 来源上限」，最后不限上限兜底。
 */
function pickForCategory(pool, quota, now, recentIds, sourceCap) {
  const sorted = sortByScore(pool, now, recentIds);
  const picked = [];
  const pickedIds = {};
  const sourceCount = {};
  const cap = sourceCap || DEFAULT_SOURCE_CAP;

  const run = (allowSeen, enforceCap) => {
    for (const it of sorted) {
      if (picked.length >= quota) return;
      if (pickedIds[it.id]) continue;
      if (!allowSeen && recentIds[it.id]) continue;
      const key = capKeyOf(it);
      if (enforceCap && (sourceCount[key] || 0) >= cap) continue;
      pickedIds[it.id] = 1;
      sourceCount[key] = (sourceCount[key] || 0) + 1;
      picked.push(it);
    }
  };
  run(false, true);
  run(true, true);
  run(true, false);
  return picked.slice(0, quota);
}

/** 品牌广告：2025-01 至今按天精选，每天最多 AD_PER_DAY 条（SocialBeta + 数英项目库 + 广告门案例库） */
const AD_PER_DAY = 10;
function dayKeyOf(ts) {
  const p = T.beijingParts(ts);
  return p.year + '-' + String(p.month).padStart(2, '0') + '-' + String(p.day).padStart(2, '0');
}
function passesAdQuality(ad) {
  if (!ad || !ad.title) return false;
  const text = ad.title + ' ' + (ad.summary || '');
  if (COMMON_BLOCK.test(text)) return false;
  if (/招聘|实习|招生|课程培训|抽奖|红包|优惠券|领券|秒杀|满减|直降|折扣|清仓|拼团/.test(text)) return false;
  // 过滤设计公司/建站公司/代理商的自我推广软文，保留真实品牌广告与创意案例
  if (/网站建设|官网建设|小程序开发|企业画册|包装设计公司|品牌策划设计|标志设计|logo设计|LOGO设计|高端网站|网站设计|视觉识别系统设计|影视制作公司|营销策划|代运营|SEO优化|全网营销|设计公司怎么选|推荐.*设计公司/.test(text)) return false;
  return true;
}
function pickAds(pools, now, recentIds, excludeIds) {
  const social = dedupe(pools.socialbeta || []).filter((x) => !excludeIds[x.id] && passesAdQuality(x));
  const other = dedupe(
    (pools.digitalingArchive || []).concat(pools.projects || []).concat(pools.adquanArchive || []).concat(pools.adquan || []).concat(pools.meihuaArchive || [])
  ).filter((x) => !excludeIds[x.id] && passesAdQuality(x));
  const sbBy = {};
  const otherBy = {};
  const toMap = (arr, target) => {
    arr.forEach((it) => {
      if (!it.publishedAt) return;
      const k = dayKeyOf(it.publishedAt);
      (target[k] = target[k] || []).push(it);
    });
  };
  toMap(social, sbBy);
  toMap(other, otherBy);
  const sortDesc = (arr) => (arr || []).slice().sort((a, b) => {
    const ca = a.cover ? 1 : 0;
    const cb = b.cover ? 1 : 0;
    if (ca !== cb) return cb - ca;
    return (b.publishedAt || 0) - (a.publishedAt || 0);
  });
  // 非 SocialBeta 来源（数英/广告门/梅花网）按来源轮流取，避免新接入的梅花网被高频来源挤出每日展示
  const interleaveBySource = (arr) => {
    const buckets = {};
    const order = [];
    (arr || []).forEach((it) => {
      const key = it.source || it.sourceKey || '其他';
      if (!buckets[key]) { buckets[key] = []; order.push(key); }
      buckets[key].push(it);
    });
    const out = [];
    let round = 0;
    let added = true;
    while (added && out.length < (arr || []).length) {
      added = false;
      order.forEach((key) => {
        const it = buckets[key][round];
        if (it) { out.push(it); added = true; }
      });
      round++;
    }
    return out;
  };
  const keys = Array.from(new Set(Object.keys(sbBy).concat(Object.keys(otherBy)))).sort().reverse();
  const picked = [];
  keys.forEach((k) => {
    const sb = sortDesc(sbBy[k]);
    const ot = interleaveBySource(sortDesc(otherBy[k]));
    const chosen = [];
    const used = {};
    const take = (list, max) => {
      let n = 0;
      for (const it of list) {
        if (n >= max || chosen.length >= AD_PER_DAY) break;
        if (used[it.id]) continue;
        used[it.id] = 1;
        chosen.push(it);
        n++;
      }
    };
    take(sb, 5);
    take(ot, 5);
    if (chosen.length < AD_PER_DAY) take(sb, AD_PER_DAY - chosen.length);
    if (chosen.length < AD_PER_DAY) take(ot, AD_PER_DAY - chosen.length);
    picked.push(...chosen);
  });
  return picked;
}

/** 并发执行各数据源，单个失败不影响其他 */
async function runSources(now) {
  const tasks = [
    ['society', () => S.fetchSociety()],
    ['politicsGov', () => S.fetchGovCn()],
    ['politicsCn', () => S.fetchPoliticsCn()],
    ['cnScroll', () => S.fetchChinanewsScroll()],
    ['cnImport', () => S.fetchChinanewsImport()],
    ['peoplePolitics', () => S.fetchPeoplePolitics()],
    ['peopleSociety', () => S.fetchPeopleSociety()],
    ['peopleFinance', () => S.fetchPeopleFinance()],
    ['cyzone', () => S.fetchCyzone()],
    ['qbitai', () => S.fetchQbitai()],
    ['ifanr', () => S.fetchIfanr()],
    ['woshipm', () => S.fetchWoshipm()],
    ['yunyingpai', () => S.fetchYunyingpai()],
    ['kr36', () => S.fetch36KrFlash()],
    ['huxiu', () => S.fetchHuxiu()],
    ['tmtpost', () => S.fetchTmtpost()],
    ['cnFinance', () => S.fetchChinanewsRss('https://www.chinanews.com.cn/rss/finance.xml', 'chinanews_finance', '中国新闻网')],
    ['digitalingHot', () => S.fetchDigitalingHot()],
    ['digitalingMarketing', () => S.fetchDigitalingMarketing()],
    ['digitalingCopy', () => S.fetchDigitalingCopy()],
    ['digitalingScript', () => S.fetchDigitalingScript()],
    ['digitalingProjects', () => S.fetchDigitalingProjects()],
    ['adquan', () => S.fetchAdquan()],
    ['culture', () => S.fetchCultureRss()],
    ['creative', () => S.fetchCreativeRss()],
    ['socialbeta', () => S.fetchSocialBetaArchive(now)],
    ['digitalingArchive', () => S.fetchDigitalingArchive(now)],
    ['adquanArchive', () => S.fetchAdquanArchive(now)],
    ['meihuaArchive', () => S.fetchMeihuaArchive(now)]
  ];
  const results = await Promise.all(
    tasks.map(([name, fn]) =>
      Promise.resolve()
        .then(fn)
        .then((items) => ({ name, ok: true, items: Array.isArray(items) ? items : [] }))
        .catch((err) => ({ name, ok: false, items: [], error: err && err.message ? err.message : String(err) }))
    )
  );
  const map = {};
  const report = [];
  for (const r of results) {
    map[r.name] = r.items;
    report.push({ name: r.name, ok: r.ok, count: r.items.length, error: r.error || '' });
  }
  return { map, report };
}

/**
 * 抓取并生成一份完整快照。
 * @param {{ now?: number, prev?: object|null }} options prev 为上一份快照（用于避开已展示条目）
 */
async function buildSnapshot(options = {}) {
  const startedAt = Date.now();
  const now = options.now || startedAt;
  const prev = options.prev || null;

  // 清理 7 天前的历史 ID
  const recentIds = {};
  if (prev && prev.recentIds) {
    Object.keys(prev.recentIds).forEach((id) => {
      const ts = prev.recentIds[id];
      if (ts && now - ts < SEEN_TTL_MS) recentIds[id] = ts;
    });
  }

  const { map, report } = await runSources(now);
  const warnings = report.filter((r) => !r.ok).map((r) => r.name + ': ' + r.error);

  /* ---------- 文章候选池 ---------- */
  const toArticles = (rawList, category) =>
    (rawList || []).map((raw) => normalizeArticle(raw, category, now)).filter(Boolean);

  const pools = {
    society: dedupe(toArticles(map.society, 'society').concat(toArticles(map.cnScroll, 'society')).concat(toArticles(map.peopleSociety, 'society'))),
    politics: dedupe(toArticles(map.politicsGov, 'politics').concat(toArticles(map.politicsCn, 'politics')).concat(toArticles(map.cnImport, 'politics')).concat(toArticles(map.peoplePolitics, 'politics'))),
    market: dedupe(
      toArticles(map.kr36, 'market')
        .concat(toArticles(map.tmtpost, 'market'))
        .concat(toArticles(map.huxiu, 'market'))
        .concat(toArticles(map.cnFinance, 'market'))
        .concat(toArticles(map.peopleFinance, 'market'))
        .concat(toArticles(map.cyzone, 'market'))
        .concat(toArticles(map.qbitai, 'market'))
        .concat(toArticles(map.ifanr, 'market'))
    ),
    marketing: [],
    copy: dedupe(toArticles(map.digitalingCopy, 'copy')),
    script: dedupe(
      toArticles(map.digitalingScript, 'script')
        .concat(toArticles(map.culture, 'script'))
        .concat(toArticles(map.creative, 'script'))
        .concat(toArticles(map.kr36, 'script'))
        .concat(toArticles(map.huxiu, 'script'))
        .concat(toArticles(map.tmtpost, 'script'))
        .concat(toArticles(map.cnFinance, 'script'))
        .concat(toArticles(map.qbitai, 'script'))
        .concat(toArticles(map.ifanr, 'script'))
        .concat(toArticles(map.woshipm, 'script'))
        .concat(toArticles(map.yunyingpai, 'script'))
        .concat(toArticles(map.cyzone, 'script'))
    )
  };

  // 数英检索（品牌营销关键词）进入品牌营销池，命中强文案特征词的仍分流到文案池
  const marketingSearch = dedupe(toArticles(map.digitalingMarketing, 'marketing'));
  for (const it of marketingSearch) {
    const text = it.title + ' ' + it.summary;
    if (COPY_WORDS.test(text)) {
      it.category = 'copy';
      it.categoryLabel = CATEGORY_META.copy.label;
      pools.copy.push(it);
    } else {
      pools.marketing.push(it);
    }
  }

  // 数英热文、广告门热文按「文案特征词」分流到文案池，其余进入品牌营销池
  const marketingCandidates = dedupe(toArticles(map.digitalingHot, 'marketing').concat(toArticles(map.adquan, 'marketing')).concat(toArticles(map.woshipm, 'marketing')).concat(toArticles(map.yunyingpai, 'marketing')));
  for (const it of marketingCandidates) {
    const text = it.title + ' ' + it.summary;
    if (COPY_WORDS.test(text)) {
      it.category = 'copy';
      it.categoryLabel = CATEGORY_META.copy.label;
      pools.copy.push(it);
    } else {
      pools.marketing.push(it);
    }
  }

  /* ---------- 全量收录 2025-01-01 至今的文章（按领域顺序、时间倒序，去重后全部保留，不再截断） ---------- */
  const selected = [];
  const selectedIds = {};
  const pickedTitles = {};
  const categoryCount = {};
  const buckets = {};
  CATEGORY_ORDER.forEach((c) => { buckets[c] = []; });
  const seenCandidates = {};
  CATEGORY_ORDER.forEach((cat) => {
    dedupe(pools[cat] || []).forEach((it) => {
      if (seenCandidates[it.id]) return;
      seenCandidates[it.id] = 1;
      const best = bestCategory(it, it.category || cat);
      if (!best) return;
      it.category = best;
      it.categoryLabel = CATEGORY_META[best].label;
      buckets[best].push(it);
    });
  });
  for (const cat of CATEGORY_ORDER) {
    const pool = buckets[cat]
      .filter((it) => it.publishedAt && it.publishedAt >= POOL_START_AT)
      .sort((a, b) => {
        const diff = (b.publishedAt || 0) - (a.publishedAt || 0);
        if (diff !== 0) return diff;
        return scoreOf(b, now, recentIds) - scoreOf(a, now, recentIds);
      });
    let n = 0;
    pool.forEach((it) => {
      const titleKey = it.title.replace(/\s+/g, '').slice(0, 30);
      if (selectedIds[it.id] || pickedTitles[titleKey]) return;
      selectedIds[it.id] = 1;
      pickedTitles[titleKey] = 1;
      selected.push(it);
      n++;
    });
    categoryCount[cat] = n;
  }

  // 为中国政府网入选文章补摘要与精确时间（最多 24 个请求，避免长时间占用更新窗口）
  const govPicked = selected.filter((it) => it.sourceKey === 'gov_cn' && !it.summary).slice(0, 24);
  if (govPicked.length) {
    const rawByUrl = {};
    (map.politicsGov || []).forEach((r) => {
      rawByUrl[T.normalizeUrl(r.url)] = r;
    });
    await Promise.all(
      govPicked.map(async (it) => {
        const raw = rawByUrl[it.url] || { url: it.url, title: it.title };
        try {
          await S.enrichGovItem(raw);
          if (raw.summary) it.summary = T.truncate(T.cleanText(raw.summary), 220);
          if (raw.publishedAt) it.publishedAt = raw.publishedAt;
        } catch (e) {
          /* 忽略单条补充失败 */
        }
      })
    );
  }

  /* ---------- 品牌广告 ---------- */
  const adPools = {
    socialbeta: (map.socialbeta || []).map((r) => normalizeAd(r, now)).filter(Boolean),
    digitalingArchive: (map.digitalingArchive || []).map((r) => normalizeAd(r, now)).filter(Boolean),
    adquanArchive: (map.adquanArchive || []).map((r) => normalizeAd(r, now)).filter(Boolean),
    meihuaArchive: (map.meihuaArchive || []).map((r) => normalizeAd(r, now)).filter(Boolean),
    projects: (map.digitalingProjects || []).map((r) => normalizeAd(r, now)).filter(Boolean),
    adquan: (map.adquan || [])
      .filter((r) => r.cover)
      .map((r) => normalizeAd(Object.assign({}, r, { brand: '', summary: r.summary, agency: '' }), now))
      .filter(Boolean)
  };
  const ads = pickAds(adPools, now, recentIds, selectedIds);
  // 最终展示按发布时间倒序，两个来源自然交错
  ads.sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));

  /* ---------- 快照 ---------- */
  const generatedAt = now;
  const nextUpdateAt = generatedAt + INTERVAL_MS;
  const batchId = T.beijingBatchId(generatedAt);

  // 按分类顺序排列文章，分类内按发布时间倒序
  selected.sort((a, b) => {
    const ci = CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category);
    if (ci !== 0) return ci;
    return (b.publishedAt || 0) - (a.publishedAt || 0);
  });

  const nextRecent = Object.assign({}, recentIds);
  selected.forEach((it) => {
    nextRecent[it.id] = generatedAt;
  });
  ads.forEach((it) => {
    nextRecent[it.id] = generatedAt;
  });

  const history = ((prev && prev.history) || []).concat([
    {
      batchId,
      generatedAt,
      generatedAtText: T.formatBeijing(generatedAt),
      articleCount: selected.length,
      adCount: ads.length
    }
  ]).slice(-12);

  const failedSources = report.filter((r) => !r.ok).map((r) => r.name);
  const sourceUsed = [];
  const pushSource = (s) => {
    if (s && sourceUsed.indexOf(s) === -1) sourceUsed.push(s);
  };
  selected.forEach((it) => pushSource(it.source));
  ads.forEach((it) => pushSource(it.source));

  const snapshot = {
    version: 1,
    batchId,
    generatedAt,
    generatedAtText: T.formatBeijing(generatedAt),
    nextUpdateAt,
    nextUpdateAtText: T.formatBeijing(nextUpdateAt),
    intervalMinutes: INTERVAL_MINUTES,
    intervalHours: INTERVAL_HOURS,
    archiveFrom: T.formatBeijing(POOL_START_AT, false),
    archiveTo: T.formatBeijing(generatedAt, false),
    timezone: 'Asia/Shanghai',
    articles: selected,
    ads,
    counts: {
      articles: selected.length,
      ads: ads.length,
      byCategory: categoryCount
    },
    sources: sourceUsed,
    failedSources,
    warnings,
    history,
    recentIds: nextRecent
  };

  const elapsedMs = Date.now() - startedAt;
  return { snapshot, report, elapsedMs, warnings };
}

/** 去掉内部字段，返回给小程序的数据 */
function toPublicFeed(snapshot) {
  if (!snapshot) return null;
  return {
    version: snapshot.version,
    batchId: snapshot.batchId,
    generatedAt: snapshot.generatedAt,
    generatedAtText: snapshot.generatedAtText,
    nextUpdateAt: snapshot.nextUpdateAt,
    nextUpdateAtText: snapshot.nextUpdateAtText,
    intervalMinutes: snapshot.intervalMinutes,
    intervalHours: snapshot.intervalHours,
    archiveFrom: snapshot.archiveFrom,
    archiveTo: snapshot.archiveTo,
    timezone: snapshot.timezone,
    articles: snapshot.articles,
    ads: snapshot.ads,
    counts: snapshot.counts,
    sources: snapshot.sources,
    failedSources: snapshot.failedSources || [],
    history: snapshot.history || []
  };
}

module.exports = {
  INTERVAL_MINUTES,
  INTERVAL_HOURS,
  POOL_START_AT,
  INTERVAL_MS,
  ARTICLE_TOTAL,
  AD_TOTAL,
  CATEGORY_META,
  CATEGORY_ORDER,
  CATEGORY_RULES,
  passesQuality,
  bestCategory,
  buildSnapshot,
  toPublicFeed
};