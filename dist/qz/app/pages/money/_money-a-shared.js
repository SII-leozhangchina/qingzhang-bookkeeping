// Helpers used only by the money-a pages (activity, entry, add-entry, scan, search, simple home).
// No strings here: callers translate. Business rules stay in window.QingZhangLedger (L())
// and window.QingZhangCofferLocal (keypad and amount checks).

import { store } from '../../store.js';
import { L, accounts } from '../../money.js';
import { ensureStylesheet } from '../../ui.js';

export const loadMoneyStyles = () => ensureStylesheet('/qz/app/pages/money/money-a.css');

export const coffer = () => window.QingZhangCofferLocal;

export const COMMON_CURRENCIES = Object.freeze(['CNY', 'USD', 'EUR', 'GBP', 'HKD', 'JPY', 'SGD', 'AUD', 'CAD', 'KRW', 'IDR']);

/** Currencies of the user's accounts first, then the common list (3-letter codes only). */
export function currencyList(extra = []) {
  const codes = [...accounts({ includeHidden: true }).map(account => account.currency), ...extra, ...COMMON_CURRENCIES];
  return [...new Set(codes.filter(code => /^[A-Z]{3}$/.test(String(code))))];
}

/** Classifier categories for one flow (expense | income | transfer). */
export const categoriesFor = (flow, { includeHidden = false } = {}) => (store.viewCategories || []).filter(category => category.flow === flow && (includeHidden || !category.hidden));

/** Categories of a flow grouped by parent, in classifier order: [{ parent, items }]. */
export function categoryGroups(flow, { includeHidden = false } = {}) {
  const groups = new Map();
  for (const category of categoriesFor(flow, { includeHidden })) {
    const parent = category.parent || category.label;
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push(category);
  }
  return [...groups].map(([parent, items]) => ({ parent, items }));
}

/**
 * Parent (一级分类) for an entry after its category changed: the ledger's own categories first,
 * then the classifier's view, so a stale parent from the old category is never kept.
 */
export function parentFor(txn, ledgerCategories = []) {
  const bare = { ...txn };
  delete bare.parent;
  return L().parentOf(bare, [...ledgerCategories, ...(store.viewCategories || [])]);
}

/** "a, b，c" → ['a', 'b', 'c'] (same split as the classic editor). */
export const splitTags = text => [...new Set(String(text || '').split(/[,，]/).map(tag => tag.trim()).filter(Boolean))];

/** Merchant key used by exactRules (the classifier's own normaliser). */
export const normMerchant = name => (store.classifier?.norm ? store.classifier.norm(name) : String(name || '').trim().toLowerCase());

/**
 * Why an amount typed on the keypad is not valid, as a code the page translates:
 * null | { code: 'amount' } | { code: 'noDecimals' } | { code: 'decimals', digits } | { code: 'range' }.
 * The rule itself is QingZhangCofferLocal.validateAmount (shared with the classic app).
 */
export function amountProblem(raw, currency) {
  const C = coffer();
  if (!C.validateAmount(raw, currency)) return null;
  const text = String(raw ?? '');
  if (!/^\d+(?:\.\d*)?$/.test(text) || !Number(text)) return { code: 'amount' };
  const digits = C.amountDigits(currency);
  if (digits === 0 && text.includes('.')) return { code: 'noDecimals' };
  if ((text.split('.')[1] || '').length > digits) return { code: 'decimals', digits };
  return { code: 'range' };
}

/** The import batch an entry arrived in, or null. */
export function importBatchOf(id) {
  return (store.ledger?.importBatches || []).find(batch => (batch.transactionIds || []).includes(id)) || null;
}

/** Group name from a `group:<name>` tag, or ''. */
export const groupTagOf = txn => (txn?.tags || []).find(tag => tag.startsWith('group:'))?.slice(6) || '';

/** Entries matching free text: merchant, note, category (stored and shown), tags, account, amount. */
export function matchesText(txn, query, { label = value => value } = {}) {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return true;
  const text = [txn.merchant, txn.note, txn.category, label(txn.category), txn.account, txn.targetAccount, ...(txn.tags || [])].join(' ').toLowerCase();
  if (text.includes(needle)) return true;
  const number = needle.replace(/[,，\s¥$€£]/g, '');
  if (/^\d+(?:\.\d+)?$/.test(number)) {
    const value = Math.abs(Number(txn.amount) || 0);
    return value.toFixed(2).includes(number) || value === Number(number);
  }
  return false;
}

// ---------------------------------------------------------------- CSV

// File format shared with the classic ledger: compat-legacy exportCSV writes these columns and
// its CSV importer reads the same header names and status words back. They are stored data,
// not interface text, so they stay exactly as the classic app writes them.
const CSV_HEADERS = Object.freeze(['清账ID', '日期', '时间', '商户', '金额', '币种', '一级分类', '二级分类', '收支类型', '账户', '目标账户', '转入金额', '目标币种', '标签', '来源', '状态', '备注', '原始交易号']);
const CSV_STATUS = Object.freeze({ confirmed: '已确认', pending: '待确认' });

/** Same escaping as the classic csvCell (formula-looking text gets a leading quote). */
export function csvCell(value) {
  let text = String(value ?? '');
  if (typeof value !== 'number' && /^[=+@\-\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** CSV text (with BOM) for rows, same columns and order as the classic export. */
export function entriesCsv(rows) {
  const categories = store.ledger?.categories || [];
  const lines = [CSV_HEADERS, ...L().sort(rows).map(txn => [
    txn.id, txn.date, txn.time, txn.merchant, txn.amount, txn.currency, L().parentOf(txn, categories), txn.category, txn.flow,
    txn.account, txn.targetAccount, txn.flow === 'transfer' ? txn.targetAmount : '', txn.flow === 'transfer' ? txn.targetCurrency : '',
    (txn.tags || []).join(','), txn.source, txn.confirmed ? CSV_STATUS.confirmed : CSV_STATUS.pending, txn.note, txn.externalId || '',
  ])];
  return `﻿${lines.map(row => row.map(csvCell).join(',')).join('\r\n')}`;
}
