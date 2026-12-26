// Split a bill — design: canvas/SplitBill.dc.html (+ M-SplitBill), flow layout.
// What, amount (> 0, 2 decimals), date, who paid, and how to split: evenly between the
// people ticked, by integer shares, or exact amounts that must add up to the bill. The
// preview per person uses QingZhangGroupSettle.sharesOf (the server's own maths) →
// api.groups.addExpense. "Also add my share to my books" commits one expense entry for
// my share to the personal ledger (revision-locked store.commit).
// The design's currency picker and "Scan receipt" are left out: a group has one
// currency and the receipt scanner does not feed group costs.

import { t, register } from '../../../shared/i18n.js';
import { html, icon, raw, notice, segmented, on, setFieldError, toast } from '../../ui.js';
import { api } from '../../api.js';
import { store, commitErrorMessage } from '../../store.js';
import { newId } from '../../model.js';
import { today, accounts, categoryLabel, convert } from '../../money.js';
import {
  loadGroup, refreshGroup, groupProblem, meId, nameIn, personAvatar, activeMembers, money, parseCents, centsText, settleRules, currencyCodes,
} from './_together-shared.js';
import strings from './split-bill.i18n.js';

register(strings);

const DEFAULT_CATEGORY = '其他支出';
const REF_TO_CNY = {
  CNY: 1, HKD: 0.93, TWD: 0.22, JPY: 0.048, KRW: 0.0052, THB: 0.21,
  SGD: 5.38, MYR: 1.62, IDR: 0.00046, USD: 7.20, EUR: 7.80, GBP: 9.10, AUD: 4.70,
};

let form = null;

function defaultFxRate(from, to) {
  if (!from || !to || from === to) return '1';
  const viaBooks = convert(10000, from, to);
  if (viaBooks !== null && viaBooks > 0) {
    return Number((viaBooks / 10000).toFixed(6)).toString();
  }
  const f = REF_TO_CNY[from];
  const target = REF_TO_CNY[to];
  if (f && target) return Number((f / target).toFixed(6)).toString();
  return '1';
}

const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));

function freshForm(detail, editId = '') {
  const ids = activeMembers(detail).map(member => member.userId);
  const me = meId();
  const base = {
    editId: '',
    description: '', amount: '', entryCurrency: detail.currency, fxRate: '1',
    date: today(), payer: ids.includes(me) ? me : ids[0],
    mode: 'even',
    include: Object.fromEntries(ids.map(id => [id, true])),
    shares: Object.fromEntries(ids.map(id => [id, '1'])),
    exact: Object.fromEntries(ids.map(id => [id, ''])),
    addMine: true, category: DEFAULT_CATEGORY, accountId: '',
    error: '', saving: false,
  };
  if (!editId) return base;
  const existing = (detail.expenses || []).find(item => item.id === editId);
  if (!existing) return base;
  base.editId = existing.id;
  base.description = existing.description || '';
  base.amount = Number(existing.amount || 0).toFixed(2);
  base.date = existing.date || today();
  base.payer = ids.includes(existing.paid_by) ? existing.paid_by : base.payer;
  base.mode = existing.split_mode || 'even';
  base.addMine = false;
  if (base.mode === 'even') {
    const chosen = new Set((existing.split?.members || []).map(String));
    base.include = Object.fromEntries(ids.map(id => [id, chosen.size ? chosen.has(id) : true]));
  } else if (base.mode === 'shares') {
    const rawShares = existing.split?.shares || {};
    const vals = Object.values(rawShares).map(v => Math.max(0, Math.round(Number(v) || 0))).filter(v => v > 0);
    const divisor = vals.length ? vals.reduce((acc, v) => gcd(acc, v)) : 1;
    base.include = Object.fromEntries(ids.map(id => [id, Object.prototype.hasOwnProperty.call(rawShares, id) && Number(rawShares[id]) > 0]));
    for (const [id, val] of Object.entries(rawShares)) {
      const n = Math.round(Number(val) || 0);
      if (n > 0) base.shares[id] = String(Math.max(1, Math.round(n / (divisor || 1))));
    }
  } else if (base.mode === 'exact') {
    const rawAmounts = existing.split?.amounts || {};
    base.include = Object.fromEntries(ids.map(id => [id, Object.prototype.hasOwnProperty.call(rawAmounts, id) && Number(rawAmounts[id]) > 0]));
    for (const [id, val] of Object.entries(rawAmounts)) {
      if (Number(val) > 0) base.exact[id] = Number(val).toFixed(2);
    }
  }
  return base;
}

/** Everything the preview and the save need, from the form. */
function compute(detail) {
  const ids = activeMembers(detail).map(member => member.userId);
  const rawCents = parseCents(form.amount);
  const isForeign = form.entryCurrency && form.entryCurrency !== detail.currency;
  const rate = isForeign ? Number(String(form.fxRate || '').trim()) : 1;
  const badRate = isForeign && (!Number.isFinite(rate) || rate <= 0);
  const cents = rawCents === null || rawCents <= 0 || badRate ? null : (isForeign ? Math.max(1, Math.round(rawCents * rate)) : rawCents);
  const chosen = ids.filter(id => form.include[id]);
  const result = { cents, rawCents, isForeign, rate, chosen, split: null, shares: {}, problem: '', diff: 0, assigned: 0, fieldProblems: {} };
  if (form.mode === 'even') result.split = { members: chosen };
  else if (form.mode === 'shares') {
    const shares = {};
    for (const id of chosen) {
      const value = String(form.shares[id] ?? '').trim();
      if (!/^\d+$/.test(value) || Number(value) < 1) result.fieldProblems[`share-${id}`] = t('splitBill.shareInvalid');
      else shares[id] = Number(value);
    }
    result.split = { shares };
  } else {
    const amounts = {};
    for (const id of chosen) {
      const value = String(form.exact[id] ?? '').trim();
      const each = parseCents(value);
      if (value && (each === null || each <= 0)) result.fieldProblems[`exact-${id}`] = t('splitBill.exactInvalid');
      if (each !== null && each > 0) { amounts[id] = centsText(each); result.assigned += each; }
    }
    result.split = { amounts };
  }
  if (rawCents === null || rawCents <= 0) { result.problem = form.amount.trim() ? t('splitBill.amountInvalid') : t('splitBill.amountMissing'); return result; }
  if (badRate) { result.problem = t('splitBill.fxRateInvalid'); return result; }
  if (!chosen.length) { result.problem = t('splitBill.nobody'); return result; }
  if (Object.keys(result.fieldProblems).length) { result.problem = form.mode === 'shares' ? t('splitBill.shareInvalid') : t('splitBill.exactInvalid'); return result; }
  if (form.mode === 'exact') {
    result.diff = cents - result.assigned;
    if (result.diff !== 0) { result.problem = result.diff > 0 ? t('splitBill.stillToShare', { amount: money(result.diff / 100, detail.currency) }) : t('splitBill.tooMuch', { amount: money(-result.diff / 100, detail.currency) }); }
  }
  if (!result.problem) {
    // The server runs the same check; this keeps the button honest before sending.
    if (settleRules().validateSplit({ mode: form.mode, split: result.split }, cents, ids)) result.problem = t('splitBill.splitInvalid');
    else result.shares = settleRules().sharesOf({ mode: form.mode, split: result.split }, cents, ids);
  }
  return result;
}

function personRow(detail, member, calc) {
  const id = member.userId;
  const on = Boolean(form.include[id]);
  const name = nameIn(detail, id);
  const value = calc.shares[id];
  let control = '';
  if (form.mode === 'shares') {
    control = html`<span style="display:flex;align-items:center;gap:4px">
      <button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-action="share-step" data-id="${id}" data-step="-1" aria-label="${t('splitBill.lessFor', { name })}" ${on ? '' : raw('disabled')}>${icon('minus')}</button>
      <input class="hz-input" name="share-${id}" inputmode="numeric" value="${form.shares[id]}" aria-label="${t('splitBill.sharesFor', { name })}" style="width:64px;text-align:center;min-height:40px" ${on ? '' : raw('disabled')}>
      <button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-action="share-step" data-id="${id}" data-step="1" aria-label="${t('splitBill.moreFor', { name })}" ${on ? '' : raw('disabled')}>${icon('plus')}</button>
    </span>`;
  } else if (form.mode === 'exact') {
    control = html`<input class="hz-input" name="exact-${id}" inputmode="decimal" value="${form.exact[id]}" placeholder="0.00" aria-label="${t('splitBill.amountFor', { name })}" style="width:120px;text-align:right;min-height:40px" ${on ? '' : raw('disabled')}>`;
  }
  return html`<div class="qz-field" data-row="${id}" style="display:grid;grid-template-columns:28px 40px minmax(0,1fr) auto;gap:12px;align-items:center;padding:12px 0;border-top:1px solid var(--line);opacity:${on ? '1' : '.5'}">
    <input class="hz-check" type="checkbox" name="include-${id}" ${on ? raw('checked') : ''} aria-label="${t('splitBill.include', { name })}">
    ${personAvatar(detail, id)}
    <span style="display:flex;flex-direction:column;min-width:0"><span class="label" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${name}</span><span class="small hz-muted" data-share="${id}">${on ? (value !== undefined ? money(value / 100, detail.currency) : '—') : t('splitBill.leftOut')}</span></span>
    ${control}
  </div>`;
}

function checkBar(detail, calc) {
  const ok = !calc.problem;
  const text = ok ? t('splitBill.addsUp') : calc.problem;
  const figure = ok ? money(calc.cents / 100, detail.currency) : '';
  return html`<div class="hz-split__total" style="background:${ok ? 'var(--inflow-soft)' : 'var(--warning-soft)'}">${icon(ok ? 'circle-check' : 'triangle-alert')}<span style="flex:1">${text}</span><span class="qz-amount">${figure}</span></div>`;
}

function bookControls(detail, calc) {
  if (form.editId) return '';
  const mine = calc.shares[meId()] || 0;
  const found = (store.viewCategories || []).filter(category => category.flow === 'expense' && !category.hidden);
  const categories = found.length ? found : [{ label: DEFAULT_CATEGORY, flow: 'expense' }];
  if (!categories.some(category => category.label === form.category)) form.category = categories.find(category => category.label === DEFAULT_CATEGORY)?.label || categories[0]?.label || DEFAULT_CATEGORY;
  const list = accounts();
  if (!mine && !calc.problem) return html`<p class="small hz-muted" style="padding-top:8px">${t('splitBill.noShare')}</p>`;
  return html`<div style="display:flex;flex-direction:column;gap:12px;padding-top:4px">
    <label class="hz-switchrow" style="border-top:1px solid var(--line);cursor:pointer"><span class="hz-switchrow__text"><span class="label">${t('splitBill.addMine')}</span><span class="small hz-muted" data-slot="mine-help">${mine ? t('splitBill.addMineHelp', { amount: money(mine / 100, detail.currency) }) : t('splitBill.addMineLater')}</span></span><input class="hz-switch" type="checkbox" role="switch" name="addMine" ${form.addMine ? raw('checked') : ''}></label>
    <div data-slot="book-fields" style="display:${form.addMine ? 'grid' : 'none'};grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:12px">
      <label class="hz-field"><span class="hz-label">${t('splitBill.category')}</span><select class="hz-select" name="category">${categories.map(category => html`<option value="${category.label}" ${category.label === form.category ? raw('selected') : ''}>${categoryLabel(category.label)}</option>`)}</select></label>
      <label class="hz-field"><span class="hz-label">${t('splitBill.account')}</span><select class="hz-select" name="accountId"><option value="">${t('splitBill.noAccount')}</option>${list.map(account => html`<option value="${account.id}" ${account.id === form.accountId ? raw('selected') : ''}>${account.name}</option>`)}</select></label>
    </div>
  </div>`;
}

function peopleCard(detail) {
  const calc = compute(detail);
  const submitLabel = form.saving ? t('splitBill.saving') : (form.editId ? t('splitBill.saveEdit') : t('splitBill.save', { name: detail.name }));
  return html`<h2 class="heading" id="split-who-h" style="padding-bottom:8px">${t('splitBill.whoShares')}</h2>
    <div data-slot="people">${activeMembers(detail).map(member => personRow(detail, member, calc))}</div>
    <div data-slot="check" style="margin-top:8px" aria-live="polite">${checkBar(detail, calc)}</div>
    <div data-slot="book">${bookControls(detail, calc)}</div>
    <div data-slot="error">${form.error ? notice('danger', '', form.error) : ''}</div>
    <button class="hz-btn hz-btn--primary hz-btn--lg hz-btn--block" type="submit" style="margin-top:12px" data-slot="submit" ${calc.problem || form.saving ? raw('disabled') : ''}>${submitLabel}</button>`;
}

// segmented() output is already-escaped markup; only its class is widened to full width.
const blockSegmented = markup => raw(String(markup).replace('class="hz-seg"', 'class="hz-seg hz-seg--block"'));

const HINTS = { even: 'splitBill.hintEven', shares: 'splitBill.hintShares', exact: 'splitBill.hintExact' };

function fxPreviewText(detail, calc) {
  if (!calc.isForeign) return '';
  if (!calc.cents) return '';
  return t('splitBill.fxPreview', { amount: money(calc.cents / 100, detail.currency), to: detail.currency });
}

function formView(detail) {
  const members = activeMembers(detail);
  const codes = currencyCodes();
  if (!codes.includes(detail.currency)) codes.unshift(detail.currency);
  if (form.entryCurrency && !codes.includes(form.entryCurrency)) codes.unshift(form.entryCurrency);
  const isForeign = form.entryCurrency !== detail.currency;
  const calc = compute(detail);
  return html`<form id="split-form" novalidate style="width:100%;max-width:1040px;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(420px,100%),1fr));gap:32px;align-items:start">
    <div style="display:flex;flex-direction:column;gap:20px">
      <label class="hz-field"><span class="hz-label">${t('splitBill.what')}</span><input class="hz-input" name="description" maxlength="80" autocomplete="off" value="${form.description}" placeholder="${t('splitBill.whatPlaceholder')}" required></label>
      <div style="display:grid;grid-template-columns:minmax(0,1.2fr) minmax(96px,.7fr) minmax(0,1fr);gap:12px">
        <label class="hz-field"><span class="hz-label" data-slot="amount-label">${t('splitBill.amount', { currency: form.entryCurrency })}</span><input class="hz-input" name="amount" inputmode="decimal" autocomplete="off" value="${form.amount}" placeholder="0.00" style="font:600 20px/28px var(--font-sans);font-variant-numeric:tabular-nums" required></label>
        <label class="hz-field"><span class="hz-label">${t('splitBill.billCurrency')}</span><select class="hz-select" name="entryCurrency">${codes.map(code => html`<option value="${code}" ${code === form.entryCurrency ? raw('selected') : ''}>${code}</option>`)}</select></label>
        <label class="hz-field"><span class="hz-label">${t('splitBill.date')}</span><input class="hz-input" name="date" type="date" value="${form.date}" required></label>
      </div>
      <div data-slot="fx-box" style="display:${isForeign ? 'flex' : 'none'};flex-direction:column;gap:6px;padding:12px 14px;border-radius:var(--radius-md);background:var(--surface-sunken)">
        <label class="hz-field"><span class="hz-label" data-slot="fx-label">${t('splitBill.fxRate', { from: form.entryCurrency, to: detail.currency })}</span><input class="hz-input" name="fxRate" inputmode="decimal" autocomplete="off" value="${form.fxRate}" style="max-width:200px;font-variant-numeric:tabular-nums"></label>
        <span class="small hz-muted" data-slot="fx-preview">${fxPreviewText(detail, calc)}</span>
      </div>
      <fieldset class="hz-field" style="gap:10px;border:0;padding:0;margin:0"><legend class="hz-label" style="padding:0;margin-bottom:10px">${t('splitBill.whoPaid')}</legend>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${members.map(member => html`<label class="hz-chip${member.userId === form.payer ? ' is-active' : ''}" style="min-height:44px;padding:0 14px 0 6px;cursor:pointer"><input class="hz-visually-hidden" type="radio" name="payer" value="${member.userId}" ${member.userId === form.payer ? raw('checked') : ''}>${personAvatar(detail, member.userId, 'xs')}${nameIn(detail, member.userId)}</label>`)}</div>
      </fieldset>
      <div class="hz-field" style="gap:10px"><span class="hz-label" id="split-mode-label">${t('splitBill.how')}</span>
        ${blockSegmented(segmented('mode', form.mode, [{ value: 'even', label: t('splitBill.modeEven') }, { value: 'shares', label: t('splitBill.modeShares') }, { value: 'exact', label: t('splitBill.modeExact') }], { label: t('splitBill.how') }))}
        <span class="hz-hint" data-slot="hint">${t(HINTS[form.mode])}</span>
      </div>
    </div>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:4px;padding:20px 22px" aria-labelledby="split-who-h" data-slot="card">${peopleCard(detail)}</section>
  </form>`;
}

function header(detail) {
  const close = detail ? `/app/group/${encodeURIComponent(detail.id)}` : '/app/together';
  const headingText = form?.editId ? t('splitBill.editTitle') : t('splitBill.title');
  return html`<header class="hz-flow__top">
    <a href="${close}" class="hz-btn hz-btn--ghost hz-btn--icon" aria-label="${t('action.close')}">${icon('x')}</a>
    <span style="display:flex;flex-direction:column;align-items:center;min-width:0"><h1 class="heading" id="qz-page-title" tabindex="-1" style="margin:0">${headingText}</h1>${detail ? html`<span class="small hz-muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:60vw">${detail.name}</span>` : ''}</span>
    <span style="width:44px" aria-hidden="true"></span>
  </header>`;
}

/** Re-draw only the live preview (keeps focus in the field being typed in). */
function refreshPreview(root, detail) {
  const calc = compute(detail);
  for (const member of activeMembers(detail)) {
    const node = root.querySelector(`[data-share="${CSS.escape(member.userId)}"]`);
    if (node) node.textContent = form.include[member.userId] ? (calc.shares[member.userId] !== undefined ? money(calc.shares[member.userId] / 100, detail.currency) : '—') : t('splitBill.leftOut');
  }
  const fxNode = root.querySelector('[data-slot="fx-preview"]');
  if (fxNode) fxNode.textContent = fxPreviewText(detail, calc);
  root.querySelector('[data-slot="check"]').innerHTML = String(checkBar(detail, calc));
  const submit = root.querySelector('[data-slot="submit"]');
  submit.disabled = Boolean(calc.problem) || form.saving;
  const help = root.querySelector('[data-slot="mine-help"]');
  const mine = calc.shares[meId()] || 0;
  if (help) help.textContent = mine ? t('splitBill.addMineHelp', { amount: money(mine / 100, detail.currency) }) : t('splitBill.addMineLater');
  return calc;
}
function redrawCard(root, detail) {
  root.querySelector('[data-slot="card"]').innerHTML = String(peopleCard(detail));
}

async function save(root, ctx, state) {
  const detail = state.detail;
  const formEl = root.querySelector('#split-form');
  let description = form.description.trim();
  let bad = false;
  if (!description || description.length > 80) { setFieldError(formEl, 'description', t('splitBill.whatInvalid')); bad = true; } else setFieldError(formEl, 'description', '');
  const calc = compute(detail);
  if (calc.rawCents === null || calc.rawCents <= 0) { setFieldError(formEl, 'amount', t('splitBill.amountInvalid')); bad = true; } else setFieldError(formEl, 'amount', '');
  if (calc.isForeign && (!Number.isFinite(calc.rate) || calc.rate <= 0)) { setFieldError(formEl, 'fxRate', t('splitBill.fxRateInvalid')); bad = true; } else if (formEl.elements.fxRate) setFieldError(formEl, 'fxRate', '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) { setFieldError(formEl, 'date', t('splitBill.dateInvalid')); bad = true; } else setFieldError(formEl, 'date', '');
  if (bad || calc.problem) { formEl.querySelector('[aria-invalid="true"]')?.focus(); return; }
  if (calc.isForeign && !description.includes(form.entryCurrency)) {
    const tag = ` (${form.entryCurrency} ${Number((calc.rawCents / 100).toFixed(2))})`;
    if (description.length + tag.length <= 80) description += tag;
  }
  form.saving = true;
  form.error = '';
  redrawCard(root, detail);
  const payload = {
    paid_by: form.payer, description, amount: centsText(calc.cents), date: form.date, split_mode: form.mode, split: calc.split,
  };
  try {
    if (form.editId) await api.groups.updateExpense(detail.id, form.editId, payload);
    else await api.groups.addExpense(detail.id, payload);
  } catch (error) {
    form.saving = false;
    form.error = error?.userMessage || t('error.generic');
    redrawCard(root, detail);
    return;
  }
  const mine = calc.shares[meId()] || 0;
  if (!form.editId && form.addMine && mine > 0) {
    const account = accounts().find(item => item.id === form.accountId);
    const now = new Date();
    const clock = [now.getHours(), now.getMinutes(), now.getSeconds()].map(part => String(part).padStart(2, '0')).join(':');
    const result = await store.commit(draft => {
      draft.transactions.push({
        id: newId('txn'), date: form.date, time: `${form.date} ${clock}`, amount: -(mine / 100), flow: 'expense', currency: detail.currency,
        merchant: description, category: form.category, account: account?.name || '', accountId: account?.id || '',
        targetAccount: '', targetAccountId: '', tags: [`group:${detail.name}`], note: t('splitBill.bookNote', { name: detail.name }),
        source: '手动', confirmed: true,
      });
    });
    if (!result.ok) toast(t('splitBill.bookFailed', { message: commitErrorMessage(result.error) }), { kind: 'warn', duration: 9000 });
    else toast(t('splitBill.savedBoth'));
  } else {
    toast(form.editId ? t('splitBill.updated') : t('splitBill.saved'));
  }
  form = null;
  await refreshGroup(state);
  ctx.navigate(`/app/group/${encodeURIComponent(detail.id)}`);
}

export default {
  title: () => (form?.editId ? t('splitBill.editTitle') : t('splitBill.title')),
  async load(ctx) {
    const state = await loadGroup(ctx.params.id);
    const editId = ctx.query?.get('edit') || '';
    state.editId = editId;
    form = state.detail ? freshForm(state.detail, editId) : null;
    return state;
  },
  render(ctx, state) {
    const detail = state?.detail;
    if (!detail) return html`${header(null)}<main class="hz-flow__body">${groupProblem(state?.error)}</main>`;
    if (!form) form = freshForm(detail, state.editId || ctx.query?.get('edit') || '');
    return html`${header(detail)}<main class="hz-flow__body">${formView(detail)}</main>`;
  },
  mount(root, ctx, state) {
    const detail = state?.detail;
    const offs = [on(root, 'click', '[data-action="retry-group"]', async () => { await refreshGroup(state); if (state.detail) form = freshForm(state.detail, state.editId); ctx.rerender(); })];
    if (detail) {
      offs.push(
        on(root, 'input', 'input', (event, input) => {
          const name = input.name;
          if (name === 'description') form.description = input.value;
          else if (name === 'amount') { form.amount = input.value; setFieldError(input.form, 'amount', ''); refreshPreview(root, detail); }
          else if (name === 'fxRate') { form.fxRate = input.value; setFieldError(input.form, 'fxRate', ''); refreshPreview(root, detail); }
          else if (name === 'date') form.date = input.value;
          else if (name.startsWith('share-')) { form.shares[name.slice(6)] = input.value; refreshPreview(root, detail); }
          else if (name.startsWith('exact-')) { form.exact[name.slice(6)] = input.value; refreshPreview(root, detail); }
        }),
        on(root, 'change', 'input, select', (event, input) => {
          const name = input.name;
          if (name === 'date') form.date = input.value;
          else if (name === 'entryCurrency') {
            form.entryCurrency = input.value;
            form.fxRate = defaultFxRate(form.entryCurrency, detail.currency);
            const amountLabel = root.querySelector('[data-slot="amount-label"]');
            if (amountLabel) amountLabel.textContent = t('splitBill.amount', { currency: form.entryCurrency });
            const fxBox = root.querySelector('[data-slot="fx-box"]');
            if (fxBox) fxBox.style.display = form.entryCurrency !== detail.currency ? 'flex' : 'none';
            const fxLabel = root.querySelector('[data-slot="fx-label"]');
            if (fxLabel) fxLabel.textContent = t('splitBill.fxRate', { from: form.entryCurrency, to: detail.currency });
            const fxInput = root.querySelector('input[name="fxRate"]');
            if (fxInput) fxInput.value = form.fxRate;
            refreshPreview(root, detail);
          } else if (name === 'payer') {
            form.payer = input.value;
            root.querySelectorAll('input[name="payer"]').forEach(radio => radio.closest('.hz-chip')?.classList.toggle('is-active', radio.checked));
          } else if (name === 'mode') {
            form.mode = input.value;
            root.querySelector('[data-slot="hint"]').textContent = t(HINTS[form.mode]);
            redrawCard(root, detail);
          } else if (name.startsWith('include-')) {
            form.include[name.slice(8)] = input.checked;
            redrawCard(root, detail);
            root.querySelector(`[name="${CSS.escape(name)}"]`)?.focus();
          } else if (name === 'addMine') {
            form.addMine = input.checked;
            const bookFields = root.querySelector('[data-slot="book-fields"]');
            if (bookFields) bookFields.style.display = form.addMine ? 'grid' : 'none';
          } else if (name === 'category') form.category = input.value;
          else if (name === 'accountId') form.accountId = input.value;
        }),
        on(root, 'click', '[data-action="share-step"]', (event, button) => {
          const id = button.dataset.id;
          const next = Math.max(1, (Number(form.shares[id]) || 0) + Number(button.dataset.step));
          form.shares[id] = String(next);
          const input = root.querySelector(`[name="share-${CSS.escape(id)}"]`);
          if (input) input.value = String(next);
          refreshPreview(root, detail);
        }),
        on(root, 'submit', '#split-form', event => { event.preventDefault(); if (!form.saving) save(root, ctx, state); }),
      );
    }
    return () => offs.forEach(off => off());
  },
  live: false,
};
