import { formatDateTime, formatMoney, formatPercent, register, t } from '../../../shared/i18n.js';
import {
  addGoal, cashEntry, goalList, historyList, juniorCurrency, juniorRules, moveSavings, requestCash, requestList,
} from '../../../lib/family.js';
import { homeCurrency, inRange, monthRange, spendByCategory, today, transactions } from '../../money.js';
import { store } from '../../store.js';
import { amount, avatar, emptyState, html, icon, mark, notice, on, raw } from '../../ui.js';
import { loadYouCss } from './_you-shared.js';
import {
  currentJunior, familyAmountField, familyForm, familyPath, mutateJunior, requestLine, requestStatus, saveFamilyAction, weekdayName,
} from './family.js';
import strings from './junior-home.i18n.js';

register(strings);

const text = (key, params) => t('junior.' + key, params);
const CATEGORIES = { spent: ['food', 'books', 'toys', 'other'], received: ['gift', 'chore', 'other'] };
const ICONS = { food: 'cookie', books: 'book-open', toys: 'star', gift: 'gift', chore: 'sprout', other: 'coins' };
const disabled = off => off ? raw('disabled') : '';

function command(action, label, glyph = '', { kind = 'secondary', data = '', off = false } = {}) {
  return html`<button type="button" class="hz-btn hz-btn--${kind} jr__btn" data-junior-action="${action}" ${data} ${disabled(off)}>${glyph ? icon(glyph) : ''}${label}</button>`;
}

function jarArt(goal, index) {
  const fraction = Math.max(0, Math.min(1, goal.saved / goal.target || 0));
  const fill = Math.round(184 - 134 * fraction);
  return html`<svg viewBox="0 0 150 190" role="img" aria-label="${text('jarProgress', { name: goal.name, percent: formatPercent(fraction) })}" style="width:100%;height:auto">
    <defs><clipPath id="junior-jar-${index}"><path d="M30 46h90v6c12 6 18 18 18 34v74c0 14-10 24-24 24H36c-14 0-24-10-24-24V86c0-16 6-28 18-34z"></path></clipPath></defs>
    <rect x="34" y="18" width="82" height="24" rx="8" style="fill:var(--surface-sunken);stroke:var(--line-strong)" stroke-width="2"></rect>
    <g clip-path="url(#junior-jar-${index})"><rect x="0" y="0" width="150" height="190" style="fill:var(--surface-tint)"></rect>
      <g class="jr__fill" style="transform:translateY(${fill}px)"><rect x="0" y="0" width="150" height="190" style="fill:var(--inflow);opacity:.85"></rect></g>
    </g>
    <path d="M30 46h90v6c12 6 18 18 18 34v74c0 14-10 24-24 24H36c-14 0-24-10-24-24V86c0-16 6-28 18-34z" style="fill:none;stroke:var(--ink)" stroke-width="3"></path>
    <path d="M34 92c0-10 4-18 10-22" style="fill:none;stroke:#fff;opacity:.7" stroke-width="5" stroke-linecap="round"></path>
  </svg>`;
}

function jarCard(child, goal, index) {
  const currency = juniorCurrency(child);
  const left = Math.max(0, goal.target - goal.saved);
  const approve = juniorRules(child).approveWithdrawals;
  return html`<section class="hz-card" aria-labelledby="junior-jar-name-${index}" style="display:flex;flex-direction:column;gap:20px">
    <div class="jr__jar">
      ${jarArt(goal, index)}
      <div style="display:flex;flex-direction:column;gap:6px;min-width:0">
        <h3 class="heading" id="junior-jar-name-${index}" style="overflow-wrap:anywhere">${goal.name}</h3>
        <span class="jr__big">${formatMoney(goal.saved, currency)}</span>
        <span class="hz-muted">${t('family.goalProgress', { saved: formatMoney(goal.saved, currency), target: formatMoney(goal.target, currency) })}</span>
        <span class="small hz-muted">${left ? t('family.toGo', { amount: formatMoney(left, currency) }) : t('family.goalReached')}</span>
      </div>
    </div>
    <div style="display:flex;flex-direction:column;gap:8px">
      <span class="label">${text('put')}</span>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(82px,100%),1fr));gap:8px">
        ${[5, 10, 20].map(value => command('preset-deposit', formatMoney(value, currency, { sign: true, decimals: 0 }), '', {
          data: html`data-goal="${goal.id}" data-value="${value}"`, off: Number(child.balance) < value,
        }))}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${command('deposit', text('put'), 'plus', { data: html`data-goal="${goal.id}"`, off: !(child.balance > 0) })}
        ${command('withdraw', text(approve ? 'askWithdraw' : 'take'), '', { data: html`data-goal="${goal.id}"`, off: !(goal.saved > 0) })}
      </div>
    </div>
  </section>`;
}

function jars(child) {
  const goals = goalList(child);
  return html`<section style="display:grid;gap:16px;min-width:0" aria-labelledby="junior-jars">
    <h2 class="title-sm" id="junior-jars">${text('jars')}</h2>
    ${goals.map((goal, index) => jarCard(child, goal, index))}
    <div class="hz-card hz-card--sunken" style="display:grid;gap:12px">
      ${goals.length ? '' : html`<p class="hz-muted">${text('emptyJars')}</p>`}
      ${command('new-goal', text('addJar'), 'piggy-bank')}
    </div>
  </section>`;
}

function cashCard(child) {
  return html`<section class="hz-card" style="display:grid;gap:14px" aria-labelledby="junior-spend">
    <h2 class="heading" id="junior-spend">${text('spend')}</h2>
    <span class="jr__big">${formatMoney(child.balance, juniorCurrency(child))}</span>
    <div style="display:flex;gap:10px;flex-wrap:wrap">
      ${juniorRules(child).logSpending ? command('spent', text('spent'), 'arrow-up', { kind: 'primary' }) : ''}
      ${command('received', text('received'), 'arrow-down')}
    </div>
  </section>`;
}

function allowanceCard(child) {
  const amount = Number(child.pocketMoney?.amount);
  const goal = goalList(child).find(item => item.saved < item.target);
  if (!child.pocketMoney?.active || !amount) return '';
  return html`<section class="hz-card hz-card--tint" style="display:flex;gap:14px;align-items:center" aria-label="${t('family.pocket')}">
    <span class="hz-cat hz-cat--lg hz-cat--in">${icon('calendar-days')}</span>
    <span style="display:flex;flex-direction:column;gap:4px">
      <strong class="label">${text('planned', { amount: formatMoney(amount, juniorCurrency(child)), day: weekdayName(child.pocketMoney.weekday) })}</strong>
      <span class="small hz-muted">${goal ? text('weeks', { count: Math.ceil((goal.target - goal.saved) / amount), name: goal.name }) : t('family.scheduleHint')}</span>
    </span>
  </section>`;
}

function foodCard(child) {
  if (!juniorRules(child).seeFoodTotal) return '';
  const foodCategories = new Set(['餐饮', ...store.viewCategories.filter(category => category.parent === '餐饮').map(category => category.label)]);
  const rows = inRange(transactions(), monthRange(today())).filter(entry => foodCategories.has(entry.category));
  const total = spendByCategory(rows).reduce((sum, item) => sum + item.amount, 0);
  return html`<section class="hz-card" style="display:grid;gap:6px">
    <h2 class="heading">${text('monthFood')}</h2>
    <span class="title-sm">${amount(total, homeCurrency(), { sign: false })}</span>
  </section>`;
}

function requestsCard(child) {
  const currency = juniorCurrency(child);
  const requests = [...requestList(child)].reverse().slice(0, 12);
  return html`<section class="hz-card" style="display:grid;gap:12px" aria-labelledby="junior-requests">
    <h2 class="heading" id="junior-requests">${text('requests')}</h2>
    ${requests.map(request => html`<div class="hz-card hz-card--sunken" style="display:grid;gap:8px">
      <span class="label" style="overflow-wrap:anywhere">${requestLine(request, currency)}</span>
      <span class="small hz-muted">${formatDateTime(request.at)}</span><div>${requestStatus(request, currency)}</div>
    </div>`)}
    ${command('ask', text('ask'), 'message-circle')}
  </section>`;
}

function historyTitle(entry) {
  if (entry.kind === 'deposit') return text('depositLog', { name: entry.note });
  if (entry.kind === 'withdraw') return text('withdrawLog', { name: entry.note });
  if (entry.kind === 'approved') return text('approvedLog', { reason: entry.note });
  return Object.hasOwn(ICONS, entry.category) ? text(entry.category) : entry.note || text('record');
}

function recentHistory(child) {
  const currency = juniorCurrency(child);
  const recent = [...historyList(child)].reverse().slice(0, 30);
  return html`<section style="display:grid;gap:12px" aria-labelledby="junior-recent">
    <h2 class="title-sm" id="junior-recent">${text('history')}</h2>
    <div class="hz-card">
      ${recent.length ? html`<div class="hz-txns">${recent.map(entry => html`<div class="hz-txn" style="min-height:64px">
        <span class="hz-cat${entry.amount > 0 ? ' hz-cat--in' : ''}">${icon(ICONS[entry.category] || (entry.kind === 'deposit' || entry.kind === 'withdraw' ? 'piggy-bank' : 'coins'))}</span>
        <span class="hz-txn__main"><span class="hz-txn__title" style="white-space:normal;overflow-wrap:anywhere">${historyTitle(entry)}</span><span class="hz-txn__meta">${formatDateTime(entry.at)}</span></span>
        <span class="hz-txn__end">${amount(entry.amount, currency)}</span>
      </div>`)}</div>` : html`<p class="hz-muted">${text('emptyHistory')}</p>`}
    </div>
  </section>`;
}

function entryDialog(ctx, child, kind) {
  const currency = juniorCurrency(child);
  const categories = CATEGORIES[kind];
  familyForm(ctx, {
    title: text(kind + 'Title'),
    content: html`${familyAmountField(text('amount', { currency }), currency)}
      <div class="hz-field">
        <span class="hz-label" id="jr-amount-pick">${text('amount', { currency })}</span>
        <div class="jr__chips" role="group" aria-labelledby="jr-amount-pick">
          ${[5, 10, 20, 50].map(value => html`<button type="button" class="hz-chip" data-family-amount="${value}">${formatMoney(value, currency, { decimals: 0 })}</button>`)}
        </div>
      </div>
      <div class="hz-field">
        <span class="hz-label" id="jr-entry-category">${text(kind === 'spent' ? 'category' : 'from')}</span>
        <div class="jr__chips" role="radiogroup" aria-labelledby="jr-entry-category">${categories.map((category, index) => html`<label>
          <input type="radio" name="category" value="${category}" ${index === 0 ? raw('checked') : ''}>
          <span class="hz-chip">${text(category)}</span>
        </label>`)}</div>
      </div>`,
    mutate: (draft, data) => mutateJunior(child.id, junior => cashEntry(junior, kind, data.get('amount'), data.get('category')))(draft),
  });
}

function goalDialog(ctx, child) {
  const currency = juniorCurrency(child);
  familyForm(ctx, {
    title: text('addJar'),
    content: html`<label class="hz-field"><span class="hz-label">${text('jarName')}</span><input name="name" class="hz-input" maxlength="60" required></label>
      ${familyAmountField(text('target'), currency)}`,
    mutate: (draft, data) => mutateJunior(child.id, junior => addGoal(junior, { name: data.get('name'), target: data.get('amount') }))(draft),
    done: text('jarAdded'),
  });
}

function requestDialog(ctx, child) {
  const currency = juniorCurrency(child);
  familyForm(ctx, {
    title: text('ask'),
    content: html`${familyAmountField(text('amount', { currency }), currency)}
      <label class="hz-field"><span class="hz-label">${text('why')}</span><textarea name="reason" class="hz-textarea" rows="3" maxlength="200" required></textarea></label>`,
    mutate: (draft, data) => mutateJunior(child.id, junior => requestCash(junior, Object.fromEntries(data)))(draft),
    done: text('requestSent'),
  });
}

function savingsDialog(ctx, child, goal, kind) {
  const currency = juniorCurrency(child);
  const ask = kind === 'withdraw' && juniorRules(child).approveWithdrawals;
  familyForm(ctx, {
    title: text(kind === 'deposit' ? 'put' : ask ? 'askWithdraw' : 'take'),
    content: familyAmountField(text('amount', { currency }), currency),
    mutate: (draft, data) => mutateJunior(child.id, junior => moveSavings(junior, goal, data.get('amount'), kind))(draft),
    done: ask ? text('requestSent') : t('family.saved'),
  });
}

export default {
  live: false,
  title: () => text('title'),
  load: loadYouCss,
  render(ctx) {
    const child = currentJunior(ctx.params.id);
    return html`<div class="jr">
      <header class="jr__top">
        <span style="display:flex;align-items:center;gap:10px">${mark()}<span class="hz-wordmark" style="font-size:22px">${t('brand.name')}</span></span>
        <span style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <a class="hz-btn hz-btn--ghost" href="${familyPath}">${icon('arrow-left')}${text('back')}</a>
          ${child ? avatar(child.name, { id: child.id }) : ''}
        </span>
      </header>
      <main class="jr__main">
        <h1 class="display" id="qz-page-title" tabindex="-1" style="font-size:44px;line-height:1.1;overflow-wrap:anywhere">${child ? text('greeting', { name: child.name }) : text('title')}</h1>
        ${child ? html`${notice('info', t('sandbox.badge'), text('sandbox'), 'shield-check')}
          <div class="jr__grid">${jars(child)}<div style="display:grid;gap:20px;min-width:0">${cashCard(child)}${allowanceCard(child)}${foodCard(child)}${requestsCard(child)}</div></div>
          ${recentHistory(child)}`
          : emptyState({ title: t('family.error.missing'), actionLabel: text('back'), href: familyPath, iconName: 'users' })}
      </main>
    </div>`;
  },
  mount(root, ctx) {
    return on(root, 'click', '[data-junior-action]', (event, button) => {
      const child = currentJunior(ctx.params.id);
      if (!child) return;
      const { juniorAction: action, goal, value } = button.dataset;
      if (action === 'new-goal') goalDialog(ctx, child);
      else if (action === 'ask') requestDialog(ctx, child);
      else if (action === 'spent' || action === 'received') entryDialog(ctx, child, action);
      else if (action === 'preset-deposit') saveFamilyAction(ctx, button, mutateJunior(child.id, junior => moveSavings(junior, goal, value, 'deposit')));
      else if (action === 'deposit' || action === 'withdraw') savingsDialog(ctx, child, goal, action);
    });
  },
};
