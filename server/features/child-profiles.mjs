// server/features/child-profiles.mjs — /api/family-kids/* 路由（孩子（私人）档案）。
//
// 接收能力：{ childProfilesApi, authenticate, mutationOriginGate }。
// childProfilesApi 是 createChildProfilesApi 实例（localdev 文件存储由组合根
// 构造）；mutationOriginGate 与 ledger POST 同款来源策略能力（localdev 注入
// anyOriginGate——带 Origin 即可，feature 不感知 mode/trustedOrigin）。
//
// 门序纪律（http-app.mjs 文件头）：路径块 → originAllowed → 鉴权 → 方法级
// Origin 门 → Content-Type → readBody（pull 模式，校验链最后才读 body）；
// 405 在门后。GET 列表是读操作，无 Origin 变异门。
//
// 权限语义（本 feature 的核心）：所有端点只认「认证 + 属主账号」——鉴权后
// 一切查询都按 verdict.user.userId 过滤（service 层），不存在任何群组成员/
// 管理员检查（capability 注入面里没有 groupsApi）；同群组其他成员访问他人
// 孩子档案得到的是属主过滤后的 404/空列表，与其他陌生账号完全一致。
//
// 非 localdev：createChildProfileNotFoundRoutes 复刻 profiles/groups 的 404 门
// 语义（进入即 404、无响应体、不做任何 Origin/鉴权检查，任何方法一律 404），
// cloud/local 模式绝不启用孩子档案存储。

import { JSON_HEADERS } from '../http-app.mjs';

const MAX_KIDS_BODY_BYTES = 64 * 1024;

export function createChildProfileRoutes({ childProfilesApi, authenticate, mutationOriginGate }) {
  // 已知业务失败（service 抛 {status, message}）→ 响应描述符；这是本 feature
  // 唯一的异常翻译点（与 profiles/groups feature 的 run 同款）。意外异常
  // 交给 dispatch 500。
  const run = async (action, status = 200) => {
    try {
      const payload = await action();
      return { status, headers: JSON_HEADERS, body: payload };
    } catch (error) {
      return { status: error.status || 500, headers: JSON_HEADERS, body: { message: error.message || '服务器内部错误' } };
    }
  };

  const parseBody = async readBody => {
    try { return JSON.parse((await readBody(MAX_KIDS_BODY_BYTES)).toString('utf8')); }
    catch {
      // readBody 超限抛的错误同样落进这里（与 profiles/groups 的 parseBody
      // 同款写法）：超限与坏 JSON 统一 400『请求格式无效。』。
      throw { status: 400, message: '请求格式无效。' };
    }
  };

  const jsonMutationGuards = ctx => {
    // 来源策略门（与 ledger POST 同款：localdev 带 Origin 即可）→ 403，
    // 再查 Content-Type → 403（pull 模式：readBody 在校验链最后）。
    if (!mutationOriginGate(ctx.origin)) return { status: 403 };
    if (ctx.headers['content-type']?.split(';')[0] !== 'application/json') return { status: 403 };
    return null;
  };

  // /api/family-kids 路径块。父级匹配精确限制为 '/api/family-kids/' 前缀
  //（路由注册即带尾斜杠；'/api/family-kids' 精确与 '/api/family-kids-extra/…'
  // 等相似前缀由同厂返回的第二个 404 兜底路由承接——任何方法一律 404，绝不
  // 落到静态回退的 405）。段切分基于固定前缀剥离（不用 slice(3)，相似前缀的
  // extra 段不会被错当资源段）。逐段精确匹配：
  //   profiles                              → 集合 GET/POST（其余 405 Allow: GET, POST）
  //   profiles/:id                          → PATCH（其余 405 Allow: PATCH）
  //   profiles/:id/savings | /requests      → POST（其余 405 Allow: POST）
  //   requests/:id/decision                 → POST（其余 405 Allow: POST）
  // 多余段（…/profiles/:id/extra、…/savings/:extra）、空段（结尾/连续斜杠）、
  // 相似前缀（profiles-extra）一律 404 固定文案。
  const KIDS_PREFIX = '/api/family-kids/';
  const block = async ctx => {
    const { method, headers, pathname } = ctx;
    if (!ctx.originAllowed()) return { status: 403 };
    const verdict = await authenticate({ headers });
    if (!verdict.ok) return { status: verdict.status || 401 };
    const user = verdict.user;
    if (!pathname.startsWith(KIDS_PREFIX)) {
      return { status: 404, headers: JSON_HEADERS, body: { message: '未知的孩子档案接口。' } };
    }
    const rest = pathname.slice(KIDS_PREFIX.length);
    const segments = rest.split('/');
    // 空段（结尾/连续斜杠）与空余段不命中任何端点：逐段精确匹配。
    if (segments.some(segment => segment === '')) {
      return { status: 404, headers: JSON_HEADERS, body: { message: '未知的孩子档案接口。' } };
    }
    const jsonGuardedRun = async (status, action) => {
      const guarded = jsonMutationGuards(ctx);
      if (guarded) return guarded;
      return run(async () => {
        const body = await parseBody(ctx.readBody);
        return action(body);
      }, status);
    };

    if (segments[0] === 'profiles' && segments.length === 1) {
      if (method === 'GET') return run(() => childProfilesApi.listKids(user));
      if (method === 'POST') return jsonGuardedRun(201, body => childProfilesApi.createProfile(user, body));
      return { status: 405, headers: { Allow: 'GET, POST' } };
    }
    if (segments[0] === 'profiles' && segments.length === 2) {
      const profileId = segments[1];
      if (method === 'PATCH') return jsonGuardedRun(200, body => childProfilesApi.updateProfile(user, profileId, body));
      // 档案子路径只支持 PATCH；GET/PUT/DELETE 单档案语义未提供（列表即权威视图）。
      return { status: 405, headers: { Allow: 'PATCH' } };
    }
    if (segments[0] === 'profiles' && segments.length === 3 && segments[2] === 'savings') {
      const profileId = segments[1];
      if (method === 'POST') return jsonGuardedRun(201, body => childProfilesApi.addSaving(user, profileId, body));
      return { status: 405, headers: { Allow: 'POST' } };
    }
    if (segments[0] === 'profiles' && segments.length === 3 && segments[2] === 'requests') {
      const profileId = segments[1];
      if (method === 'POST') return jsonGuardedRun(201, body => childProfilesApi.createRequest(user, profileId, body));
      return { status: 405, headers: { Allow: 'POST' } };
    }
    if (segments[0] === 'requests' && segments.length === 3 && segments[2] === 'decision') {
      const requestId = segments[1];
      if (method === 'POST') return jsonGuardedRun(200, body => childProfilesApi.decideRequest(user, requestId, body));
      return { status: 405, headers: { Allow: 'POST' } };
    }
    // 门后兜底：多余段/未知资源 → 404 固定文案。
    return { status: 404, headers: JSON_HEADERS, body: { message: '未知的孩子档案接口。' } };
  };
  // 相似前缀兜底：'/api/family-kids' 精确与任何 '/api/family-kids<非"/"开头>'
  //（如 /api/family-kids-extra/profiles）不进主块，由本路由承接——任何方法
  // 一律 404 JSON，绝不落到静态回退（GET 之外的相似前缀会得到 405 的错误语义）。
  const prefixFallback = async () => ({ status: 404, headers: JSON_HEADERS, body: { message: '未知的孩子档案接口。' } });

  return [
    { method: '*', pattern: 'prefix:/api/family-kids/', maxBodyBytes: MAX_KIDS_BODY_BYTES, handler: block },
    { method: '*', pattern: 'prefix:/api/family-kids', handler: prefixFallback },
  ];
}

/**
 * 非 localdev 模式的孩子档案 404 门：与 createProfileNotFoundRoutes 同款
 * 语义——进入即 404（无响应体），不做任何 Origin/鉴权检查，所有方法一律 404
 *（不是静态回退、不是 405）。cloud/local 绝不启用孩子档案存储。
 */
export function createChildProfileNotFoundRoutes() {
  const notFound = async () => ({ status: 404 });
  return [
    { method: '*', pattern: 'prefix:/api/family-kids', handler: notFound },
  ];
}
