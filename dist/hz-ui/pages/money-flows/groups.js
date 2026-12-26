// =========================================================
// pages/money-flows/groups.js — Money Flows 群组数据层（本人视角，只读）
//
// 与集成方约定的导出契约（GROUPS_CONTRACT_VERSION = 1）：
//   createGroupsData({ groupFetch, getPeriod, getCurrentUserId? })
//     → { load(), snapshot(), invalidate(), dispose() }
//   snapshot() → { status:'idle'|'loading'|'ready'|'partial'|'error',
//                  groups:[GroupView], errors:[{groupId, name?, code, message}] }
//   GroupView = { id, name, currency, memberCount, scope:'shared',
//                 paidCents, shareCents, settledInCents, settledOutCents,
//                 pendingCents, asOf }
//
// 数据口径（服务端 server/services/groups.mjs 真实契约，整数分运算）：
//  - groupFetch = context.groupFetch（legacy-adapter.makeGroupFetch(orgFetch)）：
//    签名 (path, options) => Promise<已解析 JSON>，鉴权头自带，失败抛
//    Error(message)。本模块只 GET '/api/groups' 与 '/api/groups/:id'，
//    绝不构造他人身份、绝不请求他人账本端点、绝不写入。
//  - 列表 myGroups：{ groups:[{id,name,kind,currency,memberCount,myRole,myNet}] }，
//    不带 expenses/settlements → 逐组补拉详情（reports 页 ensureGroups 同款）。
//  - 详情 groupDetail：expenses[] = { paid_by, amount(元), date:'YYYY-MM-DD',
//    split_mode, split:{ members:[ids] | shares:{id:整数分} | amounts:{id:元} } }；
//    settlements[] = { from, to, amount(元), method, settledAt:ISO }；
//    net{userId} 单位元。本人份额（裁定 #1/#2/#3）：
//    even —— 逐笔照该 expense.split.members 本身的持久化顺序（服务端
//      groups.mjs:149 = 创建时存储 shares 的 Object.keys 插入序，历史成员序），
//      用 QingZhangGroupSettle.sharesOf 以该数组原序重推导（余分给前
//      amount%n 个）；绝不用当前 active 成员表过滤/重排历史分摊（离组
//      成员仍承担其历史份额，不转嫁留守者）。split.members 缺席/空 →
//      本人份额 0（不臆测）。
//    shares —— 直取 split.shares[本人] 已分配整数分，绝不按权重乘除/归一化。
//    exact —— 只对本人 split.amounts[本人] 元→toCents 整数分，不碰他人
//      金额（他人缺失/非法不影响本人；本人缺失/非法按服务端 sharesOf
//      语义跳过 = 0）。
//  - pendingCents 符号与服务端 netBalances 对齐（正=待收/他人欠我）：
//    Σ(date≤to 的本人实付−本人份额) + Σ(settledAt≤to 的本人已付还款−已收还款)。
//  - 期间窗口 paid/share/settled 只计 [from,to]（expense.date 字符串比较；
//    settlement.settledAt 取本地日历日前 10 位，与 group 页展示同口径）。
//  - 各群组按自身币种，绝不跨组/跨币种合并；不缓存他人明细 beyond 服务端
//    返回的本人可见数据（快照只保留本人聚合整数分）。
//
// 失败隔离：列表失败 → status:'error' + errors[{groupId:null}]；单组详情
// 失败 → 该组进 errors（带列表可得 name），其余组照常，status:'partial'。
// code 供 C 的 i18n 映射（list-failed / detail-failed / no-user /
// no-group-fetch / invalid-period），message 保留原始错误文案。
//
// 缓存与守卫：原始详情按「身份 + 期间 + 数据版本」键缓存（userId|from|to|
// period + 组 id 集合 + memberCount + myNet×100 指纹）；同（身份+期间）重复
// load 幂等（loading/ready/partial/error 终态一律短路，重试须显式
// invalidate）；身份或期间变化（getCurrentUserId/getPeriod 与缓存绑定不同，
// 期间 from/to/period 全等才算同）→ snapshot/load 立即清旧状态（回 idle，
// 绝不吐旧账号/旧期间 groups/errors），在途响应落地前双验「当前身份+期间
// === 发起绑定」，不符即丢弃（同 dispose 守卫）。invalidate 即清全部缓存
// 与状态（旧视图任何路径不再可见）。snapshot 纯同步只读绝不发请求：
// 首帧/加载中/绑定不匹配一律 idle|loading + 空 groups/errors（取数由 C
// 在 render 时调 load()）。
//
// 本人 id：优先 getCurrentUserId()（C 注入 store.getSyncFlags().currentUserId，
// store.js:363）；缺省从鉴权上下文推断（group 页 orgUserId 同款：localdev 用
// QingZhangLocalDevAuth.currentUser().id，否则 QingZhangAuth）；再兜底宿主
// QingZhangHzAppRouter.store。皆无 → 'error' + no-user，绝不编造数据。
//
// §7 零相对依赖：不 import 兄弟模块；依赖经 window.*/globalThis 与注入参数。
// =========================================================

export const GROUPS_CONTRACT_VERSION = 1;

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const validPeriod = p => Boolean(p && DAY_RE.test(String(p.from || '')) && DAY_RE.test(String(p.to || '')) && String(p.from) <= String(p.to));
// 期间键含 period 标签（from/to/period 全等才算同期间，最终裁定）。
const periodKeyOf = p => `${p.from}|${p.to}|${p.period ?? ''}`;

// 元→整数分（group-settle.toCents 缺席时同式兜底；最多两位小数，字符串拼分，
// 绝不浮点乘 100 累加）。非法输入返回 null。
function fallbackToCents(value) {
  const text = String(value ?? '').trim();
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const negative = text.startsWith('-');
  const [whole, decimal = ''] = text.replace('-', '').split('.');
  const cents = Number(whole) * 100 + Number((decimal + '00').slice(0, 2));
  return negative ? -cents : cents;
}
function toCents(value) {
  const settle = host().QingZhangGroupSettle;
  if (settle && typeof settle.toCents === 'function') return settle.toCents(value);
  return fallbackToCents(value);
}

// 本人份额（整数分）：detail 投影行 { split_mode, split, amount(元) }。
//  - shares：split.shares 即存储层已分配整数分（写入时 sharesOf 的结果），
//    直取本人份，绝不按权重乘除/归一化（裁定 #2：高额浮点误差；与服务端
//    netBalances 用存储 shares 完全一致，总和与 amount 有尾差也照原值）。
//  - exact：只对本人 split.amounts[本人] 元 → toCents 整数分（裁定 #3），
//    不读他人金额；本人缺失/非法 → 0（服务端 sharesOf exact 跳过语义）。
//  - even：逐笔照 expense.split.members 本身的持久化顺序（裁定 #1：服务端
//    groups.mjs:149 = 创建时存储 shares 键插入序 = 历史成员序，含已离组
//    成员）。sharesOf 以该数组原序为 memberIds（chosen=ordered=原序，
//    余分给前 amount%n 个），绝不用当前 active 成员表过滤/重排——离组
//    成员仍承担历史份额，本人份额不被转嫁放大。split.members 缺席/空 → 0。
function myShareCentsOf(expense, userId) {
  const mode = expense?.split_mode || '';
  const split = expense.split || {};
  const key = String(userId);
  if (mode === 'shares') {
    const direct = split.shares ? split.shares[key] : undefined;
    return Number.isSafeInteger(direct) && direct > 0 ? direct : 0;
  }
  if (mode === 'exact') {
    const cents = toCents(split.amounts ? split.amounts[key] : undefined);
    return Number.isSafeInteger(cents) && cents > 0 ? cents : 0;
  }
  if (mode !== 'even') return 0;
  const settle = host().QingZhangGroupSettle;
  if (!settle || typeof settle.sharesOf !== 'function') return 0;
  const amountCents = toCents(expense.amount);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) return 0;
  if (!Array.isArray(split.members) || !split.members.length) return 0;
  const keys = split.members.map(String); // 持久化原序，不过滤不重排
  const shares = settle.sharesOf({ mode: 'even', split: { members: keys } }, amountCents, keys);
  const value = shares[key];
  return Number.isSafeInteger(value) ? value : 0;
}

// settlement.settledAt（ISO）→ 本地日历日（与 group 页 toLocaleString 展示同口径）。
function settledDayOf(settlement) {
  const raw = settlement?.settledAt;
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw).slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 单组聚合 → GroupView（全部整数分，本人视角）。
function groupViewOf(listItem, detail, userId, period) {
  const memberIds = (Array.isArray(detail.members) ? detail.members : [])
    .filter(m => m && m.status === 'active')
    .map(m => String(m.userId));
  let paidCents = 0, shareCents = 0, pendingCents = 0;
  for (const expense of (Array.isArray(detail.expenses) ? detail.expenses : [])) {
    const date = String(expense?.date || '');
    if (!DAY_RE.test(date) || date > period.to) continue; // 截至期末（含 to），之后不计
    const amountCents = toCents(expense.amount);
    const paid = Number.isSafeInteger(amountCents) && String(expense.paid_by) === String(userId) ? amountCents : 0;
    const share = myShareCentsOf(expense, userId);
    pendingCents += paid - share; // 期间前历史照常累计进 pending
    if (date >= period.from) { paidCents += paid; shareCents += share; }
  }
  let settledInCents = 0, settledOutCents = 0;
  for (const settlement of (Array.isArray(detail.settlements) ? detail.settlements : [])) {
    const day = settledDayOf(settlement);
    if (!DAY_RE.test(day) || day > period.to) continue;
    const amountCents = toCents(settlement.amount);
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) continue;
    const isIn = String(settlement.to) === String(userId);
    const isOut = String(settlement.from) === String(userId);
    // 符号照 netBalances：from（还款人）净额 +amount，to（收款人）−amount。
    if (isOut) pendingCents += amountCents;
    if (isIn) pendingCents -= amountCents;
    if (day >= period.from) {
      if (isIn) settledInCents += amountCents;
      if (isOut) settledOutCents += amountCents;
    }
  }
  return {
    id: String(listItem.id),
    name: String(detail.name ?? listItem.name ?? ''),
    currency: String(detail.currency || listItem.currency || 'CNY'),
    memberCount: Number.isInteger(listItem.memberCount) ? listItem.memberCount : memberIds.length,
    scope: 'shared',
    paidCents, shareCents, settledInCents, settledOutCents, pendingCents,
    asOf: period.to,
  };
}

// 组数据版本指纹：身份 + 期间（from/to/period 全等）+ id 集合 + memberCount +
// myNet×100（net 变 ⇒ 详情数据变；userId 入键 → 切身份绝不复用旧账号缓存）。
function listKeyOf(list, period, userId) {
  const parts = list.map(g => `${g.id}:${Number(g.memberCount) || 0}:${Math.round((Number(g.myNet) || 0) * 100)}`);
  parts.sort();
  return `${userId}|${periodKeyOf(period)}|${parts.join(',')}`;
}

function errorOf(groupId, name, code, error) {
  const entry = { groupId: groupId == null ? null : String(groupId), code, message: String((error && error.message) || error || code) };
  if (name) entry.name = String(name);
  return entry;
}

// 本人 id 缺省推断（group 页 orgUserId 同款 + store 兜底；groups.js 不直接依赖 store 模块）。
function inferUserId() {
  const h = host();
  const flags = h.QingZhangHzAppRouter?.store?.getSyncFlags?.();
  if (flags?.currentUserId) return String(flags.currentUserId);
  const auth = flags?.localDevMode ? h.QingZhangLocalDevAuth : h.QingZhangAuth;
  return auth?.currentUser?.()?.id || null;
}

export function createGroupsData({ groupFetch, getPeriod, getCurrentUserId } = {}) {
  let disposed = false;
  let token = 0;              // 在途令牌：invalidate/新 load/dispose/身份或期间切换即作废
  let state = { status: 'idle', groups: [], errors: [] };
  let stateUserId = null;     // state/缓存绑定身份（裁定 #4）
  let statePeriodKey = null;  // state/缓存绑定期间键 from|to|period（最终裁定）
  let rawCache = null;        // { key(身份|期间|版本), list, details:Map, errors }
  let viewsCache = null;      // { key(身份|期间), userId, groups }

  const userIdOf = () => {
    const id = typeof getCurrentUserId === 'function' ? getCurrentUserId() : inferUserId();
    return id == null || id === '' ? null : String(id);
  };
  const periodOf = () => (typeof getPeriod === 'function' ? getPeriod() : null);

  function clearState() {
    rawCache = null;
    viewsCache = null;
    stateUserId = null;
    statePeriodKey = null;
    state = { status: 'idle', groups: [], errors: [] };
  }

  // 绑定守卫（裁定 #4 + 最终裁定）：当前身份或期间与 state/缓存绑定不同 →
  // 立即清旧状态（snapshot 绝不吐旧账号/旧期间 groups/errors）并作废在途
  // token。只清态不发请求（snapshot 高频调用零 fetch）；重取由下次 load
  // 触发且恰一次。error/no-user 等未成功绑定身份（stateUserId=null）时只
  // 比期间（身份从无到有 → 下次 load 自然重取，不反复清态）。
  // 返回 { userId, period, key }。
  function guardBinding() {
    const userId = userIdOf();
    const period = periodOf();
    const key = validPeriod(period) ? periodKeyOf(period) : null;
    const bound = statePeriodKey !== null || state.status !== 'idle';
    const userMismatch = stateUserId !== null && userId !== stateUserId;
    if (bound && (userMismatch || key !== statePeriodKey)) {
      token += 1;
      clearState();
    }
    return { userId, period, key };
  }

  // 视图缓存键 = 身份|期间（from/to/period）；rawCache.key 前缀必须同键。
  function viewsFor(period, userId) {
    if (!rawCache) return null;
    const key = `${userId}|${periodKeyOf(period)}`;
    if (viewsCache && viewsCache.key === key && viewsCache.userId === userId) return viewsCache.groups;
    if (!rawCache.key.startsWith(key + '|')) return null;
    const groups = [];
    for (const item of rawCache.list) {
      const detail = rawCache.details.get(String(item.id));
      if (detail) groups.push(groupViewOf(item, detail, userId, period));
    }
    viewsCache = { key, userId, groups };
    return groups;
  }

  async function load() {
    if (disposed) return;
    const { userId, period, key } = guardBinding(); // 身份/期间漂移 → 清态+作废在途
    if (!key) {
      token += 1;
      clearState();
      state = { status: 'error', groups: [], errors: [errorOf(null, null, 'invalid-period', 'invalid period')] };
      return;
    }
    const bindingKey = `${userId}|${key}`;
    // 幂等（同期间重试语义，保持不变）：同（身份+期间）在途 → 短路；
    // 同键终态（ready/partial/error，含空组 ready 与 no-user 等错误终态）
    // → 短路，重试须显式 invalidate，绝不循环请求。终态短路只看绑定键
    // （error 态可能未绑定身份，stateUserId=null，不能用 viewsCache 判定）。
    if (statePeriodKey === key && stateUserId === userId && state.status !== 'idle') return;
    const myToken = ++token;
    // 在途守卫：dispose/token 作废/身份漂移/期间漂移（响应落地前双验）。
    const isStale = () => {
      if (disposed || myToken !== token) return true;
      if (userIdOf() !== userId) return true;
      const current = periodOf();
      return !validPeriod(current) || periodKeyOf(current) !== key;
    };
    if (typeof groupFetch !== 'function') {
      clearState();
      stateUserId = userId; statePeriodKey = key;
      state = { status: 'error', groups: [], errors: [errorOf(null, null, 'no-group-fetch', 'groupFetch unavailable')] };
      return;
    }
    if (!userId) {
      clearState();
      statePeriodKey = key;
      state = { status: 'error', groups: [], errors: [errorOf(null, null, 'no-user', 'current user unavailable')] };
      return;
    }
    // 最终裁定：切期/切身份后旧视图已被 guardBinding 清除，loading 期间
    // snapshot 恒空（绝不把旧期间金额挂在新期间页头）。
    stateUserId = userId;
    statePeriodKey = key;
    state = { status: 'loading', groups: [], errors: [] };
    let list;
    try {
      const response = await groupFetch('/api/groups');
      if (isStale()) return;
      list = Array.isArray(response?.groups) ? response.groups.filter(g => g && g.id != null) : [];
    } catch (error) {
      if (isStale()) return;
      clearState();
      stateUserId = userId; statePeriodKey = key;
      state = { status: 'error', groups: [], errors: [errorOf(null, null, 'list-failed', error)] };
      return;
    }
    if (!list.length) {
      if (isStale()) return;
      rawCache = null;
      viewsCache = { key: bindingKey, userId, groups: [] };
      state = { status: 'ready', groups: [], errors: [] };
      return;
    }
    const cacheKey = listKeyOf(list, period, userId);
    const details = new Map();
    const errors = [];
    for (const item of list) {
      try {
        const detail = await groupFetch(`/api/groups/${encodeURIComponent(String(item.id))}`);
        if (isStale()) return;
        details.set(String(item.id), detail || {});
      } catch (error) {
        if (isStale()) return;
        errors.push(errorOf(item.id, item.name, 'detail-failed', error));
      }
    }
    if (isStale()) return;
    rawCache = { key: cacheKey, list, details, errors };
    viewsCache = null;
    const groups = viewsFor(period, userId) || [];
    let status;
    if (!groups.length) status = 'error';       // 全部详情失败
    else if (errors.length) status = 'partial'; // 单组失败隔离，其余照常
    else status = 'ready';
    state = { status, groups, errors };
  }

  function snapshot() {
    if (disposed) return { status: 'idle', groups: [], errors: [] };
    const { userId, period, key } = guardBinding(); // 身份/期间不匹配 → 已清态，下面恒吐空
    // 最终裁定：snapshot 只认「身份+期间（from/to/period 全等）」完全匹配
    // 的缓存；首帧/loading/不匹配一律 idle|loading + 空 groups/errors，
    // 绝不 fallback 旧期间/旧账号数据。
    if (key && userId !== null && stateUserId === userId && statePeriodKey === key
      && (state.status === 'ready' || state.status === 'partial') && validPeriod(period)) {
      const groups = viewsFor(period, userId);
      if (groups) return { status: state.status, groups: groups.map(g => ({ ...g })), errors: state.errors.map(e => ({ ...e })) };
    }
    if (state.status === 'loading' || state.status === 'idle') return { status: state.status, groups: [], errors: [] };
    // error 终态（绑定匹配）保留 errors 供 C 展示；groups 恒空。
    return { status: state.status, groups: [], errors: state.errors.map(e => ({ ...e })) };
  }

  function invalidate() {
    token += 1;            // 在途响应作废
    clearState();          // 最终裁定：invalidate 即清，旧视图任何路径不再可见
  }

  function dispose() {
    disposed = true;
    token += 1;
    clearState();
  }

  return { load, snapshot, invalidate, dispose };
}