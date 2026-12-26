// Community ledger — design: canvas/CommunityLedger.dc.html.
// Every approved entry plus requests still waiting, with filters, a treasurer's
// "Add an entry" form (spending above the one-treasurer limit is sent for approval
// instead) and a CSV export of what members can see.

import { t, register, formatDate } from '../../../shared/i18n.js';
import { html, icon, on, toast, segmented, setFieldError, formValues, download, emptyState, openDialog } from '../../ui.js';
import { today } from '../../money.js';
import strings from './ledger.i18n.js';
import {
  communities, loadCommunity, problemPage, communityHead, communityTabs, money, afterChange, plainName, personAvatar,
  categoryText, isTreasurer, canAsk, parseAmount, errorText, tierHint, openAskDialog, receiptsText, entryTitle, entryDay, limitMoney,
} from './shared.js';

register(strings);

let filter = 'all';
let adding = false;
let draft = { flow: 'expense' };

const FILTERS = [['all', 'communityLedger.filterAll'], ['in', 'communityLedger.filterIn'], ['out', 'communityLedger.filterOut'], ['wait', 'communityLedger.filterWait']];

function rowsOf(state) {
  const waiting = state.requests.requests.filter(request => request.status === 'waiting').map(request => ({
    kind: 'request', id: request.id, date: String(request.createdAt).slice(0, 10), what: request.title, category: request.category, by: request.requesterId, byEmail: request.requesterEmail,
    approvals: request.approvals, needed: request.needed, receipts: request.receipts, amount: request.amount, flow: 'expense',
  }));
  const entries = state.entries.entries.map(entry => ({
    kind: 'entry', id: entry.id, date: entry.date, what: entryTitle(entry, state.detail), category: entry.category, by: entry.createdBy, byEmail: entry.createdByEmail,
    source: entry.source, approvals: entry.approvals, needed: entry.needed, receipts: entry.receipts, amount: entry.amount, flow: entry.flow,
    reversed: Boolean(entry.reversed), reversalOf: entry.reversalOf || null,
  }));
  const all = [...waiting, ...entries];
  if (filter === 'in') return all.filter(row => row.kind === 'entry' && row.flow === 'income');
  if (filter === 'out') return all.filter(row => row.flow === 'expense');
  if (filter === 'wait') return waiting;
  return all;
}

function approvalCell(row) {
  if (row.reversalOf) return html`<span class="hz-status hz-status--info">${icon('undo-2')}${t('communityLedger.reversalBadge')}</span>`;
  if (row.reversed) return html`<span class="hz-status hz-status--neutral">${icon('undo-2')}${t('communityLedger.reversedBadge')}</span>`;
  if (row.kind === 'request') return html`<span class="hz-status hz-status--pending">${icon('clock')}${t('communityLedger.ofNeeded', { approvals: row.approvals, needed: row.needed })}</span>`;
  if (row.source === 'request') return html`<span class="hz-status hz-status--ok">${icon('circle-check')}${t('communityLedger.ofNeeded', { approvals: row.approvals ?? row.needed, needed: row.needed })}</span>`;
  return html`<span class="hz-status hz-status--neutral">${icon('minus')}${t('communityLedger.notNeeded')}</span>`;
}

function table(state) {
  const rows = rowsOf(state);
  const c = state.entries.currency;
  const treasurer = isTreasurer(state.detail);
  if (!state.entries.entries.length && !state.requests.requests.some(request => request.status === 'waiting')) {
    return emptyState({ title: t('communityLedger.emptyTitle'), text: t('communityLedger.emptyText'), iconName: 'book-open' });
  }
  if (!rows.length) return html`<p class="small hz-muted hz-card" style="margin:0">${t('communityLedger.emptyFilter')}</p>`;
  const cols = treasurer
    ? '76px minmax(0,2.2fr) minmax(0,1.1fr) minmax(0,1fr) 136px 44px 124px 72px'
    : '76px minmax(0,2.2fr) minmax(0,1.2fr) minmax(0,1fr) 140px 48px 132px';
  const phoneCols = treasurer ? 'minmax(0,1fr) auto 64px' : 'minmax(0,1fr) auto';
  return html`<div class="hz-rows" role="table" aria-label="${t('communityLedger.tableLabel')}" style="--cols:${cols};--cols-phone:${phoneCols}">
    <div class="hz-rows__head" role="row"><span role="columnheader" class="hz-hide-phone">${t('communityLedger.colDate')}</span><span role="columnheader">${t('communityLedger.colEntry')}</span><span role="columnheader" class="hz-hide-phone">${t('communityLedger.colCategory')}</span><span role="columnheader" class="hz-hide-phone">${t('communityLedger.colBy')}</span><span role="columnheader" class="hz-hide-phone">${t('communityLedger.colApprovals')}</span><span role="columnheader" class="hz-hide-phone"><span class="hz-visually-hidden">${t('communityLedger.colReceipt')}</span></span><span role="columnheader" class="is-num">${t('communityLedger.colAmount')}</span>${treasurer ? html`<span role="columnheader"><span class="hz-visually-hidden">${t('communityLedger.reverse')}</span></span>` : ''}</div>
    ${rows.map(row => {
      const name = plainName(state.detail, row.by, row.byEmail);
      const date = entryDay(row.date);
      const income = row.flow === 'income';
      const canReverse = treasurer && row.kind === 'entry' && !row.reversed && !row.reversalOf && row.source !== 'dues';
      return html`<div class="hz-rows__row" role="row"${row.reversed ? html` style="opacity:.65"` : ''}>
        <span role="cell" class="hz-muted hz-hide-phone">${date}</span>
        <span role="cell" class="hz-rows__cell" style="display:flex;flex-direction:column;min-width:0"><span style="font-weight:600;overflow:hidden;text-overflow:ellipsis${row.reversed ? ';text-decoration:line-through' : ''}">${row.what}</span><span class="small hz-muted hz-only-phone">${t('communityLedger.phoneSub', { date, category: categoryText(row.category), name })}</span><span class="hz-only-phone" style="margin-top:4px">${approvalCell(row)}</span></span>
        <span role="cell" class="hz-rows__cell hz-hide-phone">${categoryText(row.category)}</span>
        <span role="cell" class="hz-rows__cell hz-hide-phone" style="display:flex;align-items:center;gap:8px;min-width:0">${personAvatar(state.detail, row.by, 'xs', row.byEmail)}<span style="overflow:hidden;text-overflow:ellipsis">${name}</span></span>
        <span role="cell" class="hz-hide-phone">${approvalCell(row)}</span>
        <span role="cell" class="hz-hide-phone">${row.source === 'dues' ? icon('check', { label: t('community.noReceiptNeeded') }) : icon(row.receipts ? 'paperclip' : 'minus', { label: receiptsText(row.receipts) })}</span>
        <span role="cell" class="is-num"><span class="hz-amount${income ? ' hz-amount--in' : ''} qz-amount">${money(income ? row.amount : -row.amount, c, { sign: income })}</span></span>
        ${treasurer ? html`<span role="cell" style="text-align:right">${canReverse ? html`<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-action="reverse" data-id="${row.id}" data-what="${row.what}" aria-label="${t('communityLedger.reverseLabel', { what: row.what })}">${icon('undo-2', { size: 'sm' })}${t('communityLedger.reverse')}</button>` : ''}</span>` : ''}
      </div>`;
    })}
  </div>`;
}

function hintText(state, values) {
  const settings = state.detail.settings;
  if (values.flow === 'income') return t('communityLedger.incomeDirect');
  const value = parseAmount(values.amount);
  const limit = limitMoney(settings.rules.anyOneUpTo, settings.currency);
  if (value !== null && value > settings.rules.anyOneUpTo) return t('communityLedger.needsApproval', { limit, rule: tierHint(settings, value) });
  return t('communityLedger.direct', { limit });
}
const needsApproval = (state, values) => values.flow === 'expense' && (parseAmount(values.amount) ?? 0) > state.detail.settings.rules.anyOneUpTo;

function addForm(state) {
  const c = state.detail.settings.currency;
  const listId = 'community-ledger-cats';
  const categories = [...new Set(state.entries.entries.map(entry => entry.category).filter(name => name !== '会费'))];
  const values = { flow: draft.flow || 'expense', amount: draft.amount || '' };
  return html`<section class="hz-card hz-pop-in" style="display:flex;flex-direction:column;gap:14px;border-color:var(--community)" aria-labelledby="community-new-h">
    <div style="display:flex;justify-content:space-between;align-items:center"><h2 class="heading" id="community-new-h">${t('communityLedger.newEntry')}</h2><button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-action="close-add" aria-label="${t('communityLedger.closeForm')}">${icon('x')}</button></div>
    <form class="qz-form" data-form="entry" novalidate style="display:flex;flex-direction:column;gap:14px">
      ${segmented('flow', values.flow, [{ value: 'expense', label: t('flow.expense') }, { value: 'income', label: t('flow.income') }], { label: t('communityLedger.flow') })}
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:12px">
        <label class="hz-field"><span class="hz-label">${t('communityLedger.what')}</span><input class="hz-input" name="note" maxlength="80" value="${draft.note || ''}" placeholder="${t('communityLedger.whatHint')}" autocomplete="off"></label>
        <label class="hz-field"><span class="hz-label">${t('communityLedger.amount', { currency: c })}</span><input class="hz-input" name="amount" value="${values.amount}" inputmode="decimal" autocomplete="off"></label>
        <label class="hz-field"><span class="hz-label">${t('communityLedger.category')}</span><input class="hz-input" name="category" maxlength="40" value="${draft.category || ''}" list="${listId}" placeholder="${t('communityLedger.categoryHint')}" autocomplete="off"><datalist id="${listId}">${categories.map(name => html`<option value="${name}"></option>`)}</datalist></label>
        <label class="hz-field"><span class="hz-label">${t('communityLedger.date')}</span><input class="hz-input" name="date" type="date" value="${draft.date || today()}" max="${today()}"></label>
        <label class="hz-field"><span class="hz-label">${t('communityLedger.receipts')}</span><input class="hz-input" name="receipts" type="number" min="0" max="99" step="1" value="${draft.receipts ?? 0}" inputmode="numeric"><span class="hz-hint">${t('communityLedger.receiptsHint')}</span></label>
      </div>
      <div class="hz-notice hz-notice--community" data-hint>${icon('vote')}<span>${hintText(state, values)}</span></div>
      <p class="hz-error" data-form-error hidden></p>
      <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="hz-btn hz-btn--primary" type="submit" data-submit>${needsApproval(state, values) ? t('communityLedger.sendForApproval') : t('communityLedger.save')}</button><button class="hz-btn hz-btn--ghost" type="button" data-action="close-add">${t('action.cancel')}</button></div>
    </form>
  </section>`;
}

function csv(state) {
  const c = state.entries.currency;
  const quote = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const lines = [t('communityLedger.csvHeader')];
  for (const entry of state.entries.entries) {
    lines.push([entry.date, entry.flow === 'income' ? t('flow.income') : t('flow.expense'), (entry.flow === 'income' ? 1 : -1) * entry.amount, c, categoryText(entry.category), entry.note, entry.receipts, plainName(state.detail, entry.createdBy, entry.createdByEmail), t(`communityLedger.source.${['manual', 'request', 'dues'].includes(entry.source) ? entry.source : 'manual'}`)].map(quote).join(','));
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

function openReverseDialog({ orgId, entryId, what, onDone }) {
  let saving = false;
  openDialog({
    title: t('communityLedger.reverseTitle', { what }),
    content: html`<form class="qz-form" novalidate style="display:flex;flex-direction:column;gap:12px">
      <p class="small hz-muted" style="margin:0">${t('communityLedger.reverseHelp')}</p>
      <label class="hz-field"><span class="hz-label">${t('communityLedger.reverseReasonLabel')}</span><input class="hz-input" name="reason" maxlength="80" placeholder="${t('communityLedger.reverseReasonPlaceholder')}" autocomplete="off" autofocus></label>
      <p class="hz-error" data-form-error hidden></p>
    </form>`,
    foot: html`<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn hz-btn--danger" type="button" data-confirm>${icon('undo-2')}${t('communityLedger.reverse')}</button>`,
    locked: () => saving,
    onMount: (root, close) => {
      const form = root.querySelector('form');
      const confirm = root.querySelector('[data-confirm]');
      const err = root.querySelector('[data-form-error]');
      const submit = async event => {
        event?.preventDefault();
        if (saving) return;
        saving = true;
        confirm.disabled = true;
        err.hidden = true;
        try {
          await communities.reverseEntry(orgId, entryId, form.elements.reason.value.trim());
          toast(t('communityLedger.reversedToast'));
          afterChange();
          saving = false;
          close();
          await onDone?.();
        } catch (error) {
          saving = false;
          confirm.disabled = false;
          err.textContent = errorText(error);
          err.hidden = false;
        }
      };
      form.addEventListener('submit', submit);
      confirm.addEventListener('click', submit);
    },
  });
}

export default {
  title: (ctx, state) => (state?.detail ? `${t('communityLedger.title')} · ${state.detail.name}` : t('communityLedger.title')),
  live: false,
  load(ctx) {
    filter = 'all';
    adding = ctx.query.get('add') === '1';
    draft = { flow: 'expense' };
    return loadCommunity(ctx.params.id, { entries: () => communities.entries(ctx.params.id), requests: () => communities.requests(ctx.params.id) });
  },
  render(ctx, state) {
    if (state.error) return problemPage(t('communityLedger.title'), state.error);
    const detail = state.detail;
    const treasurer = isTreasurer(detail);
    const actions = html`<button class="hz-btn hz-btn--secondary" type="button" data-action="export" ${state.entries.entries.length ? '' : 'disabled'}>${icon('download')}${t('communityLedger.export')}</button>${treasurer ? html`<button class="hz-btn hz-btn--primary" type="button" data-action="open-add">${icon('plus')}${t('communityLedger.add')}</button>` : canAsk(detail) ? html`<button class="hz-btn hz-btn--primary" type="button" data-action="ask">${icon('hand-coins')}${t('communityLedger.ask')}</button>` : ''}`;
    return html`<div style="display:flex;flex-direction:column;gap:22px">
      ${communityHead(detail, { scopeText: t('communityLedger.scope', { count: detail.members.length }), actions })}
      ${communityTabs(detail, 'ledger')}
      ${treasurer && adding ? addForm(state) : ''}
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between">
        <div style="display:flex;gap:6px;flex-wrap:wrap" role="radiogroup" aria-label="${t('communityLedger.filterLabel')}">${FILTERS.map(([value, key]) => html`<button class="hz-chip${filter === value ? ' is-active' : ''}" type="button" role="radio" aria-checked="${filter === value ? 'true' : 'false'}" data-filter="${value}">${t(key)}</button>`)}</div>
        <span class="small hz-muted">${t('communityLedger.treasuryNow')} <strong style="color:var(--ink)" class="qz-amount">${money(state.entries.treasury, state.entries.currency)}</strong></span>
      </div>
      ${table(state)}
      <p class="small hz-muted">${t('communityLedger.history')}</p>
    </div>`;
  },
  mount(root, ctx, state) {
    const offs = [on(root, 'click', '[data-action="retry"]', () => ctx.reload())];
    if (!state.detail) return () => offs.forEach(off => off());
    const remember = form => { const values = formValues(form); draft = { ...draft, ...values }; };
    offs.push(on(root, 'click', '[data-filter]', (event, button) => { const form = root.querySelector('[data-form="entry"]'); if (form) remember(form); filter = button.dataset.filter; ctx.rerender(); }));
    offs.push(on(root, 'click', '[data-action="open-add"]', () => { adding = true; ctx.rerender(); root.querySelector('[name="note"]')?.focus(); }));
    offs.push(on(root, 'click', '[data-action="close-add"]', () => { adding = false; draft = { flow: 'expense' }; ctx.rerender(); }));
    offs.push(on(root, 'click', '[data-action="export"]', () => download(t('communityLedger.csvName'), csv(state), 'text/csv;charset=utf-8')));
    offs.push(on(root, 'click', '[data-action="ask"]', () => openAskDialog({ detail: state.detail, categories: [...new Set(state.entries.entries.map(entry => entry.category))], onCreated: () => ctx.reload() })));
    offs.push(on(root, 'click', '[data-action="reverse"]', (event, button) => openReverseDialog({ orgId: state.orgId, entryId: button.dataset.id, what: button.dataset.what, onDone: () => ctx.reload() })));
    const refreshHint = form => {
      const values = formValues(form);
      form.querySelector('[data-hint] span').textContent = hintText(state, values);
      form.querySelector('[data-submit]').textContent = needsApproval(state, values) ? t('communityLedger.sendForApproval') : t('communityLedger.save');
    };
    offs.push(on(root, 'input', '[data-form="entry"]', (event, form) => refreshHint(form)));
    offs.push(on(root, 'change', '[data-form="entry"]', (event, form) => refreshHint(form)));
    offs.push(on(root, 'submit', '[data-form="entry"]', async (event, form) => {
      event.preventDefault();
      const values = formValues(form);
      const amount = parseAmount(values.amount);
      const problems = {
        note: values.note.trim() ? '' : t('community.errorRequired'),
        amount: amount !== null && amount > 0 ? '' : t('community.errorAmount'),
        category: values.category.trim() ? '' : t('community.errorRequired'),
        date: /^\d{4}-\d{2}-\d{2}$/.test(values.date) ? '' : t('community.err.invalid_date'),
      };
      for (const [name, message] of Object.entries(problems)) setFieldError(form, name, message);
      if (Object.values(problems).some(Boolean)) return;
      const submit = form.querySelector('[data-submit]');
      const formError = form.querySelector('[data-form-error]');
      submit.disabled = true;
      formError.hidden = true;
      try {
        if (needsApproval(state, values)) {
          await communities.createRequest(state.orgId, { title: values.note.trim(), amount, category: values.category.trim(), note: '', receipts: Number(values.receipts) || 0 });
          toast(t('communityLedger.sent'));
        } else {
          await communities.addEntry(state.orgId, { date: values.date, amount, flow: values.flow, category: values.category.trim(), note: values.note.trim(), receipts: Number(values.receipts) || 0 });
          toast(t('communityLedger.saved'));
        }
        afterChange();
        adding = false;
        draft = { flow: 'expense' };
        ctx.navigate(`/app/community/${encodeURIComponent(state.orgId)}/ledger`, { replace: true });
      } catch (error) {
        submit.disabled = false;
        formError.textContent = errorText(error);
        formError.hidden = false;
      }
    }));
    return () => offs.forEach(off => off());
  },
};
