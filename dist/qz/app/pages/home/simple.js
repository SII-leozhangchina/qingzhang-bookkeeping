// Home in Simple view — design: canvas/HomeSimple.dc.html (+ M-HomeSimple). Layout: bare.
// Large type, one balance, two big actions, what is waiting, the last three payments.
// "Full view" opens the standard home once (?view=full); the switch below makes either view
// the default (qz.prefs.homeView, read by home.js).

import { t, register, formatMoney, formatDate } from '../../../shared/i18n.js';
import { FEATURES } from '../../../shared/features.js';
import { html, icon, mark, on, toast, amount } from '../../ui.js';
import { store, commitErrorMessage } from '../../store.js';
import { currentUser } from '../../../shared/session.js';
import { toggleAmounts, amountsHidden } from '../../../shared/prefs.js';
import { deriveInbox } from '../../inbox-items.js';
import { totalBalance, needsOpeningBalance, homeCurrency, transactions, sorted, agentName, preferredName, L, today, dayLabel, categoryLabel, categoryIcon, categoryClass } from '../../money.js';
import { loadMoneyStyles, groupTagOf } from '../money/_money-a-shared.js';
import strings from './simple.i18n.js';

register(strings);

function greeting() {
  const hour = new Date().getHours();
  const part = hour < 12 ? 'Morning' : hour < 18 ? 'Afternoon' : 'Evening';
  const name = preferredName(currentUser());
  return name ? t(`simple.greet${part}`, { name }) : t(`simple.greet${part}Anon`);
}

/** A translated sentence with one phrase as a link (the sentence stays whole). */
function linkIn(key, linkKey, href) {
  const MARK = '\u0000';
  const [before, after = ''] = t(key, { link: MARK }).split(MARK);
  return html`${before}<a href="${href}">${t(linkKey)}</a>${after}`;
}

function moneyCard() {
  const balance = totalBalance();
  const hidden = amountsHidden();
  const groupsOff = store.remote.groups.status === 'unavailable';
  return html`<section class="hz-card" style="padding:28px;display:flex;flex-direction:column;gap:18px" aria-labelledby="simple-money-h">
    <h2 id="simple-money-h" style="font:600 20px/28px var(--font-sans);color:var(--ink-muted);margin:0">${t('simple.money')}</h2>
    <span class="qz-amount qz-simple__balance" data-amount style="font:700 56px/60px var(--font-sans);letter-spacing:-0.01em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere">${formatMoney(balance.total, homeCurrency())}</span>
    ${balance.approximate ? html`<span class="hz-muted" style="font-size:17px">${t('simple.approx')}</span>` : ''}
    ${needsOpeningBalance(balance.total) ? html`<p class="hz-muted" style="font-size:17px;line-height:24px;margin:0">${linkIn('simple.openingHint', 'simple.openingLink', '/app/money/accounts')}</p>` : ''}
    <button class="hz-textbtn" type="button" data-action="hide" aria-pressed="${hidden ? 'true' : 'false'}" style="font-size:17px;align-self:flex-start;min-height:44px">${icon(hidden ? 'eye' : 'eye-off')}${hidden ? t('simple.show') : t('simple.hide')}</button>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px">
      <a class="hz-btn hz-btn--primary hz-btn--xl" href="/app/new?return=${encodeURIComponent('/app/home/simple')}" style="min-height:72px;font-size:20px;border-radius:var(--radius-lg)">${icon('plus', { size: 'lg' })}${t('simple.add')}</a>
      ${groupsOff ? '' : html`<a class="hz-btn hz-btn--secondary hz-btn--xl" href="/app/together" style="min-height:72px;font-size:20px;border-radius:var(--radius-lg)">${icon('send', { size: 'lg' })}${t('simple.payBack')}</a>`}
    </div>
  </section>`;
}

function waitingSection() {
  // Two at a time, as on the design; the rest wait in the Inbox.
  const all = deriveInbox();
  const items = all.slice(0, 2);
  return html`<section style="display:flex;flex-direction:column;gap:12px" aria-labelledby="simple-todo-h">
    <h2 id="simple-todo-h" class="title-sm" style="font-size:26px;line-height:32px;margin:0">${t('simple.waiting')}</h2>
    ${items.length ? items.map(item => html`<div class="hz-card" style="padding:22px;display:flex;flex-direction:column;gap:14px">
      <div style="display:flex;gap:16px;align-items:flex-start"><span class="hz-cat hz-cat--lg ${item.cat}">${icon(item.icon)}</span><span style="display:flex;flex-direction:column;gap:4px;min-width:0"><span style="font:700 21px/28px var(--font-sans)">${item.title}</span><span class="hz-muted">${item.sub}</span></span></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap"><a class="hz-btn hz-btn--primary hz-btn--lg" href="${item.href}" style="min-height:56px;font-size:18px;padding:0 26px">${item.cta}</a></div>
    </div>`) : html`<div class="hz-notice hz-notice--ok" style="font-size:18px;line-height:26px">${icon('circle-check')}<span>${t('simple.nothingWaiting')}</span></div>`}
    ${all.length > items.length ? html`<a class="hz-textbtn" href="/app/inbox" style="font-size:17px;align-self:flex-start;min-height:44px">${t('simple.moreWaiting', { count: all.length - items.length })}${icon('chevron-right', { size: 'sm' })}</a>` : ''}
  </section>`;
}

/** Today, Yesterday, else a short date ("1 Nov"). */
const shortDay = date => (date >= L().dayOffset(today(), -1) && date <= today() ? dayLabel(date) : formatDate(date, date.slice(0, 4) === today().slice(0, 4) ? 'short' : 'medium'));

/** One payment in plain words: "Today, shared in Kyoto trip". */
function simpleRow(txn) {
  const flow = L().flowOf(txn);
  const group = groupTagOf(txn);
  const detail = group ? t('simple.sharedIn', { group }) : (FEATURES.agent && txn.tags?.includes('agent')) ? t('simple.paidByAgent', { name: agentName() }) : categoryLabel(txn.category);
  const value = flow === 'transfer' ? -Math.abs(txn.amount) : txn.amount;
  return html`<a class="hz-txn" href="/app/money/entry/${encodeURIComponent(txn.id)}"><span class="hz-cat ${categoryClass(txn)}">${icon(categoryIcon(txn.category, flow))}</span><span class="hz-txn__main"><span class="hz-txn__title">${txn.merchant}</span><span class="hz-txn__meta">${t('simple.rowMeta', { day: shortDay(txn.date), detail })}</span></span><span class="hz-txn__end">${amount(value, txn.currency, { flow })}</span></a>`;
}

function lastPayments() {
  const rows = sorted(transactions()).slice(0, 3);
  return html`<section class="hz-card hz-card--flush" style="padding:6px 24px" aria-labelledby="simple-last-h">
    <h2 id="simple-last-h" style="font:600 20px/28px var(--font-sans);padding:16px 0 4px;margin:0">${t('simple.last')}</h2>
    ${rows.length ? html`<div class="hz-txns">${rows.map(simpleRow)}</div>
      <p style="padding:8px 0 14px;margin:0"><a class="hz-textbtn" href="/app/money" style="font-size:17px">${t('simple.seeAll')}${icon('chevron-right', { size: 'sm' })}</a></p>`
      : html`<p class="hz-muted" style="padding:8px 0 18px;margin:0">${t('simple.noPayments')}</p>`}
  </section>`;
}

export default {
  title: () => t('simple.title'),
  load() {
    store.ensureRemote();
  },
  render() {
    const isDefault = store.qz.prefs.homeView === 'simple';
    return html`<div class="qz-simple hz-root">
      <header style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:18px 24px;max-width:760px;margin:0 auto">
        <a href="/app/home/simple" style="display:flex;align-items:center;gap:10px;color:var(--ink);text-decoration:none" aria-label="${t('brand.home')}">${mark({ size: 32 })}<span class="hz-wordmark" style="font-size:26px">${t('brand.name')}</span></a>
        <a class="hz-btn hz-btn--secondary hz-btn--lg" href="/app/settings" style="font-size:17px">${icon('settings')}${t('nav.settings')}</a>
      </header>
      <main style="max-width:760px;margin:0 auto;padding:8px 24px 120px;display:flex;flex-direction:column;gap:22px">
        <h1 class="headline" id="qz-page-title" tabindex="-1" style="font-size:40px;line-height:46px;margin:0">${greeting()}</h1>
        ${moneyCard()}
        ${waitingSection()}
        ${lastPayments()}
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px">
          ${FEATURES.agent ? html`<a class="hz-quick__item" href="/app/agent" style="font-size:19px;min-height:96px;flex-direction:row;align-items:center"><span class="hz-quick__icon" style="width:52px;height:52px;background:var(--agent-fill);color:var(--on-agent)">${icon('compass', { size: 'lg' })}</span>${t('simple.askAgent', { name: agentName() })}</a>`
            : html`<a class="hz-quick__item" href="/app/together" style="font-size:19px;min-height:96px;flex-direction:row;align-items:center"><span class="hz-quick__icon" style="width:52px;height:52px">${icon('users', { size: 'lg' })}</span>${t('nav.together')}</a>`}
          <a class="hz-quick__item" href="/help" style="font-size:19px;min-height:96px;flex-direction:row;align-items:center"><span class="hz-quick__icon" style="width:52px;height:52px">${icon('life-buoy', { size: 'lg' })}</span>${t('simple.help')}</a>
        </div>
        <div style="display:flex;flex-direction:column;gap:4px">
          <p class="small hz-muted" style="margin:0">${linkIn('simple.footer', 'simple.footerLink', '/app/home?view=full')}</p>
          <button class="hz-textbtn" type="button" data-action="${isDefault ? 'always-full' : 'always-simple'}" style="align-self:flex-start;min-height:44px">${isDefault ? t('simple.alwaysFull') : t('simple.alwaysSimple')}</button>
        </div>
      </main>
    </div>`;
  },
  mount(root, ctx) {
    loadMoneyStyles();
    const setView = async (button, value) => {
      button.disabled = true;
      const result = await store.commit(draft => { draft.qz.prefs = { ...draft.qz.prefs, homeView: value }; });
      if (!result.ok) { button.disabled = false; toast(commitErrorMessage(result.error) || t('error.saveFailed'), { kind: 'warn' }); return; }
      if (value === 'full') { toast(t('simple.nowFull')); ctx.navigate('/app/home', { replace: true }); }
      else toast(t('simple.nowSimple'));
    };
    const offs = [
      on(root, 'click', '[data-action="hide"]', () => { toggleAmounts(); ctx.rerender(); }),
      on(root, 'click', '[data-action="always-full"]', (event, button) => setView(button, 'full')),
      on(root, 'click', '[data-action="always-simple"]', (event, button) => setView(button, 'simple')),
    ];
    return () => offs.forEach(off => off());
  },
};
