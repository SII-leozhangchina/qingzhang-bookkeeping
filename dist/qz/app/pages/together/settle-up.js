// Settle up — design: canvas/SettleUp.dc.html.
// The suggested payments that involve me (detail.settlePath), each with the honest
// actions groups support: record a payment made outside Qingzhang (api.groups.settle,
// method "offline" on the server), copy a friendly reminder, or create a pay link
// (/app/group/:id/pay). No money moves here; the design's wallet and Alipay options are
// not offered because groups cannot pay anyone.

import { t, register } from '../../../shared/i18n.js';
import { html, icon, notice, emptyState, on, confirmDialog, copyText, setFieldError, toast } from '../../ui.js';
import { api } from '../../api.js';
import {
  loadGroup, refreshGroup, groupProblem, backToGroup, meId, nameIn, sentenceName, personAvatar, activeMembers, money,
  parseCents, centsText, isSettled, myNet, isVirtualMember,
} from './_together-shared.js';
import { openSettlementPoster } from './_settlement-card.js';
import strings from './settle-up.i18n.js';

register(strings);

let busy = false;

function oweCard(detail, transfer) {
  const name = sentenceName(detail, transfer.to);
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-label="${t('settleUp.youOwe', { name, amount: money(transfer.amount, detail.currency) })}">
    <div style="display:flex;align-items:center;gap:14px">${personAvatar(detail, transfer.to, 'lg')}<span style="flex:1;min-width:0"><h2 class="title-sm" style="overflow-wrap:anywhere">${t('settleUp.youOwe', { name, amount: money(transfer.amount, detail.currency) })}</h2><span class="small hz-muted">${t('settleUp.youOweSub', { group: detail.name })}</span></span></div>
    <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="hz-btn hz-btn--primary" type="button" data-action="record" data-from="${transfer.from}" data-to="${transfer.to}" data-amount="${centsText(Math.round(transfer.amount * 100))}">${icon('banknote')}${t('settleUp.iPaid', { name })}</button></div>
  </section>`;
}

function owedCard(detail, transfer) {
  const name = sentenceName(detail, transfer.from);
  const virtualDebtor = isVirtualMember(detail, transfer.from);
  const payHref = `/app/group/${encodeURIComponent(detail.id)}/pay?to=${encodeURIComponent(transfer.from)}&amount=${centsText(Math.round(transfer.amount * 100))}`;
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-label="${t('settleUp.owesYou', { name, amount: money(transfer.amount, detail.currency) })}">
    <div style="display:flex;align-items:center;gap:14px">${personAvatar(detail, transfer.from, 'lg')}<span style="flex:1;min-width:0"><h2 class="title-sm" style="overflow-wrap:anywhere">${t('settleUp.owesYou', { name, amount: money(transfer.amount, detail.currency) })}</h2><span class="small hz-muted">${t('settleUp.owesYouSub', { group: detail.name })}</span></span></div>
    <div style="display:flex;gap:10px;flex-wrap:wrap">
      ${virtualDebtor ? '' : html`<a class="hz-btn hz-btn--primary" href="${payHref}">${icon('link')}${t('settleUp.payLink')}</a>`}
      <button class="hz-btn hz-btn--secondary" type="button" data-action="remind" data-name="${name}" data-amount="${money(transfer.amount, detail.currency)}">${icon('message-circle')}${t('settleUp.remind')}</button>
      <button class="hz-btn ${virtualDebtor ? 'hz-btn--primary' : 'hz-btn--secondary'}" type="button" data-action="record" data-from="${transfer.from}" data-to="${transfer.to}" data-amount="${centsText(Math.round(transfer.amount * 100))}">${t('settleUp.theyPaid', { name })}</button>
    </div>
  </section>`;
}

function othersCard(detail, list) {
  if (!list.length) return '';
  return html`<details class="hz-card" style="padding:16px 22px"><summary class="label" style="cursor:pointer">${t('settleUp.others', { count: list.length })}</summary>
    ${list.map(transfer => html`<div style="display:grid;grid-template-columns:32px minmax(0,1fr) auto;gap:10px;align-items:center;padding:12px 0;border-top:1px solid var(--line);margin-top:8px">
      ${personAvatar(detail, transfer.from, 'sm')}
      <span style="display:flex;flex-direction:column;min-width:0"><span class="label">${t('settleUp.pays', { from: sentenceName(detail, transfer.from), to: sentenceName(detail, transfer.to) })}</span><span class="small hz-muted qz-amount">${money(transfer.amount, detail.currency)}</span></span>
      <button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-action="record" data-from="${transfer.from}" data-to="${transfer.to}" data-amount="${centsText(Math.round(transfer.amount * 100))}">${t('settleUp.markPaid')}</button>
    </div>`)}
  </details>`;
}

function recordForm(detail) {
  const members = activeMembers(detail);
  const me = meId();
  const others = members.filter(member => member.userId !== me);
  const option = (member, selected) => html`<option value="${member.userId}" ${selected ? html`selected` : ''}>${nameIn(detail, member.userId)}</option>`;
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="settle-record-h">
    <h2 class="heading" id="settle-record-h">${t('settleUp.recordTitle')}</h2>
    ${notice('info', '', t('settleUp.recordNote'))}
    <form id="settle-form" novalidate style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:12px;align-items:end">
      <label class="hz-field"><span class="hz-label">${t('settleUp.from')}</span><select class="hz-select" name="from">${members.map(member => option(member, member.userId === me))}</select></label>
      <label class="hz-field"><span class="hz-label">${t('settleUp.to')}</span><select class="hz-select" name="to">${members.map(member => option(member, member.userId === others[0]?.userId))}</select></label>
      <label class="hz-field"><span class="hz-label">${t('settleUp.amount', { currency: detail.currency })}</span><input class="hz-input" name="amount" inputmode="decimal" autocomplete="off" placeholder="0.00"></label>
      <button class="hz-btn hz-btn--primary" type="submit" style="min-height:48px">${t('settleUp.record')}</button>
    </form>
  </section>`;
}

function page(detail) {
  const me = meId();
  const path = detail.settlePath || [];
  const mineOut = path.filter(transfer => transfer.from === me);
  const mineIn = path.filter(transfer => transfer.to === me);
  const others = path.filter(transfer => transfer.from !== me && transfer.to !== me);
  const net = myNet(detail);
  // The design sets this page in one centred column (about 800px).
  return html`<div style="max-width:800px;width:100%;margin:0 auto;display:flex;flex-direction:column;gap:22px">
    ${backToGroup(detail)}
    <div class="hz-pagehead"><div class="hz-pagehead__text"><h1 class="headline" id="qz-page-title" tabindex="-1">${t('settleUp.title')}</h1><span class="hz-muted">${t('settleUp.subtitle', { group: detail.name })}</span></div><div class="hz-pagehead__actions"><button class="hz-btn hz-btn--secondary" type="button" data-action="poster">${icon('image')}${t('settleUp.poster')}</button></div></div>
    ${!mineOut.length && !mineIn.length ? html`<section class="hz-card">${emptyState({ title: isSettled(net) ? t('settleUp.squareTitle') : t('settleUp.noSuggestion'), text: path.length ? t('settleUp.squareOthers') : t('settleUp.squareText'), iconName: 'circle-check' })}</section>` : ''}
    ${mineOut.map(transfer => oweCard(detail, transfer))}
    ${mineIn.map(transfer => owedCard(detail, transfer))}
    ${othersCard(detail, others)}
    ${activeMembers(detail).length > 1 ? recordForm(detail) : ''}
    <p class="small hz-muted">${t('settleUp.footer')}</p></div>`;
}

async function record(ctx, state, { from, to, amountText }) {
  if (busy) return false;
  const detail = state.detail;
  const yes = await confirmDialog({
    title: t('settleUp.confirmTitle'),
    body: t('settleUp.confirmBody', { from: nameIn(detail, from), to: to === meId() ? t('settleUp.youLower') : sentenceName(detail, to), amount: money(Number(amountText), detail.currency) }),
    confirmLabel: t('settleUp.record'),
  });
  if (!yes) return false;
  busy = true;
  try {
    await api.groups.settle(detail.id, { from, to, amount: amountText });
    toast(t('settleUp.recorded'));
  } catch (error) {
    toast(error?.userMessage || t('error.generic'), { kind: 'danger' });
    busy = false;
    return false;
  }
  busy = false;
  await refreshGroup(state);
  ctx.rerender();
  return true;
}

export default {
  title: () => t('settleUp.title'),
  load: ctx => { busy = false; return loadGroup(ctx.params.id); },
  render(ctx, state) {
    if (!state?.detail) return html`<a class="hz-back" href="/app/together">${icon('arrow-left')}${t('settleUp.back')}</a><h1 class="hz-visually-hidden" id="qz-page-title" tabindex="-1">${t('settleUp.title')}</h1>${groupProblem(state?.error)}`;
    return page(state.detail);
  },
  mount(root, ctx, state) {
    const offs = [
      on(root, 'click', '[data-action="retry-group"]', async () => { await refreshGroup(state); ctx.rerender(); }),
      on(root, 'click', '[data-action="poster"]', () => { if (state?.detail) openSettlementPoster(state.detail); }),
      on(root, 'click', '[data-action="record"]', (event, button) => record(ctx, state, { from: button.dataset.from, to: button.dataset.to, amountText: button.dataset.amount })),
      on(root, 'click', '[data-action="remind"]', (event, button) => copyText(t('settleUp.reminderText', { name: button.dataset.name, amount: button.dataset.amount, group: state.detail.name }))),
      on(root, 'submit', '#settle-form', async event => {
        event.preventDefault();
        const form = event.target;
        const from = form.elements.from.value;
        const to = form.elements.to.value;
        const cents = parseCents(form.elements.amount.value);
        setFieldError(form, 'to', from === to ? t('settleUp.samePerson') : '');
        setFieldError(form, 'amount', cents === null || cents <= 0 ? t('settleUp.amountInvalid') : '');
        if (from === to || cents === null || cents <= 0) { form.querySelector('[aria-invalid="true"]')?.focus(); return; }
        await record(ctx, state, { from, to, amountText: centsText(cents) });
      }),
    ];
    return () => offs.forEach(off => off());
  },
  live: false,
};
