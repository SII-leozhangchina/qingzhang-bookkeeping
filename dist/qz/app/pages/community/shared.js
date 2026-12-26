// Shared helpers for the community slice (treasury pages). Not a page.
// Data: the community treasury API (../../api-communities.js, localdev only; other
// deployments answer a bare 404 → "unavailable") plus api.orgs for membership,
// invites and account sharing. Amounts arrive in currency units.

import { t, register, formatMoney, formatDate } from '../../../shared/i18n.js';
import { html, icon, avatar, emptyState, tabs, toast, openDialog, setFieldError, formValues, raw } from '../../ui.js';
import { communities } from '../../api-communities.js';
import { store } from '../../store.js';
import { currentUser, sessionConfig } from '../../../shared/session.js';
import { today } from '../../money.js';
import strings from './shared.i18n.js';

register(strings);

export { communities };
export const meId = () => currentUser()?.id || '';
export const money = (value, currency, options) => formatMoney(value, currency, options);
/** Rule limits as the design writes them: whole amounts without decimals ("¥1,000"). */
export const limitMoney = (value, currency) => formatMoney(value, currency, Number.isInteger(Number(value)) ? { decimals: 0 } : {});
export const thisMonth = () => today().slice(0, 7);
export const monthText = month => formatDate(`${month}-01`, 'monthYear');
export const monthName = month => formatDate(`${month}-01`, 'month');

// ---------------------------------------------------------------- loading

/**
 * Load the community detail plus any extra calls in parallel. Never throws:
 * pages show their own states from state.error.
 * extra: { key: () => promise } → state[key]
 */
export async function loadCommunity(orgId, extra = {}) {
  const state = { orgId, detail: null, error: null };
  const pairs = Object.entries(extra);
  try {
    const [detail, ...rest] = await Promise.all([communities.detail(orgId), ...pairs.map(([, load]) => load())]);
    state.detail = detail;
    pairs.forEach(([key], index) => { state[key] = rest[index]; });
  } catch (error) {
    state.error = error;
  }
  return state;
}

/** 404 with no message = this deployment has no community API (cloud). */
export const isUnavailable = error => error?.status === 404 && !error?.serverMessage;

/** Whole-page state for a community that could not be loaded. Retry uses data-action="retry". */
export function problem(error) {
  if (isUnavailable(error)) return emptyState({ title: t('community.unavailableTitle'), text: t('community.unavailableBody'), actionLabel: t('community.backToTogether'), href: '/app/together', iconName: 'heart-handshake' });
  if (error?.status === 403) return emptyState({ title: t('community.notMemberTitle'), text: t('community.notMemberBody'), actionLabel: t('community.backToTogether'), href: '/app/together', iconName: 'lock' });
  if (error?.status === 404) return emptyState({ title: t('community.missingTitle'), text: t('community.missingBody'), actionLabel: t('community.backToTogether'), href: '/app/together', iconName: 'heart-handshake' });
  return html`<div class="hz-empty" role="alert">
    <div class="hz-empty__art" aria-hidden="true">${icon('wifi-off')}</div>
    <p class="hz-empty__title">${t('state.errorTitle')}</p>
    <p class="hz-empty__text">${errorText(error) || t('state.errorBody')}</p>
    <button class="hz-btn hz-btn--secondary" type="button" data-action="retry">${icon('refresh-cw')}${t('action.retry')}</button>
  </div>`;
}

/** Page wrapper for a failed load: a heading plus the state. */
export const problemPage = (title, error) => html`<h1 class="headline" id="qz-page-title" tabindex="-1">${title}</h1>${problem(error)}`;

const ERROR_KEYS = {
  not_member: 'community.err.not_member', treasurer_only: 'community.err.treasurer_only', viewer_readonly: 'community.err.viewer_readonly',
  currency_locked: 'community.err.currency_locked', invalid_rules: 'community.err.invalid_rules', invalid_due_day: 'community.err.invalid_due_day',
  needs_approval: 'community.err.needs_approval', no_voters: 'community.err.no_voters', decided: 'community.err.decided',
  own_request: 'community.err.own_request', treasurers_only: 'community.err.treasurers_only', already_voted: 'community.err.already_voted',
  no_dues: 'community.err.no_dues', invalid_month: 'community.err.invalid_month', not_a_member: 'community.err.not_a_member',
  invalid_amount: 'community.err.invalid_amount', invalid_date: 'community.err.invalid_date', invalid_category: 'community.err.invalid_category',
  invalid_title: 'community.err.invalid_title', already_reversed: 'community.err.already_reversed', is_reversal: 'community.err.is_reversal',
  dues_use_unpay: 'community.err.dues_use_unpay', dues_not_paid: 'community.err.dues_not_paid', entry_missing: 'community.err.entry_missing',
  invalid_name: 'community.err.invalid_name',
};
/** Text for a failed call: the server's stable code when we know it, else the API's own message. */
export function errorText(error) {
  const key = ERROR_KEYS[error?.body?.code];
  return key ? t(key) : (error?.userMessage || t('error.generic'));
}

/** After any change: the inbox badge (votes, dues) must agree with the server. */
export const afterChange = () => store.refreshCommunityInbox();

// ---------------------------------------------------------------- people and roles

const localName = userId => (sessionConfig()?.users || []).find(user => user.id === userId)?.name || '';
const emailName = email => String(email || '').split('@')[0];
export const memberOf = (detail, userId) => (detail?.members || []).find(member => member.userId === userId) || null;
/** A person's name as written (never "You"). */
export function plainName(detail, userId, email = '') {
  const member = memberOf(detail, userId);
  const explicit = String(member?.displayName || '').trim();
  if (explicit) return explicit;
  if (userId && userId === meId()) return store.qz?.profile?.preferredName || store.qz?.profile?.displayName || currentUser()?.name || emailName(currentUser()?.email) || t('community.someone');
  return localName(userId) || emailName(email || member?.email) || t('community.someone');
}
/** Name for lists and chips: "You" for the signed-in person. */
export const nameIn = (detail, userId, email = '') => (userId === meId() ? t('community.you') : plainName(detail, userId, email));
export const personAvatar = (detail, userId, size = 'sm', email = '') => avatar(plainName(detail, userId, email).replace(/[()（）[\]【】]/g, ' ').trim(), { id: userId, size, self: userId === meId() });

const ROLE_KEYS = { treasurer: 'community.role.treasurer', member: 'community.role.member', viewer: 'community.role.viewer' };
const RATE_KEYS = { standard: 'community.rate.standard', student: 'community.rate.student', exempt: 'community.rate.exempt' };
export const roleLabel = role => t(ROLE_KEYS[role] || ROLE_KEYS.member);
export const rateLabel = rate => t(RATE_KEYS[rate] || RATE_KEYS.standard);
export function roleChip(role) {
  if (role === 'treasurer') return html`<span class="hz-status" style="background:var(--community-soft);color:var(--community)">${icon('landmark')}${roleLabel(role)}</span>`;
  return html`<span class="hz-status hz-status--${role === 'viewer' ? 'neutral' : 'info'}">${icon(role === 'viewer' ? 'eye' : 'user')}${roleLabel(role)}</span>`;
}
export const treasurerCount = detail => (detail?.members || []).filter(member => member.role === 'treasurer').length;
export const isTreasurer = detail => detail?.myRole === 'treasurer';
export const canAsk = detail => detail?.myRole === 'treasurer' || detail?.myRole === 'member';

/** Ledger line title. Dues the server records carry "YYYY-MM · email" as the note → "Dues, November · Mei Chen". */
export function entryTitle(entry, detail) {
  const dues = entry.source === 'dues' ? /^(\d{4}-\d{2}) · (.+)$/.exec(String(entry.note || '')) : null;
  if (dues) {
    const member = (detail?.members || []).find(item => String(item.email).toLowerCase() === dues[2].toLowerCase());
    return t('community.duesEntry', { month: monthName(dues[1]), name: plainName(detail, member?.userId, dues[2]) });
  }
  return entry.note || categoryText(entry.category);
}
/** Short date for ledger lines; "Today" as in the design. */
export const entryDay = date => (date === today() ? t('community.today') : formatDate(date, 'short'));

/** System category stored in Chinese for dues income → shown in the reader's language. */
export const categoryText = category => (category === '会费' ? t('community.duesCategory') : category);

// ---------------------------------------------------------------- page chrome

/** Page head as the design: community scope chip, name as the h1, optional actions. */
export function communityHead(detail, { scopeText = '', actions = '' } = {}) {
  const chip = scopeText || t('community.scopeMembers', { count: detail.members.length });
  return html`<div class="hz-pagehead">
    <div class="hz-pagehead__text"><span class="hz-scope hz-scope--community" style="align-self:flex-start">${icon('heart-handshake')}${chip}</span><h1 class="headline" id="qz-page-title" tabindex="-1" style="overflow-wrap:anywhere">${detail.name}</h1></div>
    ${actions ? html`<div class="hz-pagehead__actions">${actions}</div>` : ''}
  </div>`;
}

const TABS = [
  ['overview', '', 'community.tab.overview'],
  ['ledger', '/ledger', 'community.tab.ledger'],
  ['approvals', '/approvals', 'community.tab.approvals'],
  ['members', '/members', 'community.tab.members'],
  ['dues', '/dues', 'community.tab.dues'],
  ['report', '/report', 'community.tab.report'],
  ['settings', '/settings', 'community.tab.settings'],
];
export function communityTabs(detail, active) {
  const base = `/app/community/${encodeURIComponent(detail.id)}`;
  // The design marks waiting approvals with the attention count (hz-count), not the quiet one.
  const pending = detail.summary.pendingCount;
  return html`<div style="overflow-x:auto;margin:0 -4px;padding:0 4px"><nav class="hz-tabs" aria-label="${t('community.tabsLabel')}">${TABS.map(([key, path, label]) => html`<a class="hz-tab${key === active ? ' is-active' : ''}" href="${base + path}" data-link ${key === active ? raw('aria-current="page"') : ''}>${t(label)}${key === 'approvals' && pending ? html`<span class="hz-count" aria-label="${t('community.pendingCount', { count: pending })}">${pending}</span>` : ''}</a>`)}</nav></div>`;
}

// ---------------------------------------------------------------- amounts

/** Number with at most two decimals from what a person typed ("1,200.50", "¥30"); null when invalid. */
export function parseAmount(text) {
  const clean = String(text ?? '').trim().replace(/[\s,，]/g, '').replace(/^[¥$€£]/, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const value = Number(clean);
  return Number.isFinite(value) ? value : null;
}

// ---------------------------------------------------------------- approval rules

export function rulesGrid(settings) {
  const { anyOneUpTo, twoTreasurersUpTo } = settings.rules;
  const c = settings.currency;
  return html`<div style="display:grid;grid-template-columns:auto 1fr;gap:10px 14px;align-items:center;font:400 15px/22px var(--font-sans)">
    <span class="hz-status hz-status--neutral">${t('community.ruleOneTitle', { limit: limitMoney(anyOneUpTo, c) })}</span><span>${t('community.ruleOne')}</span>
    <span class="hz-status" style="background:var(--community-soft);color:var(--community)">${t('community.ruleTwoTitle', { from: limitMoney(anyOneUpTo, c), to: limitMoney(twoTreasurersUpTo, c) })}</span><span>${t('community.ruleTwo')}</span>
    <span class="hz-status hz-status--pending">${t('community.ruleMembersTitle', { limit: limitMoney(twoTreasurersUpTo, c) })}</span><span>${t('community.ruleMembers')}</span>
  </div>`;
}

export function tierHint(settings, value) {
  const { anyOneUpTo, twoTreasurersUpTo } = settings.rules;
  const c = settings.currency;
  if (value === null || value <= anyOneUpTo) return t('community.askTierOne', { limit: limitMoney(anyOneUpTo, c) });
  if (value <= twoTreasurersUpTo) return t('community.askTierTwo', { limit: limitMoney(twoTreasurersUpTo, c) });
  return t('community.askTierMembers', { limit: limitMoney(twoTreasurersUpTo, c) });
}

// ---------------------------------------------------------------- requests and votes

/** The approver chips: each person who can decide, and the asker. */
export function approverChips(request, detail) {
  const voters = request.status === 'waiting'
    ? request.eligible.map(person => ({ userId: person.userId, email: person.email, vote: person.voted }))
    : request.votes.map(vote => ({ userId: vote.userId, email: vote.email, vote: vote.vote }));
  return html`<span class="hz-approvers">
    ${voters.map(person => html`<span class="hz-approver${person.vote === 'approve' ? ' is-done' : person.vote === 'decline' ? ' is-declined' : ''}">${icon(person.vote === 'approve' ? 'check' : person.vote === 'decline' ? 'x' : 'clock')}${nameIn(detail, person.userId, person.email)}</span>`)}
    <span class="hz-approver">${icon('user')}${t('community.askedChip', { name: nameIn(detail, request.requesterId, request.requesterEmail) })}</span>
  </span>`;
}

/** What my vote does, in one or two sentences. */
export function voteEffect(request) {
  if (!request.canVote) return '';
  const count = request.approvals + 1;
  const first = count >= request.needed ? t('community.effectApproves', { count, needed: request.needed }) : t('community.effectCounts', { count, needed: request.needed });
  const second = request.tier === 'members' ? t('community.effectMembersDecline') : t('community.effectTreasurerDecline');
  return `${first} ${second}`;
}

/** Why I can't vote (or that I did). */
export function voteState(request) {
  if (request.myVote === 'approve') return t('community.youApproved');
  if (request.myVote === 'decline') return t('community.youDeclined');
  if (request.requesterId === meId()) return t('community.yourRequest');
  if (!request.canVote && request.tier !== 'members') return t('community.treasurersDecide');
  return '';
}

export const receiptsText = count => (count ? t('community.receipts', { count }) : t('community.noReceipt'));

/** One approval card (design hz-approval). withNote adds the optional note field. */
export function approvalCard(request, detail, { withNote = false, headingClass = 'title-sm' } = {}) {
  const c = request.currency;
  const state = voteState(request);
  return html`<article class="hz-approval" data-request="${request.id}">
    <div class="hz-approval__head"><span style="display:flex;flex-direction:column;gap:2px;min-width:0"><span class="${headingClass}" style="overflow-wrap:anywhere">${request.title}</span><span class="small hz-muted">${t('community.askedBy', { name: plainName(detail, request.requesterId, request.requesterEmail), date: formatDate(String(request.createdAt).slice(0, 10), 'short') })} · ${categoryText(request.category)} · ${receiptsText(request.receipts)}</span>${request.note ? html`<span class="small" style="color:var(--ink);overflow-wrap:anywhere">${request.note}</span>` : ''}</span><span class="hz-amount" style="font-size:20px">${money(request.amount, c)}</span></div>
    ${approverChips(request, detail)}
    <span class="small hz-muted">${t('community.approvalsCount', { approvals: request.approvals, needed: request.needed })} · ${t(`community.tier.${request.tier === 'one' || request.tier === 'two' ? request.tier : 'members'}`)}${request.escalated ? html`. ${t('community.tierEscalated')}` : ''}</span>
    ${request.canVote ? html`
      <span class="small" style="color:var(--ink)">${voteEffect(request)}</span>
      ${withNote ? html`<label class="hz-field"><span class="hz-label">${t('community.noteFor', { name: plainName(detail, request.requesterId, request.requesterEmail) })}</span><input class="hz-input" name="note-${request.id}" maxlength="200" placeholder="${t('community.noteExample')}"></label>` : ''}
      <span style="display:flex;gap:8px;flex-wrap:wrap"><button class="hz-btn hz-btn--primary${withNote ? '' : ' hz-btn--sm'}" type="button" data-action="vote" data-vote="approve" data-id="${request.id}">${icon('check')}${t('action.approve')}</button><button class="hz-btn hz-btn--secondary${withNote ? '' : ' hz-btn--sm'}" type="button" data-action="vote" data-vote="decline" data-id="${request.id}">${t('action.decline')}</button></span>`
      : (state ? html`<span class="hz-status ${request.myVote === 'approve' ? 'hz-status--ok' : 'hz-status--neutral'}" style="align-self:flex-start">${icon(request.myVote === 'approve' ? 'circle-check' : request.myVote === 'decline' ? 'x' : 'clock')}${state}</span>` : '')}
  </article>`;
}

/** Wire vote buttons inside root. onDone() runs after a successful vote. Returns off(). */
export function bindVotes(root, orgId, onDone) {
  const listener = async event => {
    const button = event.target instanceof Element ? event.target.closest('[data-action="vote"]') : null;
    if (!button || !root.contains(button)) return;
    const card = button.closest('[data-request]');
    const buttons = card ? [...card.querySelectorAll('[data-action="vote"]')] : [button];
    buttons.forEach(item => { item.disabled = true; });
    const note = card?.querySelector(`[name="note-${CSS.escape(button.dataset.id)}"]`)?.value || '';
    try {
      const result = await communities.vote(orgId, button.dataset.id, button.dataset.vote, note);
      const outcome = result.outcome;
      toast(outcome === 'approved' ? t('community.toastApproved') : outcome === 'declined' ? t('community.toastDeclined') : t('community.toastVoted', { approvals: result.request.approvals, needed: result.request.needed }));
      afterChange();
      await onDone?.();
    } catch (error) {
      buttons.forEach(item => { item.disabled = false; });
      toast(errorText(error), { kind: 'warn' });
    }
  };
  root.addEventListener('click', listener);
  return () => root.removeEventListener('click', listener);
}

/** Dialog: ask for money (a spending request). categories: existing names for the datalist. */
export function openAskDialog({ detail, categories = [], onCreated }) {
  const settings = detail.settings;
  const listId = `qz-community-cats-${Date.now()}`;
  let saving = false;
  openDialog({
    title: t('community.askTitle'),
    content: html`<form class="qz-form" novalidate style="display:flex;flex-direction:column;gap:14px">
      <label class="hz-field"><span class="hz-label">${t('community.askWhat')}</span><input class="hz-input" name="title" maxlength="80" placeholder="${t('community.askWhatHint')}" autocomplete="off" autofocus></label>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:12px">
        <label class="hz-field"><span class="hz-label">${t('community.askAmount', { currency: settings.currency })}</span><input class="hz-input" name="amount" inputmode="decimal" autocomplete="off"></label>
        <label class="hz-field"><span class="hz-label">${t('community.askCategory')}</span><input class="hz-input" name="category" maxlength="40" list="${listId}" placeholder="${t('community.askCategoryHint')}" autocomplete="off"><datalist id="${listId}">${categories.map(name => html`<option value="${name}"></option>`)}</datalist></label>
      </div>
      <label class="hz-field"><span class="hz-label">${t('community.askNote')}</span><textarea class="hz-textarea" name="note" rows="2" maxlength="200" style="padding:12px 16px"></textarea></label>
      <label class="hz-field"><span class="hz-label">${t('community.askReceipts')}</span><input class="hz-input" name="receipts" type="number" min="0" max="99" step="1" value="0" inputmode="numeric" style="max-width:140px"><span class="hz-hint">${t('community.askReceiptsHint')}</span></label>
      <div class="hz-notice hz-notice--community" data-tier>${icon('vote')}<span>${tierHint(settings, null)}</span></div>
      <p class="hz-error" data-form-error hidden></p>
    </form>`,
    foot: html`<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn hz-btn--primary" type="button" data-confirm>${icon('send')}${t('community.askSend')}</button>`,
    locked: () => saving,
    onMount: (root, close) => {
      const form = root.querySelector('form');
      const confirm = root.querySelector('[data-confirm]');
      const tier = root.querySelector('[data-tier] span');
      form.elements.amount.addEventListener('input', () => { tier.textContent = tierHint(settings, parseAmount(form.elements.amount.value)); });
      const submit = async event => {
        event?.preventDefault();
        if (saving) return;
        const values = formValues(form);
        const amount = parseAmount(values.amount);
        setFieldError(form, 'title', values.title.trim() ? '' : t('community.errorRequired'));
        setFieldError(form, 'amount', amount !== null && amount > 0 ? '' : t('community.errorAmount'));
        setFieldError(form, 'category', values.category.trim() ? '' : t('community.errorRequired'));
        if (!values.title.trim() || !(amount > 0) || !values.category.trim()) return;
        saving = true;
        confirm.disabled = true;
        const formError = root.querySelector('[data-form-error]');
        formError.hidden = true;
        try {
          const result = await communities.createRequest(detail.id, { title: values.title.trim(), amount, category: values.category.trim(), note: values.note.trim(), receipts: Number(values.receipts) || 0 });
          toast(t('community.askSent'));
          afterChange();
          saving = false;
          close();
          await onCreated?.(result.request);
        } catch (error) {
          saving = false;
          confirm.disabled = false;
          formError.textContent = errorText(error);
          formError.hidden = false;
        }
      };
      form.addEventListener('submit', submit);
      confirm.addEventListener('click', submit);
    },
  });
}

/** The money-rules card lines (overview). */
export function rulesLines(settings) {
  const { anyOneUpTo, twoTreasurersUpTo } = settings.rules;
  const c = settings.currency;
  const line = (iconName, text) => html`<span class="small" style="display:flex;gap:10px;align-items:flex-start">${raw(`<span class="hz-i hz-i--${iconName}" aria-hidden="true" style="color:var(--community);flex:none"></span>`)}<span>${text}</span></span>`;
  return [
    line('user-check', t('community.askTierOne', { limit: limitMoney(anyOneUpTo, c) })),
    line('vote', t('community.askTierTwo', { limit: limitMoney(twoTreasurersUpTo, c) })),
    line('users', t('community.askTierMembers', { limit: limitMoney(twoTreasurersUpTo, c) })),
    line('shield-check', t('community.ruleSelf')),
  ];
}
