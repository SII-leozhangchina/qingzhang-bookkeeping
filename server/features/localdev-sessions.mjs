// server/features/localdev-sessions.mjs — /api/localdev/sessions* 路由。
//
// 接收能力：{ sessionsApi, authenticate, mutationOriginGate }。
// sessionsApi 是 createLocaldevSessionsApi 实例（组合根经 localDev.createSessionStore()
// 注入与 tokenFor/verifyToken 同一 store 实例——同一条串行队列）；
// mutationOriginGate 与 ledger POST 同款来源策略能力（localdev 注入
// anyOriginGate——带 Origin 即可，feature 不感知 mode/trustedOrigin）。
//
// 门序纪律（http-app.mjs 文件头，与 report-shares/localdev-auth 同款）：
// 路径块 → originAllowed → 鉴权 → 方法级 Origin 门 → Content-Type →
// readBody（pull 模式，校验链最后才读 body）；405 在门后。POST 端点
// 不携带业务参数（撤销目标在路径里），body 只做大小上限约束、内容忽略。
//
// 非 localdev：createLocaldevSessionNotFoundRoutes 复刻 groups/report-shares
// 的 404 门语义（进入即 404、无响应体，不做任何 Origin/鉴权检查，任何方法
// 一律 404），cloud/local 模式绝不启用会话登记/撤销。
//
// 状态码契约（注释钉死）：
//   GET  /api/localdev/sessions               → 200 {sessions:[…]}；未认证 401；
//                                               缺 Origin/回环校验失败 403。
//   POST /api/localdev/sessions/revoke-others → 200 {revoked:n,sessions:[掩码]}。
//   POST /api/localdev/sessions/:id/revoke    → 200 {revoked:true,sid:掩码,self}；
//                                               他人 sid / 不存在 id → 404
//                                               （与 report-shares 撤销同款：
//                                               不区分「不存在」与「不是你的」，
//                                               不泄露存在性）。
//   任何响应绝不包含完整 token 或完整 sid（列表/撤销一律掩码 sid，规则见
//   services/localdev-sessions.mjs 的 maskSid 注释）。

import { JSON_HEADERS } from '../http-app.mjs';

// POST 端点无业务 body；上限收紧到 1KB（防滥用，坏 JSON/超限统一 400）。
const MAX_SESSION_BODY_BYTES = 1024;

export function createSessionRoutes({ sessionsApi, authenticate, mutationOriginGate, basePath = '/api/localdev/sessions' }) {
  // 已知业务失败（service 抛 {status, message}）→ 响应描述符；这是本 feature
  // 唯一的异常翻译点（与 report-shares feature 的 run 同款）。意外异常交给 dispatch 500。
  const run = async (action, status = 200) => {
    try {
      const payload = await action();
      return { status, headers: JSON_HEADERS, body: payload };
    } catch (error) {
      return { status: error.status || 500, headers: JSON_HEADERS, body: { message: error.message || '服务器内部错误' } };
    }
  };

  // POST 统一的门尾（方法级 Origin 门 → Content-Type 门 → 读 body 并忽略内容）。
  // mutationOriginGate 是工厂注入能力（组合根按模式装配），不在请求值上。
  const postGates = async (ctx) => {
    if (!mutationOriginGate(ctx.origin)) return { status: 403 };
    if (ctx.headers['content-type']?.split(';')[0] !== 'application/json') return { status: 403 };
    try {
      await ctx.readBody(MAX_SESSION_BODY_BYTES);
    } catch {
      // readBody 超限抛错与坏 body 同样统一 400（与 report-shares parseBody 同款）。
      return { status: 400, headers: JSON_HEADERS, body: { message: '请求格式无效。' } };
    }
    return null;
  };

  const apiBlock = async ctx => {
    const { method, pathname, headers } = ctx;
    if (!ctx.originAllowed()) return { status: 403 };
    const verdict = await authenticate({ headers });
    if (!verdict.ok) return { status: verdict.status || 401 };
    const user = verdict.user;

    if (pathname === basePath) {
      if (method === 'GET') return run(() => sessionsApi.listForUser(user));
      return { status: 405, headers: { Allow: 'GET' } };
    }

    if (pathname === basePath + '/revoke-others') {
      if (method !== 'POST') return { status: 405, headers: { Allow: 'POST' } };
      const blocked = await postGates(ctx);
      if (blocked) return blocked;
      return run(() => sessionsApi.revokeOthers(user));
    }

    const parts = pathname.startsWith(basePath + '/') ? pathname.slice(basePath.length + 1).split('/') : [];
    const [id, action] = parts;
    if (id && id !== 'revoke-others' && action === 'revoke' &&
      (parts.length === 2 || (parts.length === 3 && !parts[2]))) {
      if (method !== 'POST') return { status: 405, headers: { Allow: 'POST' } };
      const blocked = await postGates(ctx);
      if (blocked) return blocked;
      return run(() => sessionsApi.revoke(user, id));
    }

    // 门后兜底：未知尾段/空 id → 404 固定文案。
    return { status: 404, headers: JSON_HEADERS, body: { message: '未知的会话接口。' } };
  };

  return [
    { method: '*', pattern: 'prefix:' + basePath, maxBodyBytes: MAX_SESSION_BODY_BYTES, handler: apiBlock },
  ];
}

export const createLocaldevSessionRoutes = createSessionRoutes;

/**
 * 非 localdev 模式的会话路由 404 门：与 createReportShareNotFoundRoutes 同款
 * 语义——进入即 404（无响应体），不做任何 Origin/鉴权检查，所有方法一律 404
 * （不是静态回退、不是 405）。cloud/local 绝不启用会话登记/撤销。
 */
export function createLocaldevSessionNotFoundRoutes() {
  const notFound = async () => ({ status: 404 });
  return [
    { method: '*', pattern: 'prefix:/api/localdev/sessions', handler: notFound },
  ];
}
