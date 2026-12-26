// server/features/report-shares.mjs — /api/report-shares* 与公开 /r/<token> 路由。
//
// 接收能力：{ reportSharesApi, authenticate, mutationOriginGate }。
// reportSharesApi 是 createReportSharesApi 实例（localdev 文件存储由组合根
// 构造）；mutationOriginGate 与 ledger POST 同款来源策略能力（localdev 注入
// anyOriginGate——带 Origin 即可，feature 不感知 mode/trustedOrigin）。
//
// 门序纪律（http-app.mjs 文件头）：路径块 → originAllowed → 鉴权 → 方法级
// Origin 门 → Content-Type → readBody（pull 模式，校验链最后才读 body）；
// 405 在门后。公开 GET /r/<token> 是分享语义：**无鉴权、无 Origin 门**
// （localdev 只绑回环，天然仅本机可达）；它是注册路由，先于静态回退，
// 不受静态 405 门干扰。
//
// 到期判定用服务端时钟权威：路由层向 publicView 传真实 Date.now()；
// service 层接受显式 now（测试用伪造时钟断言 7 天边界）。
//
// cloud 注入 PostgreSQL 适配器，公开页到期以数据库时钟为准。legacy local 使用 404 门。

import { JSON_HEADERS } from '../http-app.mjs';

const MAX_SHARE_BODY_BYTES = 64 * 1024;

export function createReportShareRoutes({ reportSharesApi, authenticate, mutationOriginGate, logAccess }) {
  // 已知业务失败（service 抛 {status, message}）→ 响应描述符；这是本 feature
  // 唯一的异常翻译点（与 groups feature 的 run 同款）。意外异常交给 dispatch 500。
  const run = async (action, status = 200) => {
    try {
      const payload = await action();
      return { status, headers: JSON_HEADERS, body: payload };
    } catch (error) {
      return { status: error.status || 500, headers: JSON_HEADERS, body: { message: error.message || '服务器内部错误' } };
    }
  };

  const parseBody = async readBody => {
    try { return JSON.parse((await readBody(MAX_SHARE_BODY_BYTES)).toString('utf8')); }
    catch {
      // readBody 超限抛的错误同样落进这里（与 groups/orgs 的 parseBody 同款
      // 写法）：超限与坏 JSON 统一 400『请求格式无效。』。
      throw { status: 400, message: '请求格式无效。' };
    }
  };

  // /api/report-shares 路径块：集合级 GET/POST + /<token> DELETE。
  const apiBlock = async ctx => {
    const { method, pathname, origin, headers, readBody } = ctx;
    if (!ctx.originAllowed()) return { status: 403 };
    const verdict = await authenticate({ headers });
    if (!verdict.ok) return { status: verdict.status || 401 };
    const user = verdict.user;

    if (pathname === '/api/report-shares') {
      if (method === 'GET') return run(() => reportSharesApi.listShares(user));
      if (method === 'POST') {
        // 来源策略门（与 ledger POST 同款：localdev 带 Origin 即可）→ 403。
        if (!mutationOriginGate(origin)) return { status: 403 };
        if (headers['content-type']?.split(';')[0] !== 'application/json') return { status: 403 };
        return run(async () => {
          const body = await parseBody(readBody);
          return reportSharesApi.createShare(user, body);
        }, 201);
      }
      // 门后块尾 405（集合级只支持 GET/POST；405 绝不先于门）。
      return { status: 405, headers: { Allow: 'GET, POST' } };
    }

    // /api/report-shares/<token>：固定下标切片（split('/')[3]），仅 DELETE。
    const parts = pathname.split('/');
    const token = parts[3] || '';
    if (token && (parts[4] || '') === '') {
      if (method === 'DELETE') {
        if (!mutationOriginGate(origin)) return { status: 403 };
        return run(() => reportSharesApi.revokeShare(user, token));
      }
      return { status: 405, headers: { Allow: 'DELETE' } };
    }
    // 门后兜底：多余段/空 token（连续斜杠）→ 404 固定文案。
    return { status: 404, headers: JSON_HEADERS, body: { message: '未知的分享接口。' } };
  };

  // 公开分享页路径块：GET/HEAD 渲染汇总页；其余方法门后 405。无鉴权/Origin 门。
  const publicBlock = async ctx => {
    const { method, pathname } = ctx;
    const parts = pathname.split('/');
    const token = parts[2] || '';
    if (!token || (parts[3] || '') !== '') {
      return { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, body: '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>链接不存在</title></head><body><p>链接不存在 · This share link does not exist.</p></body></html>' };
    }
    if (method !== 'GET' && method !== 'HEAD') return { status: 405, headers: { Allow: 'GET, HEAD' } };
    // 服务端时钟权威：真实 Date.now() 在这里注入。
    const descriptor = await reportSharesApi.publicView(token, Date.now());
    // Privacy 访问日志（B 卡）：仅「成功 GET 返回内容」记一条 report-open
    // （匿名 actor=null）。HEAD、410、404 不记。logAccess 由组合根注入
    // （缺省不记）；owner 经 reportSharesApi.shareOwner(token) 查询，日志
    // 只写 owner_id/actor=null/kind/ref=share id，绝不泄他人数据。
    // best-effort：日志失败绝不影响公开页响应。
    if (method === 'GET' && descriptor.status === 200 && typeof logAccess === 'function') {
      try {
        const ownerId = typeof reportSharesApi.shareOwner === 'function' ? await reportSharesApi.shareOwner(token) : null;
        if (ownerId) await logAccess({ ownerId, actorId: null, kind: 'report-open', refId: null, detail: { shareToken: token } });
      } catch (error) {
        console.error('[report-shares] 访问日志写入失败（不影响公开页）：', error?.message || error);
      }
    }
    if (method === 'HEAD') return { ...descriptor, body: undefined };
    return descriptor;
  };

  return [
    { method: '*', pattern: 'prefix:/api/report-shares', maxBodyBytes: MAX_SHARE_BODY_BYTES, handler: apiBlock },
    { method: '*', pattern: 'prefix:/r/', handler: publicBlock },
  ];
}

// Legacy local has no report-share storage or public share pages.
export function createReportShareNotFoundRoutes() {
  const notFound = async () => ({ status: 404 });
  return [
    { method: '*', pattern: 'prefix:/api/report-shares', handler: notFound },
    { method: '*', pattern: 'prefix:/r/', handler: notFound },
  ];
}