// server/services/privacy-views.mjs — Privacy 首版 B 卡：权限总览 / 成员视角 / 访问动态。
//
// 三个只读视图（overview / viewOf / activity）全部从**真实共享口径**动态推导，
// 不缓存旧结果：每次打开都重新读账本、重新判定成员关系与授权状态。
//
// 共享口径权威（本模块只复用、绝不重写）：
//   - 组织：server-organizations.mjs 的 visibleForSharing（账户限定 → existing
//     快照截止 → detail_visibility → 字段白名单 → balance_visibility）。
//     viewOf 经 organizationsApi.organizationDetail 拿 sharing 元数据后逐条
//     调 visibleForSharing；余额逐 sharing 判定，绝不假定组织余额永不可见。
//   - 群组：server/services/groups.mjs 的 groupView（成员看到组内全部
//     expenses/net/settlePath/settlements；金额已除 100 为**元**）。群组上下文
//     保持 groupView 原样单位（元）；computeSummary / 定向汇总是**整数分**，
//     两者不混用。
//   - 报表链接：reportSharesApi.listShares(user)（绝不直接读表）。
//
// 三个隐私偏好（photo / currency / settled，A 卡 preferencesOf 提供；缺省全开）：
//   - photo=false：对外显示名换成首名（displayName 首个词/首字），绝不输出
//     email；覆盖 viewOf 的 owner、群组 members 中本人条目、activity 的 actor。
//   - currency=false：viewOf 不输出 homeCurrency 字段（服务端裁剪）。分账/
//     结算记账与必要交易币种（entries[].currency、组织账户 currency）不受影响。
//   - settled=false：对方看不到「我已结清」的标记——群组上下文隐藏涉及本人的
//     settlements 条目、本人净额为 0 时从 net 中移除本人键（分账记账本身不变，
//     其他成员之间的结算仍可见）。
//
// 访问日志（privacy_access_events，A 建表）：本模块经注入的 logStore 读写。
//   - 写入：createAccessLogger(logStore).record({ownerId, actorId, kind, refId,
//     detail})。日志是 best-effort：写失败只 console.error，绝不影响业务响应。
//   - 读取：activity(user) 仅取 owner_id=本人、最近 7 天、kind 属于四个访问
//     事件（open/grant-open、report-open、group-view、organization-view），
//     绝不把他人数据泄进日志或动态。
//   - 定向打开（consume RPC）由 A 记 'open'，本模块只读不重复记。
//
// 能力注入（createPrivacyViewsApi）：
//   { readLedger, groupsApi, organizationsApi, reportSharesApi,
//     preferencesOf, grantsOf, requestsOf, logStore, now? }
//   - readLedger(ownerId) → payload|null（cloud/localdev 组合根各自装配）。
//   - preferencesOf(userId) → {photo,currency,settled,homeCurrency?,timezone?}
//     |null（null/缺省 = 三开关全开）。
//   - grantsOf(userId) → 与本人相关的授权行（owner 或 recipient 侧均可，
//     本模块按 owner_id/recipient_id 过滤）；requestsOf(userId) 同理。
//     行形状兼容 snake_case（cloud to_jsonb）与 camelCase（localdev 装配）。
//   - logStore：{ insert(event), listForOwner(ownerId, sinceIso?) }；A 的
//     cloud 适配器经 privacy_record_access RPC / 事件查询实现，localdev 用
//     文件存储实现同一契约。测试用合成 stub。
//   - now：() => 毫秒（测试注入伪造时钟断言 7 天窗口）。
//
// 错误协议与 groups/report-shares service 一致：已知业务失败 throw
// { status, message }（中文），由 feature 的 run 翻译成响应描述符。

import ledgerRules from '../../dist/shared/ledger-rules.cjs';

const UUID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
export const ACTIVITY_DAYS = 7;

const fail = (status, message) => { throw { status, message }; };
const cents = value => Math.round(Number(value || 0) * 100);
const isoOf = milliseconds => new Date(milliseconds).toISOString();
const timestampOf = value => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
};

// ---------- 偏好归一（缺省全开；A 的 preferencesOf 可返回 null） ----------
export const DEFAULT_PREFERENCES = { photo: true, currency: true, settled: true };
export function preferencesOf(record) {
  const source = record && typeof record === 'object' ? record : {};
  return {
    photo: source.photo !== false,
    currency: source.currency !== false,
    settled: source.settled !== false,
    homeCurrency: CURRENCY_PATTERN.test(String(source.homeCurrency || '')) ? source.homeCurrency : null,
    timezone: typeof source.timezone === 'string' && source.timezone ? source.timezone : '',
    displayName: typeof source.displayName === 'string' ? source.displayName : '',
  };
}

// ---------- 显示名 / initials ----------
// initials：拉丁词取各词首字母（≤2，大写）；CJK 只取末一字——两字姓名
// （如「张三」）取末两字会拼出完整姓名，photo=false 时首名+initials 仍泄漏
// 全名，故 CJK 一律单字，确保 initials 绝不等于完整姓名。
export function initialsOf(name) {
  const text = String(name || '').trim();
  if (!text) return '?';
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length > 1 && /^[A-Za-z]/.test(words[0])) {
    return words.slice(0, 2).map(word => word[0].toUpperCase()).join('');
  }
  if (/^[A-Za-z]/.test(text)) return text.slice(0, 2).toUpperCase();
  const chars = Array.from(text);
  return chars[chars.length - 1];
}
// photo=false 的对外名：首个词（拉丁）或首字（CJK）。绝不回退 email。
export function firstNameOf(name) {
  const text = String(name || '').trim();
  if (!text) return '';
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length > 1 && /^[A-Za-z]/.test(words[0])) return words[0];
  return Array.from(text)[0];
}
export function displayNameFor(name, preferences) {
  const text = String(name || '').trim();
  if (!text) return '';
  return preferences.photo ? text : firstNameOf(text);
}

// ---------- computeSummary：定向月度汇总（纯函数，整数分） ----------
// 白名单仅 income/expense/net（+可选分类支出）；排除 transfer 与 balance；
// 只算指定币种（缺省 CNY，与 report-stats 归一化同口径），绝不混币/折算；
// 退款（flow=income、category=退款）计入流入但不进收入分类。
//
// 月份归属（所有者时区权威）：
//   - 行带完整 ISO 时间戳（createdAt/created_at/ts，或 time 含 'T'）→ 按
//     所有者时区（Intl.DateTimeFormat）换算成本地日期再取 YYYY-MM；
//   - 行只有 YYYY-MM-DD 日历日期（time 为 'YYYY-MM-DD HH:mm:ss' 或空缺）→
//     日期即所有者本地日历日，直接取前 7 位（账本日期本就是所有者本地日，
//     再按时区平移会双重换算）。
// months 参数：正整数 = 截至当月的最近 N 个自然月；'YYYY-MM' 数组 = 显式月份
// 白名单（定向授权的 months 快照）。缺省 6。
export function computeSummary({ ledgerPayload, months = 6, currency = 'CNY', includeCategories = false, timezone = 'Asia/Shanghai', now = () => Date.now() } = {}) {
  // now 兼容两种注入：函数（工厂惯例，() => 毫秒）或毫秒数值（A 的
  // privacy.mjs 传 now: now()）。统一归一为毫秒。
  const at = typeof now === 'function' ? now() : now;
  const code = CURRENCY_PATTERN.test(String(currency || '')) ? currency : 'CNY';
  const zone = validTimezone(timezone) ? timezone : 'Asia/Shanghai';
  const requested = Array.isArray(months)
    ? months.filter(key => typeof key === 'string' && MONTH_PATTERN.test(key))
    : null;
  const count = requested ? requested.length : (Number.isInteger(months) && months > 0 && months <= 120 ? months : 6);
  const keys = requested && requested.length
    ? [...new Set(requested)].sort()
    : recentMonthKeys(count, zone, at);
  const buckets = new Map(keys.map(key => [key, { month: key, income: 0, expense: 0, net: 0, ...(includeCategories ? { categories: new Map() } : {}) }]));
  const rows = Array.isArray(ledgerPayload?.transactions) ? ledgerPayload.transactions : [];
  const seen = new Set();
  for (const t of rows) {
    if (!t || typeof t !== 'object') continue;
    // 稳定 id 去重（report-stats/budget-stats 同口径）：防上游重复入账双记。
    const id = String(t.id ?? '');
    const rawId = String(t.raw?.['清账ID'] ?? '');
    if ((id && seen.has(id)) || (rawId && seen.has(rawId))) continue;
    if (id) seen.add(id);
    if (rawId) seen.add(rawId);
    const flow = ledgerRules.flowOf(t);
    if (flow !== 'income' && flow !== 'expense') continue; // 转账/余额调整一律不进收支
    if ((t.currency || 'CNY') !== code) continue;          // 单币种，不混币不折算
    const bucket = buckets.get(monthKeyOf(t, zone));
    if (!bucket) continue;
    const amount = cents(t.amount);
    if (flow === 'income') bucket.income += Math.abs(amount);
    else {
      const out = Math.abs(amount);
      bucket.expense += out;
      if (includeCategories) {
        const name = String(t.category || '').trim() || '未分类';
        bucket.categories.set(name, (bucket.categories.get(name) || 0) + out);
      }
    }
  }
  return {
    months: keys,
    currency: code,
    rows: keys.map(key => {
      const bucket = buckets.get(key);
      const row = { month: key, income: bucket.income, expense: bucket.expense, net: bucket.income - bucket.expense };
      if (includeCategories) {
        row.categories = [...bucket.categories.entries()]
          .map(([name, amountCents]) => ({ name, amountCents }))
          .sort((a, b) => b.amountCents - a.amountCents || a.name.localeCompare(b.name));
      }
      return row;
    }),
    generatedAt: isoOf(at),
  };
}

function validTimezone(zone) {
  if (typeof zone !== 'string' || !zone) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; }
  catch { return false; }
}
// 所有者时区的「今天」→ 截至当月的最近 count 个自然月键（升序）。
function recentMonthKeys(count, zone, now) {
  const local = localDateOfInstant(now, zone);
  const [year, month] = local.split('-').map(Number);
  const keys = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
}
function localDateOfInstant(milliseconds, zone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(milliseconds));
  const get = type => parts.find(part => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
// 行的月份键：完整 ISO 瞬间按所有者时区换算；纯日历日期直接取 YYYY-MM。
function monthKeyOf(t, zone) {
  const instant = t.createdAt ?? t.created_at ?? t.ts ?? null;
  if (typeof instant === 'string' && instant.includes('T')) {
    const parsed = Date.parse(instant);
    if (Number.isFinite(parsed)) return localDateOfInstant(parsed, zone).slice(0, 7);
  }
  if (typeof instant === 'number' && Number.isFinite(instant)) return localDateOfInstant(instant, zone).slice(0, 7);
  if (typeof t.time === 'string' && t.time.includes('T')) {
    const parsed = Date.parse(t.time);
    if (Number.isFinite(parsed)) return localDateOfInstant(parsed, zone).slice(0, 7);
  }
  return typeof t.date === 'string' ? t.date.slice(0, 7) : '';
}

// ---------- 访问日志（best-effort 写入 + 7 天窗口读取） ----------
// record 事件形状与 privacy_access_events 列对齐（camelCase，适配器负责映射）：
//   { ownerId, actorId|null, kind, refId|null, detail }
// refId 只放 UUID（cloud 列是 uuid）；报表 token（64 hex，非 UUID）放
// detail.shareToken，绝不塞进 refId。detail 只放路由/上下文标识，绝不放
// 他人交易内容。
export function createAccessLogger(logStore) {
  return {
    async record(event) {
      if (!logStore || typeof logStore.insert !== 'function' || !event?.ownerId || !event?.kind) return;
      try {
        await logStore.insert({
          ownerId: event.ownerId,
          actorId: event.actorId ?? null,
          kind: event.kind,
          refId: UUID_PATTERN.test(String(event.refId || '')) ? event.refId : null,
          detail: event.detail && typeof event.detail === 'object' ? event.detail : {},
        });
      } catch (error) {
        console.error('[privacy-views] 访问日志写入失败（不影响业务响应）：', error?.message || error);
      }
    },
    // 批量：群组/组织视图一次打开涉及多个所有者，逐 owner 各记一条。
    async recordMany(events) {
      for (const event of events || []) await this.record(event);
    },
  };
}

// activity 认这些访问事件 kind（A 的 consume RPC 记 'open'；兼容 'grant-open'）。
// organization-load：后台成功读取共享内容（无 intent 的 /visible），与
// 成员主动打开（organization-view）区分，不描述为「某人打开」。
const ACTIVITY_KINDS = new Set(['open', 'grant-open', 'report-open', 'group-view', 'organization-view', 'organization-load']);
const EVENT_LABELS = {
  'grant-open': { zh: '打开了你的月度汇总', en: 'opened your monthly summary' },
  'report-open': { zh: '打开了你的公开报表', en: 'opened your public report' },
  'group-view': { zh: '查看了共同群组', en: 'viewed a shared group' },
  'organization-view': { zh: '查看了组织共享内容', en: 'viewed shared organization content' },
  'organization-load': { zh: '后台加载了共享内容', en: 'loaded shared content in the background' },
};

// ---------- 行形状归一（cloud snake_case / localdev camelCase 双兼容） ----------
const grantView = row => ({
  id: row.id,
  requestId: row.request_id ?? row.requestId ?? null,
  ownerId: row.owner_id ?? row.ownerId,
  recipientId: row.recipient_id ?? row.recipientId,
  months: Array.isArray(row.months) ? row.months : [],
  currency: row.currency,
  includeCategories: row.include_categories ?? row.includeCategories ?? false,
  duration: row.duration,
  status: row.status,
  createdAt: row.created_at ?? row.createdAt ?? null,
  expiresAt: row.expires_at ?? row.expiresAt ?? null,
  revokedAt: row.revoked_at ?? row.revokedAt ?? null,
  voidedAt: row.voided_at ?? row.voidedAt ?? null,
  lastOpenedAt: row.last_opened_at ?? row.lastOpenedAt ?? null,
});
const requestView = row => ({
  id: row.id,
  ownerId: row.owner_id ?? row.ownerId,
  applicantId: row.applicant_id ?? row.applicantId,
  status: row.status,
  months: row.months,
  currency: row.currency ?? null,
  includeCategories: row.include_categories ?? row.includeCategories ?? false,
  createdAt: row.created_at ?? row.createdAt ?? null,
});
// 授权当下是否仍可打开：active、未作废/未撤销、未到期（expires_at 当刻即失效）。
// consumed 不算失效——'day' 一次性授权消费后仍按最新账本重算展示（A 的
// consume RPC 已记 open 日志；until-stopped/30d 反复打开不重复消费）。
function grantUsable(grant, at) {
  if (grant.status !== 'active') return false;
  if (grant.voidedAt || grant.revokedAt) return false;
  const expiry = timestampOf(grant.expiresAt);
  return !Number.isFinite(expiry) || at < expiry;
}

// ---------- API 工厂 ----------
export function createPrivacyViewsApi({ readLedger, groupsApi, organizationsApi, reportSharesApi, preferencesOf: preferencesOfUser, grantsOf, requestsOf, logStore, now = () => Date.now() }) {
  const logger = createAccessLogger(logStore);
  // 偏好读取失败绝不静默全开（那会暴露用户已隐藏项）：只有「确认无记录」
  // （preferencesOfUser 返回 null/undefined）才用默认全开；读取抛错向上抛，
  // 由 feature 的 run 翻译错误态（C 显示错误+重试，不显示假数据）。
  const prefsOf = async userId => {
    const record = preferencesOfUser ? await preferencesOfUser(userId) : null;
    return preferencesOf(record ?? null);
  };
  // 授权/申请读取失败不得伪装成「无授权/无申请」：向上抛。
  const grantsOfUser = async userId => ((await grantsOf?.(userId)) || []).map(grantView);
  const requestsOfUser = async userId => ((await requestsOf?.(userId)) || []).map(requestView);
  const nameOf = async userId => {
    const prefs = await prefsOf(userId);
    // 显示名来源：preferencesOf 可携带 displayName（A 装配 profiles）；
    // 缺省回退 userId 首段（绝不回退 email——email 是敏感字段）。
    const raw = prefs.displayName || String(userId || '');
    return { name: displayNameFor(raw, prefs), initials: initialsOf(raw), preferences: prefs };
  };
  // 组织 sharing 的可见内容判定权威在 organizationsApi（内部逐条调
  // visibleForSharing）：viewOf 用 visibleData(user, orgId) 取回 viewer
  // 实际可见的行/余额，再按 ownerId 过滤——绝不自己重写过滤口径。

  // 真实共同上下文：活跃群组 + 活跃组织（排除自己；pending/declined 不算）。
  async function sharedContexts(user) {
    const contexts = [];
    if (groupsApi) {
      const { groups = [] } = await groupsApi.myGroups(user);
      for (const group of groups) {
        let detail = null;
        try { detail = await groupsApi.groupDetail(user, group.id); } catch { continue; }
        contexts.push({
          kind: 'group', id: group.id, name: detail.name || group.name, role: detail.myRole || group.myRole || 'member',
          members: (detail.members || []).filter(m => m.status === 'active' && m.userId && m.userId !== user.userId),
        });
      }
    }
    if (organizationsApi) {
      const { organizations = [] } = await organizationsApi.myOrganizations(user);
      for (const org of organizations) {
        let detail = null;
        try { detail = await organizationsApi.organizationDetail(user, org.id); } catch { continue; }
        contexts.push({
          kind: 'organization', id: org.id, name: detail.name || org.name, role: (detail.members || []).find(m => m.userId === user.userId)?.role || org.role || 'member',
          members: (detail.members || []).filter(m => m.status === 'active' && m.userId && m.userId !== user.userId),
          sharings: detail.sharings || [],
        });
      }
    }
    return contexts;
  }

  // ---------- canSee/cantSee 推导（overview 与 viewOf 共用） ----------
  // 方向统一：owner = 内容所有者（登录人「我」），viewer = 对端。
  // 「viewer 能看到我的什么」——overview 逐 viewer、viewOf 单 viewer 同一函数。
  // subject 控制文案主语：overview/viewOf 都是「我」的披露范围（用「我」）。
  function visibilityLists({ ownerPrefs, viewerContexts, ownerSharings, viewerGrants }) {
    const canSee = [];
    const cantSee = [];
    if (viewerContexts.some(c => c.kind === 'group')) {
      canSee.push({ zh: '共同群组的分账记录与净额', en: 'Shared group expenses and net balances' });
      if (ownerPrefs.settled) canSee.push({ zh: '我在群组里的结清标记', en: 'My settled markers in groups' });
      else cantSee.push({ zh: '我的结清标记（已隐藏）', en: 'My settled markers (hidden)' });
    }
    if (viewerContexts.some(c => c.kind === 'organization')) {
      const detailSharings = ownerSharings.filter(s => s.detailVisibility === 'all' || s.detailVisibility === 'filtered');
      const balanceSharings = ownerSharings.filter(s => s.balanceVisibility === 'visible');
      if (detailSharings.length) canSee.push({ zh: `我共享的账户明细（${detailSharings.map(s => s.accountName).join('、')}）`, en: `My shared account details (${detailSharings.map(s => s.accountName).join(', ')})` });
      if (balanceSharings.length) canSee.push({ zh: `我共享的账户余额（${balanceSharings.map(s => s.accountName).join('、')}）`, en: `My shared account balances (${balanceSharings.map(s => s.accountName).join(', ')})` });
      if (!ownerSharings.length) cantSee.push({ zh: '我的账户明细与余额（未共享）', en: 'My account details and balances (not shared)' });
      else {
        if (!detailSharings.length) cantSee.push({ zh: '我的账户明细（未共享明细）', en: 'My account details (details not shared)' });
        if (!balanceSharings.length) cantSee.push({ zh: '我的账户余额（未共享余额）', en: 'My account balances (balances not shared)' });
      }
    }
    if (viewerGrants.length) {
      const months = [...new Set(viewerGrants.flatMap(g => g.months))].sort();
      const currencies = [...new Set(viewerGrants.map(g => g.currency))];
      canSee.push({ zh: `定向授权的月度汇总（${currencies.join('、')}，${months.join('、')}）`, en: `Granted monthly summary (${currencies.join(', ')}; ${months.join(', ')})` });
    } else {
      cantSee.push({ zh: '我的月度收支汇总（未授权）', en: 'My monthly income/expense summary (not granted)' });
    }
    if (!ownerPrefs.photo) cantSee.push({ zh: '我的完整显示名与头像（仅显示首名）', en: 'My full display name and avatar (first name only)' });
    if (!ownerPrefs.currency) cantSee.push({ zh: '我的主币种', en: 'My home currency' });
    return { canSee, cantSee };
  }

  // ---------- overview：谁能看到我的什么 ----------
  async function overview(user) {
    if (!user?.userId) fail(401, '登录状态无效。');
    const at = now();
    const contexts = await sharedContexts(user);
    const myPrefs = await prefsOf(user.userId);
    const grants = (await grantsOfUser(user.userId)).filter(g => g.ownerId === user.userId);
    const requests = await requestsOfUser(user.userId);
    const usableGrants = grants.filter(g => grantUsable(g, at));

    // 按对端聚合真实共同上下文。
    const byViewer = new Map();
    for (const context of contexts) {
      for (const member of context.members) {
        if (!byViewer.has(member.userId)) byViewer.set(member.userId, { id: member.userId, contexts: [] });
        byViewer.get(member.userId).contexts.push({ kind: context.kind, id: context.id, name: context.name, role: member.role || 'member' });
      }
    }
    // 定向授权的对端即使暂无共同上下文也列出（关系失效时 A 会 void，这里如实展示）。
    for (const grant of usableGrants) {
      if (!byViewer.has(grant.recipientId)) byViewer.set(grant.recipientId, { id: grant.recipientId, contexts: [] });
    }

    const viewers = [];
    for (const [viewerId, entry] of byViewer) {
      const identity = await nameOf(viewerId);
      const viewerGrants = usableGrants.filter(g => g.recipientId === viewerId);
      const orgContexts = entry.contexts.filter(c => c.kind === 'organization');
      const mySharings = contexts
        .filter(c => c.kind === 'organization' && orgContexts.some(o => o.id === c.id))
        .flatMap(c => c.sharings || [])
        .filter(s => s.ownerId === user.userId);
      const { canSee, cantSee } = visibilityLists({
        ownerPrefs: myPrefs, viewerContexts: entry.contexts, ownerSharings: mySharings, viewerGrants,
      });
      viewers.push({
        id: viewerId, name: identity.name, initials: identity.initials,
        relation: entry.contexts.some(c => c.kind === 'organization') ? 'organization' : 'group',
        contexts: entry.contexts, canSee, cantSee,
      });
    }
    viewers.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

    // 报表链接：listShares 权威（含已撤销/已过期），openCount 来自本人日志。
    const { shares = [] } = reportSharesApi ? await reportSharesApi.listShares(user) : { shares: [] };
    const openEvents = await listEvents(user.userId, at - ACTIVITY_DAYS * DAY_MS);
    const openCountByToken = new Map();
    for (const event of openEvents) {
      if (event.kind !== 'report-open') continue;
      const token = event.detail?.shareToken;
      if (token) openCountByToken.set(token, (openCountByToken.get(token) || 0) + 1);
    }
    const reportLinks = shares.map(share => {
      const expiry = timestampOf(share.expiresAt);
      const status = share.revoked ? 'revoked' : (Number.isFinite(expiry) && at >= expiry ? 'expired' : 'live');
      return {
        id: share.token, title: share.period ? `${{ month: '月报', ytd: '年初至今', year: '年报' }[share.period.kind] || '报表'} · ${share.period.key}` : '报表',
        createdAt: share.createdAt, expiresAt: share.expiresAt,
        openCount: openCountByToken.get(share.token) || 0, status,
      };
    });
    const grantSummaries = grants.map(grant => ({
      id: grant.id, recipientId: grant.recipientId, months: grant.months, currency: grant.currency,
      includeCategories: grant.includeCategories, duration: grant.duration, status: grant.status,
      createdAt: grant.createdAt, expiresAt: grant.expiresAt, lastOpenedAt: grant.lastOpenedAt,
    }));
    // (a) 组织账户共享：我的 organizationDetail.sharings 中 ownerId=我 的条目。
    // C 渲染每条带「取消共享」按钮 → 复用现有 POST /api/organizations/:id/unshare。
    const orgSharings = contexts
      .filter(c => c.kind === 'organization')
      .flatMap(c => (c.sharings || [])
        .filter(s => s.ownerId === user.userId)
        .map(s => ({
          orgId: c.id, orgName: c.name, accountId: s.accountId, accountName: s.accountName,
          currency: s.currency, detailVisibility: s.detailVisibility, balanceVisibility: s.balanceVisibility,
        })));
    const pendingCount = requests.filter(r => r.ownerId === user.userId && r.status === 'pending').length;
    // (b) 公开访客视角：仅当存在 live 报表链接时出现。报表汇总是脱敏的
    //（不含姓名/逐笔/账户），这是预览，不泄漏逐笔。
    const liveLinks = reportLinks.filter(link => link.status === 'live');
    if (liveLinks.length) {
      viewers.push({
        id: 'public', kind: 'public',
        name: { zh: '任何有链接的人', en: 'Anyone with the link' },
        canSee: [{ zh: `活跃报表的脱敏汇总（${liveLinks.length} 个链接）`, en: `Redacted summary of active reports (${liveLinks.length} links)` }],
        cantSee: [
          { zh: '我的姓名与头像', en: 'My name and avatar' },
          { zh: '逐笔交易明细', en: 'Individual transaction details' },
          { zh: '账户与余额', en: 'Accounts and balances' },
        ],
      });
    }
    return {
      viewers,
      shares: { reportLinks, grants: grantSummaries, orgSharings },
      pendingCount,
      preferences: { photo: myPrefs.photo, currency: myPrefs.currency, settled: myPrefs.settled },
    };
  }

  // ---------- viewOf：我（owner）对外披露给 viewerId 的范围预览 ----------
  // 方向（发布阻断返修）：owner = 登录人（我），viewer = 选择的共同成员。
  // 「看看别人看到什么」——用我的 prefs/sharings/grants 推导 viewerId 能看到
  // 我什么。**任何 GET 绝不返回获批月度汇总数字**（income/expense/net/
  // categories 金额）：月度数字唯一出口 = A 的 POST /api/privacy/grants/:id/open
  //（显式消费 + 审计）。这里 grantSummary 只回元数据（granted/months/currency/
  // includeCategories），绝不含 rows 金额。
  async function viewOf(user, viewerId) {
    if (!user?.userId) fail(401, '登录状态无效。');
    if (!viewerId || viewerId === user.userId) fail(400, '不能查看自己的成员视角。');
    const at = now();
    const myPrefs = await prefsOf(user.userId);
    const contexts = await sharedContexts(user);
    const shared = contexts.filter(c => c.members.some(m => m.userId === viewerId));
    const grants = (await grantsOfUser(user.userId)).filter(g => g.ownerId === user.userId && g.recipientId === viewerId && grantUsable(g, at));
    if (!shared.length && !grants.length) fail(403, '你们没有共同的群组或组织，也没有有效授权。');

    const viewerIdentity = await nameOf(viewerId);
    // owner = 我（登录人）。homeCurrency 受我的 currency 偏好控制。
    const myIdentity = await nameOf(user.userId);
    const ownerOut = { id: user.userId, name: myIdentity.name, initials: myIdentity.initials };
    if (myPrefs.currency && myPrefs.homeCurrency) ownerOut.homeCurrency = myPrefs.homeCurrency;

    // 上下文：我披露给 viewerId 的内容。群组按我的 settled/photo 偏好裁剪
    //（与真实群组详情 GET 对其他成员的裁剪一致）；组织用 visibleData 权威
    // 投影取 viewerId 实际可见的我的账户行/余额。
    const contextOut = [];
    for (const context of shared) {
      if (context.kind === 'group') {
        let detail = null;
        try { detail = await groupsApi.groupDetail(user, context.id); } catch { continue; }
        contextOut.push(await groupContextForViewer(detail, user.userId, myPrefs));
      } else {
        let visible = null;
        try { visible = await organizationsApi.visibleData({ userId: viewerId }, context.id); } catch { continue; }
        const entries = (visible.accounts || [])
          .filter(item => item.ownerId === user.userId)
          .map(item => ({
            accountId: item.account?.id, accountName: item.account?.name, currency: item.account?.currency,
            detailVisibility: item.detailVisibility, balanceVisibility: item.balanceVisibility,
            rows: item.rows, balance: item.balance,
          }));
        contextOut.push({ kind: 'organization', id: context.id, name: context.name, entries });
      }
    }

    // 定向授权：只回元数据，绝不含月度金额（GET 不泄数字）。
    const grantSummary = grants.length ? {
      granted: true,
      months: [...new Set(grants.flatMap(g => g.months))].sort(),
      currency: grants[grants.length - 1].currency,
      includeCategories: grants.some(g => g.includeCategories),
    } : null;
    const mySharings = shared
      .filter(c => c.kind === 'organization')
      .flatMap(c => c.sharings || [])
      .filter(s => s.ownerId === user.userId);
    const { canSee, cantSee } = visibilityLists({
      ownerPrefs: myPrefs, viewerContexts: shared.map(c => ({ kind: c.kind, id: c.id, name: c.name })),
      ownerSharings: mySharings, viewerGrants: grants,
    });
    return { owner: ownerOut, viewer: { id: viewerId, name: viewerIdentity.name, initials: viewerIdentity.initials }, contexts: contextOut, grantSummary, canSee, cantSee };
  }

  // 群组上下文按所有者（我）偏好裁剪（与真实群组详情 GET 的 redactGroupDetail
  // 同一口径）：settled=false 只隐藏涉及我的「已结清」历史展示标记
  //（settlements）；**settlePath（偿还操作入口）与 net（真实欠款净额）原样
  // 保留**——尚欠款的双方仍能标记已结清并入账、对账。photo=false 我的对外名
  // 换首名。分账 expenses 原样（元），其他成员之间的结算仍可见。
  async function groupContextForViewer(detail, ownerId, ownerPrefs) {
    const members = [];
    for (const member of detail.members || []) {
      const identity = member.userId === ownerId
        ? await nameOf(ownerId)
        : await nameOf(member.userId);
      members.push({ userId: member.userId, name: identity.name, initials: identity.initials, role: member.role, status: member.status });
    }
    const involvesOwner = row => row.from === ownerId || row.to === ownerId;
    const settlements = ownerPrefs.settled
      ? (detail.settlements || [])
      : (detail.settlements || []).filter(row => !involvesOwner(row));
    return {
      kind: 'group', id: detail.id, name: detail.name, currency: detail.currency,
      members, expenses: detail.expenses || [], net: { ...(detail.net || {}) },
      settlePath: detail.settlePath || [],
      settlements,
    };
  }
  // groupView.members 只有 email 没有显示名：对外名一律经 nameOf（偏好裁剪），
  // 绝不直接外泄 email。

  // ---------- activity：最近 7 天、仅本人的访问动态 ----------
  async function activity(user) {
    if (!user?.userId) fail(401, '登录状态无效。');
    const at = now();
    // 主列表读取失败必须抛错（feature 翻译错误态）：绝不伪装「最近7天无人查看」。
    const events = await listEvents(user.userId, at - ACTIVITY_DAYS * DAY_MS, { strict: true });
    const out = [];
    for (const event of events) {
      if (!ACTIVITY_KINDS.has(event.kind)) continue;
      const kind = event.kind === 'open' ? 'grant-open' : event.kind;
      let actor = null;
      if (event.actorId) {
        const identity = await nameOf(event.actorId);
        actor = { id: event.actorId, name: identity.name, initials: identity.initials };
      }
      out.push({
        kind, actor,
        label: EVENT_LABELS[kind] || { zh: '访问了你的内容', en: 'accessed your content' },
        at: event.createdAt,
        context: event.detail?.context || null,
      });
    }
    out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return { events: out, days: ACTIVITY_DAYS };
  }

  // strict=true（activity 主列表）：读取失败向上抛，绝不返回假空态。
  // strict=false（overview 的 openCount 计数）：可降级为 0。
  async function listEvents(ownerId, since, { strict = false } = {}) {
    if (!logStore || typeof logStore.listForOwner !== 'function') {
      if (strict) fail(503, '访问日志暂时不可用。');
      return [];
    }
    let rows;
    try {
      rows = await logStore.listForOwner(ownerId, isoOf(since));
    } catch (error) {
      if (strict) fail(503, '访问日志暂时不可用。');
      console.error('[privacy-views] 访问日志读取失败（计数降级为 0）：', error?.message || error);
      return [];
    }
    return (rows || []).map(row => ({
      id: row.id,
      ownerId: row.owner_id ?? row.ownerId,
      actorId: row.actor_id ?? row.actorId ?? null,
      kind: row.kind,
      refId: row.ref_id ?? row.refId ?? null,
      detail: row.detail && typeof row.detail === 'object' ? row.detail : {},
      createdAt: row.created_at ?? row.createdAt ?? null,
    })).filter(row => row.ownerId === ownerId && timestampOf(row.createdAt) >= since);
  }

  return { overview, viewOf, activity, logger };
}