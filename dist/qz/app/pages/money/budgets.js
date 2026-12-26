// My money › Budgets — design: canvas/Budgets.dc.html. Owns qz.budgets:
// { monthlyPlan, categories: { "expense|<label>": amount }, rollover,
//   alerts: { nearLimit, over }, history: { "YYYY-MM": plan } }.
// history is added by this slice so "plan vs actual" uses the plan that was
// set for each month (kept to the last 24 months), never an invented one.

import { t, register, formatDate, currencyDigits } from '../../../shared/i18n.js';
import { html, raw, icon, segmented, toggle, on, status, promptDialog, confirmDialog } from '../../ui.js';
import { store } from '../../store.js';
import { columnChart, SERIES } from '../../charts.js';
import { today, transactions, inRange, monthRange, spendByCategory, budgetFor, homeCurrency, categoryLabel, categoryIcon } from '../../money.js';
import { moneyTools } from './tabs.js';
import { money, addMonths, monthStart, lastMonths, parseMonth, runCommit, useStyles } from './_money-b-shared.js';
import { categoryRows, effectivePlan, spentIn } from './_budget-totals.js';
import { computeSafeDailyPace, computeMonthForecast } from './_insights-assist.js';
import strings from './budgets.i18n.js';

register(strings);

const HISTORY_LIMIT = 24;
const monthKey = date => date.slice(0, 7);
const budgets = () => store.qz.budgets;
const step = () => (currencyDigits(homeCurrency()) === 0 ? 1000 : 100);
const round2 = value => Math.round(value * 100) / 100;

function selectedMonth(ctx) {
  const current = monthStart(today());
  const asked = parseMonth(ctx.query.get('month'));
  return asked === addMonths(current, -1) ? asked : current;
}

/** Write a plan change and record this month's plan in history (bounded). */
function setMonthly(draft, value) {
  const section = draft.qz.budgets;
  section.monthlyPlan = value;
  const history = { ...(section.history || {}), [monthKey(today())]: value };
  const keys = Object.keys(history).sort();
  while (keys.length > HISTORY_LIMIT) delete history[keys.shift()];
  section.history = history;
}

function parseAmount(text) {
  const value = Number(String(text).replace(/[,\s]/g, ''));
  if (!Number.isFinite(value) || value < 0) return null;
  return round2(value);
}

// ---------------------------------------------------------------- render

function summaryCard(month) {
  const isCurrent = month === monthStart(today());
  const spent = spentIn(month);
  const plan = effectivePlan(month);
  const range = monthRange(month);
  const daysInMonth = Number(range.to.slice(8));
  const daysElapsed = isCurrent ? Number(today().slice(8)) : daysInMonth;
  const daysLeft = isCurrent ? daysInMonth - daysElapsed + 1 : 0;
  const share = plan.total ? spent / plan.total : 0;
  const left = round2(plan.total - spent);
  const forecast = isCurrent ? computeMonthForecast({ spent, plan: plan.total, daysElapsed, daysInMonth }) : null;
  const alerts = budgets().alerts || {};
  const catsOver = categoryRows(month).filter(row => row.plan && row.spent > row.plan).length;
  let chip;
  if (!plan.total) chip = status('neutral', t('budgets.statusNoPlan'));
  else if (spent > plan.total && alerts.over !== false) chip = status('pending', t('budgets.statusOver'), 'triangle-alert');
  else if (share >= 0.8 && alerts.nearLimit !== false && spent <= plan.total) chip = status('pending', t('budgets.statusNear'), 'gauge');
  else if (!isCurrent && catsOver) chip = status('pending', t('budgets.statusCatsOver', { count: catsOver }), 'triangle-alert');
  else chip = status('ok', t('budgets.statusOnTrack'), 'check');
  const title = isCurrent ? t('budgets.soFar', { month: formatDate(month, 'month'), days: t('budgets.daysLeft', { count: daysLeft }) }) : t('budgets.closed', { month: formatDate(month, 'month') });
  const leftText = !plan.total ? '' : left >= 0 ? (isCurrent ? t('budgets.leftToSpend', { amount: money(left) }) : t('budgets.underPlan', { amount: money(left) })) : t('budgets.overPlan', { amount: money(-left) });
  const catTotal = Object.values(budgets().categories || {}).reduce((sum, value) => sum + (Number(value) || 0), 0);
  const forecastHtml = forecast
    ? (forecast.status === 'over'
      ? html`<span class="small" id="bud-forecast">${icon('triangle-alert', { size: 'sm' })} ${t('budgets.forecastOver', { daily: money(forecast.dailyRate), projected: money(forecast.projected), over: money(forecast.delta) })}</span>`
      : forecast.status === 'onTrack'
        ? html`<span class="small hz-muted" id="bud-forecast">${t('budgets.forecastUnder', { daily: money(forecast.dailyRate), projected: money(forecast.projected), under: money(-forecast.delta) })}</span>`
        : html`<span class="small hz-muted" id="bud-forecast">${t('budgets.forecastNoPlan', { daily: money(forecast.dailyRate), projected: money(forecast.projected) })}</span>`)
    : '';
  return html`<section class="hz-card" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:24px;align-items:center" aria-labelledby="bud-plan-h">
    <div style="display:flex;flex-direction:column;gap:6px">
      <h2 class="small hz-muted" id="bud-plan-h" style="font-weight:600">${title}</h2>
      <span class="figure-xl qz-amount" data-amount>${money(spent)}</span>
      <span class="hz-muted">${plan.total ? t('budgets.spentOfPlan', { plan: money(plan.total) }) : t('budgets.spentNoPlan')}</span>
      ${isCurrent ? html`<button class="hz-textbtn" type="button" data-action="set-plan" style="align-self:flex-start">${plan.plan ? t('budgets.changePlan') : t('budgets.setPlan')}</button>` : ''}
    </div>
    <div style="display:flex;flex-direction:column;gap:10px">
      ${plan.total ? html`<div class="hz-progress${spent > plan.total ? ' hz-progress--over' : share >= 0.8 ? ' hz-progress--warn' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, Math.round(share * 100))}" aria-label="${title}"><span style="width:${Math.min(100, share * 100).toFixed(1)}%"></span></div>` : ''}
      <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center"><span class="small qz-amount" data-amount>${leftText}</span>${chip}</div>
      ${isCurrent && plan.total && left > 0 && daysLeft > 0 ? html`<span class="small hz-muted">${t('budgets.pace', { amount: money(computeSafeDailyPace({ remaining: left, daysLeft })) })}</span>` : ''}
      ${forecastHtml}
      ${plan.carry ? html`<span class="small hz-muted">${t('budgets.carry', { amount: money(plan.carry), month: formatDate(addMonths(month, -1), 'month') })}</span>` : ''}
      ${!plan.recorded && plan.total ? html`<span class="small hz-muted">${t('budgets.currentPlanUsed', { month: formatDate(month, 'month') })}</span>` : ''}
      ${catTotal ? html`<span class="small hz-muted">${t('budgets.categoryTotal', { amount: money(catTotal) })}</span>` : ''}
    </div>
  </section>`;
}

function categoryCard(month) {
  const rows = categoryRows(month);
  const alerts = budgets().alerts || {};
  const isCurrent = month === monthStart(today());
  const range = monthRange(month);
  const daysLeft = isCurrent ? Number(range.to.slice(8)) - Number(today().slice(8)) + 1 : 0;
  const prevMonthLabel = formatDate(addMonths(month, -1), 'month');
  const stepText = money(step(), { decimals: 0 });
  return html`<section class="hz-card hz-card--flush" aria-labelledby="bud-cat-h">
    <div style="display:flex;justify-content:space-between;align-items:center;padding:18px 22px 6px;gap:12px;flex-wrap:wrap"><h2 class="heading" id="bud-cat-h">${t('budgets.byCategory')}</h2>${isCurrent ? html`<span class="small hz-muted">${t('budgets.byCategoryHint')}</span>` : ''}</div>
    ${rows.length ? rows.map(row => {
      const name = categoryLabel(row.label);
      const pct = row.plan ? Math.min(100, row.spent / row.plan * 100) : (row.spent ? 100 : 0);
      const over = row.plan && row.spent > row.plan;
      const near = row.plan && !over && row.spent / row.plan >= 0.8;
      let note = row.plan ? t('budgets.noteLeft', { amount: money(row.plan - row.spent) }) : row.spent ? t('budgets.noteNoPlan') : t('budgets.noteNothing');
      if (over && alerts.over !== false) note = t('budgets.noteOver', { amount: money(row.spent - row.plan) });
      else if (near && alerts.nearLimit !== false) note = t('budgets.noteNear', { amount: money(row.plan - row.spent) });
      const daily = isCurrent && row.plan && row.plan > row.spent && daysLeft > 0
        ? computeSafeDailyPace({ remaining: row.plan - row.spent, daysLeft })
        : 0;
      const extras = [
        daily > 0 ? t('budgets.catDaily', { amount: money(daily) }) : '',
        row.carry > 0 ? t('budgets.catCarry', { amount: money(row.carry), month: prevMonthLabel }) : '',
      ].filter(Boolean);
      const bar = over ? ' hz-progress--over' : near || (!row.plan && row.spent) ? ' hz-progress--warn' : '';
      const planText = row.plan ? money(row.plan, { decimals: Number.isInteger(row.plan) ? 0 : undefined }) : t('budgets.noPlanShort');
      return html`<div class="qz-mb-budrow">
        <span class="hz-cat">${icon(categoryIcon(row.label, 'expense'))}</span>
        <div style="display:flex;flex-direction:column;gap:8px;min-width:0">
          <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><span class="label">${name}</span>
            <span class="small qz-amount" data-amount><strong>${money(row.spent)}</strong> ${isCurrent ? html`<button class="hz-textbtn qz-mb-planbtn" type="button" data-action="edit-cat" data-key="${row.key}" aria-label="${t('budgets.editCat', { name, plan: planText })}">${t('budgets.ofPlan', { plan: planText })}</button>` : html`<span class="hz-muted">${t('budgets.ofPlan', { plan: planText })}</span>`}</span></div>
          <div class="hz-progress hz-progress--sm${bar}" aria-hidden="true"><span style="width:${pct.toFixed(1)}%"></span></div>
          <span class="small${over ? '' : ' hz-muted'}">${over && alerts.over !== false ? html`${icon('triangle-alert', { size: 'sm' })} ` : ''}${[note, ...extras].join(' · ')}</span>
        </div>
        ${isCurrent ? html`<div style="display:flex;align-items:center;gap:4px"><button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-action="step" data-key="${row.key}" data-delta="-1" ${row.basePlan ? '' : raw('disabled')} aria-label="${t('budgets.lower', { name, step: stepText })}">${icon('minus')}</button><button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-action="step" data-key="${row.key}" data-delta="1" aria-label="${t('budgets.raise', { name, step: stepText })}">${icon('plus')}</button></div>` : html`<span></span>`}
      </div>`;
    }) : html`<p class="small hz-muted" style="padding:16px 22px">${t('budgets.empty')}</p>`}
  </section>`;
}

function copyCard() {
  const previous = addMonths(monthStart(today()), -1);
  const spent = spendByCategory(inRange(transactions(), monthRange(previous)));
  return html`<section class="hz-card hz-card--tint" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="bud-copy-h">
    <h2 class="heading" id="bud-copy-h">${t('budgets.copyTitle')}</h2>
    <p class="small" style="color:var(--ink)">${spent.length ? t('budgets.copyText', { month: formatDate(previous, 'month') }) : t('budgets.copyNone', { month: formatDate(previous, 'month') })}</p>
    ${spent.length ? html`<button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="copy" style="align-self:flex-start">${icon('copy')}${t('budgets.copyAction')}</button>` : ''}
  </section>`;
}

function settingsCard() {
  const section = budgets();
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:4px" aria-labelledby="bud-set-h">
    <h2 class="heading" id="bud-set-h" style="padding-bottom:6px">${t('budgets.settings')}</h2>
    ${toggle('rollover', section.rollover, t('budgets.rollover'), t('budgets.rolloverHelp'))}
    ${toggle('nearLimit', section.alerts?.nearLimit !== false, t('budgets.near'), t('budgets.nearHelp'))}
    ${toggle('over', section.alerts?.over !== false, t('budgets.over'), t('budgets.overHelp'))}
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;border-top:1px solid var(--line);padding-top:14px;flex-wrap:wrap"><span class="small hz-muted">${t('budgets.sharedNote')}</span><a class="hz-textbtn" href="/app/money/categories">${t('budgets.categoriesLink')}</a></div>
  </section>`;
}

function historyCard(month) {
  const months = lastMonths(6, month);
  const history = budgets().history || {};
  const spent = months.map(spentIn);
  const plans = months.map(item => (item === monthStart(today()) ? Number(budgets().monthlyPlan) || 0 : Number(history[monthKey(item)]) || 0));
  const hasPlans = plans.some(Boolean);
  const series = [{ key: 'out', label: t('budgets.historySpent'), values: spent, color: SERIES.out }];
  if (hasPlans) series.push({ key: 'plan', label: t('budgets.historyPlan'), values: plans, color: SERIES.neutral });
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="bud-hist-h">
    <h2 class="heading" id="bud-hist-h">${t('budgets.historyTitle')}</h2>
    <div class="qz-mb-chartbox">${columnChart({ labels: months.map(item => formatDate(item, 'monthShort')), series, format: value => money(value), ariaLabel: t('budgets.historyLabel', { from: formatDate(months[0], 'monthYear'), to: formatDate(months.at(-1), 'monthYear') }) })}</div>
    <p class="small hz-muted">${t('budgets.historyNote')}</p>
  </section>`;
}

// ---------------------------------------------------------------- actions

async function editCategory(key) {
  const label = key.slice(key.indexOf('|') + 1);
  const value = await promptDialog({
    title: t('budgets.catDialog', { name: categoryLabel(label) }),
    label: t('budgets.catLabel', { currency: homeCurrency() }),
    value: budgetFor(key) ? String(budgetFor(key)) : '',
    type: 'number',
    help: t('budgets.catHelp'),
    validate: text => (parseAmount(text) === null ? t('budgets.errAmount') : ''),
  });
  if (value === null) return;
  const amountValue = parseAmount(value);
  await runCommit(null, draft => {
    const categories = { ...(draft.qz.budgets.categories || {}) };
    if (amountValue) categories[key] = amountValue; else delete categories[key];
    draft.qz.budgets.categories = categories;
  }, amountValue ? t('budgets.saved') : t('budgets.removed'));
}

async function setPlan() {
  const value = await promptDialog({
    title: t('budgets.planDialog'),
    label: t('budgets.planLabel', { currency: homeCurrency() }),
    value: budgets().monthlyPlan ? String(budgets().monthlyPlan) : '',
    type: 'number',
    help: t('budgets.planHelp'),
    validate: text => (parseAmount(text) === null ? t('budgets.errAmount') : ''),
  });
  if (value === null) return;
  const amountValue = parseAmount(value);
  await runCommit(null, draft => setMonthly(draft, amountValue), amountValue ? t('budgets.saved') : t('budgets.removed'));
}

async function copyLastMonth(button) {
  const previous = addMonths(monthStart(today()), -1);
  const spent = spendByCategory(inRange(transactions(), monthRange(previous))).filter(group => group.amount > 0);
  if (!spent.length) return;
  const next = { ...(budgets().categories || {}) };
  for (const group of spent) next[`expense|${group.label}`] = Math.ceil(group.amount);
  const total = round2(Object.values(next).reduce((sum, value) => sum + (Number(value) || 0), 0));
  const yes = await confirmDialog({ title: t('budgets.copyConfirmTitle', { month: formatDate(previous, 'month') }), body: t('budgets.copyConfirmBody', { count: spent.length, month: formatDate(previous, 'month'), total: money(total) }), confirmLabel: t('budgets.copyConfirm') });
  if (!yes) return;
  await runCommit(button, draft => {
    const categories = { ...(draft.qz.budgets.categories || {}) };
    for (const group of spent) categories[`expense|${group.label}`] = Math.ceil(group.amount);
    draft.qz.budgets.categories = categories;
    setMonthly(draft, round2(Object.values(categories).reduce((sum, value) => sum + (Number(value) || 0), 0)));
  }, t('budgets.copied'));
}

// ---------------------------------------------------------------- page

export default {
  title: () => t('budgets.title'),
  render(ctx) {
    const month = selectedMonth(ctx);
    const current = monthStart(today());
    return html`<div class="qz-mb-page">
      ${moneyTools('budgets', segmented('budget-month', month, [{ value: current, label: formatDate(current, 'month') }, { value: addMonths(current, -1), label: formatDate(addMonths(current, -1), 'month') }], { label: t('budgets.month') }))}
      ${summaryCard(month)}
      <div class="hz-pair">${categoryCard(month)}<div style="display:flex;flex-direction:column;gap:16px">${month === current ? copyCard() : ''}${settingsCard()}${historyCard(month)}</div></div>
    </div>`;
  },
  mount(root, ctx) {
    useStyles();
    const offs = [
      on(root, 'change', 'input[name="budget-month"]', (event, input) => {
        const current = monthStart(today());
        ctx.navigate(input.value === current ? '/app/money/budgets' : `/app/money/budgets?month=${input.value.slice(0, 7)}`, { replace: true });
      }),
      on(root, 'click', '[data-action="set-plan"]', () => setPlan()),
      on(root, 'click', '[data-action="edit-cat"]', (event, button) => editCategory(button.dataset.key)),
      on(root, 'click', '[data-action="step"]', (event, button) => {
        const key = button.dataset.key;
        const delta = Number(button.dataset.delta) * step();
        runCommit(button, draft => {
          const categories = { ...(draft.qz.budgets.categories || {}) };
          const next = Math.max(0, round2((Number(categories[key]) || 0) + delta));
          if (next) categories[key] = next; else delete categories[key];
          draft.qz.budgets.categories = categories;
        }, '');
      }),
      on(root, 'click', '[data-action="copy"]', (event, button) => copyLastMonth(button)),
      on(root, 'change', 'input[name="rollover"], input[name="nearLimit"], input[name="over"]', async (event, input) => {
        input.disabled = true;
        const checked = input.checked;
        const result = await runCommit(null, draft => {
          const section = draft.qz.budgets;
          if (input.name === 'rollover') section.rollover = checked;
          else section.alerts = { ...(section.alerts || {}), [input.name]: checked };
        }, t('budgets.settingSaved'));
        if (!result.ok) ctx.rerender();
      }),
    ];
    return () => offs.forEach(off => off());
  },
};
