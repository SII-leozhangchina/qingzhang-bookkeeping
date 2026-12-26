// dist/qz/app/pages/money/_entry-assist.js — Pure helpers for faster entry logging:
// merchant autocomplete, learned category/account auto-defaults, reusable templates,
// and recurring bill due detection. Zero DOM access so Node unit tests import it directly.

import { normalizeRecurring, recurringStatuses } from './_schedule.js';
export { normalizeRecurring };

const UNNAMED = '未命名交易';

export function normMerchantKey(value) {
  return String(value ?? '').replace(/\u3000/g, ' ').trim().replace(/^`+/, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

const isUsableMerchant = name => {
  const clean = String(name || '').trim();
  return Boolean(clean && clean !== UNNAMED);
};

function pickMostFrequent(statsMap) {
  let bestKey = '';
  let bestCount = 0;
  let bestDate = '';
  for (const [key, stat] of statsMap.entries()) {
    if (!key) continue;
    if (stat.count > bestCount || (stat.count === bestCount && stat.lastDate > bestDate)) {
      bestKey = key;
      bestCount = stat.count;
      bestDate = stat.lastDate;
    }
  }
  return bestKey;
}

function buildMerchantIndex(transactions = [], flow = 'expense', accounts = []) {
  const activeAccounts = new Map(accounts.filter(a => a && !a.hidden && !a.qzSandbox).map(a => [a.id, a]));
  const index = new Map();
  for (const txn of transactions) {
    if (!txn || txn.qzSandbox) continue;
    if (flow && txn.flow !== flow) continue;
    if (!isUsableMerchant(txn.merchant)) continue;
    const key = normMerchantKey(txn.merchant);
    if (!key) continue;
    let bucket = index.get(key);
    if (!bucket) {
      bucket = {
        key,
        merchant: txn.merchant.trim(),
        flow: txn.flow,
        count: 0,
        lastDate: '',
        lastTime: '',
        lastAmount: 0,
        lastCurrency: txn.currency || 'CNY',
        categories: new Map(),
        accounts: new Map(),
      };
      index.set(key, bucket);
    }
    bucket.count += 1;
    const date = String(txn.date || '');
    const time = String(txn.time || date);
    if (time >= bucket.lastTime) {
      bucket.merchant = txn.merchant.trim();
      bucket.lastDate = date;
      bucket.lastTime = time;
      bucket.lastAmount = Math.abs(Number(txn.amount) || 0);
      bucket.lastCurrency = txn.currency || bucket.lastCurrency;
    }
    if (txn.category) {
      const prev = bucket.categories.get(txn.category) || { count: 0, lastDate: '' };
      bucket.categories.set(txn.category, { count: prev.count + 1, lastDate: date > prev.lastDate ? date : prev.lastDate });
    }
    if (txn.accountId && activeAccounts.has(txn.accountId)) {
      const prev = bucket.accounts.get(txn.accountId) || { count: 0, lastDate: '' };
      bucket.accounts.set(txn.accountId, { count: prev.count + 1, lastDate: date > prev.lastDate ? date : prev.lastDate });
    }
  }
  return { index, activeAccounts };
}

/**
 * Autocomplete suggestions from the user's ledger history for the active flow.
 * Prefix matches rank ahead of substring matches, then frequency and recency.
 */
export function merchantSuggestions({ transactions = [], query = '', flow = 'expense', accounts = [], limit = 6 } = {}) {
  if (!['expense', 'income'].includes(flow)) return [];
  const needle = normMerchantKey(query);
  const { index, activeAccounts } = buildMerchantIndex(transactions, flow, accounts);
  const items = [];
  for (const bucket of index.values()) {
    if (needle && !bucket.key.includes(needle)) continue;
    const prefix = needle ? (bucket.key.startsWith(needle) ? 1 : 0) : 0;
    const exact = needle ? (bucket.key === needle ? 1 : 0) : 0;
    const category = pickMostFrequent(bucket.categories);
    const accountId = pickMostFrequent(bucket.accounts);
    const account = accountId ? activeAccounts.get(accountId) : null;
    items.push({
      merchant: bucket.merchant,
      count: bucket.count,
      lastDate: bucket.lastDate,
      category,
      accountId,
      accountName: account?.name || '',
      currency: account?.currency || bucket.lastCurrency,
      typicalAmount: bucket.lastAmount,
      _exact: exact,
      _prefix: prefix,
    });
  }
  items.sort((a, b) =>
    (b._exact - a._exact)
    || (b._prefix - a._prefix)
    || (b.count - a.count)
    || b.lastDate.localeCompare(a.lastDate)
    || a.merchant.localeCompare(b.merchant));
  return items.slice(0, limit).map(({ _exact, _prefix, ...rest }) => rest);
}

/**
 * Predict category + usual account for a typed merchant using:
 *   1. User exact merchant rules (exactRules)
 *   2. User transaction history for the exact normalized merchant
 *   3. Built-in/user classifier rules (only when confident & non-fallback)
 */
export function suggestDefaultsForMerchant({
  merchant = '',
  flow = 'expense',
  transactions = [],
  accounts = [],
  categories = [],
  classifier = null,
  rules = {},
  exactRules = {},
  fallbackByFlow = {},
} = {}) {
  if (!['expense', 'income'].includes(flow)) return null;
  if (!isUsableMerchant(merchant)) return null;
  const key = normMerchantKey(merchant);
  if (!key) return null;

  const allowedCategories = new Set(categories.filter(c => c && c.flow === flow && !c.hidden).map(c => c.label));
  const fallback = fallbackByFlow?.[flow] || (flow === 'income' ? '其他收入' : '其他支出');
  const { index, activeAccounts } = buildMerchantIndex(transactions, flow, accounts);
  const history = index.get(key) || null;

  let category = '';
  let source = null;

  // 1. User exact rule
  for (const [ruleName, ruleCategory] of Object.entries(exactRules || {})) {
    if (normMerchantKey(ruleName) === key && allowedCategories.has(ruleCategory)) {
      category = ruleCategory;
      source = 'rule';
      break;
    }
  }

  // 2. Exact merchant history
  if (!category && history) {
    const picked = pickMostFrequent(history.categories);
    if (picked && allowedCategories.has(picked)) {
      category = picked;
      source = 'history';
    }
  }

  // 3. Classifier (only confident, non-review, non-fallback matches)
  if (!category && classifier && typeof classifier.classify === 'function') {
    try {
      const res = classifier.classify({ merchant: merchant.trim(), direction: flow, amount: flow === 'income' ? 1 : -1 }, rules || {}, exactRules || {});
      if (res && !res.needsReview && res.flow === flow && Number(res.confidence) >= 0.75 && res.category && res.category !== fallback && allowedCategories.has(res.category)) {
        category = res.category;
        source = res.userRule ? 'rule' : 'classifier';
      }
    } catch { /* ignore classifier errors */ }
  }

  // Usual account from exact merchant history
  let accountId = '';
  let currency = '';
  if (history) {
    const pickedAccount = pickMostFrequent(history.accounts);
    if (pickedAccount && activeAccounts.has(pickedAccount)) {
      accountId = pickedAccount;
      currency = activeAccounts.get(pickedAccount).currency || '';
      if (!source) source = 'history';
    }
  }

  if (!category && !accountId) return null;
  return { category, accountId, currency, source };
}

// ---------------------------------------------------------------- templates & recurring bills

/**
 * Build a classic-compatible template record for ledger.templates.
 * Optional `recurring` metadata is ignored by older readers and preserved in backups.
 */
export function buildTemplateFromEntry(entry, { id, name = '', recurring = null } = {}) {
  const cleanName = String(name || entry.merchant || entry.category || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Template';
  const schedule = normalizeRecurring(recurring, entry.date);
  const storedEntry = {
    flow: entry.flow,
    amount: Number(entry.amount) || 0,
    currency: entry.currency || 'CNY',
    category: entry.category || '',
    parent: entry.parent || '',
    merchant: String(entry.merchant || '').trim().slice(0, 100),
    accountId: entry.accountId || '',
    account: entry.account || '',
    targetAccountId: entry.targetAccountId || '',
    targetAccount: entry.targetAccount || '',
    targetAmount: Number(entry.targetAmount) || 0,
    targetCurrency: entry.targetCurrency || entry.currency || 'CNY',
    tags: Array.isArray(entry.tags) ? [...entry.tags] : [],
    note: String(entry.note || ''),
    source: '手动',
  };
  return {
    id,
    name: cleanName,
    ...(schedule ? { recurring: schedule } : {}),
    entry: storedEntry,
  };
}

export function recurringStatus(template, transactions = [], todayStr = '') {
  return recurringStatuses([template], transactions, todayStr).get(template?.id) || null;
}

/** Partition templates into recurring items due right now vs. all other quick templates. */
export function summarizeTemplates(templates = [], transactions = [], todayStr = '') {
  const statuses = recurringStatuses(templates, transactions, todayStr);
  const due = [];
  const others = [];
  for (const template of templates) {
    if (!template || !template.id || !template.entry) continue;
    const status = statuses.get(template.id) || null;
    const wrapped = { template, status };
    if (status?.due) due.push(wrapped);
    else others.push(wrapped);
  }
  due.sort((a, b) => Number(b.status.overdue) - Number(a.status.overdue) || a.status.dueDate.localeCompare(b.status.dueDate));
  return { due, others };
}

/** Convert a saved template into an add-entry draft for today. */
export function templateToDraft(template, { accounts = [], todayStr = '', clock = '12:00', homeCurrency = 'CNY', formatRaw } = {}) {
  const e = template?.entry || {};
  const activeAccounts = accounts.filter(a => a && !a.hidden && !a.qzSandbox);
  const findAcc = id => activeAccounts.find(a => a.id === id) || null;
  const flow = ['expense', 'income', 'transfer', 'balance'].includes(e.flow) ? e.flow : 'expense';
  const account = findAcc(e.accountId) || (['transfer', 'balance'].includes(flow) ? activeAccounts[0] || null : null);
  const target = flow === 'transfer' ? findAcc(e.targetAccountId) : null;
  const currency = account?.currency || e.currency || homeCurrency;
  const absAmount = Math.abs(Number(e.amount) || 0);
  const fmt = typeof formatRaw === 'function' ? formatRaw : (val => (val > 0 ? String(val) : ''));
  const targetAbs = Math.abs(Number(e.targetAmount) || 0);
  return {
    previous: null,
    templateId: template?.id || '',
    flow,
    currency,
    raw: absAmount > 0 ? fmt(absAmount, currency) : '',
    category: e.category || '',
    accountId: account?.id || '',
    targetAccountId: target?.id || '',
    targetRaw: flow === 'transfer' && target && account && target.currency !== account.currency && targetAbs > 0 ? fmt(targetAbs, target.currency) : '',
    direction: Number(e.amount) < 0 ? 'down' : 'up',
    date: todayStr,
    clock,
    merchant: String(e.merchant || '').slice(0, 100),
    note: String(e.note || '').slice(0, 2000),
    tags: Array.isArray(e.tags) ? e.tags.join(', ') : '',
    manualCategory: Boolean(e.category),
    manualAccount: Boolean(account),
  };
}
