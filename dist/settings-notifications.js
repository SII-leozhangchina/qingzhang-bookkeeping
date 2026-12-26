(function(root) {
  'use strict';

  // =========================================================
  // settings-notifications.js — Settings 通知面板的纯逻辑核心
  // （DOM/网络/存储无关；与 dist/budget-alerts.js 同一纪律：纯函数显式收
  //  now 参数，核心不藏 Date.now()）。
  //
  // 职责：
  //  1. 偏好形状（账本 payload 顶层 `notifications`，复用 budgets/budgetAlerts
  //     的存储模式——老账本缺席视为默认值，读取绝不迁移/报错，首次写入自然
  //     长出字段；服务端 validateLedgerDocument 对未知顶层字段向前兼容放行）：
  //       { version: 1,
  //         quiet:   { enabled, start, end }        // 'HH:MM'，本地时区
  //         summary: { enabled, schedule }          // 三档，见 SCHEDULES
  //         items:   [ {id, kind, month, createdAt, readAt, payload} ] }
  //     items 是「月度小结」收件箱条目（真实账本数据派生的快照，经与预算
  //     提醒同一条 commit(expectedRevision) 通道落库）。
  //  2. 免打扰时段判定（跨午夜窗口 + 精确边界语义，见 isQuietAt 头注）。
  //  3. 月度小结调度与生成：
  //     - schedule 三档（设计稿 SettingsNotifications.dc.html「Send it on」）：
  //         'first-evening'  每月 1 日 18:00 起可投递；
  //         'first-morning'  每月 1 日 07:00 起可投递；
  //         'last-sunday'    当月最后一个周日 18:00 起可投递。
  //     - 没有后台守护进程：生成只发生在「应用打开/收件箱刷新时检查到期」
  //       （dueSummary 纯派生），UI 文案必须如实说明这一点。
  //     - 统计口径完全复用 QingZhangReportStats（resolvePeriod/currencyBreakdown）：
  //       上一自然月、按原币种分组、整数分、剔除 transfer/balance、去重、
  //       待核对照常计入、绝不折算。本模块不重算任何金额。
  //  4. 投递门（quiet hours）：到期的小结若落在免打扰窗口内 → 排队
  //     （不生成、不投递），窗口结束后下一次应用打开/刷新时投递。排队是
  //     「延迟生成」而不是「先生成再压着不显示」——不存在后台定时器。
  //  5. 已读语义与 budget-alerts.js 同款：readAt 一旦写入不再刷新，幂等。
  //
  // 隔离：本模块一切输入都是「当前用户的账本 payload」。偏好/条目随账本
  // 存储（localdev users/<id>/ledger.json），天然按用户隔离；「作用域」
  // （个人账本 vs 群组）由调用方传入 scopeKey 并进 item id——同一用户不同
  // 作用域的小结互不覆盖。本模块自身不读全局、不写盘、不发请求。
  // =========================================================

  const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;
  const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
  const SCHEDULES = ['first-evening', 'first-morning', 'last-sunday'];
  const MAX_ITEMS = 240;            // 20 年 × 12 月；超出丢最旧（含已读）。
  const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

  const S = () => {
    const stats = root.QingZhangReportStats;
    if (!stats) throw new Error('QingZhangReportStats 未加载：请先引入 dist/report-stats.js。');
    return stats;
  };

  function dateOf(now) {
    const date = now instanceof Date ? now : new Date(now);
    if (Number.isNaN(date.getTime())) throw new Error('now 必须是合法时间。');
    return date;
  }
  const pad2 = n => String(n).padStart(2, '0');
  const monthOf = date => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
  const minutesOf = hhmm => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };

  // ---------- 偏好读取（宽容降级，绝不因坏数据报错） ----------
  const DEFAULTS = Object.freeze({
    quiet: Object.freeze({ enabled: false, start: '22:00', end: '07:00' }),
    summary: Object.freeze({ enabled: false, schedule: 'first-evening' }),
  });

  function readPrefs(ledger) {
    const raw = ledger && typeof ledger === 'object' ? ledger.notifications : null;
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const quietSource = source.quiet && typeof source.quiet === 'object' && !Array.isArray(source.quiet) ? source.quiet : {};
    const summarySource = source.summary && typeof source.summary === 'object' && !Array.isArray(source.summary) ? source.summary : {};
    const items = Array.isArray(source.items) ? source.items.filter(item =>
      item && typeof item === 'object' && typeof item.id === 'string' && typeof item.month === 'string') : [];
    return {
      version: 1,
      quiet: {
        enabled: quietSource.enabled === true,
        start: HHMM.test(String(quietSource.start || '')) ? quietSource.start : DEFAULTS.quiet.start,
        end: HHMM.test(String(quietSource.end || '')) ? quietSource.end : DEFAULTS.quiet.end,
      },
      summary: {
        enabled: summarySource.enabled === true,   // 老账本/未设置 → 关闭（明确在 Settings 开启才投递；绝不静默替用户订阅）。
        schedule: SCHEDULES.includes(summarySource.schedule) ? summarySource.schedule : DEFAULTS.summary.schedule,
      },
      items: items.slice(-MAX_ITEMS),
    };
  }

  // 写回形状：浅拷贝账本 + 全新 notifications 字段（其余字段原引用保持，
  // 与 budgets.js withRecords / budget-alerts.js syncAlerts 同约定）。
  function withPrefs(ledger, prefs) {
    return { ...ledger, notifications: copy({ version: 1, quiet: prefs.quiet, summary: prefs.summary, items: prefs.items }) };
  }

  // setQuiet(ledger, patch)：enabled/start/end 白名单校验（非法值抛错——
  // 写路径必须响亮失败，读路径才宽容）。start === end 视为无效窗口
  // （空窗与全天窗二义，拒绝；UI select 同样约束）。
  function setQuiet(ledger, patch) {
    const prefs = readPrefs(ledger);
    const next = { ...prefs.quiet, ...(patch || {}) };
    if (typeof next.enabled !== 'boolean') throw new Error('quiet.enabled 必须是布尔值。');
    if (!HHMM.test(String(next.start)) || !HHMM.test(String(next.end))) throw new Error('免打扰时间需为 HH:MM。');
    if (next.start === next.end) throw new Error('免打扰开始与结束时间不能相同。');
    return withPrefs(ledger, { ...prefs, quiet: { enabled: next.enabled, start: next.start, end: next.end } });
  }

  // setSummary(ledger, patch)：enabled 布尔 + schedule 三档白名单。
  function setSummary(ledger, patch) {
    const prefs = readPrefs(ledger);
    const next = { ...prefs.summary, ...(patch || {}) };
    if (typeof next.enabled !== 'boolean') throw new Error('summary.enabled 必须是布尔值。');
    if (!SCHEDULES.includes(next.schedule)) throw new Error('summary.schedule 不在支持列表内。');
    return withPrefs(ledger, { ...prefs, summary: { enabled: next.enabled, schedule: next.schedule } });
  }

  // ---------- 免打扰窗口 ----------
  // isQuietAt(quiet, now)：本地时区分钟数判定。语义（测试钉死）：
  //   - 窗口 [start, end)：start 当分钟即静音（含），end 当分钟即恢复（不含）。
  //   - start < end：同日窗口（如 01:00–06:00）。
  //   - start > end：跨午夜窗口（如 22:00–07:00）→ minute >= start 或 minute < end。
  //   - enabled=false → 恒 false。start===end 在写路径已拒绝；读路径若
  //     出现（手工构造）按「不静音」处理（保守：宁可不压通知也不全天压）。
  function isQuietAt(quiet, now) {
    if (!quiet || quiet.enabled !== true) return false;
    if (!HHMM.test(String(quiet.start)) || !HHMM.test(String(quiet.end))) return false;
    const start = minutesOf(quiet.start), end = minutesOf(quiet.end);
    if (start === end) return false;
    const date = dateOf(now);
    const minute = date.getHours() * 60 + date.getMinutes();
    return start < end ? (minute >= start && minute < end) : (minute >= start || minute < end);
  }

  // quietEndAt(quiet, now)：当前静音窗口的结束时刻（Date，本地时区）。
  // 不在窗口内 → null。跨午夜且当前在凌晨段 → 今天 end；在晚间段 → 明天 end。
  function quietEndAt(quiet, now) {
    if (!isQuietAt(quiet, now)) return null;
    const date = dateOf(now);
    const start = minutesOf(quiet.start), end = minutesOf(quiet.end);
    const minute = date.getHours() * 60 + date.getMinutes();
    const out = new Date(date.getFullYear(), date.getMonth(), date.getDate(), Math.floor(end / 60), end % 60, 0, 0);
    if (start > end && minute >= start) out.setDate(out.getDate() + 1);
    return out;
  }

  // nextQuietTransition(quiet, now)：下一次窗口边界（进入或退出）。
  // 返回 { at: Date, kind: 'start'|'end' }；quiet 关闭/非法 → null。
  // 语义与 isQuietAt 完全同源（[start,end) 分钟粒度）：
  //   - 现在窗口内 → 下一个 end（quietEndAt 同一 Date）；
  //   - 现在窗口外 → 下一个 start（今天 start 若仍在未来，否则明天；
  //     跨午夜窗口凌晨段结束后，下一个 start 是今晚）。
  // 收件箱页据此对「进入/退出」两个边界都排一次性定时器（ opened 一分钟
  // 后进入窗口也能准点静音；到点重渲后再排下一个边界）。
  function nextQuietTransition(quiet, now) {
    if (!quiet || quiet.enabled !== true) return null;
    if (!HHMM.test(String(quiet.start)) || !HHMM.test(String(quiet.end))) return null;
    if (quiet.start === quiet.end) return null;
    const date = dateOf(now);
    if (isQuietAt(quiet, date)) return { at: quietEndAt(quiet, date), kind: 'end' };
    const start = minutesOf(quiet.start);
    const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), Math.floor(start / 60), start % 60, 0, 0);
    if (at.getTime() <= date.getTime()) at.setDate(at.getDate() + 1);
    return { at, kind: 'start' };
  }

  // ---------- 月度小结调度 ----------
  // 当月最后一个周日（本地时区）：从月末往回找 dayOfWeek===0。
  function lastSundayOf(monthKey) {
    if (!MONTH_KEY.test(String(monthKey))) throw new Error(`月份无效：${monthKey}。`);
    const [y, m] = monthKey.split('-').map(Number);
    const date = new Date(y, m, 0);            // 当月最后一天
    date.setDate(date.getDate() - date.getDay());
    return date;
  }

  // scheduledAt(schedule, monthKey)：该月小结的可投递时刻（本地时区 Date）。
  function scheduledAt(schedule, monthKey) {
    if (!SCHEDULES.includes(schedule)) throw new Error(`schedule 无效：${schedule}。`);
    if (!MONTH_KEY.test(String(monthKey))) throw new Error(`月份无效：${monthKey}。`);
    const [y, m] = monthKey.split('-').map(Number);
    if (schedule === 'last-sunday') { const d = lastSundayOf(monthKey); d.setHours(18, 0, 0, 0); return d; }
    return new Date(y, m - 1, 1, schedule === 'first-morning' ? 7 : 18, 0, 0, 0);
  }

  // 条目 id：JSON 数组编码（kind, scopeKey, month）——scopeKey 可含 ':' 等
  // 分隔符字符，JSON 编码不可碰撞（budget-alerts.js alertId 同款手法）。
  function summaryItemId(scopeKey, month) {
    return `summary:${JSON.stringify([String(scopeKey), String(month)])}`;
  }

  // previousMonthKey(now)：now 所在自然月的上一月（跨年正确）。
  function previousMonthKey(now) {
    const date = dateOf(now);
    const prev = new Date(date.getFullYear(), date.getMonth() - 1, 1);
    return monthOf(prev);
  }

  // ---------- 小结统计（完全委托 report-stats，绝不重算） ----------
  // buildSummary(ledger, now)：上一自然月的按币种收支快照。输出：
  //   { month, from, to, currencies: [{currency, incomeCents, expenseCents,
  //     netCents, incomeCount, expenseCount}], rowCount }
  // 空期如实 rowCount:0 / currencies:[]（投递层据此决定「无活动不投递」）。
  function buildSummary(ledger, now) {
    const stats = S();
    const month = previousMonthKey(now);
    const resolved = stats.resolvePeriod({ kind: 'month', key: month }, now);
    const transactions = ledger && Array.isArray(ledger.transactions) ? ledger.transactions : [];
    const categories = ledger && Array.isArray(ledger.categories) ? ledger.categories : [];
    const breakdown = stats.currencyBreakdown(transactions, resolved, categories);
    return {
      month, from: resolved.from, to: resolved.to,
      currencies: breakdown.byCurrency.map(row => ({
        currency: row.currency,
        incomeCents: row.incomeCents, expenseCents: row.expenseCents, netCents: row.netCents,
        incomeCount: row.incomeCount, expenseCount: row.expenseCount,
      })),
      rowCount: breakdown.rowCount,
    };
  }

  // ---------- 到期判定与投递（纯派生） ----------
  // dueSummary(ledger, now, scopeKey)：当前是否有到期未投递的小结。
  // 规则：summary.enabled 且 now >= scheduledAt(schedule, 当前月) 且该
  // (scopeKey, 上一月) 条目不存在 → 到期。免打扰窗口内 → { due:false,
  // queued:true, releaseAt }（排队：窗口结束后投递；无后台定时器，下一次
  // 应用打开/收件箱刷新时复查）。上一月无任何收支行（rowCount 0）→
  // 仍投递一条「无活动」小结？——不。空期不投递（诚实：没有可总结的内容
  // 就不打扰），但也不落条目，下月窗口自然滚动。
  function dueSummary(ledger, now, scopeKey) {
    const date = dateOf(now);
    const prefs = readPrefs(ledger);
    const scope = String(scopeKey == null ? 'personal' : scopeKey);
    if (!prefs.summary.enabled) return { due: false, queued: false, releaseAt: null, month: null };
    const month = previousMonthKey(date);
    const id = summaryItemId(scope, month);
    if (prefs.items.some(item => item.id === id)) return { due: false, queued: false, releaseAt: null, month };
    const scheduled = scheduledAt(prefs.summary.schedule, monthOf(date));
    if (date.getTime() < scheduled.getTime()) return { due: false, queued: false, releaseAt: null, month };
    if (isQuietAt(prefs.quiet, date)) return { due: false, queued: true, releaseAt: quietEndAt(prefs.quiet, date), month };
    const summary = buildSummary(ledger, date);
    if (summary.rowCount === 0) return { due: false, queued: false, releaseAt: null, month };
    return { due: true, queued: false, releaseAt: null, month, id, summary };
  }

  // deliverSummary(ledger, now, scopeKey)：纯派生投递。到期 → 追加条目
  // （createdAt = now ISO；readAt null）并返回 { state, changed:true, item }；
  // 未到期/已投递/静音排队/空期 → { state: 规范化账本, changed: 仅规范化,
  // item:null }。幂等：同输入两次调用 deepEqual（createdAt 由显式 now 决定）。
  // 调用方（页面/inbox 读路径的动作层）把 state.notifications 并入 pending
  // 经既有 commit(expectedRevision) 通道提交权威；本模块绝不自行写。
  function deliverSummary(ledger, now, scopeKey) {
    const date = dateOf(now);
    const prefs = readPrefs(ledger);
    const verdict = dueSummary(ledger, date, scopeKey);
    // 字段缺席且无可写内容 → 原样返回（绝不因「查看」给老账本长出字段）。
    const absent = !ledger || ledger.notifications === undefined || ledger.notifications === null;
    if (!verdict.due && absent) return { state: ledger, changed: false, item: null };
    const normalized = withPrefs(ledger || {}, prefs);
    if (!verdict.due) {
      const changed = JSON.stringify((ledger || {}).notifications) !== JSON.stringify(normalized.notifications);
      return { state: normalized, changed, item: null };
    }
    const item = {
      id: verdict.id, kind: 'summary', month: verdict.month,
      createdAt: date.toISOString(), readAt: null,
      payload: verdict.summary,
    };
    const items = [...prefs.items, item].slice(-MAX_ITEMS);
    const state = withPrefs(ledger || {}, { ...prefs, items });
    return { state, changed: true, item: copy(item) };
  }

  // ---------- 读取面 ----------
  // 预算提醒的免打扰投影（第五源共用同一窗口判定）：窗口内未读提醒
  // 暂不展示、不计徽标；已读历史照常可见（读状态绝不改写）。快照本体
  // 留在账本（budgetAlerts.alerts/reads 原样），窗口结束后同一批未读
  // 提醒原 id 恢复展示——不重复生成、不丢已读。纯投影：不写任何状态。
  function visibleAlerts(ledger, alerts, now) {
    const prefs = readPrefs(ledger);
    const list = Array.isArray(alerts) ? alerts : [];
    if (!isQuietAt(prefs.quiet, now)) return { alerts: list, held: 0, releaseAt: null };
    const visible = list.filter(alert => alert && alert.readAt);
    return { alerts: visible, held: list.length - visible.length, releaseAt: quietEndAt(prefs.quiet, now) };
  }

  // listItems(ledger, scopeKey)：当前作用域的小结条目，新→旧（createdAt 降序，
  // 同刻按 id 稳定）。只读，不改输入。scopeKey 过滤保证跨作用域不串。
  function listItems(ledger, scopeKey) {
    const scope = String(scopeKey == null ? 'personal' : scopeKey);
    // JSON 编码不可碰撞（budget-alerts.js alertId 同款）：按 id 全等过滤。
    const ids = new Set(readPrefs(ledger).items.map(item => item.id));
    return readPrefs(ledger).items
      .filter(item => item.kind === 'summary' && item.id === summaryItemId(scope, item.month) && ids.has(item.id))
      .slice()
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || a.id.localeCompare(b.id));
  }
  function unreadCount(ledger, scopeKey) {
    return listItems(ledger, scopeKey).filter(item => !item.readAt).length;
  }

  // markRead(ledger, id, now)：幂等（保留首次 readAt；不存在 → no-op）。
  function markRead(ledger, id, now) {
    const date = dateOf(now);
    const prefs = readPrefs(ledger);
    const at = prefs.items.findIndex(item => item.id === id);
    if (at < 0 || typeof prefs.items[at].readAt === 'string') {
      return { state: withPrefs(ledger || {}, prefs), changed: false };
    }
    const items = prefs.items.map((item, index) => index === at ? { ...item, readAt: date.toISOString() } : item);
    return { state: withPrefs(ledger || {}, { ...prefs, items }), changed: true };
  }

  root.QingZhangSettingsNotifications = {
    DEFAULTS, SCHEDULES, readPrefs, withPrefs, setQuiet, setSummary,
    isQuietAt, quietEndAt, nextQuietTransition, lastSundayOf, scheduledAt, summaryItemId,
    previousMonthKey, buildSummary, dueSummary, deliverSummary,
    visibleAlerts, listItems, unreadCount, markRead,
  };
  if (typeof window === 'undefined' && typeof module === 'object' && module.exports) module.exports = root.QingZhangSettingsNotifications;
})(typeof window === 'undefined' ? globalThis : window);