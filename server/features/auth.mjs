// server/features/auth.mjs — /api/auth/* 路由（请求值 → 响应描述符）。
//
// 接收能力，不接收运行环境：
//   - config()：auth config 能力（组合根装配，localdev 的 users 列表为异步）
//   - verify({headers})：verify 能力（组合根承接 localdev/authRequired=false 分支）
//   - authenticate({headers})：身份解析能力（旧 resolveUser）
//   - deleteAccount(user, password)：注销能力（旧 deleteOwnAccount，纯业务调用）
//   - trustedOrigin / accountRoutesEnabled：来源策略与模式开关（组合根注入）
//
// 账号注销的请求解析、输入校验、已知错误映射都在本 feature 内（第三轮修复：
// 此前组合根的 deleteAccount 回调 throw 穿透 dispatch → 500）。旧行为
// （8e71d83:server.mjs:213-239）逐字保留：
//   GET    /api/auth/config  → 200（无门）
//   GET    /api/auth/verify  → originAllowed 门 → resolveUser → 200/401/503(仅状态码)
//     localdev（localDev 非空）走 resolveUser 的 localdev 分支；无 authRequired
//     （且非 localdev）→ 无条件 200 {userId:null}——由组合根 verify 能力承接。
//   /api/auth/account 路径块（method '*'，任何模式都注册——门在块内）：
//     ① 非 cloud/未启用认证（accountRoutesEnabled=false）→ 404 裸（先于一切，
//        包括方法门：旧行为所有方法一律 404，非 GET 方法不是 405）
//     ② 非 DELETE → 405 Allow: 'DELETE'（先于 Origin/鉴权/CT 门）
//     ③ DELETE 校验链（与旧块内 try 等价）：Origin+CT 门 → authenticate（失败
//        的 {status} 进入块尾 catch → error.status||401 + jsonHeaders +
//        {message: error.message || '注销失败，请稍后重试。'}）→ body（8192，
//        超限『请求内容过长。』/坏 JSON『请求格式无效。』）→ 输入校验（400
//        『请输入当前密码和“注销账号”确认。』）→ deleteAccount → 204 jsonHeaders。
//     404/405/403/401 路径都不读 body；拒绝路径不调用 deleteAccount。

import { JSON_HEADERS } from '../http-app.mjs';

const ACCOUNT_BODY_MAX_BYTES = 8192;

export function createAuthRoutes({ config, verify, authenticate, deleteAccount, trustedOrigin, accountRoutesEnabled }) {
  return [
    {
      method: 'GET',
      pattern: '/api/auth/config',
      handler: async () => ({ status: 200, headers: JSON_HEADERS, body: await config() }),
    },
    {
      method: 'GET',
      pattern: '/api/auth/verify',
      handler: async ({ originAllowed, headers }) => {
        if (!originAllowed()) return { status: 403 };
        const verdict = await verify({ headers });
        if (verdict.ok) return { status: 200, headers: JSON_HEADERS, body: { userId: verdict.user.userId, email: verdict.user.email } };
        // resolveUser 的已知失败（401/503）：旧行为只带状态码、无 JSON 响应体。
        return { status: verdict.status };
      },
    },
    {
      // 旧路径块（8e71d83:server.mjs:213-239）：路径匹配不看模式/方法——
      // 模式门（404）与方法门（405 Allow: DELETE）都在块内，顺序固定。
      method: '*',
      pattern: '/api/auth/account',
      handler: async ({ method, originAllowed, origin, headers, readBody }) => {
        if (!accountRoutesEnabled) return { status: 404 };
        if (method !== 'DELETE') return { status: 405, headers: { Allow: 'DELETE' } };
        if (!originAllowed() || origin !== trustedOrigin || headers['content-type']?.split(';')[0] !== 'application/json') {
          return { status: 403 };
        }
        // 旧块内 try（old:219-238）：resolveUser 的 {status} 与 body/deleteOwnAccount
        // 的一切 {status, message} 都落进同一个 catch 统一翻译。
        try {
          const verdict = await authenticate({ headers });
          // fetchActiveUser 的已知失败可能带 message（503「暂时无法验证登录状态…」）
          // ——旧行为经块尾 catch 透传 error.message；401 无 message → fallback 文案。
          if (!verdict.ok) throw { status: verdict.status || 401, message: verdict.message };
          // body 解析（8192 上限；readBody 的 Error('too large') 在此翻译）。
          let raw;
          try { raw = (await readBody(ACCOUNT_BODY_MAX_BYTES)).toString('utf8'); }
          catch (error) {
            if (error instanceof Error && error.message === 'too large') throw { status: 400, message: '请求内容过长。' };
            throw error;
          }
          let body;
          try { body = JSON.parse(raw); }
          catch { throw { status: 400, message: '请求格式无效。' }; }
          if (body?.confirmation !== '注销账号' || typeof body.password !== 'string' || !body.password || body.password.length > 72) {
            throw { status: 400, message: '请输入当前密码和“注销账号”确认。' };
          }
          await deleteAccount(verdict.user, body.password);
          // 旧行为：204 带 jsonHeaders（old:235）。
          return { status: 204, headers: JSON_HEADERS };
        } catch (error) {
          // 旧行为（old:236-238）：error.status||500 + jsonHeaders +
          // {message: error.message || '注销失败，请稍后重试。'}
          return { status: error.status || 500, headers: JSON_HEADERS, body: { message: error.message || '注销失败，请稍后重试。' } };
        }
      },
    },
  ];
}
