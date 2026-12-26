// My money › Entries to check (review queue) — same design family as
// canvas/Categories.dc.html. Confirming follows the classic
// confirmReviewedCategory (compat-legacy.js) and batchConfirm
// (hz-ui/app/ledger-actions.js) exactly, through one revision-locked commit.

import { applyRule, previewRule, ruleOptions, categoryError } from './_rule-preview.js';
import { t, register, formatDate } from '../../../shared/i18n.js';
import { html, raw, icon, pageHead, emptyState, amount, on, confirmDialog } from '../../ui.js';
import { store } from '../../store.js';
import { L, needsReview, sourceLabel } from '../../money.js';
import { moneyTabs } from './tabs.js';
import { viewCategories, categoryOptions, reasonText, confidenceChip, runCommit, useStyles } from './_money-b-shared.js';
import strings from './review.i18n.js';

register(strings);

const PAGE = 25;
let limit = PAGE;
const drafts = Object.create(null);
function draftFor(txn) {
  const draft = drafts[txn.id] ||= { rule: 'none', keyword: '' };
  if (!draft.edited) draft.category = txn.category || '';
  return draft;
}
const pendingEntries = () => needsReview().filter(txn => !txn.qzSandbox);

/** Classic confirmReviewedCategory on the draft books. Returns how many other entries got a new suggestion. */
function confirmEntry(ledger, id, { category, rule, keyword }, expected) {
  const txn = ledger.transactions.find(item => item.id === id);
  if (!txn || txn.qzSandbox || txn.confirmed !== false) throw new Error(t('review.errGone'));
  const error = categoryError(txn, { category, rule, keyword });
  if (error) throw new Error(t(error));
  txn.category = category;
  txn.parent = L().parentOf(txn, ledger.categories);
  txn.confirmed = true;
  txn.confidence = 1;
  txn.reason = '你已手动确认';
  delete txn.needsReview;
  delete txn.reviewType;
  if (txn.refundStatus === 'unmatched') txn.refundStatus = 'acknowledged';
  return rule === 'none' ? 0 : applyRule(ledger, txn, { category, rule, keyword }, expected);
}

/** Classic batchConfirm (ledger-actions.js). */
function confirmAll(ledger, ids) {
  const selected = new Set(ids);
  let count = 0;
  for (const txn of ledger.transactions) {
    if (txn.qzSandbox || !selected.has(txn.id) || txn.confirmed !== false) continue;
    txn.confirmed = true;
    txn.confidence = 1;
    txn.reason = '批量确认';
    delete txn.needsReview;
    delete txn.reviewType;
    if (txn.refundStatus === 'unmatched') txn.refundStatus = 'acknowledged';
    count += 1;
  }
  return count;
}

function entryCard(txn) {
  const flow = L().flowOf(txn);
  const draft = draftFor(txn);
  const canLearn = ['expense', 'income'].includes(flow);
  const value = flow === 'transfer' ? -Math.abs(txn.amount) : txn.amount;
  const rawRows = txn.raw && typeof txn.raw === 'object' ? Object.entries(txn.raw).filter(([, v]) => typeof v === 'string' || typeof v === 'number').slice(0, 8) : [];
  const meta = [formatDate(txn.date, 'medium'), txn.account, txn.source ? sourceLabel(txn.source) : ''].filter(Boolean).join(' · ');
  return html`<article class="hz-card qz-mb-review" data-entry="${txn.id}" aria-labelledby="rv-${txn.id}">
    <div class="qz-mb-review__row">
      <div class="qz-mb-review__info">
        <strong id="rv-${txn.id}" style="font:600 15px/20px var(--font-sans);overflow-wrap:anywhere">${txn.merchant}</strong>
        <span class="small hz-muted">${meta}</span>
        <span class="small" style="color:var(--tide)">${t('review.why', { reason: reasonText(txn.reason) })}</span>
      </div>
      <div class="qz-mb-review__fields">
        <label class="hz-field"><span class="hz-label">${t('review.category')}</span><select class="hz-select" name="category-${txn.id}" data-field="category" data-id="${txn.id}" aria-label="${t('review.chooseCategory', { merchant: txn.merchant })}">${categoryOptions(viewCategories(flow), draft.category)}</select></label>
        ${canLearn ? html`<label class="hz-field"><span class="hz-label">${t('review.next')}</span><select class="hz-select" name="rule-${txn.id}" data-field="rule" data-id="${txn.id}" aria-label="${t('review.nextFor', { merchant: txn.merchant })}">
            ${ruleOptions(txn, draft.rule)}
          </select></label>
          <label class="hz-field" ${draft.rule === 'keyword' ? '' : raw('hidden')} data-keyword-field="${txn.id}"><span class="hz-label">${t('review.keyword')}</span><input class="hz-input" name="keyword-${txn.id}" data-field="keyword" data-id="${txn.id}" maxlength="100" autocomplete="off" value="${draft.keyword}" placeholder="${t('review.keywordPlaceholder')}"></label>` : ''}
      </div>
      <div class="qz-mb-review__end">
        <span style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">${amount(value, txn.currency, { flow })}${confidenceChip(txn.confidence)}</span>
        <span style="display:flex;gap:6px;align-items:center">
          <a class="hz-btn hz-btn--ghost hz-btn--icon" href="/app/money/entry/${encodeURIComponent(txn.id)}/edit" aria-label="${t('review.editDetails')}" title="${t('review.editDetails')}">${icon('pencil')}</a>
          <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-action="confirm" data-id="${txn.id}" aria-label="${t('review.confirmFor', { merchant: txn.merchant })}">${icon('check')}${t('review.confirm')}</button>
        </span>
      </div>
    </div>
    ${rawRows.length ? html`<details><summary class="hz-textbtn small" style="font-weight:600">${t('review.raw')}</summary><dl class="qz-mb-raw">${rawRows.map(([key, text]) => html`<dt class="small hz-muted">${key}</dt><dd class="small">${String(text)}</dd>`)}</dl></details>` : ''}
    <div data-rule-preview aria-live="polite"></div>
    <p class="hz-error" data-entry-error="${txn.id}" role="alert" ${draft.error ? '' : raw('hidden')}>${draft.error || ''}</p>
  </article>`;
}

export default {
  title: () => t('review.title'),
  load() { limit = PAGE; },
  render() {
    const rows = L().sort(pendingEntries(), 'date-desc');
    const shown = rows.slice(0, limit);
    return html`<div class="qz-mb-page">
      <a class="hz-back" href="/app/money/categories">${icon('arrow-left')}${t('review.back')}</a>
      ${pageHead({
        title: t('review.title'),
        subtitle: rows.length ? t('review.subtitle', { count: rows.length }) : '',
        actions: rows.length ? html`<button class="hz-btn hz-btn--primary" type="button" data-action="confirm-all">${icon('check-check')}${t('review.confirmAll')}</button>` : '',
      })}
      ${moneyTabs('categories', { categories: rows.length })}
      ${rows.length ? html`<div style="display:flex;flex-direction:column;gap:10px">${shown.map(entryCard)}</div>
        ${rows.length > shown.length ? html`<button class="hz-btn hz-btn--secondary" type="button" data-action="more" style="align-self:center">${t('review.showMore', { count: Math.min(PAGE, rows.length - shown.length) })}</button>` : ''}`
        : emptyState({ title: t('review.emptyTitle'), text: t('review.emptyText'), actionLabel: t('review.emptyAction'), href: '/app/money/categories', iconName: 'circle-check' })}
    </div>`;
  },
  mount(root, ctx) {
    useStyles();
    const pending = new Map(pendingEntries().map(row => [row.id, row]));
    for (const row of root.querySelectorAll('[data-entry]')) {
      const txn = pending.get(row.dataset.entry);
      if (txn && drafts[txn.id]?.rule !== 'none') previewRule(row, txn, draftFor(txn));
    }
    const offs = [
      on(root, 'change', '[data-field]', (event, field) => {
        const txn = pendingEntries().find(item => item.id === field.dataset.id);
        if (!txn) return;
        const draft = draftFor(txn);
        if (field.dataset.field === 'category') draft.edited = true;
        draft[field.dataset.field] = field.value;
        draft.error = '';
        // Keyword input already refreshed the preview. Replacing the button
        // again on blur would swallow the first click on “Confirm together”.
        if (field.dataset.field !== 'keyword') previewRule(field.closest('[data-entry]'), txn, draft);
        if (field.dataset.field === 'rule') {
          const wrap = root.querySelector(`[data-keyword-field="${CSS.escape(txn.id)}"]`);
          if (wrap) wrap.hidden = field.value !== 'keyword';
        }
      }),
      on(root, 'input', '[data-field="keyword"]', (event, field) => {
        const txn = pendingEntries().find(item => item.id === field.dataset.id);
        if (txn) {
          draftFor(txn).keyword = field.value;
          previewRule(field.closest('[data-entry]'), txn, draftFor(txn));
        }
      }),
      on(root, 'click', '[data-action="confirm"], [data-confirm-rule]', async (event, button) => {
        const id = button.dataset.id || button.dataset.confirmRule;
        const expected = button.dataset.matchIds;
        const txn = pendingEntries().find(item => item.id === id);
        if (!txn) return;
        const draft = draftFor(txn);
        const box = root.querySelector(`[data-entry-error="${CSS.escape(id)}"]`);
        let updated = 0;
        const result = await runCommit(button, ledger => { updated = confirmEntry(ledger, id, draft, expected); },
          () => expected ? t('review.confirmedAll', { count: updated + 1 }) : (updated ? t('review.confirmedUpdated', { count: updated }) : draft.rule === 'none' ? t('review.confirmed') : t('review.confirmedRule')),
          { inline: message => { draft.error = message; if (box) { box.textContent = message; box.hidden = false; } } });
        if (result.ok) {
          delete drafts[id];
          if (expected) for (const other of JSON.parse(expected)) delete drafts[other];
        }
      }),
      on(root, 'click', '[data-action="confirm-all"]', async (event, button) => {
        const ids = pendingEntries().map(txn => txn.id);
        if (!ids.length) return;
        const yes = await confirmDialog({ title: t('review.confirmAllTitle', { count: ids.length }), body: t('review.confirmAllBody'), confirmLabel: t('review.confirmAll') });
        if (!yes) return;
        let count = 0;
        await runCommit(button, ledger => { count = confirmAll(ledger, ids); }, () => t('review.confirmedAll', { count }));
      }),
      on(root, 'click', '[data-action="more"]', () => { limit += PAGE; ctx.rerender(); }),
    ];
    return () => offs.forEach(off => off());
  },
};
