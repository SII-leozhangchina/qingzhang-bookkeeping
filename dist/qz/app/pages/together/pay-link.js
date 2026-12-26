// Create a pay link — design: canvas/PayRequest.dc.html, seen from the sender's side.
// For someone who owes me: `${origin}/pay#d=` + base64url(JSON {v:1, group, groupId, to,
// toEmail, from, amount, currency, note, expires}). `to` is who gets the money (me),
// `from` is who pays. The public /pay page (another slice) decodes the same fields.
// The data stays in the link (after #, never sent to a server). Each link is recorded
// in qz.privacy.links via store.commit so it shows on the Privacy page.

import { t, register, formatDate, formatMoneyText } from '../../../shared/i18n.js';
import { html, icon, avatar, notice, on, setFieldError, copyText, toast } from '../../ui.js';
import { store, commitErrorMessage } from '../../store.js';
import { newId } from '../../model.js';
import { today } from '../../money.js';
import {
  loadGroup, refreshGroup, groupProblem, backToGroup, meId, meEmail, plainName, sentenceName, activeMembers, money,
  parseCents, centsText, encodePayload, addDays, shareOrCopy,
} from './_together-shared.js';
import strings from './pay-link.i18n.js';

register(strings);

let form = null;     // { from, amount, note, expires, link, problem, saving }

function owedToMe(detail) {
  return (detail.settlePath || []).filter(transfer => transfer.to === meId());
}

function freshForm(detail, query) {
  const others = activeMembers(detail).filter(member => member.userId !== meId());
  const debts = owedToMe(detail);
  const wanted = query.get('to');
  const from = others.some(member => member.userId === wanted) ? wanted : debts[0]?.from || others[0]?.userId || '';
  const debt = debts.find(transfer => transfer.from === from);
  const queryCents = parseCents(query.get('amount') || '');
  const cents = queryCents && queryCents > 0 ? queryCents : debt ? Math.round(debt.amount * 100) : null;
  return { from, amount: cents ? centsText(cents) : '', note: t('payLink.defaultNote', { group: detail.name }), expires: addDays(today(), 7), link: '', problem: '', saving: false };
}

function previewCard(detail) {
  const cents = parseCents(form.amount);
  const me = plainName(meId());
  return html`<div class="hz-card" style="padding:28px;display:flex;flex-direction:column;gap:16px;box-shadow:var(--shadow-float)" aria-label="${t('payLink.previewLabel')}">
    <div style="display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center">
      ${avatar(me, { self: true, size: 'xl' })}
      <span class="small hz-muted">${t('payLink.asks', { name: me })}</span>
      <span class="figure-xl qz-amount" data-preview="amount">${cents && cents > 0 ? money(cents / 100, detail.currency) : money(0, detail.currency)}</span>
      <span class="hz-muted" data-preview="note" style="overflow-wrap:anywhere">${form.note.trim() || t('payLink.noNote', { group: detail.name })}</span>
    </div>
    <p class="small hz-muted" style="text-align:center" data-preview="expires">${t('payLink.expiresLine', { date: formatDate(form.expires, 'full') })}</p>
  </div>`;
}

function formView(detail) {
  const others = activeMembers(detail).filter(member => member.userId !== meId());
  if (!others.length) {
    return html`<section class="hz-card"><div class="hz-empty"><div class="hz-empty__art" aria-hidden="true">${icon('users')}</div><p class="hz-empty__title">${t('payLink.aloneTitle')}</p><p class="hz-empty__text">${t('payLink.aloneText')}</p><a class="hz-btn hz-btn--primary" href="/app/group/${encodeURIComponent(detail.id)}/settings">${t('payLink.invite')}</a></div></section>`;
  }
  const debts = owedToMe(detail);
  const owes = id => debts.find(transfer => transfer.from === id);
  return html`<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(380px,100%),1fr));gap:28px;align-items:start">
    <form id="pay-form" novalidate class="hz-card" style="display:flex;flex-direction:column;gap:18px">
      <label class="hz-field"><span class="hz-label">${t('payLink.who')}</span><select class="hz-select" name="from">${others.map(member => html`<option value="${member.userId}" ${member.userId === form.from ? html`selected` : ''}>${owes(member.userId) ? t('payLink.whoOwes', { name: sentenceName(detail, member.userId), amount: money(owes(member.userId).amount, detail.currency) }) : sentenceName(detail, member.userId)}</option>`)}</select>${debts.length ? '' : html`<span class="hz-hint">${t('payLink.nobodyOwes')}</span>`}</label>
      <label class="hz-field"><span class="hz-label">${t('payLink.amount', { currency: detail.currency })}</span><input class="hz-input" name="amount" inputmode="decimal" autocomplete="off" value="${form.amount}" placeholder="0.00" style="font:600 20px/28px var(--font-sans);font-variant-numeric:tabular-nums"></label>
      <label class="hz-field"><span class="hz-label">${t('payLink.note')}</span><input class="hz-input" name="note" maxlength="120" autocomplete="off" value="${form.note}"><span class="hz-hint">${t('payLink.noteHint')}</span></label>
      <label class="hz-field"><span class="hz-label">${t('payLink.expires')}</span><input class="hz-input" name="expires" type="date" min="${addDays(today(), 1)}" max="${addDays(today(), 90)}" value="${form.expires}"></label>
      ${notice('', t('payLink.privacyLead'), t('payLink.privacyText'))}
      <div data-slot="problem" aria-live="polite">${form.problem ? notice('danger', '', form.problem) : ''}</div>
      <button class="hz-btn hz-btn--primary hz-btn--lg hz-btn--block" type="submit" ${form.saving ? html`disabled` : ''}>${icon('link')}${form.link ? t('payLink.createAgain') : t('payLink.create')}</button>
      ${form.link ? html`<div class="hz-pop-in" style="display:flex;flex-direction:column;gap:10px" role="status">
        <span class="label">${t('payLink.ready')}</span>
        <div class="hz-address" style="font-weight:500;font-size:13px;line-height:18px"><span data-slot="link">${form.link}</span></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="copy">${icon('copy')}${t('action.copy')}</button><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="share">${icon('share-2')}${t('action.share')}</button><a class="hz-btn hz-btn--ghost hz-btn--sm" href="${form.link}" target="_blank" rel="noopener">${icon('eye')}${t('payLink.openPreview')}</a></div>
        <span class="small hz-muted">${t('payLink.recorded')} <a class="hz-textbtn" href="/app/privacy">${t('payLink.seePrivacy')}</a></span>
      </div>` : ''}
    </form>
    <aside style="display:flex;flex-direction:column;gap:12px"><span class="small hz-muted">${t('payLink.previewTitle', { name: sentenceName(detail, form.from) })}</span><div data-slot="preview">${previewCard(detail)}</div></aside>
  </div>`;
}

async function create(root, ctx, state) {
  const detail = state.detail;
  const formEl = root.querySelector('#pay-form');
  const cents = parseCents(form.amount);
  let bad = false;
  if (cents === null || cents <= 0) { setFieldError(formEl, 'amount', t('payLink.amountInvalid')); bad = true; } else setFieldError(formEl, 'amount', '');
  const latest = addDays(today(), 90);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.expires) || form.expires <= today() || form.expires > latest) { setFieldError(formEl, 'expires', t('payLink.expiresInvalid')); bad = true; } else setFieldError(formEl, 'expires', '');
  if (!form.from) bad = true;
  if (bad) { formEl.querySelector('[aria-invalid="true"]')?.focus(); return; }
  const payer = sentenceName(detail, form.from);
  const payload = {
    v: 1, group: detail.name, groupId: detail.id,
    to: plainName(meId()), toEmail: meEmail(), from: payer,
    amount: Number(centsText(cents)), currency: detail.currency,
    note: form.note.trim().slice(0, 120), expires: form.expires,
  };
  const link = `${window.location.origin}/pay#d=${encodePayload(payload)}`;
  form.saving = true;
  form.problem = '';
  ctx.rerender();
  const record = {
    id: newId('link'), kind: 'pay', title: t('payLink.recordTitle', { name: payer, amount: formatMoneyText(cents / 100, detail.currency) }),
    scope: detail.name, createdAt: new Date().toISOString(), expiresAt: form.expires, opens: 0, revoked: false, token: '',
  };
  const result = await store.commit(draft => {
    const links = Array.isArray(draft.qz.privacy.links) ? draft.qz.privacy.links : [];
    draft.qz.privacy.links = [...links, record].slice(-500);
  });
  form.saving = false;
  if (!result.ok) {
    // The link is only shown once it is listed on the Privacy page.
    form.problem = t('payLink.saveFailed', { message: commitErrorMessage(result.error) });
    ctx.rerender();
    return;
  }
  form.link = link;
  toast(t('payLink.created'));
  ctx.rerender();
  root.querySelector('[data-action="copy"]')?.focus();
}

function updatePreview(root, detail) {
  const slot = root.querySelector('[data-slot="preview"]');
  if (slot) slot.innerHTML = String(previewCard(detail));
}

export default {
  title: () => t('payLink.title'),
  async load(ctx) {
    const state = await loadGroup(ctx.params.id);
    form = state.detail ? freshForm(state.detail, ctx.query) : null;
    return state;
  },
  render(ctx, state) {
    const detail = state?.detail;
    if (!detail) return html`<a class="hz-back" href="/app/together">${icon('arrow-left')}${t('payLink.back')}</a><h1 class="hz-visually-hidden" id="qz-page-title" tabindex="-1">${t('payLink.title')}</h1>${groupProblem(state?.error)}`;
    if (!form) form = freshForm(detail, ctx.query);
    return html`${backToGroup(detail)}
      <div class="hz-pagehead"><div class="hz-pagehead__text"><h1 class="headline" id="qz-page-title" tabindex="-1">${t('payLink.title')}</h1><span class="hz-muted">${t('payLink.subtitle')}</span></div></div>
      ${formView(detail)}`;
  },
  mount(root, ctx, state) {
    const detail = state?.detail;
    const offs = [on(root, 'click', '[data-action="retry-group"]', async () => { await refreshGroup(state); if (state.detail) form = freshForm(state.detail, ctx.query); ctx.rerender(); })];
    if (detail) {
      offs.push(
        on(root, 'input', 'input', (event, input) => {
          if (input.name === 'amount') form.amount = input.value;
          else if (input.name === 'note') form.note = input.value;
          else if (input.name === 'expires') form.expires = input.value;
          else return;
          if (form.link) { form.link = ''; root.querySelector('[data-slot="link"]')?.closest('.hz-pop-in')?.remove(); }
          updatePreview(root, detail);
        }),
        on(root, 'change', 'select[name="from"], input[name="expires"]', (event, input) => {
          if (input.name === 'from') {
            form.from = input.value;
            const debt = owedToMe(detail).find(transfer => transfer.from === form.from);
            if (debt) form.amount = centsText(Math.round(debt.amount * 100));
            form.link = '';
            ctx.rerender();
            root.querySelector('select[name="from"]')?.focus();
          } else { form.expires = input.value; updatePreview(root, detail); }
        }),
        on(root, 'submit', '#pay-form', event => { event.preventDefault(); if (!form.saving) create(root, ctx, state); }),
        on(root, 'click', '[data-action="copy"]', () => copyText(form.link)),
        on(root, 'click', '[data-action="share"]', async () => {
          const outcome = await shareOrCopy({ title: t('payLink.title'), text: t('payLink.shareText', { name: sentenceName(detail, form.from), group: detail.name }), url: form.link });
          if (outcome === 'copied') toast(t('action.copied'));
          else if (outcome === 'failed') toast(t('error.generic'), { kind: 'warn' });
        }),
      );
    }
    return () => offs.forEach(off => off());
  },
  live: false,
};
