// server/features/communities.mjs — /api/communities/* and /api/public/communities/*.
//
// Receives capabilities: { communitiesApi, authenticate, mutationOriginGate }.
// Registered by the composition root ONLY in localdev; every other mode gets
// createCommunityNotFoundRoutes() (bare 404, no Origin/auth gates), like groups.
//
// Gate order for the signed-in block (all methods): originAllowed 403 → authenticate
// 401 → path/method dispatch. Mutations (POST) also need the mutation Origin gate
// (403) before the body is read. Body limit 256 KB; a bad or oversized body is 400
// {message:'请求格式无效。'} as in the organization/group blocks. Unknown paths or
// methods after the gates → 404 {message:'未知的社区接口。'}.
//
// Paths are matched by exact segments (no empty segments, no extra segments):
//   GET  /api/communities/inbox
//   GET  /api/communities/:orgId
//   POST /api/communities/:orgId/settings
//   GET  /api/communities/:orgId/entries        POST same
//   GET  /api/communities/:orgId/requests       POST same
//   POST /api/communities/:orgId/requests/:id/vote
//   GET  /api/communities/:orgId/dues?month=YYYY-MM
//   POST /api/communities/:orgId/dues/pay
//   GET  /api/communities/:orgId/report?year=YYYY
// Public (no sign-in, GET/HEAD only, 405 otherwise):
//   GET  /api/public/communities/:orgId[?year=YYYY]

import { JSON_HEADERS } from '../http-app.mjs';

const MAX_BODY = 256 * 1024;
const NOT_FOUND = { status: 404, headers: JSON_HEADERS, body: { message: '未知的社区接口。' } };

const segmentsAfter = (pathname, prefix) => {
  if (pathname === prefix) return [];
  if (!pathname.startsWith(prefix + '/')) return null;
  const parts = pathname.slice(prefix.length + 1).split('/');
  return parts.some(part => part === '') ? null : parts;
};

export function createCommunityRoutes({ communitiesApi, authenticate, mutationOriginGate }) {
  const run = async action => {
    try {
      const payload = await action();
      return { status: 200, headers: JSON_HEADERS, body: payload };
    } catch (error) {
      if (error && Number.isInteger(error.status) && typeof error.message === 'string') {
        return { status: error.status, headers: JSON_HEADERS, body: { message: error.message, ...(error.code ? { code: error.code } : {}) } };
      }
      // Unexpected failure: log server-side, never echo internals.
      console.error('[communities] unexpected error:', error);
      return { status: 500, headers: JSON_HEADERS, body: { message: '服务器内部错误' } };
    }
  };

  const parseBody = async readBody => {
    try {
      const parsed = JSON.parse((await readBody(MAX_BODY)).toString('utf8') || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape');
      return parsed;
    } catch {
      throw { status: 400, message: '请求格式无效。' };
    }
  };

  const communityBlock = async ctx => {
    if (!ctx.originAllowed()) {
      console.warn(`[communities] blocked ${ctx.method} ${ctx.pathname}: origin ${JSON.stringify(ctx.origin || null)} not allowed`);
      return { status: 403 };
    }
    const verdict = await authenticate({ headers: ctx.headers });
    if (!verdict.ok) return { status: verdict.status || 401 };
    const user = verdict.user;
    const { method, pathname, origin, query, readBody } = ctx;
    const segments = segmentsAfter(pathname, '/api/communities');
    if (!segments || !segments.length) return NOT_FOUND;
    const api = communitiesApi;

    if (segments.length === 1 && segments[0] === 'inbox') {
      return method === 'GET' ? run(() => api.inbox(user)) : NOT_FOUND;
    }
    const [orgId, tail = '', subId = '', subTail = ''] = segments;

    if (method === 'GET') {
      if (segments.length === 1) return run(() => api.detail(user, orgId));
      if (segments.length === 2 && tail === 'entries') return run(() => api.listEntries(user, orgId));
      if (segments.length === 2 && tail === 'requests') return run(() => api.listRequests(user, orgId));
      if (segments.length === 2 && tail === 'dues') return run(() => api.duesFor(user, orgId, query.get('month') || ''));
      if (segments.length === 2 && tail === 'report') return run(() => api.report(user, orgId, query.get('year') || ''));
      return NOT_FOUND;
    }
    if (method === 'POST') {
      const action = segments.length === 2 && tail === 'settings' ? (body => api.saveSettings(user, orgId, body))
        : segments.length === 2 && tail === 'member-name' ? (body => api.updateMemberName(user, orgId, body))
          : segments.length === 2 && tail === 'entries' ? (body => api.addEntry(user, orgId, body))
            : segments.length === 4 && tail === 'entries' && subTail === 'reverse' ? (body => api.reverseEntry(user, orgId, subId, body))
              : segments.length === 2 && tail === 'requests' ? (body => api.createRequest(user, orgId, body))
                : segments.length === 4 && tail === 'requests' && subTail === 'vote' ? (body => api.vote(user, orgId, subId, body))
                  : segments.length === 3 && tail === 'dues' && subId === 'pay' ? (body => api.payDues(user, orgId, body))
                    : segments.length === 3 && tail === 'dues' && subId === 'unpay' ? (body => api.unpayDues(user, orgId, body))
                      : null;
      if (!action) return NOT_FOUND;
      if (!mutationOriginGate(origin)) {
        console.warn(`[communities] blocked POST ${pathname}: origin ${JSON.stringify(origin || null)} failed mutation gate`);
        return { status: 403 };
      }
      return run(async () => action(await parseBody(readBody)));
    }
    return NOT_FOUND;
  };

  const publicBlock = async ctx => {
    if (!ctx.originAllowed()) return { status: 403 };
    const segments = segmentsAfter(ctx.pathname, '/api/public/communities');
    if (!segments || segments.length !== 1) return NOT_FOUND;
    if (ctx.method !== 'GET' && ctx.method !== 'HEAD') return { status: 405, headers: { ...JSON_HEADERS, Allow: 'GET, HEAD' }, body: { message: '公开页面只支持读取。' } };
    const result = await run(() => communitiesApi.publicPage(segments[0], ctx.query.get('year') || ''));
    return ctx.method === 'HEAD' ? { status: result.status, headers: result.headers } : result;
  };

  return [
    { method: '*', pattern: 'prefix:/api/public/communities', maxBodyBytes: 0, handler: publicBlock },
    { method: '*', pattern: 'prefix:/api/communities', maxBodyBytes: MAX_BODY, handler: communityBlock },
  ];
}

/**
 * Cloud / legacy local: there is no community schema yet, so both prefixes answer a
 * bare 404 for every method (no body, no gates) — the same shape as the groups block.
 * The app treats a bodyless 404 as "unavailable".
 */
export function createCommunityNotFoundRoutes() {
  const notFound = async () => ({ status: 404 });
  return [
    { method: '*', pattern: 'prefix:/api/public/communities', handler: notFound },
    { method: '*', pattern: 'prefix:/api/communities', handler: notFound },
  ];
}
