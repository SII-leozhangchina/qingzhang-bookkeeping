// Home — design: canvas/Home.dc.html (dark/contrast variants are themes).
// Reference page for the page contract: strings in home.i18n.js, data from the
// store/selectors, every async surface has loading, empty and error states.

import { t, register, formatMoney, formatDate, formatPercent, formatToken, HIDDEN_AMOUNT, intlLocale } from '../../../shared/i18n.js';
import { amountsHidden } from '../../../shared/prefs.js';
import { FEATURES } from '../../../shared/features.js';
import { html, icon, avatar, amount, raw, status, on } from '../../ui.js';
import { api } from '../../api.js';
import { store } from '../../store.js';
import { currentUser, sessionConfig } from '../../../shared/session.js';
import { deriveInbox } from '../../inbox-items.js';
import { lineChart, hbars, bindCharts, SERIES } from '../../charts.js';
import {
  today, homeCurrency, totalBalance, needsOpeningBalance, convert, transactions, inRange, totals, monthRange, previousMonth,
  spendByCategory, categoryLabel, agentName, accounts, sorted, txnRow,
} from '../../money.js';
import { effectivePlan } from '../money/_budget-totals.js';
import { loadMoneyStyles } from '../money/_money-a-shared.js';
import strings from './home.i18n.js';
import { forecastSummary } from '../money/_forecast-summary.js';

register(strings);

let period = '6m';

const money = (value, options) => formatMoney(value, homeCurrency(), options);
const monthName = date => formatDate(date, 'month');
/** A translated sentence with one placeholder set in bold (the sentence stays whole). */
function boldIn(key, params, boldKey) {
  const MARK = '\u0000';
  const [before, after = ''] = t(key, { ...params, [boldKey]: MARK }).split(MARK);
  return html`${before}<strong>${params[boldKey]}</strong>${after}`;
}

// Group details (members, who owes whom) for the groups card and the "Owed to you" tile.
// The list API has no member names, so the first few groups are fetched once per balance.
const groupDetails = new Map(); // id → { key, status: 'loading'|'ready'|'error', data }
const detailKey = group => `${group.id}:${group.myNet}`;
const detailOf = group => {
  const entry = groupDetails.get(group.id);
  return entry?.status === 'ready' && entry.key === detailKey(group) ? entry.data : null;
};

function personName(userId, email) {
  const known = (sessionConfig()?.users || []).find(user => user.id === userId)?.name;
  return String(known || String(email || '').split('@')[0] || '').replace(/[（(][^）)]*[）)]/g, '').trim();
}

/** Other active members of a group, for its avatar stack (at most three). */
function memberAvatars(group) {
  const detail = detailOf(group);
  const me = currentUser()?.id;
  const others = (detail?.members || []).filter(member => member.status === 'active' && member.userId !== me).slice(0, 3);
  if (!others.length) return avatar(group.name, { id: group.id, size: 'sm' });
  return others.map(member => avatar(personName(member.userId, member.email), { id: member.userId, size: 'sm' }));
}

/** "Kenji, Kyoto trip": who owes me in a group, from its settle-up path. */
function debtorLine(group) {
  const detail = detailOf(group);
  const me = currentUser()?.id;
  const debtors = (detail?.settlePath || []).filter(step => step.to === me).sort((a, b) => b.amount - a.amount);
  if (!debtors.length) return t('home.kpiOwedFrom', { name: group.name });
  const member = (detail.members || []).find(item => item.userId === debtors[0].from);
  const name = personName(debtors[0].from, member?.email);
  return debtors.length > 1 ? t('home.kpiOwedWhoMore', { name, count: debtors.length - 1, group: group.name }) : t('home.kpiOwedWho', { name, group: group.name });
}

/** Group balance in the home currency when it converts, as on the design; else in the group's own. */
function groupAmount(group) {
  const home = convert(group.myNet, group.currency);
  const flow = group.myNet > 0 ? 'income' : 'expense';
  return home === null || home === undefined ? amount(group.myNet, group.currency, { flow, className: 'qz-small-amount' }) : amount(home, homeCurrency(), { flow, className: 'qz-small-amount' });
}

function overview() {
  const balance = totalBalance();
  const monthly = totals(inRange(transactions(), { ...monthRange(today()), to:today() }));
  const plan = effectivePlan().total;
  const share = plan > 0 ? monthly.out / plan : 0;
  const currency = new Intl.DisplayNames(intlLocale(), { type: 'currency' }).of(homeCurrency());
  return html`<section class="hz-card qz-overview" aria-labelledby="home-balance">
    <div class="qz-card-head">
      <h2 id="home-balance">${t('home.balance')}</h2>
      <a class="hz-textbtn hz-hide-phone" href="/app/money/accounts">${t('home.accounts', { count: accounts().length })}${icon('chevron-right', { size: 'sm' })}</a>
      ${transactions().length ? html`<a class="hz-textbtn hz-only-phone" href="/app/import">${t('layout.import')}${icon('chevron-right', { size: 'sm' })}</a>`
        : html`<a class="hz-textbtn hz-only-phone" href="/app/money/accounts">${t('moneyTabs.accounts')}${icon('chevron-right', { size: 'sm' })}</a>`}
    </div>
    <a class="qz-balance" href="/app/money/accounts">
      <strong>${balance.approximate && !amountsHidden() ? '≈' : ''}${money(balance.total)}</strong>
      <span class="small hz-muted hz-hide-phone">${currency}</span>
      <span class="small hz-muted hz-only-phone">${formatDate(today(), 'short')}</span>
    </a>
    ${needsOpeningBalance(balance.total) ? html`<a class="hz-textbtn" href="/app/money/accounts">${t('home.kpiSetOpening')}</a>` : ''}
    <div class="qz-month">
      <a href="/app/money?period=month&amp;flow=income"><span>${t('home.in')}</span><strong>${money(monthly.in)}</strong></a>
      <a href="/app/money?period=month&amp;flow=expense"><span>${t('home.out')}</span><strong>${money(monthly.out)}</strong></a>
      <a href="/app/money?period=month"><span>${t('home.net')}</span><strong class="${monthly.net > 0 ? 'qz-positive' : ''}">${money(monthly.net, { sign: true })}</strong></a>
      <a href="/app/money/budgets" class="qz-budget">
        ${plan > 0 ? html`<span>${t('home.budget')}<b>${formatPercent(share)}</b></span>
          <span aria-hidden="true" class="hz-progress hz-progress--sm${share > 1 ? ' hz-progress--over' : share >= 0.8 ? ' hz-progress--warn' : ''}"><span style="width:${Math.max(0, Math.min(100, share * 100))}%"></span></span>`
          : html`<span class="hz-textbtn">${t('home.kpiNoPlan')}${icon('chevron-right', { size: 'sm' })}</span>`}
      </a>
    </div>
  </section>`;
}

function sharedBalances() {
  const now = today();
  const groups = store.remote.groups;
  const orgs = store.remote.orgs;
  const groupList = groups.data?.groups || [];
  const orgList = orgs.data?.organizations || [];
  if (!groupList.length && !orgList.length && !FEATURES.agent) return '';
  const owed = groupList.filter(group => group.myNet > 0.004);
  const owedTop = owed.sort((a, b) => b.myNet - a.myNet)[0];
  // Groups keep their own currency (JPY for a Kyoto trip): convert before adding up.
  const owedTotal = owed.reduce((sum, group) => sum + (convert(group.myNet, group.currency) ?? 0), 0);

  const oweTotal = groupList.filter(group => group.myNet < -0.004)
    .reduce((sum, group) => sum + (convert(Math.abs(group.myNet), group.currency) ?? 0), 0);
  const sharedCount = groupList.length + orgList.length;
  const sharedLoading = groups.status === 'loading' || orgs.status === 'loading';
  const sharedFoot = oweTotal > 0.004
    ? t('home.kpiSharedOwe', { amount: money(oweTotal) })
    : sharedCount > 0
      ? t('home.kpiSharedCount', { groups: groupList.length, communities: orgList.length })
      : t('home.kpiSharedNone');

  const agent = store.qz.agent;
  const usedToday = (agent.activity || []).filter(item => item.kind === 'payment' && String(item.at).slice(0, 10) === now && item.status !== 'declined')
    .reduce((sum, item) => sum + Math.abs(Number(item.amount) || 0), 0);
  const agentShare = agent.limits.perDay ? Math.min(1, usedToday / agent.limits.perDay) : 0;

  return html`<div class="hz-kpis qz-shared-balances">
    ${owedTop ? html`<a class="hz-kpi" href="/app/group/${encodeURIComponent(owedTop.id)}" style="text-decoration:none;color:inherit"><span class="hz-kpi__label">${icon('users')}${t('home.kpiOwed')}</span><span class="hz-kpi__value" style="${owedTotal > 0 ? 'color:var(--inflow)' : ''}">${groups.status === 'loading' ? '…' : money(owedTotal)}</span><span class="hz-kpi__foot">${debtorLine(owedTop)}</span></a>` : ''}
    ${FEATURES.agent ? html`<a class="hz-kpi" href="/app/agent/wallet" style="text-decoration:none;color:inherit"><span class="hz-kpi__label">${icon('compass')}${t('home.kpiAgentWallet', { name: agentName() })}</span><span class="hz-kpi__value">${formatToken(agent.wallet.balance, agent.wallet.token)}</span>
      <span class="hz-progress hz-progress--sm"><span style="width:${(agentShare * 100).toFixed(0)}%;background:var(--agent)"></span></span><span class="hz-kpi__foot">${t('home.kpiAgentUsed', { used: formatMoney(usedToday, agent.limits.currency), limit: formatMoney(agent.limits.perDay, agent.limits.currency) })}</span></a>`
      : html`<a class="hz-kpi" href="/app/together" style="text-decoration:none;color:inherit"><span class="hz-kpi__label">${icon('heart-handshake')}${t('home.kpiShared')}</span><span class="hz-kpi__value">${sharedLoading ? '…' : sharedCount}</span><span class="hz-kpi__foot">${sharedFoot}</span></a>`}
  </div>`;
}

function flowCard() {
  const now = today();
  const lastMonth = previousMonth(now);
  let labels = [];
  let ticks = null;
  let ins = [];
  let outs = [];
  if (period === '6m') {
    const months = [];
    let cursor = lastMonth;
    for (let index = 0; index < 6; index += 1) { months.unshift(cursor); cursor = previousMonth(cursor); }
    const rows = months.map(month => totals(inRange(transactions(), monthRange(month))));
    labels = months.map(month => formatDate(month, 'monthShort'));
    ins = rows.map(row => row.in);
    outs = rows.map(row => row.out);
  } else {
    const range = monthRange(lastMonth);
    ticks = [];
    const rows = inRange(transactions(), range);
    const days = Number(range.to.slice(8));
    for (let day = 1; day <= days; day += 1) {
      const date = `${range.from.slice(0, 8)}${String(day).padStart(2, '0')}`;
      const dayTotals = totals(rows.filter(txn => txn.date === date));
      labels.push(formatDate(date, 'short'));
      ticks.push(day % 5 === 1 || day === days ? String(day) : '');
      ins.push(dayTotals.in);
      outs.push(dayTotals.out);
    }
  }
  const rangeName = t('home.range', { from: labels[0], to: labels.at(-1) });
  const periodName = period === '6m' ? rangeName : monthName(lastMonth);
  const short = value => {
    if (amountsHidden()) return HIDDEN_AMOUNT;
    const kilo = Math.abs(value) >= 1000;
    return money(kilo ? value / 1000 : value, { decimals: 0 }) + (kilo ? 'k' : '');
  };
  const hasData = ins.some(Boolean) || outs.some(Boolean);
  if (!hasData && period === '6m') return '';
  return html`<section class="hz-card qz-home-flow" aria-labelledby="home-flow-h">
    <div class="qz-card-head">
      <h2 class="heading" id="home-flow-h">${t('home.flowTitle')}</h2>
      <select name="home-period" id="home-period" aria-label="${t('home.period')}">
        <option value="6m" ${period === '6m' ? raw('selected') : ''}>${period === '6m' ? rangeName : t('home.period6m')}</option>
        <option value="month" ${period === 'month' ? raw('selected') : ''}>${t('home.periodMonth', { month: monthName(lastMonth) })}</option>
      </select>
    </div>
    ${hasData ? lineChart({ height: 160, labels, xTicks: ticks || labels, series: [{ key: 'in', label: t('flow.income'), values: ins, color: SERIES.in, area: true }, { key: 'out', label: t('flow.expense'), values: outs, color: SERIES.out }], format: value => money(value), axisFormat: short, ariaLabel: t('home.chartLabel', { period: periodName }) }) : html`<p class="small hz-muted">${t('home.noPeriod')}</p>`}
  </section>`;
}

function needsCard() {
  const items = deriveInbox().slice(0, 5);
  if (!items.length) return '';
  return html`<section class="hz-card qz-needs" aria-labelledby="home-needs-h">
    <div class="qz-card-head">
      <h2 class="heading" id="home-needs-h">${t('home.needsTitle')}</h2>
      <a class="hz-textbtn" href="/app/inbox">${t('nav.inbox')}${icon('chevron-right', { size: 'sm' })}</a>
    </div>
    ${items.map(item => html`<a class="qz-need" href="${item.href}">
      <span class="hz-cat hz-cat--sm ${item.cat}">${icon(item.icon)}</span>
      <span><strong>${item.title}</strong><span class="small hz-muted">${item.sub}</span></span>
      <span class="hz-textbtn">${item.cta}${icon('chevron-right', { size: 'sm' })}</span>
    </a>`)}
  </section>`;
}

function recentCard() {
  const rows = sorted(inRange(transactions(), {to:today()})).slice(0, 6);
  if (!rows.length) return html`<section class="hz-card qz-start">
    <h2 class="heading">${t('home.recentEmptyTitle')}</h2>
    <p class="hz-muted">${t('home.recentEmptyText')}</p>
    <div><a class="hz-btn hz-btn--primary" href="/app/import">${icon('file-down')}${t('layout.import')}</a>
      <a class="hz-btn hz-btn--secondary" href="/app/new">${icon('plus')}${t('home.add')}</a></div>
  </section>`;
  return html`<section class="hz-card qz-recent" aria-labelledby="home-recent-h">
    <div class="qz-card-head">
      <h2 class="heading" id="home-recent-h">${t('home.recentTitle')}</h2>
      <a class="hz-textbtn" href="/app/money">${t('home.allEntries')}${icon('chevron-right', { size: 'sm' })}</a>
    </div>
    <div class="hz-txns">${rows.map(txn => txnRow(txn, { recent: true, href: `/app/money/entry/${encodeURIComponent(txn.id)}?return=%2Fapp%2Fhome` }))}</div>
  </section>`;
}

/** Votes waiting for me in each community (from the community inbox). */
function votesFor(orgId) {
  return (store.remote.communities?.data?.items || []).filter(item => item.kind === 'vote' && item.communityId === orgId).length;
}

function groupsCard() {
  const groups = store.remote.groups;
  const orgs = store.remote.orgs;
  const list = groups.data?.groups || [];
  const communities = orgs.data?.organizations || [];
  if (!list.length && !communities.length && groups.status !== 'error') return '';
  let body;
  if (groups.status === 'loading' || groups.status === 'idle') body = html`<span class="hz-skel" style="height:44px;width:100%;margin:12px 0;display:block"></span>`;
  else if (groups.status === 'error') body = html`<p class="small hz-muted" style="padding:12px 0">${groups.error?.userMessage || t('state.errorBody')} <button class="hz-textbtn" type="button" data-action="retry-groups">${t('action.retry')}</button></p>`;
  else if (groups.status === 'unavailable' && !communities.length) body = html`<p class="small hz-muted" style="padding:12px 0">${t('home.groupsUnavailable')}</p>`;
  else if (!list.length && !communities.length) body = html`<p class="small hz-muted" style="padding:12px 0">${t('home.groupsEmpty')} <a class="hz-textbtn" href="/app/together/new">${t('home.groupsStart')}</a></p>`;
  else {
    // Three rows, as on the design: groups first, and the first community when there is one.
    const shownGroups = list.slice(0, communities.length ? 2 : 3);
    const shownOrgs = communities.slice(0, 3 - shownGroups.length);
    body = html`${shownGroups.map((group, index) => html`<a class="hz-li" href="/app/group/${encodeURIComponent(group.id)}" style="padding:12px 0;${index ? '' : 'border-top:0;'}min-height:0">
        <span class="hz-avatars">${memberAvatars(group)}</span>
        <span class="hz-li__main"><span class="hz-li__title">${group.name}</span><span class="hz-li__sub">${t('home.groupsMeta', { count: group.memberCount, currency: group.currency })}</span></span>
        ${Math.abs(group.myNet) > 0.004 ? groupAmount(group) : status('ok', t('status.done'))}
      </a>`)}
      ${shownOrgs.map((org, index) => {
        const votes = votesFor(org.id);
        return html`<a class="hz-li" href="/app/community/${encodeURIComponent(org.id)}" style="padding:12px 0;${shownGroups.length || index ? '' : 'border-top:0;'}min-height:0">
        <span class="hz-cat hz-cat--sm hz-cat--community">${icon('heart-handshake')}</span>
        <span class="hz-li__main"><span class="hz-li__title">${org.name}</span><span class="hz-li__sub">${t('home.communityMeta')}</span></span>
        ${votes ? html`<span class="hz-status hz-status--pending">${t('home.communityVotes', { count: votes })}</span>` : ''}
      </a>`;
      })}`;
  }
  return html`<section class="hz-card" style="padding:18px 20px 8px" aria-labelledby="home-groups-h">
    <div style="display:flex;justify-content:space-between;align-items:center"><h2 class="heading" id="home-groups-h">${t('home.groupsTitle')}</h2><a class="hz-textbtn" href="/app/together">${t('action.all')}</a></div>
    ${body}
  </section>`;
}

/** The category that went furthest over its plan in a month, or null (plans are the current ones). */
function overPlan(rows) {
  const spent = spendByCategory(rows);
  let worst = null;
  for (const [key, value] of Object.entries(store.qz.budgets?.categories || {})) {
    if (!key.startsWith('expense|')) continue;
    const plan = Number(value) || 0;
    const label = key.slice(8);
    const over = (spent.find(row => row.label === label)?.amount || 0) - plan;
    if (plan > 0 && over > 0.004 && (!worst || over > worst.over)) worst = { label, over: Math.round(over * 100) / 100 };
  }
  return worst;
}

function closedMonthCard() {
  const lastMonth = previousMonth(today());
  const rows = inRange(transactions(), monthRange(lastMonth));
  if (!rows.length) return '';
  const sums = totals(rows);
  const plan = effectivePlan(monthRange(lastMonth).from).total;
  const month = monthName(lastMonth);
  const spent = money(sums.out);
  const worst = rows.length ? overPlan(rows) : null;
  // One whole sentence per case; the "went over" variant names the category furthest over its plan.
  const cat = worst ? { name: categoryLabel(worst.label), amount: money(worst.over) } : {};
  const key = base => (worst ? `${base}Cat` : base);
  let text;
  if (!rows.length) text = t('home.closedNothing', { month });
  else if (plan) text = sums.out <= plan ? boldIn(key('home.closedUnder'), { spent, diff: money(plan - sums.out), ...cat }, 'spent') : boldIn(key('home.closedOver'), { spent, diff: money(sums.out - plan), ...cat }, 'spent');
  else text = boldIn(key('home.closedNoPlan'), { spent, income: money(sums.in), ...cat }, 'spent');
  const top = spendByCategory(rows).slice(0, 2);
  // Bars show each category's share of the month's spending, as on the design.
  const max = sums.out || top[0]?.amount || 1;
  return html`<section class="hz-card hz-card--tint" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="home-closed-h">
    <h2 class="heading" id="home-closed-h">${t('home.closedTitle', { month })}</h2>
    <p class="small" style="color:var(--ink)">${text}</p>
    ${hbars(top.map((item, index) => ({ label: categoryLabel(item.label), value: item.amount, text: money(item.amount), color: index ? SERIES.out : '' })), { max })}
    <a class="hz-textbtn" href="/app/money/reports?month=${lastMonth.slice(0, 7)}">${t('home.closedReport', { month })}${icon('chevron-right', { size: 'sm' })}</a>
  </section>`;
}

/** Fetch member details for the groups on the card (once per group balance), then re-render. */
function loadGroupDetails(ctx) {
  const list = (store.remote.groups.data?.groups || []).slice(0, 3);
  for (const group of list) {
    const key = detailKey(group);
    const entry = groupDetails.get(group.id);
    if (entry && entry.key === key) continue;
    groupDetails.set(group.id, { key, status: 'loading', data: null });
    api.groups.detail(group.id)
      .then(data => { groupDetails.set(group.id, { key, status: 'ready', data }); ctx.rerender(); })
      .catch(() => { groupDetails.set(group.id, { key, status: 'error', data: null }); });
  }
}

export default {
  title: () => t('home.title'),
  load(ctx) {
    if (store.qz.prefs.homeView === 'simple' && ctx.query.get('view') !== 'full') ctx.navigate('/app/home/simple', { replace: true });
    store.ensureRemote();
  },
  render() {
    const needs = needsCard();
    const flow = transactions().length ? flowCard() : '';
    const forecast = forecastSummary();
    const shared = sharedBalances();
    const groups = groupsCard();
    const closed = closedMonthCard();
    return html`${overview()}
      <div class="qz-dashboard${!needs && !forecast && !flow ? ' qz-one-column' : ''}">
        ${recentCard()}
        ${needs || forecast || flow ? html`<div class="qz-rail">${needs}${forecast}${flow}</div>` : ''}
      </div>
      ${shared}
      ${groups || closed ? html`<div class="qz-reports">${groups}${closed}</div>` : ''}`;
  },
  mount(root, ctx) {
    loadMoneyStyles();
    loadGroupDetails(ctx);
    const offDetails = store.subscribe(() => loadGroupDetails(ctx));
    const offChart = bindCharts(root);
    const offPeriod = on(root, 'change', '#home-period', (event, input) => { period = input.value; ctx.rerender(); });
    const offRetry = on(root, 'click', '[data-action="retry-groups"]', () => store.refreshGroups());
    return () => { offDetails(); offChart(); offPeriod(); offRetry(); };
  },
};
