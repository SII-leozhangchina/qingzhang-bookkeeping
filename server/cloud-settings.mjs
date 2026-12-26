import { Buffer } from 'node:buffer';
import { supabaseServiceHeaders } from '../server-auth.mjs';
import { createProfileRoutes } from './features/profiles.mjs';
import { createChildProfileRoutes } from './features/child-profiles.mjs';
import { createBillingInvoiceRoutes } from './features/billing-invoice.mjs';
import { createSessionRoutes } from './features/localdev-sessions.mjs';
import { createProfilesApi } from './services/profiles.mjs';
import { createChildProfilesApi } from './services/child-profiles.mjs';
import { createBillingInvoiceApi } from './services/billing-invoice.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fail = (status, message) => Object.assign(new Error(message), { status });
const unavailable = () => fail(503, '云端设置服务暂不可用。');

function restClient({ supabaseUrl, serviceKey, fetchImpl = globalThis.fetch }) {
  return async (path, method = 'GET', body, allowConflict = false) => {
    if (!supabaseUrl || !serviceKey) throw unavailable();
    try {
      const response = await fetchImpl(supabaseUrl.replace(/\/$/, '') + '/rest/v1/' + path, {
        method,
        headers: { ...supabaseServiceHeaders(serviceKey),
          'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (allowConflict && response.status === 409 && (await response.json()).code === '23505') return [];
      if (!response.ok) throw unavailable();
      return await response.json();
    } catch { throw unavailable(); }
  };
}

// Each domain service receives only its caller's document. CAS is re-evaluated
// against the latest version after a race, including business revision checks.
function settingsStore(rest, owner, kind) {
  if (!uuid.test(owner)) throw fail(401, '登录状态无效。');
  const table = 'settings_documents';
  const where = '?user_id=eq.' + owner + '&kind=eq.' + kind;
  const read = async () => {
    const [row] = await rest(table + where + '&select=payload,version');
    return row;
  };
  return {
    async list() {
      const row = await read();
      // Incomplete profiles use the default display name until their first edit.
      // Transactions still need the original document and version for updates.
      if (kind === 'profile' && row && !Object.hasOwn(row.payload ?? {}, 'displayName')) return [];
      return row ? [row.payload] : [];
    },
    async transact(change) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const row = await read();
        const records = row ? [row.payload] : [];
        const next = change(records);
        if (!next) return records;
        const payload = next[0];
        const result = row
          ? await rest(table + where + '&version=eq.' + row.version, 'PATCH', { payload, version: row.version + 1 })
          : await rest(table, 'POST', { user_id: owner, kind, payload, version: 1 }, true);
        if (result.length === 1) return next;
      }
      throw fail(409, '数据已被其他会话更新，请重试。');
    },
  };
}

function scopedService(rest, kind, factory) {
  const methods = Object.keys(factory({ store: null }));
  return Object.fromEntries(methods.map(name => [name, (user, ...args) => {
    const store = settingsStore(rest, user?.userId, kind);
    return factory({ store })[name](user, ...args);
  }]));
}

// Invoke only after validating the exact bearer JWT and loading the live user.
export function createCloudSessionGuard(options) {
  const rest = restClient(options);
  return async ({ headers, user }) => {
    let sessionId;
    try {
      const token = headers.authorization.replace(/^Bearer\s+/, '');
      const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
      if (claims.sub !== user.userId || !uuid.test(claims.session_id)) return { ok: false, status: 401 };
      sessionId = claims.session_id;
    } catch { return { ok: false, status: 401 }; }
    try {
      const active = await rest('rpc/settings_session_active', 'POST', { owner_id: user.userId, session_id: sessionId });
      return active === true ? { ok: true, user: { ...user, sessionId } } : { ok: false, status: 401 };
    } catch { return { ok: false, status: 503 }; }
  };
}

export function createCloudSettingsRoutes(options) {
  const { authenticate, mutationOriginGate } = options;
  const rest = restClient(options);
  const gates = { authenticate, mutationOriginGate };
  const sessionAction = async (user, action, target = null) => {
    if (!uuid.test(user?.sessionId)) throw fail(401, '登录状态无效。');
    const result = await rest('rpc/settings_sessions', 'POST', {
      owner_id: user.userId, current_sid: user.sessionId, operation: action, target_sid: target,
    });
    if (result === null) throw fail(401, '登录状态无效。');
    if (action === 'revoke' && !result.revoked) throw fail(404, '未找到该会话。');
    return result;
  };
  const sessionsApi = {
    listForUser: user => sessionAction(user, 'list'),
    revokeOthers: user => sessionAction(user, 'others'),
    revoke(user, id) {
      if (!uuid.test(id)) throw fail(404, '未找到该会话。');
      return sessionAction(user, 'revoke', id);
    },
  };
  return [
    ...createProfileRoutes({ ...gates, profilesApi: scopedService(rest, 'profile', createProfilesApi) }),
    ...createChildProfileRoutes({ ...gates, childProfilesApi: scopedService(rest, 'kids', createChildProfilesApi) }),
    ...createBillingInvoiceRoutes({ ...gates, billingInvoiceApi: scopedService(rest, 'invoice', createBillingInvoiceApi) }),
    ...createSessionRoutes({ ...gates, sessionsApi, basePath: '/api/settings/sessions' }),
  ];
}
