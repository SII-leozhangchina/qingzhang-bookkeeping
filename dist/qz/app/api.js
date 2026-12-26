// dist/qz/app/api.js — every server call the app makes goes through request().
// Errors become ApiError with a stable `code` the UI translates; the server's own
// message (Chinese, from the existing services) is kept as `serverMessage`.

import { authHeaders, sessionExpired } from '../shared/session.js';
import { t } from '../shared/i18n.js';

export class ApiError extends Error {
  constructor(status, code, serverMessage = '', body = null) {
    super(serverMessage || code);
    this.status = status;
    this.code = code;
    this.serverMessage = serverMessage;
    this.body = body;
  }
  /** Text safe to show a person, in their language. */
  get userMessage() {
    if (this.code === 'network') return t('error.network');
    if (this.code === 'conflict') return t('error.conflict');
    if (this.code === 'expired') return t('error.expired');
    if (this.code === 'busy') return t('error.busy');
    if (this.code === 'notReady') return t('error.generic');
    return translateServerMessage(this.serverMessage) || t('error.generic');
  }
}

// Server services answer in Chinese. Known messages map to keys (server.i18n.js);
// in Chinese the server text is already right; unknown English → generic.
let serverMessages = {};
export function registerServerMessages(map) { serverMessages = { ...serverMessages, ...map }; }
function translateServerMessage(message) {
  if (!message) return '';
  const key = serverMessages[message];
  if (key) return t(key);
  return document.documentElement.lang.startsWith('zh') ? message : '';
}

let acceptsLedgerGzip = false;
const MIN_GZIP_BYTES = 64 * 1024;

export async function encodeLedger(json) {
  if (!acceptsLedgerGzip || json.length * 3 < MIN_GZIP_BYTES || !globalThis.CompressionStream) return json;
  try {
    const source = new Blob([json]);
    if (source.size < MIN_GZIP_BYTES) return json;
    const stream = source.stream().pipeThrough(new CompressionStream('gzip'));
    const zipped = await new Response(stream).blob();
    return zipped.size < source.size ? zipped : json;
  } catch {
    // Only fall back before sending. A failed POST might already have committed.
    return json;
  }
}

export async function request(path, { method = 'GET', body, auth = true, signal } = {}) {
  // Internet connectivity does not determine whether the Mac's loopback service is reachable.
  const headers = auth ? { ...(await authHeaders()) } : {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const ledgerRead = path === '/api/ledger' && method === 'GET';
  if (ledgerRead) acceptsLedgerGzip = false;
  let response, text;
  try {
    let payload = body === undefined ? undefined : JSON.stringify(body);
    if (path === '/api/ledger' && method === 'POST' && payload) {
      payload = await encodeLedger(payload);
      if (typeof payload !== 'string') headers['Content-Encoding'] = 'gzip';
    }
    response = await fetch(path, { method, headers, body: payload, cache: 'no-store', credentials: 'same-origin', signal });
    text = await response.text();
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new ApiError(0, 'network');
  }
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch { data = null; } }
  if (ledgerRead && response.ok && Number.isInteger(data?.revision)) {
    acceptsLedgerGzip = response.headers.get('Accept-Encoding')?.trim().toLowerCase() === 'gzip';
  }
  if (response.ok) return data;
  const message = data?.message || '';
  if (response.status === 401) { sessionExpired(); throw new ApiError(401, 'expired', message, data); }
  if (response.status === 409) throw new ApiError(409, 'conflict', message, data);
  if (response.status === 404) throw new ApiError(404, 'notFound', message, data);
  if (response.status === 403) throw new ApiError(403, 'forbidden', message, data);
  if (response.status === 400) throw new ApiError(400, 'invalid', message, data);
  throw new ApiError(response.status, 'server', message, data);
}

const post = (path, body = {}) => request(path, { method: 'POST', body });
const id = value => encodeURIComponent(value);

export const api = {
  request,
  ledger: {
    /** → { ledger | null, revision } */
    get: () => request('/api/ledger'),
    /** → { revision } (409 conflict when expectedRevision is stale) */
    save: (ledger, expectedRevision) => post('/api/ledger', { ledger: { ...ledger, format: 'qingzhang-backup', version: 2 }, expectedRevision }),
  },
  // Together (split bills). Cloud answers 404 when QINGZHANG_CLOUD_GROUPS is off → "unavailable" state.
  groups: {
    list: () => request('/api/groups'),
    create: ({ name, kind, currency, virtualMembers }) => post('/api/groups', virtualMembers?.length ? { name, kind, currency, virtualMembers } : { name, kind, currency }),
    detail: groupId => request(`/api/groups/${id(groupId)}`),
    addExpense: (groupId, expense) => post(`/api/groups/${id(groupId)}/expenses`, expense),
    updateExpense: (groupId, expenseId, expense) => post(`/api/groups/${id(groupId)}/expenses/${id(expenseId)}`, expense),
    deleteExpense: (groupId, expenseId) => request(`/api/groups/${id(groupId)}/expenses/${id(expenseId)}`, { method: 'DELETE' }),
    settle: (groupId, { from, to, amount }) => post(`/api/groups/${id(groupId)}/settle`, { from, to, amount }),
    invite: (groupId, email) => post(`/api/groups/${id(groupId)}/invite`, { email }),
    addVirtualMember: (groupId, name) => post(`/api/groups/${id(groupId)}/virtual-members`, { name }),
    claimMember: (groupId, virtualUserId) => post(`/api/groups/${id(groupId)}/claim-member`, { virtualUserId }),
    updateMemberName: (groupId, userId, name) => post(`/api/groups/${id(groupId)}/member-name`, { userId, name }),
    transferAdmin: (groupId, userId) => post(`/api/groups/${id(groupId)}/transfer-admin`, { userId }),
    updateSettings: (groupId, settings) => post(`/api/groups/${id(groupId)}/settings`, settings),
    join: (groupId, code, claimUserId = '') => post(`/api/groups/${id(groupId)}/join`, claimUserId ? { code, claimUserId } : { code }),
    joinWithCode: (code, claimUserId = '') => post('/api/groups/join-with-code', claimUserId ? { code, claimUserId } : { code }),
    previewCode: code => post('/api/groups/preview-code', { code }),
    decline: groupId => post(`/api/groups/${id(groupId)}/decline`),
    leave: groupId => post(`/api/groups/${id(groupId)}/leave`),
    removeMember: (groupId, userId) => post(`/api/groups/${id(groupId)}/remove-member`, { userId }),
  },
  // Communities = organizations (members, invite codes, account sharing).
  orgs: {
    list: () => request('/api/organizations'),
    create: name => post('/api/organizations', { name }),
    detail: orgId => request(`/api/organizations/${id(orgId)}`),
    visible: orgId => request(`/api/organizations/${id(orgId)}/visible`),
    preview: (orgId, accountId) => request(`/api/organizations/${id(orgId)}/preview?account=${id(accountId)}`),
    invite: (orgId, email) => post(`/api/organizations/${id(orgId)}/invite`, { email }),
    join: (orgId, code) => post(`/api/organizations/${id(orgId)}/join`, { code }),
    joinWithCode: code => post('/api/organizations/join-with-code', { code }),
    decline: orgId => post(`/api/organizations/${id(orgId)}/decline`),
    leave: orgId => post(`/api/organizations/${id(orgId)}/leave`),
    removeMember: (orgId, userId) => post(`/api/organizations/${id(orgId)}/remove-member`, { userId }),
    /** sharing: { account_id, detail_visibility: none|all|filtered, balance_visibility: none|visible, filter_mode: existing|rolling, filter_json } */
    saveSharing: (orgId, sharing) => post(`/api/organizations/${id(orgId)}/sharings`, sharing),
    unshare: (orgId, accountId) => post(`/api/organizations/${id(orgId)}/unshare`, { accountId }),
  },
  // Community treasury (approvals, dues, entries, settings, public page) lives in
  // ./api-communities.js, owned by the communities slice.
};
