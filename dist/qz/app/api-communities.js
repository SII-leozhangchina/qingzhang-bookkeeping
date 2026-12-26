// dist/qz/app/api-communities.js — the community treasury client (communities slice).
// Server: server/features/communities.mjs (localdev only; other deployments answer a
// bare 404, which pages show as "unavailable"). Amounts are in currency units.
// Errors are ApiError (api.js); the server body also carries a stable `code`
// (error.body.code) that pages map to their own translated text.

import { request } from './api.js';

const post = (path, body = {}) => request(path, { method: 'POST', body });
const id = value => encodeURIComponent(value);
const base = orgId => `/api/communities/${id(orgId)}`;

export const communities = {
  /** → { items: [{ communityId, communityName, kind:'vote'|'dues', requestId?, title, amount, currency, at }] } */
  inbox: () => request('/api/communities/inbox'),
  /** → { id, name, myRole, isAdmin, settings, summary, members } */
  detail: orgId => request(base(orgId)),
  /** Treasurers. Any subset of { currency, description, rules:{anyOneUpTo, twoTreasurersUpTo}, dues:{amount, studentAmount, dueDay}, roles, rates, public:{enabled}, openingBalance } → detail */
  saveSettings: (orgId, settings) => post(`${base(orgId)}/settings`, settings),
  /** → { currency, treasury, openingBalance, entries } */
  entries: orgId => request(`${base(orgId)}/entries`),
  /** Treasurers: { date, amount, flow:'income'|'expense', category, note, receipts } → { entry } */
  addEntry: (orgId, entry) => post(`${base(orgId)}/entries`, entry),
  /** Treasurers: red-ink reversal of a non-dues entry → { entry } */
  reverseEntry: (orgId, entryId, reason = '') => post(`${base(orgId)}/entries/${id(entryId)}/reverse`, { reason }),
  /** Update own nickname, or (treasurers) any member's nickname in this community. */
  updateMemberName: (orgId, { userId, name } = {}) => post(`${base(orgId)}/member-name`, { userId, name }),
  /** → { currency, rules, myRole, requests } */
  requests: orgId => request(`${base(orgId)}/requests`),
  /** Members and treasurers: { title, amount, category, note, receipts } → { request } */
  createRequest: (orgId, body) => post(`${base(orgId)}/requests`, body),
  /** { vote:'approve'|'decline', note } → { outcome, request } */
  vote: (orgId, requestId, vote, note = '') => post(`${base(orgId)}/requests/${id(requestId)}/vote`, { vote, note }),
  /** month 'YYYY-MM' (default: this month) → per-member status */
  dues: (orgId, month = '') => request(`${base(orgId)}/dues${month ? `?month=${id(month)}` : ''}`),
  /** Mark my own dues paid, or (treasurers) record a member's payment. Idempotent per member and month. */
  payDues: (orgId, { userId, month } = {}) => post(`${base(orgId)}/dues/pay`, { userId, month }),
  /** Treasurers: undo a misrecorded dues payment for a member and month. */
  unpayDues: (orgId, { userId, month } = {}) => post(`${base(orgId)}/dues/unpay`, { userId, month }),
  /** year 'YYYY' (default: this year) → totals by month and category */
  report: (orgId, year = '') => request(`${base(orgId)}/report${year ? `?year=${id(year)}` : ''}`),
  /** Signed out: only when the public page is on. */
  publicPage: (orgId, year = '') => request(`/api/public/communities/${id(orgId)}${year ? `?year=${id(year)}` : ''}`, { auth: false }),
};
