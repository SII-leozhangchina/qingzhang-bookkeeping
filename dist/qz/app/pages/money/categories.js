// My money › Categories and rules — design: canvas/Categories.dc.html.
// Semantics are the classic ones (compat-legacy.js saveCofferCategory,
// toggleCofferCategory, saveCofferRule, deleteCofferRule,
// saveCofferCategoryMapping): rules live in ledger.exactRules (exact shop name)
// and ledger.rules (keyword), written through coffer-local-core helpers.

import { t, register, formatPercent } from '../../../shared/i18n.js';
import { html, raw, icon, on, openDialog, confirmDialog, toast, setFieldError, formValues } from '../../ui.js';
import { store } from '../../store.js';
import { L, transactions, needsReview, categoryLabel, categoryIcon, flowLabel } from '../../money.js';
import { moneyTools } from './tabs.js';
import {
  coffer, personalCategories, viewCategories, categoryOptions, sortingRules, ruleMatchCount,
  pendingMappings, runCommit, showFormError, useStyles,
} from './_money-b-shared.js';
import strings from './categories.i18n.js';

register(strings);

const mappingDrafts = {};
const own = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);
const DEFAULT_COLOR = '#719778';
const reviewCount = () => needsReview().filter(txn => !txn.qzSandbox).length;

// ---------------------------------------------------------------- classic resolution

const legacyMap = () => store.config?.legacyCategoryMap || {};

/** View key "flow|label" → the stored category it edits (classic resolveCategoryEntryIn). */
function resolveEntry(categories, key) {
  const direct = categories.find(item => L().keyOf(item) === key && ['expense', 'income'].includes(item.flow));
  if (direct) return direct;
  const [flow, label] = String(key).split('|');
  if (!['expense', 'income'].includes(flow)) return null;
  const map = legacyMap();
  const oldLabel = Object.keys(map).find(old => map[old] === label) || label;
  return categories.find(item => item.flow === flow && (item.label === oldLabel || item.label === label)) || null;
}

const splitKeywords = text => String(text || '').split(/[,，]/).map(word => word.trim()).filter(Boolean);

function saveCategory(draft, key, values) {
  const label = values.label;
  const entry = key ? resolveEntry(draft.categories, key) : null;
  if (entry && !['expense', 'income'].includes(entry.flow)) throw new Error(t('moneyB.error.categoryGone'));
  if (draft.categories.some(item => (!entry || item !== entry) && item.label === label)) throw new Error(t('categories.errLabelTaken'));
  if (entry) {
    const old = entry.label;
    const oldFlow = entry.flow;
    draft.transactions.filter(txn => !txn.qzSandbox && txn.category === old && txn.flow === oldFlow).forEach(txn => { txn.category = label; txn.parent = values.parent; });
    Object.keys(draft.rules || {}).forEach(match => { if (draft.rules[match] === old) draft.rules[match] = label; });
    Object.keys(draft.exactRules || {}).forEach(match => { if (draft.exactRules[match] === old) draft.exactRules[match] = label; });
    (draft.templates || []).forEach(template => { if (template.entry?.category === old && template.entry?.flow === oldFlow) template.entry.category = label; });
    draft.fallbackByFlow ||= {};
    for (const [flow, fallback] of Object.entries({ ...(store.config?.fallbackByFlow || {}), ...draft.fallbackByFlow })) if (fallback === old) draft.fallbackByFlow[flow] = label;
    Object.assign(entry, { label, parent: values.parent, color: entry.color || DEFAULT_COLOR, keywords: splitKeywords(values.keywords), description: entry.description || '' });
  } else {
    const view = key ? viewCategories('', { includeHidden: true }).find(item => L().keyOf(item) === key) : null;
    draft.categories.push({ label, parent: values.parent, flow: values.flow, color: view?.color || DEFAULT_COLOR, keywords: splitKeywords(values.keywords), description: view?.description || '', hidden: false });
  }
}

function toggleCategory(draft, key) {
  const [flow, label] = String(key).split('|');
  const map = legacyMap();
  const siblings = draft.categories.filter(item => item.flow === flow && (map[item.label] === label || item.label === label));
  if (siblings.length) {
    const entry = resolveEntry(draft.categories, key);
    const hidden = !(entry ? entry.hidden : siblings[0].hidden);
    siblings.forEach(item => { item.hidden = hidden; });
    return hidden;
  }
  const resolved = resolveEntry(draft.categories, key);
  if (resolved) { resolved.hidden = !resolved.hidden; return resolved.hidden; }
  // A built-in category that the books have never stored yet: store it, hidden.
  const view = viewCategories(flow, { includeHidden: true }).find(item => item.label === label);
  if (!view) throw new Error(t('moneyB.error.categoryGone'));
  draft.categories.push({ label: view.label, parent: view.parent || view.label, flow: view.flow, color: view.color || DEFAULT_COLOR, keywords: [...(view.keywords || [])], description: view.description || '', hidden: !view.hidden });
  return !view.hidden;
}

/** Unchecked entries your personal rules match (classifier userRule results), on a given ledger. */
function ruleMatches(ledger) {
  const classifier = store.classifier;
  if (!classifier) return [];
  const out = [];
  for (const txn of ledger.transactions || []) {
    if (txn.qzSandbox || txn.confirmed !== false) continue;
    const flow = L().flowOf(txn);
    if (!['expense', 'income'].includes(flow)) continue;
    const prediction = classifier.classify({ ...txn, description: txn.note, direction: flow, importedCategory: txn.category }, ledger.rules || {}, ledger.exactRules || {});
    if (!prediction?.userRule || prediction.flow !== flow || !prediction.category) continue;
    out.push({ txn, prediction, changed: prediction.category !== txn.category });
  }
  return out;
}

// ---------------------------------------------------------------- render

function reviewCard() {
  const pending = reviewCount();
  if (!pending) return html`<div class="hz-notice hz-notice--ok">${icon('circle-check')}<span>${t('categories.reviewNone')}</span></div>`;
  return html`<section class="hz-card" style="display:flex;align-items:center;gap:16px;flex-wrap:wrap" aria-labelledby="cat-review-h">
    <span class="hz-cat hz-cat--tide">${icon('file-spreadsheet')}</span>
    <div style="flex:1;min-width:min(220px,100%);display:flex;flex-direction:column;gap:2px"><h2 class="heading" id="cat-review-h">${t('categories.reviewTitle', { count: pending })}</h2><span class="small hz-muted">${t('categories.reviewText')}</span></div>
    <div class="qz-rule-actions"><button class="hz-btn hz-btn--secondary" type="button" data-action="apply">${icon('list-checks')}${t('categories.apply')}</button><a class="hz-btn hz-btn--primary" href="/app/money/review">${t('categories.reviewOpen')}</a></div>
  </section>`;
}

function mappingCard() {
  const rows = pendingMappings();
  if (!rows.length) return '';
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="cat-map-h">
    <h2 class="heading" id="cat-map-h">${t('categories.mappingTitle')}</h2>
    <p class="small hz-muted">${t('categories.mappingText')}</p>
    <div style="display:flex;flex-direction:column">${rows.map(row => {
      const targets = coffer().categoryMappingTargets(store.config, row.sourceFlow, store.ledger.categories);
      const selected = mappingDrafts[row.sourceKey] || '';
      return html`<div class="qz-mb-maprow" data-mapping-row="${row.sourceKey}">
        <div><strong>${categoryLabel(row.sourceCategory)}</strong><span class="small hz-muted" style="display:block">${flowLabel(row.sourceFlow)} · ${t('categories.mappingCount', { count: row.transactionCount })}</span></div>
        <label class="hz-field"><span class="hz-label">${t('categories.mappingPick')}</span><select class="hz-select" data-mapping-select="${row.sourceKey}"><option value="">${t('categories.mappingChoose')}</option>${targets.map(target => html`<option value="${target.label}" ${target.label === selected ? raw('selected') : ''}>${categoryLabel(target.label)}</option>`)}</select></label>
        <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-action="save-mapping" data-key="${row.sourceKey}">${t('categories.mappingSave')}</button>
      </div>`;
    })}</div>
  </section>`;
}

function rulesCard() {
  const rules = sortingRules();
  const rows = transactions();
  return html`<section class="hz-card hz-card--flush" aria-labelledby="cat-rules-h">
    <div style="display:flex;justify-content:space-between;align-items:center;padding:18px 22px 8px;gap:12px;flex-wrap:wrap"><h2 class="heading" id="cat-rules-h">${t('categories.rulesTitle')}</h2><span class="small hz-muted">${t('categories.rulesNote')}</span></div>
    <div class="hz-rows" role="table" aria-label="${t('categories.rulesLabel')}" style="--cols:minmax(0,1.3fr) minmax(0,1.5fr) 72px auto;--cols-phone:minmax(0,1fr) minmax(0,1fr) auto;border:0;border-radius:0">
      <div class="hz-rows__head" role="row"><span role="columnheader">${t('categories.colMatch')}</span><span role="columnheader">${t('categories.colSort')}</span><span role="columnheader" class="is-num hz-hide-phone">${t('categories.colUsed')}</span><span role="columnheader"><span class="hz-visually-hidden">${t('categories.colActions')}</span></span></div>
      ${rules.length ? rules.map(rule => html`<div class="hz-rows__row" role="row">
        <span role="cell" class="hz-rows__cell" style="display:flex;flex-direction:column;gap:2px;min-width:0"><code style="font:600 14px/20px var(--font-sans);padding:3px 8px;border-radius:6px;background:var(--surface-sunken);align-self:flex-start;overflow-wrap:anywhere">${rule.match}</code><span class="small hz-muted">${t(`moneyB.ruleKind.${rule.kind}`)}</span></span>
        <span role="cell" class="hz-rows__cell" style="display:flex;align-items:center;gap:8px;min-width:0"><span style="color:var(--ink-muted);display:inline-flex">${icon(categoryIcon(rule.category, rule.flow))}</span><span style="min-width:0;overflow-wrap:anywhere">${categoryLabel(rule.category)}</span></span>
        <span role="cell" class="is-num hz-hide-phone">${ruleMatchCount(rule, rows)}</span>
        <span role="cell" style="display:flex;gap:2px;justify-content:flex-end"><button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-action="edit-rule" data-kind="${rule.kind}" data-match="${rule.match}" aria-label="${t('categories.editRule', { match: rule.match })}">${icon('pencil')}</button><button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-action="delete-rule" data-kind="${rule.kind}" data-match="${rule.match}" aria-label="${t('categories.deleteRule', { match: rule.match })}">${icon('trash-2')}</button></span>
      </div>`) : html`<p class="small hz-muted" style="padding:16px 22px">${t('categories.rulesEmpty')}</p>`}
    </div>
  </section>`;
}

function modelCard() {
  const threshold = store.classifier?.threshold ?? 0.82;
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="cat-model-h">
    <h2 class="heading" id="cat-model-h">${t('categories.modelTitle')}</h2>
    <p class="small" style="color:var(--ink)">${t('categories.modelText')}</p>
    <p class="small hz-muted">${t('categories.modelThreshold', { percent: formatPercent(threshold) })}</p>
  </section>`;
}

/** The design's chip list: money-out then money-in categories; a chip opens the editor (rename, hide). */
function categoriesCard() {
  const list = [...personalCategories('expense', { includeHidden: true }), ...personalCategories('income', { includeHidden: true })]
    .sort((a, b) => Boolean(a.hidden) - Boolean(b.hidden));
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="cat-list-h">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap"><h2 class="heading" id="cat-list-h">${t('categories.listTitle')}</h2><button class="hz-textbtn" type="button" data-action="add-category">${t('categories.addCategory')}</button></div>
    <div style="display:flex;flex-wrap:wrap;gap:8px">${list.map(category => html`<button class="hz-chip${category.hidden ? ' qz-mb-chip--hidden' : ''}" type="button" data-action="edit-category" data-key="${L().keyOf(category)}" aria-label="${t('categories.edit', { label: categoryLabel(category.label) })}">${icon(category.hidden ? 'eye-off' : categoryIcon(category.label, category.flow))}${categoryLabel(category.label)}${category.hidden ? html`<span class="hz-visually-hidden">${t('categories.hidden')}</span>` : ''}</button>`)}</div>
    <span class="small hz-muted">${t('categories.sharedNote')}</span>
  </section>`;
}

// ---------------------------------------------------------------- dialogs

function openRuleDialog(kind = 'merchant', originalKey = '') {
  const dictionary = kind === 'merchant' ? store.ledger.exactRules || {} : store.ledger.rules || {};
  if (originalKey && !own(dictionary, originalKey)) { toast(t('moneyB.error.ruleGone'), { kind: 'warn' }); return; }
  const choices = personalCategories('', { includeHidden: true });
  const selected = originalKey ? dictionary[originalKey] : (choices.find(item => !item.hidden)?.label || '');
  openDialog({
    title: originalKey ? t('categories.ruleDialogEdit') : t('categories.ruleDialogNew'),
    content: html`<form class="qz-form" novalidate>
      <label class="hz-field"><span class="hz-label">${t('categories.fieldKind')}</span><select class="hz-select" name="kind"><option value="merchant" ${kind === 'merchant' ? raw('selected') : ''}>${t('moneyB.ruleKind.merchant')}</option><option value="keyword" ${kind === 'keyword' ? raw('selected') : ''}>${t('moneyB.ruleKind.keyword')}</option></select></label>
      <label class="hz-field"><span class="hz-label">${t('categories.fieldMatch')}</span><input class="hz-input" name="match" maxlength="100" autocomplete="off" value="${originalKey}" placeholder="${t('categories.fieldMatchPlaceholder')}"></label>
      <label class="hz-field"><span class="hz-label">${t('categories.fieldCategory')}</span><select class="hz-select" name="category">${categoryOptions(choices, selected)}</select></label>
      <p class="small hz-muted">${t('categories.ruleHelp')}</p>
      <p class="hz-error" data-form-error role="alert" hidden></p>
    </form>`,
    foot: html`<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn hz-btn--primary" type="button" data-save>${t('categories.saveRule')}</button>`,
    onMount: (root, close) => {
      const form = root.querySelector('form');
      const save = async event => {
        event?.preventDefault();
        const values = formValues(form);
        setFieldError(form, 'match', '');
        setFieldError(form, 'category', '');
        showFormError(form, '');
        const match = coffer().normalizeRuleMatch(values.match);
        if (!match) { setFieldError(form, 'match', t('categories.errMatch')); form.elements.match.focus(); return; }
        const target = personalCategories('', { includeHidden: true }).find(item => item.label === values.category);
        if (!target) { setFieldError(form, 'category', t('categories.errCategory')); return; }
        const nextKind = values.kind === 'keyword' ? 'keyword' : 'merchant';
        const check = ledger => {
          const source = kind === 'merchant' ? ledger.exactRules || {} : ledger.rules || {};
          if (originalKey && !own(source, originalKey)) throw new Error(t('moneyB.error.ruleGone'));
          const dictionary = nextKind === 'merchant' ? ledger.exactRules || {} : ledger.rules || {};
          const conflict = Object.keys(dictionary).find(key => coffer().normalizeRuleMatch(key) === match && !(originalKey && nextKind === kind && key === originalKey));
          if (conflict !== undefined) throw Object.assign(new Error(t('categories.errRuleExists', { match: conflict })), { field: 'match' });
        };
        try { check(store.ledger); } catch (error) { if (error.field) setFieldError(form, error.field, error.message); else showFormError(form, error.message); return; }
        const result = await runCommit(root.querySelector('[data-save]'), draft => {
          check(draft);
          const updated = coffer().updateSortingRule(draft, { kind: nextKind, originalKind: originalKey ? kind : '', originalKey, match, category: target.label });
          draft.exactRules = updated.exactRules;
          draft.rules = updated.rules;
        }, t('categories.ruleSaved'), { inline: message => showFormError(form, message) });
        if (result.ok) close();
      };
      form.addEventListener('submit', save);
      root.querySelector('[data-save]').addEventListener('click', save);
    },
  });
}

async function deleteRule(kind, match) {
  const yes = await confirmDialog({ title: t('categories.deleteRuleTitle', { match }), body: t('categories.deleteRuleBody'), confirmLabel: t('action.delete'), danger: true });
  if (!yes) return;
  await runCommit(null, draft => {
    const dictionary = kind === 'merchant' ? draft.exactRules || {} : draft.rules || {};
    if (!own(dictionary, match)) throw new Error(t('moneyB.error.ruleGone'));
    const updated = coffer().deleteSortingRule(draft, { kind, match });
    draft.exactRules = updated.exactRules;
    draft.rules = updated.rules;
  }, t('categories.ruleDeleted'));
}

function parentsFor(flow) {
  return [...new Set(viewCategories(flow, { includeHidden: true }).map(item => item.parent).filter(Boolean))];
}

function openCategoryDialog(key = '') {
  const entry = key ? (resolveEntry(store.ledger.categories, key) || viewCategories('', { includeHidden: true }).find(item => L().keyOf(item) === key)) : null;
  if (key && !entry) { toast(t('moneyB.error.categoryGone'), { kind: 'warn' }); return; }
  const flow = entry?.flow || 'expense';
  const listId = `qz-mb-parents-${Date.now()}`;
  openDialog({
    title: key ? t('categories.catDialogEdit') : t('categories.catDialogNew'),
    content: html`<form class="qz-form" novalidate>
      <label class="hz-field"><span class="hz-label">${t('categories.fieldFlow')}</span><select class="hz-select" name="flow" ${key ? raw('disabled') : ''}><option value="expense" ${flow === 'expense' ? raw('selected') : ''}>${t('flow.expense')}</option><option value="income" ${flow === 'income' ? raw('selected') : ''}>${t('flow.income')}</option></select></label>
      <label class="hz-field"><span class="hz-label">${t('categories.fieldLabel')}</span><input class="hz-input" name="label" maxlength="40" autocomplete="off" value="${entry?.label || ''}" placeholder="${t('categories.fieldLabelPlaceholder')}"></label>
      <label class="hz-field"><span class="hz-label">${t('categories.fieldParent')}</span><input class="hz-input" name="parent" maxlength="40" autocomplete="off" list="${listId}" value="${entry?.parent || ''}" placeholder="${t('categories.fieldParentPlaceholder')}"><datalist id="${listId}">${parentsFor(flow).map(parent => html`<option value="${parent}">${categoryLabel(parent)}</option>`)}</datalist></label>
      <label class="hz-field"><span class="hz-label">${t('categories.fieldKeywords')}</span><input class="hz-input" name="keywords" autocomplete="off" value="${(entry?.keywords || []).join(', ')}"></label>
      <p class="small hz-muted">${t('categories.catHelp')}</p>
      <p class="hz-error" data-form-error role="alert" hidden></p>
    </form>`,
    foot: html`${key ? html`<button class="hz-btn hz-btn--secondary" type="button" data-toggle-hidden style="margin-right:auto" aria-pressed="${entry.hidden ? 'true' : 'false'}">${icon(entry.hidden ? 'eye' : 'eye-off')}${entry.hidden ? t('categories.show', { label: categoryLabel(entry.label) }) : t('categories.hide', { label: categoryLabel(entry.label) })}</button>` : ''}<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn hz-btn--primary" type="button" data-save>${t('categories.saveCategory')}</button>`,
    onMount: (root, close) => {
      const form = root.querySelector('form');
      root.querySelector('[data-toggle-hidden]')?.addEventListener('click', async event => {
        let hidden = false;
        const result = await runCommit(event.currentTarget, draft => { hidden = toggleCategory(draft, key); }, () => (hidden ? t('categories.catHidden') : t('categories.catShown')));
        if (result.ok) close();
      });
      const save = async event => {
        event?.preventDefault();
        const input = formValues(form);
        const values = { flow: key ? flow : (input.flow === 'income' ? 'income' : 'expense'), label: String(input.label || '').trim(), parent: String(input.parent || '').trim(), keywords: input.keywords || '' };
        setFieldError(form, 'label', '');
        setFieldError(form, 'parent', '');
        showFormError(form, '');
        if (!values.label) { setFieldError(form, 'label', t('categories.errLabel')); form.elements.label.focus(); return; }
        if (!values.parent) { setFieldError(form, 'parent', t('categories.errParent')); form.elements.parent.focus(); return; }
        const current = key ? resolveEntry(store.ledger.categories, key) : null;
        const taken = store.ledger.categories.some(item => item !== current && item.label === values.label)
          || (!key && viewCategories(values.flow, { includeHidden: true }).some(item => item.label === values.label));
        if (taken) { setFieldError(form, 'label', t('categories.errLabelTaken')); return; }
        const result = await runCommit(root.querySelector('[data-save]'), draft => saveCategory(draft, key, values), key ? t('categories.catSaved') : t('categories.catAdded'), { inline: message => showFormError(form, message) });
        if (result.ok) close();
      };
      form.addEventListener('submit', save);
      root.querySelector('[data-save]').addEventListener('click', save);
    },
  });
}

async function applyRules(button) {
  const preview = ruleMatches(store.ledger);
  if (!preview.length) { toast(t('categories.applyNone'), { kind: 'info' }); return; }
  const changed = preview.filter(item => item.changed).length;
  const yes = await confirmDialog({ title: t('categories.applyTitle'), body: t('categories.applyBody', { count: preview.length, changed }), confirmLabel: t('categories.applyConfirm') });
  if (!yes) return;
  let count = 0;
  await runCommit(button, draft => {
    const matches = ruleMatches(draft);
    count = matches.length;
    for (const { txn, prediction } of matches) {
      txn.category = prediction.category;
      txn.parent = L().parentOf(txn, draft.categories);
      txn.confirmed = true;
      txn.confidence = prediction.confidence;
      txn.reason = prediction.reason;
      delete txn.needsReview;
      delete txn.reviewType;
      if (txn.refundStatus === 'unmatched') txn.refundStatus = 'acknowledged';
    }
  }, () => t('categories.applied', { count }));
}

async function saveMapping(button, sourceKey) {
  const target = mappingDrafts[sourceKey] || '';
  if (!target) { toast(t('categories.mappingNeedTarget'), { kind: 'warn' }); return; }
  const result = await runCommit(button, draft => {
    const updated = coffer().applyCategoryMappingSelection(draft, { sourceKey, target }, store.config);
    draft.categories = updated.categories;
  }, t('categories.mappingSaved'));
  if (result.ok) delete mappingDrafts[sourceKey];
}

// ---------------------------------------------------------------- page

export default {
  title: () => t('categories.title'),
  render() {
    return html`<div class="qz-mb-page">
      ${moneyTools('categories', html`<button class="hz-btn hz-btn--primary" type="button" data-action="new-rule">${icon('plus')}${t('categories.newRule')}</button>`, { categories: reviewCount() })}
      ${reviewCard()}
      ${mappingCard()}
      <div class="hz-pair">${rulesCard()}<div style="display:flex;flex-direction:column;gap:16px;min-width:0">${modelCard()}${categoriesCard()}</div></div>
    </div>`;
  },
  mount(root, ctx) {
    useStyles();
    const offs = [
      on(root, 'click', '[data-action="new-rule"]', () => openRuleDialog()),
      on(root, 'click', '[data-action="edit-rule"]', (event, button) => openRuleDialog(button.dataset.kind, button.dataset.match)),
      on(root, 'click', '[data-action="delete-rule"]', (event, button) => deleteRule(button.dataset.kind, button.dataset.match)),
      on(root, 'click', '[data-action="add-category"]', () => openCategoryDialog()),
      on(root, 'click', '[data-action="edit-category"]', (event, button) => openCategoryDialog(button.dataset.key)),
      on(root, 'click', '[data-action="apply"]', (event, button) => applyRules(button)),
      on(root, 'change', '[data-mapping-select]', (event, select) => { mappingDrafts[select.dataset.mappingSelect] = select.value; }),
      on(root, 'click', '[data-action="save-mapping"]', (event, button) => saveMapping(button, button.dataset.key)),
    ];
    return () => offs.forEach(off => off());
  },
};
