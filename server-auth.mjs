import { Buffer } from 'node:buffer';
import { createPublicKey, verify as verifySignature } from 'node:crypto';

// Local verification of Supabase access tokens: signature against the project's
// JWKS, plus iss / aud / exp checks. Cloud routes additionally check the live
// Auth user below so a deleted account cannot reuse an unexpired access token.

function b64urlToBuffer(value) {
  return Buffer.from(String(value).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function decodeSegment(segment) {
  const json = b64urlToBuffer(segment).toString('utf8');
  const data = JSON.parse(json);
  if (!data || typeof data !== 'object') throw Error('invalid segment');
  return data;
}

function keyForJwk(jwk, algorithm) {
  const supported = algorithm === 'RS256'
    ? jwk.kty === 'RSA' && jwk.n !== undefined && jwk.e !== undefined
    : jwk.kty === 'EC' && jwk.crv === 'P-256' && jwk.x !== undefined && jwk.y !== undefined;
  if (!supported || (jwk.alg && jwk.alg !== algorithm) || (jwk.use && jwk.use !== 'sig')) throw Error('unsupported key type');
  return createPublicKey({ key: jwk, format: 'jwk' });
}

// JWT ES256 uses fixed-width r || s. DER is the signature form accepted by
// both Node and Deno's node:crypto implementation, including older Edge runtimes.
function es256Der(raw) {
  const integer = bytes => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) start++;
    const value = bytes.subarray(start);
    const prefix = value[0] >= 128 ? [2, value.length + 1, 0] : [2, value.length];
    return Buffer.concat([Buffer.from(prefix), value]);
  };
  const r = integer(raw.subarray(0, 32));
  const s = integer(raw.subarray(32));
  return Buffer.concat([Buffer.from([0x30, r.length + s.length]), r, s]);
}

export function verifyToken(token, { jwks, supabaseUrl, now = Math.floor(Date.now() / 1000), leeway = 30 } = {}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || parts.some(part => !part)) throw Error('malformed token');
  const { header, claims } = { header: decodeSegment(parts[0]), claims: decodeSegment(parts[1]) };
  if (!['RS256', 'ES256'].includes(header.alg)) throw Error('unsupported algorithm');
  const jwk = (jwks?.keys || []).find(key => key.kid === header.kid) || (jwks?.keys || []).find(key => !key.kid && !header.kid);
  if (!jwk) throw Error('no matching key');
  const expectedIssuer = String(supabaseUrl || '').replace(/\/$/, '') + '/auth/v1';
  if (claims.iss !== expectedIssuer) throw Error('issuer mismatch');
  if (Array.isArray(claims.aud) ? !claims.aud.includes(supabaseUrl) : claims.aud !== 'authenticated' && claims.aud !== supabaseUrl) throw Error('audience mismatch');
  if (typeof claims.exp !== 'number' || claims.exp + leeway < now) throw Error('token expired');
  if (typeof claims.sub !== 'string' || !/^[0-9a-f-]{16,}$/i.test(claims.sub)) throw Error('invalid subject');
  // The signature covers the ASCII "header.payload" text, not its base64 decoding.
  const signed = Buffer.from(parts[0] + '.' + parts[1], 'utf8');
  const publicKey = keyForJwk(jwk, header.alg);
  const signature = b64urlToBuffer(parts[2]);
  const valid = header.alg === 'ES256'
    ? signature.length === 64 && verifySignature('sha256', signed, publicKey, es256Der(signature))
    : verifySignature('RSA-SHA256', signed, publicKey, signature);
  if (!valid) throw Error('invalid signature');
  return { userId: claims.sub, email: typeof claims.email === 'string' ? claims.email : '' };
}

export async function fetchJwks(supabaseUrl, { fetchImpl = globalThis.fetch, cache = null } = {}) {
  const url = String(supabaseUrl || '').replace(/\/$/, '') + '/auth/v1/.well-known/jwks.json';
  if (cache?.get) {
    const cached = await cache.get(url);
    if (cached) return cached;
  }
  const response = await fetchImpl(url);
  if (!response.ok) throw Error('JWKS fetch failed: ' + response.status);
  const jwks = await response.json();
  if (!jwks || !Array.isArray(jwks.keys)) throw Error('invalid JWKS');
  if (cache?.set) await cache.set(url, jwks);
  return jwks;
}

export function createJwksCache({ ttlMs = 3600 * 1000, maxEntries = 8 } = {}) {
  const entries = new Map();
  return {
    async get(url) {
      const entry = entries.get(url);
      if (!entry) return null;
      if (Date.now() - entry.at > ttlMs) { entries.delete(url); return null; }
      return entry.jwks;
    },
    async set(url, jwks) {
      if (entries.size >= maxEntries) entries.delete(entries.keys().next().value);
      entries.set(url, { jwks, at: Date.now() });
    },
  };
}

// JWT signatures alone cannot detect a deleted Auth user. Check the live user
// before granting cloud access, including requests made with an unexpired JWT.
export async function fetchActiveUser(token, { supabaseUrl, anonKey, fetchImpl = globalThis.fetch }) {
  let response;
  try {
    response = await fetchImpl(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10000),
    });
  } catch { throw { status: 503, message: '暂时无法验证登录状态，请稍后重试。' }; }
  if ([401, 403, 404].includes(response.status)) throw { status: 401, message: '登录已失效，请重新登录。' };
  if (!response.ok) throw { status: 503, message: '暂时无法验证登录状态，请稍后重试。' };
  const user = await response.json();
  if (!user?.id || user.deleted_at || (user.banned_until && Date.parse(user.banned_until) > Date.now())) throw { status: 401 };
  return user;
}

// Modern project secret keys identify the service via apikey alone. Legacy
// service_role JWTs still serve as bearer credentials on self-hosted gateways.
export function supabaseServiceHeaders(serviceKey) {
  return serviceKey?.startsWith('sb_secret_')
    ? { apikey: serviceKey }
    : { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
}

export async function deleteOwnAccount(user, password, { supabaseUrl, anonKey, serviceKey, fetchImpl = globalThis.fetch }) {
  if (!user?.userId || !user.email || !serviceKey) throw { status: 503, message: '当前暂不支持注销账号，请联系管理员。' };
  const adminHeaders = { ...supabaseServiceHeaders(serviceKey), 'Content-Type': 'application/json' };
  const request = async (path, options) => {
    try { return await fetchImpl(supabaseUrl + path, { ...options, signal: AbortSignal.timeout(15000) }); }
    catch { throw { status: 503, message: '未能确认注销结果，请重新登录核实账号状态。' }; }
  };
  // This RPC exists only after transactional cleanup and foreign keys have been
  // installed. Fail closed on older schemas instead of leaving personal data.
  const check = await request('/rest/v1/rpc/qingzhang_account_deletion_check', {
    method: 'POST', headers: adminHeaders, body: JSON.stringify({ target_user: user.userId }),
  });
  const eligibility = check.ok ? await check.json() : null;
  if (eligibility?.ready !== true) throw { status: 503, message: '注销功能尚未配置完成，请联系管理员。' };
  if (eligibility.groupBlocked) throw { status: 409, message: '请先结清群组余额，并处理仍由你单独管理的多人群组，再注销账号。' };
  if (eligibility.blocked) throw { status: 409, message: '你是多人组织的唯一管理员，请先在“账户共享”中移除其他成员，再注销账号。' };
  const verified = await request('/auth/v1/token?grant_type=password', {
    method: 'POST', headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: user.email, password }),
  });
  if (verified.status === 429) throw { status: 429, message: '密码验证过于频繁，请稍后再试。' };
  if (!verified.ok) throw { status: verified.status >= 500 ? 503 : 403, message: verified.status >= 500 ? '密码验证服务暂不可用，请稍后重试。' : '当前密码不正确，账号未注销。' };
  const session = await verified.json();
  if (session.user?.id !== user.userId || typeof session.access_token !== 'string') throw { status: 403, message: '身份核对失败，账号未注销。' };
  const revoked = await request('/auth/v1/logout?scope=global', {
    method: 'POST', headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}` },
  });
  if (!revoked.ok) throw { status: 503, message: '无法退出其他设备，请稍后重新尝试注销。' };
  // The Auth deletion, ledger cascade, membership cleanup and organization
  // ownership handling commit together in the database, or all roll back.
  const removed = await request(`/auth/v1/admin/users/${encodeURIComponent(user.userId)}`, {
    method: 'DELETE', headers: adminHeaders, body: JSON.stringify({ should_soft_delete: false }),
  });
  if (!removed.ok) throw { status: 503, message: '注销未完成，请重新登录后重试。个人数据未删除。' };
}
