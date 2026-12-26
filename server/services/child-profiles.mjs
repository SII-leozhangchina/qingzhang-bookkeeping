// server/services/child-profiles.mjs — 孩子档案（Settings 家庭面板「孩子（私人）」）业务规则。
//
// localdev 专属（与 profiles/report-shares 同款接法）：每个登录账号的私有孩子
// 档案（weekly allowances / saving goal / recorded savings / parent-recorded
// child requests），独立 family-kids.json 文件存储，绝不写进账本文档，
// 也绝不读取群组/组织数据——孩子档案相关端点只认「认证 + 属主账号」，
// 群组成员身份（哪怕组长/admin）不授予任何监护人权限（service 层根本没有
// 群组能力可注入，隔离由构造保证，另有 HTTP 集成测试钉死同群组隔离）。
//
// 记录语义（诚实性纪律）：请求决定（approved/half/rejected）是纯粹的记录——
// 不自动改动任何余额/储蓄/零花钱，不模拟资金变动；决定写入后 exactly once
//（服务端强制不可再改：再次决定一律 409，即使 revision 相符）。
//
// 并发安全（AGENTS.md revision 乐观锁语义）：
//   - childProfile.revision：PATCH /api/family-kids/profiles/:id 必须携带
//     expectedRevision，不匹配 → 409；「读取 → 校验 → 写盘」整体在
//     store.transact 的串行队列内，并发写不可能互相覆盖。
//   - request.revision：decision 必须携带 expectedRevision（请求的版本号）。
//   - savings 追加式（append-only，无 read-modify-write 字段），transact 内
//     原子追加即可，无需 revision。
//
// 金额口径（与 dist/shared/ledger-rules.cjs 完全一致）：金额是数字，精度
// 以「分」为单位（cents = Math.round(n * 100)），落盘前归一到分。half 批准
// 的 decidedAmount = Math.round(cents(amount) / 2) / 100（分的一半四舍五入，
// 测试钉死：10 → 5；10.01 → 5.01；33.33 → 16.67；0.03 → 0.02；0.01 → 0.01）。
//
// 能力注入：{ store, now, today }。store 唯一实现是本模块导出的
// createChildProfilesFileStore(filePath)（原子写：临时文件 + rename；list/
// transact 同一串行队列）；组合根（server.mjs）直接以数据目录路径构造，
// 测试直接用本工厂——生产与测试同一套存储、同一条队列。now/today 由组合根
// 注入真实时钟（核心不藏 Date.now()，与 dist/scout.js 纪律一致）。
//
// 错误协议与 profiles/report-shares service 一致：已知业务失败 throw
// { status, message }（中文文案），由 feature 的 run 翻译成响应描述符；
// 意外异常交给 dispatch 500。

import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';

// ---------- 白名单与上限（服务端权威，拒绝一切白名单外字段） ----------
const PROFILE_NAME_MAX = 40;
const LABEL_MAX = 40;
const NOTE_MAX = 200;
const AMOUNT_MAX = 1e12;          // 与 ledger-rules validateBackup 的金额上限同款
const MAX_PROFILES_PER_USER = 20;
const MAX_ALLOWANCES_PER_PROFILE = 14;  // 一周 7 天 × 上下午也足够，防文件膨胀
const MAX_SAVINGS_PER_PROFILE = 999;
const MAX_REQUESTS_PER_PROFILE = 999;
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6]; // 0=周日（与 JS Date.getDay 一致）
const OUTCOMES = ['approved', 'half', 'rejected'];
const STATUSES = ['pending', 'approved', 'half', 'rejected'];
const ALLOWANCE_KEYS = ['id', 'amount', 'weekday', 'label'];
const GOAL_KEYS = ['label', 'targetAmount'];

const isPlainObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const fail = (status, message) => { throw { status, message }; };
const conflict = (message = '档案已被其他会话更新，请刷新后重试。') => fail(409, message);

// 金额（分口径，严格校验）：必须严格是正数 number——true/false、对象、数组、
// 字符串、NaN、0、负数、超过 2 位小数（分精度）一律 400。超过 2 位小数的判定
// 用「分还原往返一致性」：Math.round(n*100)/100 必须在浮点意义下精确等于原值
//（合法两位小数的 double 往返恒相等；0.1+0.2 这类展开超两位的值往返必不等）。
// 返回归一到分的数字。
export function moneyAmountOf(value, { field = '金额' } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(400, `${field}需为大于 0 的数字（最多两位小数）。`);
  const cents = Math.round(value * 100);
  if (cents / 100 !== value) fail(400, `${field}最多支持两位小数。`);
  if (cents <= 0) fail(400, `${field}需大于 0。`);
  if (cents > AMOUNT_MAX) fail(400, `${field}超出上限。`);
  return cents / 100;
}

// half 批准的取整规则（分的一半四舍五入；测试钉死具体值）。
export function halfOf(amount) {
  return Math.round(Math.round(Number(amount) * 100) / 2) / 100;
}

// 日期校验（YYYY-MM-DD，与 ledger-rules.validDate 同一判定）。
export function isValidDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(value))
    && new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value;
}

const cleanText = (value, max, field) => {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') fail(400, `${field}需为文本。`); // true/数字/对象/数组一律拒绝
  if (value.length > max) fail(400, `${field}需不超过 ${max} 个字符。`);
  return value;
};

// 严格姓名校验：必须严格是 string（true/数字/对象/数组一律 400），再按长度校验。
const requireName = (value, field, max) => {
  if (typeof value !== 'string') fail(400, `${field}需为文本。`);
  const name = value.trim();
  if (!name || name.length > max) fail(400, `${field}需为 1 至 ${max} 个字符。`);
  return name;
};

// ---------- 校验（每条路由一份白名单；expectedRevision 非负整数） ----------
export function validateCreateBody(body) {
  if (!isPlainObject(body)) fail(400, '请求格式无效。');
  for (const key of Object.keys(body)) {
    if (!['name'].includes(key)) fail(400, '孩子档案包含不支持的字段。');
  }
  return { name: requireName(body.name, '孩子姓名', PROFILE_NAME_MAX) };
}

export function validateAllowances(list) {
  if (!Array.isArray(list)) fail(400, 'weeklyAllowances 需为数组。');
  if (list.length > MAX_ALLOWANCES_PER_PROFILE) fail(400, `每周零花钱规则最多 ${MAX_ALLOWANCES_PER_PROFILE} 条。`);
  return list.map(item => {
    if (!isPlainObject(item)) fail(400, '零花钱规则格式无效。');
    for (const key of Object.keys(item)) {
      if (!ALLOWANCE_KEYS.includes(key)) fail(400, '零花钱规则包含不支持的字段。');
    }
    if (!WEEKDAYS.includes(item.weekday) || !Number.isInteger(item.weekday)) fail(400, '星期需为 0（周日）至 6（周六）的整数。');
    return {
      id: typeof item.id === 'string' && item.id ? item.id : randomUUID(),
      amount: moneyAmountOf(item.amount, { field: '零花钱金额' }),
      weekday: item.weekday,
      label: cleanText(item.label, LABEL_MAX, '零花钱名称'),
    };
  });
}

export function validateGoal(goal) {
  if (goal === null || goal === undefined) return null;
  if (!isPlainObject(goal)) fail(400, 'savingGoal 格式无效。');
  for (const key of Object.keys(goal)) {
    if (!GOAL_KEYS.includes(key)) fail(400, '储蓄目标包含不支持的字段。');
  }
  return {
    label: cleanText(goal.label, LABEL_MAX, '储蓄目标名称'),
    targetAmount: moneyAmountOf(goal.targetAmount, { field: '储蓄目标金额' }),
  };
}

export function validateUpdateBody(body) {
  if (!isPlainObject(body)) fail(400, '请求格式无效。');
  for (const key of Object.keys(body)) {
    if (!['name', 'weeklyAllowances', 'savingGoal', 'expectedRevision'].includes(key)) fail(400, '孩子档案包含不支持的字段。');
  }
  if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) {
    fail(400, 'expectedRevision 需为非负整数（乐观锁版本号）。');
  }
  const patch = { expectedRevision: body.expectedRevision };
  if (body.name !== undefined) patch.name = requireName(body.name, '孩子姓名', PROFILE_NAME_MAX);
  if (body.weeklyAllowances !== undefined) patch.weeklyAllowances = validateAllowances(body.weeklyAllowances);
  if (body.savingGoal !== undefined) patch.savingGoal = validateGoal(body.savingGoal);
  return patch;
}

export function validateSavingBody(body) {
  if (!isPlainObject(body)) fail(400, '请求格式无效。');
  for (const key of Object.keys(body)) {
    if (!['amount', 'note', 'date'].includes(key)) fail(400, '储蓄记录包含不支持的字段。');
  }
  const date = body.date === undefined || body.date === null || body.date === '' ? null : body.date;
  if (date !== null && !isValidDate(date)) fail(400, '储蓄日期需为 YYYY-MM-DD 格式。');
  return {
    amount: moneyAmountOf(body.amount, { field: '储蓄金额' }),
    note: cleanText(body.note, NOTE_MAX, '储蓄备注'),
    date: date !== null ? date : null, // null = 服务端按当天落（now 注入）
  };
}

export function validateRequestBody(body) {
  if (!isPlainObject(body)) fail(400, '请求格式无效。');
  for (const key of Object.keys(body)) {
    if (!['amount', 'note'].includes(key)) fail(400, '请求记录包含不支持的字段。');
  }
  return {
    amount: moneyAmountOf(body.amount, { field: '请求金额' }),
    note: cleanText(body.note, NOTE_MAX, '请求备注'),
  };
}

export function validateDecisionBody(body) {
  if (!isPlainObject(body)) fail(400, '请求格式无效。');
  for (const key of Object.keys(body)) {
    if (!['outcome', 'expectedRevision'].includes(key)) fail(400, '决定包含不支持的字段。');
  }
  if (!OUTCOMES.includes(body.outcome)) fail(400, '决定需为 approved / half / rejected。');
  if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) {
    fail(400, 'expectedRevision 需为非负整数（乐观锁版本号）。');
  }
  return { outcome: body.outcome, expectedRevision: body.expectedRevision };
}

// ---------- API（业务规则；并发判定在 transact 临界区内） ----------
export function createChildProfilesApi({ store, now = () => Date.now(), today = () => new Date(now()).toISOString().slice(0, 10) }) {
  const isoOf = value => {
    const parsed = typeof value === 'number' ? value : Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : String(value ?? '');
  };

  const publicProfile = profile => ({
    id: profile.id,
    name: profile.name,
    weeklyAllowances: (profile.weeklyAllowances || []).map(item => ({ ...item })),
    savingGoal: profile.savingGoal ? { ...profile.savingGoal } : null,
    revision: profile.revision,
    createdAt: isoOf(profile.createdAt),
    updatedAt: isoOf(profile.updatedAt),
  });
  const publicSaving = saving => ({ id: saving.id, profileId: saving.profileId, amount: saving.amount, note: saving.note || '', date: saving.date, createdAt: isoOf(saving.createdAt) });
  const publicRequest = request => ({
    id: request.id,
    profileId: request.profileId,
    amount: request.amount,
    note: request.note || '',
    status: request.status,
    decidedAmount: request.decidedAmount === undefined || request.decidedAmount === null ? null : request.decidedAmount,
    decidedAt: request.decidedAt ? isoOf(request.decidedAt) : null,
    revision: request.revision,
    createdAt: isoOf(request.createdAt),
    updatedAt: isoOf(request.updatedAt),
  });

  // 「读取 → 校验 → 写盘」整体在串行事务内（与 profiles service 同一原子性）。
  async function transactUser(userId, fn) {
    const persisted = await store.transact(records => {
      const index = records.findIndex(item => item.userId === userId);
      const record = index >= 0 ? records[index] : null;
      const next = fn(record ? structuredClone(record) : null);
      if (next === null) return undefined; // 未命中 → 不写盘（fn 已抛错或返回 null）
      if (index >= 0) {
        const copy = [...records];
        copy[index] = next;
        return copy;
      }
      return [...records, next];
    });
    return persisted.find(item => item.userId === userId);
  }

  const ensureRecord = (record, userId) => {
    if (record) return record;
    return { userId, profiles: [], savings: [], requests: [], createdAt: isoOf(now()), updatedAt: isoOf(now()) };
  };

  const findProfile = (record, profileId) => {
    const profile = (record.profiles || []).find(item => item.id === profileId);
    if (!profile) fail(404, '未找到该孩子档案。');
    return profile;
  };

  async function listKids(user) {
    if (!user?.userId) fail(401, '登录状态无效。');
    const records = await store.list();
    const record = records.find(item => item.userId === user.userId);
    return {
      profiles: record ? (record.profiles || []).map(publicProfile) : [],
      savings: record ? (record.savings || []).map(publicSaving) : [],
      requests: record ? (record.requests || []).map(publicRequest) : [],
    };
  }

  async function createProfile(user, body) {
    if (!user?.userId) fail(401, '登录状态无效。');
    const payload = validateCreateBody(body);
    const at = isoOf(now());
    const saved = await transactUser(user.userId, record => {
      const target = ensureRecord(record, user.userId);
      if ((target.profiles || []).length >= MAX_PROFILES_PER_USER) fail(400, `每个账号最多 ${MAX_PROFILES_PER_USER} 个孩子档案。`);
      target.profiles = [...(target.profiles || []), {
        id: randomUUID(),
        name: payload.name,
        weeklyAllowances: [],
        savingGoal: null,
        revision: 1,
        createdAt: at,
        updatedAt: at,
      }];
      target.updatedAt = at;
      return target;
    });
    const created = (saved.profiles || [])[saved.profiles.length - 1];
    return publicProfile(created);
  }

  async function updateProfile(user, profileId, body) {
    if (!user?.userId) fail(401, '登录状态无效。');
    const payload = validateUpdateBody(body);
    const at = isoOf(now());
    const saved = await transactUser(user.userId, record => {
      const target = ensureRecord(record, user.userId);
      const profile = findProfile(target, profileId); // 属主过滤后查不到 → 404（不泄露他人档案存在性）
      if (Number(profile.revision) !== payload.expectedRevision) conflict();
      const next = { ...profile };
      if (payload.name !== undefined) next.name = payload.name;
      if (payload.weeklyAllowances !== undefined) next.weeklyAllowances = payload.weeklyAllowances;
      if (payload.savingGoal !== undefined) next.savingGoal = payload.savingGoal;
      next.revision = Number(profile.revision) + 1;
      next.updatedAt = at;
      target.profiles = (target.profiles || []).map(item => (item.id === profileId ? next : item));
      target.updatedAt = at;
      return target;
    });
    return publicProfile((saved.profiles || []).find(item => item.id === profileId));
  }

  async function addSaving(user, profileId, body) {
    if (!user?.userId) fail(401, '登录状态无效。');
    const payload = validateSavingBody(body);
    const at = isoOf(now());
    const saved = await transactUser(user.userId, record => {
      const target = ensureRecord(record, user.userId);
      findProfile(target, profileId);
      const forProfile = (target.savings || []).filter(item => item.profileId === profileId);
      if (forProfile.length >= MAX_SAVINGS_PER_PROFILE) fail(400, `每个孩子档案最多 ${MAX_SAVINGS_PER_PROFILE} 条储蓄记录。`);
      const created = {
        id: randomUUID(),
        profileId,
        amount: payload.amount,
        note: payload.note,
        date: payload.date || today(),
        createdAt: at,
      };
      target.savings = [...(target.savings || []), created];
      target.updatedAt = at;
      return target;
    });
    return publicSaving((saved.savings || [])[saved.savings.length - 1]);
  }

  async function createRequest(user, profileId, body) {
    if (!user?.userId) fail(401, '登录状态无效。');
    const payload = validateRequestBody(body);
    const at = isoOf(now());
    const saved = await transactUser(user.userId, record => {
      const target = ensureRecord(record, user.userId);
      findProfile(target, profileId);
      const forProfile = (target.requests || []).filter(item => item.profileId === profileId);
      if (forProfile.length >= MAX_REQUESTS_PER_PROFILE) fail(400, `每个孩子档案最多 ${MAX_REQUESTS_PER_PROFILE} 条请求。`);
      const created = {
        id: randomUUID(),
        profileId,
        amount: payload.amount,
        note: payload.note,
        status: 'pending',
        decidedAmount: null,
        decidedAt: null,
        revision: 1,
        createdAt: at,
        updatedAt: at,
      };
      target.requests = [...(target.requests || []), created];
      target.updatedAt = at;
      return target;
    });
    return publicRequest((saved.requests || [])[saved.requests.length - 1]);
  }

  async function decideRequest(user, requestId, body) {
    if (!user?.userId) fail(401, '登录状态无效。');
    const payload = validateDecisionBody(body);
    const at = isoOf(now());
    const saved = await transactUser(user.userId, record => {
      const target = ensureRecord(record, user.userId);
      const request = (target.requests || []).find(item => item.id === requestId);
      if (!request) fail(404, '未找到该请求。'); // 属主过滤后查不到 → 404（不泄露他人请求存在性）
      if (request.status !== 'pending') conflict('该请求已做出决定，不可再次决定。'); // exactly once：服务端强制
      if (Number(request.revision) !== payload.expectedRevision) conflict('请求已被其他会话更新，请刷新后重试。');
      const next = {
        ...request,
        status: payload.outcome,
        // 记录语义：决定不改动任何余额/储蓄/零花钱——只写决定本身。
        decidedAmount: payload.outcome === 'approved' ? request.amount : payload.outcome === 'half' ? halfOf(request.amount) : 0,
        decidedAt: at,
        revision: Number(request.revision) + 1,
        updatedAt: at,
      };
      target.requests = (target.requests || []).map(item => (item.id === requestId ? next : item));
      target.updatedAt = at;
      return target;
    });
    return publicRequest((saved.requests || []).find(item => item.id === requestId));
  }

  return { listKids, createProfile, updateProfile, addSaving, createRequest, decideRequest };
}

// ---------- 文件存储（唯一实现；原子写：临时文件 + rename；串行队列防读-改-写竞态） ----------
// 与 server/services/profiles.mjs 的 createProfileFileStore 同一纪律（仓库现有
// 恢复策略）：写盘先落同目录临时文件（0600），rename 原子替换，失败清理临时
// 文件；list/transact 走同一 Promise 串行队列；fn 抛错则不写盘、错误原样传播；
// 文件缺失 → 空数组；JSON 损坏 → 抛错拒绝继续（绝不覆盖损坏文件——坏文件
// 原样保留，可删除/修复后重新初始化）。
export function createChildProfilesFileStore(filePath) {
  const readRecords = async () => {
    let raw;
    try { raw = await readFile(filePath, 'utf8'); }
    catch (error) { if (error?.code === 'ENOENT') return []; throw error; }
    try { return JSON.parse(raw); }
    catch (error) {
      throw new Error(`孩子档案存储文件损坏，拒绝继续（避免覆盖原文件）：${filePath}（${error.message}）。可删除该文件后重新初始化。`);
    }
  };
  const writeRecords = async records => {
    await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
    const temporary = `${filePath}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
    try {
      await writeFile(temporary, JSON.stringify(records, null, 2), { mode: 0o600 });
      await rename(temporary, filePath);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  };
  let queue = Promise.resolve();
  const serialize = task => { queue = queue.then(task, task); return queue; };
  return {
    async list() {
      return serialize(async () => (await readRecords()).map(record => ({ ...record })));
    },
    async transact(fn) {
      return serialize(async () => {
        const records = await readRecords();
        const next = await fn(records.map(record => ({ ...record })));
        if (next === undefined || next === null) return records.map(record => ({ ...record }));
        await writeRecords(next);
        return next.map(record => ({ ...record }));
      });
    },
  };
}

export const CHILD_PROFILE_LIMITS = Object.freeze({
  PROFILE_NAME_MAX, LABEL_MAX, NOTE_MAX, AMOUNT_MAX,
  MAX_PROFILES_PER_USER, MAX_ALLOWANCES_PER_PROFILE, MAX_SAVINGS_PER_PROFILE, MAX_REQUESTS_PER_PROFILE,
  WEEKDAYS, OUTCOMES, STATUSES,
});
