// server/features/localdev-auth.mjs — /api/localdev/* 路由（仅组合根在 localdev 注册）。
//
// 接收能力：{ listUsers, register, login, logout, displayNameFor? }（组合根从
// localDev 装配）。旧行为（状态码/文案/校验顺序）逐字保留：
//   POST /api/localdev/register → Origin+Content-Type 门 → body(8192) → 201/409/400
//   POST /api/localdev/login    → Origin 门 → body(8192) → 200/401/400
//   POST /api/localdev/logout   → Origin 门 → 204/403
// 批准的增量：
//   - login 的 login 能力注入 tokenForSession 时，200 响应体最小增量 sessionId
//     （本次登录登记的会话 id，供安全面板识别当前设备）；注入旧式 tokenFor
//     （返回 string）时响应体与原来完全一致。
//   - displayNameFor（可选能力，Settings Profile 显示名）：注入时 login 响应
//     的 user.name 用服务器已保存的资料显示名（无记录回落注册名）——新会话
//     首次进首页即显示保存名，不闪旧名。未注入时行为逐字不变。公开用户列表
//     （listUsers）永远只含 id/email/name，绝不含地区/时区。
//   - logout 能力注入 localDev.logoutByToken（真实撤销，组合根接线）时，
//     POST /api/localdev/logout 读取 Bearer（不回显）→ 撤销调用者当前凭证 +
//     推进本人 cutoff → 204；无 Bearer/无效凭证仍 204 如实不撤销（幂等）；
//     logout 缺席或为 no-op 时保持旧行为 204 不撤销。

import { JSON_HEADERS } from '../http-app.mjs';

export function createLocaldevAuthRoutes({ listUsers, register, login, logout, displayNameFor }) {
  return [
    {
      // 旧行为：GET /api/localdev/login 不匹配（localDev && method==='POST' 双条件）
      // → 直接落到静态回退 404（不是 405）。显式注册 GET → null 让 dispatch
      // 走静态回退。
      method: 'GET',
      pattern: '/api/localdev/login',
      handler: async () => null,
    },
    {
      // 同上：GET /api/localdev/register、/api/localdev/logout 未注册 → 静态 404。
      method: 'GET',
      pattern: '/api/localdev/register',
      handler: async () => null,
    },
    {
      method: 'GET',
      pattern: '/api/localdev/logout',
      handler: async () => null,
    },
    {
      method: 'POST',
      pattern: '/api/localdev/register',
      handler: async ({ originAllowed, origin, headers, readBody }) => {
        if (!originAllowed() || !origin || headers['content-type']?.split(';')[0] !== 'application/json') {
          return { status: 403 };
        }
        let body;
        try {
          body = JSON.parse((await readBody(8192)).toString('utf8'));
        } catch {
          return { status: 400, headers: JSON_HEADERS, body: { message: '注册请求无效。' } };
        }
        const email = String(body?.email || '').trim().toLowerCase();
        if ((await listUsers()).some(user => user.email === email)) {
          return { status: 409, headers: JSON_HEADERS, body: { message: '本地用户已存在，请登录后核对账本。' } };
        }
        try {
          const user = await register({ email, name: body?.name });
          return { status: 201, headers: JSON_HEADERS, body: { user: { id: user.id, email: user.email, name: user.name } } };
        } catch (error) {
          return { status: 400, headers: JSON_HEADERS, body: { message: error.message } };
        }
      },
    },
    {
      method: 'POST',
      pattern: '/api/localdev/login',
      handler: async ({ originAllowed, origin, readBody }) => {
        if (!originAllowed() || !origin) return { status: 403 };
        let body;
        try {
          body = JSON.parse((await readBody(8192)).toString('utf8'));
        } catch {
          return { status: 400, headers: JSON_HEADERS };
        }
        const users = await listUsers();
        const user = users.find(u => u.id === body?.userId || u.email === String(body?.email || '').toLowerCase());
        if (!user) return { status: 401, headers: JSON_HEADERS, body: { message: '未找到该本地测试用户。' } };
        // login 能力两种注入形态（旧行为逐字保留；本处是任务批准的唯一增量）：
        //   - string：旧式纯 token（无会话登记）→ 响应体与原来完全一致；
        //   - { token, sessionId }：新式 tokenForSession（tokenFor 登记会话）
        //     → 响应体最小增量 sessionId（客户端识别当前设备会话）。
        const issued = await login(user.id);
        const token = typeof issued === 'string' ? issued : issued.token;
        const sessionId = typeof issued === 'string' ? null : issued.sessionId;
        // 显示名（可选能力）：服务器已保存的资料显示名优先（无记录回落注册
        // 名）；能力缺席/读取失败都回落注册名，登录绝不因资料存储故障失败。
        let name = user.name;
        if (typeof displayNameFor === 'function') {
          try { name = (await displayNameFor(user)) || user.name; } catch { /* 回落注册名 */ }
        }
        return {
          status: 200, headers: JSON_HEADERS,
          body: { token, ...(sessionId ? { sessionId } : {}), user: { id: user.id, email: user.email, name } },
        };
      },
    },
    {
      method: 'POST',
      pattern: '/api/localdev/logout',
      handler: async ({ originAllowed, origin, headers }) => {
        if (!originAllowed() || !origin) return { status: 403 };
        // 读取 Bearer 但**绝不回显**（响应/日志不含 token）：撤销调用者当前
        // 凭证（新格式撤销其 sid；旧格式令牌在 verifyToken 时已按治理机制
        // 确定性认领，随后一并撤销）+ 推进本人 cutoff（未认领旧令牌封死）。
        // 无 Bearer / 形状不符 / 无效凭证（签名错/已撤销/非本环境）：仍 204、
        // 如实不撤销任何凭证——幂等（客户端重复登出/离线后重试安全），此处
        // 不虚构「服务端已撤销」。撤销底层抛错（如存储损坏）交 dispatch 500
        //（诚实失败）；客户端 signOut 无论结果都清除本地会话。
        // logout 能力缺席（未接线）时退化为旧行为：204 不撤销。
        const match = /^Bearer\s+(\S+)$/.exec(headers.authorization || '');
        if (match && typeof logout === 'function') await logout(match[1]);
        return { status: 204, headers: JSON_HEADERS };
      },
    },
  ];
}
