// Shared helpers for the Together slice (groups and split bills). Not a page.
// Groups live on the server (api.groups, localdev only; cloud answers 404 with no
// body → "unavailable"). Money maths uses window.QingZhangGroupSettle
// (dist/shared/group-settle.cjs) in integer cents, like the server.

import { t, register, formatMoney, intlLocale } from '../../../shared/i18n.js';
import { html, icon, avatar, emptyState, notice } from '../../ui.js';
import { api } from '../../api.js';
import { store } from '../../store.js';
import { currentUser, sessionConfig } from '../../../shared/session.js';
import { homeCurrency } from '../../money.js';
import strings from './_together-shared.i18n.js';

register(strings);

export const settleRules = () => window.QingZhangGroupSettle;

// ---------------------------------------------------------------- kinds

export const KINDS = Object.freeze([
  { value: 'trip', icon: 'plane', key: 'together.kind.trip', long: 'together.kindLong.trip' },
  { value: 'home', icon: 'house', key: 'together.kind.home', long: 'together.kindLong.home' },
  { value: 'event', icon: 'party-popper', key: 'together.kind.event', long: 'together.kindLong.event' },
  { value: 'gift', icon: 'gift', key: 'together.kind.gift', long: 'together.kindLong.gift' },
  { value: 'other', icon: 'users', key: 'together.kind.other', long: 'together.kindLong.other' },
]);
const kindOf = kind => KINDS.find(item => item.value === kind) || KINDS[KINDS.length - 1];
export const kindLabel = kind => t(kindOf(kind).key);
export const kindLongLabel = kind => t(kindOf(kind).long);
export const kindIcon = kind => kindOf(kind).icon;

// ---------------------------------------------------------------- currencies

/** Currency choices: the home currency first, then popular outbound travel currencies and fx table codes. */
export function currencyCodes() {
  const codes = [homeCurrency(), ...Object.keys(store.qz?.fx?.rates || {}), 'CNY', 'HKD', 'JPY', 'KRW', 'THB', 'SGD', 'MYR', 'IDR', 'TWD', 'USD', 'EUR', 'GBP', 'AUD'];
  return [...new Set(codes.filter(code => /^[A-Z]{3}$/.test(code)))];
}
/** "CNY, Chinese yuan" in the reader's language (Intl), or the code alone. */
export function currencyName(code) {
  try {
    const name = new Intl.DisplayNames([intlLocale()], { type: 'currency' }).of(code);
    return name && name !== code ? t('together.currencyOption', { code, name }) : code;
  } catch { return code; }
}

// ---------------------------------------------------------------- people

export const meId = () => currentUser()?.id || '';
export const meEmail = () => String(currentUser()?.email || '').toLowerCase();

function knownName(userId) {
  const users = sessionConfig()?.users || [];
  return users.find(user => user.id === userId)?.name || '';
}
const emailName = email => String(email || '').split('@')[0];

export const memberOf = (detail, userId) => (detail?.members || []).find(member => member.userId === userId) || null;
export const isVirtualMember = (detail, userId) => Boolean(memberOf(detail, userId)?.isVirtual);

/** A person's name as written (never "You"): group displayName, profile name, localdev name, or email local part. */
export function plainName(userId, email = '', displayName = '') {
  const explicit = String(displayName || '').trim();
  if (explicit) return explicit;
  if (userId && userId === meId()) {
    return store.qz?.profile?.preferredName || store.qz?.profile?.displayName || currentUser()?.name || emailName(currentUser()?.email) || t('together.someone');
  }
  return knownName(userId) || emailName(email) || t('together.someone');
}

/** Name for lists: "You" for the signed-in person. */
export const nameIn = (detail, userId) => {
  if (userId === meId()) return t('together.you');
  const member = memberOf(detail, userId);
  return plainName(userId, member?.email, member?.displayName);
};
/** Name inside a sentence, never "You". */
export const sentenceName = (detail, userId) => {
  const member = memberOf(detail, userId);
  return plainName(userId, member?.email, member?.displayName);
};

// Brackets and other punctuation are dropped so "dave (dev)" reads DD, not D(.
export const personAvatar = (detail, userId, size = '') => avatar(sentenceName(detail, userId).replace(/[()（）[\]【】]/g, ' ').trim(), { id: userId, size, self: userId === meId() });

export const activeMembers = detail => (detail?.members || []).filter(member => member.status === 'active');
export const isAdmin = detail => detail?.myRole === 'admin';
export const myNet = detail => Number(detail?.net?.[meId()]) || 0;
export const isSettled = value => Math.abs(Number(value) || 0) < 0.005;

const ARCHIVE_KEY = 'qz:archived-groups';
function localArchiveMap() {
  try { return JSON.parse(localStorage.getItem(ARCHIVE_KEY) || '{}') || {}; }
  catch { return {}; }
}
export function isGroupArchived(group) {
  if (!group) return false;
  if (typeof group.archived === 'boolean' && group.archived) return true;
  const local = localArchiveMap();
  return Boolean(local[group.id]);
}
export function setLocalGroupArchived(groupId, archived) {
  try {
    const map = localArchiveMap();
    if (archived) map[groupId] = true;
    else delete map[groupId];
    localStorage.setItem(ARCHIVE_KEY, JSON.stringify(map));
  } catch { /* ignore storage restrictions */ }
}

// ---------------------------------------------------------------- amounts

export const money = (value, currency, options) => formatMoney(value, currency, options);
/** Integer cents from what a person typed ("12", "12.5", "1,200.50"); null when invalid. */
export function parseCents(text) {
  const clean = String(text ?? '').trim().replace(/[\s,，]/g, '').replace(/^[¥$€£]/, '');
  if (!clean) return null;
  return settleRules().toCents(clean);
}
/** Cents → the "12.30" string the groups API expects. */
export const centsText = cents => (Math.round(Number(cents) || 0) / 100).toFixed(2);

/** My share (cents) of one expense from the detail payload. */
export function shareCentsOf(expense, userId) {
  const cents = Math.round(Number(expense.amount) * 100);
  const split = expense.split || {};
  if (expense.split_mode === 'even') {
    const ids = (split.members || []).map(String);
    return settleRules().sharesOf({ mode: 'even', split: { members: ids } }, cents, ids)[userId] || 0;
  }
  // shares and exact: the server already returns each person's amount.
  const table = expense.split_mode === 'shares' ? split.shares : split.amounts;
  const value = table?.[userId];
  if (value === undefined) return 0;
  return expense.split_mode === 'shares' ? Math.round(Number(value) || 0) : Math.round(Number(value) * 100);
}

// ---------------------------------------------------------------- loading

/** 404 with no message = this deployment has no groups API (cloud). */
export const isUnavailable = error => error?.status === 404 && !error?.serverMessage;

/** load() for group pages: never throws, so pages can show their own states. */
export async function loadGroup(groupId) {
  const state = { groupId, detail: null, error: null };
  try { state.detail = await api.groups.detail(groupId); }
  catch (error) { state.error = error; }
  return state;
}

/** Fetch the group again into the same state object (no skeleton flash). */
export async function refreshGroup(state) {
  try { state.detail = await api.groups.detail(state.groupId); state.error = null; }
  catch (error) { state.error = error; }
  store.refreshGroups();
  return state;
}

export const unavailableNotice = () => notice('info', t('together.unavailableTitle'), t('together.unavailableBody'));

/** Whole-page state for a group that could not be loaded. */
export function groupProblem(error) {
  if (isUnavailable(error)) {
    return emptyState({ title: t('together.unavailableTitle'), text: t('together.unavailableBody'), actionLabel: t('together.backToTogether'), href: '/app/together', iconName: 'users' });
  }
  if (error?.status === 403) {
    return emptyState({ title: t('together.notMemberTitle'), text: t('together.notMemberBody'), actionLabel: t('together.backToTogether'), href: '/app/together', iconName: 'lock' });
  }
  if (error?.status === 404) {
    return emptyState({ title: t('together.missingTitle'), text: t('together.missingBody'), actionLabel: t('together.backToTogether'), href: '/app/together', iconName: 'users' });
  }
  return html`<div class="hz-empty" role="alert">
    <div class="hz-empty__art" aria-hidden="true">${icon('wifi-off')}</div>
    <p class="hz-empty__title">${t('state.errorTitle')}</p>
    <p class="hz-empty__text">${error?.userMessage || t('state.errorBody')}</p>
    <button class="hz-btn hz-btn--secondary" type="button" data-action="retry-group">${icon('refresh-cw')}${t('action.retry')}</button>
  </div>`;
}

/** Back link to the group page. */
export const backToGroup = detail => html`<a class="hz-back" href="/app/group/${encodeURIComponent(detail.id)}">${icon('arrow-left')}${detail.name}</a>`;

/** Link someone can open to join with the code (handled by /app/together/join). */
export const joinLink = (groupId, code) => `${window.location.origin}/app/together/join?group=${encodeURIComponent(groupId)}&code=${encodeURIComponent(code)}`;

// ---------------------------------------------------------------- pay links

/** base64url of the UTF-8 JSON payload (shared with the public /pay page). */
export function encodePayload(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Today + days as YYYY-MM-DD (calendar days, UTC maths on the date string). */
export function addDays(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Share text through the device share sheet, or copy it. Resolves 'shared' | 'copied' | 'failed'. */
export async function shareOrCopy({ title, text, url }) {
  if (navigator.share) {
    try { await navigator.share({ title, text, url }); return 'shared'; }
    catch (error) { if (error?.name === 'AbortError') return 'cancelled'; }
  }
  try { await navigator.clipboard.writeText(url ? `${text}\n${url}` : text); return 'copied'; }
  catch { return 'failed'; }
}
