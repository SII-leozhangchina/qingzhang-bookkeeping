// server/features/ledger-cache-key.mjs — /api/ledger/cache-key（缓存解密密钥授予）。
//
// 个人设备显式开启加密缓存后，客户端通过已认证 HTTPS 会话向服务端领取
// per-user/per-session 的 AES 密钥；本模块只做「门后授予」，四道门与
// /api/ledger 完全一致（enabled → Origin → authenticate → userId），门失败
// 优先级不变（404/403/401 先于 405）。
//
// 契约要点：
//   - 仅 GET；其余方法（含 HEAD/OPTIONS）在门后 405 Allow: GET（不读 body）。
//   - COFFER_CACHE_KEY_SECRET 是独立于服务凭据的专用根密钥，不得复用
//     SUPABASE_SERVICE_KEY / JWT secret 等任何既有凭据。要求至少 32 字节
//     随机材料，推荐 base64 编码，独立生成方式：
//       openssl rand -base64 32
//       node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
//     编码约定：严格 base64（允许 base64url 字母表）或偶数长度 hex；解码后
//     不足 32 字节、解码失败、或明显低熵占位值（全零/单字符重复/常见占位串）
//     一律视为无效配置 → 200 {available:false} 安全降级，绝不拿弱 secret 派生 key。
//   - 配置有效 → HKDF-SHA256(ikm=解码后的根密钥, salt="coffer-ledger-cache-v1",
//     info=userId+"|personal|"+sessionId+"|"+keyVersion) 派生 32 字节 key，
//     base64url 下发；响应 {available:true, keyVersion, key, sessionId}。
//   - scopeId 固定 'personal'：组织/共享账本不发 key →
//     {available:false, reason:'scope'}。/api/ledger 本身就是个人账本端点，
//     scope 以参数注入（默认 personal），供未来共享 scope 复用同一工厂。
//   - sessionId 只取认证会话标识（cloud 会话守卫的 user.sessionId；localdev
//     HMAC 会话的 user.sid），绝不从 query/body 接受客户端指定值。认证身份
//     没有会话标识（如 local 模式纯 JWT 验证）→ {available:false}：无法把
//     key 绑定到可撤销会话时宁可降级，不发不可断供的 key。
//   - 撤销天然断供：cloud 会话守卫每请求核验 settings_session_active，
//     localdev verifyToken 核验 sid 在册；撤销后 authenticate 失败 → 401，
//     本路由不再发放（已下发的旧 key 由客户端缓存条目绑定 sessionId 失效）。
//   - keyVersion 正整数（默认 1，可由部署环境递增以轮换失效旧缓存；非法值
//     回退 1，不影响可用性）；COFFER_CACHE_KEY_SECRET 改变即全量失效。
//     绝不返回服务凭据/令牌本身。
//   - 响应一律 JSON_HEADERS（no-store）。

import { hkdfSync } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { JSON_HEADERS } from '../http-app.mjs';

export const LEDGER_CACHE_KEY_SALT = 'coffer-ledger-cache-v1';

const MIN_SECRET_BYTES = 32;
// 常见占位串（小写比对，忽略首尾空白）：即使凑够长度也拒绝。
const PLACEHOLDER_SECRETS = new Set(['changeme', 'secret', 'password', 'placeholder', 'test', 'example', 'default', 'dummy', 'todo', 'none', 'null', 'undefined']);

// 根密钥有效性检查（导出便于契约测试）：返回解码后的密钥材料，无效返回 null。
// 有效 = 严格 base64/base64url 或偶数长度 hex 解码成功 + ≥32 字节 + 非低熵占位。
export function decodeCacheKeySecret(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;
  let bytes;
  if (/^[0-9a-fA-F]+$/.test(value) && value.length % 2 === 0) bytes = Buffer.from(value, 'hex');
  else if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) {
    bytes = Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    // Buffer 的 base64 解码会静默丢弃非法尾部/长度；要求往返一致才算合法编码。
    const canonical = bytes.toString('base64').replace(/=+$/, '');
    const supplied = value.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    if (canonical !== supplied) return null;
  } else return null;
  if (bytes.length < MIN_SECRET_BYTES) return null;
  if (PLACEHOLDER_SECRETS.has(value.toLowerCase())) return null;
  if (bytes.every(byte => byte === bytes[0])) return null; // 全零/单字节重复
  const distinct = new Set(bytes).size;
  if (distinct <= 2) return null; // 双字符交替等明显低熵模式
  return bytes;
}

// HKDF 派生（独立导出便于契约测试锁定确定性）：同 user/session/version 同 key，
// 任一不同（含根密钥轮换）则 key 不同。ikm 为解码后的根密钥字节；输出 32 字节，
// base64url 无填充。
export function deriveLedgerCacheKey({ secret, userId, scopeId = 'personal', sessionId, keyVersion }) {
  const info = `${userId}|${scopeId}|${sessionId}|${keyVersion}`;
  return Buffer.from(hkdfSync('sha256', secret, Buffer.from(LEDGER_CACHE_KEY_SALT, 'utf8'), Buffer.from(info, 'utf8'), 32)).toString('base64url');
}

export function createLedgerCacheKeyRoutes({ authenticate, enabled, cacheKeySecret = '', keyVersion = 1, scopeId = 'personal' }) {
  // 配置在构造期定格（与组合根读环境的时机一致）：弱/非法 secret 或非法
  // keyVersion（非正整数）一律按缺失降级——宁可不发 key，也不发弱 key。
  const secret = decodeCacheKeySecret(cacheKeySecret);
  const version = Number.isInteger(keyVersion) && keyVersion >= 1 ? keyVersion : 1;
  const configured = Boolean(secret);
  return [
    {
      method: '*',
      pattern: '/api/ledger/cache-key',
      handler: async ctx => {
        const { method, headers } = ctx;
        if (!enabled) return { status: 404 };
        if (!ctx.originAllowed()) return { status: 403 };
        const verdict = await authenticate({ headers });
        if (!verdict.ok) return { status: verdict.status || 401 };
        if (!verdict.user.userId) return { status: 401 };
        if (method !== 'GET') return { status: 405, headers: { Allow: 'GET' } };
        if (scopeId !== 'personal') return { status: 200, headers: JSON_HEADERS, body: { available: false, reason: 'scope' } };
        if (!configured) return { status: 200, headers: JSON_HEADERS, body: { available: false } };
        const sessionId = verdict.user.sessionId ?? verdict.user.sid;
        if (typeof sessionId !== 'string' || !sessionId) return { status: 200, headers: JSON_HEADERS, body: { available: false } };
        const key = deriveLedgerCacheKey({ secret, userId: verdict.user.userId, scopeId, sessionId, keyVersion: version });
        return { status: 200, headers: JSON_HEADERS, body: { available: true, keyVersion: version, key, sessionId } };
      },
    },
  ];
}