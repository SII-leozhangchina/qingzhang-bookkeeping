import { currencyDigits, formatDate, formatDateTime, formatMoney, register, t } from '../../../shared/i18n.js';
import { currentUser } from '../../../shared/session.js';
import {
  ageInYears, addJunior, decideRequest, FamilyError, FAMILY_RULES, goalList, juniorById, juniorCurrency,
  juniorList, juniorRules, MAX_CASH, MAX_JUNIORS, requestList, setAllowance, setJuniorRule, WEEKDAYS,
} from '../../../lib/family.js';
import { homeCurrency, preferredName } from '../../money.js';
import { commitErrorMessage, store } from '../../store.js';
import { amount, avatar, emptyState, html, icon, notice, on, openDialog, pageHead, raw, status, toast, toggle } from '../../ui.js';
import { settingsTabs } from '../settings/tabs.js';
import { loadYouCss } from './_you-shared.js';
import strings from './family.i18n.js';

register(strings);

export const familyPath = '/app/settings/family';
const text = (key, values) => t('family.' + key, values);
const chosen = active => active ? raw('selected') : '';
const disabled = off => off ? raw('disabled') : '';

export function weekdayName(day) {
  return formatDate('2026-11-' + (15 + Number(day)), 'weekdayShort');
}

export function familyAmountField(label, currency, value = '') {
  return html`<label class="hz-field"><span class="hz-label">${label}</span>
    <input class="hz-input" type="number" name="amount" value="${value}" step="${1 / 10 ** currencyDigits(currency)}" min="0" max="${MAX_CASH}" inputmode="decimal" required>
  </label>`;
}

export function currentJunior(id) {
  return juniorById(store.qz.family, id);
}

export function mutateJunior(id, mutate) {
  return draft => {
    const child = juniorById(draft.qz.family, id);
    if (!child) throw new FamilyError('missing');
    mutate(child);
  };
}

function failed(result) {
  return result.error instanceof FamilyError
    ? text('error.' + result.error.code)
    : commitErrorMessage(result.error) || t('error.saveFailed');
}

/** Shared guardian-preview form, kept open when validation or revision locking fails. */
export function familyForm(ctx, { title, content, mutate, done = text('saved') }) {
  let saving = false;
  openDialog({
    title,
    content: html`<form class="qz-form" novalidate>${content}<p class="hz-error" data-family-error role="alert" hidden></p></form>`,
    foot: html`<button type="button" class="hz-btn hz-btn--secondary" data-dialog-close>${t('action.cancel')}</button>
      <button type="button" class="hz-btn hz-btn--primary" data-family-save>${t('action.save')}</button>`,
    locked: () => saving,
    onMount(dialog, close) {
      const form = dialog.querySelector('form');
      const errorBox = dialog.querySelector('[data-family-error]');
      const button = dialog.querySelector('[data-family-save]');
      const submit = async event => {
        event.preventDefault();
        if (saving) return;
        saving = true;
        button.disabled = true;
        form.setAttribute('aria-busy', 'true');
        errorBox.hidden = true;
        const data = new FormData(form);
        const result = await store.commit(draft => mutate(draft, data));
        if (!result.ok) {
          saving = false;
          button.disabled = false;
          form.removeAttribute('aria-busy');
          errorBox.textContent = failed(result);
          errorBox.hidden = false;
          return;
        }
        close(true);
        toast(done);
        ctx.rerender();
      };
      form.addEventListener('submit', submit);
      button.addEventListener('click', submit);
      form.addEventListener('click', event => {
        const preset = event.target.closest('[data-family-amount]');
        if (preset) form.elements.amount.value = preset.dataset.familyAmount;
      });
    },
  });
}

export async function saveFamilyAction(ctx, control, mutate) {
  if (store.busy || control.disabled) return false;
  control.disabled = true;
  const result = await store.commit(mutate);
  control.disabled = false;
  if (result.ok) {
    toast(text('saved'));
    ctx.rerender();
  } else toast(failed(result), { kind: 'warn' });
  return result.ok;
}

function openAdd(ctx) {
  const year = new Date().getFullYear();
  familyForm(ctx, {
    title: text('add'),
    content: html`<label class="hz-field"><span class="hz-label">${text('name')}</span><input class="hz-input" name="name" autocomplete="off" maxlength="40" required></label>
      <label class="hz-field"><span class="hz-label">${text('birthYear')}</span><input class="hz-input" type="number" name="birthYear" inputmode="numeric" min="${year - 17}" max="${year}" required></label>`,
    mutate: (draft, data) => addJunior(draft.qz.family, { ...Object.fromEntries(data), currency: homeCurrency() }),
  });
}

function openSchedule(ctx, child) {
  const currency = juniorCurrency(child);
  const pocket = child.pocketMoney || {};
  familyForm(ctx, {
    title: text('editSchedule'),
    content: html`${familyAmountField(text('scheduleAmount', { currency }), currency, pocket.amount || 0)}
      <label class="hz-field"><span class="hz-label">${text('weekday')}</span><select class="hz-select" name="weekday">${WEEKDAYS.map(day => html`<option value="${day}" ${chosen(day === (pocket.weekday ?? 6))}>${weekdayName(day)}</option>`)}</select></label>
      ${toggle('active', pocket.active, text('scheduleActive'), text('scheduleHint'), { first: true })}`,
    mutate: (draft, data) => mutateJunior(child.id, junior => setAllowance(junior, {
      amount: data.get('amount'), weekday: data.get('weekday'), active: data.has('active'),
    }))(draft),
  });
}

function goalProgress(goal, currency) {
  const remaining = Math.max(0, goal.target - goal.saved);
  const percent = Math.max(0, Math.min(100, (goal.saved / goal.target || 0) * 100));
  return html`<div style="display:flex;flex-direction:column;gap:8px">
    <span style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><span class="label" style="display:flex;gap:8px;align-items:center">${icon('piggy-bank')}${goal.name}</span><span class="small hz-muted">${text('goalProgress', { saved: formatMoney(goal.saved, currency), target: formatMoney(goal.target, currency) })}</span></span>
    <span class="hz-progress" aria-hidden="true"><span style="width:${percent}%;background:var(--inflow)"></span></span>
    <span class="small hz-muted">${remaining ? text('toGo', { amount: formatMoney(remaining, currency) }) : text('goalReached')}</span>
  </div>`;
}

function childCard(child) {
  const currency = juniorCurrency(child);
  const goals = goalList(child);
  const pocket = child.pocketMoney || {};
  const age = ageInYears(child.birthYear);
  const name = Number.isInteger(age) && age >= 0 ? text('accountAge', { name: child.name, age }) : child.name;
  const presets = [30, 50, 70, 100];
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:20px" aria-label="${name}">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap">
      <div class="hz-person" style="gap:14px;min-width:0">
        ${avatar(child.name, { id: child.id, size: 'lg' })}
        <span style="min-width:0;overflow-wrap:anywhere"><h2 class="title-sm">${name}</h2><span class="hz-person__sub">${child.createdAt ? text('accountSince', { date: formatDate(child.createdAt, 'monthYear') }) : text('account')}</span></span>
      </div>
      <a class="hz-btn hz-btn--secondary" href="${familyPath + '/' + encodeURIComponent(child.id)}">${icon('eye')}${text('preview', { name: child.name })}</a>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:12px">
      <div class="hz-card hz-card--sunken" style="padding:16px;display:grid;gap:3px">
        <span class="small hz-muted">${text('spend')}</span><span class="title-sm">${amount(child.balance, currency, { sign: false })}</span><span class="small hz-muted">${text('cashBook')}</span>
      </div>
      <div class="hz-card hz-card--sunken" style="padding:16px;display:grid;gap:3px">
        <span class="small hz-muted">${text('pocket')}</span><span class="title-sm">${pocket.active ? text('weekly', { amount: formatMoney(pocket.amount, currency) }) : text('inactive')}</span>
        <span class="small hz-muted">${pocket.active ? text('onDay', { day: weekdayName(pocket.weekday) }) : text('scheduleHint')}</span>
      </div>
    </div>
    <div style="display:grid;gap:10px">
      <h3 class="label">${text('goal')}</h3>
      ${goals.length ? goals.map(goal => goalProgress(goal, currency)) : html`<p class="small hz-muted">${text('noGoals')}</p>`}
    </div>
    <div class="hz-field">
      <span class="hz-label">${text('weeklyAmount')}</span>
      <div class="hz-seg" role="group" aria-label="${text('weeklyAmount')}" style="flex-wrap:wrap;align-self:flex-start">
        ${presets.map(value => html`<button type="button" class="hz-seg__item${pocket.active && pocket.amount === value ? ' is-active' : ''}" aria-pressed="${pocket.active && pocket.amount === value}" data-family-action="preset" data-child="${child.id}" data-value="${value}" style="min-height:44px">${formatMoney(value, currency, { decimals: 0 })}</button>`)}
      </div>
      <button type="button" class="hz-btn hz-btn--secondary" data-family-action="schedule" data-child="${child.id}" style="align-self:flex-start">${icon('calendar-days')}${text('editSchedule')}</button>
    </div>
  </section>`;
}

export function requestLine(request, currency) {
  const reason = request.kind === 'withdraw' ? text('requestWithdrawal', { name: request.reason }) : request.reason;
  return text('requestCash', { amount: formatMoney(request.amount, currency), reason });
}

export function requestStatus(request, currency) {
  if (request.status === 'approved') return status('ok', text('requestApproved', { amount: formatMoney(request.approvedAmount ?? request.amount, currency) }), 'circle-check');
  if (request.status === 'declined') return status('neutral', t('status.declined'), 'circle-x');
  return status('pending', t('status.waiting'), 'clock');
}

function pendingActions(request, child) {
  const currency = juniorCurrency(child);
  const unit = 10 ** currencyDigits(currency);
  const half = Math.floor(Math.round(Number(request.amount) * unit) / 2) / unit;
  const actions = [
    ['full', 'primary', text('requestFull', { amount: formatMoney(request.amount, currency) })],
    ['half', 'secondary', text('requestHalf', { amount: formatMoney(half, currency) })],
    ['decline', 'ghost', text('requestNo')],
  ];
  return html`<div style="display:flex;gap:8px;flex-wrap:wrap">
    ${actions.map(([value, style, label]) => html`<button type="button" class="hz-btn hz-btn--${style}" data-family-action="decide" data-child="${child.id}" data-request="${request.id}" data-value="${value}" ${disabled(value === 'half' && half === 0)}>${label}</button>`)}
  </div>`;
}

function requestsCard(child) {
  const currency = juniorCurrency(child);
  const requests = requestList(child);
  const recent = [...requests.filter(request => request.status === 'waiting'), ...requests.filter(request => request.status !== 'waiting').slice(-5).reverse()];
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:12px">
    <h3 class="heading">${text('requests', { name: child.name })}</h3>
    ${recent.length ? recent.map(request => html`<div class="hz-agentcard" style="background:var(--surface-tint)">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="label" style="overflow-wrap:anywhere">${requestLine(request, currency)}</span><span class="small hz-muted">${formatDateTime(request.at)}</span>
      </div>
      ${requestStatus(request, currency)}
      ${request.status === 'waiting' ? pendingActions(request, child) : ''}
    </div>`) : html`<p class="small hz-muted">${text('noRequests')}</p>`}
  </section>`;
}

function rulesCard(child) {
  const rules = juniorRules(child);
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:4px">
    <h3 class="heading">${text('rules', { name: child.name })}</h3>
    <div data-child-rules="${child.id}">${Object.keys(FAMILY_RULES).map(key => toggle(key, rules[key], text(key), text(key + 'Text')))}</div>
    <span class="small hz-muted" style="border-top:1px solid var(--line);padding-top:12px;display:flex;gap:8px">${icon('lock')}${text('boundary')}</span>
  </section>`;
}

function guardians(juniors) {
  const user = currentUser();
  const name = preferredName(user) || user?.email;
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:12px">
    <h2 class="heading">${text('guardians')}</h2>
    <span class="hz-person">${avatar(name)}<span style="display:flex;flex-direction:column;overflow-wrap:anywhere"><span class="hz-person__name">${name}</span><span class="hz-person__sub">${text('guardianRole')}</span></span></span>
    <p class="small hz-muted">${text('guardianOnly')}</p>
  </section>
  <section class="hz-card hz-card--sunken" style="display:flex;flex-direction:column;gap:8px">
    <h2 class="heading">${text('another')}</h2>
    <p class="small hz-muted">${text('slots', { used: juniors.length, total: MAX_JUNIORS })}</p>
    <button type="button" data-family-action="add" class="hz-btn hz-btn--secondary" style="align-self:flex-start" ${disabled(juniors.length >= MAX_JUNIORS)}>${icon('plus')}${text('add')}</button>
  </section>`;
}

export default {
  live: false,
  title: () => text('title'),
  load: loadYouCss,
  render() {
    const juniors = juniorList(store.qz.family);
    return html`${pageHead({ title: t('settingsTabs.title'), subtitle: text('subtitle') })}
      ${settingsTabs('family')}
      ${notice('info', t('sandbox.badge'), text('sandbox'), 'shield-check')}
      ${juniors.length ? html`<div class="hz-pair">
        <div style="display:grid;gap:16px;min-width:0">${juniors.map(child => html`${childCard(child)}${requestsCard(child)}`)}</div>
        <div style="display:grid;gap:16px;min-width:0">${juniors.map(rulesCard)}${guardians(juniors)}</div>
      </div>` : emptyState({ title: text('emptyTitle'), text: text('emptyBody'), actionLabel: text('add'), action: 'junior-add', iconName: 'users' })}`;
  },
  mount(root, ctx) {
    const offClick = on(root, 'click', '[data-family-action], [data-action="junior-add"]', (event, button) => {
      const { familyAction, child: childId, value, request } = button.dataset;
      if (!familyAction || familyAction === 'add') { openAdd(ctx); return; }
      const child = currentJunior(childId);
      if (!child) return;
      if (familyAction === 'schedule') openSchedule(ctx, child);
      if (familyAction === 'preset') saveFamilyAction(ctx, button, mutateJunior(childId, junior => setAllowance(junior, { amount: value, weekday: junior.pocketMoney?.weekday ?? 6, active: true })));
      if (familyAction === 'decide') saveFamilyAction(ctx, button, mutateJunior(childId, junior => decideRequest(junior, request, value)));
    });
    const offChange = on(root, 'change', '[data-child-rules] input', async (event, input) => {
      const { childRules } = input.closest('[data-child-rules]').dataset;
      const wanted = input.checked;
      const saved = await saveFamilyAction(ctx, input, mutateJunior(childRules, child => setJuniorRule(child, input.name, wanted)));
      if (!saved) input.checked = Boolean(juniorRules(currentJunior(childRules) || {})[input.name]);
    });
    return () => { offClick(); offChange(); };
  },
};
