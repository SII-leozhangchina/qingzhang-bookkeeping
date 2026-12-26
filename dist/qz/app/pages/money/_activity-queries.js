// dist/qz/app/pages/money/_activity-queries.js — Pure helpers for saved Activity
// filter views (classic-compatible ledger.queries) and entry duplication prefill.
// Zero DOM access so Node unit tests import it directly.

const UNNAMED = '未命名交易';
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_FLOWS = ['all', 'income', 'expense', 'transfer', 'shared', 'agent'];
const VALID_PERIODS = ['all', '14d', 'month', 'lastMonth', '3m', 'year', 'custom'];
const VALID_STATUSES = ['all', 'pending', 'confirmed'];

export const MAX_QUERIES = 50;

/**
 * Normalize a saved query record from ledger.queries (either Horizon or classic app.js shape)
 * into clean Activity filter values. Returns null when the record is unusable.
 */
export function normalizeSavedQuery(record) {
  if (!record || typeof record !== 'object') return null;
  const id = String(record.id || '').trim();
  const name = String(record.name || '').trim();
  if (!id || !name) return null;
  const f = record.filters && typeof record.filters === 'object' ? record.filters : {};
  const q = String(f.q ?? f.search ?? '').trim();
  const flow = VALID_FLOWS.includes(f.flow) ? f.flow : 'all';
  const from = ISO_DATE.test(String(f.from || '')) ? String(f.from) : '';
  const to = ISO_DATE.test(String(f.to || '')) ? String(f.to) : '';
  const period = VALID_PERIODS.includes(f.period) ? f.period : (from || to ? 'custom' : 'all');
  const rawAccount = String(f.account || '').trim();
  const account = rawAccount && rawAccount !== 'all' ? rawAccount : '';
  const rawCategory = String(f.category || '').trim();
  const category = rawCategory && rawCategory !== 'all' ? rawCategory : '';
  const status = VALID_STATUSES.includes(f.status) ? f.status : 'all';
  return {
    id,
    name,
    view: { q, flow, period, from: period === 'custom' ? from : '', to: period === 'custom' ? to : '', account, category, status },
  };
}

/**
 * Build a classic-compatible saved query object for ledger.queries.
 * Stores both Horizon keys (q, period) and classic keys (search, from/to, 'all' sentinels).
 */
export function buildSavedQuery({ id, name, view = {} } = {}) {
  const cleanName = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!cleanName) throw new Error('Query name is required.');
  const flow = VALID_FLOWS.includes(view.flow) ? view.flow : 'all';
  const period = VALID_PERIODS.includes(view.period) ? view.period : 'all';
  const from = period === 'custom' && ISO_DATE.test(String(view.from || '')) ? String(view.from) : '';
  const to = period === 'custom' && ISO_DATE.test(String(view.to || '')) ? String(view.to) : '';
  const q = String(view.q || '').trim();
  const account = String(view.account || '').trim();
  const category = String(view.category || '').trim();
  const status = VALID_STATUSES.includes(view.status) ? view.status : 'all';
  return {
    id: String(id || ''),
    name: cleanName,
    filters: {
      search: q,
      q,
      flow,
      period,
      from,
      to,
      account: account || 'all',
      category: category || 'all',
      status,
    },
  };
}

/** True when the active Activity view matches a normalized saved query. */
export function viewMatchesSavedQuery(view = {}, saved) {
  const normalized = saved?.view ? saved : normalizeSavedQuery(saved);
  if (!normalized) return false;
  const target = normalized.view;
  const from = view.period === 'custom' ? String(view.from || '') : '';
  const to = view.period === 'custom' ? String(view.to || '') : '';
  return String(view.q || '').trim() === target.q
    && (view.flow || 'all') === target.flow
    && (view.period || 'all') === target.period
    && from === target.from
    && to === target.to
    && String(view.account || '') === target.account
    && String(view.category || '') === target.category
    && (view.status || 'all') === target.status;
}

/**
 * Build /app/new prefill state to duplicate an existing transaction for today.
 * Strips group:* sharing tags so a duplicated entry starts private.
 */
export function duplicatePrefillFromEntry(txn, { todayStr = '' } = {}) {
  if (!txn || typeof txn !== 'object') return null;
  const flow = ['expense', 'income', 'transfer', 'balance'].includes(txn.flow) ? txn.flow : 'expense';
  const absAmount = Math.abs(Number(txn.amount) || 0);
  const targetAbs = Math.abs(Number(txn.targetAmount) || 0);
  const merchant = txn.merchant === UNNAMED ? '' : String(txn.merchant || '').slice(0, 100);
  const tags = Array.isArray(txn.tags)
    ? txn.tags.filter(tag => tag && !String(tag).startsWith('group:')).join(', ').slice(0, 200)
    : '';
  return {
    flow,
    amount: absAmount > 0 ? String(absAmount) : '',
    merchant,
    category: flow === 'balance' ? '' : String(txn.category || ''),
    account: txn.accountId || txn.account || '',
    targetAccount: flow === 'transfer' ? (txn.targetAccountId || txn.targetAccount || '') : '',
    targetAmount: flow === 'transfer' && targetAbs > 0 ? String(targetAbs) : '',
    direction: Number(txn.amount) < 0 ? 'down' : 'up',
    date: ISO_DATE.test(todayStr) ? todayStr : '',
    tags,
    note: String(txn.note || '').slice(0, 2000),
  };
}
