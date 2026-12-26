// Helpers shared by the money-b pages (accounts, categories, review, budgets,
// reports, flows). Read-only selectors plus the commit wrapper; every business
// rule comes from the existing modules (ledger-rules, classifier-runtime,
// category-migration, coffer-local-core), never re-invented here.

import { t, register, formatMoney, formatPercent } from '../../../shared/i18n.js';
import { html, raw, toast, ensureStylesheet } from '../../ui.js';
import { store, commitErrorMessage } from '../../store.js';
import { L, homeCurrency, convert, categoryLabel, today } from '../../money.js';
import strings from './_money-b-shared.i18n.js';

register(strings);

export const STYLE = '/qz/app/pages/money/money-b.css';
export const useStyles = () => ensureStylesheet(STYLE);

export const money = (value, options) => formatMoney(value, homeCurrency(), options);
export const coffer = () => window.QingZhangCofferLocal;
export const runtime = () => window.QingZhangClassifierRuntime;
export const migration = () => window.QingZhangCategoryMigration;
export const analytics = () => window.QingZhangAnalyticsCore;

// ---------------------------------------------------------------- months

const pad = number => String(number).padStart(2, '0');
/** 'YYYY-MM-01' of the month n months after anchor (n may be negative). */
export function addMonths(anchor, n) {
  const [year, month] = anchor.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + n, 1));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-01`;
}
export const monthStart = date => `${date.slice(0, 7)}-01`;
/** count month starts ending at end (oldest first). */
export const lastMonths = (count, end = today()) => Array.from({ length: count }, (_, index) => addMonths(monthStart(end), index - count + 1));
/** "2026-10" → "2026-10-01", anything else → null. */
export function parseMonth(value) {
  const text = String(value || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(text)) return null;
  return `${text}-01`;
}
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;

// ---------------------------------------------------------------- categories

/** Business (transfer-type) labels and refunds are not personal categories (classic rule). */
export function isPersonalCategory(category) {
  if (!category || !['expense', 'income'].includes(category.flow)) return false;
  if (runtime().byBusinessLabel.has(category.label)) return false;
  return !(category.flow === 'income' && category.label === '退款');
}

/** The compatible category view (classic categoriesFor). */
export const viewCategories = (flow = '', { includeHidden = false } = {}) => (store.viewCategories || [])
  .filter(category => (!flow || category.flow === flow) && (includeHidden || !category.hidden));

export const personalCategories = (flow = '', options) => viewCategories(flow, options).filter(isPersonalCategory);

/** <option>s grouped by parent, values are the stored labels (classic categoryOptions). */
export function categoryOptions(list, selected = '') {
  const groups = new Map();
  for (const category of list) {
    const key = category.parent || category.label;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(category);
  }
  const option = category => html`<option value="${category.label}" ${category.label === selected ? raw('selected') : ''}>${categoryLabel(category.label)}</option>`;
  const extra = selected && !list.some(category => category.label === selected)
    ? html`<option value="${selected}" selected>${t('moneyB.currentCategory', { label: categoryLabel(selected) })}</option>` : '';
  return html`${[...groups].map(([parent, items]) => html`<optgroup label="${categoryLabel(parent)}">${items.map(option)}</optgroup>`)}${extra}`;
}

/** Flow of a rule's target category (classic: stored categories, then the config). */
export function ruleFlow(label) {
  const all = [...(store.ledger?.categories || []), ...(store.config?.categories || []), ...(store.viewCategories || [])];
  return all.find(category => category.label === label)?.flow || 'expense';
}

/** Personal sorting rules: exactRules = shop name, rules = keyword (coffer-local-core). */
export function sortingRules() {
  const ledger = store.ledger || {};
  const list = [];
  for (const [match, category] of Object.entries(ledger.exactRules || {})) list.push({ kind: 'merchant', match, category, flow: ruleFlow(category) });
  for (const [match, category] of Object.entries(ledger.rules || {})) list.push({ kind: 'keyword', match, category, flow: ruleFlow(category) });
  return list;
}

/** How many entries a rule matches today (same matching as the classifier). */
export function ruleMatchCount(rule, rows) {
  const classifier = store.classifier;
  if (!classifier) return 0;
  const match = classifier.norm(rule.match);
  if (!match) return 0;
  return rows.filter(txn => (rule.kind === 'merchant' ? classifier.norm(txn.merchant) === match : classifier.recordText(txn).includes(match))).length;
}

/** The category an entry's stored label is shown as (legacy and saved mappings applied). */
export function effectiveLabel(label, flow) {
  if (!store.config) return label;
  try { return migration().resolve({ label, flow }, store.config, store.ledger?.categories || []).effectiveCategory || label; } catch { return label; }
}

/** Old categories that still need a mapping (classic renderCofferCategories). */
export function pendingMappings() {
  if (!store.ledger || !store.config) return [];
  return coffer().pendingCategoryMappings(migration().audit(store.ledger, store.config));
}

// ---------------------------------------------------------------- classifier text

const REASONS = {
  你已手动确认: 'moneyB.reason.youConfirmed',
  批量确认: 'moneyB.reason.batch',
  你确认的商铺规则: 'moneyB.reason.merchantRule',
  你确认的关键词规则: 'moneyB.reason.keywordRule',
  无关键词: 'moneyB.reason.noKeyword',
  商户规则: 'moneyB.reason.shopRule',
  商户覆盖规则: 'moneyB.reason.shopRule',
  根据原账单分类推测: 'moneyB.reason.statement',
  '已读取 bill-classifier 的统一分类': 'moneyB.reason.statementRead',
  '匹配的分类已隐藏，请核对': 'moneyB.reason.hiddenCategory',
  '退款待关联原消费，不计为普通收入': 'moneyB.reason.refundUnmatched',
  已关联原消费的退款: 'moneyB.reason.refundLinked',
  请核对导入分类: 'moneyB.reason.checkImport',
  账户内划转: 'moneyB.reason.transfer',
};

/** The classifier stores its reasons in Chinese; show them in the reader's language. */
export function reasonText(reason) {
  let text = String(reason || '').trim();
  if (!text) return t('moneyB.reason.checkImport');
  let recheck = false;
  if (text.endsWith('（请核对）')) { recheck = true; text = text.slice(0, -5); }
  let out;
  if (REASONS[text]) out = t(REASONS[text]);
  else if (text.startsWith('匹配关键词：')) out = t('moneyB.reason.keywords', { words: text.slice(6) });
  else if (text.startsWith('宠物优先关键词：')) out = t('moneyB.reason.pet', { words: text.slice(8) });
  else if (text.startsWith('保留转账业务语义')) out = t('moneyB.reason.transfer');
  else out = /[㐀-鿿]/.test(text) && !document.documentElement.lang.startsWith('zh') ? t('moneyB.reason.unknown') : text;
  return recheck ? t('moneyB.reason.recheck', { reason: out }) : out;
}

export function confidenceChip(value) {
  const ratio = Math.max(0, Math.min(1, Number(value) || 0));
  const level = ratio >= 0.9 ? 'high' : ratio >= 0.6 ? 'mid' : 'low';
  return html`<span class="hz-conf hz-conf--${level}"><span class="hz-conf__bars" aria-hidden="true"><i></i><i></i><i></i></span>${t(`moneyB.confidence.${level}`, { percent: formatPercent(ratio) })}</span>`;
}

// ---------------------------------------------------------------- money totals

/** Converted absolute amount of an entry in the home currency (null = no rate). */
export const homeAmount = txn => convert(Math.abs(Number(txn.amount) || 0), txn.currency || 'CNY');

/** Currencies in rows that cannot be converted to the home currency. */
export function missingRates(rows) {
  const missing = new Set();
  for (const txn of rows) if (homeAmount(txn) === null) missing.add(txn.currency);
  return [...missing];
}

export const flowOf = txn => L().flowOf(txn);

// ---------------------------------------------------------------- writes

/**
 * Run one revision-locked commit with the button disabled. Shows a toast on
 * success; on failure returns the message (inline) or toasts it.
 */
export async function runCommit(button, mutate, okMessage, { inline = null } = {}) {
  const label = button?.innerHTML;
  if (button) { button.disabled = true; button.textContent = t('moneyB.saving'); }
  const result = await store.commit(mutate);
  if (button?.isConnected) { button.disabled = false; button.innerHTML = label; }
  if (result.ok) { if (okMessage) toast(typeof okMessage === 'function' ? okMessage() : okMessage); return result; }
  const message = commitErrorMessage(result.error) || t('error.saveFailed');
  if (inline) inline(message); else toast(message, { kind: 'warn' });
  return result;
}

/** Inline form error paragraph (role=alert). */
export function showFormError(root, message) {
  const box = root.querySelector('[data-form-error]');
  if (!box) return;
  box.textContent = message || '';
  box.hidden = !message;
}

/** CSV cell: quoted, and text that a spreadsheet would run as a formula is neutralised. */
export function csvCell(value, { text = true } = {}) {
  let out = String(value ?? '');
  if (text && /^[=+\-@\t\r]/.test(out)) out = `'${out}`;
  return /[",\n\r]/.test(out) ? `"${out.replace(/"/g, '""')}"` : out;
}
