// Add and edit share the same form in a quick panel and in standalone links.
// Routes: /app/new (new) and /app/money/entry/:id/edit (edit keeps id, source and import fields).
// Kinds: money out, money in, transfer, balance adjustment. The amount uses the design keypad
// with QingZhangCofferLocal.keypad/displayAmount/validateAmount (shared with the classic app)
// and also takes keyboard typing. Prefill (the scan page uses it): ctx.state or
// ?amount= &merchant= &date= &flow= &account= &note=; ?return= is where to go after saving.
// Not shown from the design: "Split it with a group" while adding (split from the entry page,
// which sends the expense to the group server; adding it here would need two saves at once).

import { amountsHidden } from '../../../shared/prefs.js';
import { t, HIDDEN_AMOUNT, register, formatMoney } from '../../../shared/i18n.js';
import { html, raw, icon, on, toast, openDialog, confirmDialog } from '../../ui.js';
import { currentUser } from '../../../shared/session.js';
import { flowTop } from '../../layout.js';
import { store, commitErrorMessage } from '../../store.js';
import { newId } from '../../model.js';
import { L, today, accounts, homeCurrency, txnById, categoryLabel, categoryIcon } from '../../money.js';
import { loadMoneyStyles, coffer, currencyList, categoriesFor, categoryGroups, splitTags, amountProblem, parentFor } from './_money-a-shared.js';
import { merchantSuggestions, suggestDefaultsForMerchant, buildTemplateFromEntry, summarizeTemplates, templateToDraft, normalizeRecurring } from './_entry-assist.js';
import { fromMinorUnits, formatMinorInput, remainingSplitMinor, validateSplitParts, buildSplitEntries } from './_reconcile-split.js';
import strings from './add-entry.i18n.js';

register(strings);

// Stored data values written by the classic ledger too (not interface text).
const UNNAMED = '未命名交易';
const NO_ACCOUNT = '未指定';
const BALANCE_CATEGORY = '余额调整';
const STATEMENT_ROLES = ['purchase', 'refund', 'creditAdjustment', 'installmentPrincipal', 'repayment'];
const MAX_TEMPLATES = 100;
const MAX_SPLITS = 12;

const KINDS = [['expense', 'arrow-up-right'], ['income', 'arrow-down-left'], ['transfer', 'arrow-left-right'], ['balance', 'scale']];
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

let draft = null;
let errors = {};
let formError = '';
let saving = false;
let missing = false;
let suggestItems = [];
let suggestOpen = false;
let suggestIndex = -1;
let initial = '';
let cacheKey = '';
let prefillBase = '';
let restored = false;
let extraOpen = false;
let padOpen = false;

// Never write unfinished entries to the ledger. Use tab-scoped storage and
// separate drafts for edits and copied entries. Do not replay a stale edit.
function keepDraft() {
  if (!draft || !cacheKey || !currentUser()) return;
  try {
    const json = JSON.stringify(draft);
    if (json === initial) forgetDraft();
    else {
      sessionStorage.setItem(cacheKey, json);
      if (prefillBase) sessionStorage.setItem(cacheKey + ':base', prefillBase);
    }
  } catch { /* Editing still works when storage is disabled. */ }
}

function beginDraft(ctx, prefilled = false) {
  restored = extraOpen = padOpen = false;
  initial = JSON.stringify(draft);
  const id = ctx.params.id;
  // The clock moves between visits. Only compare the fields used to prefill the form.
  prefillBase = prefilled ? JSON.stringify({ ...draft, clock: undefined }) : '';
  cacheKey = draft ? `qz.entry.v1:${currentUser()?.id}:${id ? 'edit:' + id : prefilled ? 'prefill:' + draft.flow : 'new'}` : '';
  if (!cacheKey) return;
  try {
    const stored = JSON.parse(sessionStorage.getItem(cacheKey));
    if (!stored || !Array.isArray(stored.splits) || !KINDS.some(([kind]) => kind === stored.flow)) return;
    if (prefilled && sessionStorage.getItem(cacheKey + ':base') !== prefillBase) return;
    if (JSON.stringify(stored.previous) !== JSON.stringify(draft.previous)) return;
    draft = { ...draft, ...stored, previous: draft.previous };
    restored = true;
  } catch { /* An unreadable draft should not stop a new entry. */ }
}

function forgetDraft() {
  try { sessionStorage.removeItem(cacheKey); sessionStorage.removeItem(cacheKey + ':base'); } catch { /* optional */ }
  restored = false;
}


const safeReturn = value => (/^\/app\/[^/]/.test(value || '') ? value : '');
const accountById = id => (store.ledger?.accounts || []).find(account => !account.qzSandbox && account.id === id) || null;
const nowClock = () => new Date().toTimeString().slice(0, 5);
const cents = value => Math.round(Number(value || 0) * 100);
const dateDay = dateStr => Number(String(dateStr || '').slice(8, 10)) || 1;
const dateWeekday = dateStr => {
  const ms = Date.parse(`${dateStr}T00:00:00Z`);
  return Number.isFinite(ms) ? new Date(ms).getUTCDay() : 1;
};

function cleanRaw(text, currency) {
  let rawValue = '';
  for (const char of String(text ?? '').replace(/[,，\s]/g, '')) rawValue = coffer().keypad(rawValue, char, currency);
  return rawValue;
}

function formatAmountRaw(value, currency) {
  return cleanRaw(Math.abs(Number(value) || 0).toFixed(coffer().amountDigits(currency)), currency);
}

function firstAccount() {
  return accounts()[0] || null;
}

function defaultCategory(flow) {
  if (flow !== 'transfer') return '';
  const list = categoriesFor('transfer');
  const fallback = store.classifier?.fallback?.('transfer');
  return list.find(category => category.label === fallback)?.label || list[0]?.label || '';
}

function predictForMerchant(merchant, flow) {
  return suggestDefaultsForMerchant({
    merchant,
    flow,
    transactions: store.ledger?.transactions || [],
    accounts: accounts(),
    categories: store.viewCategories || [],
    classifier: store.classifier,
    rules: store.ledger?.rules || {},
    exactRules: store.ledger?.exactRules || {},
    fallbackByFlow: { ...(store.config?.fallbackByFlow || {}), ...(store.ledger?.fallbackByFlow || {}) },
  });
}

function blankDraft(prefill = {}) {
  const flow = KINDS.some(([kind]) => kind === prefill.flow) ? prefill.flow : 'expense';
  const all = (store.ledger?.accounts || []).filter(account => !account.qzSandbox);
  const explicitAccount = prefill.account ? (all.find(account => account.id === prefill.account) || all.find(account => account.name === prefill.account) || null) : null;
  const explicitTarget = flow === 'transfer' && prefill.targetAccount
    ? (all.find(account => account.id === prefill.targetAccount) || all.find(account => account.name === prefill.targetAccount) || null)
    : null;
  const picked = explicitAccount || firstAccount();
  const date = L().validDate(prefill.date || '') ? prefill.date : today();
  const merchant = String(prefill.merchant || '').slice(0, 100);
  let accountId = picked?.id || '';
  let currency = picked?.currency || homeCurrency();
  const explicitCategory = prefill.category && flow !== 'balance' && categoriesFor(flow, { includeHidden: true }).some(c => c.label === prefill.category) ? prefill.category : '';
  let category = explicitCategory || defaultCategory(flow);
  let autoFill = null;

  if (merchant && ['expense', 'income'].includes(flow) && (!explicitCategory || !explicitAccount)) {
    const predicted = predictForMerchant(merchant, flow);
    if (predicted) {
      if (!explicitCategory && predicted.category) category = predicted.category;
      if (!explicitAccount && predicted.accountId) {
        accountId = predicted.accountId;
        if (predicted.currency) currency = predicted.currency;
      }
      const autoCat = !explicitCategory ? (predicted.category || '') : '';
      const autoAcc = !explicitAccount ? (predicted.accountId || '') : '';
      if (autoCat || autoAcc) {
        autoFill = { source: predicted.source || 'history', category: autoCat, accountId: autoAcc };
      }
    }
  }

  return {
    previous: null,
    templateId: '',
    flow,
    currency,
    raw: cleanRaw(prefill.amount, currency),
    category,
    accountId,
    targetAccountId: explicitTarget?.id || '',
    targetRaw: explicitTarget && prefill.targetAmount ? cleanRaw(prefill.targetAmount, explicitTarget.currency) : '',
    direction: prefill.direction === 'down' ? 'down' : 'up',
    date,
    clock: nowClock(),
    merchant,
    note: String(prefill.note || '').slice(0, 2000),
    tags: String(prefill.tags || '').slice(0, 200),
    manualCategory: Boolean(explicitCategory),
    manualAccount: Boolean(explicitAccount),
    autoFill,
    saveTemplate: false,
    templateName: '',
    recurringCadence: 'none',
    recurringDay: String(dateDay(date)),
    recurringWeekday: String(dateWeekday(date)),
    splitEnabled: false,
    splits: [],
  };
}

function editDraft(txn) {
  const flow = L().flowOf(txn);
  return {
    previous: txn,
    templateId: txn.templateId || '',
    flow,
    currency: txn.currency,
    raw: formatAmountRaw(txn.amount, txn.currency),
    category: txn.category,
    accountId: txn.accountId || '',
    targetAccountId: txn.targetAccountId || '',
    targetRaw: flow === 'transfer' ? formatAmountRaw(txn.targetAmount || Math.abs(txn.amount), txn.targetCurrency || txn.currency) : '',
    direction: txn.amount < 0 ? 'down' : 'up',
    date: txn.date,
    clock: (txn.time || '').slice(11, 16) || '00:00',
    merchant: txn.merchant === UNNAMED ? '' : txn.merchant,
    note: txn.note || '',
    tags: (txn.tags || []).join(', '),
    manualCategory: true,
    manualAccount: true,
    autoFill: null,
    saveTemplate: false,
    templateName: '',
    recurringCadence: 'none',
    recurringDay: String(dateDay(txn.date)),
    recurringWeekday: String(dateWeekday(txn.date)),
    splitEnabled: false,
    splits: [],
  };
}

function amountMessage(problem, currency) {
  if (!problem) return '';
  if (problem.code === 'noDecimals') return t('addEntry.errNoDecimals', { currency });
  if (problem.code === 'decimals') return t('addEntry.errDecimals', { currency, count: problem.digits });
  if (problem.code === 'range') return t('addEntry.errRange');
  return t('error.amount');
}

// ---------------------------------------------------------------- markup

const fieldError = name => (errors[name] ? html`<span class="hz-error" id="${name}-error">${errors[name]}</span>` : '');
const invalid = name => (errors[name] ? raw(`aria-invalid="true" aria-describedby="${name}-error"`) : '');

function sign() {
  if (draft.flow === 'income') return '+';
  if (draft.flow === 'expense') return '−';
  if (draft.flow === 'balance') return draft.direction === 'down' ? '−' : '+';
  return '';
}

function amountFigure() {
  return html`<span class="hz-amountfield__cur">${draft.currency}</span><span class="hz-amountfield__value qz-amount" data-amount style="color:${draft.flow === 'income' ? 'var(--inflow)' : 'var(--ink)'}">${amountsHidden() ? HIDDEN_AMOUNT : draft.raw ? sign() + coffer().displayAmount(draft.raw) : coffer().amountDigits(draft.currency) ? '0.00' : '0'}</span>`;
}

function amountHint() {
  return draft.raw ? t('addEntry.hintTyped') : t('addEntry.hintEmpty');
}

function kindControl() {
  return html`<div class="hz-seg hz-seg--block qz-kinds" role="radiogroup" aria-label="${t('addEntry.kind')}">
    ${KINDS.map(([kind, iconName]) => html`<label><input type="radio" name="flow" id="kind-${kind}" value="${kind}" ${draft.flow === kind ? raw('checked') : ''}><span class="hz-seg__item">${icon(iconName, { size: 'sm' })}${t(`addEntry.kind.${kind}`)}</span></label>`)}
  </div>`;
}

function templateCadenceLabel(template) {
  const schedule = normalizeRecurring(template?.recurring);
  if (!schedule) return t('addEntry.templateOneTap');
  if (schedule.cadence === 'monthly') return t('addEntry.templateMonthly', { day: schedule.dayOfMonth });
  if (schedule.cadence === 'quarterly') return t('addEntry.recurringQuarterly');
  if (schedule.cadence === 'yearly') return t('addEntry.recurringYearly');
  return t('addEntry.templateWeekly', { day: t(`addEntry.weekday.${schedule.weekday}`) });
}

function templateChip(item) {
  const { template, status } = item;
  const entry = template.entry || {};
  const amount = Math.abs(Number(entry.amount) || 0);
  const active = draft.templateId === template.id;
  const tag = status?.overdue
    ? html`<span class="qz-tpl-chip__tag qz-tpl-chip__tag--over">${t('addEntry.templateOverdue')}</span>`
    : status?.dueToday
      ? html`<span class="qz-tpl-chip__tag">${t('addEntry.templateDueToday')}</span>`
      : status?.dueSoon
        ? html`<span class="qz-tpl-chip__tag">${t('addEntry.templateDueSoon')}</span>`
        : '';
  return html`<button class="qz-tpl-chip${status?.due ? ' qz-tpl-chip--due' : ''}" type="button" data-template-apply="${template.id}" aria-pressed="${active ? 'true' : 'false'}">
    ${icon(categoryIcon(entry.category, entry.flow), { size: 'sm' })}
    <span class="qz-tpl-chip__name">${template.name}</span>
    ${amount > 0 ? html`<span class="qz-tpl-chip__amt">${formatMoney(amount, entry.currency || homeCurrency())}</span>` : ''}
    ${tag}
  </button>`;
}

function templatesStrip() {
  if (draft.previous) return '';
  const all = (store.ledger?.templates || []).filter(item => item && item.id && item.entry);
  if (!all.length) return '';
  const { due, others } = summarizeTemplates(all, store.ledger?.transactions || [], today());
  const visible = [...due, ...others].slice(0, 12);
  return html`<section class="qz-tpl-bar" id="entry-templates" aria-labelledby="entry-tpl-h">
    <div class="qz-tpl-bar__head">
      <span class="hz-label" id="entry-tpl-h">${due.length ? t('addEntry.templatesDueTitle') : t('addEntry.templatesTitle')}</span>
      <button class="hz-textbtn" type="button" data-action="manage-templates">${t('addEntry.templatesManage')}</button>
    </div>
    <div class="qz-tpl-list">${visible.map(templateChip)}</div>
  </section>`;
}

function autofillNoteHtml() {
  if (!draft.autoFill) return '';
  const parts = [];
  if (draft.autoFill.category) parts.push(categoryLabel(draft.autoFill.category));
  if (draft.autoFill.accountId) {
    const acc = accountById(draft.autoFill.accountId);
    if (acc) parts.push(acc.name);
  }
  if (!parts.length) return '';
  const key = draft.autoFill.source === 'rule' ? 'addEntry.autoRule' : draft.autoFill.source === 'classifier' ? 'addEntry.autoClassifier' : 'addEntry.autoHistory';
  return html`${icon('sparkles', { size: 'sm' })}<span>${t(key, { summary: parts.join(' · ') })}</span>`;
}

function suggestionsListHtml() {
  if (!suggestOpen || !suggestItems.length) return '';
  return suggestItems.map((item, idx) => {
    const meta = [item.category ? categoryLabel(item.category) : '', item.accountName].filter(Boolean).join(' · ');
    return html`<button class="qz-suggest-item${idx === suggestIndex ? ' is-active' : ''}" type="button" role="option" aria-selected="${idx === suggestIndex ? 'true' : 'false'}" data-suggest-index="${idx}">
      <span class="qz-suggest-item__name">${item.merchant}</span>
      <span class="qz-suggest-item__meta">${meta || t('addEntry.suggestionCount', { count: item.count })}</span>
    </button>`;
  });
}

function merchantField() {
  return html`<div class="qz-merchant-wrap" id="entry-merchant-wrap">
    <label class="hz-field"><span class="hz-label">${t('addEntry.merchant')}</span>
      <input class="hz-input" name="merchant" id="entry-merchant" maxlength="100" autocomplete="off" value="${draft.merchant}" placeholder="${t('addEntry.merchantPlaceholder')}">
    </label>
    <div class="qz-suggest-list" id="entry-merchant-suggestions" role="listbox" aria-label="${t('addEntry.suggestionsLabel')}" ${suggestOpen && suggestItems.length ? '' : raw('hidden')}>${suggestionsListHtml()}</div>
    <div class="qz-autofill-note" id="entry-autofill-note" aria-live="polite">${autofillNoteHtml()}</div>
  </div>`;
}

const canSplit = () => Boolean(!draft.previous && ['expense', 'income'].includes(draft.flow));

function initialSplits() {
  const list = categoriesFor(draft.flow);
  const first = draft.category || list[0]?.label || '';
  const second = list.find(c => c.label !== first)?.label || first;
  return [
    { category: first, raw: '', note: '' },
    { category: second, raw: '', note: '' },
  ];
}

function splitStatusHtml() {
  const digits = coffer().amountDigits(draft.currency);
  const rem = remainingSplitMinor({ totalRaw: draft.raw, parts: draft.splits, digits });
  if (!rem) return html`<span class="qz-split-status">${t('addEntry.splitNeedTotal')}</span>`;
  if (rem.remainingMinor === 0) {
    return html`<span class="qz-split-status qz-split-status--ok">${icon('check', { size: 'sm' })}${t('addEntry.splitBalanced', { amount: formatMoney(fromMinorUnits(rem.totalMinor, digits), draft.currency) })}</span>`;
  }
  if (rem.remainingMinor > 0) {
    return html`<span class="qz-split-status">${t('addEntry.splitRemaining', { amount: formatMoney(fromMinorUnits(rem.remainingMinor, digits), draft.currency) })}</span>`;
  }
  return html`<span class="qz-split-status qz-split-status--over">${icon('triangle-alert', { size: 'sm' })}${t('addEntry.splitOver', { amount: formatMoney(fromMinorUnits(-rem.remainingMinor, digits), draft.currency) })}</span>`;
}

function splitEditor(groups) {
  return html`<div class="qz-split-box" id="entry-split-box">
    <div id="entry-split-status" aria-live="polite">${splitStatusHtml()}</div>
    <div class="qz-split-rows">
      ${draft.splits.map((item, idx) => html`<div class="qz-split-row" data-split-row="${idx}">
        <select class="hz-select" data-split-category="${idx}" aria-label="${t('addEntry.splitCategoryAria', { index: idx + 1 })}">
          <option value="">${t('addEntry.splitPickCategory')}</option>
          ${groups.map(group => html`<optgroup label="${categoryLabel(group.parent)}">${group.items.map(category => html`<option value="${category.label}" ${category.label === item.category ? raw('selected') : ''}>${categoryLabel(category.label)}</option>`)}</optgroup>`)}
        </select>
        <input class="hz-input" data-split-amount="${idx}" inputmode="decimal" autocomplete="off" value="${item.raw}" placeholder="${t('addEntry.splitAmountPlaceholder')}" aria-label="${t('addEntry.splitAmountAria', { index: idx + 1, currency: draft.currency })}">
        <span class="qz-split-row__actions">
          <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-split-fill="${idx}" aria-label="${t('addEntry.splitFillAria', { index: idx + 1 })}">${t('addEntry.splitFill')}</button>
          ${draft.splits.length > 2 ? html`<button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-split-remove="${idx}" aria-label="${t('addEntry.splitRemove', { index: idx + 1 })}">${icon('x')}</button>` : ''}
        </span>
        <input class="hz-input qz-split-row__note" data-split-note="${idx}" maxlength="120" autocomplete="off" value="${item.note}" placeholder="${t('addEntry.splitNotePlaceholder')}" aria-label="${t('addEntry.splitNoteAria', { index: idx + 1 })}">
      </div>`)}
    </div>
    <div class="qz-split-foot">
      ${draft.splits.length < MAX_SPLITS ? html`<button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="add-split">${icon('plus', { size: 'sm' })}${t('addEntry.splitAdd')}</button>` : ''}
    </div>
  </div>`;
}

function categoryControl() {
  if (draft.flow === 'balance') return '';
  const groups = categoryGroups(draft.flow);
  const grouped = groups.some(group => group.items.length > 1);
  const chip = category => html`<button class="hz-chip" type="button" data-category="${category.label}" aria-pressed="${draft.category === category.label ? 'true' : 'false'}">${icon(categoryIcon(category.label, draft.flow))}${categoryLabel(category.label)}</button>`;
  const known = groups.some(group => group.items.some(category => category.label === draft.category));
  const splitting = canSplit() && draft.splitEnabled;
  return html`<div class="hz-field" style="gap:10px" role="group" aria-labelledby="entry-cat-label">
    <div class="qz-cat-head">
      <span class="hz-label" id="entry-cat-label">${t('addEntry.category')}</span>
      ${canSplit() && groups.length ? html`<button class="hz-textbtn" type="button" data-action="toggle-split" aria-pressed="${splitting ? 'true' : 'false'}">${icon('split', { size: 'sm' })}${splitting ? t('addEntry.splitCancel') : t('addEntry.splitEnable')}</button>` : ''}
    </div>
    ${splitting ? splitEditor(groups) : html`
      ${draft.category && !known ? html`<div class="qz-chips">${chip({ label: draft.category })}</div>` : ''}
      ${groups.length ? (grouped
        ? groups.map(group => html`<div class="qz-catgroup"><span class="qz-catgroup__label">${categoryLabel(group.parent)}</span><div class="qz-chips">${group.items.map(chip)}</div></div>`)
        : html`<div class="qz-chips">${groups.flatMap(group => group.items).map(chip)}</div>`)
        : html`<p class="small hz-muted">${t('addEntry.noCategories')} <a class="hz-textbtn" href="/app/money/categories">${t('addEntry.manageCategories')}</a></p>`}
    `}
    ${splitting ? fieldError('splits') : fieldError('category')}
  </div>`;
}

function accountFields(quick = false) {
  const list = accounts();
  const current = accountById(draft.accountId);
  const options = current && !list.includes(current) ? [current, ...list] : list;
  const optional = ['expense', 'income'].includes(draft.flow);
  const label = { expense: t('addEntry.paidWith'), income: t('addEntry.paidInto'), transfer: t('addEntry.from'), balance: t('addEntry.account') }[draft.flow];
  const target = accountById(draft.targetAccountId);
  const crossCurrency = draft.flow === 'transfer' && target && current && target.currency !== current.currency;
  return html`<div class="qz-entry-grid">
    <label class="hz-field"><span class="hz-label">${label}</span><select class="hz-select" name="accountId" id="entry-account" ${invalid('accountId')}>
      ${optional || !draft.accountId ? html`<option value="">${optional ? t('addEntry.noAccount') : t('addEntry.pickAccount')}</option>` : ''}
      ${options.map(account => html`<option value="${account.id}" ${account.id === draft.accountId ? raw('selected') : ''}>${account.name} · ${account.currency}</option>`)}
    </select>${fieldError('accountId')}</label>
    ${draft.flow === 'transfer' ? html`<label class="hz-field"><span class="hz-label">${t('addEntry.to')}</span><select class="hz-select" name="targetAccountId" id="entry-target" ${invalid('targetAccountId')}>
      <option value="">${t('addEntry.pickAccount')}</option>
      ${options.map(account => html`<option value="${account.id}" ${account.id === draft.targetAccountId ? raw('selected') : ''}>${account.name} · ${account.currency}</option>`)}
    </select>${fieldError('targetAccountId')}</label>` : ''}
    ${crossCurrency ? html`<label class="hz-field"><span class="hz-label">${t('addEntry.targetAmount', { currency: target.currency })}</span><input class="hz-input" name="targetRaw" id="entry-target-amount" inputmode="decimal" autocomplete="off" value="${draft.targetRaw}" ${invalid('targetRaw')}>${fieldError('targetRaw')}</label>` : ''}
    <label class="hz-field"><span class="hz-label">${t('addEntry.date')}</span><input class="hz-input" type="date" name="date" id="entry-date" value="${draft.date}" required ${invalid('date')}>${fieldError('date')}</label>
    ${quick ? '' : currencyAndTime()}
  </div>`;
}

function currencyAndTime() {
  return html`
    <label class="hz-field"><span class="hz-label">${t('addEntry.currency')}</span><select class="hz-select" name="currency" id="entry-currency" ${invalid('currency')}>${currencyList([draft.currency]).map(code => html`<option value="${code}" ${code === draft.currency ? raw('selected') : ''}>${code}</option>`)}</select>${fieldError('currency')}</label>
    <label class="hz-field"><span class="hz-label">${t('addEntry.time')}</span><input class="hz-input" type="time" name="clock" id="entry-clock" value="${draft.clock}" required ${invalid('clock')}>${fieldError('clock')}</label>
  `;
}

function saveTemplateCard() {
  if (draft.previous || draft.flow === 'balance' || draft.splitEnabled) return '';
  return html`<div class="qz-tpl-card">
    <label class="qz-checkrow" style="min-height:36px">
      <input class="hz-check" type="checkbox" name="saveTemplate" id="entry-save-template" ${draft.saveTemplate ? raw('checked') : ''}>
      <span style="display:flex;flex-direction:column;gap:2px"><span class="label">${t('addEntry.saveTemplate')}</span><span class="small hz-muted">${t('addEntry.saveTemplateHint')}</span></span>
    </label>
    ${draft.saveTemplate ? html`<div class="qz-entry-grid">
      <label class="hz-field"><span class="hz-label">${t('addEntry.templateName')}</span><input class="hz-input" name="templateName" id="entry-template-name" maxlength="60" autocomplete="off" value="${draft.templateName}" placeholder="${draft.merchant || t('addEntry.templateNamePlaceholder')}"></label>
      <label class="hz-field"><span class="hz-label">${t('addEntry.recurringLabel')}</span><select class="hz-select" name="recurringCadence" id="entry-recurring-cadence">
        <option value="none" ${draft.recurringCadence === 'none' ? raw('selected') : ''}>${t('addEntry.recurringNone')}</option>
        <option value="monthly" ${draft.recurringCadence === 'monthly' ? raw('selected') : ''}>${t('addEntry.recurringMonthly')}</option>
        <option value="weekly" ${draft.recurringCadence === 'weekly' ? raw('selected') : ''}>${t('addEntry.recurringWeekly')}</option>
        <option value="quarterly" ${draft.recurringCadence === 'quarterly' ? raw('selected') : ''}>${t('addEntry.recurringQuarterly')}</option>
        <option value="yearly" ${draft.recurringCadence === 'yearly' ? raw('selected') : ''}>${t('addEntry.recurringYearly')}</option>
      </select></label>
      ${['monthly','quarterly','yearly'].includes(draft.recurringCadence) ? html`<label class="hz-field"><span class="hz-label">${t('addEntry.recurringDay')}</span><input class="hz-input" type="number" name="recurringDay" id="entry-recurring-day" min="1" max="31" value="${draft.recurringDay}"></label>` : ''}
      ${draft.recurringCadence === 'weekly' ? html`<label class="hz-field"><span class="hz-label">${t('addEntry.recurringWeekday')}</span><select class="hz-select" name="recurringWeekday" id="entry-recurring-weekday">
        ${WEEKDAYS.map(day => html`<option value="${day}" ${Number(draft.recurringWeekday) === day ? raw('selected') : ''}>${t(`addEntry.weekday.${day}`)}</option>`)}
      </select></label>` : ''}
    </div>` : ''}
  </div>`;
}

function keypad() {
  const noDot = coffer().amountDigits(draft.currency) === 0;
  return html`<div class="hz-keypad" role="group" aria-label="${t('addEntry.keypad')}">
    ${KEYS.map(key => html`<button class="hz-key${key === 'del' ? ' qz-key-del' : ''}" type="button" data-key="${key}" aria-label="${key === 'del' ? t('addEntry.keyDelete') : key === '.' ? t('addEntry.keyDot') : key}" ${key === '.' && noDot ? raw('disabled') : ''}>${key === 'del' ? '⌫' : key}</button>`)}
  </div>`;
}

function formBody(quick = false) {
  const editing = Boolean(draft.previous);
  const extra = html`
    ${quick ? html`<div class="qz-entry-grid">${currencyAndTime()}</div>` : ''}
    <label class="hz-field"><span class="hz-label">${t('addEntry.tags')}</span><input class="hz-input" name="tags" id="entry-tags" maxlength="200" autocomplete="off" value="${draft.tags}" placeholder="${t('addEntry.tagsPlaceholder')}"><span class="hz-hint">${t('addEntry.tagsHint')}</span></label>
    <label class="hz-field"><span class="hz-label">${t('addEntry.note')}</span><textarea class="hz-input hz-textarea" name="note" id="entry-note" rows="2" maxlength="2000">${draft.note}</textarea></label>
    ${saveTemplateCard()}`;
  return html`<form id="entry-form" novalidate class="${quick ? 'qz-quick' : 'qz-full-entry'}">
    <div class="qz-entry-fields" data-panel-scroll>
      ${restored ? html`<div class="qz-recovered" role="status">${icon('history', { size: 'sm' })}${t('addEntry.draft')}<button type="button" class="hz-textbtn" data-discard>${t('addEntry.clearDraft')}</button></div>` : ''}
      ${!quick && amountsHidden() ? html`<button class="hz-textbtn" type="button" data-qz-amounts>${icon('eye')}${t('amounts.show')}</button>` : ''}
      ${quick ? '' : templatesStrip()}
      ${kindControl()}
      <div class="qz-entry-money">
      <label class="hz-card qz-amountcard">
        <span class="small hz-muted">${t(`addEntry.amountLead.${draft.flow}`)}</span>
        <span class="hz-amountfield" data-amount-figure aria-hidden="true">${amountFigure()}</span>
        <span class="small hz-muted" data-amount-hint>${amountHint()}</span>
        <input class="hz-visually-hidden" name="amount" id="entry-amount" inputmode="decimal" autocomplete="off" value="${draft.raw}" aria-label="${t('addEntry.amountLabel', { currency: draft.currency })}" ${invalid('amount')}>
        ${fieldError('amount')}
      </label>
      ${quick ? html`<button type="button" class="hz-textbtn" id="entry-pad-toggle" aria-expanded="${String(padOpen)}" aria-controls="entry-pad">${icon('keyboard', { size: 'sm' })}${t('addEntry.keypad')}</button>` : ''}
      </div>
      ${draft.flow === 'balance' ? html`<div class="hz-field" style="gap:8px"><span class="hz-label" id="entry-dir-label">${t('addEntry.direction')}</span>
        <div class="hz-seg hz-seg--block" role="radiogroup" aria-labelledby="entry-dir-label">${['up', 'down'].map(direction => html`<label><input type="radio" name="direction" value="${direction}" ${draft.direction === direction ? raw('checked') : ''}><span class="hz-seg__item">${icon(direction === 'up' ? 'trending-up' : 'trending-down', { size: 'sm' })}${t(`addEntry.direction.${direction}`)}</span></label>`)}</div>
        <span class="small hz-muted">${t('addEntry.balanceHelp')}</span></div>` : ''}
      ${quick ? html`<div class="qz-entry-aux">

        <div id="entry-pad" ${padOpen ? '' : raw('hidden')}>${keypad()}</div>
      </div>${templatesStrip()}` : ''}
      ${merchantField()}
      ${categoryControl()}
      ${accountFields(quick)}
      ${quick ? html`<details class="qz-entry-extra" ${extraOpen || errors.currency || errors.clock || errors.templateName || errors.recurringDay ? raw('open') : ''}>
        <summary>${icon('sliders-horizontal', { size: 'sm' })}${t('addEntry.extra')}${icon('chevron-down', { size: 'sm' })}</summary>
        <div>${extra}</div>
      </details>` : extra}
    </div>
    <div class="${quick ? 'qz-entry-foot' : 'qz-entry-side'}">
      ${quick ? '' : keypad()}
      ${formError ? html`<div class="hz-notice hz-notice--danger" role="alert">${icon('triangle-alert')}<span>${formError}</span></div>` : ''}
      <button class="hz-btn hz-btn--primary hz-btn--xl hz-btn--block" type="submit" data-save aria-keyshortcuts="Meta+Enter Control+Enter" ${saving ? raw('disabled') : ''}>${saving ? t('addEntry.saving') : editing ? t('action.saveChanges') : t('addEntry.save')}${quick && !saving ? html`<kbd>⌘ ↵</kbd>` : ''}</button>
      ${editing ? '' : html`<button class="hz-btn hz-btn--secondary hz-btn--block" type="button" data-action="another" ${saving ? raw('disabled') : ''}>${t('addEntry.saveAnother')}</button>`}
      ${quick ? '' : html`<p class="small hz-muted" style="text-align:center">${t('addEntry.private')}</p>
      <p class="small hz-muted" style="text-align:center">${t('addEntry.shortcutHint')}</p>`}
    </div>
  </form>`;
}

// ---------------------------------------------------------------- template manager dialog

function applyTemplateById(id, ctx) {
  const tpl = (store.ledger?.templates || []).find(item => item && item.id === id);
  if (!tpl) return false;
  const loaded = templateToDraft(tpl, {
    accounts: accounts(),
    todayStr: today(),
    clock: nowClock(),
    homeCurrency: homeCurrency(),
    formatRaw: formatAmountRaw,
  });
  draft = {
    ...blankDraft(),
    ...loaded,
    autoFill: null,
    saveTemplate: false,
    templateName: '',
    recurringCadence: 'none',
    recurringDay: String(dateDay(loaded.date)),
    recurringWeekday: String(dateWeekday(loaded.date)),
  };
  errors = {};
  formError = '';
  suggestOpen = false;
  suggestItems = [];
  suggestIndex = -1;
  ctx.rerender();
  toast(t('addEntry.templateApplied', { name: tpl.name }));
  const focusTarget = draft.raw ? document.querySelector('#entry-form [data-save]') : document.getElementById('entry-amount');
  focusTarget?.focus();
  return true;
}

function openTemplatesDialog(ctx) {
  const renderList = () => {
    const all = (store.ledger?.templates || []).filter(item => item && item.id && item.entry);
    if (!all.length) return html`<p class="small hz-muted">${t('addEntry.templatesEmpty')}</p>`;
    const { due, others } = summarizeTemplates(all, store.ledger?.transactions || [], today());
    const rows = [...due, ...others];
    return html`<div class="qz-tpl-manage">${rows.map(({ template, status }) => {
      const entry = template.entry || {};
      const amount = Math.abs(Number(entry.amount) || 0);
      const parts = [
        amount > 0 ? formatMoney(amount, entry.currency || homeCurrency()) : '',
        entry.category ? categoryLabel(entry.category) : '',
        templateCadenceLabel(template),
        status?.logged ? t('addEntry.templateLogged') : status?.overdue ? t('addEntry.templateOverdue') : status?.dueToday ? t('addEntry.templateDueToday') : '',
      ].filter(Boolean).join(' · ');
      return html`<div class="qz-tpl-manage__row">
        <span style="display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 200px">
          <span class="label" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${template.name}</span>
          <span class="small hz-muted">${parts}</span>
        </span>
        <span style="display:flex;gap:8px;align-items:center">
          <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-tpl-use="${template.id}">${t('addEntry.templateUse')}</button>
          <button class="hz-btn hz-btn--ghost hz-btn--icon" type="button" data-tpl-delete="${template.id}" aria-label="${t('addEntry.templateDelete', { name: template.name })}">${icon('trash-2')}</button>
        </span>
      </div>`;
    })}</div>`;
  };
  openDialog({
    title: t('addEntry.templatesManageTitle'),
    content: html`<div data-tpl-dialog-body>${renderList()}</div>`,
    foot: html`<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.done')}</button>`,
    onMount: (dialogRoot, close) => {
      dialogRoot.addEventListener('click', async event => {
        const useBtn = event.target instanceof Element ? event.target.closest('[data-tpl-use]') : null;
        if (useBtn) {
          const id = useBtn.dataset.tplUse;
          close();
          applyTemplateById(id, ctx);
          return;
        }
        const delBtn = event.target instanceof Element ? event.target.closest('[data-tpl-delete]') : null;
        if (!delBtn) return;
        const id = delBtn.dataset.tplDelete;
        const target = (store.ledger?.templates || []).find(item => item && item.id === id);
        if (!target) return;
        delBtn.disabled = true;
        const result = await store.commit(book => {
          book.templates = (book.templates || []).filter(item => item && item.id !== id);
        });
        if (!result.ok) {
          delBtn.disabled = false;
          toast(commitErrorMessage(result.error) || t('error.saveFailed'), { kind: 'warn' });
          return;
        }
        if (draft.templateId === id) draft.templateId = '';
        toast(t('addEntry.templateDeleted', { name: target.name }));
        const slot = dialogRoot.querySelector('[data-tpl-dialog-body]');
        if (slot) slot.innerHTML = String(renderList());
        ctx.rerender();
      });
    },
  });
}

// ---------------------------------------------------------------- saving

function validateSplit() {
  const digits = coffer().amountDigits(draft.currency);
  const allowed = categoriesFor(draft.flow, { includeHidden: true }).map(category => category.label);
  return validateSplitParts({ totalRaw: draft.raw, parts: draft.splits, allowedCategories: allowed, digits });
}

function validate() {
  const found = {};
  const account = accountById(draft.accountId);
  const target = accountById(draft.targetAccountId);
  const previous = draft.previous;
  const amountIssue = amountProblem(draft.raw, draft.currency);
  if (amountIssue) found.amount = amountMessage(amountIssue, draft.currency);
  if (!L().validDate(draft.date)) found.date = t('addEntry.errDate');
  if (!/^\d{2}:\d{2}(?::\d{2})?$/.test(draft.clock)) found.clock = t('addEntry.errClock');
  if (['transfer', 'balance'].includes(draft.flow) && !account) found.accountId = t('addEntry.errAccountNeeded');
  if (account && account.currency !== draft.currency) found.currency = t('addEntry.errCurrency', { account: account.name, currency: account.currency });
  if (draft.flow === 'transfer') {
    const sameAllowed = previous?.holdingProduct || previous?.statementLine?.role === 'installmentPrincipal';
    if (!target) found.targetAccountId = t('addEntry.errTarget');
    else if (account && target.id === account.id && !sameAllowed) found.targetAccountId = t('addEntry.errSameAccount');
    if (target && account && target.currency !== account.currency) {
      const issue = amountProblem(draft.targetRaw, target.currency);
      if (issue) found.targetRaw = amountMessage(issue, target.currency);
    }
  }
  if (canSplit() && draft.splitEnabled) {
    if (!found.amount) {
      const check = validateSplit();
      const digits = coffer().amountDigits(draft.currency);
      if (!check.ok) {
        if (check.code === 'minParts') found.splits = t('addEntry.splitErrMin');
        else if (check.code === 'mismatch') {
          found.splits = t('addEntry.splitErrMismatch', {
            total: formatMoney(fromMinorUnits(check.totalMinor, digits), draft.currency),
            diff: formatMoney(Math.abs(fromMinorUnits(check.diffMinor, digits)), draft.currency),
          });
        } else {
          found.splits = t('addEntry.splitErrRow');
        }
      }
    }
  } else if (draft.flow !== 'balance' && !categoriesFor(draft.flow, { includeHidden: true }).some(category => category.label === draft.category) && !(previous && previous.category === draft.category && L().flowOf(previous) === draft.flow)) {
    found.category = t('addEntry.errCategory');
  }
  return found;
}

/** The entry to store, built the way the classic editor builds it (L.normalize). */
function buildEntry() {
  const previous = draft.previous;
  const account = accountById(draft.accountId);
  const target = draft.flow === 'transfer' ? accountById(draft.targetAccountId) : null;
  const value = Number(draft.raw);
  const targetAmount = target ? (target.currency === account?.currency ? value : Number(draft.targetRaw)) : 0;
  const role = previous?.statementLine?.role;
  const sameShape = Boolean(previous && draft.flow === L().flowOf(previous) && (account?.id || '') === (previous.accountId || '') && (target?.id || '') === (previous.targetAccountId || '')
    && draft.currency === previous.currency && cents(value) === cents(Math.abs(previous.amount)) && (draft.flow !== 'transfer' || cents(targetAmount) === cents(previous.targetAmount)));
  if (STATEMENT_ROLES.includes(role) && !sameShape) throw new Error(t('addEntry.errStatement'));
  let signed = draft.flow === 'income' ? value : draft.flow === 'balance' ? (draft.direction === 'down' ? -value : value) : -value;
  if (['creditAdjustment', 'refund'].includes(role) && sameShape) signed = previous.amount;
  const category = draft.flow === 'balance' ? (previous && L().flowOf(previous) === 'balance' ? previous.category : BALANCE_CATEGORY) : (canSplit() && draft.splitEnabled ? (draft.splits[0]?.category || '') : draft.category);
  const normalized = L().normalize({
    ...previous,
    id: previous?.id || newId('txn'),
    date: draft.date,
    time: `${draft.date} ${draft.clock.length === 5 ? `${draft.clock}:00` : draft.clock}`,
    merchant: draft.merchant.trim().slice(0, 100),
    amount: signed,
    flow: draft.flow,
    currency: draft.currency,
    category,
    accountId: account?.id || '',
    account: account?.name || NO_ACCOUNT,
    targetAccountId: target ? target.id : '',
    targetAccount: target ? target.name : '',
    targetAmount: target ? targetAmount : 0,
    targetCurrency: target ? target.currency : draft.currency,
    tags: splitTags(draft.tags),
    note: draft.note,
    source: previous?.source || '手动',
    confidence: 1,
    confirmed: true,
  });
  if (draft.templateId) normalized.templateId = draft.templateId;
  return normalized;
}

async function save(ctx, { another = false } = {}) {
  if (saving) return;
  errors = validate();
  formError = '';
  if (Object.keys(errors).length) {
    ctx.rerender();
    const first = document.querySelector('#entry-form [aria-invalid="true"], #entry-split-box select, #entry-split-box input');
    const problem = first || document.querySelector('#entry-form .hz-error');
    if (problem) {
      const details = problem.closest('details');
      if (details) details.open = true;
      problem.scrollIntoView({ block: 'nearest' });
      first?.focus();
    }
    return;
  }
  const splitting = canSplit() && draft.splitEnabled;
  let entry;
  let entries = [];
  try {
    entry = buildEntry();
    if (splitting) {
      const check = validateSplit();
      entries = buildSplitEntries({
        baseEntry: entry,
        parts: check.normalizedParts,
        splitGroupId: newId('split'),
        newId,
        normalize: item => L().normalize(item),
      });
    }
  } catch (error) { formError = error.message; ctx.rerender(); return; }
  const editing = Boolean(draft.previous);
  let newTemplate = null;
  if (!editing && !splitting && draft.saveTemplate && draft.flow !== 'balance') {
    const recurring = ['monthly','quarterly','yearly'].includes(draft.recurringCadence)
      ? { startDate: draft.date, cadence: draft.recurringCadence, dayOfMonth: Number(draft.recurringDay) || dateDay(draft.date) }
      : draft.recurringCadence === 'weekly'
        ? { cadence: 'weekly', startDate: draft.date, weekday: Number(draft.recurringWeekday) }
        : null;
    newTemplate = buildTemplateFromEntry(entry, { id: newId('tpl'), name: draft.templateName, recurring });
    entry.templateId = newTemplate.id;
  }
  saving = true;
  ctx.rerender();
  const result = await store.commit(book => {
    if (splitting) {
      if (book.accounts.some(account => account.qzSandbox && account.id === entry.accountId)) throw new Error(t('addEntry.sandboxReadonly'));
      for (const item of entries) {
        item.parent = parentFor(item, book.categories);
        book.transactions.push(item);
      }
      book.tags = [...new Set([...(book.tags || []), ...entry.tags])];
      return;
    }
    const at = book.transactions.findIndex(item => item.id === entry.id);
    if (editing && at < 0) throw new Error(t('addEntry.errGone'));
    if (book.transactions[at]?.qzSandbox || book.accounts.some(account => account.qzSandbox && [entry.accountId, entry.targetAccountId].includes(account.id))) throw new Error(t('addEntry.sandboxReadonly'));
    entry.parent = parentFor(entry, book.categories);
    if (at >= 0) book.transactions[at] = entry; else book.transactions.push(entry);
    book.tags = [...new Set([...(book.tags || []), ...entry.tags])];
    if (newTemplate) {
      newTemplate.entry.parent = entry.parent;
      const list = Array.isArray(book.templates) ? book.templates : [];
      if (list.length >= MAX_TEMPLATES) throw new Error(t('addEntry.limit'));
      book.templates = [...list, newTemplate];
    }
  });
  saving = false;
  if (!result.ok) { formError = commitErrorMessage(result.error) || t('error.saveFailed'); ctx.rerender(); return; }
  forgetDraft();
  initial = JSON.stringify(draft);
  const primaryId = splitting ? entries[0].id : entry.id;
  const shown = formatMoney(entry.amount, entry.currency, { sign: entry.flow !== 'transfer' });
  const message = splitting
    ? t('addEntry.splitSaved', { count: entries.length, amount: formatMoney(Math.abs(entry.amount), entry.currency) })
    : newTemplate
      ? t('addEntry.templateSaved', { name: newTemplate.name })
      : entry.flow === 'balance' ? t('addEntry.savedBalance', { amount: shown, account: entry.account }) : t('addEntry.saved', { amount: shown, category: categoryLabel(entry.category) });
  if (another) {
    draft = {
      ...draft,
      previous: null,
      templateId: '',
      raw: '',
      merchant: '',
      note: '',
      tags: '',
      targetRaw: '',
      category: defaultCategory(draft.flow),
      clock: nowClock(),
      manualCategory: false,
      manualAccount: false,
      autoFill: null,
      saveTemplate: false,
      templateName: '',
      recurringCadence: 'none',
      splitEnabled: false,
      splits: [],
    };
    beginDraft(ctx, Boolean(prefillBase));
    errors = {};
    suggestOpen = false;
    suggestItems = [];
    suggestIndex = -1;
    ctx.rerender();
    document.getElementById('entry-amount')?.focus();
    toast(message, { actionLabel: t('addEntry.seeIt'), onAction: () => ctx.navigate(`/app/money/entry/${encodeURIComponent(primaryId)}`) });
    return;
  }
  toast(message);
  if (ctx.panel) { ctx.dismiss(); return; }
  ctx.navigate(safeReturn(ctx.query.get('return')) || `/app/money/entry/${encodeURIComponent(primaryId)}`, { replace: true });
}

// ---------------------------------------------------------------- page

export default {
  title: ctx => t(txnById(ctx.params.id)?.qzSandbox ? 'addEntry.sandboxTitle' : ctx.params.id ? 'addEntry.editTitle' : 'addEntry.title'),
  live: false,
  busy: () => saving,
  load(ctx) {
    errors = {};
    formError = '';
    saving = false;
    missing = false;
    suggestOpen = false;
    suggestItems = [];
    suggestIndex = -1;
    if (ctx.params.id) {
      const txn = txnById(ctx.params.id);
      missing = !txn;
      draft = txn?.qzSandbox || !txn ? null : editDraft(txn);
      beginDraft(ctx);
      return;
    }
    const state = ctx.state || {};
    const pick = name => state[name] ?? ctx.query.get(name) ?? '';
    const planned = pick('template') && store.ledger.templates.find(item => item?.id === pick('template') && item.entry);
    if (planned) {
      draft = { ...blankDraft(), ...templateToDraft(planned, {
        accounts: accounts(), todayStr: L().validDate(pick('date')) ? pick('date') : today(),
        clock: nowClock(), homeCurrency: homeCurrency(), formatRaw: formatAmountRaw,
      }) };
      beginDraft(ctx, true);
      return;
    }
    draft = blankDraft({
      amount: pick('amount'),
      merchant: pick('merchant'),
      date: pick('date'),
      flow: pick('flow'),
      account: pick('account'),
      targetAccount: pick('targetAccount'),
      targetAmount: pick('targetAmount'),
      direction: pick('direction'),
      category: pick('category'),
      tags: pick('tags'),
      note: pick('note'),
    });
    beginDraft(ctx, Boolean(Object.keys(state).length || [...ctx.query.keys()].some(key => key !== 'return')));
  },
  render(ctx) {
    const sandbox = txnById(ctx.params.id)?.qzSandbox;
    const detailHref = ctx.params.id ? `/app/money/entry/${encodeURIComponent(ctx.params.id)}` : '';
    const back = safeReturn(ctx.query.get('return')) || detailHref || '/app/home';
    if (ctx.panel && !sandbox && !missing) return html`
      <header class="qz-panel-head">
        <h1>${t(ctx.params.id ? 'addEntry.editTitle' : 'addEntry.fresh')}</h1>
        ${ctx.params.id ? '' : html`<a class="hz-textbtn" href="/app/scan?return=%2Fapp%2Fnew">${icon('scan-line', { size: 'sm' })}${t('addEntry.scan')}</a>`}
        <button class="hz-btn hz-btn--ghost hz-btn--icon" type="button" data-qz-amounts aria-label="${t(amountsHidden() ? 'amounts.show' : 'amounts.hide')}">${icon(amountsHidden() ? 'eye-off' : 'eye')}</button>
        <button class="hz-btn hz-btn--ghost hz-btn--icon" type="button" data-panel-close aria-label="${t('action.close')}">${icon('x')}</button>
      </header>
      ${formBody(true)}`;
    const top = flowTop({
      title: t(sandbox ? 'addEntry.sandboxTitle' : ctx.params.id ? 'addEntry.editTitle' : 'addEntry.title'),
      closeHref: back,
      end: ctx.params.id ? '' : html`<a class="hz-btn hz-btn--ghost" href="/app/scan?return=${encodeURIComponent('/app/new')}">${icon('scan-line')}${t('addEntry.scan')}</a>`,
      heading: !sandbox,
    });
    if (sandbox) {
      return html`${top}<main class="hz-flow__body"><div class="hz-empty"><div class="hz-empty__art" aria-hidden="true">${icon('lock')}</div>
        <h1 class="hz-empty__title">${t('addEntry.sandboxTitle')}</h1><p class="hz-empty__text">${t('addEntry.sandboxReadonly')}</p>
        <a class="hz-btn hz-btn--primary" href="${detailHref}">${t('addEntry.sandboxDetail')}</a></div></main>`;
    }
    if (missing) {
      return html`${top}<main class="hz-flow__body"><div class="hz-empty"><div class="hz-empty__art" aria-hidden="true">${icon('file-search')}</div>
        <p class="hz-empty__title">${t('addEntry.missingTitle')}</p><p class="hz-empty__text">${t('addEntry.missingText')}</p>
        <a class="hz-btn hz-btn--primary" href="/app/money">${t('addEntry.toActivity')}</a></div></main>`;
    }
    return html`${top}<main class="hz-flow__body">${formBody()}</main>`;
  },
  mount(root, ctx) {
    loadMoneyStyles();
    const form = root.querySelector('#entry-form');
    if (!form) return undefined;

    const paintSplitStatus = () => {
      const slot = root.querySelector('#entry-split-status');
      if (slot) slot.innerHTML = String(splitStatusHtml());
      if (errors.splits) {
        const check = validateSplit();
        if (check.ok) {
          errors.splits = '';
          root.querySelector('#splits-error')?.remove();
        }
      }
    };

    const paintAmount = () => {
      root.querySelector('[data-amount-figure]').innerHTML = String(amountFigure());
      root.querySelector('[data-amount-hint]').textContent = amountHint();
      const input = root.querySelector('#entry-amount');
      if (input.value !== draft.raw) input.value = draft.raw;
      if (errors.amount && !amountProblem(draft.raw, draft.currency)) { errors.amount = ''; input.removeAttribute('aria-invalid'); input.parentElement.querySelector('.hz-error')?.remove(); }
      if (draft.splitEnabled) paintSplitStatus();
    };

    const paintSuggestions = () => {
      const box = root.querySelector('#entry-merchant-suggestions');
      if (!box) return;
      if (suggestOpen && suggestItems.length) {
        box.innerHTML = String(suggestionsListHtml());
        box.hidden = false;
      } else {
        box.innerHTML = '';
        box.hidden = true;
      }
    };

    const paintAutoFillNote = () => {
      const note = root.querySelector('#entry-autofill-note');
      if (note) note.innerHTML = String(autofillNoteHtml());
    };

    const syncCategoriesInPlace = () => {
      for (const chip of root.querySelectorAll('[data-category]')) {
        chip.setAttribute('aria-pressed', chip.dataset.category === draft.category ? 'true' : 'false');
      }
      if (draft.category && errors.category) {
        errors.category = '';
        root.querySelector('#category-error')?.remove();
      }
    };

    const syncAccountInPlace = () => {
      const accSelect = root.querySelector('#entry-account');
      if (accSelect && accSelect.value !== draft.accountId) accSelect.value = draft.accountId;
      const curSelect = root.querySelector('#entry-currency');
      if (curSelect && curSelect.value !== draft.currency) {
        curSelect.value = draft.currency;
        draft.raw = cleanRaw(draft.raw, draft.currency);
        paintAmount();
      }
    };

    const applyMerchantSmartDefaults = (suggestion = null) => {
      if (draft.previous || !['expense', 'income'].includes(draft.flow)) return;
      const predicted = suggestion
        ? {
          category: suggestion.category && categoriesFor(draft.flow).some(c => c.label === suggestion.category) ? suggestion.category : '',
          accountId: suggestion.accountId && accountById(suggestion.accountId) ? suggestion.accountId : '',
          currency: suggestion.currency || '',
          source: 'history',
        }
        : predictForMerchant(draft.merchant, draft.flow);

      if (!predicted) {
        if (!draft.manualCategory && !draft.splitEnabled && draft.autoFill?.category) {
          draft.category = defaultCategory(draft.flow);
          syncCategoriesInPlace();
        }
        draft.autoFill = null;
        paintAutoFillNote();
        return;
      }
      let appliedCategory = '';
      let appliedAccountId = '';
      if (!draft.manualCategory && !draft.splitEnabled && predicted.category) {
        draft.category = predicted.category;
        appliedCategory = predicted.category;
        syncCategoriesInPlace();
      }
      if (!draft.manualAccount && predicted.accountId) {
        draft.accountId = predicted.accountId;
        const acc = accountById(predicted.accountId);
        if (acc?.currency) draft.currency = acc.currency;
        appliedAccountId = predicted.accountId;
        syncAccountInPlace();
      }
      draft.autoFill = (appliedCategory || appliedAccountId)
        ? { source: predicted.source || 'history', category: appliedCategory, accountId: appliedAccountId }
        : null;
      paintAutoFillNote();
    };

    const refreshSuggestions = ({ open = true } = {}) => {
      if (draft.previous || !['expense', 'income'].includes(draft.flow)) {
        suggestItems = [];
        suggestOpen = false;
        suggestIndex = -1;
        paintSuggestions();
        return;
      }
      suggestItems = merchantSuggestions({
        transactions: store.ledger?.transactions || [],
        query: draft.merchant,
        flow: draft.flow,
        accounts: accounts(),
        limit: 6,
      });
      suggestOpen = open && suggestItems.length > 0;
      suggestIndex = -1;
      paintSuggestions();
    };

    const pickSuggestion = index => {
      const hit = suggestItems[index];
      if (!hit) return;
      draft.merchant = hit.merchant;
      const input = root.querySelector('#entry-merchant');
      if (input) input.value = hit.merchant;
      suggestOpen = false;
      suggestIndex = -1;
      paintSuggestions();
      applyMerchantSmartDefaults(hit);
    };

    const options = form.querySelector('.qz-entry-extra');
    const offs = [
      on(root, 'click', '[data-discard]', async () => {
        if (!await confirmDialog({ title: t('addEntry.discardCheck'), confirmLabel: t('addEntry.clearDraft'), danger: true })) return;
        forgetDraft();
        draft = JSON.parse(initial);
        errors = {};
        formError = '';
        ctx.rerender();
        root.querySelector('#entry-amount')?.focus();
      }),
      on(root, 'click', '#entry-pad-toggle', (event, button) => {
        padOpen = !padOpen;
        button.setAttribute('aria-expanded', String(padOpen));
        root.querySelector('#entry-pad').hidden = !padOpen;
      }),
      on(root, 'click', '[data-template-apply]', (event, button) => applyTemplateById(button.dataset.templateApply, ctx)),
      on(root, 'click', '[data-action="manage-templates"]', () => openTemplatesDialog(ctx)),
      on(root, 'click', '[data-action="toggle-split"]', () => {
        if (!canSplit()) return;
        draft.splitEnabled = !draft.splitEnabled;
        if (draft.splitEnabled) {
          draft.saveTemplate = false;
          if (draft.splits.length < 2) draft.splits = initialSplits();
        } else if (!draft.category && draft.splits[0]?.category) {
          draft.category = draft.splits[0].category;
        }
        errors.category = '';
        errors.splits = '';
        ctx.rerender();
      }),
      on(root, 'click', '[data-action="add-split"]', () => {
        if (!draft.splitEnabled || draft.splits.length >= MAX_SPLITS) return;
        const used = new Set(draft.splits.map(row => row.category));
        const nextCat = categoriesFor(draft.flow).find(c => !used.has(c.label))?.label || '';
        draft.splits.push({ category: nextCat, raw: '', note: '' });
        ctx.rerender();
      }),
      on(root, 'click', '[data-split-remove]', (event, button) => {
        const index = Number(button.dataset.splitRemove);
        if (!draft.splitEnabled || draft.splits.length <= 2 || !Number.isInteger(index)) return;
        draft.splits.splice(index, 1);
        ctx.rerender();
      }),
      on(root, 'click', '[data-split-fill]', (event, button) => {
        const index = Number(button.dataset.splitFill);
        if (!draft.splitEnabled || !draft.splits[index]) return;
        const digits = coffer().amountDigits(draft.currency);
        const others = draft.splits.filter((_, i) => i !== index);
        const rem = remainingSplitMinor({ totalRaw: draft.raw, parts: others, digits });
        if (!rem || rem.remainingMinor <= 0) return;
        const formatted = formatMinorInput(rem.remainingMinor, digits);
        draft.splits[index].raw = formatted;
        const input = root.querySelector(`[data-split-amount="${index}"]`);
        if (input) input.value = formatted;
        paintSplitStatus();
      }),
      on(root, 'change', '[data-split-category]', (event, select) => {
        const index = Number(select.dataset.splitCategory);
        if (draft.splits[index]) draft.splits[index].category = select.value;
        paintSplitStatus();
      }),
      on(root, 'input', '[data-split-amount]', (event, input) => {
        const index = Number(input.dataset.splitAmount);
        if (draft.splits[index]) draft.splits[index].raw = input.value;
        paintSplitStatus();
      }),
      on(root, 'input', '[data-split-note]', (event, input) => {
        const index = Number(input.dataset.splitNote);
        if (draft.splits[index]) draft.splits[index].note = input.value;
      }),
      on(root, 'click', '[data-key]', (event, button) => {
        draft.raw = coffer().keypad(draft.raw, button.dataset.key, draft.currency);
        paintAmount();
      }),
      on(root, 'input', '#entry-amount', (event, input) => { draft.raw = cleanRaw(input.value, draft.currency); paintAmount(); }),
      on(root, 'click', '[data-category]', (event, button) => {
        draft.category = button.dataset.category;
        draft.manualCategory = true;
        if (draft.autoFill) {
          draft.autoFill = draft.autoFill.accountId ? { ...draft.autoFill, category: '' } : null;
          paintAutoFillNote();
        }
        syncCategoriesInPlace();
      }),
      on(root, 'change', 'input[name="flow"]', (event, input) => {
        draft.flow = input.value;
        draft.manualCategory = false;
        draft.autoFill = null;
        draft.splitEnabled = false;
        draft.splits = [];
        if (!categoriesFor(draft.flow).some(category => category.label === draft.category)) draft.category = defaultCategory(draft.flow);
        if (['transfer', 'balance'].includes(draft.flow) && !draft.accountId) draft.accountId = firstAccount()?.id || '';
        if (draft.flow === 'balance') draft.saveTemplate = false;
        errors = {};
        suggestOpen = false;
        suggestItems = [];
        suggestIndex = -1;
        ctx.rerender();
      }),
      on(root, 'change', 'input[name="direction"]', (event, input) => { draft.direction = input.value; paintAmount(); }),
      on(root, 'change', '#entry-account, #entry-target, #entry-currency', (event, select) => {
        draft[select.name] = select.value;
        if (select.name === 'accountId') {
          draft.manualAccount = true;
          const account = accountById(select.value);
          if (account) draft.currency = account.currency;
          if (draft.autoFill) draft.autoFill = draft.autoFill.category ? { ...draft.autoFill, accountId: '' } : null;
        }
        if (select.name === 'currency') draft.raw = cleanRaw(draft.raw, draft.currency);
        errors[select.name] = '';
        if (select.name !== 'targetAccountId') errors.currency = '';
        ctx.rerender();
      }),
      on(root, 'focusin', '#entry-merchant', () => refreshSuggestions({ open: true })),
      on(root, 'focusout', '#entry-merchant', () => {
        setTimeout(() => {
          const wrap = root.querySelector('#entry-merchant-wrap');
          if (wrap && !wrap.contains(document.activeElement)) {
            suggestOpen = false;
            suggestIndex = -1;
            paintSuggestions();
          }
        }, 120);
      }),
      on(root, 'mousedown', '[data-suggest-index]', event => event.preventDefault()),
      on(root, 'click', '[data-suggest-index]', (event, button) => pickSuggestion(Number(button.dataset.suggestIndex))),
      on(root, 'keydown', '#entry-merchant', event => {
        if (event.isComposing || event.metaKey || event.ctrlKey || !suggestOpen || !suggestItems.length) return;
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          suggestIndex = (suggestIndex + 1) % suggestItems.length;
          paintSuggestions();
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          suggestIndex = (suggestIndex - 1 + suggestItems.length) % suggestItems.length;
          paintSuggestions();
        } else if (event.key === 'Enter' && suggestIndex >= 0) {
          event.preventDefault();
          pickSuggestion(suggestIndex);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          suggestOpen = false;
          suggestIndex = -1;
          paintSuggestions();
        }
      }),
      on(root, 'input', '#entry-merchant', (event, input) => {
        draft.merchant = input.value;
        refreshSuggestions({ open: true });
        applyMerchantSmartDefaults();
      }),
      on(root, 'input', '#entry-tags, #entry-note, #entry-date, #entry-clock, #entry-target-amount, #entry-template-name, #entry-recurring-day', (event, input) => {
        draft[input.name] = input.name === 'targetRaw' ? input.value.replace(/[^\d.]/g, '') : input.value;
      }),
      on(root, 'change', '#entry-date, #entry-clock', (event, input) => {
        draft[input.name] = input.value;
        if (input.name === 'date' && L().validDate(input.value)) {
          draft.recurringDay = String(dateDay(input.value));
          draft.recurringWeekday = String(dateWeekday(input.value));
        }
      }),
      on(root, 'change', '#entry-save-template', (event, input) => {
        draft.saveTemplate = input.checked;
        ctx.rerender();
      }),
      on(root, 'change', '#entry-recurring-cadence', (event, select) => {
        draft.recurringCadence = select.value;
        ctx.rerender();
      }),
      on(root, 'change', '#entry-recurring-weekday', (event, select) => {
        draft.recurringWeekday = select.value;
      }),
      on(root, 'submit', '#entry-form', event => { event.preventDefault(); save(ctx); }),
      on(root, 'click', '[data-action="another"]', () => save(ctx, { another: true })),
    ];

    // Typing digits anywhere outside a field goes to the amount; Ctrl/Cmd+Enter saves from anywhere.
    const onKey = event => {
      if (event.isComposing || event.defaultPrevented || document.querySelector('.qz-scrim')) return;
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        save(ctx);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]')) return;
      const key = event.key === 'Backspace' ? 'del' : event.key;
      if (!/^(?:\d|\.|del)$/.test(key)) return;
      event.preventDefault();
      draft.raw = coffer().keypad(draft.raw, key, draft.currency);
      paintAmount();
    };
    document.addEventListener('keydown', onKey);
    window.addEventListener('pagehide', keepDraft);
    return () => {
      extraOpen = Boolean(options?.open);
      keepDraft();
      window.removeEventListener('pagehide', keepDraft);
      document.removeEventListener('keydown', onKey);
      offs.forEach(off => off());
    };
  },
};
