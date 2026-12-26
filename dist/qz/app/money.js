// dist/qz/app/money.js — read-only selectors over the books, shared by pages.
// Business rules come from window.QingZhangLedger (dist/shared/ledger-rules.cjs);
// this file only shapes them for display. No writes here: use store.commit().

import { store } from './store.js';
import { t, lang, formatDate, formatMoney, formatTime } from '../shared/i18n.js';
import { CATEGORY_EN, KIND_KEY, SOURCE_KEY } from '../shared/categories.i18n.js';
import { html, icon, amount, scope } from './ui.js';

export const L = () => window.QingZhangLedger;
export const today = () => L().today();
export const MINUS = '−';

// ---------------------------------------------------------------- labels

/** Category display name: built-ins in English for English readers; custom ones as written. */
export function categoryLabel(label) {
  if (!label) return t('money.uncategorised');
  return lang() === 'en' ? (CATEGORY_EN[label] || label) : label;
}
export const kindLabel = kind => (KIND_KEY[kind] ? t(KIND_KEY[kind]) : (kind || t('kind.other')));
export const sourceLabel = source => (SOURCE_KEY[source] ? t(SOURCE_KEY[source]) : (source || ''));
export const flowLabel = flow => t(`flow.${['expense', 'income', 'transfer', 'balance'].includes(flow) ? flow : 'expense'}`);

const CATEGORY_ICONS = [
  ['餐饮', 'utensils'], ['购物', 'shopping-bag'], ['交通出行', 'car'], ['居家账单', 'zap'], ['娱乐休闲', 'ticket'],
  ['医疗个护', 'heart-pulse'], ['人情往来', 'gift'], ['教育学习', 'graduation-cap'], ['宠物', 'heart'], ['其他支出', 'receipt-text'],
  ['工资劳务', 'banknote'], ['投资租金', 'trending-up'], ['礼金补助', 'hand-coins'], ['二手转卖', 'store'], ['其他收入', 'wallet'],
  ['食品', 'shopping-cart'], ['饮料', 'coffee'], ['水果零食', 'shopping-cart'], ['衣服', 'shirt'], ['家居用品', 'house'], ['电子产品', 'smartphone'],
  ['公共交通', 'bus'], ['打车租车', 'car'], ['火车票', 'train-front'], ['飞机票', 'plane'], ['私家车费用', 'fuel'],
  ['水电煤气', 'zap'], ['上网费', 'wifi'], ['电话费', 'phone'], ['快递费', 'send'], ['租金贷款', 'house'],
  ['电影演出', 'ticket'], ['运动健身', 'dumbbell'], ['旅游度假', 'plane'], ['聚会支出', 'party-popper'],
  ['检查治疗', 'heart-pulse'], ['药品', 'heart-pulse'], ['礼物', 'gift'], ['捐赠', 'heart-handshake'], ['培训课程', 'graduation-cap'],
  ['书报杂志', 'book-open'], ['利息收入', 'percent'], ['投资收入', 'trending-up'], ['租金收入', 'house'], ['工资收入', 'banknote'], ['奖金收入', 'coins'],
  ['信用卡还款', 'credit-card'], ['银行转账', 'landmark'], ['存款取款', 'landmark'], ['其他转账', 'arrow-left-right'], ['还款', 'credit-card'],
  ['借入', 'download'], ['借出', 'send'], ['报销', 'undo-2'], ['收债', 'hand-coins'], ['垫付支出', 'send'], ['退款', 'undo-2'], ['余额调整', 'scale'],
  ['交通', 'bus'], ['工资', 'banknote'], ['住房', 'house'], ['旅行', 'plane'],
];
const FALLBACK_ICON = { expense: 'receipt', income: 'arrow-down-left', transfer: 'arrow-left-right', balance: 'scale' };
export function categoryIcon(label, flow) {
  const text = String(label || '');
  for (const [word, name] of CATEGORY_ICONS) if (text.includes(word)) return name;
  return FALLBACK_ICON[flow] || 'receipt';
}
/** hz-cat modifier for a transaction's flow (money in, transfers, agent). */
export function categoryClass(txn) {
  if (txn?.tags?.includes('agent')) return 'hz-cat--agent';
  const flow = L().flowOf(txn);
  if (flow === 'income') return 'hz-cat--in';
  if (flow === 'transfer' || flow === 'balance') return 'hz-cat--tide';
  return '';
}

// ---------------------------------------------------------------- settings

export const homeCurrency = () => store.qz?.profile?.homeCurrency || 'CNY';
export const agentName = () => store.qz?.agent?.name || t('agent.defaultName');
export const preferredName = user => store.qz?.profile?.preferredName || store.qz?.profile?.displayName || user?.name || '';

/** Approximate conversion through the qz.fx table (units per 1 USD). null when unknown. */
export function convert(value, from, to = homeCurrency()) {
  if (from === to) return Number(value) || 0;
  const rates = store.qz?.fx?.rates || {};
  const fromRate = rates[from];
  const toRate = rates[to];
  if (!fromRate || !toRate) return null;
  return (Number(value) || 0) / fromRate * toRate;
}

// ---------------------------------------------------------------- data

export const transactions = () => store.ledger?.transactions || [];
export const accounts = ({ includeHidden = false } = {}) => (store.ledger?.accounts || []).filter(account => includeHidden || !account.hidden);
export const sorted = rows => L().sort(rows, 'date-desc');
export const txnById = id => transactions().find(txn => txn.id === id) || null;

/** Accounts with their current balance (opening balance + entries through today or the selected day). */
export function accountBalances({ includeHidden = false, asOf } = {}) {
  const all = store.ledger?.accounts || [];
  const list = L().balances(all, transactions(), asOf ?? today());
  return includeHidden ? list : list.filter(account => !account.hidden);
}

/** Sum of balances in the home currency (others converted, approx). */
export function totalBalance({ asOf } = {}) {
  let total = 0;
  let approximate = false;
  for (const account of accountBalances({ asOf })) {
    const value = convert(account.balance, account.currency);
    if (value === null) continue;
    if (account.currency !== homeCurrency()) approximate = true;
    total += value;
  }
  return { total: Math.round(total * 100) / 100, approximate, currency: homeCurrency() };
}

/** True when total balance is negative solely because active accounts still have 0 opening balance and no balance adjustments. */
export function needsOpeningBalance(total = totalBalance().total) {
  if (!(total < 0)) return false;
  const active = accounts();
  if (!active.length || active.some(account => Number(account.openingBalance) !== 0)) return false;
  return !transactions().some(txn => L().flowOf(txn) === 'balance');
}

export function monthRange(anchor = today()) {
  const [year, month] = anchor.split('-').map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${anchor.slice(0, 7)}-01`, to: `${anchor.slice(0, 7)}-${String(last).padStart(2, '0')}` };
}
export function previousMonth(anchor = today()) {
  const [year, month] = anchor.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 2, 1));
  return date.toISOString().slice(0, 10);
}
export const inRange = (rows, { from, to }) => rows.filter(txn => (!from || txn.date >= from) && (!to || txn.date <= to));

/** Money in / out / net for rows, converted to the home currency. */
export function totals(rows) {
  let moneyIn = 0;
  let moneyOut = 0;
  for (const txn of rows) {
    const flow = L().flowOf(txn);
    if (flow !== 'income' && flow !== 'expense') continue;
    const value = convert(Math.abs(txn.amount), txn.currency);
    if (value === null) continue;
    if (flow === 'income') moneyIn += value; else moneyOut += value;
  }
  const round = value => Math.round(value * 100) / 100;
  return { in: round(moneyIn), out: round(moneyOut), net: round(moneyIn - moneyOut), currency: homeCurrency() };
}

/** Spending by category label for rows (home currency), largest first. */
export function spendByCategory(rows, flow = 'expense') {
  const groups = new Map();
  for (const txn of rows) {
    if (L().flowOf(txn) !== flow) continue;
    const value = convert(Math.abs(txn.amount), txn.currency);
    if (value === null) continue;
    const key = txn.category || '';
    const group = groups.get(key) || { label: key, amount: 0, count: 0 };
    group.amount += value;
    group.count += 1;
    groups.set(key, group);
  }
  return [...groups.values()].map(group => ({ ...group, amount: Math.round(group.amount * 100) / 100 })).sort((a, b) => b.amount - a.amount);
}

/** Entries the classifier was unsure about (the review queue). */
export const needsReview = () => transactions().filter(txn => txn.confirmed === false);

/** Budget plan for a category key "flow|label" (0 when none). */
export const budgetFor = key => Number(store.qz?.budgets?.categories?.[key]) || 0;

// ---------------------------------------------------------------- rendering

/** "Today" / "Yesterday" / "Sunday, 1 November". */
export function dayLabel(date) {
  const now = today();
  if (date === now) return t('date.today');
  if (date === L().dayOffset(now, -1)) return t('date.yesterday');
  return formatDate(date, date.slice(0, 4) === now.slice(0, 4) ? 'weekday' : 'full');
}

/** One activity row (hz-txn) linking to the entry details page. */
export function txnRow(txn, { href = `/app/money/entry/${encodeURIComponent(txn.id)}`, showDate = false, recent = false } = {}) {
  const flow = L().flowOf(txn);
  const value = flow === 'transfer' ? -Math.abs(txn.amount) : txn.amount;
  const meta = [categoryLabel(txn.category), txn.account ? txn.account : ''].filter(Boolean).join(recent ? ' · ' : ', ');
  const relative = recent && (txn.date === today() || txn.date === L().dayOffset(today(), -1));
  const date = relative ? dayLabel(txn.date) : (recent || showDate) ? formatDate(txn.date, 'short') : '';
  const agentPaid = txn.tags?.includes('agent');
  const group = txn.tags?.find(tag => tag.startsWith('group:'));
  return html`<a class="hz-txn" href="${href}" data-link>
    <span class="hz-cat ${categoryClass(txn)}">${icon(categoryIcon(txn.category, flow))}</span>
    <span class="hz-txn__main"><span class="hz-txn__title" title="${txn.merchant}">${txn.merchant}</span><span class="hz-txn__meta">${recent ? html`<span>${date}</span>` : showDate ? `${date} · ` : ''}${meta}${agentPaid ? scope('agent', t('scope.agent', { name: agentName() })) : ''}${group ? scope('shared', group.slice(6)) : ''}${txn.confirmed === false ? html`<span class="hz-status hz-status--pending">${icon('clock')}${t('status.needsReview')}</span>` : ''}</span></span>
    <span class="hz-txn__end">${amount(value, txn.currency, { flow })}${txn.time && !showDate ? html`<span class="hz-txn__sub">${formatTime(txn.time)}</span>` : ''}</span>
  </a>`;
}

/** Day-grouped activity list with day totals (hz-dayhead + hz-txns). */
export function dayGroups(rows, { limit = Infinity } = {}) {
  const groups = [];
  for (const txn of sorted(rows).slice(0, limit)) {
    let group = groups.at(-1);
    if (!group || group.date !== txn.date) { group = { date: txn.date, rows: [] }; groups.push(group); }
    group.rows.push(txn);
  }
  return groups.map(group => {
    const net = totals(group.rows).net;
    return html`<div class="hz-dayhead"><span>${dayLabel(group.date)}</span><span>${formatMoney(net, homeCurrency(), { sign: true })}</span></div>
      <div class="hz-txns">${group.rows.map(txn => txnRow(txn))}</div>`;
  });
}
