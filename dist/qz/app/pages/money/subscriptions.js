import { t, register, formatDate, formatMoney } from '../../../shared/i18n.js';
import { html, raw, icon, status, notice, emptyState, on, toast, openDialog, confirmDialog } from '../../ui.js';
import { store, commitErrorMessage } from '../../store.js';
import { newId } from '../../model.js';
import { today, homeCurrency, convert, categoryIcon, categoryLabel } from '../../money.js';
import { moneyTabs } from './tabs.js';
import { runCommit, useStyles } from './_money-b-shared.js';
import { dateOK } from './_schedule.js';
import { subscriptionReport, subscriptionTotals, subscriptionDecision, setCancellation, subscriptionTemplate } from './_subscriptions.js';
import strings from './subscriptions.i18n.js';

register(strings);
const text = (key, params) => t('sub.' + key, params);
const when = date => formatDate(date, 'medium');
const path = '/app/money/subscriptions';
const calendar = '/app/money/forecast';
const views = {
  all: () => true,
  alerts: item => item.alert,
  new: item => item.state === 'new',
  planned: item => item.state === 'planned',
  inactive: item => !item.active,
};
const href = filter => filter === 'all' ? path : path + '?filter=' + filter;
const PAGE = 24;
const snapshots = new WeakMap();

function summary(items) {
  const active = items.filter(i => i.active);
  const totals = subscriptionTotals(active, convert);
  const currency = homeCurrency();
  const mixed = totals.currencies.some(item => item.currency !== currency);
  const converted = value => totals.missing.length && totals.missing.length === totals.currencies.length
    ? '—' : (mixed ? '≈ ' : '') + formatMoney(value, currency);
  return html`<section class="hz-card sub-summary" aria-labelledby="sub-annual">
    <div class="sub-stats">
      <div>
        <h2 class="small hz-muted" id="sub-annual">${text('annual')}</h2>
        <strong class="qz-amount" data-amount>${converted(totals.annual)}</strong>
      </div>
      <div>
        <span class="small hz-muted">${text('monthly')}</span>
        <strong class="qz-amount" data-amount>${converted(totals.monthly)}</strong>
      </div>
      <div>
        <span class="small hz-muted">${text('total', { count: active.length })}</span>
        <a class="hz-textbtn" href="${calendar}">${icon('calendar-clock')}${text('calendar')}${icon('chevron-right', { size: 'sm' })}</a>
      </div>
    </div>
    ${totals.missing.length ? notice('warn', '', text('missing', { currencies: totals.missing.join(', ') })) : ''}
    <details class="sub-method"><summary>${text('method')}</summary>
      <p class="small hz-muted">${text('explain')}</p>
      <p class="small hz-muted">${text('math')}</p>
      ${mixed ? html`<div class="small sub-currencies"><span>${text('currency')}</span>${totals.currencies.map(c => html`<strong class="qz-amount" data-amount>${formatMoney(c.total, c.currency)}</strong>`)}</div>` : ''}
    </details>
  </section>`;
}

const accountName = item => store.ledger.accounts.find(a => a.id === item.accountId)?.name || item.rows.at(-1)?.account || text('noAccount');
const entryLink = row => '/app/money/entry/' + encodeURIComponent(row.id) + '?return=' + encodeURIComponent(path);
function evidenceRows(item, start = 0) {
  const { charges } = item;
  const recent = new Set(item.postCancel), repeats = new Set(item.extras);
  const end = start + PAGE;
  return html`${charges.slice(start, end).map(row => html`
    <a class="sub-history-row" href="${entryLink(row)}">
      <time datetime="${row.date}">${when(row.date)}</time>
      <span class="hz-muted">${recent.has(row) ? text('after') : repeats.has(row) ? text('sameDay') : categoryLabel(row.category)}</span>
      <strong class="qz-amount" data-amount>${formatMoney(Math.abs(row.amount), row.currency)}</strong>
      ${icon('chevron-right', { size: 'sm' })}
    </a>`)}
    ${end < charges.length ? html`<button type="button" class="hz-textbtn" data-sub-next="${end}">${text('more')}</button>` : ''}`;
}

function evidence(item) {
  const charges = [...new Set([...(item.postCancel || []), ...item.rows, ...item.extras])];
  if (!charges.length) return html`<span class="small hz-muted">${text('gone')}</span>`;
  item.charges = charges.sort((a,b) => b.date.localeCompare(a.date));
  return html`<details class="sub-evidence"><summary>${text('evidence', { count: charges.length })}</summary>
    <div class="sub-history">
      ${item.peers?.map(p => html`<a class="hz-textbtn" href="${entryLink(p.rows.at(-1))}">${text('similar', { account: accountName(p), date: when(p.rows[0].date) })}${icon('chevron-right', { size: 'sm' })}</a>`)}
      <p class="small hz-muted">${text('pattern', { count: item.rows.length })}</p>
      <div class="sub-history-rows">${evidenceRows(item)}</div>
    </div>
  </details>`;
}

function warnings(item) {
  const amount = value => formatMoney(value, item.currency);
  const planned = item.template?.entry;
  return html`
    ${item.postCancel?.length ? status('danger', text('postCancel', { count: item.postCancel.length })) : ''}
    ${item.active && item.increase ? status('pending', text('increase', { before: amount(item.previous), now: amount(item.amount) }), 'trending-up') : ''}
    ${item.active && item.duplicate ? status('pending', text(item.duplicateTemplate ? 'extraPlan' : item.extras.length ? 'extra' : 'overlap'), 'triangle-alert') : ''}
    ${item.active && planned && Math.abs(planned.amount) !== item.amount
      ? html`<span class="small hz-muted">${text('plannedAmount', { amount: formatMoney(Math.abs(planned.amount), planned.currency) })}</span>` : ''}`;
}

function actions(item) {
  const button = (action, variant = 'ghost') => html`<button type="button" data-sub-action="${action}" class="hz-btn hz-btn--sm hz-btn--${variant}">${text(action)}</button>`;
  if (item.record) return button('restore', 'secondary');
  const edit = item.template ? html`<a class="hz-btn hz-btn--secondary hz-btn--sm" href="${calendar}?template=${encodeURIComponent(item.template.id)}">${text('edit')}</a>` : '';
  if (item.state === 'stopped') return edit;
  return html`${edit || button('add', 'secondary')}
    ${!item.template ? button('ignore') : ''}${button('cancel')}`;
}

function rowView(item, index) {
  const last = item.rows.at(-1);
  const cycle = item.cadence === 'monthly' ? 'monthlyCycle' : item.cadence;
  const next = item.record ? text('marked', { date: when(item.record.date) })
    : !item.active ? text('last', { date: when(last.date) })
    : text(item.nextDate < today() ? 'late' : 'next', { date: when(item.nextDate) });
  return html`<article class="sub-row" data-sub-index="${index}" aria-labelledby="sub-title-${index}">
    <div class="sub-info">
      <span class="hz-cat">${icon(categoryIcon(last?.category, 'expense'))}</span>
      <div class="sub-info-text">
        <div class="sub-name"><h3 class="heading" id="sub-title-${index}">${item.name}</h3>
          ${status(item.state === 'planned' ? 'ok' : item.state === 'new' ? 'info' : 'neutral', text(item.state), item.state === 'new' ? 'repeat' : undefined)}</div>
        <span class="small hz-muted">${text(cycle)} · ${accountName(item)}</span>
      </div>
    </div>
    <div class="sub-when"><span class="small">${next}</span>${warnings(item)}</div>
    <div class="sub-amount">
      <strong class="qz-amount" data-amount>${formatMoney(item.amount, item.currency)}</strong>
      ${item.active ? html`<span class="small hz-muted qz-amount" data-amount>${text('perYear', { amount: formatMoney(item.annual, item.currency) })}</span>` : ''}
    </div>
    <div class="sub-actions">${actions(item)}</div>
    ${evidence(item)}
  </article>`;
}

function askCancellation(item) {
  const min = item.rows[0].date, max = today();
  return new Promise(resolve => openDialog({
    title: text('cancelTitle', { name: item.name }),
    content: html`<div class="sub-cancel">
      <p>${text('cancelBody')}</p>${item.template ? notice('info', '', text('pause')) : ''}
      <label class="hz-field"><span class="hz-label">${text('cancelDate')}</span>
        <input type="date" class="hz-input" min="${min}" max="${max}" value="${max}" required>
      </label>
      <p class="hz-error" hidden role="alert">${text('dateError')}</p>
    </div>`,
    foot: html`<button type="button" class="hz-btn hz-btn--secondary" data-dialog-close>${t('action.cancel')}</button>
      <button type="button" data-confirm class="hz-btn hz-btn--primary">${text('cancel')}</button>`,
    onMount: (root, close) => root.querySelector('[data-confirm]').addEventListener('click', () => {
      const input = root.querySelector('input');
      if (dateOK(input.value) && input.value >= min && input.value <= max) close(input.value);
      else { root.querySelector('.hz-error').hidden = false; input.focus(); }
    }),
    onClose: resolve,
  }));
}

async function change(action, item, button, ledger) {
  if (store.busy || !item) return;
  const cancelled = action === 'restore' && item.state === 'cancelled';
  if (cancelled && !await confirmDialog({ title: text('resumeTitle', { name: item.name }), body: text('resumeBody'), confirmLabel: text('restore') })) return;
  const date = action === 'cancel' ? await askCancellation(item) : today();
  if (!date) return;
  if (ledger !== store.ledger || !button.isConnected) { toast(text('changed'), { kind: 'warn' }); return; }
  if (action === 'add') {
    await runCommit(button, draft => {
      if (draft.templates.length >= 100) throw Error(text('limit'));
      draft.templates.push(subscriptionTemplate(item, newId('tpl')));
    }, text('saved'));
  } else if (action === 'cancel' || cancelled) {
    const rec = cancelled ? item.record : subscriptionDecision(item, newId('sub'), 'cancelled', date);
    await runCommit(button, draft => setCancellation(draft, rec, cancelled), text(cancelled ? 'savedRestore' : 'savedCancel'));
  } else if (action === 'ignore' || action === 'restore') {
    const previous = ledger.qz.subscriptions?.items || [];
    const items = action === 'ignore' ? [...previous, subscriptionDecision(item, newId('sub'), 'ignored', date)] : previous.filter(r => r.id !== item.record.id);
    button.disabled = true;
    const result = await store.updateQz('subscriptions', { items });
    if (button.isConnected) button.disabled = false;
    if (result.ok) toast(text(action === 'ignore' ? 'savedIgnore' : 'savedRestore'));
    else toast(commitErrorMessage(result.error) || t('error.saveFailed'), { kind: 'warn' });
  }
}

export default {
  title: () => text('title'),
  render(ctx) {
    const ledger = store.ledger;
    const items = subscriptionReport(ledger, today());
    const selected = ctx.query.get('filter') || 'all';
    const filter = Object.hasOwn(views, selected) ? selected : 'all';
    const view = items.filter(views[filter]);
    const limit = snapshots.get(ctx)?.limit || PAGE;
    snapshots.set(ctx, { view, ledger, limit });
    return html`<div class="qz-mb-page qz-subscriptions">
      ${moneyTabs('subscriptions')}
      ${summary(items)}
      ${items.length ? html`
        <nav class="sub-filters" aria-label="${text('filter')}">${Object.keys(views).map(key => html`
          <a href="${href(key)}" class="hz-chip${filter === key ? ' is-active' : ''}" ${filter === key ? raw('aria-current="page"') : ''}>${text(key)}
            <span class="hz-chip__count">${items.filter(views[key]).length}</span>
          </a>`)}</nav>
        ${view.length ? html`<section class="hz-card sub-list" aria-label="${text(filter)}">
          ${view.slice(0, limit).map(rowView)}
          ${limit < view.length ? html`<button class="hz-btn hz-btn--secondary hz-btn--block" type="button" data-more>${text('more')}</button>` : ''}
        </section>` : emptyState({ title: text('noneHere'), actionLabel: text('reset'), href: path, iconName: 'circle-check' })}`
        : emptyState({ title: text('none'), text: text('noneBody'), href: '/app/import', actionLabel: text('import'), iconName: 'repeat' })}
    </div>`;
  },
  mount(root, ctx) {
    useStyles();
    const { view, ledger } = snapshots.get(ctx);
    const actionsOff = on(root, 'click', '[data-sub-action]', (event, button) => {
      const item = view[Number(button.closest('[data-sub-index]').dataset.subIndex)];
      return change(button.dataset.subAction, item, button, ledger);
    });
    const historyOff = on(root, 'click', '[data-sub-next]', (event, button) => {
      const item = view[Number(button.closest('[data-sub-index]').dataset.subIndex)];
      button.insertAdjacentHTML('afterend', String(evidenceRows(item, Number(button.dataset.subNext))));
      button.nextElementSibling?.focus();
      button.remove();
    });
    const moreOff = on(root, 'click', '[data-more]', () => {
      const current = snapshots.get(ctx);
      const next = current.limit;
      current.limit += PAGE;
      ctx.rerender();
      root.querySelector(`[data-sub-index="${next}"] summary`)?.focus();
    });
    return () => { actionsOff(); historyOff(); moreOff(); };
  },
};
