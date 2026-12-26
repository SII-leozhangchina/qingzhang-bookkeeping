// My money › Money flows — design: canvas/MoneyFlows.dc.html.
// For one month: money in by category → the accounts it landed in → money out
// by category, drawn as columns of labelled bars joined by bands (SVG), one
// hue per side (money in = SERIES.in, money out = SERIES.out), values as text.
// Each account is balanced with "Left over" (kept) or "From what you had"
// (spent from earlier money), so both sides add up. Transfers between your own
// accounts are listed separately. Amounts are in the home currency.

import { t, register, formatDate, formatPercent } from '../../../shared/i18n.js';
import { html, raw, icon, emptyState, on } from '../../ui.js';
import { hbars, SERIES } from '../../charts.js';
import { L, today, transactions, inRange, monthRange, categoryLabel } from '../../money.js';
import { store } from '../../store.js';
import { moneyTools } from './tabs.js';
import { money, addMonths, monthStart, parseMonth, homeAmount, missingRates, useStyles } from './_money-b-shared.js';
import strings from './flows.i18n.js';

register(strings);

const MAX_IN = 4;
const MAX_OUT = 6;
const MAX_ACCOUNTS = 5;
const W = 1240;
const BAR = 16;
const X = { left: 0, middle: 430, right: 900 };
const GAP = 12;
const SLOT = 36;
const round2 = value => Math.round(value * 100) / 100;

function selectedMonth(ctx) {
  return parseMonth(ctx.query.get('month')) || addMonths(monthStart(today()), -1);
}

// ---------------------------------------------------------------- data

function accountOf(txn, accounts, { target = false } = {}) {
  const id = target ? txn.targetAccountId : txn.accountId;
  const name = target ? txn.targetAccount : txn.account;
  const currency = target ? (txn.targetCurrency || txn.currency) : txn.currency;
  const account = (id && accounts.find(item => item.id === id)) || accounts.find(item => item.name === name && item.currency === currency);
  if (account) return { key: account.id, label: account.name };
  return name ? { key: `name:${name}`, label: name } : { key: 'none', label: t('moneyB.noAccount') };
}

function topKeys(map, max) {
  const sorted = [...map].sort((a, b) => b[1] - a[1]);
  return new Set(sorted.slice(0, sorted.length > max ? max - 1 : max).map(([key]) => key));
}

function buildFlows(rows) {
  const accounts = store.ledger?.accounts || [];
  const items = [];
  for (const txn of rows) {
    const flow = L().flowOf(txn);
    if (flow !== 'income' && flow !== 'expense') continue;
    const value = homeAmount(txn);
    if (value === null || !value) continue;
    items.push({ flow, value, category: txn.category || '', account: accountOf(txn, accounts) });
  }
  const sumBy = (list, keyOf) => list.reduce((map, item) => map.set(keyOf(item), (map.get(keyOf(item)) || 0) + item.value), new Map());
  const incomes = items.filter(item => item.flow === 'income');
  const expenses = items.filter(item => item.flow === 'expense');
  const keepIn = topKeys(sumBy(incomes, item => item.category), MAX_IN);
  const keepOut = topKeys(sumBy(expenses, item => item.category), MAX_OUT);
  const keepAccounts = topKeys(sumBy(items, item => item.account.key), MAX_ACCOUNTS);
  const accountLabels = new Map(items.map(item => [item.account.key, item.account.label]));
  const inKey = item => (keepIn.has(item.category) ? `in:${item.category}` : 'in:__other');
  const outKey = item => (keepOut.has(item.category) ? `out:${item.category}` : 'out:__other');
  const acctKey = item => (keepAccounts.has(item.account.key) ? `acct:${item.account.key}` : 'acct:__other');

  const nodes = new Map();
  const node = (key, column, label, kind) => {
    if (!nodes.has(key)) nodes.set(key, { key, column, label, kind, value: 0, inValue: 0, outValue: 0 });
    return nodes.get(key);
  };
  const links = new Map();
  const link = (source, target, value) => {
    const key = `${source}→${target}`;
    links.set(key, { source, target, value: (links.get(key)?.value || 0) + value });
  };
  for (const item of items) {
    const account = acctKey(item);
    node(account, 'middle', account === 'acct:__other' ? t('moneyB.otherAccounts') : accountLabels.get(item.account.key), 'account');
    if (item.flow === 'income') {
      const key = inKey(item);
      node(key, 'left', key === 'in:__other' ? t('flows.otherIn') : categoryLabel(item.category), 'income');
      link(key, account, item.value);
      nodes.get(account).inValue += item.value;
    } else {
      const key = outKey(item);
      node(key, 'right', key === 'out:__other' ? t('flows.otherOut') : categoryLabel(item.category), 'expense');
      link(account, key, item.value);
      nodes.get(account).outValue += item.value;
    }
  }
  for (const account of [...nodes.values()].filter(item => item.column === 'middle')) {
    const diff = round2(account.inValue - account.outValue);
    if (diff > 0) { node('out:__left', 'right', t('flows.leftOver'), 'left'); link(account.key, 'out:__left', diff); }
    if (diff < 0) { node('in:__savings', 'left', t('flows.fromSavings'), 'savings'); link('in:__savings', account.key, -diff); }
  }
  for (const item of links.values()) {
    nodes.get(item.source).value += item.value;
    if (nodes.get(item.target).column === 'right') nodes.get(item.target).value += item.value;
  }
  for (const item of nodes.values()) if (item.column === 'middle') item.value = Math.max(item.inValue, item.outValue);
  const income = round2(incomes.reduce((sum, item) => sum + item.value, 0));
  const spent = round2(expenses.reduce((sum, item) => sum + item.value, 0));
  return { nodes: [...nodes.values()], links: [...links.values()], income, spent, items };
}

// ---------------------------------------------------------------- drawing

const LAST = ['in:__other', 'in:__savings', 'out:__other', 'out:__left', 'acct:__other'];
const order = (a, b) => (LAST.indexOf(a.key) - LAST.indexOf(b.key)) || b.value - a.value;
const short = text => (String(text).length > 24 ? `${String(text).slice(0, 23)}…` : String(text));
const HALO = 'paint-order:stroke;stroke:var(--surface);stroke-width:4px;stroke-linejoin:round';

function colourOf(item) {
  if (item.kind === 'income' || item.kind === 'left') return SERIES.in;
  if (item.kind === 'expense') return SERIES.out;
  if (item.kind === 'savings') return 'var(--ink-muted)';
  return 'var(--brand)';
}

function sankey(flows, month) {
  const total = flows.nodes.filter(item => item.column === 'middle').reduce((sum, item) => sum + item.value, 0) || 1;
  const columns = ['left', 'middle', 'right'].map(column => flows.nodes.filter(item => item.column === column).sort(order));
  const counts = columns.map(list => list.length);
  const scale = Math.max(0.0001, (420 - Math.max(...counts) * GAP) / total);
  let height = 0;
  for (const list of columns) {
    let cursor = 8;
    for (const item of list) {
      item.h = Math.max(2, item.value * scale);
      item.y = cursor;
      item.offsetIn = 0;
      item.offsetOut = 0;
      cursor += Math.max(item.h, SLOT) + GAP;
    }
    height = Math.max(height, cursor);
  }
  const byKey = new Map(flows.nodes.map(item => [item.key, item]));
  const position = item => columns.find(list => list.includes(item)).indexOf(item);
  const sortedLinks = [...flows.links].sort((a, b) => position(byKey.get(a.source)) - position(byKey.get(b.source)) || position(byKey.get(a.target)) - position(byKey.get(b.target)));
  const bands = [];
  for (const item of sortedLinks) {
    const source = byKey.get(item.source);
    const target = byKey.get(item.target);
    const h = Math.max(1, item.value * scale);
    const y0 = source.y + source.offsetOut;
    const y1 = target.y + target.offsetIn;
    source.offsetOut += h;
    target.offsetIn += h;
    const x0 = X[source.column] + BAR;
    const x1 = X[target.column];
    const mid = (x0 + x1) / 2;
    const colour = target.column === 'right' ? colourOf(target) : colourOf(source);
    bands.push(`<path d="M${x0} ${y0.toFixed(1)} C${mid} ${y0.toFixed(1)} ${mid} ${y1.toFixed(1)} ${x1} ${y1.toFixed(1)} L${x1} ${(y1 + h).toFixed(1)} C${mid} ${(y1 + h).toFixed(1)} ${mid} ${(y0 + h).toFixed(1)} ${x0} ${(y0 + h).toFixed(1)} Z" style="fill:${colour};opacity:.22"></path>`);
  }
  const labelFor = item => {
    const ratio = item.value / total;
    const share = formatPercent(ratio, { decimals: ratio < 0.1 ? 1 : 0 });
    return { name: short(item.label), value: item.column === 'middle' ? money(item.value) : t('flows.share', { amount: money(item.value), percent: share }) };
  };
  const ariaAccounts = columns[1].map(item => item.label).join(', ');
  const net = round2(flows.income - flows.spent);
  const aria = t('flows.svgLabel', { month: formatDate(month, 'month'), income: money(flows.income), spent: money(flows.spent), accounts: ariaAccounts, balance: net >= 0 ? t('flows.svgKept', { amount: money(net) }) : t('flows.svgDrawn', { amount: money(-net) }) });
  return html`<svg viewBox="0 0 ${W} ${Math.ceil(height + 8)}" style="width:100%;height:auto;display:block" role="img" aria-label="${aria}">
    <g aria-hidden="true">
      ${raw(bands.join(''))}
      ${flows.nodes.map(item => html`<rect x="${X[item.column]}" y="${item.y.toFixed(1)}" width="${BAR}" height="${item.h.toFixed(1)}" rx="3" style="fill:${colourOf(item)}"></rect>`)}
      <g style="font:600 15px var(--font-sans);fill:var(--ink)">
        ${flows.nodes.map(item => {
          const text = labelFor(item);
          const x = X[item.column] + BAR + 12;
          const y = item.y + Math.min(item.h, SLOT) / 2;
          return html`<text x="${x}" y="${(y - 2).toFixed(1)}" style="${HALO}${item.kind === 'left' ? ';fill:var(--inflow)' : ''}">${text.name}</text><text x="${x}" y="${(y + 16).toFixed(1)}" class="qz-amount" style="${HALO};font-weight:400;font-size:13px;fill:var(--ink-muted)">${text.value}</text>`;
        })}
      </g>
    </g>
  </svg>`;
}

// ---------------------------------------------------------------- tables

function sumByLabel(items, flow) {
  const map = new Map();
  for (const item of items) if (item.flow === flow) map.set(item.category, (map.get(item.category) || 0) + item.value);
  return [...map].map(([label, value]) => ({ label, value: round2(value) })).sort((a, b) => b.value - a.value);
}

function tables(flows) {
  const ins = sumByLabel(flows.items, 'income');
  const outs = sumByLabel(flows.items, 'expense');
  const accounts = new Map();
  for (const item of flows.items) {
    const row = accounts.get(item.account.key) || { label: item.account.label, in: 0, out: 0 };
    row[item.flow === 'income' ? 'in' : 'out'] += item.value;
    accounts.set(item.account.key, row);
  }
  const simple = (title, list, none) => html`<div class="qz-mb-flowtable"><h3 class="label">${title}</h3>${list.length ? html`<table class="hz-table hz-table--compact" style="min-width:0">
      <thead><tr><th scope="col">${t('flows.colCategory')}</th><th scope="col" class="is-num">${t('flows.colAmount')}</th></tr></thead>
      <tbody>${list.map(row => html`<tr><th scope="row" class="qz-mb-rowhead">${categoryLabel(row.label)}</th><td class="is-num qz-amount" data-amount>${money(row.value)}</td></tr>`)}
        <tr><th scope="row" class="qz-mb-rowhead">${t('flows.total')}</th><td class="is-num qz-amount" data-amount><strong>${money(list.reduce((sum, row) => sum + row.value, 0))}</strong></td></tr></tbody></table>` : html`<p class="small hz-muted">${none}</p>`}</div>`;
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="flow-table-h">
    <h2 class="heading" id="flow-table-h">${t('flows.tableTitle')}</h2>
    <div class="qz-mb-flowtables">
      ${simple(t('flows.tableIn'), ins, t('flows.noneIn'))}
      ${simple(t('flows.tableOut'), outs, t('flows.noneOut'))}
      <div class="qz-mb-flowtable qz-mb-flowtable--wide"><h3 class="label">${t('flows.tableAccounts')}</h3><table class="hz-table hz-table--compact" style="min-width:0">
        <thead><tr><th scope="col">${t('flows.colAccount')}</th><th scope="col" class="is-num">${t('flows.colInShort')}</th><th scope="col" class="is-num">${t('flows.colOutShort')}</th><th scope="col" class="is-num hz-hide-phone">${t('flows.colNet')}</th></tr></thead>
        <tbody>${[...accounts.values()].sort((a, b) => b.in + b.out - a.in - a.out).map(row => html`<tr><th scope="row" class="qz-mb-rowhead">${row.label}</th><td class="is-num qz-amount" data-amount>${money(row.in)}</td><td class="is-num qz-amount" data-amount>${money(row.out)}</td><td class="is-num qz-amount hz-hide-phone" data-amount>${money(round2(row.in - row.out), { sign: true })}</td></tr>`)}</tbody></table></div>
    </div>
  </section>`;
}

function transfersCard(rows, month) {
  const accounts = store.ledger?.accounts || [];
  const pairs = new Map();
  for (const txn of rows) {
    if (L().flowOf(txn) !== 'transfer') continue;
    const value = homeAmount(txn);
    if (value === null) continue;
    const from = accountOf(txn, accounts);
    const to = accountOf(txn, accounts, { target: true });
    const key = `${from.key}→${to.key}`;
    const row = pairs.get(key) || { from: from.label, to: to.label, count: 0, value: 0 };
    row.count += 1;
    row.value += value;
    pairs.set(key, row);
  }
  const list = [...pairs.values()].sort((a, b) => b.value - a.value);
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="flow-tr-h">
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap"><h2 class="heading" id="flow-tr-h">${t('flows.transfersTitle')}</h2><span class="small hz-muted">${t('flows.transfersSub')}</span></div>
    ${list.length ? html`<div class="hz-tablewrap" style="border:0"><table class="hz-table" style="min-width:0">
      <thead><tr><th scope="col">${t('flows.colFrom')}</th><th scope="col">${t('flows.colTo')}</th><th scope="col" class="is-num hz-hide-phone">${t('flows.colEntries')}</th><th scope="col" class="is-num">${t('flows.colAmount')}</th></tr></thead>
      <tbody>${list.map(row => html`<tr><td style="overflow-wrap:anywhere">${row.from}</td><td style="overflow-wrap:anywhere">${row.to}</td><td class="is-num hz-hide-phone">${row.count}</td><td class="is-num qz-amount" data-amount>${money(round2(row.value))}</td></tr>`)}</tbody>
    </table></div>` : html`<p class="small hz-muted">${t('flows.transfersNone', { month: formatDate(month, 'month') })}</p>`}
  </section>`;
}

function phoneBars(flows) {
  const outs = sumByLabel(flows.items, 'expense');
  const left = round2(flows.income - flows.spent);
  const base = Math.max(flows.income, flows.spent) || 1;
  const items = outs.slice(0, 6).map(row => ({ label: categoryLabel(row.label), value: row.value, text: money(row.value) }));
  if (left > 0) items.push({ label: t('flows.leftOver'), value: left, text: money(left), color: SERIES.in });
  return html`<div class="hz-only-phone" style="display:flex;flex-direction:column;gap:12px" role="group" aria-label="${t('flows.phoneLabel')}">${hbars(items, { max: base })}</div>`;
}

function monthPicker(month) {
  const current = monthStart(today());
  const options = Array.from({ length: 13 }, (_, index) => addMonths(current, -index));
  if (!options.includes(month)) options.push(month);
  return html`<select class="hz-select" name="flow-month" aria-label="${t('flows.month')}">${options.map(item => html`<option value="${item.slice(0, 7)}" ${item === month ? raw('selected') : ''}>${item === current ? t('flows.thisMonth', { month: formatDate(item, 'month') }) : formatDate(item, 'monthYear')}</option>`)}</select>`;
}

export default {
  title: () => t('flows.title'),
  render(ctx) {
    const month = selectedMonth(ctx);
    const rows = inRange(transactions(), monthRange(month));
    const flows = buildFlows(rows);
    const missing = missingRates(rows);
    const monthName = formatDate(month, 'month');
    return html`<div class="qz-mb-page">
      ${moneyTools('flows', monthPicker(month))}
      ${missing.length ? html`<div class="hz-notice hz-notice--info">${icon('info')}<span>${t('moneyB.missingRates', { currencies: missing.join(', ') })}</span></div>` : ''}
      ${flows.items.length ? html`
        <section class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-labelledby="flow-h">
          <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap">
            <div style="display:flex;flex-direction:column;gap:4px"><h2 class="heading" id="flow-h">${t('flows.heading', { month: monthName })}</h2><span class="small hz-muted">${t('flows.sub')}</span></div>
            <span class="small qz-amount" data-amount><strong>${t('flows.cameIn', { amount: money(flows.income) })}</strong></span>
          </div>
          <div class="hz-hide-phone qz-mb-sankey">
            <div class="qz-mb-sankey__cols" aria-hidden="true"><span>${t('flows.colIn')}</span><span>${t('flows.colAccounts')}</span><span>${t('flows.colOut')}</span></div>
            ${sankey(flows, month)}
          </div>
          ${phoneBars(flows)}
        </section>
        ${tables(flows)}`
        : emptyState({ title: t('flows.emptyTitle', { month: monthName }), text: t('flows.emptyText'), actionLabel: t('flows.emptyAction'), href: '/app/new', iconName: 'waves' })}
      ${transfersCard(rows, month)}
    </div>`;
  },
  mount(root, ctx) {
    useStyles();
    const off = on(root, 'change', 'select[name="flow-month"]', (event, select) => ctx.navigate(`/app/money/flows?month=${select.value}`, { replace: true }));
    return () => off();
  },
};
