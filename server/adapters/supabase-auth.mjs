// server/adapters/supabase-auth.mjs — Supabase JWT 身份 Adapter。
//
// 复用 server-auth.mjs（verifyToken / fetchJwks / fetchActiveUser）不变；
// 把旧 resolveUser 的 throw {status} 惯用法翻译成描述符成分（错误协议约定）。

import { verifyToken, fetchJwks, fetchActiveUser } from '../../server-auth.mjs';

const userIdPattern = /^[0-9a-f-]{16,}$/i;

export function createSupabaseAuth({ supabaseUrl, supabaseAnonKey, mode, jwksCache }) {
  return async function authenticate({ headers }) {
    if (!supabaseUrl || !supabaseAnonKey) return { ok: true, user: { userId: null } }; // authRequired=false
    const authorization = headers.authorization;
    if (!authorization || !/^Bearer\s+\S+$/.test(authorization)) return { ok: false, status: 401 };
    const token = authorization.replace(/^Bearer\s+/, '');
    let verdict;
    try {
      const jwks = await fetchJwks(supabaseUrl, { cache: jwksCache });
      verdict = verifyToken(token, { jwks, supabaseUrl });
    } catch { return { ok: false, status: 401 }; }
    if (!userIdPattern.test(verdict.userId)) return { ok: false, status: 401 };
    if (mode === 'cloud') {
      let active;
      try {
        active = await fetchActiveUser(token, { supabaseUrl, anonKey: supabaseAnonKey });
      } catch (error) {
        // fetchActiveUser 抛 {status, message}（server-auth.mjs:88-90）：503 带中文
        // 文案、401 或裸 401。保留 message——auth feature 的 account 块尾 catch
        // 旧行为会用 error.message（verify 路由则只用 status）。
        return { ok: false, status: error.status || 401, message: error.message };
      }
      if (active.id !== verdict.userId) return { ok: false, status: 401 };
      return { ok: true, user: { userId: active.id, email: active.email || '' } };
    }
    return { ok: true, user: { userId: verdict.userId, email: verdict.email } };
  };
}
