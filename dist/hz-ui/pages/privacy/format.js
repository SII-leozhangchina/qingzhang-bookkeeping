// =========================================================
// pages/privacy/format.js — Privacy 页纯展示投影（无 DOM/网络依赖）。
//
// - moneyOf(cents, currency)：整数分 → 「CODE 1,234.56」字符串，与
//   pages/reports 及匿名分享页服务端 report-shares formatCents 完全同规则
//   （JPY/IDR 0 位小数，其余 2 位；整数分 + 字符串拼接，不引入浮点误差）。
// - labelOf({zh,en})：服务端双语文案按当前界面语言取值（缺侧回落另一侧）。
// - monthLabel(monthKey)：'2026-05' → 本地化「2026年5月」/「May 2026」。
// - timeLabel(iso)：本地化日期时间（无效值原样返回，绝不 NaN）。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
const lang = () => (host().QingZhangI18n ? host().QingZhangI18n.lang() : 'zh');
const localeOf = () => (host().QingZhangI18n ? host().QingZhangI18n.localeOf() : 'zh-CN');

export function moneyOf(cents, currency) {
  const code = /^[A-Z]{3}$/.test(currency) ? currency : 'CNY';
  const value = Number.isSafeInteger(cents) ? cents : Math.round(Number(cents) || 0);
  const sign = value < 0 ? '\u2212' : '';
  const absolute = Math.abs(value);
  const grouped = String(Math.floor(absolute / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = code === 'JPY' || code === 'IDR' ? '' : `.${String(absolute % 100).padStart(2, '0')}`;
  return `${sign}${code} ${grouped}${fraction}`;
}

export function labelOf(label) {
  if (label === null || label === undefined) return '';
  if (typeof label === 'string') return label;
  const l = lang();
  return String(label[l] ?? label[l === 'en' ? 'zh' : 'en'] ?? '');
}

export function monthLabel(monthKey) {
  const key = String(monthKey || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(key)) return key;
  const d = new Date(key + '-01T12:00:00');
  return d.toLocaleDateString(localeOf(), { year: 'numeric', month: 'long' });
}

export function timeLabel(value) {
  if (!value) return '';
  const at = typeof value === 'number' ? value : Date.parse(String(value));
  if (!Number.isFinite(at)) return String(value);
  return new Date(at).toLocaleString(localeOf(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function dayLabel(value) {
  if (!value) return '';
  const at = typeof value === 'number' ? value : Date.parse(String(value));
  if (!Number.isFinite(at)) return String(value);
  return new Date(at).toLocaleDateString(localeOf(), { year: 'numeric', month: 'short', day: 'numeric' });
}

// 申请理由计数：按 Unicode 码点（Array.from），与服务端 ≤200 字校验同口径。
export function reasonLength(text) { return Array.from(String(text || '')).length; }