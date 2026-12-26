// dist/qz/shared/i18n.js — the single locale registry, string lookup and
// locale-aware formatters for both the public pages (MPA) and the app (SPA).
//
// Rules (zizi-skills i18n): one registry; one lookup with one fallback policy;
// whole-sentence keys with {named} arguments; plurals via Intl.PluralRules;
// translations are plain text (callers escape them; never inject as HTML).
// Packs are registered by each page module from its own `*.i18n.js` file
// (pure data, so tests/qz-i18n.test.mjs can check en/zh parity in Node).

import { amountsHidden } from './prefs.js';

export const HIDDEN_AMOUNT = '••••';
export const LANG_KEY = 'qz.lang';
export const SOURCE = 'en';
export const LOCALES = Object.freeze([
  Object.freeze({ code: 'en', html: 'en', intl: 'en-GB', endonym: 'English', dir: 'ltr', script: 'Latin' }),
  Object.freeze({ code: 'zh', html: 'zh-CN', intl: 'zh-CN', endonym: '简体中文', dir: 'ltr', script: 'Han' }),
]);
const CODES = LOCALES.map(locale => locale.code);

const packs = Object.fromEntries(CODES.map(code => [code, Object.create(null)]));
const listeners = new Set();
const reported = new Set();
let current = SOURCE;

const hasWindow = typeof window !== 'undefined';

/** Map any language tag ("zh-Hans-CN", "en_US") to a supported code, or null. */
export function normalizeLang(value) {
  const tag = String(value || '').trim().toLowerCase().replace('_', '-');
  if (!tag) return null;
  if (tag === 'zh' || tag.startsWith('zh-')) return 'zh';
  if (tag === 'en' || tag.startsWith('en-')) return 'en';
  return null;
}

function readStoredLang() {
  try { return normalizeLang(hasWindow ? window.localStorage.getItem(LANG_KEY) : null); } catch { return null; }
}

/**
 * Resolution order. Public pages: URL ?lang= → saved choice → browser → English.
 * The app later applies the saved profile preference via setLang().
 */
export function detectLang({ search, stored, languages } = {}) {
  const query = search ?? (hasWindow ? window.location.search : '');
  const fromUrl = normalizeLang(new URLSearchParams(query).get('lang'));
  if (fromUrl) return fromUrl;
  const saved = stored === undefined ? readStoredLang() : normalizeLang(stored);
  if (saved) return saved;
  const list = languages ?? (hasWindow ? (window.navigator.languages || [window.navigator.language]) : []);
  for (const tag of list) {
    const code = normalizeLang(tag);
    if (code) return code;
  }
  return SOURCE;
}

export const lang = () => current;
export const locale = () => LOCALES.find(item => item.code === current);
export const intlLocale = () => locale().intl;

/** Switch language; persist=true remembers it on this device. Updates <html lang>. */
export function setLang(code, { persist = true } = {}) {
  const next = normalizeLang(code) || SOURCE;
  if (persist && hasWindow) {
    try { window.localStorage.setItem(LANG_KEY, next); } catch { /* storage blocked: session-only */ }
  }
  if (next === current) return current;
  current = next;
  if (hasWindow && window.document) {
    window.document.documentElement.lang = locale().html;
    window.document.documentElement.dir = locale().dir;
    window.document.documentElement.dataset.lang = current;
  }
  for (const listener of listeners) {
    try { listener(current); } catch (error) { console.error(error); }
  }
  return current;
}

export function onLangChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Merge a pack: { en: { key: text }, zh: { key: text } }. Later registrations win. */
export function register(pack) {
  for (const code of CODES) Object.assign(packs[code], pack?.[code] || {});
}

export const hasKey = key => key in packs[SOURCE];

const devMode = () => hasWindow && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

function report(key, code) {
  const id = `${code}:${key}`;
  if (reported.has(id)) return;
  reported.add(id);
  console.warn(`[i18n] missing ${code} string: ${key}`);
}

function interpolate(text, params) {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
}

/**
 * Look up a whole sentence. Missing in the current language: loud marker in
 * local development, English in production (and a console report either way).
 */
export function t(key, params) {
  let value = packs[current][key];
  let missingHere = false;
  if (value === undefined) {
    missingHere = true;
    report(key, current);
    value = packs[SOURCE][key];
  }
  if (value === undefined) return devMode() ? `⟦${key}⟧` : key;
  if (missingHere && current !== SOURCE && devMode()) return `⟦${current}:${key}⟧`;
  if (value && typeof value === 'object') {
    const count = Number(params?.count ?? 0);
    const category = new Intl.PluralRules(intlLocale()).select(count);
    value = value[category] ?? value.other;
  }
  return interpolate(String(value), params);
}

/** Translate a code through an explicit map of code → key (never build keys from data). */
export function label(map, code, fallback = '') {
  const key = map[code];
  return key ? t(key) : fallback;
}

// ---------------------------------------------------------------- formatting

export const MINUS = '−';
const ZERO_DECIMAL = new Set(['JPY', 'IDR', 'KRW', 'VND']);
const SYMBOLS = { CNY: '¥', USD: '$', EUR: '€', GBP: '£', HKD: 'HK$', SGD: 'S$', AUD: 'A$', CAD: 'C$' };
export const currencyDigits = currency => (ZERO_DECIMAL.has(currency) ? 0 : 2);

/** Plain number with grouping; normalises −0. */
export function formatNumber(value, { decimals = 0, minimumDecimals = decimals } = {}) {
  const number = Number(value) || 0;
  const safe = Object.is(number, -0) ? 0 : number;
  return new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: minimumDecimals, maximumFractionDigits: decimals }).format(safe);
}

/**
 * Money as the design shows it: "¥48,260.00", "$150.00", "JPY 8,400".
 * sign: true adds "+" for positive; negatives always use the true minus (−).
 * Never red: colour is the caller's job (hz-amount--in for money in).
 */
export function formatMoney(amount, currency, options) {
  return amountsHidden() ? HIDDEN_AMOUNT : formatMoneyText(amount, currency, options);
}

// For a persisted record, independent of the current screen privacy preference.
export function formatMoneyText(amount, currency = 'CNY', { sign = false, decimals } = {}) {
  const code = /^[A-Z]{3,5}$/.test(String(currency)) ? String(currency) : 'CNY';
  const number = Number(amount) || 0;
  const digits = decimals ?? currencyDigits(code);
  const rounded = Math.round(Math.abs(number) * 10 ** digits) / 10 ** digits;
  const body = formatNumber(rounded, { decimals: digits });
  const symbol = SYMBOLS[code];
  const text = symbol ? `${symbol}${body}` : `${code} ${body}`;
  if (rounded === 0) return text;
  if (number < 0) return `${MINUS}${text}`;
  return sign ? `+${text}` : text;
}

/** Stablecoin amounts: "1,240.50 USDT". */
export function formatToken(amount, token = 'USDT', { sign = false } = {}) {
  if (amountsHidden()) return HIDDEN_AMOUNT;
  const number = Number(amount) || 0;
  const rounded = Math.round(Math.abs(number) * 100) / 100;
  const text = `${formatNumber(rounded, { decimals: 2 })} ${token}`;
  if (rounded === 0) return text;
  if (number < 0) return `${MINUS}${text}`;
  return sign ? `+${text}` : text;
}

export function formatPercent(ratio, { decimals = 0 } = {}) {
  const value = Number(ratio) || 0;
  return new Intl.NumberFormat(intlLocale(), { style: 'percent', maximumFractionDigits: decimals, minimumFractionDigits: decimals }).format(Object.is(value, -0) ? 0 : value);
}

const DATE_STYLES = {
  day: { day: 'numeric', month: 'long' },
  short: { day: 'numeric', month: 'short' },
  weekday: { weekday: 'long', day: 'numeric', month: 'long' },
  full: { day: 'numeric', month: 'long', year: 'numeric' },
  medium: { day: 'numeric', month: 'short', year: 'numeric' },
  month: { month: 'long' },
  monthShort: { month: 'short' },
  monthYear: { month: 'long', year: 'numeric' },
  year: { year: 'numeric' },
  weekdayShort: { weekday: 'short' },
};

/** Date-only strings (YYYY-MM-DD) are calendar days: formatted in UTC so they never shift. */
export function formatDate(value, style = 'day') {
  if (!value) return '';
  const text = String(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00Z`) : new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  const options = { ...(DATE_STYLES[style] || DATE_STYLES.day) };
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) options.timeZone = 'UTC';
  return new Intl.DateTimeFormat(intlLocale(), options).format(date);
}

/** Clock time from "HH:MM[:SS]" or "YYYY-MM-DD HH:MM:SS" → "19:40". */
export function formatTime(value) {
  const match = String(value || '').match(/(\d{1,2}):(\d{2})/);
  return match ? `${match[1].padStart(2, '0')}:${match[2]}` : '';
}

/** Instants (ISO with zone) in the viewer's timezone: "1 Nov, 19:40". */
export function formatDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date);
}
