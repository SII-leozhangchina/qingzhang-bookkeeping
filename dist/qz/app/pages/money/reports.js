// My money › Reports — design: canvas/Reports.dc.html.
// Period from the URL: ?month=YYYY-MM (default: the last full month),
// ?year=YYYY, or ?from=YYYY-MM-DD&to=YYYY-MM-DD. Every amount is in the home
// currency through money.js totals()/convert(); entries with no exchange rate
// are left out and named. Category breakdown = single-hue labelled bars.

import { t, register, formatDate, formatPercent, formatMoney } from '../../../shared/i18n.js';
import { html, raw, icon, status, emptyState, on, download, toast } from '../../ui.js';
import { store } from '../../store.js';
import { lineChart, columnChart, bindCharts, SERIES } from '../../charts.js';
import { L, today, transactions, inRange, totals, monthRange, spendByCategory, categoryLabel, categoryIcon, txnRow, homeCurrency, flowLabel, convert } from '../../money.js';
import { moneyTools } from './tabs.js';
import { money, addMonths, monthStart, lastMonths, parseMonth, daysBetween, analytics, homeAmount, missingRates, csvCell, useStyles } from './_money-b-shared.js';
import { computeCategoryMovers, computeRecurringCommitments } from './_insights-assist.js';
import strings from './reports.i18n.js';

register(strings);

let customOpen = false;

// ---------------------------------------------------------------- period

function resolvePeriod(query) {
  const now = today();
  const current = monthStart(now);
  const year = query.get('year');
  const from = query.get('from');
  const to = query.get('to');
  if (from && to && L().validDate(from) && L().validDate(to) && from <= to) {
    const previous = L().previousRange(from, to);
    return { kind: 'custom', from, to, value: `c:${from}:${to}`, label: t('reports.customRange', { from: formatDate(from, 'medium'), to: formatDate(to, 'medium') }), previous, previousLabel: t('reports.prevPeriod'), slug: `${from}_${to}` };
  }
  if (/^\d{4}$/.test(year || '')) {
    const thisYear = year === now.slice(0, 4);
    const range = { from: `${year}-01-01`, to: thisYear ? now : `${year}-12-31` };
    return { kind: 'year', ...range, value: `y:${year}`, label: thisYear ? t('reports.yearSoFar', { year }) : year, previous: L().previousRange(range.from, range.to, true), previousLabel: String(Number(year) - 1), slug: year };
  }
  const month = parseMonth(query.get('month')) || addMonths(current, -1);
  const range = monthRange(month);
  const previousMonthStart = addMonths(month, -1);
  if (month === current) {
    const periods = analytics().comparisonPeriods(now, 'month', now);
    return { kind: 'month', from: periods.current.from, to: periods.current.to, value: `m:${month.slice(0, 7)}`, label: t('reports.thisMonth', { month: formatDate(month, 'month') }), previous: periods.previous, previousLabel: formatDate(previousMonthStart, 'month'), slug: month.slice(0, 7), month };
  }
  return { kind: 'month', ...range, value: `m:${month.slice(0, 7)}`, label: formatDate(month, 'monthYear'), previous: monthRange(previousMonthStart), previousLabel: formatDate(previousMonthStart, 'month'), slug: month.slice(0, 7), month };
}

function periodOptions(period) {
  const now = today();
  const current = monthStart(now);
  const options = [{ value: `m:${current.slice(0, 7)}`, label: t('reports.thisMonth', { month: formatDate(current, 'month') }) }];
  for (let index = 1; index <= 12; index += 1) {
    const month = addMonths(current, -index);
    options.push({ value: `m:${month.slice(0, 7)}`, label: formatDate(month, 'monthYear') });
  }
  const year = now.slice(0, 4);
  options.push({ value: `y:${year}`, label: t('reports.yearSoFar', { year }) }, { value: `y:${Number(year) - 1}`, label: String(Number(year) - 1) });
  if (!options.some(option => option.value === period.value)) options.push({ value: period.value, label: period.label });
  options.push({ value: 'custom', label: t('reports.custom') });
  return html`<select class="hz-select" name="report-period" aria-label="${t('reports.period')}">${options.map(option => html`<option value="${option.value}" ${option.value === period.value ? raw('selected') : ''}>${option.label}</option>`)}</select>`;
}

// ---------------------------------------------------------------- data

function trend(rows, period) {
  const days = daysBetween(period.from, period.to);
  const labels = [];
  const ins = [];
  const outs = [];
  if (days <= 62) {
    for (let index = 0; index < days; index += 1) {
      const date = L().dayOffset(period.from, index);
      const sums = totals(rows.filter(txn => txn.date === date));
      const day = Number(date.slice(8));
      labels.push(index === 0 || index === days - 1 || day % 5 === 1 ? String(day) : '');
      ins.push(sums.in);
      outs.push(sums.out);
    }
  } else {
    let month = monthStart(period.from);
    while (month <= period.to) {
      const range = monthRange(month);
      const sums = totals(inRange(rows, { from: range.from < period.from ? period.from : range.from, to: range.to > period.to ? period.to : range.to }));
      labels.push(formatDate(month, 'monthShort'));
      ins.push(sums.in);
      outs.push(sums.out);
      month = addMonths(month, 1);
    }
  }
  return { labels, ins, outs };
}

function merchants(rows) {
  const groups = new Map();
  for (const txn of rows) {
    if (L().flowOf(txn) !== 'expense') continue;
    const value = homeAmount(txn);
    if (value === null) continue;
    const name = txn.merchant || '';
    const group = groups.get(name) || { name, amount: 0, count: 0 };
    group.amount += value;
    group.count += 1;
    groups.set(name, group);
  }
  return [...groups.values()].map(group => ({ ...group, amount: Math.round(group.amount * 100) / 100 })).sort((a, b) => b.amount - a.amount);
}

function compare(rows, previousRows) {
  const now = new Map(spendByCategory(rows).map(group => [group.label, group]));
  const before = new Map(spendByCategory(previousRows).map(group => [group.label, group]));
  const labels = [...new Set([...now.keys(), ...before.keys()])];
  return labels.map(label => {
    const current = now.get(label)?.amount || 0;
    const previous = before.get(label)?.amount || 0;
    return { label, current, previous, delta: Math.round((current - previous) * 100) / 100, percent: previous ? (current - previous) / previous : null };
  }).sort((a, b) => b.current - a.current || b.previous - a.previous);
}

function summaryData(period, rows, previousRows) {
  const sums = totals(rows);
  const before = totals(previousRows);
  return {
    format: 'clear-track-report', version: 1, currency: homeCurrency(),
    period: { kind: period.kind, from: period.from, to: period.to },
    previous: { from: period.previous?.from || '', to: period.previous?.to || '', moneyIn: before.in, moneyOut: before.out, leftOver: before.net },
    moneyIn: sums.in, moneyOut: sums.out, leftOver: sums.net, savingsRate: sums.in ? Math.round(sums.net / sums.in * 10000) / 10000 : null,
    entries: rows.length,
    categories: compare(rows, previousRows).map(row => ({ category: row.label, name: categoryLabel(row.label), amount: row.current, previous: row.previous })),
    income: spendByCategory(rows, 'income').map(row => ({ category: row.label, name: categoryLabel(row.label), amount: row.amount })),
    topMerchants: merchants(rows).slice(0, 10),
    leftOutCurrencies: missingRates(rows),
    generatedAt: new Date().toISOString(),
  };
}

function csvFor(rows) {
  const currency = homeCurrency();
  const header = [t('reports.csvDate'), t('reports.csvTime'), t('reports.csvMerchant'), t('reports.csvCategory'), t('reports.csvFlow'), t('reports.csvAmount'), t('reports.csvCurrency'), t('reports.csvHome', { currency }), t('reports.csvAccount'), t('reports.csvTarget'), t('reports.csvNote'), t('reports.csvChecked')];
  const lines = [header.map(cell => csvCell(cell)).join(',')];
  for (const txn of L().sort(rows, 'date-asc')) {
    const converted = convert(txn.amount, txn.currency || 'CNY');
    lines.push([
      csvCell(txn.date, { text: false }), csvCell(String(txn.time || '').slice(11, 16), { text: false }), csvCell(txn.merchant), csvCell(categoryLabel(txn.category)),
      csvCell(flowLabel(L().flowOf(txn))), csvCell(Number(txn.amount).toFixed(2), { text: false }), csvCell(txn.currency, { text: false }),
      csvCell(converted === null ? '' : converted.toFixed(2), { text: false }), csvCell(txn.account), csvCell(txn.targetAccount || ''), csvCell(txn.note || ''),
      csvCell(txn.confirmed === false ? t('reports.no') : t('reports.yes')),
    ].join(','));
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------- render

function changeFoot(now, before, period, { lowerIsGood = false } = {}) {
  const delta = Math.round((now - before) * 100) / 100;
  if (!delta) return html`<span class="hz-kpi__foot">${t('reports.same', { period })}</span>`;
  const good = lowerIsGood ? delta < 0 : false;
  return html`<span class="hz-kpi__foot"${good ? raw(' style="color:var(--inflow)"') : ''}>${good ? icon('trending-down', { size: 'sm' }) : ''}${delta > 0 ? t('reports.more', { amount: money(delta), period }) : t('reports.less', { amount: money(-delta), period })}</span>`;
}

function kpis(period, rows, previousRows) {
  const sums = totals(rows);
  const before = totals(previousRows);
  const spend = spendByCategory(rows);
  const top = spend[0];
  return html`<div class="hz-kpis">
    <div class="hz-kpi"><span class="hz-kpi__label">${icon('arrow-down-left')}${t('reports.kpiIn')}</span><span class="hz-kpi__value">${money(sums.in)}</span>${changeFoot(sums.in, before.in, period.previousLabel)}</div>
    <div class="hz-kpi"><span class="hz-kpi__label">${icon('arrow-up-right')}${t('reports.kpiOut')}</span><span class="hz-kpi__value">${money(sums.out)}</span>${changeFoot(sums.out, before.out, period.previousLabel, { lowerIsGood: true })}</div>
    <div class="hz-kpi"><span class="hz-kpi__label">${icon('piggy-bank')}${t('reports.kpiLeft')}</span><span class="hz-kpi__value"${sums.net > 0 ? raw(' style="color:var(--inflow)"') : ''}>${money(sums.net, { sign: true })}</span><span class="hz-kpi__foot">${sums.in ? t('reports.rate', { percent: formatPercent(sums.net / sums.in, { decimals: 1 }) }) : t('reports.noIncome')}</span></div>
    <div class="hz-kpi"><span class="hz-kpi__label">${icon('chart-pie')}${t('reports.kpiBiggest')}</span><span class="hz-kpi__value" style="font-size:22px;line-height:30px">${top ? categoryLabel(top.label) : t('reports.none')}</span><span class="hz-kpi__foot">${top && sums.out ? t('reports.shareOfSpend', { percent: formatPercent(top.amount / sums.out) }) : ''}</span></div>
  </div>`;
}

/** The design's "Where it went": total spent, then one table of categories against the period before.
 *  A single-hue bar under each name replaces the multi-colour donut (validated palette rule). */
function whereCard(period, rows, previousRows) {
  const list = compare(rows, previousRows).filter(row => row.current).slice(0, 10);
  const spent = totals(rows).out;
  const max = list[0]?.current || 1;
  const nowLabel = period.kind === 'month' ? formatDate(period.month || period.from, 'month') : t('reports.colNow');
  const beforeLabel = period.kind === 'month' ? period.previousLabel : t('reports.colBefore');
  const href = label => `/app/money?category=${encodeURIComponent(`expense|${label}`)}&from=${period.from}&to=${period.to}`;
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:14px;min-width:0" aria-labelledby="rep-where-h">
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap"><h2 class="heading" id="rep-where-h">${t('reports.whereTitle')}</h2>${list.length ? html`<span class="small hz-muted">${t('reports.whereHint')}</span>` : ''}</div>
    ${list.length ? html`
      <div style="display:flex;flex-direction:column;gap:2px"><span class="small hz-muted">${t('reports.whereSpent')}</span><span class="figure qz-amount" data-amount>${money(spent)}</span>${period.previous ? html`<span class="small hz-muted">${t('reports.compareBoth', { current: t('reports.customRange', { from: formatDate(period.from, 'short'), to: formatDate(period.to, 'short') }), previous: t('reports.customRange', { from: formatDate(period.previous.from, 'short'), to: formatDate(period.previous.to, 'short') }) })}</span>` : ''}</div>
      <div class="hz-tablewrap" style="border:0">
        <table class="hz-table qz-spending" style="min-width:0">
          <thead><tr><th scope="col">${t('reports.colCategory')}</th><th scope="col" class="is-num">${nowLabel}</th><th scope="col" class="is-num hz-hide-phone">${beforeLabel}</th><th scope="col" class="is-num">${t('reports.colChange')}</th></tr></thead>
          <tbody>${list.map(row => html`<tr>
            <th scope="row" class="qz-mb-rowhead"><span style="display:flex;flex-direction:column;gap:6px;min-width:0"><a class="qz-mb-barlink" href="${href(row.label)}">${categoryLabel(row.label)}</a><span class="hz-progress hz-progress--sm" aria-hidden="true"><span style="width:${Math.max(2, row.current / max * 100).toFixed(1)}%"></span></span></span></th>
            <td class="is-num qz-amount" data-amount>${money(row.current)}</td>
            <td class="is-num hz-hide-phone qz-amount" data-amount>${money(row.previous)}</td>
            <td class="is-num"><span class="qz-change-label">${t('reports.colChange')}</span><span>${row.percent === null ? t('reports.changeNew') : `${row.percent > 0 ? '+' : ''}${formatPercent(row.percent)}`}</span><span class="small hz-muted qz-amount" style="display:block" data-amount>${money(row.delta, { sign: true })}</span></td>
          </tr>`)}</tbody>
        </table>
      </div>` : html`<p class="small hz-muted">${t('reports.whereNone')}</p>`}
  </section>`;
}

function monthsCard(period) {
  const months = lastMonths(6, period.to);
  const sums = months.map(month => totals(inRange(transactions(), monthRange(month))));
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="rep-months-h">
    <h2 class="heading" id="rep-months-h">${t('reports.monthsTitle')}</h2>
    <div class="qz-mb-chartbox">${columnChart({ labels: months.map(month => formatDate(month, 'monthShort')), series: [{ key: 'in', label: t('flow.income'), values: sums.map(row => row.in), color: SERIES.in }, { key: 'out', label: t('flow.expense'), values: sums.map(row => row.out), color: SERIES.out }], format: value => money(value), ariaLabel: t('reports.monthsLabel', { from: formatDate(months[0], 'monthYear'), to: formatDate(months.at(-1), 'monthYear') }) })}</div>
  </section>`;
}

function merchantsCard(rows) {
  const list = merchants(rows).slice(0, 8);
  if (!list.length) return '';
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="rep-merch-h">
    <h2 class="heading" id="rep-merch-h">${t('reports.merchantsTitle')}</h2>
    <div class="hz-tablewrap" style="border:0"><table class="hz-table" style="min-width:0">
      <thead><tr><th scope="col">${t('reports.colMerchant')}</th><th scope="col" class="is-num">${t('reports.colEntries')}</th><th scope="col" class="is-num">${t('reports.colAmount')}</th></tr></thead>
      <tbody>${list.map(item => html`<tr><th scope="row" class="qz-mb-rowhead">${item.name}</th><td class="is-num">${item.count}</td><td class="is-num qz-amount" data-amount>${money(item.amount)}</td></tr>`)}</tbody>
    </table></div>
  </section>`;
}

function moversCard(period, rows, previousRows) {
  if (!period.previous) return '';
  const movers = computeCategoryMovers({
    current: spendByCategory(rows),
    previous: spendByCategory(previousRows),
    limit: 4,
  });
  const href = label => `/app/money?category=${encodeURIComponent(`expense|${label}`)}&from=${period.from}&to=${period.to}`;
  const moverRow = (item, saving) => {
    const pctText = item.isNew
      ? t('reports.changeNew')
      : item.isGone
        ? t('reports.moversGone')
        : `${item.percent > 0 ? '+' : ''}${formatPercent(item.percent)}`;
    return html`<div class="qz-mb-mover">
      <div class="qz-mb-mover__left">
        <a class="qz-mb-barlink label" href="${href(item.label)}">${categoryLabel(item.label)}</a>
        <span class="small hz-muted qz-amount" data-amount>${t('reports.moversPair', { before: money(item.previous), now: money(item.current) })}</span>
      </div>
      <div class="qz-mb-mover__right">
        <strong class="small qz-amount" data-amount${saving ? raw(' style="color:var(--inflow)"') : ''}>${money(item.delta, { sign: true })}</strong>
        <span class="small hz-muted">${pctText}</span>
      </div>
    </div>`;
  };
  return html`<section class="hz-card" id="rep-movers" style="display:flex;flex-direction:column;gap:14px;min-width:0" aria-labelledby="rep-movers-h">
    <h2 class="heading" id="rep-movers-h">${t('reports.moversTitle', { period: period.previousLabel })}</h2>
    ${movers.hasChanges ? html`<div class="qz-mb-movers">
      <div class="qz-mb-moverlist">
        <span class="small hz-muted" style="font-weight:600;display:flex;align-items:center;gap:6px">${icon('trending-up', { size: 'sm' })}${t('reports.moversUp')}</span>
        ${movers.increases.length ? movers.increases.map(item => moverRow(item, false)) : html`<span class="small hz-muted">${t('reports.moversEmptyGroup')}</span>`}
      </div>
      <div class="qz-mb-moverlist">
        <span class="small hz-muted" style="font-weight:600;display:flex;align-items:center;gap:6px;color:var(--inflow)">${icon('trending-down', { size: 'sm' })}${t('reports.moversDown')}</span>
        ${movers.decreases.length ? movers.decreases.map(item => moverRow(item, true)) : html`<span class="small hz-muted">${t('reports.moversEmptyGroup')}</span>`}
      </div>
    </div>` : html`<p class="small hz-muted">${t('reports.moversNone', { period: period.previousLabel })}</p>`}
  </section>`;
}

function recurringBadge(st) {
  if (st?.logged) return status('ok', t('reports.recurringStatusLogged'), 'check');
  if (st?.overdue) return status('danger', t('reports.recurringStatusOverdue'), 'clock');
  if (st?.dueToday) return status('pending', t('reports.recurringStatusDueToday'), 'clock');
  if (st?.dueSoon) return status('info', t('reports.recurringStatusDueSoon'), 'calendar');
  return status('neutral', t('reports.recurringStatusUpcoming'), 'calendar');
}

function recurringCard() {
  const summary = computeRecurringCommitments({
    templates: store.ledger?.templates || [],
    transactions: transactions(),
    todayStr: today(),
    convert,
  });
  return html`<section class="hz-card" id="rep-recurring" style="display:flex;flex-direction:column;gap:14px;min-width:0" aria-labelledby="rep-rec-h">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
      <h2 class="heading" id="rep-rec-h">${t('reports.recurringTitle')}</h2>
      <a class="hz-textbtn" href="/app/money/forecast">${t('moneyTabs.forecast')}${icon('chevron-right', { size: 'sm' })}</a>
    </div>
    ${summary.count ? html`
      <div style="display:flex;flex-direction:column;gap:4px">
        <span class="figure qz-amount" data-amount>${t('reports.recurringPerMonth', { amount: money(summary.monthlyOut) })}</span>
        <span class="small hz-muted">${t('reports.recurringProgress', { logged: summary.loggedCount, total: summary.inCycle })}${summary.dueCount ? ` · ${t('reports.recurringDueSummary', { count: summary.dueCount })}` : ''}</span>
        ${summary.monthlyIn > 0 ? html`<span class="small" style="color:var(--inflow)">${t('reports.recurringIncomeNote', { amount: money(summary.monthlyIn) })}</span>` : ''}
      </div>
      <div>
        ${summary.items.slice(0, 8).map(item => html`<div class="qz-mb-recrow">
          <span class="qz-mb-recrow__main">
            <span class="hz-cat hz-cat--sm${item.flow === 'income' ? ' hz-cat--in' : ''}">${icon(categoryIcon(item.category, item.flow))}</span>
            <span class="qz-mb-recrow__text">
              <span class="qz-mb-recrow__name">${item.name}</span>
              <span class="small hz-muted">${t('reports.recurring' + item.cadence[0].toUpperCase() + item.cadence.slice(1))}${item.category ? ` · ${categoryLabel(item.category)}` : ''}</span>
            </span>
          </span>
          <span class="qz-mb-recrow__end">
            ${recurringBadge(item.status)}
            <strong class="small qz-amount" data-amount>${formatMoney(item.amount, item.currency)}</strong>
          </span>
        </div>`)}
      </div>` : html`<p class="small hz-muted">${t('reports.recurringEmpty')}</p>`}
  </section>`;
}

function biggestCard(rows) {
  const list = rows.filter(txn => L().flowOf(txn) === 'expense' && homeAmount(txn) !== null).sort((a, b) => homeAmount(b) - homeAmount(a)).slice(0, 7);
  if (!list.length) return '';
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:6px;padding-bottom:8px" aria-labelledby="rep-big-h">
    <h2 class="heading" id="rep-big-h">${t('reports.biggestTitle')}</h2>
    <div class="hz-txns">${list.map(txn => txnRow(txn, { showDate: true }))}</div>
  </section>`;
}

function customForm(period) {
  if (!customOpen && period.kind !== 'custom') return '';
  return html`<form class="hz-card qz-mb-custom" data-custom-form novalidate aria-label="${t('reports.custom')}">
    <label class="hz-field"><span class="hz-label">${t('reports.from')}</span><input class="hz-input" type="date" name="from" value="${period.kind === 'custom' ? period.from : period.from}"></label>
    <label class="hz-field"><span class="hz-label">${t('reports.to')}</span><input class="hz-input" type="date" name="to" value="${period.to}"></label>
    <button class="hz-btn hz-btn--primary" type="submit">${t('reports.show')}</button>
  </form>`;
}

export default {
  title: () => t('reports.title'),
  render(ctx) {
    const period = resolvePeriod(ctx.query);
    const all = transactions();
    const rows = inRange(all, period);
    const previousRows = period.previous ? inRange(all, period.previous) : [];
    const missing = missingRates(rows);
    const hasData = rows.length > 0;
    const data = trend(rows, period);
    return html`<div class="qz-mb-page">
      ${moneyTools('reports', html`${periodOptions(period)}<a class="hz-btn hz-btn--secondary" href="/app/money/assets?from=${period.from}&amp;to=${period.to}">${icon('trending-up')}${t('moneyTabs.assets')}</a>${hasData ? html`<button class="hz-btn hz-btn--secondary" type="button" data-action="csv">${icon('download')}${t('reports.csv')}</button><button class="hz-btn hz-btn--secondary" type="button" data-action="json">${icon('file-down')}${t('reports.json')}</button>` : ''}`)}
      ${customForm(period)}
      ${missing.length ? html`<div class="hz-notice hz-notice--info">${icon('info')}<span>${t('moneyB.missingRates', { currencies: missing.join(', ') })}</span></div>` : ''}
      ${hasData ? html`
        ${kpis(period, rows, previousRows)}
        <div class="hz-pair">${whereCard(period, rows, previousRows)}${monthsCard(period)}</div>
        <div class="hz-pair">${moversCard(period, rows, previousRows)}${recurringCard()}</div>
        <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="rep-trend-h">
          <h2 class="heading" id="rep-trend-h">${t('reports.trendTitle')} <span class="small hz-muted" style="font-weight:400">· ${period.label}</span></h2>
          ${lineChart({ labels: data.labels, series: [{ key: 'in', label: t('flow.income'), values: data.ins, color: SERIES.in, area: true }, { key: 'out', label: t('flow.expense'), values: data.outs, color: SERIES.out }], format: value => money(value), axisFormat: value => money(value, { decimals: 0 }), ariaLabel: t('reports.trendLabel', { period: period.label }) })}
        </section>
        <div class="hz-pair">${merchantsCard(rows)}${biggestCard(rows)}</div>`
        : html`${emptyState({ title: t('reports.emptyTitle', { period: period.label }), text: t('reports.emptyText'), actionLabel: t('reports.emptyAction'), href: '/app/new', iconName: 'chart-column' })}${recurringCard()}`}
    </div>`;
  },
  mount(root, ctx) {
    useStyles();
    const offChart = bindCharts(root);
    const period = () => resolvePeriod(ctx.query);
    const offs = [
      on(root, 'change', 'select[name="report-period"]', (event, select) => {
        const value = select.value;
        if (value === 'custom') { customOpen = true; ctx.rerender(); root.querySelector('[data-custom-form] input[name="from"]')?.focus(); return; }
        customOpen = false;
        const [kind, a, b] = value.split(':');
        const query = kind === 'm' ? `?month=${a}` : kind === 'y' ? `?year=${a}` : `?from=${a}&to=${b}`;
        ctx.navigate(`/app/money/reports${query}`, { replace: true });
      }),
      on(root, 'submit', '[data-custom-form]', (event, form) => {
        event.preventDefault();
        const from = form.elements.from.value;
        const to = form.elements.to.value;
        if (!L().validDate(from) || !L().validDate(to) || from > to) { toast(t('reports.errRange'), { kind: 'warn' }); return; }
        customOpen = false;
        ctx.navigate(`/app/money/reports?from=${from}&to=${to}`, { replace: true });
      }),
      on(root, 'click', '[data-action="csv"]', () => {
        const current = period();
        download(`${t('reports.fileName', { period: current.slug })}.csv`, csvFor(inRange(transactions(), current)), 'text/csv;charset=utf-8');
        toast(t('reports.downloaded'));
      }),
      on(root, 'click', '[data-action="json"]', () => {
        const current = period();
        const all = transactions();
        const summary = summaryData(current, inRange(all, current), current.previous ? inRange(all, current.previous) : []);
        download(`${t('reports.fileName', { period: current.slug })}.json`, JSON.stringify(summary, null, 2), 'application/json');
        toast(t('reports.downloaded'));
      }),
    ];
    return () => { offChart(); offs.forEach(off => off()); };
  },
};
