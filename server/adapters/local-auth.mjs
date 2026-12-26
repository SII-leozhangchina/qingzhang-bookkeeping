// server/adapters/local-auth.mjs — localdev HMAC 身份 Adapter。
//
// 把 localDev.verifyToken 包装成与 supabase-auth 同形的 authenticate 能力：
//   authenticate({ headers }) → { ok, user } | { ok: false, status }
// 已知失败返回描述符成分（不抛业务异常——错误协议约定）。

export function createLocalAuth({ localDev }) {
  return async function authenticate({ headers }) {
    const authorization = headers.authorization;
    if (!authorization || !/^Bearer\s+\S+$/.test(authorization)) return { ok: false, status: 401 };
    const user = await localDev.verifyToken(authorization.replace(/^Bearer\s+/, ''));
    if (!user) return { ok: false, status: 401 };
    return { ok: true, user };
  };
}
