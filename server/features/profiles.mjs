// server/features/profiles.mjs — /api/profile* 路由（Settings 本人资料）。
//
// 接收能力：{ profilesApi, authenticate, mutationOriginGate }。
// profilesApi 是 createProfilesApi 实例（localdev 文件存储由组合根构造）；
// mutationOriginGate 与 ledger POST 同款来源策略能力（localdev 注入
// anyOriginGate——带 Origin 即可，feature 不感知 mode/trustedOrigin）。
//
// 门序纪律（http-app.mjs 文件头）：路径块 → originAllowed → 鉴权 → 方法级
// Origin 门 → Content-Type → readBody（pull 模式，校验链最后才读 body）；
// 405 在门后。GET /api/profile 无 Origin 变异门（读操作）。
//
// 非 localdev：createProfileNotFoundRoutes 复刻 groups/report-shares 的 404 门
// 语义（进入即 404、无响应体、不做任何 Origin/鉴权检查，任何方法一律 404），
// cloud/local 模式绝不启用资料存储（profile 仅在本地认证下提供）。

import { JSON_HEADERS } from '../http-app.mjs';

const MAX_PROFILE_BODY_BYTES = 8 * 1024;

export function createProfileRoutes({ profilesApi, authenticate, mutationOriginGate }) {
  // 已知业务失败（service 抛 {status, message}，status 为 4xx）→ 响应描述符。
  // 意外异常（Error/无 status/5xx）一律 rethrow 交 dispatch 兜底 500 通用文案
  // （http-app.mjs 错误协议）：绝不把 error.message 拼进响应——存储层异常
  // 消息可能含文件路径/堆栈/文件内容（如 profiles.json 损坏报错）。
  const run = async (action, status = 200) => {
    try {
      const payload = await action();
      return { status, headers: JSON_HEADERS, body: payload };
    } catch (error) {
      const code = Number(error?.status);
      if (Number.isInteger(code) && code >= 400 && code < 500 && typeof error?.message === 'string') {
        return { status: code, headers: JSON_HEADERS, body: { message: error.message } };
      }
      throw error;
    }
  };

  const parseBody = async readBody => {
    try { return JSON.parse((await readBody(MAX_PROFILE_BODY_BYTES)).toString('utf8')); }
    catch {
      // readBody 超限抛的错误同样落进这里（与 groups/orgs 的 parseBody 同款
      // 写法）：超限与坏 JSON 统一 400『请求格式无效。』。
      throw { status: 400, message: '请求格式无效。' };
    }
  };

  // /api/profile 路径块：集合级 GET/PUT（无子路径资源——资料只有「本人」一份）。
  const block = async ctx => {
    const { method, pathname, origin, headers, readBody } = ctx;
    if (!ctx.originAllowed()) return { status: 403 };
    const verdict = await authenticate({ headers });
    if (!verdict.ok) return { status: verdict.status || 401 };
    const user = verdict.user;

    if (pathname === '/api/profile') {
      if (method === 'GET') return run(() => profilesApi.getProfile(user));
      if (method === 'PUT') {
        // 来源策略门（与 ledger POST 同款：localdev 带 Origin 即可）→ 403。
        if (!mutationOriginGate(origin)) return { status: 403 };
        if (headers['content-type']?.split(';')[0] !== 'application/json') return { status: 403 };
        return run(async () => {
          const body = await parseBody(readBody);
          return profilesApi.updateProfile(user, body);
        });
      }
      // 门后块尾 405（集合级只支持 GET/PUT；405 绝不先于门）。
      return { status: 405, headers: { Allow: 'GET, PUT' } };
    }
    // 门后兜底：多余段（/api/profile/xxx）→ 404 固定文案。
    return { status: 404, headers: JSON_HEADERS, body: { message: '未知的资料接口。' } };
  };

  return [
    { method: '*', pattern: 'prefix:/api/profile', maxBodyBytes: MAX_PROFILE_BODY_BYTES, handler: block },
  ];
}

/**
 * 非 localdev 模式的 profile 404 门：与 createReportShareNotFoundRoutes 同款
 * 语义——进入即 404（无响应体），不做任何 Origin/鉴权检查，所有方法一律 404
 * （不是静态回退、不是 405）。cloud/local 绝不启用资料存储。
 */
export function createProfileNotFoundRoutes() {
  const notFound = async () => ({ status: 404 });
  return [
    { method: '*', pattern: 'prefix:/api/profile', handler: notFound },
  ];
}
