// Net worth, account snapshots and an exact bridge from opening to closing
// net worth. Financial state stays in memory. Only filters go in the URL.
import { register, t, formatDate, formatMoney } from '../../../shared/i18n.js';
import { amountsHidden } from '../../../shared/prefs.js';
import { emptyState, html, icon, notice, on, openDialog, raw, toast } from '../../ui.js';
import { L, today, transactions, accounts, homeCurrency, convert, monthRange, txnRow, kindLabel } from '../../money.js';
import { store } from '../../store.js';
import { moneyTabs } from './tabs.js';
import { buildAssetHistory, assetIntervals, assetFlow } from './_assets-history.js';
import { bindChart, chartBody, periodText } from './_assets-chart.js';
import strings from './assets.i18n.js';

register(strings);
const views = new WeakMap();
// Commits replace the ledger object. Reuse its sparse replay across chart
// and date changes, but never across different ledgers, scopes or page visits.
const replays = new WeakMap();
const rootPath = '/app/money/assets';
const valid = (s, now) => L().validDate(s) && s >= '0001-01-01' && s <= now;
const minDay = (a, b) => a < b ? a : b;
const first = date => date.slice(0, 7) + '-01';
const previous = date => L().dayOffset(first(date), -1);
const asMoney = (view, n, sign = false) => formatMoney(n, view.history.display, { sign });
const option = (value, label, current) => html`<option value="${value}" ${value === current ? raw('selected') : ''}>${label}</option>`;

function prepare(ctx) {
  const query = ctx.query;
  const now = today();
  const all = accounts({ includeHidden: true }).filter(a => !a.qzSandbox);
  const includeHidden = query.get('hidden') === '1';
  const currencies = [...new Set(all.filter(a => includeHidden || !a.hidden).map(a => a.currency))].sort();
  const currency = currencies.includes(query.get('currency')) ? query.get('currency') : '';
  const cached = replays.get(ctx);
  const history = cached?.ledger === store.ledger && cached?.currency === currency && cached?.includeHidden === includeHidden
    ? cached.history
    : buildAssetHistory({
      accounts: all, transactions: transactions(), rules: L(), convert, homeCurrency: homeCurrency(), currency, includeHidden,
    });
  replays.set(ctx, { ledger: store.ledger, currency, includeHidden, history });
  const lastEnd = previous(now);
  const startYear = new Date(first(now) + 'T12:00:00Z');
  startYear.setUTCMonth(startYear.getUTCMonth() - 11);
  const ranges = {
    30: { from: L().dayOffset(now, -29), to: now },
    90: { from: L().dayOffset(now, -89), to: now },
    month: { from: first(now), to: now },
    last: { from: first(lastEnd), to: lastEnd },
    year: { from: now.slice(0, 4) + '-01-01', to: now },
    annual: { from: startYear.toISOString().slice(0, 10), to: now },
    all: { from: minDay(history.firstDate || now, now), to: now },
  };
  let mode = Object.hasOwn(ranges, query.get('range')) ? query.get('range') : '30';
  let { from, to } = ranges[mode];
  const month = query.get('month') + '-01';
  if (valid(month, now)) {
    mode = 'custom'; from = month; to = minDay(monthRange(month).to, now);
  } else if (valid(query.get('from'), now) && valid(query.get('to'), now) && query.get('from') <= query.get('to')) {
    mode = 'custom'; from = query.get('from'); to = query.get('to');
  }
  const date = valid(query.get('date'), now) ? query.get('date') : to;
  if (date < from || date > to) {
    mode = 'custom'; from = first(date); to = minDay(monthRange(date).to, now);
  }
  const intervals = assetIntervals(from, to, L());
  // A directly selected date should always be the end of a plotted bucket.
  // Split that bucket to preserve all subsequent entries.
  const pos = intervals.findIndex(p => p.from <= date && p.to >= date);
  if (intervals[pos].to !== date) {
    const bucket = intervals[pos];
    intervals.splice(pos, 1, { from: bucket.from, to: date }, { from: L().dayOffset(date, 1), to: bucket.to });
  }
  const points = intervals.map(p => history.period(p.from, p.to));
  const chosen = new Set(query.getAll('account'));
  const options = history.selected.map((a, i) => i).filter(i => history.rates[i] !== null);
  const compare = options.filter(i => chosen.has(history.selected[i].id)).slice(0, 4);
  return {
    now, history, from, to, mode, ranges, date, index: pos, points, options, compare,
    split: !compare.length && query.get('split') === '1',
    hasArchives: all.some(a => a.hidden), includeHidden, currency, currencies,
    reason: ['previous', 'chosen'].includes(query.get('reason')) ? query.get('reason') : 'current',
  };
}

function controls(v) {
  const { mode, ranges, currencies, currency, includeHidden, hasArchives, from, to, now } = v;
  return html`
    <div class="qz-book-tools">
      <select class="hz-select" name="asset-range" aria-label="${t('assets.range')}">
        ${[...Object.keys(ranges), 'custom'].map(k => option(k, t('assets.' + k), mode))}
      </select>
      ${currencies.length > 1 || currencies[0] && currencies[0] !== homeCurrency() ? html`
        <select class="hz-select" name="asset-currency" aria-label="${t('assets.currency')}">
          ${option('', t('assets.combined', { code: homeCurrency() }), currency)}
          ${currencies.map(code => option(code, t('assets.native', { code }), currency))}
        </select>` : ''}
      ${hasArchives ? html`<label class="qza-switch small"><input type="checkbox" name="asset-hidden" class="hz-switch" ${includeHidden ? raw('checked') : ''}>${t('assets.archives')}</label>` : ''}
    </div>
    <form data-asset-form class="qza-flex" ${mode === 'custom' ? '' : raw('hidden')}>
      ${[['from', from], ['to', to]].map(([key, value]) => html`<label class="hz-field"><span class="hz-label">${t('assets.' + key)}</span><input class="hz-input" type="date" name="${key}" value="${value}" max="${now}" min="0001-01-01" required></label>`)}
      <button type="submit" class="hz-btn hz-btn--secondary">${t('assets.apply')}</button>
    </form>`;
}

function summary(v) {
  const { date, history: h } = v;
  const snap = h.period(first(date), date);
  const net = h.hasRate ? asMoney(v, snap.net) : '—';
  return html`
    <div class="qza-total">
      <span class="small hz-muted">${t('assets.net')} · ${h.display}</span>
      <strong class="figure-xl qz-amount" data-amount>${h.approximate && !amountsHidden() ? '≈ ' : ''}${net}</strong>
    </div>
    <div class="qza-measures">
      ${[['assets', snap.assets], ['debt', snap.debt], ['delta', snap.change]].map(([key, value]) => html`
        <div><span class="small hz-muted">${t('assets.' + key)}</span>
          <strong class="qz-amount" data-amount>${h.hasRate ? asMoney(v, value, key === 'delta') : '—'}</strong></div>`)}
    </div>`;
}

function comparison(v) {
  const { history: h, options, compare } = v;
  if (amountsHidden()) return '';
  return html`
    <div class="qza-flex">
      <h2 class="heading" id="asset-trend">${t(compare.length ? 'assets.compare' : v.split ? 'assets.split' : 'assets.trend')}</h2>
      <div class="qza-actions">
        ${compare.length ? '' : html`<button type="button" class="hz-textbtn" data-asset-split>${t(v.split ? 'assets.showNet' : 'assets.split')}</button>`}
        ${options.length > 1 || compare.length ? html`<button type="button" class="hz-btn hz-btn--secondary hz-btn--sm" data-asset-compare>${icon(compare.length ? 'chart-line' : 'arrow-left-right', { size: 'sm' })}${t(compare.length ? 'assets.showNet' : 'assets.compare')}</button>` : ''}
      </div>
    </div>
    ${compare.length ? html`<div>
      <div class="qza-pick" role="group" aria-label="${t('assets.choose')}">
        ${options.map(i => html`<label><input type="checkbox" value="${i}" name="asset-compare" ${compare.includes(i) ? raw('checked') : ''} ${!compare.includes(i) && compare.length >= 4 ? raw('disabled') : ''}>
          <span>${h.selected[i].name}</span></label>`)}
      </div><span class="small hz-muted">${t('assets.chooseHint')}</span>
    </div>` : ''}`;
}

function attributionPeriod(v) {
  if (v.reason === 'chosen') return v.history.period(v.from, v.to);
  const end = v.reason === 'previous' ? previous(v.date) : v.date;
  return v.history.period(first(end), end);
}

function bridge(v) {
  const p = attributionPeriod(v);
  const row = (key, value, sign = false) => html`<div class="qza-row"><span>${t('assets.' + key)}</span><strong class="qz-amount" data-amount>${asMoney(v, value, sign)}</strong></div>`;
  const keys = ['income', 'expense', 'transfer', 'exchange', 'balance', 'opening', 'rounding'].filter(k => ['income', 'expense'].includes(k) || p.impact[k]);
  const max = Math.max(...keys.map(k => Math.abs(p.impact[k]))) || 1;
  return html`
    <span class="small hz-muted">${periodText(p)}</span>
    ${row('before', p.before)}
    <div class="qza-impacts">
      ${keys.map(k => {
        const value = p.impact[k];
        const label = t('assets.' + (k === 'balance' ? 'adjust' : k));
        return html`<div class="qza-row">
          ${['opening', 'rounding'].includes(k) ? html`<span>${label}</span>` : html`<button type="button" class="hz-textbtn" data-asset-detail="reasons" data-flow="${k}">${label}${icon('chevron-right', { size: 'sm' })}</button>`}
          ${amountsHidden() ? '' : html`<span class="qza-meter" aria-hidden="true"><i class="${value < 0 ? 'neg' : ''}" style="width:${100 * Math.abs(value) / max}%"></i></span>`}
          <span class="qz-amount" data-amount>${asMoney(v, value, true)}</span></div>`;
      })}
    </div>
    ${row('changed', p.change, true)}${row('after', p.net)}
    <div class="qza-flex"><button type="button" class="hz-textbtn" data-asset-detail="reasons">${t('assets.details')}${icon('chevron-right', { size: 'sm' })}</button></div>
    ${p.impact.transfer || p.impact.exchange ? html`<p class="small hz-muted">${t('assets.effect')}</p>` : ''}`;
}

function accountList(v) {
  const h = v.history;
  return html`
    <div class="qza-flex"><h2 class="heading">${t('assets.snapshot')}</h2><span class="small hz-muted">${formatDate(v.date, 'medium')}</span></div>
    <div class="qza-accounts">
      ${h.selected.map((a, i) => {
        const { balance, converted } = h.accountAt(i, v.date);
        const native = formatMoney(balance, a.currency);
        return html`<button type="button" class="qza-row" data-asset-detail="account" data-index="${i}">
          <span><strong>${a.name}</strong><span class="small hz-muted">${kindLabel(a.kind)} · ${a.currency}${a.hidden ? ' · ' + t('assets.archived') : ''}</span></span>
          <span class="qz-amount" data-amount><strong>${native}</strong>
            ${h.display !== a.currency ? html`<span class="small hz-muted">${converted === null ? '—' : '≈ ' + asMoney(v, converted)}</span>` : ''}</span>
          ${icon('chevron-right', { size: 'sm' })}
        </button>`;
      })}
    </div>
    <a href="/app/money/accounts" class="hz-textbtn">${t('assets.manage')}${icon('chevron-right', { size: 'sm' })}</a>`;
}

function content(v) {
  const h = v.history;
  if (!h.selected.length) return emptyState({ title: t('assets.empty'), text: t('assets.emptyHint'), actionLabel: t('assets.manage'), href: '/app/money/accounts', iconName: 'wallet' });
  const fxDate = store.qz?.fx?.updatedAt?.slice?.(0, 10);
  const credit = h.selected.some(a => a.kind === '信用卡' && a.repaymentPolicy?.mode !== 'record');
  return html`
    ${h.missing.length ? notice('warn', '', t('assets.missing', { currencies: h.missing.join(', ') })) : ''}
    <section class="hz-card qza-main" aria-label="${t('assets.net')}">
      <div class="qza-flex">
        <label class="qza-switch small"><span class="hz-muted">${t('assets.date')}</span><input class="hz-input" name="asset-date" type="date" min="0001-01-01" max="${v.now}" value="${v.date}" required></label>
        <button class="hz-textbtn" data-asset-today type="button">${t('assets.today')}</button>
      </div>
      <div class="qza-summary" data-asset-summary aria-live="polite">${summary(v)}</div>
      ${h.approximate ? html`<span class="small hz-muted">${t('assets.fx')} ${L().validDate(fxDate) ? t('assets.fxDate', { date: formatDate(fxDate, 'medium') }) : ''}</span>` : ''}
      ${credit ? html`<span class="small hz-muted">${t('assets.card')}</span>` : ''}
      ${h.hasRate ? html`<div class="qza-trends"><div data-asset-options>${comparison(v)}</div>
        <div data-asset-chart>${chartBody(v)}</div>
      </div>` : ''}
    </section>
    <div class="hz-pair">
      ${h.hasRate ? html`<section class="hz-card qza-stack">
        <div class="qza-flex"><h2 class="heading">${t('assets.reasons')}</h2>
          <select class="hz-select" name="asset-reasons" aria-label="${t('assets.reasons')}">
            ${['current', 'previous', 'chosen'].map(k => option(k, t('assets.' + k), v.reason))}
          </select>
        </div>
        <div data-asset-bridge>${bridge(v)}</div>
      </section>` : ''}
      <section class="hz-card qza-stack" data-asset-list>${accountList(v)}</section>
    </div>
    <details class="small hz-muted"><summary>${t('assets.how')}</summary>${t('assets.scope')}</details>`;
}

// Do not hand off to a broad, unfiltered search. Keep drill-down scoped to
// the accounts in this view, even when a name occurs in two currencies.
function showEntries(v, button) {
  const h = v.history;
  const type = button.dataset.assetDetail;
  const flow = button.dataset.flow;
  const account = type === 'account' ? h.selected[Number(button.dataset.index)] : null;
  const period = account ? { from: v.from, to: v.date }
    : type === 'reasons' ? attributionPeriod(v) : v.points[v.index];
  const list = account ? [account] : v.options.map(i => h.selected[i]);
  const ids = new Map(list.map(a => [a.id, a.currency]));
  const names = new Set(list.map(a => a.name + '\0' + a.currency));
  const included = (id, name, currency) => id ? ids.get(id) === currency && ids.has(id) : names.has(name + '\0' + currency);
  const entries = L().sort(transactions().filter(row =>
    !row.qzSandbox && row.date >= period.from && row.date <= period.to &&
    (!flow || assetFlow(row, L()) === flow) &&
    (included(row.accountId, row.account, row.currency) ||
    (L().flowOf(row) === 'transfer' && included(row.targetAccountId, row.targetAccount, row.targetCurrency || row.currency))),
  ), 'date-desc');
  const batch = 30;
  const rows = start => html`${entries.slice(start, start + batch).map(row => txnRow(row, { showDate: true }))}`;
  return openDialog({
    title: account ? account.name : flow ? t('assets.' + (flow === 'balance' ? 'adjust' : flow)) : t('assets.details'),
    wide: true,
    content: html`
      <p class="label">${periodText(period)}</p>
      <p class="small hz-muted">${t('assets.included')}</p>
      ${entries.length ? html`<div class="hz-txns">${rows(0)}</div>` : html`<p class="hz-muted">${t('assets.noRows')}</p>`}
      ${entries.length > batch ? html`<button type="button" class="hz-btn hz-btn--secondary" data-more>${t('assets.more')}</button>` : ''}`,
    onMount(dialog, close) {
      let start = batch;
      dialog.querySelector('[data-more]')?.addEventListener('click', e => {
        dialog.querySelector('.hz-txns').insertAdjacentHTML('beforeend', String(rows(start)));
        start += batch;
        if (start >= entries.length) e.currentTarget.remove();
      });
      dialog.addEventListener('click', e => {
        if (e.target.closest('a[href]') && !e.metaKey && !e.ctrlKey) close();
      });
    },
  });
}

export default {
  title: () => t('moneyTabs.assets'),
  render(ctx) {
    const v = prepare(ctx);
    views.set(ctx, v);
    return html`<div class="qz-mb-page qza">${moneyTabs('assets')}${controls(v)}${content(v)}</div>`;
  },
  mount(root, ctx) {
    const v = views.get(ctx);
    let dialog;
    const find = css => root.querySelector(css);
    const query = ctx.query;
    const url = () => rootPath + '?' + query.toString();
    const remember = () => window.history.replaceState(window.history.state, '', url());
    const refresh = () => { remember(); ctx.rerender(); };
    function range(mode, from, to) {
      for (const key of ['from', 'to', 'month', 'range', 'date']) query.delete(key);
      if (mode === 'custom') {
        query.set('from', from);
        query.set('to', to);
      } else query.set('range', mode);
      refresh();
    }
    const updateBridge = () => {
      const target = find('[data-asset-bridge]');
      if (target) target.innerHTML = String(bridge(v));
    };
    function snapshot(date) {
      v.date = date;
      query.set('date', date);
      remember();
      find('[name="asset-date"]').value = date;
      find('[data-asset-summary]').innerHTML = String(summary(v));
      find('[data-asset-list]').innerHTML = String(accountList(v));
      updateBridge();
    }
    const offChart = bindChart(root, v, snapshot);
    function compare(indices) {
      query.delete('split');
      query.delete('account');
      for (const index of indices) query.append('account', v.history.selected[index].id);
      refresh();
    }
    const offs = [
      on(root, 'change', '[name="asset-range"]', (e, select) => {
        if (select.value === 'custom') {
          const form = find('[data-asset-form]');
          form.hidden = false;
          form.elements.from.focus();
        } else range(select.value);
      }),
      on(root, 'submit', '[data-asset-form]', (e, form) => {
        e.preventDefault();
        const { from, to } = form.elements;
        if (!valid(from.value, v.now) || !valid(to.value, v.now) || from.value > to.value) return toast(t('assets.invalid'), { kind: 'warn' });
        range('custom', from.value, to.value);
      }),
      on(root, 'change', '[name="asset-currency"]', (e, input) => {
        if (input.value) query.set('currency', input.value);
        else query.delete('currency');
        query.delete('account');
        refresh();
      }),
      on(root, 'change', '[name="asset-hidden"]', (e, input) => {
        if (input.checked) query.set('hidden', '1');
        else query.delete('hidden');
        refresh();
      }),
      on(root, 'change', '[name="asset-date"]', (e, input) => {
        const day = input.value;
        if (!valid(day, v.now)) {
          input.value = v.date;
          return toast(t('assets.invalid'), { kind: 'warn' });
        }
        if (day < v.from || day > v.to) {
          for (const key of ['month', 'range']) query.delete(key);
          query.set('from', first(day));
          query.set('to', minDay(monthRange(day).to, v.now));
        }
        query.set('date', day);
        refresh();
      }),
      on(root, 'click', '[data-asset-today]', () => range('30')),
      on(root, 'change', '[name="asset-reasons"]', (e, input) => {
        v.reason = input.value;
        query.set('reason', v.reason);
        remember(); updateBridge();
      }),
      on(root, 'click', '[data-asset-split]', () => {
        if (v.split) query.delete('split');
        else query.set('split', '1');
        refresh();
        find('[data-asset-split]')?.focus({ preventScroll: true });
      }),
      on(root, 'click', '[data-asset-compare]', () => {
        compare(v.compare.length ? [] : v.options.slice(0, 2));
        find('[data-asset-compare]')?.focus({ preventScroll: true });
      }),
      on(root, 'change', '[name="asset-compare"]', (e, input) => {
        const next = [...root.querySelectorAll('[name="asset-compare"]:checked')].map(el => Number(el.value));
        const selector = `[name="asset-compare"][value="${input.value}"]`;
        compare(next);
        (find(selector) || find('[data-asset-compare]'))?.focus({ preventScroll: true });
      }),
      on(root, 'click', '[data-asset-detail]', (e, button) => { dialog = showEntries(v, button); }),
      on(root, 'click', '[data-asset-zoom]', () => {
        const point = v.points[v.index];
        range('custom', point.from, point.to);
      }),
    ];
    return () => { dialog?.close(); offChart(); offs.forEach(off => off()); views.delete(ctx); };
  },
};
