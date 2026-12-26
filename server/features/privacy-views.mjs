// server/features/privacy-views.mjs — /api/privacy/* 只读路由（B 卡）。
//
// 接收能力：{ authenticate, mutationOriginGate, viewsApi }。viewsApi 是
// createPrivacyViewsApi 实例（cloud/localdev 组合根各自装配同一契约）。
//
// 门序纪律（http-app.mjs 文件头）：路径块 → originAllowed → 鉴权 → 方法级
// 分发。三个端点全部只读 GET；非 GET 在门后 405（Allow: GET）。
// 已知业务失败（service 抛 {status, message}）由 run 翻译成响应描述符；
// 意外异常交给 dispatch 500。
//
// 路由：
//   GET /api/privacy/overview      → 权限总览（viewers/shares/pendingCount/preferences）
//   GET /api/privacy/view/:userId  → 我作为 viewer 实际能看到的该所有者内容
//   GET /api/privacy/activity      → 最近 7 天、仅本人的访问动态

import { JSON_HEADERS } from '../http-app.mjs';

export function createPrivacyViewRoutes({ authenticate, mutationOriginGate, viewsApi }) {
  const run = async action => {
    try {
      const payload = await action();
      return { status: 200, headers: JSON_HEADERS, body: payload };
    } catch (error) {
      return { status: error.status || 500, headers: JSON_HEADERS, body: { message: error.message || '服务器内部错误' } };
    }
  };

  const privacyBlock = async ctx => {
    if (!ctx.originAllowed()) return { status: 403 };
    const verdict = await authenticate({ headers: ctx.headers });
    if (!verdict.ok) return { status: verdict.status || 401 };
    const user = verdict.user;
    const { method, pathname } = ctx;

    if (pathname === '/api/privacy/overview') {
      if (method !== 'GET') return { status: 405, headers: { Allow: 'GET' } };
      return run(() => viewsApi.overview(user));
    }
    if (pathname === '/api/privacy/activity') {
      if (method !== 'GET') return { status: 405, headers: { Allow: 'GET' } };
      return run(() => viewsApi.activity(user));
    }
    // /api/privacy/view/<userId>：固定下标切片（与 groups/orgs 同款语义）。
    const parts = pathname.split('/');
    if (parts[3] === 'view') {
      const ownerId = parts[4] || '';
      if (ownerId && (parts[5] || '') === '') {
        if (method !== 'GET') return { status: 405, headers: { Allow: 'GET' } };
        return run(() => viewsApi.viewOf(user, ownerId));
      }
    }
    return { status: 404, headers: JSON_HEADERS, body: { message: '未知的隐私接口。' } };
  };

  return [
    { method: '*', pattern: 'prefix:/api/privacy', handler: privacyBlock },
  ];
}

// Legacy local / 未装配 privacy 能力时的 404 门（与 report-shares 同款）。
export function createPrivacyViewNotFoundRoutes() {
  const notFound = async () => ({ status: 404 });
  return [
    { method: '*', pattern: 'prefix:/api/privacy', handler: notFound },
  ];
}