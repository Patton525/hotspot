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
  politics: { label: '时政要闻', quota: 10 },
  society: { label: '社会民生', quota: 10 },
  market: { label: '财经商业', quota: 10 },
  tech: { label: '科技与AI', quota: 10 },
  marketing: { label: '品牌营销', quota: 10 },
  creative: { label: '广告创意', quota: 10 },
  copy: { label: '文案表达', quota: 10 },
  script: { label: '影视短剧', quota: 10 }
};
const CATEGORY_ORDER = ['politics', 'society', 'market', 'tech', 'marketing', 'creative', 'copy', 'script'];

/* ----------------------------- 各版块内容筛选机制 ----------------------------- */
const COMMON_BLOCK = /鬼压床|睡眠瘫痪|鬼故事|灵异|恐怖|惊悚|UFO|未解之谜|转世|星座|运势|水逆|八字|风水|算命|面相|手相|塔罗|生肖|养生|保健|长寿|偏方|减肥|瘦身|美白|祛痘|脱发|心理解压|情感语录|两性|婆媳|鸡汤|治愈系|早安|晚安|晚安文案|内耗|情绪树洞|冷知识|揭秘|奇闻|猎奇|预测死亡|死亡风险|寿命/;
const CATEGORY_RULES = {
  society: {
    require: /警方|公安|通报|事故|案件|判决|法院|检察|火灾|爆炸|救援|遇难|死亡|受伤|诈骗|盗窃|拐卖|交通|车祸|地铁|公交|铁路|高铁|列车|航班|机场|暴雨|台风|暴雪|地震|洪水|应急|消防|医院|医保|学校|校园|高考|中考|招聘|就业|养老|社保|住房|物业|社区|民生|消费者|维权|食品安全|环境|污染|市政|公共|惠民|景区|门票|预约|气温|天气|寒潮|降温|降雨|高温|交通管制|限行|户籍|身份证|办证|补贴|低保|残疾|儿童|老人|妇女|未成年人|教师|医生|患者|疾控|疫苗|假期|出行|旅游|游客|居民|市民|村民|见义勇为|公益|慈善|救助|志愿|失联|溺水|坍塌|泄漏|治安|犯罪|嫌疑|提醒|辟谣|回应|调查|中毒|走失|被困|暖心|反诈|禁毒|执法|行政处罚|市场监管|曝光|安全隐患|整改|约谈|震感|预警|降雪|雨雪|冷空气|大雾|冰雹|沙尘|打捞|搜救|高速|公路|大桥|隧道|通车|建成|开工|港口|航线|河湖|生态|环保|门诊|医疗|卫生|早孕|醉驾|酒驾|驾驶证|交通违法|套路曝光|卖惨|法治在线|骗局|卫健委|国家卫生健康委|快递包装|食品标签|国家标准|家乡|劳动|职工|总工会|法律监督|教育/,
    strong: /警方|公安|事故|判决|法院|火灾|爆炸|救援|遇难|死亡|受伤|诈骗|盗窃|拐卖|交通|车祸|暴雨|台风|暴雪|地震|洪水|应急|消防|坍塌|泄漏|失联|溺水|遇险|食品安全|消费者|维权|医保|高考|中考|校园|社区|物业|民生|景区|天气|寒潮|降温|降雨|高温|交通管制|限行|预警|见义勇为|公益|救助|辟谣|反诈|执法|约谈|高速|公路|大桥|隧道|通车|建成|开工|港口|河湖|门诊|医疗|醉驾|酒驾|驾驶证|交通违法|套路曝光|卖惨|法治在线|骗局|卫健委|国家卫生健康委|食品标签|快递包装|国家标准|家乡|劳动|职工|总工会|法律监督/,
    exclude: /营销|广告|海报|文案|金句|电影|电视剧|综艺|明星|演唱会|红毯|恋情|体育|比赛|球队|游戏|试玩|测评|彩票|抽奖|优惠券|涨粉|财报|营收|融资|IPO|股价|市值|估值|金价|油价|关税|峰会|论坛|颁奖|大赛|作品展|画展|书法|摄影|非遗|舞剧|舞台剧|青春华章|青春问答|习语|精神谱系|理论|专栏|评论|网评|综述|访谈|专访|国台办|台当局|两岸|民进党|国民党/,
    titleRequired: true
  },
  politics: {
    require: /习近平|总书记|中共中央|国务院|国家主席|总理|李强|赵乐际|王沪宁|蔡奇|丁薛祥|李希|韩正|外交部|发言人|部委|发改委|工信部|商务部|财政部|央行|中国人民银行|税务总局|海关总署|农业农村部|住建部|交通运输部|水利部|文旅部|教育部|科技部|人社部|民政部|司法部|最高法|最高检|国家医保局|国家药监局|市场监管总局|国家统计局|国防部|国台办|港澳办|中央|中办|国办|中纪委|国家监委|人大常委会|政协|两会|全会|政府工作报告|五年规划|十五五|十四五|规划纲要|条例|法规|政策|意见|通知|部署|解读|政务|党建|纪委|监委|监察|反腐|巡视|审查调查|双开|开除党籍|落马|被查|任免|任命|选举|表决|立法|修法|法治|依法|省委|市委|自治区|省长|市长|书记|改革开放|治国理政|讲话|述评|和音|钟声|新华述评|经济工作会议|国新办|白皮书|外交|国际关系|峰会|上合|金砖|G20|东盟|一带一路|进博会|自贸|国家安全|粮食安全|能源安全|意识形态|统战|港澳|台湾|西藏|新疆|民族|宗教|对外|中欧|中美|中俄|联合国|主席|政府|监管|规定|办法|方案|通告|公告|印发|出台|实施|推进|召开|会议|考察|调研|会见|会谈|签署|致辞|贺信|代表|委员|党组|机关|干部|党员|党纪|八项规定|形式主义|官僚主义|基层|乡村|振兴|援疆|援藏|台当局|两岸|民进党|国民党|学习新语|金正恩|朝鲜/,
    strong: /习近平|总书记|中共中央|国务院|国家主席|总理|李强|赵乐际|王沪宁|蔡奇|丁薛祥|李希|韩正|外交部|发言人|国台办|港澳办|中央|中纪委|国家监委|人大常委会|政协|两会|全会|政府工作报告|五年规划|十五五|十四五|规划纲要|条例|法规|政策|党建|纪委|监委|反腐|巡视|审查调查|双开|开除党籍|落马|被查|任免|任命|选举|表决|立法|修法|省委|市委|自治区|省长|市长|书记|改革开放|治国理政|讲话|述评|和音|钟声|新华述评|外交|国际关系|峰会|上合|金砖|G20|东盟|一带一路|进博会|自贸|国家安全|意识形态|统战|港澳|台湾|西藏|新疆|民族|宗教|中欧|中美|中俄|联合国|主席|政府|监管|规定|通告|台当局|两岸|民进党|国民党|学习新语|金正恩|朝鲜/,
    exclude: /演唱会|综艺|明星|电视剧|电影|票房|体育|比赛|球队|宠物|舞台剧|舞剧|书画|非遗|艺术|阅读|读书|涨粉|八卦|恋情|红毯|新歌|专辑|MV|游戏|试玩|测评|彩票|抽奖|优惠券|减肥|养生|油价|金价|股价|财报|营收|融资|IPO|楼市|房价|期货|个股|CFTC|美联储|降息|加息|降准|社融|A股|港股|美股|醉驾|酒驾|驾驶证|交通违法|中央厨房|春晚|联欢晚会|分会场/,
    titleRequired: true
  },
  market: {
    require: /营收|利润|财报|融资|IPO|上市|股价|市值|估值|投资|并购|收购|重组|裁员|降薪|关店|破产|倒闭|销量|出货|份额|增长|下滑|涨价|降价|消费|零售|电商|直播带货|跨境|出海|供应链|产能|工厂|制造|订单|企业|公司|行业|产业|赛道|市场|经济|GDP|CPI|PMI|出口|进口|关税|贸易|汇率|黄金|金价|原油|油价|楼市|房价|房地产|汽车|车企|新能源|手机|创业|独角兽|商业模式|盈利|亏损|股东|分红|回购|债券|基金|银行|保险|证券|A股|港股|美股|美联储|降息|加息|通胀|通缩|社融|M2|期货|大宗|品牌|新品|门店|连锁|加盟|渠道|成本|毛利|客单价|复购|会员|日活|月活|DAU|MAU|下载榜|总榜|新茶饮|茶饮|咖啡|餐饮|商超|会员店|奥莱|免税|外卖|即时零售|酒店|航司|地产|家居|家电|美妆|服饰|潮玩|谷子|宠物经济|银发经济|孤独经济|品牌价值|国货|白牌|DTC|退市|减持|增持|质押|榜单|排行|排名|评选|价格|定价|付费|订阅|规模|业务|产品|平台|用户|流量|签约|合同|客户|巨头|竞争|扩张|收缩|布局|战略|转型|升级|创新|机会|红利|困境|危机|卖|生意|少卖|盈亏|店铺|增资|入股|股权|出质|商标|工商变更|金融|交易所|比亚迪|京东|国企|资本|改革|外贸|港口|集装箱|航运|物流|美元|石油|天然气|概念股|业绩|利好|巨亏|抄底|豪掷|裸车|标价|售价|配额|HJT|光伏|筹钱|续命|终端|智造|合作项目|合作伙伴|厨房|智慧教育|恒指|恒生指数|恒生科技指数|收涨|收跌|涨停|跌停|收盘|开盘|午盘/,
    strong: /营收|利润|财报|融资|IPO|上市|股价|市值|估值|投资|并购|收购|重组|裁员|降薪|关店|破产|倒闭|销量|出货|份额|涨价|降价|消费|零售|电商|跨境|出海|供应链|产能|工厂|制造|订单|经济|GDP|CPI|PMI|出口|进口|关税|贸易|汇率|黄金|金价|原油|油价|楼市|房价|房地产|汽车|车企|新能源|创业|独角兽|商业模式|盈利|亏损|股东|分红|回购|债券|基金|银行|保险|证券|A股|港股|美股|美联储|降息|加息|通胀|通缩|社融|期货|大宗|门店|连锁|加盟|渠道|毛利|客单价|复购|会员|日活|月活|DAU|MAU|下载榜|总榜|新茶饮|商超|会员店|奥莱|免税|外卖|即时零售|酒店|航司|地产|家居|家电|服饰|潮玩|谷子|宠物经济|银发经济|孤独经济|品牌价值|国货|白牌|DTC|退市|减持|增持|质押|榜单|排行|排名|评选|价格战|产能过剩|增资|入股|股权|出质|商标|金融|交易所|比亚迪|京东|国企|资本|盈亏|少卖|卖|生意|美元|石油|天然气|概念股|业绩|利好|巨亏|抄底|豪掷|裸车|标价|售价|配额|HJT|光伏|筹钱|续命|终端|外贸|港口|航运|物流|恒指|恒生指数|恒生科技指数|收涨|收跌|涨停|跌停|收盘|开盘|午盘/,
    exclude: /营销|广告|海报|文案|金句|短剧|剧本|编剧|电影|电视剧|综艺|明星|演唱会|红毯|游戏|试玩|测评|彩票|抽奖|高考|中考|天气|降雨|台风|地震|火灾|事故|诈骗|法院|警方|医院|医保|招聘|就业|养老|社保|住房|物业|社区|气温|寒潮|辟谣|见义勇为|公益|慈善|学校|校园|教师|医生|患者|疫苗|疾控|预警|降雪|雨雪|旅游|游客|景区|出行|交通事故|交通违法|交通管制|堵车/,
    titleRequired: true
  },
  marketing: {
    require: /营销|品牌|广告|公关|传播|案例复盘|案例分享|案例分析|案例盘点|案例合集|经典案例|营销案例|广告案例|品牌案例|传播案例|报告解读|白皮书|campaign|Campaign|联名|代言|短片|TVC|海报|快闪|事件营销|品牌传播|社交传播|传播案例|传播策略|传播力|种草|带货|直播电商|增长黑客|洞察|消费者|Z世代|转化率|私域|IP|跨界|礼盒|包装|视觉|slogan|刷屏|出圈|爆款|翻车|创意|策划|代理商|创意人|设计奖|视觉设计|包装设计|海报设计|市集|线下|户外广告|电梯广告|social|Social|市场部|CMO|电商|直播|新品|复盘|操盘|投放|媒介|KOL|KOC|用户运营|内容运营|活动运营|品牌建设|品牌策划|品牌咨询|品牌战略|品牌定位|品牌叙事|品牌故事|品牌升级|品牌重塑|国货|新消费|DTC|GEO|出海营销|数字营销|整合营销|内容营销|社交营销|节日营销|春节营销|情人节营销|七夕营销|母亲节营销|圣诞营销|双11|618|年终大促|营销趋势|营销观察|营销盘点|营销人|营销负责人|营销行业|广告行业|广告业务|广告代理|市场人|消费洞察|消费趋势|审美|生活方式|情绪价值|年轻化|高端化|下沉市场|心智|增长|渠道|品牌增长|品牌价值|品牌资产|品牌力|产品力|超级符号|定位|细分|赛道/,
    strong: /营销|品牌营销|营销趋势|营销观察|营销盘点|营销案例|营销人|营销负责人|营销行业|公关|危机公关|品牌建设|品牌策划|品牌咨询|品牌战略|品牌定位|品牌叙事|品牌故事|品牌升级|品牌重塑|代言|代言人|联名|消费者洞察|消费洞察|洞察|增长黑客|私域|转化率|投放|媒介|KOL|KOC|CMO|市场部|操盘|复盘|翻车|刷屏|出圈|爆款|电商|直播电商|生意|打法|策略|品牌|国货|新消费|DTC|GEO|数字营销|整合营销|内容营销|社交营销|节日营销|春节营销|情人节营销|七夕营销|母亲节营销|圣诞营销|双11|618|大促|市场|消费者|Z世代|人群|种草|带货|渠道|会员运营|用户运营|活动运营|内容运营|品牌增长|品牌价值|品牌资产|品牌年轻化|高端化|下沉市场|出海|全球化|广告业务|广告代理|广告行业|广告市场|广告收入|广告费|广告预算|广告投放|传播|创意|创意人|策划|代理商|消费趋势|消费市场|报告解读|白皮书/,
    exclude: /鸡汤|情感|星座|健康|医学|医生|疾病|鬼压床|睡眠瘫痪|作品展|招聘启事|招生|游戏|试玩|测评|涨粉|产品经理|提示词|AI Coding|Vibe Coding|渲染|3D模型|工作流|教程|工具|插件|编程|代码|开发|明星|八卦|典型案例|劳动法律|全国总工会|职工|正能量|媒体聚焦|软实力|探访|创客|法治在线|卖惨|骗局|套路曝光|直播乱象|市场监管|通报|法院|检察|警方|公安|政府|国务院|部门联合|征集|问自己|快递包装|绿色包装|增绿/,
    titleRequired: true
  },
  creative: {
    require: /广告片|TVC|短片|微电影|品牌片|宣传片|广告大片|广告作品|广告案例|广告策略|广告|创意|创意案例|创意奖|广告奖|广告节|创意节|广告圈|广告业|广告人|广告公司|创意公司|代理商|作品集|视觉|设计|包装|海报|插画|动画|动漫|摄影|展览|快闪|装置|周边|IP形象|吉祥物|大片|片场|导演|审美|美学|艺术|字体|配色|创意海报|案例复盘|案例板|好项目|广告主|广告牌|LED大屏|装置艺术|户外广告|电梯广告|创意盘点|广告大赏|广告精选|新广告|拍广告|拍了.*广告|广告里|广告的|做广告|广告行业|创意行业|设计行业|视觉设计|包装设计|海报设计|平面设计|防非宣传/,
    strong: /广告片|TVC|短片|微电影|品牌片|宣传片|广告大片|广告作品|广告案例|广告奖|广告节|创意奖|创意节|设计奖|设计系统|视觉设计|包装设计|海报设计|平面设计|创意海报|海报大赏|广告大赏|广告精选|广告圈|广告业|广告人|广告公司|创意公司|创意人|代理商|作品集|周边|快闪|装置|插画|动画|动漫|展览|摄影|片场|导演|审美|美学|字体|配色|视觉|创意盘点|脑洞创意|好创意|小创意|广告牌|LED大屏|新广告|拍了.*广告|拍广告|户外广告|电梯广告|品牌周边|IP形象|吉祥物|大片|海报|案例板|红点|IF设计|DFA|龍璽|4A创意奖|防非宣传/,
    exclude: /鸡汤|情感|星座|健康|医学|鬼压床|作品展|招聘启事|招生|优惠券|抽奖|领券|游戏|试玩|测评|涨粉|产品经理|AI Coding|提示词|防非宣传|宣传海报（/,
    titleRequired: true
  },
  copy: {
    require: /文案|广告语|金句|slogan|Slogan|SLOGAN|标语|宣传语|台词|神评论|谐音梗|押韵|野生文案|短文案|长文案|标题党|海报文案|产品文案|品牌文案|种草文案|文案人|文案写作|写文案|广告文案|金句文案|文案合集|文案盘点|文案翻车|文字的力量|翻译|语录|祝福文案|庆祝文案|毕业季|高考作文|写诗|诗|小诗|一句话|句广告|句文案|句子|文案高手|文案匠人|文案水平|文案是个工作|玩梗文案|营销文案|走心|扎心|文案课|文案策划/,
    strong: /文案|广告语|金句|slogan|Slogan|SLOGAN|台词|神评论|谐音梗|押韵|野生文案|短文案|长文案|标语|宣传语|文案写作|写文案|广告文案|文案人|文案高手|文案匠人|文案水平|文案是个工作|写诗|小诗|金句|语录|一句话/,
    exclude: /鸡汤|情感|星座|健康|医学|医生|疾病|鬼压床|作品展|招生|游戏|试玩|测评|涨粉|产品经理|AI Coding|提示词|招聘启事|课程培训|优惠券|抽奖|领券|折扣|秒杀|满减/,
    titleRequired: true
  },
  script: {
    require: /剧本|编剧|脚本|剧作|分镜|故事板|短剧|微短剧|影视剧|影视综|剧集|网剧|漫剧|网文改编|小说改编|IP改编|短剧出海|AI剧|AI短剧|AI漫剧|AI编剧|AI剧作|AI影视|AIGC短剧|真人短剧|剧作家|戏剧|话剧|舞台剧|长剧|古偶|影视行业|影视制作|影视产业|影视公司|电影产业|电影行业|制片人|导演|剧宣|影视营销|短剧营销|剧本创作|短剧制作|影视内容|综艺制作|纪录片|动画电影|影视综|剧集|剧情|电视剧|电影|网络电影|内容行业|文娱|演艺|影视创作|影视创作者/,
    strong: /剧本|编剧|脚本|剧作|分镜|故事板|短剧|微短剧|影视剧|影视综|漫剧|网剧|AI剧|AI短剧|AI漫剧|AI编剧|AI剧作|AI影视|AIGC短剧|真人短剧|戏剧|话剧|舞台剧|长剧|剧作家|制片人|影视行业|影视产业|影视公司|电影产业|电影行业|影视制作|短剧制作|短剧营销|影视营销|剧本创作|网文改编|小说改编|IP改编|短剧出海|内容行业|文娱|演艺|影视创作|影视创作者/,
    exclude: /鸡汤|情感|星座|鬼压床|作品展|招聘启事|招生|优惠券|票房|排片|定档|预告片|诈骗|骗局|涨粉|粉丝|游戏|试玩|玩了一周|停不下来|评测|测评|明星|综艺|演唱会|恋情|红毯|穿搭|造型|体育|彩票|抽奖|福利|领取|免费看|资源|全集|退出|辞职|离职|股价|营收|融资|加盟|代言|堪比短剧|堪比一部短剧|早报|晚报|周报|日报|快讯|法治在线|卖惨|套路曝光|直播间|带货/,
    titleRequired: true
  },
  tech: {
    require: /AI|人工智能|大模型|生成式|AIGC|智能体|Agent|OpenAI|ChatGPT|GPT|DeepSeek|Claude|Gemini|文心|通义|千问|豆包|元宝|Kimi|智谱|月之暗面|混元|星火|大语言模型|多模态|算力|GPU|英伟达|NVIDIA|AMD|芯片|半导体|光刻|晶圆|存储|数据中心|云计算|云服务|服务器|机器人|人形机器人|具身智能|自动驾驶|智驾|激光雷达|鸿蒙|HarmonyOS|操作系统|开源|算法|量子|低空经济|商业航天|卫星|6G|5G|物联网|元宇宙|VR|AR|XR|智能眼镜|可穿戴|无人机|固态电池|氢能|核聚变|智能硬件|智能家居|AI手机|AI眼镜|AI PC|AI搜索|AI编程|AI视频|AI办公|AI购物|AI陪伴|AI安全|AI黑客|AI攻击|模型|端侧AI|科技|技术|研发|软件|SaaS|开发者|代码|编程|数据库|数字人|虚拟人|脑机接口|生物科技|创新药|基因|航天|火箭|大飞机|C919|飞行汽车|eVTOL|充电|电池|光伏|储能|新能源技术|互联网|数字化|智能化|自动化|无人驾驶|无人车|Robotaxi|人形|灵巧手|传感器|激光|AI应用|AI产品|AI工具|AI助手|AI学习|AI教育|AI医疗|AI金融|AI硬件|AI创新|AI创业|AI公司|AI赛道|AI行业|AI技术|AI模型|AI推理|AI训练|AI芯片|AI服务器|AI数据中心|腾讯|阿里|字节|百度|华为|小米|苹果|谷歌|微软|Meta|Anthropic|Token|App|应用|小程序|大厂|Codex|iPhone|Mac|黑客|网络安全|网安|数据泄露|攻击/,
    strong: /AI|人工智能|大模型|生成式|AIGC|智能体|Agent|OpenAI|ChatGPT|GPT|DeepSeek|Claude|Gemini|文心|通义|千问|豆包|元宝|Kimi|智谱|月之暗面|混元|星火|大语言模型|多模态|算力|GPU|英伟达|NVIDIA|芯片|半导体|光刻|晶圆|存储芯片|数据中心|云计算|云服务|服务器|机器人|人形机器人|具身智能|自动驾驶|智驾|激光雷达|鸿蒙|HarmonyOS|操作系统|量子|低空经济|商业航天|6G|5G|物联网|元宇宙|VR|AR|XR|智能眼镜|可穿戴|无人机|固态电池|氢能|核聚变|AI手机|AI眼镜|AI PC|AI搜索|AI编程|AI视频|AI办公|AI购物|AI陪伴|端侧AI|数字人|虚拟人|脑机接口|航天|火箭|大飞机|C919|飞行汽车|eVTOL|Robotaxi|无人驾驶|无人车|人形|灵巧手|AI应用|AI产品|AI工具|AI助手|AI学习|AI教育|AI医疗|AI金融|AI硬件|AI创新|AI创业|AI公司|AI赛道|AI行业|AI技术|AI模型|AI推理|AI训练|AI芯片|AI服务器|Token|Codex|黑客|网络安全|网安|数据泄露|互联网/,
    exclude: /鸡汤|情感|星座|健康|医学|医生|疾病|鬼压床|睡眠瘫痪|作品展|招聘启事|招生|游戏|试玩|测评|涨粉|产品经理|提示词|AI Coding|Vibe Coding|渲染|3D模型|工作流|教程|工具|插件|营销|广告|海报|文案|金句|剧本|编剧|财报|营收|股价|市值|估值|融资|IPO|上市|销量|份额|裁员|破产|价格战|关税|期货|楼市|房价|概念股|业绩/,
    titleRequired: true
  }
};

function matchCount(re, str) {
  const s = String(str || '');
  if (!re) return 0;
  const m = s.match(new RegExp(re.source, 'g'));
  return m ? m.length : 0;
}

/** 商业线索/代理招募类信息流：不做内容收录 */
const SOLICIT_BLOCK = /百万级预算找|100万元以上找|即将截止.*找|预算找.*(?:代理商|代运营)|找.*代运营公司/;

function sourcePrior(item, cat) {
  const k = item.sourceKey || '';
  if (cat === 'politics') {
    if (k === 'gov_cn') return 8;
    if (k === 'people_politics') return 5;
    if (k === 'chinanews_china' || k === 'chinanews_import') return 4;
    if (k === 'chinanews_scroll') return 1;
    return 0;
  }
  if (cat === 'society') {
    if (k === 'chinanews_society' || k === 'people_society') return 6;
    if (k === 'chinanews_scroll') return 2;
    return 0;
  }
  if (cat === 'market') {
    if (k === 'chinanews_finance' || k === 'people_finance') return 4;
    if (k === 'cyzone') return 3;
    if (k === 'kr36_flash' || k === 'huxiu' || k === 'tmtpost') return 2;
    return 0;
  }
  if (cat === 'tech') {
    if (k === 'qbitai') return 10;
    if (k === 'ifanr') return 8;
    if (k === 'kr36_flash' || k === 'huxiu' || k === 'tmtpost') return 1;
    return 0;
  }
  if (cat === 'marketing') {
    if (k === 'digitaling_hot' || k === 'digitaling_copy') return 2;
    if (k === 'adquan_hot') return 3;
    if (k === 'woshipm' || k === 'yunyingpai') return 3;
    return 0;
  }
  if (cat === 'creative') {
    if (k === 'digitaling_hot' || k === 'digitaling_copy' || k === 'adquan_hot') return 3;
    return 0;
  }
  if (cat === 'copy') {
    if (k === 'digitaling_copy') return 10;
    if (k === 'digitaling_hot') return 1;
    return 0;
  }
  if (cat === 'script') {
    if (k === 'digitaling_script') return 8;
    if (k === 'chinanews_culture') return 2;
    return 0;
  }
  return 0;
}

function passesQuality(item, category) {
  if (!item) return false;
  const title = item.title || '';
  const summary = item.summary || '';
  if (title.length < 9) return false;
  const text = title + ' ' + summary;
  if (COMMON_BLOCK.test(text)) return false;
  if (SOLICIT_BLOCK.test(title)) return false;
  const src = item.sourceKey || '';
  if (category === 'politics' && /^(digitaling_|adquan_)/.test(src)) return false;
  if (category === 'society' && /^(digitaling_|adquan_)/.test(src) && !/警方|公安|法院|判决|事故|火灾|诈骗|消费者|维权|民生|交通|地铁|铁路|天气|地震|台风/.test(title)) return false;
  if (category === 'tech' && /短剧|微短剧|漫剧|剧本|编剧/.test(title) && !/堪比短剧|堪比一部短剧/.test(title)) return false;
  if (category === 'creative' && !/^(digitaling_|adquan_)/.test(src)) return false;
  if (category === 'tech' && /影视创作|影视创作者/.test(title)) return false;
  if (category === 'tech' && /恒指|恒生指数|恒生科技指数|收涨|收跌|涨停|跌停|午盘|收盘|开盘/.test(title)) return false;
  if (category === 'tech' && /金正恩|特朗普|普京|拜登|泽连斯基|内塔尼亚胡|习近平|李强|王毅|总统|首相|外交部|国防部|会见|会谈|访华/.test(title)) return false;
  if (category === 'tech' && /^(people_politics|gov_cn|chinanews_china|chinanews_import|chinanews_culture|chinanews_society)$/.test(src) && !/AI|人工智能|大模型|芯片|半导体|算力|机器人|量子|航天|互联网|5G|6G|网络|数据|通信|科技|数字|智能|软件|无人机|自动驾驶|新能源|电池|光伏/.test(title)) return false;
  const rule = CATEGORY_RULES[category];
  if (!rule) return false;
  if (rule.exclude && rule.exclude.test(title)) return false;
  if (rule.require && !rule.require.test(title)) return false;
  if (rule.titleRequired && !rule.require.test(title)) return false;
  return true;
}

/** 在所有版块规则中选出最匹配的版块；不符合任何版块规则则返回 null（丢弃） */
function bestCategory(item, preferred) {
  let best = null;
  let bestScore = -1;
  for (const cat of CATEGORY_ORDER) {
    if (!passesQuality(item, cat)) continue;
    const rule = CATEGORY_RULES[cat];
    let score =
      matchCount(rule.strong || rule.require, item.title || '') * 10 +
      matchCount(rule.require, item.title || '') * 4 +
      Math.min(6, matchCount(rule.require, item.summary || '')) +
      sourcePrior(item, cat) +
      (cat === preferred ? 0.5 : 0);
    if (cat === 'script' && /剧本|编剧|脚本|剧作|分镜|短剧|微短剧|漫剧|影视剧|影视综|剧集|网剧|AI剧|戏剧|话剧|舞台剧|长剧/.test(item.title || '')) score += 15;
    if (score > bestScore) {
      best = cat;
      bestScore = score;
    }
  }
  return best;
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

function normalizeCover(rawCover, articleUrl) {
  let c = String(rawCover || '').trim();
  if (!c) return '';
  if (c.indexOf('//') === 0) c = 'https:' + c;
  else if (c.charAt(0) === '/') {
    try {
      c = new URL(articleUrl).origin + c;
    } catch (e) {
      return '';
    }
  } else if (!/^https?:\/\//i.test(c)) {
    return '';
  }
  if (/^http:\/\//i.test(c)) c = c.replace(/^http:\/\//i, 'https://');
  return /^https:\/\//i.test(c) ? c : '';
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
    cover: normalizeCover(raw.cover, url),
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
    cover: normalizeCover(raw.cover, url),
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
    creative: [],
    tech: [],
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