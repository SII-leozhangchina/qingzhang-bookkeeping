// server/services/privacy.mjs — Privacy 首版 A 卡：定向月度汇总授权业务规则。
//
// cloud 与 localdev 共用同一份业务规则（createPrivacyApi），存储经 store 能力
// 注入（与 groups/organizations 的 createRestClient 同款接法）：
//   - cloud：本模块导出的 createCloudPrivacyStore（窄 RPC qz_privacy_op /
//     qz_privacy_consume / privacy_record_access + settings_documents kind
//     'privacy' 的 version CAS；见 scripts/privacy-schema.sql）。
//   - localdev：server/adapters/local-privacy.mjs 的文件存储替身（原子写 +
//     串行队列；consume 是单个串行任务 = 检查+消费+审计一次完成）。
//
// 能力注入（createPrivacyApi）：
//   { store, readLedger, computeSummary, profileOf, preferencesOf?,
//     displayNameOf?, now? }
//   - computeSummary：B 的 server/services/privacy-views.mjs 导出的纯函数，
//     签名 computeSummary({ledgerPayload, months, currency, includeCategories,
//     timezone, now})。months 传 'YYYY-MM' 数组 = 锚定月份白名单（open/preview
//     的显式列表）；传正整数 = 截至当月的最近 N 个自然月（申请预览缺省）。
//     预览数字与批准后收件人实际打开的数字出自同一函数、同一锚定参数。
//   - profileOf(userId) → {displayName, timezone}|null（cloud/localdev 组合
//     根各自装配 profiles；缺失时显示名回退 id 首段、时区回退 Asia/Shanghai，
//     绝不回退 email）。
//   - store 契约（两个实现同一语义）：
//       createRequest(actorId, ownerId, fields) → 请求行（camelCase）
//       listRequests(actorId) → 与本人相关的全部请求行
//       getRequest(actorId, id) → 行|null（只有 owner/applicant 可见）
//       decide(actorId, id, {decision, duration, months, currency,
//         includeCategories, timezone, expiresAt}) → {status, grant?}
//       withdraw(actorId, id) → {ok:true}
//       listGrants(actorId) → 与本人相关的全部授权行
//       getGrant(actorId, id) → 行|null（只有 owner/recipient 可见）
//       consume(actorId, id, anchor) → {grant}|{code:'ALREADY_CONSUMED'|
//         'GRANT_INACTIVE'}（消费+审计原子；关系存续校验在内）
//       revoke(actorId, id) → 授权行
//       voidCounterparts(actorId, peers[]) → 惰性永久作废（localdev 用；
//         cloud 由 SQL 触发器主动作废，实现为 no-op）
//       related(a, b) → boolean（活跃共同群组/组织判定）
//       getPreferences(userId) → {photo,currency,settled,revision}
//       putPreferences(userId, patch, expectedRevision) → 同上（CAS 冲突
//         throw {status:409, code:'REVISION_CONFLICT'}）
//       logStore：{insert(event), listForOwner(ownerId, sinceIso)}（B 共用）
//
// 错误协议：已知业务失败 throw {status, code?, message}（中文文案）。feature
// 的 run 翻译成平铺 {code?, message} JSON（协调者裁定：对齐仓库 {message}
// 惯例 + 契约 code 两键平铺，不嵌套 error 对象）。意外异常交 dispatch 500。

const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const DURATIONS = ['day', '30d', 'until-stopped'];
const DEFAULT_TIMEZONE = 'Asia/Shanghai';
const MAX_REASON = 200;

const fail = (status, message, code) => { throw { status, message, ...(code ? { code } : {}) }; };
const isPlainObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);

export const PRIVACY_DEFAULTS = { photo: true, currency: true, settled: true };

// ---------- 校验（服务端权威） ----------
export function validateRequestPayload(body) {
  if (!isPlainObject(body)) fail(400, '请求格式无效。');
  const ownerId = String(body.ownerId || '');
  if (!ownerId) fail(400, '请指定要申请的所有者。');
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason || reason.length > MAX_REASON) fail(400, `申请理由需为 1 至 ${MAX_REASON} 字。`);
  let currency = null;
  if (body.currency !== undefined && body.currency !== null && body.currency !== '') {
    currency = String(body.currency);
    if (!CURRENCY_PATTERN.test(currency)) fail(400, '币种需为三位大写字母（如 CNY / USD）。');
  }
  const months = body.months === undefined ? 6 : body.months;
  if (months !== 3 && months !== 6) fail(400, '月份范围需为 3 或 6。');
  const includeCategories = body.includeCategories === undefined ? false : body.includeCategories;
  if (typeof includeCategories !== 'boolean') fail(400, 'includeCategories 需为布尔值。');
  return { ownerId, reason, currency, months, includeCategories };
}

export function validateDecisionPayload(body) {
  if (!isPlainObject(body)) fail(400, '请求格式无效。');
  if (body.decision !== 'approve' && body.decision !== 'reject') fail(400, 'decision 需为 approve 或 reject。');
  const duration = body.duration === undefined ? '30d' : body.duration;
  if (!DURATIONS.includes(duration)) fail(400, '时限需为 day / 30d / until-stopped。');
  // 分类合计默认关闭属于**所有者**：接收方在申请中预选分类不能让审批默认
  // 开启。所有者省略 includeCategories 字段时一律按 false（不授权分类），
  // 只有所有者主动勾选 true 才授权。月份范围缺省沿用申请值（3/6）。
  let includeCategories = false;
  if (body.includeCategories !== undefined) {
    if (typeof body.includeCategories !== 'boolean') fail(400, 'includeCategories 需为布尔值。');
    includeCategories = body.includeCategories;
  }
  let months;
  if (body.months !== undefined) {
    if (body.months !== 3 && body.months !== 6) fail(400, '月份范围需为 3 或 6。');
    months = body.months;
  }
  // 审批锚定确认：所有者提交预览所见的确切月份列表与币种（preview.months /
  // preview.currency）。服务器在批准时刻重算锚定范围，若与提交值不一致
  //（跨月/时区变更导致范围漂移）返回冲突，要求重新预览再批。可选字段：
  // 缺省（旧客户端/测试）不做范围确认，仍按申请参数锚定。
  let confirmMonths = null;
  if (body.previewMonths !== undefined) {
    if (!Array.isArray(body.previewMonths) || !body.previewMonths.every(key => typeof key === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(key))) {
      fail(400, 'previewMonths 需为 YYYY-MM 月份数组。');
    }
    confirmMonths = [...body.previewMonths].sort();
  }
  let confirmCurrency = null;
  if (body.previewCurrency !== undefined) {
    if (!CURRENCY_PATTERN.test(String(body.previewCurrency))) fail(400, 'previewCurrency 需为三位大写字母。');
    confirmCurrency = body.previewCurrency;
  }
  return { decision: body.decision, duration, includeCategories, months, confirmMonths, confirmCurrency };
}

export function validatePreferencesPayload(body) {
  if (!isPlainObject(body)) fail(400, '请求格式无效。');
  for (const key of Object.keys(body)) {
    if (!['photo', 'currency', 'settled', 'expectedRevision'].includes(key)) fail(400, '偏好包含不支持的字段。');
  }
  if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) {
    fail(400, 'expectedRevision 需为非负整数（乐观锁版本号）。');
  }
  const patch = {};
  for (const key of ['photo', 'currency', 'settled']) {
    if (body[key] !== undefined) {
      if (typeof body[key] !== 'boolean') fail(400, `${key} 需为布尔值。`);
      patch[key] = body[key];
    }
  }
  return { patch, expectedRevision: body.expectedRevision };
}

// ---------- 时区 / 时限（批准时刻锚定，绝不随时间滑动） ----------
function validTimezone(zone) {
  if (typeof zone !== 'string' || !zone) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; }
  catch { return false; }
}
function localDateOfInstant(milliseconds, zone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(milliseconds));
  const get = type => parts.find(part => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
// 'day'：所有者时区的当天结束（次日当地零点）即失效。先二分探测当地
// 日期翻转秒（DST 安全；偏移半小时/45 分钟时区同样正确），再向前回退
// 找到精确的翻转毫秒（当地零点整）。
export function dayExpiryOf(at, zone) {
  const day = localDateOfInstant(at, zone);
  let low = at, high = at + 26 * 60 * 60 * 1000;
  while (high - low > 1000) {
    const mid = Math.floor((low + high) / 2);
    if (localDateOfInstant(mid, zone) === day) low = mid; else high = mid;
  }
  // (low, high] 内含翻转瞬间：从 high 逐秒回退到最后一个「仍是当天」的
  // 秒，再在该秒内逐毫秒定位第一个「已是次日」的瞬间。
  let second = Math.floor(high / 1000) * 1000;
  while (localDateOfInstant(second, zone) !== day) second -= 1000;
  let millisecond = second;
  while (localDateOfInstant(millisecond + 1, zone) === day) millisecond += 1;
  return millisecond + 1;
}
export function expiryFor(duration, at, zone) {
  if (duration === 'day') return dayExpiryOf(at, zone);
  if (duration === '30d') return at + 30 * 24 * 60 * 60 * 1000;
  return null; // until-stopped
}

// ---------- 对外投影（camelCase 契约；name 受对方 photo 偏好控制） ----------
const requestOut = row => ({
  id: row.id, ownerId: row.ownerId, applicantId: row.applicantId, status: row.status,
  reason: row.reason, currency: row.currency ?? null, months: row.months,
  includeCategories: row.includeCategories, createdAt: row.createdAt,
});
const grantOut = row => ({
  id: row.id, ownerId: row.ownerId, recipientId: row.recipientId,
  months: row.months, currency: row.currency, includeCategories: row.includeCategories,
  duration: row.duration, status: row.status, expiresAt: row.expiresAt ?? null,
  createdAt: row.createdAt, lastOpenedAt: row.lastOpenedAt ?? null,
});

// ---------- API 工厂（cloud/localdev 同一业务规则） ----------
export function createPrivacyApi({ store, readLedger, computeSummary, profileOf, now = () => Date.now(), idPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/ }) {
  const profileFor = async userId => {
    try { return (await profileOf?.(userId)) || null; }
    catch { return null; }
  };
  const timezoneOf = async userId => {
    const profile = await profileFor(userId);
    return validTimezone(profile?.timezone) ? profile.timezone : DEFAULT_TIMEZONE;
  };
  // 对外身份：photo=true 显示名全名，false 首名 + initials（B 的口径由
  // feature 侧 views 共用；此处只投影 name/initials，绝不输出 email）。
  const identityOf = async userId => {
    const profile = await profileFor(userId);
    const raw = String(profile?.displayName || '').trim() || String(userId || '').split('-')[0];
    const preferences = await store.getPreferences(userId);
    const name = preferences.photo ? raw : firstWordOf(raw);
    return { id: userId, name, initials: initialsOf(raw), photo: preferences.photo };
  };

  async function createRequest(user, body) {
    const payload = validateRequestPayload(body);
    // id 形状按部署身份体系校验（cloud UUID / localdev localdev-<uuid>），
    // 防 REST 查询注入；组合根注入 idPattern。
    if (!idPattern.test(payload.ownerId)) fail(400, '所有者编号无效。');
    if (payload.ownerId === user.userId) fail(400, '不能向自己申请。');
    if (!(await store.related(user.userId, payload.ownerId))) {
      fail(403, '你们没有共同的群组或组织，无法申请。', 'NO_RELATION');
    }
    const row = await store.createRequest(user.userId, payload.ownerId, {
      reason: payload.reason, currency: payload.currency, months: payload.months,
      includeCategories: payload.includeCategories,
    });
    return { request: requestOut(row) };
  }

  async function listRequests(user) {
    // 惰性永久作废：对端关系已消失的 pending/active 记录写 tombstone
    //（cloud 由触发器主动作废，store.voidCounterparts 为 no-op）。
    const rows = await store.listRequests(user.userId);
    const peers = [...new Set(rows.map(row => (row.ownerId === user.userId ? row.applicantId : row.ownerId)))];
    await store.voidCounterparts(user.userId, peers);
    const fresh = await store.listRequests(user.userId);
    const incoming = [], outgoing = [];
    for (const row of fresh) {
      if (row.ownerId === user.userId) incoming.push({ ...requestOut(row), applicant: await identityOf(row.applicantId) });
      else if (row.applicantId === user.userId) outgoing.push({ ...requestOut(row), owner: await identityOf(row.ownerId) });
    }
    return { incoming, outgoing };
  }

  const ownedRequest = async (user, id) => {
    const row = await store.getRequest(user.userId, id);
    if (!row) fail(404, '申请不存在。');
    if (row.ownerId !== user.userId) fail(403, '只有所有者可以查看或处理该申请。');
    return row;
  };

  // 预览 = 批准后收件人实际打开将看到的数字：同一 computeSummary、同一
  // 锚定参数（批准时刻按所有者时区取最近 N 个完整自然月，含当月之前的
  // N 个月——「完整」不含进行中的当月）。?includeCategories / ?months
  // 让所有者切换预览；批准时以同参数锚定。
  async function preview(user, id, query = {}) {
    const row = await ownedRequest(user, id);
    if (row.status !== 'pending') fail(409, '该申请已处理。', 'REQUEST_CLOSED');
    const includeCategories = query.includeCategories === undefined ? false : query.includeCategories === 'true';
    const months = query.months === undefined ? row.months : Number(query.months);
    if (months !== 3 && months !== 6) fail(400, '月份范围需为 3 或 6。');
    const zone = await timezoneOf(user.userId);
    const keys = anchoredMonths(months, zone, now());
    const currency = row.currency || await defaultCurrencyOf(user.userId);
    const ledgerPayload = await readLedger(user.userId);
    const summary = computeSummary({ ledgerPayload, months: keys, currency, includeCategories, timezone: zone, now: now() });
    // 预览 = 收件人批准后实际打开所见。currency 偏好只裁剪所有者「资料」里
    // 的本位币标签（homeCurrency，见 preferencesFor），绝不改动已授权汇总的
    // 金额单位：summary.currency 恒为授权锚定币种（否则前端兜底 CNY 会把
    // USD 月报误显为人民币）。汇总行金额与币种不受 photo/currency/settled 影响。
    return {
      preview: summary,
      months: keys, currency,
      includeCategories, applicant: await identityOf(row.applicantId),
    };
  }

  async function decide(user, id, body) {
    const payload = validateDecisionPayload(body);
    const row = await ownedRequest(user, id);
    if (row.status !== 'pending') fail(409, '该申请已处理。', 'REQUEST_CLOSED');
    if (!(await store.related(user.userId, row.applicantId))) {
      fail(403, '你们没有共同的群组或组织，无法授权。', 'NO_RELATION');
    }
    if (payload.decision === 'reject') {
      const result = await store.decide(user.userId, id, { decision: 'reject' });
      return { status: result.status };
    }
    const zone = await timezoneOf(user.userId);
    const at = now();
    const months = anchoredMonths(payload.months ?? row.months, zone, at);
    const currency = row.currency || await defaultCurrencyOf(user.userId);
    // 分类合计：所有者主动勾选才授权（省略=false，绝不沿用申请方预选）。
    const includeCategories = payload.includeCategories;
    // 审批锚定确认：批准时刻重算的月份/币种须与所有者预览提交的值一致，
    // 否则（跨月/时区变更致范围漂移）409 要求重新预览。金额本身仍按最新
    // 账本计算（动态汇总不变），这里只确认「批准的是预览所示的确切范围」。
    if (payload.confirmMonths && JSON.stringify(payload.confirmMonths) !== JSON.stringify([...months].sort())) {
      fail(409, '月份范围已变化（跨月或时区调整），请重新预览后再批准。', 'PREVIEW_RANGE_CHANGED');
    }
    if (payload.confirmCurrency && payload.confirmCurrency !== currency) {
      fail(409, '币种已变化，请重新预览后再批准。', 'PREVIEW_RANGE_CHANGED');
    }
    const result = await store.decide(user.userId, id, {
      decision: 'approve', duration: payload.duration, months, currency, includeCategories,
      timezone: zone, expiresAt: expiryFor(payload.duration, at, zone),
    });
    return { grant: grantOut(result.grant), status: result.status };
  }

  async function withdraw(user, id) {
    const row = await store.getRequest(user.userId, id);
    if (!row) fail(404, '申请不存在。');
    if (row.applicantId !== user.userId) fail(403, '只有申请人可以撤回。');
    return store.withdraw(user.userId, id);
  }

  async function listGrants(user) {
    const rows = await store.listGrants(user.userId);
    const peers = [...new Set(rows.map(row => (row.ownerId === user.userId ? row.recipientId : row.ownerId)))];
    await store.voidCounterparts(user.userId, peers);
    const fresh = await store.listGrants(user.userId);
    const at = now();
    const granted = [], received = [];
    for (const raw of fresh) {
      const row = expireView(raw, at);
      if (row.ownerId === user.userId) granted.push(await withRecipient(row, identityOf));
      else if (row.recipientId === user.userId) received.push(await withOwner(row, identityOf));
    }
    return { granted, received };
  }

  // 只有收件人本人显式 open 才消费/返回数据。顺序纪律（返修单 #1）：
  //   1. 先读授权行验明本人收件人（第三人 403，绝不消费）；
  //   2. 再 readLedger 成功拿到 payload（读取失败不消耗查看——day 型
  //      仍可再次 open）；
  //   3. 才进 store.consume 原子「校验 + 消费 + 审计」（cloud 单事务 RPC；
  //      localdev 单串行任务）；consume 与 readLedger 之间并发撤销/到期
  //      由 consume 返回 null 按 409/410 翻译；
  //   4. computeSummary 是纯函数，消费后计算不会失败。
  async function open(user, id) {
    const row = await store.getGrant(user.userId, id);
    if (!row) fail(404, '授权不存在。');
    if (row.recipientId !== user.userId) fail(403, '只有收件人本人可以打开。');
    const ledgerPayload = await readLedger(row.ownerId);
    const outcome = await store.consume(user.userId, id, null);
    if (outcome.code === 'ALREADY_CONSUMED') fail(409, '该授权今天已打开过，明天可再看一次。', 'ALREADY_CONSUMED');
    if (outcome.code === 'GRANT_INACTIVE') fail(410, '授权已失效。', 'GRANT_INACTIVE');
    if (outcome.code === 'NOT_RECIPIENT') fail(403, '只有收件人本人可以打开。');
    if (outcome.code === 'NOT_FOUND') fail(404, '授权不存在。');
    const consumed = outcome.grant;
    const zone = await timezoneOf(consumed.ownerId);
    const summary = computeSummary({
      ledgerPayload, months: consumed.months, currency: consumed.currency,
      includeCategories: consumed.includeCategories, timezone: zone, now: now(),
    });
    // currency 偏好只裁剪所有者资料里的本位币标签（homeCurrency），绝不改动
    // 已授权汇总的金额单位：summary.currency 恒为授权锚定币种（consumed.currency），
    // 关闭本位币偏好后 USD 月报仍按 USD 显示，不会被前端兜底成 CNY。
    // 所有者允许（currency=true）时随打开响应返回其本位币标签（复用已读的
    // 该份账本首个未归档账户币种，不另读账本）；关闭则不传该字段。
    const out = { summary, openedAt: consumed.lastOpenedAt };
    const ownerPrefs = await store.getPreferences(consumed.ownerId);
    if (ownerPrefs.currency) {
      const account = (ledgerPayload?.accounts || []).find(a => !a.archived && CURRENCY_PATTERN.test(String(a.currency || '')));
      if (account?.currency) out.ownerHomeCurrency = account.currency;
    }
    return out;
  }

  async function revoke(user, id) {
    const row = await store.getGrant(user.userId, id);
    if (!row) fail(404, '授权不存在。');
    if (row.ownerId !== user.userId && row.recipientId !== user.userId) fail(403, '只有授权双方可以撤销。');
    return { grant: grantOut(expireView(await store.revoke(user.userId, id), now())) };
  }

  async function getPreferences(user) {
    const preferences = await store.getPreferences(user.userId);
    return { preferences: { photo: preferences.photo, currency: preferences.currency, settled: preferences.settled }, expectedRevision: preferences.revision };
  }

  async function putPreferences(user, body) {
    const { patch, expectedRevision } = validatePreferencesPayload(body);
    const preferences = await store.putPreferences(user.userId, patch, expectedRevision);
    return { preferences: { photo: preferences.photo, currency: preferences.currency, settled: preferences.settled }, expectedRevision: preferences.revision };
  }

  // B 视图接线：preferencesOf(userId)（displayName/timezone 一并携带）。
  async function preferencesFor(userId) {
    const preferences = await store.getPreferences(userId);
    const profile = await profileFor(userId);
    // 轻量路径：群组逐成员显示偏好（redactGroupDetail/nameOf）只需
    // photo/settled/displayName/timezone，**绝不在此读完整私人账本取
    // homeCurrency**（那会让查看每名成员都拉一份账本）。homeCurrency 仅在
    // 真正需要处（viewOf 所有者资料）经 preferencesForWithCurrency 按需读。
    return {
      photo: preferences.photo, currency: preferences.currency, settled: preferences.settled,
      displayName: profile?.displayName || '', timezone: validTimezone(profile?.timezone) ? profile.timezone : DEFAULT_TIMEZONE,
    };
  }
  // 需要本位币时才读账本（viewOf 所有者资料专用，单次）。
  async function preferencesForWithCurrency(userId) {
    const base = await preferencesFor(userId);
    const ledgerCurrency = await defaultCurrencyOf(userId).catch(() => null);
    return { ...base, homeCurrency: ledgerCurrency };
  }
  const grantsOf = userId => store.listGrants(userId);
  const requestsOf = userId => store.listRequests(userId);

  // 缺省币种：账本首个未归档账户币种（与前端 settings.currency=null 的
  // 「跟随首个账户」口径一致），无账本回退 CNY。
  async function defaultCurrencyOf(userId) {
    const ledger = await readLedger(userId);
    const account = (ledger?.accounts || []).find(a => !a.archived && CURRENCY_PATTERN.test(String(a.currency || '')));
    return account?.currency || 'CNY';
  }

  return {
    createRequest, listRequests, preview, decide, withdraw,
    listGrants, open, revoke, getPreferences, putPreferences,
    preferencesFor, preferencesForWithCurrency, grantsOf, requestsOf, logStore: store.logStore,
    timezoneOf, defaultCurrencyOf,
  };
}

// 锚定月份：截至上一个完整自然月的最近 count 个月（不含进行中的当月），
// 按所有者时区在 at 时刻计算；批准/预览后不随时间滑动。
export function anchoredMonths(count, zone, at) {
  const local = localDateOfInstant(at, zone);
  const [year, month] = local.split('-').map(Number);
  const keys = [];
  for (let i = count; i >= 1; i--) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
}

// 展示层过期视图：active 且 expiresAt 已过 → 'expired'（存储行的终态迁移
// 由 store 在读取/consume 时落盘；此处保证列表即时如实）。
function expireView(row, at) {
  if (row.status !== 'active' || !row.expiresAt) return row;
  const expiry = Date.parse(row.expiresAt);
  return Number.isFinite(expiry) && at >= expiry ? { ...row, status: 'expired' } : row;
}

// Grant 对外投影附加 owner/recipient 身份（name 受各自 photo 偏好控制）。
const withOwner = async (row, identityOf) => ({ ...grantOut(row), owner: await identityOf(row.ownerId) });
const withRecipient = async (row, identityOf) => ({ ...grantOut(row), recipient: await identityOf(row.recipientId) });

function firstWordOf(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (words.length > 1 && /^[A-Za-z]/.test(words[0])) return words[0];
  return Array.from(String(name || '').trim())[0] || '';
}
function initialsOf(name) {
  const text = String(name || '').trim();
  if (!text) return '?';
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length > 1 && /^[A-Za-z]/.test(words[0])) return words.slice(0, 2).map(word => word[0].toUpperCase()).join('');
  if (/^[A-Za-z]/.test(text)) return text.slice(0, 2).toUpperCase();
  return Array.from(text).slice(-2).join('');
}

// ================= cloud 存储（窄 RPC + settings_documents CAS） =================
// RPC：qz_privacy_op（申请/审批/撤回/撤销/列表/单行读取/关系判定，PT4xx →
// {status,code,message}）、qz_privacy_consume（消费+审计同一 Postgres 事务）、
// privacy_record_access（B 共用日志写入）。三张私有表对 service_role 也
// revoke all（对齐 qz_group_* 隔离口径）——一切读写经 SECURITY DEFINER RPC，
// 权限只在服务端以 actor（组合根已验签的当前用户）判定。
// 偏好走 settings_documents kind='privacy' 的 version CAS（对外
// expectedRevision，无记录=0，首建 version=1；过期快照 409）。

import { supabaseServiceHeaders } from '../../server-auth.mjs';

const UUID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

const rowToRequest = row => ({
  id: row.id, ownerId: row.owner_id, applicantId: row.applicant_id, status: row.status,
  reason: row.reason, currency: row.currency ?? null, months: row.months,
  includeCategories: row.include_categories, createdAt: row.created_at,
});
const rowToGrant = row => ({
  id: row.id, requestId: row.request_id, ownerId: row.owner_id, recipientId: row.recipient_id,
  months: row.months, currency: row.currency, includeCategories: row.include_categories,
  duration: row.duration, status: row.status, createdAt: row.created_at,
  expiresAt: row.expires_at ?? null, consumedAt: row.consumed_at ?? null,
  revokedAt: row.revoked_at ?? null, voidedAt: row.voided_at ?? null,
  lastOpenedAt: row.last_opened_at ?? null,
});

export function createCloudPrivacyStore({ supabaseUrl, serviceKey, fetchImpl = globalThis.fetch, now = () => Date.now() }) {
  const base = String(supabaseUrl || '').replace(/\/$/, '');
  const unavailable = () => fail(503, '云端隐私服务暂不可用。');
  const rpcRaw = async (name, args) => {
    let response;
    try {
      response = await fetchImpl(base + '/rest/v1/rpc/' + name, {
        method: 'POST',
        headers: { ...supabaseServiceHeaders(serviceKey), 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
      });
    } catch { throw unavailable(); }
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      if (/^PT(400|401|403|404|409|410)$/.test(error?.code)) {
        const status = Number(error.code.slice(2));
        const code = status === 403 && /没有共同/.test(error.message || '') ? 'NO_RELATION'
          : status === 409 && /待处理/.test(error.message || '') ? 'PENDING_EXISTS'
          : undefined;
        fail(status, error.message, code);
      }
      throw unavailable();
    }
    return response.json();
  };
  const op = (name, actor, target, data = {}) => rpcRaw('qz_privacy_op', { op: name, actor, target, data });
  const rest = async (path, method = 'GET', body) => {
    let response;
    try {
      response = await fetchImpl(base + '/rest/v1/' + path, {
        method,
        headers: { ...supabaseServiceHeaders(serviceKey), 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch { throw unavailable(); }
    if (!response.ok) throw unavailable();
    return response.json();
  };

  const preferencesWhere = owner => `settings_documents?user_id=eq.${owner}&kind=eq.privacy`;
  const readPreferences = async owner => {
    const [row] = await rest(preferencesWhere(owner) + '&select=payload,version');
    return row || null;
  };

  return {
    async createRequest(actorId, ownerId, fields) {
      if (!UUID_PATTERN.test(ownerId)) fail(400, '所有者编号无效。');
      return rowToRequest(await op('create', actorId, ownerId, fields));
    },
    async listRequests(actorId) {
      const rows = await op('list-requests', actorId, null);
      return (rows || []).map(rowToRequest);
    },
    async getRequest(actorId, id) {
      if (!UUID_PATTERN.test(String(id))) return null;
      const row = await op('get-request', actorId, id);
      return row ? rowToRequest(row) : null;
    },
    async decide(actorId, id, payload) {
      const result = await op(payload.decision, actorId, id, {
        duration: payload.duration, months: payload.months, currency: payload.currency,
        includeCategories: payload.includeCategories, timezone: payload.timezone,
        // 服务端时钟权威：day/30d 截止由 service 层按所有者时区在批准时刻
        // 锚定（DST 安全，见 expiryFor）；RPC 以 data.expiresAt 为准，
        // 缺省才用 SQL 端计算（独立 SQL 调用兼容）。
        expiresAt: payload.expiresAt === null || payload.expiresAt === undefined ? null : new Date(payload.expiresAt).toISOString(),
      });
      return { status: result.status, ...(result.grant ? { grant: rowToGrant(result.grant) } : {}) };
    },
    withdraw(actorId, id) {
      if (!UUID_PATTERN.test(String(id))) fail(404, '申请不存在。');
      return op('withdraw', actorId, id);
    },
    async listGrants(actorId) {
      const rows = await op('list-grants', actorId, null);
      return (rows || []).map(rowToGrant);
    },
    async getGrant(actorId, id) {
      if (!UUID_PATTERN.test(String(id))) return null;
      const row = await op('get-grant', actorId, id);
      return row ? rowToGrant(row) : null;
    },
    async consume(actorId, id) {
      if (!UUID_PATTERN.test(String(id))) return { code: 'NOT_FOUND' };
      const row = await rpcRaw('qz_privacy_consume', { grant_id: id, recipient: actorId });
      if (row) return { grant: rowToGrant(row) };
      // null：按行状态翻译。关系已消失的 consumed 行也归 410（触发器通常
      // 已主动 void；这里兜底惰性作废，与 localdev 语义一致）。
      const current = await op('get-grant', actorId, id);
      if (!current) return { code: 'NOT_FOUND' };
      if (current.recipient_id !== actorId) return { code: 'NOT_RECIPIENT' };
      if (current.status === 'consumed') {
        if ((await op('related', actorId, current.owner_id)) === true) return { code: 'ALREADY_CONSUMED' };
        await op('void-peer', actorId, current.owner_id);
        return { code: 'GRANT_INACTIVE' };
      }
      if (current.status === 'active' && (await op('related', actorId, current.owner_id)) !== true) {
        await op('void-peer', actorId, current.owner_id);
      }
      return { code: 'GRANT_INACTIVE' };
    },
    async revoke(actorId, id) {
      if (!UUID_PATTERN.test(String(id))) fail(404, '授权不存在。');
      return rowToGrant(await op('revoke', actorId, id));
    },
    // cloud 由 SQL 触发器主动作废（group/org 成员删除 + 注销），无需 JS 惰性路径。
    async voidCounterparts() {},
    async related(a, b) {
      if (!UUID_PATTERN.test(String(b))) return false;
      return (await op('related', a, b)) === true;
    },
    async getPreferences(userId) {
      const row = await readPreferences(userId);
      const payload = row?.payload || {};
      return {
        photo: payload.photo !== false, currency: payload.currency !== false,
        settled: payload.settled !== false, revision: row?.version ?? 0,
      };
    },
    async putPreferences(userId, patch, expectedRevision) {
      // version CAS：读最新 → 校验 expectedRevision → 条件 PATCH / 首建 POST。
      // 并发竞态由条件写裁决（PATCH 0 行 / POST 冲突 → 409），不做静默重试
      // ——expectedRevision 是客户端快照语义，过期即拒绝。
      const row = await readPreferences(userId);
      const current = row?.version ?? 0;
      if (current !== expectedRevision) fail(409, '偏好已被其他会话更新，请刷新后重试。', 'REVISION_CONFLICT');
      const payload = {
        userId,
        photo: row?.payload?.photo !== false,
        currency: row?.payload?.currency !== false,
        settled: row?.payload?.settled !== false,
        ...patch,
      };
      if (row) {
        const result = await rest(preferencesWhere(userId) + '&version=eq.' + current, 'PATCH', { payload, version: current + 1 });
        if (result.length !== 1) fail(409, '偏好已被其他会话更新，请刷新后重试。', 'REVISION_CONFLICT');
      } else {
        let response;
        try {
          response = await fetchImpl(base + '/rest/v1/settings_documents', {
            method: 'POST',
            headers: { ...supabaseServiceHeaders(serviceKey), 'Content-Type': 'application/json', Prefer: 'return=representation,resolution=ignore-duplicates' },
            body: JSON.stringify({ user_id: userId, kind: 'privacy', payload, version: 1 }),
          });
        } catch { throw unavailable(); }
        if (!response.ok) throw unavailable();
        const created = await response.json();
        if (created.length !== 1) fail(409, '偏好已被其他会话更新，请刷新后重试。', 'REVISION_CONFLICT');
      }
      return { photo: payload.photo, currency: payload.currency, settled: payload.settled, revision: current + 1 };
    },
    logStore: {
      insert(event) {
        return rpcRaw('privacy_record_access', {
          owner: event.ownerId, actor: event.actorId ?? null, kind: event.kind,
          ref: event.refId ?? null, detail: event.detail ?? {},
        });
      },
      async listForOwner(ownerId, sinceIso) {
        const rows = await rpcRaw('qz_privacy_op', { op: 'list-events', actor: ownerId, target: null, data: { since: sinceIso ?? null } });
        return rows || [];
      },
    },
  };
}