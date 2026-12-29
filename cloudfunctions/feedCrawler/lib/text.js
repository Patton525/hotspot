/**
 * 文本、日期、ID 工具（不依赖任何第三方库）
 */

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  middot: '·',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  times: '×',
  divide: '÷',
  laquo: '«',
  raquo: '»',
  yen: '¥',
  euro: '€',
  pound: '£',
  deg: '°',
  plusmn: '±'
};

function decodeEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch (e) {
        return '';
      }
    })
    .replace(/&#(\d+);/g, (_, num) => {
      try {
        return String.fromCodePoint(parseInt(num, 10));
      } catch (e) {
        return '';
      }
    })
    .replace(/&([a-zA-Z]+);/g, (m, name) => {
      const key = name.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : m;
    });
}

/**
 * 去掉 HTML 标签、脚本样式，解码实体，压缩空白，返回纯文本。
 */
function cleanText(input) {
  if (!input) return '';
  let s = String(input);
  s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  s = s.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<br\s*\/?>/gi, ' ');
  s = s.replace(/<\/(p|div|li|h[1-6])>/gi, ' ');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u200B-\u200F\uFEFF]/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

function truncate(text, max) {
  const s = String(text || '').trim();
  if (!s) return '';
  if (s.length <= max) return s;
  return s.slice(0, max).replace(/[，,。.；;、\s]+$/, '') + '…';
}

function stripCdata(value) {
  if (!value) return '';
  return String(value)
    .replace(/^\s*<!\[CDATA\[/, '')
    .replace(/\]\]>\s*$/, '')
    .trim();
}

function decodeHtmlAttr(value) {
  return decodeEntities(String(value || '').replace(/\\\//g, '/')).trim();
}

const MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
};

function tzOffsetMs(sign, hh, mm) {
  const total = (parseInt(hh || '0', 10) * 60 + parseInt(mm || '0', 10)) * 60000;
  return (sign === '-' ? -1 : 1) * total;
}

/**
 * 解析常见时间格式，返回毫秒时间戳；解析失败返回 null。
 * 支持：
 *  - RFC822：Sat, 26 Dec 2026 07:29:17 +0800 / Wed,14-Dec-2022 11:37:37 GMT
 *  - 2026-12-26 10:10:07 +0800 / 2026-12-25 21:37:00 / 2026-12-25 / 2026/12/22
 *  - 2026年12月24日
 *  - 纯数字（毫秒）
 */
function parseDate(input) {
  if (input == null || input === '') return null;
  if (typeof input === 'number') return isFinite(input) ? input : null;
  const raw = String(input).trim();
  if (!raw) return null;
  if (/^\d{13}$/.test(raw)) return parseInt(raw, 10);
  if (/^\d{10}$/.test(raw)) return parseInt(raw, 10) * 1000;

  // RFC822: "Sat, 26 Dec 2026 07:29:17 +0800" or "26 Dec 2026 07:29 +0800"
  const rfc = raw.match(
    /(?:[A-Za-z]{3,},\s*)?(\d{1,2})[\s-]+([A-Za-z]{3})[a-z]*[\s-]+(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([+-])(\d{2}):?(\d{2})|\s*(GMT|UTC))?/i
  );
  if (rfc) {
    const day = parseInt(rfc[1], 10);
    const mon = MONTHS[rfc[2].toLowerCase()];
    if (mon === undefined) return null;
    const year = parseInt(rfc[3], 10);
    const h = parseInt(rfc[4], 10);
    const mi = parseInt(rfc[5], 10);
    const s = parseInt(rfc[6] || '0', 10);
    const offset = rfc[7] ? tzOffsetMs(rfc[7], rfc[8], rfc[9]) : 0;
    return Date.UTC(year, mon, day, h, mi, s) - offset;
  }

  // 2026-12-26 10:10:07 +0800 / 2026/12/22 10:00 / 2026-12-25
  const ymd = raw.match(
    /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:\s*([+-])(\d{2}):?(\d{2})|\s*(Z|GMT|UTC))?/i
  );
  if (ymd) {
    const year = parseInt(ymd[1], 10);
    const mon = parseInt(ymd[2], 10) - 1;
    const day = parseInt(ymd[3], 10);
    const h = parseInt(ymd[4] || '0', 10);
    const mi = parseInt(ymd[5] || '0', 10);
    const s = parseInt(ymd[6] || '0', 10);
    // 中文站点的时间（无时区后缀）一律按北京时间（UTC+8）理解：epoch = UTC 时间 - 8 小时
    let offset = 8 * 3600000;
    if (ymd[7]) offset = tzOffsetMs(ymd[7], ymd[8], ymd[9]);
    else if (ymd[10]) offset = 0;
    return Date.UTC(year, mon, day, h, mi, s) - offset;
  }

  const fallback = new Date(raw.replace(/-/g, '/'));
  return isNaN(fallback.getTime()) ? null : fallback.getTime();
}

/** 毫秒时间戳 → 北京时间（UTC+8）各字段 */
function beijingParts(ms) {
  const d = new Date(ms + 8 * 3600000);
  const pad = (n) => (n < 10 ? '0' + n : '' + n);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    weekday: d.getUTCDay(),
    pad
  };
}

/** 2026-12-26 10:12（北京时间） */
function formatBeijing(ms, withTime = true) {
  if (!ms) return '';
  const p = beijingParts(ms);
  const date = p.year + '-' + p.pad(p.month) + '-' + p.pad(p.day);
  return withTime ? date + ' ' + p.pad(p.hour) + ':' + p.pad(p.minute) : date;
}

/** 批次号，例如 20261226-1000（北京时间，小时取 0/6/12/18 或实际小时） */
function beijingBatchId(ms) {
  const p = beijingParts(ms);
  return '' + p.year + p.pad(p.month) + p.pad(p.day) + '-' + p.pad(p.hour) + p.pad(p.minute);
}

/** FNV-1a 32 位哈希，返回 base36 字符串 */
function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(36);
}

/** 规范化链接，用于去重与生成稳定 ID */
function normalizeUrl(url) {
  if (!url) return '';
  let u = String(url).trim().replace(/&amp;/g, '&');
  u = u.replace(/[?&](?:f|from|spm|utm_[^=]+|share[^=]*)=[^&#]*/g, '');
  u = u.replace(/[?&]+$/, '');
  u = u.replace(/^http:\/\//i, 'https://');
  u = u.replace(/#.*$/, '');
  return u;
}

function makeId(prefix, url, title) {
  const base = normalizeUrl(url) || String(title || '');
  return prefix + '_' + hash32(base);
}

module.exports = {
  decodeEntities,
  cleanText,
  truncate,
  stripCdata,
  decodeHtmlAttr,
  parseDate,
  beijingParts,
  formatBeijing,
  beijingBatchId,
  hash32,
  normalizeUrl,
  makeId
};