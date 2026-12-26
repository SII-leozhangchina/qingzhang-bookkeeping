// =========================================================
// pages/organizations/snapshot.js — 账户共享概览的会话级只读快照
// （stale-while-revalidate 的存储半边；页面只管渲染与失效时机）
//
//  - sessionStorage（标签页级，关标签即清）；不写 localStorage/IndexedDB，
//    不挂个人账本设备缓存开关（settings/data.js cache.note 口径）。
//  - 最小字段：只存概览卡片实际渲染的已授权显示字段；绝不存邀请码、
//    交易明细行、筛选 JSON 或完整响应体。写入只在整段请求全部成功后。
//  - 键与记录绑定 = 已验证 userId + 环境（localdev/cloud）+ 稳定会话 id
//    （cloud 取已验证会话 token 的 session_id claim，仅区分会话不作认证；
//    localdev 取登录响应 sessionId）+ orgId。不持久化令牌或其散列。
//    读取复核记录内绑定与 TTL（4 小时：共享余额随时变化，数小时内旧
//    概览仍可参考，更旧宁可回到冷加载等待态）。任一不符 → 删条目返 null。
//  - 「最近社区」指针（同用户+环境+会话绑定、同 TTL）：裸 #/organizations
//    刷新时在 list 未返回前也能预览上次社区；撤权/离开时清除。
//  - 所有存储访问包 try/catch（含首次取 sessionStorage 的 SecurityError）：
//    存储被禁时降级为无快照，服务端渲染照常。
//
// §7 零相对依赖：storage 经参数注入（测试传合成替身）。
// =========================================================

export const ORG_SNAPSHOT_PROTOCOL_VERSION = 2;
export const ORG_SNAPSHOT_PREFIX = 'qzcoffer-org-snapshot:';
export const ORG_SNAPSHOT_TTL_MS = 4 * 60 * 60 * 1000;

const str = value => (typeof value === 'string' ? value : '');
const VISIBILITY = new Set(['none', 'all', 'filtered']);
const BALANCE_VISIBILITY = new Set(['none', 'visible']);
const FILTER_MODE = new Set(['existing', 'rolling']);

// 概览卡片（renderOrgTabBody overview 分支）实际消费的显示字段白名单。
export function buildOverviewSnapshot({ detail, visible }) {
  const accounts = Array.isArray(visible?.accounts) ? visible.accounts : [];
  const sharings = (Array.isArray(detail?.sharings) ? detail.sharings : []).map(s => {
    const item = accounts.find(a => a && a.ownerId === s.ownerId && a.account && a.account.id === s.accountId);
    return {
      ownerId: str(s.ownerId),
      ownerEmail: str(s.ownerEmail),
      accountId: str(s.accountId),
      accountName: str(s.accountName),
      currency: str(s.currency),
      detailVisibility: VISIBILITY.has(s.detailVisibility) ? s.detailVisibility : 'none',
      balanceVisibility: BALANCE_VISIBILITY.has(s.balanceVisibility) ? s.balanceVisibility : 'none',
      filterMode: FILTER_MODE.has(s.filterMode) ? s.filterMode : 'rolling',
      // 仅共享设置 visible 且服务端给出数值时保留；否则 null（按已隐藏渲染）。
      balance: s.balanceVisibility === 'visible' && item && typeof item.balance === 'number' && Number.isFinite(item.balance) ? item.balance : null,
    };
  });
  return { name: str(detail?.name), sharings };
}

function defaultStorage() {
  try { return globalThis.sessionStorage ?? null; } catch { return null; } // SecurityError 等
}

export function createOrgSnapshotStore(env = {}) {
  const storage = env.storage !== undefined ? env.storage : defaultStorage();
  const now = env.now || (() => Date.now());
  const ttl = Number.isFinite(env.ttlMs) && env.ttlMs > 0 ? env.ttlMs : ORG_SNAPSHOT_TTL_MS;

  // binding = { userId, env:'localdev'|'cloud', sessionId, orgId? }；
  // sessionId 必须是稳定会话标识（非令牌）。缺任一 → null（不读不写）。
  function bindingOf(binding) {
    if (!binding || !binding.userId || !binding.sessionId) return null;
    const environment = binding.env === 'cloud' ? 'cloud' : binding.env === 'localdev' ? 'localdev' : null;
    if (!environment) return null;
    return { userId: String(binding.userId), env: environment, sessionId: String(binding.sessionId), orgId: binding.orgId ? String(binding.orgId) : null };
  }
  const scopeOf = b => `${encodeURIComponent(b.userId)}:${b.env}:${encodeURIComponent(b.sessionId)}`;
  const keyOf = b => `${ORG_SNAPSHOT_PREFIX}${scopeOf(b)}:${encodeURIComponent(b.orgId)}`;
  const lastKeyOf = b => `${ORG_SNAPSHOT_PREFIX}${scopeOf(b)}:last`;

  function removeKey(key) { try { storage?.removeItem(key); } catch { /* 不阻断 */ } }
  function readRecord(key) {
    let record = null;
    try { record = JSON.parse(storage.getItem(key) || 'null'); } catch { record = null; }
    return record && typeof record === 'object' ? record : null;
  }
  const fresh = record => Number.isFinite(record.storedAt) && now() - record.storedAt >= 0 && now() - record.storedAt <= ttl;
  const boundTo = (record, b) => record.v === ORG_SNAPSHOT_PROTOCOL_VERSION
    && record.userId === b.userId && record.env === b.env && record.sessionId === b.sessionId;

  function load(binding) {
    const b = bindingOf(binding);
    if (!b || !b.orgId || !storage) return null;
    const key = keyOf(b);
    const record = readRecord(key);
    if (!record) return null;
    if (!fresh(record) || !boundTo(record, b) || record.orgId !== b.orgId
      || !record.overview || typeof record.overview !== 'object' || !Array.isArray(record.overview.sharings)) {
      removeKey(key);
      return null;
    }
    return { overview: record.overview, storedAt: record.storedAt };
  }

  function save(binding, overview) {
    const b = bindingOf(binding);
    if (!b || !b.orgId || !storage || !overview || !Array.isArray(overview.sharings)) return false;
    const record = {
      v: ORG_SNAPSHOT_PROTOCOL_VERSION,
      userId: b.userId, env: b.env, sessionId: b.sessionId, orgId: b.orgId,
      storedAt: now(), overview: { name: str(overview.name), sharings: overview.sharings },
    };
    try {
      storage.setItem(keyOf(b), JSON.stringify(record));
      storage.setItem(lastKeyOf(b), JSON.stringify({ v: ORG_SNAPSHOT_PROTOCOL_VERSION, userId: b.userId, env: b.env, sessionId: b.sessionId, orgId: b.orgId, storedAt: record.storedAt }));
      return true;
    } catch { return false; }
  }

  // 最近社区指针（裸路由刷新用）：同绑定 + TTL 复核；失效即删。
  function loadLastOrgId(binding) {
    const b = bindingOf(binding);
    if (!b || !storage) return null;
    const key = lastKeyOf(b);
    const record = readRecord(key);
    if (!record) return null;
    if (!fresh(record) || !boundTo(record, b) || !record.orgId) { removeKey(key); return null; }
    return String(record.orgId);
  }

  function drop(binding) {
    const b = bindingOf(binding);
    if (!b || !storage) return;
    if (b.orgId) {
      removeKey(keyOf(b));
      const last = loadLastOrgId(b);
      if (last === b.orgId) removeKey(lastKeyOf(b));
    }
  }

  // 会话级失效（list 401/403/404 等）：删该用户+环境+会话的全部条目。
  function dropSession(binding) {
    const b = bindingOf(binding);
    if (!b || !storage) return;
    const prefix = `${ORG_SNAPSHOT_PREFIX}${scopeOf(b)}:`;
    try {
      const keys = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (typeof key === 'string' && key.startsWith(prefix)) keys.push(key);
      }
      keys.forEach(removeKey);
    } catch { /* 存储不可用时无事可做 */ }
  }

  // fresh list 成功后的对账：删除该会话下不在成员列表中的社区快照。
  function pruneToMembers(binding, memberOrgIds) {
    const b = bindingOf(binding);
    if (!b || !storage) return;
    const members = new Set((memberOrgIds || []).map(String));
    const prefix = `${ORG_SNAPSHOT_PREFIX}${scopeOf(b)}:`;
    try {
      const keys = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (typeof key === 'string' && key.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) {
        const record = readRecord(key);
        if (!record || !boundTo(record, b) || !record.orgId || !members.has(String(record.orgId))) removeKey(key);
      }
    } catch { /* 不阻断 */ }
  }

  function clearAll() {
    if (!storage) return;
    try {
      const keys = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (typeof key === 'string' && key.startsWith(ORG_SNAPSHOT_PREFIX)) keys.push(key);
      }
      keys.forEach(removeKey);
    } catch { /* 不阻断 */ }
  }

  return { load, save, loadLastOrgId, drop, dropSession, pruneToMembers, clearAll };
}