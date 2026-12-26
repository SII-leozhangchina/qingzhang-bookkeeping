// server/features/privacy.mjs — /api/privacy/* 单一路径块（A 卡 + B 视图分发）。
//
// 接收能力：{ privacyApi, viewsApi?, authenticate, mutationOriginGate }。
// privacyApi 是 createPrivacyApi 实例（cloud RPC / localdev 文件存储由组合根
// 注入）；viewsApi 是 B 的 createPrivacyViewsApi 实例（overview/viewOf/
// activity 只读视图）。mutationOriginGate 与 ledger POST 同款来源策略能力
//（cloud exactOriginGate，localdev anyOriginGate——feature 不感知 mode）。
//
// 路由冲突裁定（协调者方案 1）：http-app dispatch 首个路径匹配即分发，两个
// 'prefix:/api/privacy' 块会互相遮蔽——组合根只注册本块；B 的三个只读路径
//（GET /api/privacy/overview、/api/privacy/activity、/api/privacy/view/:userId）
// 在本块开头分发到 viewsApi。B 的 createPrivacyViewRoutes 保留供其独立测试。
//
// 门序纪律（http-app.mjs 文件头）：路径块 → originAllowed → 鉴权 → 方法级
// Origin 门 → Content-Type → readBody（pull 模式，校验链最后才读 body）；
// 405 在门后。GET 一律不消费（预览/视图也是 GET，只算不写）。
//
// 错误体（协调者裁定）：平铺 {code?, message}（中文文案），不嵌套 error
// 对象——与仓库 {message} 惯例对齐，同时携带契约 code（NO_RELATION /
// PENDING_EXISTS / GRANT_INACTIVE / ALREADY_CONSUMED / REVISION_CONFLICT…）。

import { JSON_HEADERS } from '../http-app.mjs';

const MAX_PRIVACY_BODY_BYTES = 16 * 1024;

export function createPrivacyRoutes({ privacyApi, viewsApi, authenticate, mutationOriginGate }) {
  // 已知业务失败（service 抛 {status, code?, message}，4xx）→ 响应描述符。
  // 意外异常（无 status / 5xx）rethrow 交 dispatch 兜底 500（不泄露内部信息）。
  const run = async (action, status = 200) => {
    try {
      const payload = await action();
      return { status, headers: JSON_HEADERS, body: payload };
    } catch (error) {
      const code = Number(error?.status);
      if (Number.isInteger(code) && code >= 400 && code < 500 && typeof error?.message === 'string') {
        return { status: code, headers: JSON_HEADERS, body: { ...(error.code ? { code: error.code } : {}), message: error.message } };
      }
      throw error;
    }
  };

  const parseBody = async readBody => {
    try { return JSON.parse((await readBody(MAX_PRIVACY_BODY_BYTES)).toString('utf8')); }
    catch { throw { status: 400, message: '请求格式无效。' }; }
  };

  const block = async ctx => {
    const { method, pathname, origin, headers, readBody, query } = ctx;
    if (!ctx.originAllowed()) return { status: 403 };
    const verdict = await authenticate({ headers });
    if (!verdict.ok) return { status: verdict.status || 401 };
    const user = verdict.user;
    const isMutation = method === 'POST' || method === 'PUT';
    if (isMutation) {
      if (!mutationOriginGate(origin)) return { status: 403 };
      if (headers['content-type']?.split(';')[0] !== 'application/json') return { status: 403 };
    }

    const parts = pathname.split('/');
    const section = parts[3] || '';
    const id = parts[4] || '';
    const tail = parts[5] || '';
    const extra = parts[6] || '';
    const queryParams = Object.fromEntries(query || new URLSearchParams());

    // B 的三个只读视图（单块分发，见文件头路由冲突裁定）。
    if (viewsApi) {
      if (pathname === '/api/privacy/overview') {
        if (method === 'GET') return run(() => viewsApi.overview(user));
        return { status: 405, headers: { Allow: 'GET' } };
      }
      if (pathname === '/api/privacy/activity') {
        if (method === 'GET') return run(() => viewsApi.activity(user));
        return { status: 405, headers: { Allow: 'GET' } };
      }
      if (section === 'view' && id && !tail) {
        if (method === 'GET') return run(() => viewsApi.viewOf(user, id));
        return { status: 405, headers: { Allow: 'GET' } };
      }
    }

    if (section === 'requests') {
      if (!id && !tail) {
        if (method === 'GET') return run(() => privacyApi.listRequests(user));
        if (method === 'POST') return run(async () => privacyApi.createRequest(user, await parseBody(readBody)), 201);
        return { status: 405, headers: { Allow: 'GET, POST' } };
      }
      if (id && !extra) {
        if (tail === 'preview') {
          if (method === 'GET') return run(() => privacyApi.preview(user, id, queryParams));
          return { status: 405, headers: { Allow: 'GET' } };
        }
        if (tail === 'decision') {
          if (method === 'POST') return run(async () => privacyApi.decide(user, id, await parseBody(readBody)));
          return { status: 405, headers: { Allow: 'POST' } };
        }
        if (tail === 'withdraw') {
          if (method === 'POST') return run(() => privacyApi.withdraw(user, id));
          return { status: 405, headers: { Allow: 'POST' } };
        }
      }
    } else if (section === 'grants') {
      if (!id && !tail) {
        if (method === 'GET') return run(() => privacyApi.listGrants(user));
        return { status: 405, headers: { Allow: 'GET' } };
      }
      if (id && !extra) {
        if (tail === 'open') {
          if (method === 'POST') return run(() => privacyApi.open(user, id));
          return { status: 405, headers: { Allow: 'POST' } };
        }
        if (tail === 'revoke') {
          if (method === 'POST') return run(() => privacyApi.revoke(user, id));
          return { status: 405, headers: { Allow: 'POST' } };
        }
      }
    } else if (section === 'preferences' && !id) {
      if (method === 'GET') return run(() => privacyApi.getPreferences(user));
      if (method === 'PUT') return run(async () => privacyApi.putPreferences(user, await parseBody(readBody)));
      return { status: 405, headers: { Allow: 'GET, PUT' } };
    }
    // 门后兜底：未知子路径/多余段 → 404 固定文案（B 的精确路由先注册，
    // overview/view/activity 不会落到这里）。
    return { status: 404, headers: JSON_HEADERS, body: { message: '未知的隐私接口。' } };
  };

  return [
    { method: '*', pattern: 'prefix:/api/privacy', maxBodyBytes: MAX_PRIVACY_BODY_BYTES, handler: block },
  ];
}

// Legacy local（无登录）没有隐私授权存储：进入即 404（与 groups 404 门同款）。
export function createPrivacyNotFoundRoutes() {
  const notFound = async () => ({ status: 404 });
  return [
    { method: '*', pattern: 'prefix:/api/privacy', handler: notFound },
  ];
}