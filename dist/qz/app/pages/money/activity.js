// Activity — design: canvas/Transactions.dc.html (+ M-Transactions).
// Search, chips (money in / out, transfers, shared, paid by the agent), dates, account and category
// filters, the design's entry table (a plain list on phones) or the classic month calendar, bulk
// category / tags / delete (store.commit) and CSV export of what is shown. 60 rows at a time.
// The URL carries the filters (?q= &flow= &period= &from= &to= &account= &category= &view=calendar),
// so a filtered view can be linked, reloaded and reached with Back.

import { amountsHidden } from '../../../shared/prefs.js';
import { t, HIDDEN_AMOUNT, register, formatDate, formatMoney, formatNumber, MINUS } from '../../../shared/i18n.js';
import { FEATURES } from '../../../shared/features.js';
import { html, raw, icon, amount, on, toast, download, confirmDialog, promptDialog, openDialog, announce } from '../../ui.js';
import { store, commitErrorMessage } from '../../store.js';
import { newId } from '../../model.js';
import {
  L, today, transactions, accounts, totals, homeCurrency, monthRange, previousMonth, txnRow,
  categoryLabel, categoryIcon, categoryClass, flowLabel, dayLabel, agentName,
} from '../../money.js';
import { syncNewEntryLinks } from '../../layout.js';
import { moneyTabs } from './tabs.js';
import { loadMoneyStyles, categoryGroups, splitTags, matchesText, entriesCsv, parentFor, groupTagOf } from './_money-a-shared.js';
import { MAX_QUERIES, normalizeSavedQuery, buildSavedQuery, viewMatchesSavedQuery, duplicatePrefillFromEntry } from './_activity-queries.js';
import strings from './activity.i18n.js';

register(strings);

const PAGE = 60;
const FLOWS = ['all', 'income', 'expense', 'transfer'];
// The chips: the flows, then the design's "Shared" (a group tag) and optional "Paid by Scout" (agent tag).
const CHIPS = [...FLOWS, 'shared', ...(FEATURES.agent ? ['agent'] : [])];
const PERIODS = ['all', '14d', 'month', 'lastMonth', '3m', 'year', 'custom'];
const STATUSES = ['all', 'pending', 'confirmed'];

// Filters live in the URL; this mirrors it while the page is open.
let view = freshView();
let selected = new Set();
let selecting = false;
let filtersOpen = false;
let shown = PAGE;
let repaint = null; // set while mounted: redraws the list after a bulk action clears the selection

function freshView() {
  return { q: '', flow: 'all', period: 'all', from: '', to: '', account: '', category: '', status: 'all', mode: 'list', month: today().slice(0, 7) };
}

function readQuery(query) {
  const next = freshView();
  next.q = query.get('q') || '';
  next.flow = CHIPS.includes(query.get('flow')) ? query.get('flow') : 'all';
  next.from = /^\d{4}-\d{2}-\d{2}$/.test(query.get('from') || '') ? query.get('from') : '';
  next.to = /^\d{4}-\d{2}-\d{2}$/.test(query.get('to') || '') ? query.get('to') : '';
  const period = query.get('period');
  next.period = PERIODS.includes(period) ? period : (next.from || next.to ? 'custom' : 'all');
  const account = query.get('account') || '';
  next.account = (store.ledger?.accounts || []).find(item => item.id === account)?.name || account;
  next.category = query.get('category') || '';
  next.status = STATUSES.includes(query.get('status')) ? query.get('status') : 'all';
  next.mode = query.get('view') === 'calendar' ? 'calendar' : 'list';
  next.month = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : (next.to || next.from || today()).slice(0, 7);
  return next;
}

function writeQuery() {
  const query = new URLSearchParams();
  if (view.q) query.set('q', view.q);
  if (view.flow !== 'all') query.set('flow', view.flow);
  if (view.period === 'custom') { if (view.from) query.set('from', view.from); if (view.to) query.set('to', view.to); }
  else if (view.period !== 'all') query.set('period', view.period);
  if (view.account) query.set('account', view.account);
  if (view.category) query.set('category', view.category);
  if (view.status !== 'all') query.set('status', view.status);
  if (view.mode === 'calendar') { query.set('view', 'calendar'); query.set('month', view.month); }
  const search = query.toString();
  const url = `/app/money${search ? `?${search}` : ''}`;
  window.history.replaceState({ ...window.history.state, shown, filtersOpen }, '', url);
  syncNewEntryLinks(url);
}

function periodRange() {
  const now = today();
  if (view.period === '14d') return { from: L().dayOffset(now, -13), to: now };
  if (view.period === 'month') return monthRange(now);
  if (view.period === 'lastMonth') return monthRange(previousMonth(now));
  if (view.period === '3m') return { from: monthRange(previousMonth(previousMonth(now))).from, to: monthRange(now).to };
  if (view.period === 'year') return { from: `${now.slice(0, 4)}-01-01`, to: `${now.slice(0, 4)}-12-31` };
  if (view.period === 'custom') return { from: view.from, to: view.to };
  return { from: '', to: '' };
}

const dateProblem = () => (view.period === 'custom' && view.from && view.to && view.from > view.to ? t('activity.dateError') : '');

/** Rows matching every filter (ignoreDates: for the calendar, which pages by month itself). */
function filtered({ ignoreDates = false, ignoreStatus = false } = {}) {
  if (!ignoreDates && view.mode !== 'calendar' && dateProblem()) return [];
  const range = ignoreDates ? { from: '', to: '' } : view.mode === 'calendar' ? monthRange(`${view.month}-01`) : periodRange();
  const categoryKey = view.category.includes('|') ? view.category : '';
  const rows = L().filter(transactions(), {
    flow: FLOWS.includes(view.flow) ? view.flow : 'all',
    from: range.from,
    to: range.to,
    account: view.account || 'all',
    category: categoryKey || 'all',
    status: ignoreStatus ? 'all' : view.status || 'all',
  }, store.ledger?.categories || []);
  return rows.filter(txn => (categoryKey || !view.category || txn.category === view.category)
    && (view.flow !== 'shared' || Boolean(groupTagOf(txn)))
    && (view.flow !== 'agent' || Boolean(txn.tags?.includes('agent')))
    && matchesText(txn, view.q, { label: categoryLabel }));
}

const hasFilters = () => Boolean(view.q || view.flow !== 'all' || view.period !== 'all' || view.account || view.category || view.status !== 'all');

const savedQueries = () => (store.ledger?.queries || []).map(normalizeSavedQuery).filter(Boolean);

// ---------------------------------------------------------------- pieces

function controls() {
  const accountNames = [...new Set([...accounts({ includeHidden: true }).map(account => account.name), ...(view.account ? [view.account] : [])])];
  const used = new Set(transactions().map(txn => `${L().flowOf(txn)}|${txn.category}`));
  const flows = ['expense', 'income', 'transfer'];
  const extra = [view.account, view.category, view.status === 'confirmed', !FLOWS.includes(view.flow)].filter(Boolean).length;
  const chip = flow => html`<label>
    <input type="radio" name="flow" data-flow="${flow}" id="act-flow-${flow}" value="${flow}" ${view.flow === flow ? raw('checked') : ''}>
    <span class="hz-seg__item">${t(`activity.flow.${flow}`)}</span>
  </label>`;
  return html`<div class="qz-toolbar${view.mode === 'calendar' ? ' is-calendar' : ''}">
      <label class="hz-search">${icon('search')}<input type="search" id="act-q" name="q" value="${view.q}" placeholder="${t('activity.search')}" aria-label="${t('activity.searchLabel')}" autocomplete="off"></label>
      <div class="hz-seg qz-flow" role="radiogroup" aria-label="${t('activity.show')}">${FLOWS.map(chip)}</div>
      <label class="qz-period" ${view.mode === 'calendar' ? raw('hidden') : ''}>${icon('calendar', { size: 'sm' })}
        <select class="hz-select" name="period" id="act-period" aria-label="${t('activity.period')}">${PERIODS.map(period => html`<option value="${period}" ${view.period === period ? raw('selected') : ''}>${t(`activity.period.${period}`)}</option>`)}</select>
      </label>
      <button type="button" class="hz-btn hz-btn--secondary qz-filter" id="act-filter" aria-controls="act-extra" aria-expanded="${String(filtersOpen)}">
        ${icon('sliders-horizontal', { size: 'sm' })}${t('activity.filters')}${extra ? html`<b>${extra}</b>` : ''}
      </button>
      <div class="hz-seg qz-modes" role="radiogroup" aria-label="${t('activity.view')}">
        ${['list', 'calendar'].map(mode => html`<label><input type="radio" name="act-mode" id="act-mode-${mode}" value="${mode}" ${view.mode === mode ? raw('checked') : ''}><span class="hz-seg__item">${icon(mode, { size: 'sm' })}${t(`activity.view.${mode}`)}</span></label>`)}
      </div>
      <details class="qz-actions">
        <summary id="act-tools" aria-label="${t('activity.tools')}" title="${t('activity.tools')}">${icon('ellipsis')}</summary>
        <div>
          <button type="button" class="qz-compact-tool" data-action="mode">${icon(view.mode === 'list' ? 'calendar' : 'list')}${t(view.mode === 'list' ? 'activity.switchCalendar' : 'activity.switchList')}</button>
          ${view.mode === 'list' ? html`<button class="qz-compact-tool" type="button" data-action="select" aria-pressed="${String(selecting)}">${icon(selecting ? 'check' : 'list-checks')}${selecting ? t('activity.selectDone') : t('activity.select')}</button>` : ''}
          <a class="hz-only-phone" href="/app/import">${icon('file-down')}${t('layout.import')}</a>
          <button type="button" data-action="export">${icon('download')}${t('activity.export')}</button>
        </div>
      </details>
    </div>
    ${view.mode === 'list' && view.period === 'custom' ? html`<div class="qz-act-filters">
      <label class="hz-field"><span class="hz-label">${t('activity.from')}</span><input class="hz-input" type="date" name="from" id="act-from" value="${view.from}"></label>
      <label class="hz-field"><span class="hz-label">${t('activity.to')}</span><input class="hz-input" type="date" name="to" id="act-to" value="${view.to}"></label>
    </div>` : ''}
    ${view.mode === 'list' && dateProblem() ? html`<p class="hz-error" role="alert">${dateProblem()}</p>` : ''}
    <div class="qz-act-more" id="act-extra" ${filtersOpen ? '' : raw('hidden')}>
      <select class="hz-select" name="account" id="act-account" aria-label="${t('activity.account')}"><option value="">${t('activity.accountAll')}</option>${accountNames.map(name => html`<option value="${name}" ${view.account === name ? raw('selected') : ''}>${name}</option>`)}</select>
      <select class="hz-select" name="category" id="act-category" aria-label="${t('activity.category')}"><option value="">${t('activity.categoryAll')}</option>
        ${flows.map(flow => {
          const options = categoryGroups(flow, { includeHidden: true }).flatMap(group => group.items).map(category => category.label);
          for (const key of used) if (key.startsWith(`${flow}|`) && !options.includes(key.slice(flow.length + 1))) options.push(key.slice(flow.length + 1));
          return options.length ? html`<optgroup label="${flowLabel(flow)}">${options.map(label => html`<option value="${flow}|${label}" ${view.category === `${flow}|${label}` || view.category === label ? raw('selected') : ''}>${categoryLabel(label)}</option>`)}</optgroup>` : '';
        })}</select>
      <select class="hz-select" name="status" id="act-status" aria-label="${t('activity.status')}">${STATUSES.map(code => html`<option value="${code}" ${view.status === code ? raw('selected') : ''}>${t(`activity.status.${code}`)}</option>`)}</select>
      ${CHIPS.slice(FLOWS.length).map(flow => html`<button type="button" id="act-extra-${flow}" class="hz-chip${view.flow === flow ? ' is-active' : ''}" data-extra="${flow}" aria-pressed="${String(view.flow === flow)}">${flow === 'agent' ? t('activity.flow.agent', { name: agentName() }) : t(`activity.flow.${flow}`)}</button>`)}
    </div>`;
}

function savedViewsBar() {
  const queries = savedQueries();
  const activeFilters = hasFilters();
  if (!queries.length && !activeFilters) return '';
  return html`
    ${queries.map(item => {
      const active = viewMatchesSavedQuery(view, item);
      return html`<span class="qz-qchip${active ? ' is-active' : ''}">
        <button class="qz-qchip__btn" type="button" id="act-query-${item.id}" data-query-apply="${item.id}" aria-pressed="${active ? 'true' : 'false'}">${icon('filter', { size: 'sm' })}<span>${item.name}</span></button>
        <button class="qz-qchip__del" type="button" data-query-delete="${item.id}" aria-label="${t('activity.deleteViewAria', { name: item.name })}">${icon('x', { size: 'sm' })}</button>
      </span>`;
    })}
    ${activeFilters ? html`<button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="save-query">${icon('star', { size: 'sm' })}${t('activity.saveView')}</button>
      <button class="hz-textbtn" type="button" data-action="reset">${t('activity.resetShort')}</button>` : ''}`;
}

function summary(rows) {
  const sums = totals(rows);
  const home = homeCurrency();
  const candidates = view.status === 'all' ? rows : filtered({ ignoreStatus: true });
  const pendingCount = candidates.filter(txn => !txn.qzSandbox && txn.confirmed === false).length;
  const mixed = rows.some(txn => txn.currency !== home);
  return html`<span class="small hz-muted">${t('activity.count', { count: rows.length })}</span>
    <span class="small hz-hide-phone">${t('activity.in')} ${amount(sums.in, home, { flow: 'income', className: 'qz-small-amount' })}</span>
    <span class="small hz-hide-phone">${t('activity.out')} ${amount(-sums.out, home, { flow: 'expense', className: 'qz-small-amount' })}</span>
    <span class="small">${t('activity.net')} <strong class="qz-amount" data-amount>${formatMoney(sums.net, home, { sign: true })}</strong></span>
    ${pendingCount || view.status === 'pending' ? html`<button class="qz-pending" id="act-pending" type="button" data-preset="pending" aria-pressed="${String(view.status === 'pending')}">${icon('clock', { size: 'sm' })}${t('activity.presetPending', { count: pendingCount })}${icon(view.status === 'pending' ? 'x' : 'chevron-right', { size: 'sm' })}</button>` : ''}
    ${mixed ? html`<span class="small hz-muted">${t('activity.approx', { currency: home })}</span>` : ''}`;
}

function bulkBar(rows) {
  if (!selecting && !selected.size) return '';
  const visibleIds = selectableRows(rows).map(txn => txn.id);
  const allOn = visibleIds.length > 0 && visibleIds.every(id => selected.has(id));
  const count = selected.size;
  const hasPending = selectedRows().some(txn => txn.confirmed === false);
  return html`<div class="hz-pop-in qz-act-bulk" role="region" aria-label="${t('activity.selectedRegion')}">
    <label class="qz-act-bulk__all"><input class="hz-check" type="checkbox" data-action="select-all" ${allOn ? raw('checked') : ''} ${visibleIds.length ? '' : raw('disabled')}><span class="label">${t('activity.selectAll', { count: visibleIds.length })}</span></label>
    <span class="label" style="margin-right:auto" aria-live="polite">${t('activity.selected', { count })}</span>
    ${hasPending ? html`<button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" data-action="bulk-confirm">${icon('check', { size: 'sm' })}${t('activity.bulkConfirm')}</button>` : ''}
    <button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" data-action="bulk-category" ${count ? '' : raw('disabled')}>${icon('tag', { size: 'sm' })}${t('activity.bulkCategory')}</button>
    <button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" data-action="bulk-tags" ${count ? '' : raw('disabled')}>${icon('tags', { size: 'sm' })}${t('activity.bulkTags')}</button>
    <button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" data-action="bulk-delete" ${count ? '' : raw('disabled')}>${icon('trash-2', { size: 'sm' })}${t('activity.bulkDelete')}</button>
    <button class="hz-btn hz-btn--sm hz-btn--ghost" type="button" data-action="select-clear" style="color:var(--on-brand)" ${count ? '' : raw('disabled')}>${t('activity.clearSelection')}</button>
  </div>`;
}

function selectRow(txn) {
  if (txn.qzSandbox) return txnRow(txn);
  const flow = L().flowOf(txn);
  const value = flow === 'transfer' ? -Math.abs(txn.amount) : txn.amount;
  const on = selected.has(txn.id);
  return html`<label class="hz-txn qz-selrow${on ? ' is-selected' : ''}">
    <input class="hz-check" type="checkbox" data-select="${txn.id}" ${on ? raw('checked') : ''} aria-label="${t('activity.selectRow', { name: txn.merchant })}">
    <span class="hz-cat ${categoryClass(txn)}">${icon(categoryIcon(txn.category, flow))}</span>
    <span class="hz-txn__main"><span class="hz-txn__title">${txn.merchant}</span><span class="hz-txn__meta">${[categoryLabel(txn.category), txn.account].filter(Boolean).join(', ')}${sharedBadge(txn)}</span></span>
    <span class="hz-txn__end">${amount(value, txn.currency, { flow })}</span>
  </label>`;
}

/** Value and options for amount(): transfers are muted and unsigned, as on the design. */
function rowAmount(txn) {
  const flow = L().flowOf(txn);
  if (flow === 'transfer') return amount(Math.abs(txn.amount), txn.currency, { flow, sign: false, className: 'hz-amount--muted' });
  return amount(txn.amount, txn.currency, { flow });
}

const rowDate = date => (date === today() || date === L().dayOffset(today(), -1) ? dayLabel(date) : formatDate(date, date.slice(0, 4) === today().slice(0, 4) ? 'short' : 'medium'));

/** The entry's second line: its note, or who paid it, or its original currency. */
function rowSub(txn) {
  if (txn.note) return txn.note;
  if (txn.tags?.includes('agent')) return t('activity.paidByAgent', { name: agentName() });
  return '';
}

function sharedBadge(txn) {
  const group = groupTagOf(txn);
  return group ? html`<span class="hz-scope hz-scope--shared" title="${t('activity.sharedWith', { name: group })}">${icon('users', { size: 'sm' })}<span>${group}</span></span>` : '';
}

const entryHref = txn => `/app/money/entry/${encodeURIComponent(txn.id)}?return=${encodeURIComponent(location.pathname + location.search)}`;

/** Desktop: the design's entry table (hz-rows) with a checkbox and quick actions per row. */
function tableRow(txn) {
  const flow = L().flowOf(txn);
  const on = selected.has(txn.id);
  const href = entryHref(txn);
  const sub = rowSub(txn);
  const account = flow === 'transfer' && txn.targetAccount ? t('activity.accountMove', { from: txn.account, to: txn.targetAccount }) : txn.account;
  return html`<div class="hz-rows__row${on ? ' is-selected' : ''}" role="row">
    <span role="cell">${txn.qzSandbox ? '' : html`<input class="hz-check" type="checkbox" data-select="${txn.id}" ${on ? raw('checked') : ''} aria-label="${t('activity.selectRow', { name: txn.merchant })}">`}</span>
    <span role="cell" class="hz-muted" style="white-space:nowrap">${rowDate(txn.date)}</span>
    <span role="cell" class="qz-record"><a href="${href}" class="qz-entry" title="${txn.merchant}">
      <span class="hz-cat hz-cat--sm ${categoryClass(txn)}">${icon(categoryIcon(txn.category, flow))}</span>
      <span class="qz-entry-text">
        <span><strong>${txn.merchant}</strong>${txn.confirmed === false ? html`<span class="hz-status hz-status--pending">${icon('clock')}${t('status.needsReview')}</span>` : ''}${sharedBadge(txn)}</span>
        ${sub ? html`<span class="small hz-muted" title="${sub}">${sub}</span>` : ''}
      </span>
    </a></span>
    <span role="cell" class="hz-rows__cell hz-muted" title="${categoryLabel(txn.category)}">${categoryLabel(txn.category)}</span>
    <span role="cell" class="hz-rows__cell hz-muted" title="${account}">${account}</span>
    <span role="cell" class="is-num">${rowAmount(txn)}</span>
    <span role="cell" class="qz-row-actions">${txn.qzSandbox ? '' : html`${txn.confirmed === false ? html`<button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-row-confirm="${txn.id}" aria-label="${t('activity.rowConfirm', { name: txn.merchant })}" title="${t('activity.rowConfirm', { name: txn.merchant })}">${icon('check', { size: 'sm' })}</button>` : ''}<button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-row-duplicate="${txn.id}" aria-label="${t('activity.rowDuplicate', { name: txn.merchant })}" title="${t('activity.rowDuplicate', { name: txn.merchant })}">${icon('copy', { size: 'sm' })}</button>`}</span>
  </div>`;
}

/** Phone: the design's plain list, "date, category" under each entry. */
function phoneRow(txn) {
  if (selecting) return selectRow(txn);
  const flow = L().flowOf(txn);
  return html`<a class="hz-txn" href="${entryHref(txn)}"><span class="hz-cat ${categoryClass(txn)}">${icon(categoryIcon(txn.category, flow))}</span><span class="hz-txn__main"><span class="hz-txn__title">${txn.merchant}</span><span class="hz-txn__meta">${t('activity.rowMeta', { date: rowDate(txn.date), category: categoryLabel(txn.category) })}${sharedBadge(txn)}${txn.confirmed === false ? html`<span class="hz-status hz-status--pending">${icon('clock')}${t('status.needsReview')}</span>` : ''}</span></span><span class="hz-txn__end">${rowAmount(txn)}</span></a>`;
}

function listView(rows) {
  const visible = L().sort(rows).slice(0, shown);
  const ids = selectableRows(rows).map(txn => txn.id);
  const allOn = ids.length > 0 && ids.every(id => selected.has(id));
  const more = rows.length - visible.length;
  return html`<div class="hz-rows qz-table" role="table" aria-label="${t('activity.tableLabel')}">
      <div class="hz-rows__head" role="row"><span role="columnheader"><input class="hz-check" type="checkbox" data-action="select-all" ${allOn ? raw('checked') : ''} ${ids.length ? '' : raw('disabled')} aria-label="${t('activity.selectAll', { count: ids.length })}"></span><span role="columnheader">${t('activity.col.date')}</span><span role="columnheader">${t('activity.col.entry')}</span><span role="columnheader">${t('activity.category')}</span><span role="columnheader">${t('activity.account')}</span><span role="columnheader" class="is-num">${t('activity.col.amount')}</span><span role="columnheader"><span class="hz-visually-hidden">${t('activity.col.actions')}</span></span></div>
      ${visible.map(tableRow)}
    </div>
    <div class="hz-card hz-card--flush qz-list"><div class="hz-txns">${visible.map(phoneRow)}</div></div>
    ${more > 0 ? html`<div style="display:flex;flex-direction:column;align-items:center;gap:8px">
      <span class="small hz-muted" role="status">${t('activity.showing', { shown: visible.length, total: rows.length })}</span>
      <button class="hz-btn hz-btn--secondary" type="button" data-action="more">${t('activity.showMore', { count: Math.min(more, PAGE) })}</button>
    </div>` : ''}`;
}

/** Short figure for narrow calendar cells: 28, 389, 1.1k, 19k (the full amount is in the list). */
function compact(value) {
  const number = Math.abs(value);
  if (number >= 10000) return `${formatNumber(number / 1000)}k`;
  if (number >= 1000) return `${formatNumber(number / 1000, { decimals: 1 })}k`;
  return formatNumber(number, { decimals: number < 10 ? 1 : 0, minimumDecimals: 0 });
}

function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

function calendarMonths(rows, activeMonth, nowDate) {
  const set = new Set([activeMonth]);
  const nowMonth = String(nowDate || '').slice(0, 7);
  if (/^\d{4}-\d{2}$/.test(nowMonth)) {
    for (let delta = -24; delta <= 6; delta += 1) set.add(shiftMonth(nowMonth, delta));
  }
  for (let delta = -6; delta <= 6; delta += 1) set.add(shiftMonth(activeMonth, delta));
  for (const txn of rows) {
    const ym = String(txn.date || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym);
  }
  return [...set].sort();
}

function calendarView(rows) {
  const [year, month] = view.month.split('-').map(Number);
  const first = `${view.month}-01`;
  const offset = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const home = homeCurrency();
  const now = today();
  const months = calendarMonths(rows, view.month, now);
  // 2024-01-01 is a Monday: weekday names come from the locale, Monday first.
  const weekdays = Array.from({ length: 7 }, (_, index) => formatDate(`2024-01-0${index + 1}`, 'weekdayShort'));
  const cells = Array.from({ length: days }, (_, index) => {
    const date = `${view.month}-${String(index + 1).padStart(2, '0')}`;
    const items = rows.filter(txn => txn.date === date);
    const sums = totals(items);
    const label = items.length ? t('activity.calDay', { date: formatDate(date, 'full'), count: items.length }) : t('activity.calDayEmpty', { date: formatDate(date, 'full') });
    return html`<button class="qz-cal-cell${date === now ? ' qz-cal-cell--today' : ''}" type="button" data-day="${date}" aria-label="${label}" ${items.length ? '' : raw('disabled')}>
      <b>${index + 1}</b>
      ${sums.out ? html`<small class="qz-amount" data-amount><span class="hz-hide-phone">${formatMoney(-sums.out, home)}</span><span class="hz-only-phone" aria-hidden="true">${amountsHidden() ? HIDDEN_AMOUNT : MINUS + compact(sums.out)}</span></small>` : ''}
      ${sums.in ? html`<small class="qz-amount" data-amount style="color:var(--inflow)"><span class="hz-hide-phone">${formatMoney(sums.in, home, { sign: true })}</span><span class="hz-only-phone" aria-hidden="true">${amountsHidden() ? HIDDEN_AMOUNT : '+' + compact(sums.in)}</span></small>` : ''}
      ${items.length ? html`<small class="hz-muted">${t('activity.count', { count: items.length })}</small>` : ''}
    </button>`;
  });
  const monthRows = rows.filter(txn => txn.date.startsWith(view.month));
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="act-cal-h">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
      <h2 class="heading" id="act-cal-h">${formatDate(first, 'monthYear')}</h2>
      <div style="display:flex;gap:8px;align-items:center">
        <button class="hz-btn hz-btn--secondary hz-btn--icon hz-btn--sm" type="button" data-action="cal-prev" aria-label="${t('activity.calPrev')}">${icon('chevron-left')}</button>
        <select class="hz-select" name="month" id="act-month" aria-label="${t('activity.calMonth')}" style="min-height:40px;width:auto">
          ${months.map(ym => html`<option value="${ym}" ${ym === view.month ? raw('selected') : ''}>${formatDate(`${ym}-01`, 'monthYear')}</option>`)}
        </select>
        <button class="hz-btn hz-btn--secondary hz-btn--icon hz-btn--sm" type="button" data-action="cal-next" aria-label="${t('activity.calNext')}">${icon('chevron-right')}</button>
      </div>
    </div>
    <p class="small hz-muted">${t('activity.calHelp', { count: monthRows.length })}</p>
    <div class="qz-cal-grid">
      ${weekdays.map(day => html`<span class="qz-cal-head" aria-hidden="true">${day}</span>`)}
      ${raw('<span class="qz-cal-cell qz-cal-cell--empty" aria-hidden="true"></span>'.repeat(offset))}
      ${cells}
    </div>
  </section>`;
}

function results(rows) {
  if (view.mode === 'calendar') return calendarView(filtered({ ignoreDates: true }));
  if (!rows.length) {
    return html`<div class="hz-empty">
      <span class="hz-i hz-i--search hz-i--xl" aria-hidden="true" style="color:var(--tide)"></span>
      <p class="hz-empty__title">${view.q ? t('activity.noResultsTitle', { query: view.q }) : t('activity.noResultsPlain')}</p>
      <p class="hz-empty__text">${t('activity.noResultsText')}</p>
      <button class="hz-btn hz-btn--secondary" type="button" data-action="reset">${t('activity.reset')}</button>
    </div>`;
  }
  return listView(rows);
}

function paintDynamic(root) {
  const rows = filtered();
  const matches = new Set(rows.map(txn => txn.id));
  for (const id of selected) if (!matches.has(id)) selected.delete(id);
  const qSlot = root.querySelector('#act-queries');
  if (qSlot) qSlot.innerHTML = String(savedViewsBar());
  root.querySelector('#act-summary').innerHTML = String(summary(rows));
  root.querySelector('#act-bulk').innerHTML = String(bulkBar(rows));
  root.querySelector('#act-results').innerHTML = String(results(rows));
}

// ---------------------------------------------------------------- actions

const selectableRows = rows => L().sort(rows).slice(0, shown).filter(txn => !txn.qzSandbox);
const selectedRows = () => transactions().filter(txn => !txn.qzSandbox && selected.has(txn.id));

async function run(mutate, message, { onDone } = {}) {
  const result = await store.commit(mutate);
  if (!result.ok) { toast(commitErrorMessage(result.error) || t('error.saveFailed'), { kind: 'warn' }); return false; }
  onDone?.();
  repaint?.();
  toast(message.text, message.undo ? { actionLabel: t('action.undo'), onAction: message.undo } : {});
  return true;
}

async function saveCurrentView() {
  if (!hasFilters()) return;
  const name = await promptDialog({
    title: t('activity.saveViewTitle'),
    label: t('activity.saveViewLabel'),
    placeholder: t('activity.saveViewPlaceholder'),
    confirmLabel: t('action.save'),
    validate: value => (String(value || '').trim() ? '' : t('error.required')),
  });
  if (name === null) return;
  const record = buildSavedQuery({ id: newId('qry'), name, view });
  await run(draft => {
    const list = Array.isArray(draft.queries) ? draft.queries : [];
    draft.queries = [...list, record].slice(-MAX_QUERIES);
  }, { text: t('activity.saveViewDone', { name: record.name }) });
}

async function deleteSavedView(id) {
  const target = savedQueries().find(item => item.id === id);
  if (!target) return;
  await run(draft => {
    draft.queries = (draft.queries || []).filter(item => item && item.id !== id);
  }, { text: t('activity.deleteViewDone', { name: target.name }) });
}

async function confirmSingleRow(id, button) {
  if (button) button.disabled = true;
  const ok = await run(draft => {
    const entry = draft.transactions.find(item => item.id === id);
    if (!entry || entry.qzSandbox) return;
    entry.confirmed = true;
    entry.confidence = 1;
    delete entry.needsReview;
    delete entry.reviewType;
    if (entry.refundStatus === 'unmatched') entry.refundStatus = 'acknowledged';
  }, { text: t('activity.rowConfirmed') });
  if (!ok && button?.isConnected) button.disabled = false;
}

async function bulkConfirm() {
  const pendingIds = new Set(selectedRows().filter(txn => txn.confirmed === false).map(txn => txn.id));
  if (!pendingIds.size) return;
  await run(draft => {
    for (const txn of draft.transactions) {
      if (txn.qzSandbox || !pendingIds.has(txn.id)) continue;
      txn.confirmed = true;
      txn.confidence = 1;
      delete txn.needsReview;
      delete txn.reviewType;
      if (txn.refundStatus === 'unmatched') txn.refundStatus = 'acknowledged';
    }
  }, { text: t('activity.bulkConfirmDone', { count: pendingIds.size }) }, { onDone: () => selected.clear() });
}

function bulkCategory() {
  const rows = selectedRows();
  const flows = [...new Set(rows.map(txn => L().flowOf(txn)))];
  if (flows.length !== 1 || flows[0] === 'balance') { toast(t('activity.bulkCategoryMixed'), { kind: 'info' }); return; }
  const flow = flows[0];
  const groups = categoryGroups(flow);
  openDialog({
    title: t('activity.bulkCategoryTitle', { count: rows.length }),
    content: html`<form class="qz-form" novalidate><label class="hz-field"><span class="hz-label">${t('activity.category')}</span><select class="hz-select" name="category">${groups.map(group => html`<optgroup label="${categoryLabel(group.parent)}">${group.items.map(category => html`<option value="${category.label}">${categoryLabel(category.label)}</option>`)}</optgroup>`)}</select></label></form>`,
    foot: html`<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn hz-btn--primary" type="button" data-confirm>${t('action.save')}</button>`,
    onMount: (dialog, close) => {
      const button = dialog.querySelector('[data-confirm]');
      const submit = async event => {
        event?.preventDefault();
        const category = dialog.querySelector('select').value;
        button.disabled = true;
        const ids = new Set(rows.map(txn => txn.id));
        const ok = await run(draft => {
          for (const txn of draft.transactions) {
            if (txn.qzSandbox || !ids.has(txn.id)) continue;
            txn.category = category;
            txn.parent = parentFor(txn, draft.categories);
          }
        }, { text: t('activity.bulkCategoryDone', { count: ids.size }) }, { onDone: () => selected.clear() });
        if (ok) close(); else button.disabled = false;
      };
      dialog.querySelector('form').addEventListener('submit', submit);
      button.addEventListener('click', submit);
    },
  });
}

async function bulkTags() {
  const ids = new Set(selectedRows().map(txn => txn.id));
  if (!ids.size) return;
  const text = await promptDialog({ title: t('activity.bulkTagsTitle', { count: ids.size }), label: t('activity.tagsLabel'), placeholder: t('activity.tagsPlaceholder'), confirmLabel: t('action.add'), validate: value => (splitTags(value).length ? '' : t('error.required')) });
  if (text === null) return;
  const tags = splitTags(text);
  await run(draft => {
    for (const txn of draft.transactions) if (!txn.qzSandbox && ids.has(txn.id)) txn.tags = [...new Set([...(txn.tags || []), ...tags])];
    draft.tags = [...new Set([...(draft.tags || []), ...tags])];
  }, { text: t('activity.tagsDone', { count: ids.size }) }, { onDone: () => selected.clear() });
}

async function bulkDelete() {
  const removed = selectedRows();
  if (!removed.length) return;
  const ok = await confirmDialog({ title: t('activity.deleteTitle', { count: removed.length }), body: t('activity.deleteBody'), confirmLabel: t('action.delete'), danger: true });
  if (!ok) return;
  const ids = new Set(removed.map(txn => txn.id));
  const copies = JSON.parse(JSON.stringify(removed));
  const undo = async () => {
    const result = await store.commit(draft => {
      const present = new Set(draft.transactions.map(txn => txn.id));
      for (const txn of copies) if (!present.has(txn.id)) draft.transactions.push(L().normalize(txn));
    });
    toast(result.ok ? t('activity.restored', { count: copies.length }) : (commitErrorMessage(result.error) || t('error.saveFailed')), { kind: result.ok ? 'ok' : 'warn' });
  };
  await run(draft => { draft.transactions = draft.transactions.filter(txn => txn.qzSandbox || !ids.has(txn.id)); },
    { text: t('activity.deleted', { count: ids.size }), undo }, { onDone: () => selected.clear() });
}

function exportRows() {
  const rows = filtered();
  if (!rows.length) { toast(t('activity.exportNothing'), { kind: 'info' }); return; }
  download(`${t('activity.exportFile')}-${today()}.csv`, entriesCsv(rows), 'text/csv;charset=utf-8');
  toast(t('activity.exported', { count: rows.length }));
}

// ---------------------------------------------------------------- page

export default {
  title: () => t('activity.title'),
  load(ctx) {
    view = readQuery(ctx.query);
    selected = new Set();
    selecting = false;
    shown = window.history.state?.shown || PAGE;
    filtersOpen = window.history.state?.filtersOpen ?? Boolean(view.category || view.account || view.status === 'confirmed' || !FLOWS.includes(view.flow));
  },
  render() {
    if (!transactions().length) {
      return html`${moneyTabs('activity')}
        <section class="hz-card qz-start">
          <h2 class="heading">${t('activity.emptyTitle')}</h2>
          <p class="hz-muted">${t('activity.emptyText')}</p>
          <div><a class="hz-btn hz-btn--primary" href="/app/import">${icon('file-down')}${t('layout.import')}</a>
            <a class="hz-btn hz-btn--secondary" href="/app/new?return=%2Fapp%2Fmoney">${icon('plus')}${t('activity.add')}</a></div>
        </section>`;
    }
    const rows = filtered();
    const matches = new Set(rows.map(txn => txn.id));
    selected = new Set(selectedRows().filter(txn => matches.has(txn.id)).map(txn => txn.id));
    return html`${moneyTabs('activity')}
      ${controls()}
      <div id="act-queries" class="qz-act-queries" role="region" aria-label="${t('activity.savedViewsLabel')}">${savedViewsBar()}</div>
      <div id="act-summary" aria-live="polite">${summary(rows)}</div>
      <div id="act-bulk">${bulkBar(rows)}</div>
      <div id="act-results" style="display:flex;flex-direction:column;gap:14px">${results(rows)}</div>`;
  },
  mount(root, ctx) {
    loadMoneyStyles();
    repaint = () => { if (root.querySelector('#act-results')) paintDynamic(root); };
    const rerender = () => { writeQuery(); ctx.rerender(); };
    let typing = null;
    const offs = [
      on(root, 'input', '#act-q', (event, input) => {
        view.q = input.value;
        shown = PAGE;
        clearTimeout(typing);
        writeQuery();
        typing = setTimeout(() => paintDynamic(root), 120);
      }),
      on(root, 'click', '#act-filter', () => { filtersOpen = !filtersOpen; rerender(); }),
      on(root, 'click', '[data-extra]', (event, button) => {
        view.flow = view.flow === button.dataset.extra ? 'all' : button.dataset.extra;
        shown = PAGE;
        rerender();
      }),
      on(root, 'change', '[data-flow]', (event, button) => { view.flow = button.dataset.flow; shown = PAGE; rerender(); }),
      on(root, 'click', '[data-preset="pending"]', () => {
        view.status = view.status === 'pending' ? 'all' : 'pending';
        shown = PAGE;
        rerender();
      }),
      on(root, 'click', '[data-query-apply]', (event, button) => {
        const hit = savedQueries().find(item => item.id === button.dataset.queryApply);
        if (!hit) return;
        view = { ...freshView(), ...hit.view, mode: view.mode, month: view.month };
        shown = PAGE;
        rerender();
        toast(t('activity.viewApplied', { name: hit.name }));
      }),
      on(root, 'click', '[data-query-delete]', (event, button) => deleteSavedView(button.dataset.queryDelete)),
      on(root, 'click', '[data-row-confirm]', (event, button) => confirmSingleRow(button.dataset.rowConfirm, button)),
      on(root, 'click', '[data-row-duplicate]', (event, button) => {
        const txn = transactions().find(item => item.id === button.dataset.rowDuplicate && !item.qzSandbox);
        if (!txn) return;
        const prefill = duplicatePrefillFromEntry(txn, { todayStr: today() });
        ctx.navigate(`/app/new?return=${encodeURIComponent(location.pathname + location.search)}`, { state: prefill });
      }),
      on(root, 'change', 'input[name="act-mode"]', (event, input) => { view.mode = input.value; shown = PAGE; selecting = false; selected.clear(); rerender(); }),
      on(root, 'change', '#act-period', (event, select) => {
        view.period = select.value;
        if (view.period === 'custom' && !view.from && !view.to) { const range = monthRange(today()); view.from = range.from; view.to = today(); }
        shown = PAGE;
        rerender();
      }),
      on(root, 'change', '#act-from, #act-to', (event, input) => { view[input.name] = input.value; shown = PAGE; rerender(); }),
      on(root, 'change', '#act-account', (event, select) => { view.account = select.value; shown = PAGE; rerender(); }),
      on(root, 'change', '#act-category', (event, select) => { view.category = select.value; shown = PAGE; rerender(); }),
      on(root, 'change', '#act-status', (event, select) => { view.status = select.value; shown = PAGE; rerender(); }),
      on(root, 'change', '#act-month', (event, input) => { if (/^\d{4}-\d{2}$/.test(input.value)) { view.month = input.value; rerender(); } }),
      on(root, 'click', '[data-action]', (event, button) => {
        const action = button.dataset.action;
        const menu = button.closest('details');
        if (menu) { menu.open = false; menu.querySelector('summary').focus({ preventScroll: true }); }
        if (action === 'mode') { view.mode = view.mode === 'list' ? 'calendar' : 'list'; shown = PAGE; selecting = false; selected.clear(); rerender(); }
        else if (action === 'select') { selecting = !selecting; if (!selecting) selected.clear(); rerender(); }
        else if (action === 'export') exportRows();
        else if (action === 'save-query') saveCurrentView();
        else if (action === 'reset') { view = { ...freshView(), mode: view.mode, month: view.month }; shown = PAGE; rerender(); }
        else if (action === 'more') { shown += PAGE; writeQuery(); paintDynamic(root); }
        else if (action === 'select-clear') { selected.clear(); paintDynamic(root); }
        else if (action === 'bulk-confirm') bulkConfirm();
        else if (action === 'bulk-category') bulkCategory();
        else if (action === 'bulk-tags') bulkTags();
        else if (action === 'bulk-delete') bulkDelete();
        else if (action === 'cal-prev' || action === 'cal-next') {
          const [year, month] = view.month.split('-').map(Number);
          const date = new Date(Date.UTC(year, month - 1 + (action === 'cal-next' ? 1 : -1), 1));
          view.month = date.toISOString().slice(0, 7);
          rerender();
        }
      }),
      on(root, 'change', '[data-action="select-all"]', (event, box) => {
        for (const txn of selectableRows(filtered())) { if (box.checked) selected.add(txn.id); else selected.delete(txn.id); }
        paintDynamic(root);
        announce(t('activity.selected', { count: selected.size }));
      }),
      on(root, 'change', '[data-select]', (event, box) => {
        if (!transactions().some(txn => txn.id === box.dataset.select && !txn.qzSandbox)) return;
        if (box.checked) selected.add(box.dataset.select); else selected.delete(box.dataset.select);
        for (const other of root.querySelectorAll(`[data-select="${CSS.escape(box.dataset.select)}"]`)) {
          other.checked = box.checked;
          other.closest('.qz-selrow, .hz-rows__row')?.classList.toggle('is-selected', box.checked);
        }
        const rows = filtered();
        const ids = selectableRows(rows).map(txn => txn.id);
        for (const all of root.querySelectorAll('[data-action="select-all"]')) all.checked = ids.length > 0 && ids.every(id => selected.has(id));
        root.querySelector('#act-bulk').innerHTML = String(bulkBar(rows));
      }),
      on(root, 'click', '[data-day]', (event, cell) => {
        view.period = 'custom';
        view.from = cell.dataset.day;
        view.to = cell.dataset.day;
        view.mode = 'list';
        shown = PAGE;
        rerender();
      }),
    ];
    const closeMenu = event => {
      const menu = root.querySelector('.qz-actions[open]');
      if (!menu) return;
      if (event.key === 'Escape') { menu.open = false; menu.querySelector('summary').focus(); }
      else if (event.type === 'click' && !menu.contains(event.target)) menu.open = false;
    };
    document.addEventListener('click', closeMenu);
    document.addEventListener('keydown', closeMenu);
    offs.push(() => { document.removeEventListener('click', closeMenu); document.removeEventListener('keydown', closeMenu); });
    return () => { clearTimeout(typing); repaint = null; offs.forEach(off => off()); };
  },
};
