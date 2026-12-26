// Entry details — design: canvas/TxnDetail.dc.html.
// One entry by id: amount, category (optionally save a merchant or keyword rule
// with the same preview as the review queue), account, date and time, note,
// tags, source, import batch and review state. Edit opens the add-entry form; Delete asks first
// and offers Undo; "Split with a group" adds it to a group (api.groups) and tags it group:<name>.
// Not shown from the design: the receipt card and history timeline (no receipt storage or
// audit log exists) and "Hide from reports" (no such setting in the books).

import { applyRule, previewRule, ruleOptions, hasMerchant, categoryError } from './_rule-preview.js';
import { t, register, formatDate, formatTime, formatMoney, formatDateTime } from '../../../shared/i18n.js';
import { amountsHidden } from '../../../shared/prefs.js';
import { isRouteEnabled } from '../../../shared/features.js';
import { html, raw, icon, status, scope, notice, emptyState, skeleton, on, setFieldError, toast, confirmDialog, openDialog } from '../../ui.js';
import { store, commitErrorMessage } from '../../store.js';
import { api } from '../../api.js';
import { currentUser } from '../../../shared/session.js';
import { L, today, txnById, transactions, dayLabel, categoryLabel, categoryIcon, categoryClass, sourceLabel } from '../../money.js';
import { loadMoneyStyles, categoryGroups, categoriesFor, importBatchOf, groupTagOf, parentFor } from './_money-a-shared.js';
import { splitSiblings } from './_reconcile-split.js';
import { duplicatePrefillFromEntry } from './_activity-queries.js';
import strings from './entry.i18n.js';

register(strings);

const UNNAMED = '未命名交易'; // L.normalize's stored placeholder for an entry without a merchant
const safeReturn = value => (/^\/app\/[^/]/.test(value || '') ? value : '');
const backHref = ctx => safeReturn(ctx.query.get('return')) || '/app/money';

function row(sub, title, { right = '', first = false } = {}) {
  return html`<div class="hz-li"${first ? raw(' style="border-top:0"') : ''}><span class="hz-li__main"><span class="hz-li__sub">${sub}</span><span class="hz-li__title">${title}</span></span>${right}</div>`;
}

function headAmount(txn, flow) {
  const style = 'font-family:var(--font-display);font-size:44px;line-height:48px;font-weight:400';
  if (flow === 'income') return html`<span class="hz-amount hz-amount--in qz-amount" data-amount style="${style}">${formatMoney(txn.amount, txn.currency, { sign: true })}</span>`;
  if (flow === 'transfer') return html`<span class="hz-amount qz-amount" data-amount style="${style}">${formatMoney(Math.abs(txn.amount), txn.currency)}</span>`;
  return html`<span class="hz-amount qz-amount" data-amount style="${style}">${formatMoney(txn.amount, txn.currency, { sign: flow === 'balance' })}</span>`;
}

function categoryRow(txn, flow) {
  const pending = txn.confirmed === false ? status('pending', t('status.needsReview')) : '';
  if (txn.qzSandbox || flow === 'balance' || !categoriesFor(flow, { includeHidden: true }).length) {
    return row(t('entry.category'), categoryLabel(txn.category), { first: true, right: pending });
  }
  const groups = categoryGroups(flow);
  const known = groups.some(group => group.items.some(category => category.label === txn.category));
  const canLearn = ['income', 'expense'].includes(flow);
  const merchant = hasMerchant(txn);
  return html`<div class="hz-li" style="border-top:0"><form class="qz-catform" data-form="category" novalidate>
    <span style="display:flex;justify-content:space-between;gap:10px;align-items:center"><span class="hz-li__sub">${t('entry.category')}</span>${pending}</span>
    <div class="qz-catform__row">
      <select class="hz-select" name="category" aria-label="${t('entry.changeCategory')}">
        ${known ? '' : html`<option value="${txn.category}" selected>${categoryLabel(txn.category)}</option>`}
        ${groups.map(group => html`<optgroup label="${categoryLabel(group.parent)}">${group.items.map(category => html`<option value="${category.label}" ${category.label === txn.category ? raw('selected') : ''}>${categoryLabel(category.label)}</option>`)}</optgroup>`)}
      </select>
      <button class="hz-btn hz-btn--secondary" type="submit" data-save-category ${txn.confirmed === false ? '' : raw('disabled')}>${txn.confirmed === false ? t('entry.confirmCategory') : t('entry.saveCategory')}</button>
    </div>
    ${canLearn ? html`<label class="hz-field"><span class="hz-label">${t('review.next')}</span>
      <select class="hz-select" name="rule" data-field="rule" aria-label="${merchant ? t('review.nextFor', { merchant: txn.merchant }) : t('review.next')}">
        ${ruleOptions(txn)}
      </select>
    </label>
    <label class="hz-field" data-keyword-field hidden><span class="hz-label">${t('review.keyword')}</span>
      <input class="hz-input" name="keyword" data-field="keyword" maxlength="100" autocomplete="off" placeholder="${t('review.keywordPlaceholder')}" disabled required>
    </label>` : ''}
    <div data-rule-preview aria-live="polite"></div>
  </form></div>`;
}

function detailsList(txn, flow, compact = false) {
  const account = (store.ledger?.accounts || []).find(item => item.id === txn.accountId);
  const card = account?.cardNumber ? ` ${L().maskedCardNumber(account.cardNumber)}` : '';
  const imported = txn.source && txn.source !== '手动';
  const accountSub = { income: t('entry.paidInto'), expense: t('entry.paidWith'), transfer: t('entry.from'), balance: t('entry.account') }[flow];
  const batch = importBatchOf(txn.id);
  const rows = [
    categoryRow(txn, flow),
    row(accountSub, `${txn.account}${card}`, { right: imported ? status('ok', t('entry.imported'), 'link') : html`<span class="small hz-muted">${t('entry.byHand')}</span>` }),
  ];
  if (flow === 'transfer') {
    rows.push(row(t('entry.to'), txn.targetAccount || t('entry.none'), { right: html`<span class="figure qz-amount" data-amount>${formatMoney(txn.targetAmount || Math.abs(txn.amount), txn.targetCurrency || txn.currency)}</span>` }));
  }
  rows.push(row(t('entry.when'), t('entry.whenValue', { date: formatDate(txn.date, 'full'), time: formatTime(txn.time) || '00:00' })));
  if (!compact) rows.push(row(t('entry.shop'), txn.merchant === UNNAMED ? t('entry.unnamed') : txn.merchant, { right: html`<span class="small hz-muted">${imported ? t('entry.shopImported') : t('entry.shopManual')}</span>` }));
  rows.push(txn.qzSandbox ? row(t('entry.note'), txn.note || t('entry.none')) : html`<div class="hz-li"><label class="hz-li__main" style="width:100%"><span class="hz-li__sub">${t('entry.note')}</span><input class="hz-input" name="note" id="entry-note" maxlength="2000" value="${txn.note}" placeholder="${t('entry.notePlaceholder')}" style="min-height:44px;margin-top:6px"></label></div>`);
  rows.push(row(t('entry.tags'), (txn.tags || []).length ? html`<span style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">${txn.tags.map(tag => (tag.startsWith('group:') ? scope('shared', tag.slice(6)) : html`<a class="hz-chip" style="min-height:32px" href="/app/money?q=${encodeURIComponent(tag)}">${tag}</a>`))}</span>` : t('entry.noTags')));
  rows.push(row(t('entry.source'), sourceLabel(txn.source) || t('entry.none'), {
    right: batch ? html`<a class="hz-textbtn" href="/app/import/history">${t('entry.batch', { name: batch.label || t('entry.batchUnnamed'), date: batch.importedAt ? formatDateTime(batch.importedAt) : '' })}</a>` : '',
  }));
  rows.push(row(t('entry.state'), txn.confirmed === false ? t('entry.stateReview') : t('entry.stateConfirmed'), {
    right: txn.confirmed === false && !txn.qzSandbox ? html`<button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-action="confirm">${icon('check', { size: 'sm' })}${t('entry.confirm')}</button>` : status('ok', t('entry.confirmed')),
  }));
  return html`<section class="hz-list" aria-label="${t('entry.details')}">${rows}</section>`;
}

function shareCard(txn, flow) {
  const group = groupTagOf(txn);
  const groups = store.remote.groups;
  let action = '';
  if (flow === 'expense' && groups.status !== 'unavailable') {
    if (groups.status === 'idle' || groups.status === 'loading') action = skeleton(1);
    else if (groups.status === 'error') action = html`<p class="small hz-muted">${groups.error?.userMessage || t('state.errorBody')} <button class="hz-textbtn" type="button" data-action="retry-groups">${t('action.retry')}</button></p>`;
    else if (!(groups.data?.groups || []).length) action = html`<p class="small hz-muted">${t('entry.noGroups')} <a class="hz-textbtn" href="/app/together/new">${t('entry.startGroup')}</a></p>`;
    else action = html`<button class="hz-btn hz-btn--secondary" type="button" data-action="split" style="align-self:flex-start">${icon('split')}${group ? t('entry.splitAgain') : t('entry.split')}</button>`;
  }
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="entry-see-h">
    <h2 class="heading" id="entry-see-h">${t('entry.whoSees')}</h2>
    <span style="align-self:flex-start">${group ? scope('shared', group) : scope('private', t('scope.private'))}</span>
    <p class="small hz-muted">${group ? t('entry.sharedText', { group }) : t('entry.privateText')}</p>
    ${action}
  </section>`;
}

function splitGroupCard(txn) {
  const group = splitSiblings(transactions(), txn);
  if (group.entries.length < 2) return '';
  const currentIndex = Math.max(1, group.entries.findIndex(item => item.id === txn.id) + 1);
  return html`<section class="hz-card" id="entry-split-group" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="entry-split-group-h">
    <div style="display:flex;flex-direction:column;gap:2px">
      <h2 class="heading" id="entry-split-group-h" style="display:flex;align-items:center;gap:8px">${icon('split', { size: 'sm' })}${t('entry.splitGroupTitle')}</h2>
      <span class="small hz-muted">${t('entry.splitGroupSummary', { index: currentIndex, total: group.entries.length, amount: formatMoney(group.totalAmount, group.currency) })}</span>
    </div>
    <div>
      ${group.entries.map((item, idx) => {
        const flow = L().flowOf(item);
        const catText = categoryLabel(item.category);
        const amtText = formatMoney(item.amount, item.currency, { sign: flow === 'income' });
        const inner = html`<span class="qz-split-sib__main">
          <span class="hz-cat hz-cat--sm ${categoryClass(item)}">${icon(categoryIcon(item.category, flow))}</span>
          <span class="qz-split-sib__text">
            <span class="qz-split-sib__title">${catText}</span>
            <span class="small hz-muted">${item.id === txn.id ? t('entry.splitGroupCurrent') : (item.note || '')}</span>
          </span>
        </span>
        <span class="figure qz-amount" data-amount>${amtText}</span>`;
        if (item.id === txn.id) return html`<div class="qz-split-sib qz-split-sib--current" aria-current="page">${inner}</div>`;
        return html`<a class="qz-split-sib" href="/app/money/entry/${encodeURIComponent(item.id)}" aria-label="${t('entry.splitGroupOpen', { index: idx + 1, category: catText })}">${inner}</a>`;
      })}
    </div>
  </section>`;
}

function notFound(ctx) {
  if (ctx.panel) return html`<button type="button" data-panel-close class="hz-btn">${icon('x')}${t('action.close')}</button><p>${t('entry.notFoundTitle')}</p>`;
  return html`<a class="hz-back" data-entry-back href="${backHref(ctx)}">${icon('arrow-left')}${t(backHref(ctx) === '/app/home' ? 'nav.home' : 'entry.back')}</a>
    <h1 class="hz-visually-hidden" id="qz-page-title" tabindex="-1">${t('entry.notFoundTitle')}</h1>
    ${emptyState({ title: t('entry.notFoundTitle'), text: t('entry.notFoundText'), actionLabel: t('entry.back'), href: '/app/money', iconName: 'file-search' })}`;
}

// ---------------------------------------------------------------- actions

function categoryChoice(form) {
  const rule = form.elements.rule?.value ?? 'none';
  return { category: form.elements.category.value, rule, keyword: rule === 'keyword' ? form.elements.keyword.value : '' };
}

function setCategoryDisabled(form, disabled) {
  form.querySelector('[data-save-category]').disabled = disabled;
  const confirm = form.closest('.hz-list')?.querySelector('[data-action="confirm"]');
  if (confirm) confirm.disabled = disabled;
}

function refreshCategory(form, txn) {
  if (!txn || form.inert) return;
  const spec = categoryChoice(form);
  const input = form.elements.keyword;
  if (input) {
    input.disabled = spec.rule !== 'keyword';
    input.closest('[data-keyword-field]').hidden = input.disabled;
    if (input.disabled) input.value = '';
  }
  const error = categoryError(txn, spec);
  setFieldError(form, 'keyword', error === 'review.errKeyword' ? t(error) : '');
  setFieldError(form, 'rule', error && error !== 'review.errKeyword' ? t(error) : '');
  previewRule(form, txn, error ? { rule: 'none' } : spec);
  const changed = spec.category !== txn.category || spec.rule !== 'none' || txn.confirmed === false;
  setCategoryDisabled(form, !changed || Boolean(error));
}

async function saveCategory(form, txn, expected) {
  if (form.inert) return;
  const spec = categoryChoice(form);
  const { rule, category } = spec;
  if (categoryError(txn, spec)) {
    refreshCategory(form, txn);
    form.querySelector('[aria-invalid="true"]')?.focus();
    return;
  }
  form.inert = true;
  setCategoryDisabled(form, true);
  let updated = 0;
  const result = await store.commit(draft => {
    const entry = draft.transactions.find(item => item.id === txn.id);
    if (!entry) throw new Error(t('entry.gone'));
    if (entry.qzSandbox) throw new Error(t('entry.sandboxReadonly'));
    const error = categoryError(entry, spec);
    if (error) throw new Error(t(error));
    entry.category = category;
    entry.parent = parentFor(entry, draft.categories);
    entry.confirmed = true;
    entry.confidence = 1;
    delete entry.needsReview;
    delete entry.reviewType;
    if (entry.refundStatus === 'unmatched') entry.refundStatus = 'acknowledged';
    if (rule !== 'none') updated = applyRule(draft, entry, spec, expected);
  });
  if (!result.ok) {
    form.inert = false;
    refreshCategory(form, txnById(txn.id));
    toast(commitErrorMessage(result.error) || t('error.saveFailed'), { kind: 'warn' });
    return;
  }
  if (expected) return toast(t('review.confirmedAll', { count: updated + 1 }));
  if (rule === 'keyword') return toast(updated ? t('entry.keywordSavedMore', { count: updated }) : t('entry.keywordSaved'));
  if (rule === 'merchant') return toast(updated ? t('entry.rememberedMore', { count: updated, merchant: txn.merchant }) : t('entry.remembered', { merchant: txn.merchant }));
  toast(t('entry.categorySaved'));
}

async function patchEntry(id, change, message) {
  const result = await store.commit(draft => {
    const entry = draft.transactions.find(item => item.id === id);
    if (!entry) throw new Error(t('entry.gone'));
    if (entry.qzSandbox) throw new Error(t('entry.sandboxReadonly'));
    change(entry, draft);
  });
  toast(result.ok ? message : (commitErrorMessage(result.error) || t('error.saveFailed')), { kind: result.ok ? 'ok' : 'warn' });
  return result.ok;
}

async function deleteEntry(ctx, txn) {
  const ok = await confirmDialog({ title: t('entry.deleteTitle'), body: t('entry.deleteBody', { name: txn.merchant }), confirmLabel: t('action.delete'), danger: true });
  if (!ok) return;
  const copy = JSON.parse(JSON.stringify(txn));
  const result = await store.commit(draft => {
    if (draft.transactions.some(item => item.id === txn.id && item.qzSandbox)) throw new Error(t('entry.sandboxReadonly'));
    draft.transactions = draft.transactions.filter(item => item.id !== txn.id);
  });
  if (!result.ok) { toast(commitErrorMessage(result.error) || t('error.saveFailed'), { kind: 'warn' }); return; }
  if (ctx.panel) ctx.dismiss();
  else ctx.navigate(backHref(ctx));
  toast(t('entry.deleted', { name: txn.merchant }), {
    actionLabel: t('action.undo'),
    onAction: async () => {
      const back = await store.commit(draft => { if (!draft.transactions.some(item => item.id === copy.id)) draft.transactions.push(L().normalize(copy)); });
      toast(back.ok ? t('entry.restored') : (commitErrorMessage(back.error) || t('error.saveFailed')), { kind: back.ok ? 'ok' : 'warn' });
    },
  });
}

const memberName = (member, me) => (member.userId === me ? t('entry.splitYou') : (String(member.email || '').split('@')[0] || member.email || member.userId));

function openSplit(txn) {
  const groups = store.remote.groups.data?.groups || [];
  const me = currentUser()?.id;
  let busy = false;
  openDialog({
    title: t('entry.splitTitle'),
    content: html`<form class="qz-form" novalidate data-split-form>
      <p class="small hz-muted">${t('entry.splitIntro', { name: txn.merchant, amount: formatMoney(Math.abs(txn.amount), txn.currency) })}</p>
      <label class="hz-field"><span class="hz-label">${t('entry.splitGroup')}</span><select class="hz-select" name="group">${groups.map(group => html`<option value="${group.id}">${group.name}</option>`)}</select></label>
      <fieldset class="hz-field" style="border:0;padding:0;margin:0"><legend class="hz-label" style="margin-bottom:6px">${t('entry.splitPeople')}</legend><div data-split-members>${skeleton(2)}</div></fieldset>
      <label class="hz-field"><span class="hz-label" data-split-amount-label>${t('entry.splitAmount', { currency: txn.currency })}</span><input class="hz-input" name="amount" inputmode="decimal" autocomplete="off" value="${Math.abs(txn.amount).toFixed(2)}"></label>
      <div data-split-note></div>
      <p class="hz-error" data-split-error role="alert" hidden></p>
    </form>`,
    foot: html`<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn hz-btn--primary" type="button" data-confirm>${t('entry.splitSave')}</button>`,
    locked: () => busy,
    onMount: (dialog, close) => {
      const form = dialog.querySelector('form');
      const error = dialog.querySelector('[data-split-error]');
      const button = dialog.querySelector('[data-confirm]');
      let detail = null;
      const showError = message => { error.textContent = message || ''; error.hidden = !message; };
      const loadGroup = async () => {
        const id = form.elements.group.value;
        const group = groups.find(item => item.id === id);
        detail = null;
        button.disabled = true;
        showError('');
        dialog.querySelector('[data-split-members]').innerHTML = String(skeleton(2));
        dialog.querySelector('[data-split-amount-label]').textContent = t('entry.splitAmount', { currency: group?.currency || txn.currency });
        dialog.querySelector('[data-split-note]').innerHTML = group && group.currency !== txn.currency ? String(notice('info', '', t('entry.splitCurrency', { group: group.currency, entry: txn.currency }))) : '';
        try {
          const loaded = await api.groups.detail(id);
          if (form.elements.group.value !== id) return;
          detail = loaded;
          const members = (loaded.members || []).filter(member => member.status === 'active');
          dialog.querySelector('[data-split-members]').innerHTML = String(html`<div style="display:flex;flex-direction:column">${members.map(member => html`<label class="qz-checkrow"><input class="hz-check" type="checkbox" name="member" value="${member.userId}" checked><span>${memberName(member, me)}</span></label>`)}</div>`);
          button.disabled = false;
        } catch (failure) {
          dialog.querySelector('[data-split-members]').innerHTML = '';
          showError(failure?.userMessage || t('error.generic'));
        }
      };
      form.elements.group.addEventListener('change', loadGroup);
      const submit = async event => {
        event?.preventDefault();
        if (!detail || busy) return;
        const value = String(form.elements.amount.value).trim().replace(/[,，]/g, '');
        const ids = [...form.querySelectorAll('input[name="member"]:checked')].map(box => box.value);
        if (!/^\d+(?:\.\d{1,2})?$/.test(value) || Number(value) <= 0) { showError(t('entry.splitAmountError')); return; }
        if (!ids.length) { showError(t('entry.splitPeopleError')); return; }
        busy = true;
        button.disabled = true;
        showError('');
        try {
          await api.groups.addExpense(detail.id, {
            paid_by: me, description: String(txn.merchant || '').slice(0, 80), amount: Number(value), date: txn.date, split_mode: 'even', split: { members: ids },
          });
        } catch (failure) {
          busy = false;
          button.disabled = false;
          showError(failure?.userMessage || t('error.generic'));
          return;
        }
        const tag = `group:${detail.name}`;
        const tagged = await store.commit(draft => {
          const entry = draft.transactions.find(item => item.id === txn.id);
          if (entry) entry.tags = [...new Set([...(entry.tags || []), tag])];
          draft.tags = [...new Set([...(draft.tags || []), tag])];
        });
        busy = false;
        close();
        store.refreshGroups();
        toast(tagged.ok ? t('entry.splitDone', { group: detail.name }) : t('entry.splitTagFailed', { group: detail.name }), { kind: tagged.ok ? 'ok' : 'warn' });
      };
      form.addEventListener('submit', submit);
      button.addEventListener('click', submit);
      loadGroup();
    },
  });
}

// ---------------------------------------------------------------- page

export default {
  title: ctx => {
    const txn = txnById(ctx.params.id);
    return txn ? (txn.merchant === UNNAMED ? t('entry.unnamed') : txn.merchant) : t('entry.notFoundTitle');
  },
  load(ctx) {
    if (!txnById(ctx.params.id)?.qzSandbox) store.ensureRemote();
  },
  render(ctx) {
    const txn = txnById(ctx.params.id);
    if (!txn) return notFound(ctx);
    const flow = L().flowOf(txn);
    const name = txn.merchant === UNNAMED ? t('entry.unnamed') : txn.merchant;
    const sandbox = txn.qzSandbox;
    const sandboxHref = sandbox?.paymentId ? `/app/wallet/payment/${encodeURIComponent(sandbox.paymentId)}` : '/app/agent/activity';
    if (ctx.panel) return html`
      <header class="qz-panel-head">
        <h1>${t('entry.drawer')}</h1>
        <button class="hz-btn hz-btn--ghost hz-btn--icon" type="button" data-qz-amounts aria-label="${t(amountsHidden() ? 'amounts.show' : 'amounts.hide')}">${icon(amountsHidden() ? 'eye-off' : 'eye')}</button>
        <button class="hz-btn hz-btn--ghost hz-btn--icon" type="button" data-panel-close aria-label="${t('action.close')}">${icon('x')}</button>
      </header>
      <div class="qz-detail-content" data-panel-scroll>
        <div class="qz-detail-summary">
          <span class="hz-cat ${categoryClass(txn)}">${icon(categoryIcon(txn.category, flow))}</span>
          <div><h2>${name}</h2><span class="small hz-muted">${t('entry.kindLine', { kind: t(`flow.${flow}`), currency: txn.currency })}</span></div>
          ${headAmount(txn, flow)}
        </div>
        ${detailsList(txn, flow, true)}
        ${sandbox ? html`${notice('info', t('sandbox.badge'), t('entry.sandboxReadonly'))}
          ${isRouteEnabled(sandboxHref) ? html`<a class="hz-textbtn" href="${sandboxHref}">${t('entry.sandboxOpen')}</a>` : ''}`
          : html`${splitGroupCard(txn)}${shareCard(txn, flow)}`}
      </div>
      ${sandbox ? '' : html`<footer class="qz-detail-foot">
        <button class="hz-btn hz-btn--ghost" type="button" data-action="delete">${icon('trash-2')}${t('action.delete')}</button>
        <button class="hz-btn hz-btn--secondary" type="button" data-action="duplicate">${icon('copy')}${t('entry.duplicate')}</button>
        <a class="hz-btn hz-btn--primary" href="/app/money/entry/${encodeURIComponent(txn.id)}/edit">${icon('pencil')}${t('action.edit')}</a>
      </footer>`}`;
    const time = formatTime(txn.time);
    const when = time && time !== '00:00' ? t('entry.headWhen', { day: dayLabel(txn.date), time, account: txn.account }) : t('entry.headWhenDay', { day: dayLabel(txn.date), account: txn.account });
    return html`
      <a class="hz-back" data-entry-back href="${backHref(ctx)}">${icon('arrow-left')}${t(backHref(ctx) === '/app/home' ? 'nav.home' : 'entry.back')}</a>
      <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap">
        <span class="hz-cat hz-cat--lg ${categoryClass(txn)}">${icon(categoryIcon(txn.category, flow))}</span>
        <div style="flex:1;min-width:220px;display:flex;flex-direction:column;gap:4px">
          <h1 class="headline" id="qz-page-title" tabindex="-1">${name}</h1>
          <span class="hz-muted">${when}</span>
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">
          ${headAmount(txn, flow)}
          <span class="small hz-muted">${t('entry.kindLine', { kind: t(`flow.${flow}`), currency: txn.currency })}</span>
        </div>
      </div>
      <div class="hz-pair">
        <div style="display:flex;flex-direction:column;gap:16px">${detailsList(txn, flow)}</div>
        <div style="display:flex;flex-direction:column;gap:16px">
          ${sandbox ? html`${notice('info', t('sandbox.badge'), t('entry.sandboxReadonly'))}${isRouteEnabled(sandboxHref) ? html`<a class="hz-btn hz-btn--secondary" style="align-self:flex-start" href="${sandboxHref}">${icon('receipt-text')}${t('entry.sandboxOpen')}</a>` : ''}` : html`${splitGroupCard(txn)}${shareCard(txn, flow)}
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <a class="hz-btn hz-btn--secondary" href="/app/money/entry/${encodeURIComponent(txn.id)}/edit">${icon('pencil')}${t('action.edit')}</a>
            <button class="hz-btn hz-btn--secondary" type="button" data-action="duplicate">${icon('copy')}${t('entry.duplicate')}</button>
            <button class="hz-btn hz-btn--danger" type="button" data-action="delete">${icon('trash-2')}${t('action.delete')}</button>
          </div>`}
        </div>
      </div>`;
  },
  mount(root, ctx) {
    loadMoneyStyles();
    const txn = () => txnById(ctx.params.id);
    if (txn()?.qzSandbox) return;
    // The privacy toggle restores edited fields synchronously after mounting.
    const categoryForm = root.querySelector('[data-form="category"]');
    if (categoryForm) queueMicrotask(() => {
      if (categoryForm.isConnected) refreshCategory(categoryForm, txn());
    });
    const offs = [
      on(root, 'change', '[data-form="category"]', (event, form) => {
        // A keyword's change event fires on blur, just before a preview button click.
        if (event.target.name === 'keyword') return;
        refreshCategory(form, txn());
        if (event.target.name === 'rule' && event.target.value === 'keyword') form.elements.keyword.focus();
      }),
      on(root, 'input', '[data-form="category"] [name="keyword"]', (_, field) => refreshCategory(field.form, txn())),
      on(root, 'click', '[data-confirm-rule]', (event, button) => {
        if (txn()) saveCategory(button.form, txn(), button.dataset.matchIds);
      }),
      on(root, 'submit', '[data-form="category"]', (event, form) => { event.preventDefault(); if (txn()) saveCategory(form, txn()); }),
      on(root, 'change', '#entry-note', (event, input) => {
        const entry = txn();
        if (!entry || input.value === entry.note) return;
        patchEntry(entry.id, item => { item.note = input.value.slice(0, 2000); }, t('entry.noteSaved'));
      }),
      on(root, 'click', '[data-action]', (event, button) => {
        const entry = txn();
        const action = button.dataset.action;
        if (action === 'retry-groups') store.refreshGroups();
        if (!entry) return;
        if (action === 'delete') deleteEntry(ctx, entry);
        else if (action === 'duplicate') {
          const prefill = duplicatePrefillFromEntry(entry, { todayStr: today() });
          ctx.navigate(`/app/new?return=${encodeURIComponent(`/app/money/entry/${entry.id}`)}`, { state: prefill });
        }
        else if (action === 'split') openSplit(entry);
        else if (action === 'confirm') {
          if (categoryForm) return saveCategory(categoryForm, entry);
          button.disabled = true;
          patchEntry(entry.id, item => { item.confirmed = true; item.confidence = 1; delete item.needsReview; delete item.reviewType; if (item.refundStatus === 'unmatched') item.refundStatus = 'acknowledged'; }, t('entry.confirmedToast')).then(ok => { if (!ok) button.disabled = false; });
        }
      }),
    ];
    return () => offs.forEach(off => off());
  },
};
