// localdev.mjs — 独立本地开发环境适配层。
// 只在 QINGZHANG_MODE=localdev 时生效；server.mjs 以最小改动接入。
// 职责：
//   1. 本地测试身份（local-users.json 中注册的固定用户，签名会话令牌）
//   2. 组织元数据的文件存储（organizations.json），复用 PostgREST 查询语义的最小实现
//   3. 独立数据目录（不与真实 data/ 共用）
// 生产（cloud）路径不受影响：本模块在 cloud/local 模式下不会被加载。

import { readFile, writeFile, mkdir, rename, stat } from 'node:fs/promises';
import { createHmac, randomUUID } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReportShareFileStore } from './server/services/report-shares.mjs';
import { createProfileFileStore } from './server/services/profiles.mjs';
import {
  createLocaldevSessionFileStore, createLocaldevSessionsApi, NEUTRAL_SESSION_LABEL,
} from './server/services/localdev-sessions.mjs';

const here = dirname(fileURLToPath(import.meta.url));

export function createLocalDevEnv({ dataDirectory }) {
  const usersFile = resolve(dataDirectory, 'local-users.json');
  const orgsFile = resolve(dataDirectory, 'organizations.json');
  const groupsFile = resolve(dataDirectory, 'groups.json');
  const reportSharesFile = resolve(dataDirectory, 'report-shares.json');
  // 登录会话登记：sessions.json（独立文件，与账本/分享/资料存储分离；
  // 原子写 + 串行队列由 createLocaldevSessionFileStore 提供）。
  const sessionsFile = resolve(dataDirectory, 'sessions.json');
  // Settings Profile（本人资料）：profiles.json（独立文件，与账本/分享存储
  // 分离；原子写 + 串行队列 + transact 乐观锁由 createProfileFileStore 提供）。
  const profilesFile = resolve(dataDirectory, 'profiles.json');
  const secretFile = resolve(dataDirectory, '.session-secret');
  const pepper = 'qingzhang-localdev-v1';

  // ---------- 基础 JSON 文件读写（原子写，损坏即报错） ----------
  const readJson = async (file, fallback) => {
    let raw;
    try { raw = await readFile(file, 'utf8'); }
    catch (error) { if (error?.code === 'ENOENT') return fallback; throw error; }
    try { return JSON.parse(raw); }
    catch (error) {
      throw new Error(`本地开发数据文件损坏，拒绝继续（避免覆盖原文件）：${file}（${error.message}）。可删除该文件后重新初始化。`);
    }
  };
  const writeJson = async (file, value) => {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    const temporary = file + '.tmp-' + process.pid;
    try {
      await writeFile(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
      await rename(temporary, file);
    } catch (error) {
      await (await import('node:fs/promises')).unlink(temporary).catch(() => {});
      throw error;
    }
  };

  // ---------- 登录会话登记（sessions.json） ----------
  // tokenFor/verifyToken 与 /api/localdev/sessions* 路由必须共用同一个
  // store 实例（同一条串行队列）：createSessionStore() 返回的就是这个实例，
  // 不新建——两个实例意味着两条互不串行的队列，并发登记/撤销会出现
  // 读-改-写竞态（丢更新）。重启持久化由文件存储天然承载。
  const sessionStore = createLocaldevSessionFileStore(sessionsFile);
  const createSessionStore = () => sessionStore;
  const sessionsApi = createLocaldevSessionsApi({ store: sessionStore, now: () => Date.now() });

  // ---------- 会话令牌（HMAC 签名，仅本地开发进程可验证） ----------
  let sessionSecret = null;
  // 冷启动并发初始化 single-flight：首次登录/首次校验并发时只生成一次密钥
  //（初始化 promise 记忆化；并发调用共享同一 promise，绝不双生成——两个密钥
  // 会让先签发的令牌互验失败）。失败时清除记忆以便重试（重试路径先读文件，
  // 不会重复生成）。
  let sessionSecretPromise = null;
  const loadSecret = async () => {
    if (sessionSecret) return sessionSecret;
    if (!sessionSecretPromise) {
      sessionSecretPromise = (async () => {
        try {
          const existing = (await readFile(secretFile, 'utf8')).trim();
          if (existing) return existing;
        } catch { /* first run */ }
        const generated = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
        await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
        await writeFile(secretFile, generated, { mode: 0o600 });
        return generated;
      })();
      sessionSecretPromise.catch(() => { sessionSecretPromise = null; });
    }
    const value = await sessionSecretPromise;
    sessionSecret = value;
    return value;
  };
  // 旧格式令牌（payload 无 sid）的确定性会话标识：HMAC(secret,
  // 'localdev-legacy-session:' + payload) 的 hex 前 32 位，前缀 legacy-。
  // 同一令牌永远派生同一标识（密钥落盘，跨重启稳定）；不同令牌（不同
  // payload/iat）标识不同。它只作为唯一撤销 ID / 登记键（不是凭据——使用
  // 该会话仍需完整 HMAC 令牌），由 resolveLegacySession 认领入册。
  const legacySessionIdOf = async payload => {
    const secret = await loadSecret();
    const mac = createHmac('sha256', secret).update(`localdev-legacy-session:${payload}`).digest('hex');
    return `legacy-${mac.slice(0, 32)}`;
  };
  // 签发令牌并同步登记会话：payload {sub, iat, sid}，sid = 本次会话登记 id
  //（sessionsApi.createSession 落 sessions.json）。标签用中性固定文案
  //（NEUTRAL_SESSION_LABEL）——绝不读取或伪造 UA/设备名（诚实性纪律）。
  const issueSessionToken = async userId => {
    const secret = await loadSecret();
    const session = await sessionsApi.createSession({ userId, label: NEUTRAL_SESSION_LABEL });
    const payload = Buffer.from(JSON.stringify({ sub: userId, iat: Date.now(), sid: session.sid })).toString('base64url');
    const mac = createHmac('sha256', secret).update(payload).digest('base64url');
    return { token: `localdev.${payload}.${mac}`, sessionId: session.sid };
  };
  // 新格式（带 sid，会话可撤销）。登录路由用 tokenForSession 拿 {token, sessionId}。
  const tokenForSession = issueSessionToken;
  // 旧行为包装：只返回 token 字符串（既有调用方/测试的签名不变）。
  const tokenFor = async userId => (await issueSessionToken(userId)).token;
  const verifyToken = async token => {
    if (typeof token !== 'string' || !token.startsWith('localdev.')) return null;
    const [marker, payload, mac] = token.split('.');
    if (marker !== 'localdev' || !payload || !mac) return null;
    const secret = await loadSecret();
    const expected = createHmac('sha256', secret).update(payload).digest('base64url');
    if (expected.length !== mac.length) return null;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ mac.charCodeAt(i);
    if (diff !== 0) return null;
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      const users = await readJson(usersFile, []);
      const user = users.find(u => u.id === parsed.sub);
      if (!user) return null;
      if (parsed.sid !== undefined && parsed.sid !== null) {
        // 新格式：sid 必须仍在册且未撤销（被撤销 → null → 受保护接口 401）。
        // 登记缺失（sessions.json 被清/跨目录迁移）同样无效：fail closed。
        // ensureActive 同时节流更新 lastSeenAt（分钟级粒度，见 service 注释）。
        if (typeof parsed.sid !== 'string' || !(await sessionsApi.ensureActive(parsed.sid))) return null;
        return { userId: user.id, email: user.email, name: user.name, sid: parsed.sid };
      }
      // 旧格式（payload 无 sid）治理：首次使用时以确定性旧令牌会话标识认领
      // 入册（同 token 永远同一标识，幂等不重复登记），从此出现在本人会话
      // 列表、可被单独撤销；撤销/本人 cutoff 之后的旧令牌一律拒绝（撤销
      // 禁止重用，含从未访问过的旧令牌——见 resolveLegacySession 注释）。
      // 认领成功后返回 sid=legacyId：current 设备标注、撤销其它保留调用者、
      // 登出撤销等全链路与新格式共用同一形状。
      const legacyId = await legacySessionIdOf(payload);
      const issuedAt = Number.isFinite(parsed.iat) ? parsed.iat : 0;
      const resolved = await sessionsApi.resolveLegacySession({ userId: user.id, legacyId, issuedAt });
      if (!resolved.active) return null;
      return { userId: user.id, email: user.email, name: user.name, sid: legacyId };
    } catch { return null; }
  };

  // 登出撤销能力（组合根注入 POST /api/localdev/logout）：verify 后撤销调用者
  // 当前凭证并推进本人 cutoff（治理事件；未认领旧令牌随后一律拒绝）。
  // 无效凭证（签名错/已撤销/非本环境）：不撤销任何东西，正常返回（路由仍
  // 204，幂等）。绝不回显 token。
  const logoutByToken = async token => {
    const user = await verifyToken(token);
    if (!user || !user.sid) return;
    await sessionsApi.logoutSelf(user);
  };

  // ---------- 测试用户 ----------
  const listUsers = async () => (await readJson(usersFile, []))
    .filter(u => u.status !== 'disabled')
    .map(u => ({ id: u.id, email: u.email, name: u.name }));

  const registerUser = async ({ email, name }) => {
    const users = await readJson(usersFile, []);
    const target = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) throw new Error('请输入有效的邮箱地址。');
    if (users.some(u => u.email === target)) return users.find(u => u.email === target); // 幂等
    const user = { id: `localdev-${randomUUID()}`, email: target, name: String(name || target.split('@')[0]).slice(0, 60), status: 'active', createdAt: new Date().toISOString() };
    users.push(user);
    await writeJson(usersFile, users);
    return user;
  };

  // ---------- 组织 / 群组元数据文件存储（PostgREST 语义子集，通用工厂） ----------
  // organizations / organization_members / account_sharings 三表与
  // scripts/organizations-api.mjs 的 select/insert/update/remove 查询形状保持一致，
  // 因此业务规则（管理员校验、邀请、共享、服务器端过滤）完全走原实现。
  // groups / group_members / group_expenses / group_settlements 四表共用同一工厂
  // （scripts/groups-api.mjs），查询形状与组织存储一致。
  const eqValue = (row, key, raw) => {
    let value = raw;
    if (key === 'or') {
      return raw.replace(/^\(/, '').replace(/\)$/, '').split(',').some(condition => {
        const [column, rest] = condition.split('.eq.');
        return String(row[column]) === rest;
      });
    }
    // id=in.(a,b,c) 必须先落 in. 分支：旧写法 value.split(',') 会把 'in.(a' / 'b' / 'c)'
    // 当成三个完整 id，导致 ≥2 个 id 的查询整行丢失（复审 #4）。非 in. 的逗号列表保持原行为。
    if (key === 'id' && value.includes(',') && !value.startsWith('in.')) return value.split(',').includes(String(row.id));
    if (value.startsWith('eq.')) return String(row[key]) === value.slice(3);
    if (value.startsWith('in.')) return value.slice(3).replace(/[()]/g, '').split(',').includes(String(row[key]));
    return true; // 不认识的过滤器与真实 PostgREST 的 select=* 行为一致：不过滤
  };
  const matches = (row, params) => Object.entries(params)
    .filter(([key]) => key !== 'select' && !key.includes('.'))
    .every(([key, value]) => eqValue(row, key, String(value)));

  // 返回一个带 select/insert/update/remove 且形状与 organizations-api.mjs /
  // groups-api.mjs 的 supabase REST 调用兼容的“客户端”——它把这些调用落到本地 JSON 文件。
  // url 形如 /rest/v1/<table>?<query>（localdev 模式下无 host 前缀）。
  // organizations.json 的表结构与行为与抽工厂之前完全一致（重构不改语义）。
  const createRestFileStore = (file, tableNames) => {
    const emptyTables = () => Object.fromEntries(tableNames.map(name => [name, []]));
    const tablesOf = async () => ({ ...emptyTables(), ...(await readJson(file, emptyTables())) });
    const saveTables = async data => writeJson(file, data);
    let queue = Promise.resolve();
    const serialize = task => { queue = queue.then(task, task); return queue; };
    const queryOf = url => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, '');
      const [tablePart, queryPart = ''] = path.replace(/^\/rest\/v1\//, '').split('?');
      const table = tablePart;
      const params = {};
      for (const [key, value] of new URLSearchParams(queryPart)) params[key] = value;
      return { table, params };
    };
    return {
      async select(url) {
        const { table, params } = queryOf(url);
        return serialize(async () => {
          const data = await tablesOf();
          let rows = (data[table] || []).filter(row => matches(row, params));
          if (params.order) {
            const [column, direction] = params.order.split('.');
            rows = [...rows].sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : 1) * (direction === 'desc' ? -1 : 1));
          }
          return rows;
        });
      },
      async insert(url, rows) {
        const { table } = queryOf(url);
        return serialize(async () => {
          const data = await tablesOf();
          const created = (Array.isArray(rows) ? rows : [rows]).map(row => ({ ...row, id: row.id || randomUUID(), created_at: row.created_at || new Date().toISOString() }));
          data[table] = [...(data[table] || []), ...created];
          await saveTables(data);
          return created;
        });
      },
      async update(url, patch) {
        const { table, params } = queryOf(url);
        return serialize(async () => {
          const data = await tablesOf();
          const updated = [];
          data[table] = (data[table] || []).map(row => {
            if (matches(row, params)) { const next = { ...row, ...patch }; updated.push(next); return next; }
            return row;
          });
          await saveTables(data);
          return updated;
        });
      },
      async remove(url) {
        const { table, params } = queryOf(url);
        return serialize(async () => {
          const data = await tablesOf();
          data[table] = (data[table] || []).filter(row => !matches(row, params));
          await saveTables(data);
        });
      },
    };
  };

  // 群组（Together 分账）存储：groups.json 四表，供 scripts/groups-api.mjs 使用。
  const createGroupStore = () => createRestFileStore(groupsFile, ['groups', 'group_members', 'group_expenses', 'group_settlements']);

  // 组织存储：organizations.json 三表（与抽工厂前行为、数据完全一致）。
  const createOrgStore = () => createRestFileStore(orgsFile, ['organizations', 'organization_members', 'account_sharings']);

  // Reports 月报分享链接存储：report-shares.json（扁平记录数组，独立文件，
  // 原子写 + 0600/0700 与本模块其他存储同款）。唯一实现在
  // server/services/report-shares.mjs 的 createReportShareFileStore：
  // list/insert/update/transact 全部走同一串行队列（读-改-写无竞态），
  // transact 提供「检查+写入」原子事务（活跃上限在并发创建下不失效）。
  // 这里只保留导出名与调用方签名的薄委托；业务规则同在该 service 模块。
  const createReportShareStore = () => createReportShareFileStore(reportSharesFile);

  // Settings Profile（本人资料）存储：profiles.json。唯一实现在
  // server/services/profiles.mjs 的 createProfileFileStore（与分享存储同一
  // 原子写/串行队列/transact 纪律）；业务规则（revision 乐观锁/白名单校验）
  // 同在该 service 模块的 createProfilesApi。与 sessionStore 同款纪律：
  // 唯一实例惰性创建后复用——/api/profile 路由与登录/用户列表的显示名解析
  // 必须共用同一条串行队列（两个实例 = 两条队列，读-改-写竞态丢更新）。
  let profileStore = null;
  const createProfileStore = () => (profileStore ||= createProfileFileStore(profilesFile));

  return { usersFile, orgsFile, groupsFile, reportSharesFile, profilesFile, sessionsFile, tokenFor, tokenForSession, verifyToken, logoutByToken, listUsers, registerUser, createOrgStore, createGroupStore, createReportShareStore, createProfileStore, createSessionStore, dataDirectory };
}

export const localdevPaths = { here };
