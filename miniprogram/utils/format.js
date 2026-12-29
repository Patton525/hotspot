/**
 * 时间与文本格式化（纯函数，无副作用）
 * 注意：所有时间入参都是毫秒时间戳（数字），不把字符串传给 new Date()，避免 iOS 解析差异。
 */

function pad2(n) {
  const v = Number(n) || 0;
  return v < 10 ? '0' + v : '' + v;
}

function toDate(ts) {
  if (!ts) return null;
  const d = new Date(Number(ts));
  return isNaN(d.getTime()) ? null : d;
}

/** 2026-12-26 10:24 */
function formatDateTime(ts) {
  const d = toDate(ts);
  if (!d) return '';
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

/** HH:mm */
function formatClock(ts) {
  const d = toDate(ts);
  if (!d) return '--:--';
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

/** MM-DD */
function formatMonthDay(ts) {
  const d = toDate(ts);
  if (!d) return '--.--';
  return pad2(d.getMonth() + 1) + '.' + pad2(d.getDate());
}

/** 12月26日 */
function formatChineseDate(ts) {
  const d = toDate(ts);
  if (!d) return '';
  return (d.getMonth() + 1) + '月' + d.getDate() + '日';
}

/** 周六 */
function weekdayCN(ts) {
  const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const d = toDate(ts);
  return d ? names[d.getDay()] : '';
}

/** 相对时间：刚刚 / 12分钟前 / 3小时前 / 昨天 / 12-24 / 2025-12-24 */
function relativeTime(ts, now) {
  if (!ts) return '时间未知';
  const current = now || Date.now();
  const diff = current - Number(ts);
  if (diff < 0) return '刚刚';
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return mins + '分钟前';
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours + '小时前';
  const d = toDate(ts);
  const n = toDate(current);
  if (!d || !n) return '';
  const dayStart = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
  if (Number(ts) >= dayStart - 86400000) return '昨天';
  if (d.getFullYear() === n.getFullYear()) return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

/** 毫秒 → 05:32:10 形式的倒计时 */
function formatCountdown(ms) {
  let total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(total / 3600);
  total -= h * 3600;
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  return pad2(h) + ':' + pad2(m) + ':' + pad2(s);
}

function padIndex(n) {
  const v = Number(n) + 1;
  return v < 10 ? '0' + v : '' + v;
}

module.exports = {
  pad2,
  formatDateTime,
  formatClock,
  formatMonthDay,
  formatChineseDate,
  weekdayCN,
  relativeTime,
  formatCountdown,
  padIndex
};