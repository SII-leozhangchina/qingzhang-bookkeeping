// Share request — design: canvas/ShareRequest.dc.html (ConsentCard). One request from
// qz.privacy.requests. Requests arrive only as data in the books for now: there is no
// way to deliver an answer to another person, and the page says so. Saying yes records
// the decision; when the requester is in one of my communities and the request is about
// an account, it offers to share that account there (api.orgs.saveSharing).

import { t, register, formatDate, formatDateTime, formatMoney } from '../../../shared/i18n.js';
import { html, icon, avatar, notice, emptyState, segmented, status, on, toast } from '../../ui.js';
import { flowTop } from '../../layout.js';
import { store, commitErrorMessage } from '../../store.js';
import { today, transactions, inRange, monthRange, previousMonth, totals, homeCurrency, accounts, L } from '../../money.js';
import { loadYouCss, loadCommunities, mySharings, openSharingDialog, logSharing, addLog, nowIso } from './_you-shared.js';
import strings from './share-request.i18n.js';

register(strings);

const DAYS = ['7', '30', '90'];
let days = '7';
let busy = false;
let outcome = null;   // { id, status } decided on this screen
let shared = {};      // orgId → true once shared from this screen
let formError = '';

const findRequest = id => (store.qz?.privacy?.requests || []).find(request => request.id === id) || null;
const nameOf = request => request.from || request.fromEmail || t('shareReq.someone');
const endOf = (decidedAt, count) => L().dayOffset(String(decidedAt || today()).slice(0, 10), Number(count) || 0);

/** The account this request is about: an explicit accountId, or an account named in "what". */
function requestedAccount(request) {
  const list = accounts();
  if (request.accountId) return list.find(item => item.id === request.accountId) || null;
  const text = String(request.what || '').toLowerCase();
  return list.find(item => item.name && text.includes(String(item.name).toLowerCase())) || null;
}

/** Communities I'm in where the requester is an active member too. */
function sharedCommunities(request, data) {
  const email = String(request.fromEmail || '').toLowerCase();
  if (!email || !data?.communities) return [];
  return data.communities.filter(item => (item.detail?.members || []).some(member => member.status === 'active' && String(member.email || '').toLowerCase() === email));
}

function monthsTable() {
  const months = [];
  let cursor = previousMonth(today());
  for (let index = 0; index < 6; index += 1) { months.unshift(cursor); cursor = previousMonth(cursor); }
  const rows = months.map(month => ({ month, sums: totals(inRange(transactions(), monthRange(month))) })).filter(row => row.sums.in || row.sums.out);
  if (!rows.length) return html`<p class="small hz-muted">${t('shareReq.tableEmpty')}</p>`;
  const money = value => formatMoney(value, homeCurrency());
  return html`<div class="hz-rows" role="table" aria-label="${t('shareReq.tableLabel')}" style="--cols:minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr);--cols-phone:minmax(0,1fr) auto auto">
    <div class="hz-rows__head" role="row"><span role="columnheader">${t('shareReq.colMonth')}</span><span role="columnheader" class="is-num">${t('flow.income')}</span><span role="columnheader" class="is-num">${t('flow.expense')}</span><span role="columnheader" class="is-num hz-hide-phone">${t('shareReq.colSaved')}</span></div>
    ${rows.map(({ month, sums }) => html`<div class="hz-rows__row" role="row" style="min-height:48px"><span role="cell" style="display:flex;flex-direction:column"><span>${formatDate(month, 'monthYear')}</span><span class="small hz-only-phone"${sums.net > 0 ? html` style="color:var(--inflow)"` : ''}>${t('shareReq.savedLine', { amount: formatMoney(sums.net, homeCurrency(), { sign: true }) })}</span></span><span role="cell" class="is-num">${money(sums.in)}</span><span role="cell" class="is-num">${money(sums.out)}</span><span role="cell" class="is-num hz-hide-phone"${sums.net > 0 ? html` style="color:var(--inflow);font-weight:600"` : ''}>${formatMoney(sums.net, homeCurrency(), { sign: true })}</span></div>`)}
  </div>`;
}

function offerCard(request, data) {
  if (!data) return html`<span class="hz-skel" style="height:44px;width:100%;display:block"></span>`;
  const account = requestedAccount(request);
  const places = sharedCommunities(request, data);
  if (!account || !places.length) return '';
  return html`<section class="hz-card hz-card--tint hz-pop-in" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="sr-offer-h">
    <h2 class="heading" id="sr-offer-h">${t('shareReq.offerTitle', { account: account.name })}</h2>
    <span class="small">${t('shareReq.offerText', { name: nameOf(request) })}</span>
    ${places.map(({ org, detail }) => {
      const already = mySharings(detail).some(sharing => sharing.accountId === account.id);
      return html`<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding-top:10px;border-top:1px solid var(--line)">
        <span class="hz-person"><span class="hz-cat hz-cat--sm hz-cat--community">${icon('heart-handshake')}</span><span class="hz-person__name">${org.name}</span></span>
        ${shared[org.id] || already ? status('ok', t('shareReq.offerShared')) : html`<button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="offer" data-org="${org.id}" data-account="${account.id}">${t('shareReq.offerButton', { name: org.name })}</button>`}
      </div>`;
    })}
  </section>`;
}

function decided(request, data) {
  const yes = request.status === 'approved';
  const until = yes ? formatDate(endOf(request.decidedAt, request.days), 'medium') : '';
  const text = request.status === 'approved' ? t('shareReq.doneYes', { date: until, name: nameOf(request) })
    : request.status === 'declined' ? t('shareReq.doneNo', { name: nameOf(request) })
      : t('shareReq.doneStopped');
  return html`<div class="hz-notice ${yes ? 'hz-notice--ok' : 'hz-notice--info'} hz-pop-in" role="status">${icon(yes ? 'circle-check' : 'circle-x')}<span style="flex:1">${text}</span><a class="hz-textbtn" href="/app/privacy">${t('shareReq.openPrivacy')}</a></div>
    ${yes ? offerCard(request, data) : ''}`;
}

export default {
  title: (ctx) => {
    const request = findRequest(ctx.params.id);
    return request ? t('shareReq.title', { name: nameOf(request) }) : t('shareReq.notFoundTitle');
  },
  async load(ctx) {
    loadYouCss();
    if (outcome && outcome.id !== ctx.params.id) { outcome = null; shared = {}; days = '7'; formError = ''; }
    const request = findRequest(ctx.params.id);
    if (!request || !['waiting', 'approved'].includes(request.status)) return { communities: null, status: 'skipped' };
    return loadCommunities();
  },
  render(ctx, data) {
    const request = findRequest(ctx.params.id);
    const top = flowTop({ title: t('shareReq.flowTitle'), closeHref: '/app/inbox', end: request?.at ? html`<span class="small hz-muted hz-hide-phone">${t('shareReq.asked', { when: formatDateTime(request.at) })}</span>` : '', heading: !request });
    if (!request) {
      return html`${top}<main class="hz-flow__body"><div class="hz-flow__col" style="max-width:760px">${emptyState({ title: t('shareReq.notFoundTitle'), text: t('shareReq.notFoundText'), actionLabel: t('shareReq.openPrivacy'), href: '/app/privacy', iconName: 'search' })}</div></main>`;
    }
    const name = nameOf(request);
    const head = html`<div class="hz-person" style="gap:16px">${avatar(name, { id: request.fromEmail || name, size: 'xl' })}<span style="display:flex;flex-direction:column;gap:4px;min-width:0"><h1 class="title-sm" style="font-size:28px;line-height:34px">${t('shareReq.heading', { name, what: request.what })}</h1>${request.why ? html`<span class="hz-muted">${t('shareReq.quote', { why: request.why, name })}</span>` : ''}${request.fromEmail ? html`<span class="small hz-muted">${request.fromEmail}</span>` : ''}</span></div>`;

    if (request.status !== 'waiting') {
      const fresh = outcome?.id === request.id;
      return html`${top}<main class="hz-flow__body"><div class="hz-flow__col" style="max-width:760px;gap:20px">
        ${head}
        ${fresh ? '' : html`<p class="body">${t('shareReq.alreadyAnswered', { date: request.decidedAt ? formatDateTime(request.decidedAt) : '' })}</p>`}
        ${decided(request, data)}
      </div></main>`;
    }

    const until = formatDate(endOf(today(), days), 'medium');
    return html`${top}<main class="hz-flow__body"><div class="hz-flow__col" style="max-width:760px;gap:20px">
      ${head}
      <section class="hz-consent" aria-label="${t('shareReq.consentLabel')}">
        <div class="hz-consent__cols">
          <div class="hz-consent__col hz-consent__col--share"><span class="label">${t('shareReq.willSee', { name })}</span><span class="hz-consent__item">${icon('check')}${request.what}</span></div>
          <div class="hz-consent__col hz-consent__col--keep"><span class="label">${t('shareReq.staysPrivate')}</span>
            <span class="hz-consent__item">${icon('lock')}${t('shareReq.keepEntries')}</span>
            <span class="hz-consent__item">${icon('lock')}${t('shareReq.keepAccounts')}</span>
            <span class="hz-consent__item">${icon('lock')}${t('shareReq.keepGroups')}</span>
          </div>
        </div>
        <div class="hz-field"><span class="hz-label">${t('shareReq.howLong')}</span>
          ${segmented('sr-days', days, DAYS.map(value => ({ value, label: t('shareReq.days', { count: Number(value) }) })), { label: t('shareReq.howLong'), block: true })}
          <span class="hz-hint">${t('shareReq.untilHint', { date: until })}</span></div>
        ${notice('info', t('shareReq.honestLead'), t('shareReq.honestText', { name }))}
        ${requestedAccount(request) ? '' : html`<div style="display:flex;flex-direction:column;gap:10px"><span class="label">${t('shareReq.tableTitle')}</span><span class="small hz-muted">${t('shareReq.tableLead', { name })}</span>${monthsTable()}</div>`}
        ${formError ? html`<p class="hz-error" role="alert">${formError}</p>` : ''}
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="hz-btn hz-btn--primary hz-btn--lg" type="button" data-action="approve" ${busy ? 'disabled' : ''}>${icon('check')}${t('shareReq.approve', { count: Number(days) })}</button>
          <button class="hz-btn hz-btn--secondary hz-btn--lg" type="button" data-action="decline" ${busy ? 'disabled' : ''}>${t('shareReq.decline')}</button>
        </div>
      </section>
      <p class="small hz-muted">${t('shareReq.footnote')}</p>
    </div></main>`;
  },
  mount(root, ctx, data) {
    const decide = async approve => {
      if (busy) return;
      busy = true;
      formError = '';
      ctx.rerender();
      const id = ctx.params.id;
      const count = Number(days);
      const result = await store.commit(draft => {
        const target = (draft.qz.privacy.requests || []).find(request => request.id === id);
        if (!target) throw new Error(t('shareReq.gone'));
        if (target.status !== 'waiting') throw new Error(t('shareReq.alreadyAnsweredShort'));
        target.status = approve ? 'approved' : 'declined';
        target.decidedAt = nowIso();
        target.days = approve ? count : 0;
        if (approve) target.endsAt = endOf(today(), count);
        addLog(draft, approve ? 'shareApproved' : 'shareDeclined', approve ? { name: nameOf(target), days: count } : { name: nameOf(target) });
      });
      busy = false;
      if (!result.ok) { formError = commitErrorMessage(result.error); ctx.rerender(); return; }
      outcome = { id, status: approve ? 'approved' : 'declined' };
      toast(approve ? t('shareReq.toastYes') : t('shareReq.toastNo'));
      ctx.rerender();
    };
    const offs = [
      on(root, 'change', 'input[name="sr-days"]', (event, input) => { days = input.value; ctx.rerender(); }),
      on(root, 'click', '[data-action="approve"]', () => decide(true)),
      on(root, 'click', '[data-action="decline"]', () => decide(false)),
      on(root, 'click', '[data-action="offer"]', async (event, button) => {
        const item = data?.communities?.find(entry => entry.org.id === button.dataset.org);
        if (!item) return;
        const saved = await openSharingDialog({ org: item.org, accountId: button.dataset.account, taken: mySharings(item.detail).map(sharing => sharing.accountId) });
        if (!saved) return;
        shared[item.org.id] = true;
        const logged = await logSharing('accountShared', { account: saved.accountName, community: item.org.name });
        toast(t('shareReq.offerDone', { account: saved.accountName, name: item.org.name }));
        if (!logged.ok) toast(commitErrorMessage(logged.error), { kind: 'warn' });
        ctx.rerender();
      }),
    ];
    return () => offs.forEach(off => off());
  },
};
