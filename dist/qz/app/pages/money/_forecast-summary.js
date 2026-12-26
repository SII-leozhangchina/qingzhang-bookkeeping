import { t, register, formatMoney, formatDate } from '../../../shared/i18n.js';
import { html, icon } from '../../ui.js';
import { L, convert, today, homeCurrency } from '../../money.js';
import { store } from '../../store.js';
import { effectivePlan } from './_budget-totals.js';
import { forecast } from './_forecast.js';
import { countSubscriptionAlerts } from './_subscriptions.js';
import strings from './forecast.i18n.js';
register(strings);
export const fc = (key, values) => t('fc.' + key, values);
export const moneyPlan = options => forecast({ ledger:store.ledger, today:today(), rules:L(), convert, currency:homeCurrency(),
  plan:effectivePlan().total, ...options });

let cache;
export function forecastSummary() {
  const ledger = store.ledger, now = today();
  if (!ledger.accounts.length && !ledger.templates.length) return '';
  // Home can repaint for each remote response. Reuse only until the immutable ledger changes.
  if (cache?.ledger !== ledger || cache.now !== now) {
    cache = {ledger, now, f:moneyPlan({days:7}), alerts:countSubscriptionAlerts(ledger, now)};
  }
  const {f, alerts} = cache;
  const next = f.upcoming[0];
  const msg = f.warnings[0];
  return html`<section class="hz-card fc-widget">
    <div class="fc-between"><h2 class="heading">${fc('seven')}</h2><a class="hz-textbtn" href="/app/money/forecast">${fc('open')}${icon('chevron-right',{size:'sm'})}</a></div>
    <div class="fc-between"><span class="small hz-muted">${fc('cash')} · ${fc('future')}</span><strong class="qz-amount" data-amount>${f.missing.length ? '—' : formatMoney(f.closing,f.currency)}</strong></div>
    ${!f.missing.length && (f.inflow || f.outflow) ? html`<div class="fc-between small hz-muted">
      <span>${fc('arrive')} ${formatMoney(f.inflow,f.currency)}</span>
      <span>${fc('leave')} ${formatMoney(f.outflow,f.currency)}</span>
    </div>` : ''}
    ${next ? html`<a class="fc-link" href="/app/money/forecast?date=${next.date}">${icon('calendar',{size:'sm'})}${formatDate(next.date,'short')} · ${next.template?.name || next.entry.merchant}<span class="qz-amount" data-amount>${formatMoney(next.entry.amount,next.entry.currency,{sign:true})}</span></a>`
      : html`<span class="small hz-muted">${fc('noSoon')}</span>`}
    ${msg ? html`<a class="fc-warning small" href="/app/money/forecast?account=${encodeURIComponent(msg.account.id)}">${fc('warning',{account:msg.account.name,date:formatDate(msg.date,'short'),amount:formatMoney(msg.balance,msg.account.currency)})}</a>` : ''}
    ${alerts ? html`<a class="fc-link" href="/app/money/subscriptions?filter=alerts">${icon('triangle-alert',{size:'sm'})}${fc('alerts',{count:alerts})}</a>` : ''}
  </section>`;
}
