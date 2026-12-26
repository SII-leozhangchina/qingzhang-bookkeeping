(function(root) {
  'use strict';

  // =========================================================
  // budget-alerts.js — 预算 80% 提醒（纯函数，DOM/网络无关）。
  //
  // 职责：在「当前自然月」对每条 (month, categoryId, currency) 预算行判定
  // 是否达到提醒阈值，生成/合并提醒快照；读状态与开关也在本模块。检测口径
  // 完全复用 dist/budget-stats.js budgetComparison(transactions, budgets)：
  //   - 有效支出归集（flowOf/去重/币种归集/未分类 '' 桶）不在此重算，
  //     只消费 budgetComparison 的行结果，保证与预算页同一口径；
  //   - 月份过滤：提醒只针对调用方传入 now 所在的自然月（currentMonth(now)
  //     = YYYY-MM）。纯函数一律显式收 now 参数，核心不藏 Date.now()；
  //   - 阈值判定（全部整数分比较，无浮点）：
  //       无预算（budgetCents===null）→ 不提醒；
  //       零预算（amountCents===0）→ 仅 spentCents>0 提醒；
  //       其余 → spentCents*5 >= budgetCents*4（即 ≥80%）提醒；
  //   - 提醒身份：id = `alert:${ledgerId}:${month}:${categoryId}:${currency}`，
  //     四段中 categoryId/currency 可能含 ':' 等分隔符字符，故用
  //     JSON.stringify([ledgerId, month, categoryId, currency]) 编码为
  //     JSON 数组再前缀——空串、':'、'2026-11' 之类构造串无法与其它行碰撞。
  //
  // 存储位置：账本 payload 顶层 `budgetAlerts`
  //   { enabled: Boolean, reads: { [alertId]: ISO 时间串 } ,
  //     alerts: [ {id, month, categoryId, currency, budgetCents, spentCents} ] }
  // （复用 budgets 数组的存储模式：老账本缺席该字段 → 视为关闭 + 空提醒，
  //  读取绝不迁移、绝不报错，首次写入自然长出字段。）
  //   - alerts 只存快照（触发时的 budgetCents/spentCents），读取侧合并时
  //     新值覆盖快照数值、保留 readAt；
  //   - reads 用 id→readAt 的 map（对象），key 是不可碰撞的 JSON 编码 id；
  //     map 形状服务端按“键为字符串、值为 ISO 串”逐键校验。
  //
  // 并发写入边界（重要）：本模块绝不自己 POST/写盘。syncAlerts 是纯派生
  // derive-from-(ledger, transactions, now)，返回 {state, changed, alerts}；
  // 调用方（ledger-actions.js 的 setBudgetAlertsEnabled/markBudgetAlertRead，
  // 或任何交易/预算变更后的同步动作）把 state.budgetAlerts 并入 pending，
  // 经既有 commit(expectedRevision) 通道提交权威。409（REVISION_CONFLICT）
  // 冲突即既有乐观锁机制：失败保持 before，本模块无需、也不得自行写。
  //
  // 幂等与合并（dedup）语义：
  //   - syncAlerts 调用两次必须产出完全相同的输出（纯函数 + 稳定排序）；
  //   - 同 id 的旧快照已读（reads 有 readAt）→ 保留读状态，不重复提醒；
  //   - 支出短暂跌回 80% 以下再重新越线：id 不变、readAt 不丢、不产生重复
  //     提醒；重新越线时仅刷新快照里的 budgetCents/spentCents；
  //   - 行跌回 80% 以下 → 快照保留在 alerts（历史），但 listAlerts 的
  //     “当前命中”以 enabled 与快照存在为准；disabled 时 listAlerts 返回
  //     空列表（reads 不删，重新开启不会对已读项再次提醒）。
  // =========================================================

  const S = () => {
    const stats = root.QingZhangBudgetStats;
    if (!stats) throw new Error('QingZhangBudgetStats 未加载：请先引入 dist/budget-stats.js。');
    return stats;
  };
  const B = () => {
    const budgets = root.QingZhangBudgets;
    if (!budgets) throw new Error('QingZhangBudgets 未加载：请先引入 dist/budgets.js。');
    return budgets;
  };
  const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

  // ---------- 基础形状 ----------
  const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
  const CURRENCY_PATTERN = /^[A-Z]{3}$/;
  const MAX_ALERTS = 10000;          // 与服务端 MAX_BUDGETS 同量级（见 server-ledger-validate.mjs）。
  const MAX_CATEGORY_ID = 200;       // 与 budgets.js 的标签语义上限一致。
  const MAX_AMOUNT_CENTS = 1e14;     // 与 budgets.js MAX_AMOUNT_CENTS 同口径。

  // now（Date 或可转 Date 的值）→ 'YYYY-MM'（本地时区自然月，与账本
  // localDate 同一取年月口径）。非法输入抛错（核心不静默吞时间错误）。
  function currentMonth(now) {
    const date = now instanceof Date ? now : new Date(now);
    if (Number.isNaN(date.getTime())) throw new Error('now 必须是合法时间。');
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }

  // 提醒 id：JSON 数组编码四段键（ledgerId, month, categoryId, currency），
  // 空串/含 ':' 的构造串都只对应唯一的 JSON 文本，不可能与他行碰撞。
  function alertId(ledgerId, month, categoryId, currency) {
    return `alert:${JSON.stringify([String(ledgerId), String(month), String(categoryId), String(currency)])}`;
  }

  // 反序列化（老账本兼容）：payload.budgetAlerts 缺席/null/非对象 →
  // { enabled:false, reads:{}, alerts:[] }；字段损坏按宽容策略降级
  // （enabled 非布尔 → false；reads/alerts 非对象/数组 → 空），读取绝不
  // 因提醒数据失败（与 budgets readBudgets 同一宽容边界）。
  function readAlertState(ledger) {
    const raw = ledger && typeof ledger === 'object' ? ledger.budgetAlerts : null;
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const alerts = Array.isArray(source.alerts) ? source.alerts : [];
    const readsSource = source.reads && typeof source.reads === 'object' && !Array.isArray(source.reads) ? source.reads : {};
    const reads = {};
    // 只保留键为合法提醒 id、值为字符串的条目（损坏键跳过）。
    for (const [key, value] of Object.entries(readsSource)) {
      if (typeof value === 'string') reads[key] = value;
    }
    return { enabled: source.enabled === true, reads, alerts };
  }
  // 序列化：写回账本用的规范对象（深拷贝）。
  function serializeAlertState(ledger) { return copy(readAlertState(ledger)); }

  // 当前是否开启提醒（老账本/未设置 → false，未开通不提醒）。
  function isEnabled(ledger) { return readAlertState(ledger).enabled; }

  // ---------- 阈值判定 ----------
  // 行是否命中提醒（整数分比较）：no-budget → 否；零预算 → 有支出一律
  // 提醒（0 分预算任何正支出都视为越线）；其余 → spent*5 >= budget*4。
  function qualifies(row) {
    if (row.budgetCents === null || row.budgetCents === undefined) return false;
    if (!Number.isSafeInteger(row.spentCents) || row.spentCents < 0) return false;
    if (row.budgetCents === 0) return row.spentCents > 0;
    return row.spentCents * 5 >= row.budgetCents * 4;
  }

  // ---------- 纯派生 ----------
  // syncAlerts(ledger, transactions, now)：
  //   - 以 budgetComparison(transactions, readBudgets(ledger)) 的全部行为
  //     比较基准，只取 month === currentMonth(now) 的行做阈值判定；
  //   - 开关关闭（enabled !== true）→ 不生成新快照、alerts 保持已存内容
  //     原样（历史保留，绝不删除）；changed 仅在存储形态需要规范化时为 true；
  //   - 开启 → 命中行与已存快照按 id MERGE：同 id 保留 readAt、刷新快照
  //     数值；未命中的旧快照保留（去重语义：跌回线下再越线不新增重复）；
  //   - 输出 state 是浅拷贝账本 + 全新 budgetAlerts 字段（其余字段原引用
  //     保持，与 budgets.js withRecords 同约定）；幂等：同输入两次调用
  //     deepEqual（排序稳定 + 无时间戳混入）。
  function syncAlerts(ledger, transactions, now) {
    const month = currentMonth(now);
    const stored = readAlertState(ledger);
    if (!stored.enabled) {
      // 关闭：纯规范化返回，不产生提醒、不丢已存快照与已读状态。
      const normalized = { enabled: false, reads: { ...stored.reads }, alerts: [...stored.alerts] };
      const changed = !ledger || JSON.stringify(ledger.budgetAlerts) !== JSON.stringify(normalized);
      return { state: { ...ledger, budgetAlerts: normalized }, changed, alerts: [] };
    }
    const comparison = S().budgetComparison(transactions, B().readBudgets(ledger));
    // 快照按 id 索引；保留旧快照顺序（先存先排），新命中行追加其后。
    const byId = new Map();
    for (const snapshot of stored.alerts) {
      if (snapshot && typeof snapshot.id === 'string' && !byId.has(snapshot.id)) {
        byId.set(snapshot.id, snapshot);
      }
    }
    for (const row of comparison) {
      if (row.month !== month) continue;             // 仅当前自然月。
      if (!qualifies(row)) continue;                // 阈值/no-budget/零预算判定。
      const id = alertId(ledgerOf(ledger), row.month, row.categoryId, row.currency);
      const snapshot = {
        id, month: row.month, categoryId: row.categoryId, currency: row.currency,
        budgetCents: row.budgetCents, spentCents: row.spentCents,
      };
      const previous = byId.get(id);
      if (previous) {
        // 同 id：刷新快照数值，读状态在 reads map，不在此重复存。
        byId.set(id, { ...snapshot });
      } else {
        byId.set(id, snapshot);
      }
    }
    // 保留旧快照的相对顺序；新命中行追加在尾部（稳定且幂等）。
    const previousIds = new Set(stored.alerts.filter(s => s && typeof s.id === 'string').map(s => s.id));
    const alerts = [];
    for (const snapshot of stored.alerts) {
      if (snapshot && byId.has(snapshot.id)) alerts.push(byId.get(snapshot.id));
    }
    for (const snapshot of byId.values()) {
      if (!previousIds.has(snapshot.id)) alerts.push(snapshot);
    }
    // reads：只保留仍出现在 alerts 或已存的键（合并绝不清空已读）。
    const reads = { ...stored.reads };
    const next = { enabled: true, reads, alerts };
    const changed = JSON.stringify(ledger?.budgetAlerts) !== JSON.stringify(next);
    const listing = alerts.map(s => ({ ...s, readAt: reads[s.id] || null }));
    return { state: { ...ledger, budgetAlerts: next }, changed, alerts: listing };
  }

  // 账本身份：payload 没有 ledgerId 字段（单账本 payload 结构），用固定
  // 'default'；alert id 的 ledgerId 段由此稳定（同账本内 id 由
  // month/categoryId/currency 唯一）。
  function ledgerOf(ledger) {
    const id = ledger && typeof ledger === 'object' ? ledger.ledgerId : null;
    return typeof id === 'string' && id ? id : 'default';
  }

  // ---------- 读/已读 ----------
  // markRead(ledger, alertId, now)：把指定提醒标记已读（readAt = now 的
  // ISO 串）。幂等：重复标记 changed=false（保留首次 readAt，不刷新时间
  // ——已读时间语义是“何时读过”，不是“何时再次读过”）。alertId 不存在
  // 于存储（未生成过/已清除）→ changed=false 的 no-op。
  function markRead(ledger, id, now) {
    const date = now instanceof Date ? now : new Date(now);
    if (Number.isNaN(date.getTime())) throw new Error('now 必须是合法时间。');
    const stored = readAlertState(ledger);
    const reads = { ...stored.reads };
    const exists = stored.alerts.some(s => s && s.id === id);
    if (!exists || typeof reads[id] === 'string') {
      return { state: { ...ledger, budgetAlerts: { enabled: stored.enabled, reads, alerts: [...stored.alerts] } }, changed: false };
    }
    reads[id] = date.toISOString();
    return { state: { ...ledger, budgetAlerts: { enabled: stored.enabled, reads, alerts: [...stored.alerts] } }, changed: true };
  }

  // markAllRead(ledger, now)：全部未读快照标已读；无未读 → changed=false。
  function markAllRead(ledger, now) {
    const date = now instanceof Date ? now : new Date(now);
    if (Number.isNaN(date.getTime())) throw new Error('now 必须是合法时间。');
    const stored = readAlertState(ledger);
    const reads = { ...stored.reads };
    let changed = false;
    for (const snapshot of stored.alerts) {
      if (snapshot && typeof snapshot.id === 'string' && typeof reads[snapshot.id] !== 'string') {
        reads[snapshot.id] = date.toISOString();
        changed = true;
      }
    }
    return { state: { ...ledger, budgetAlerts: { enabled: stored.enabled, reads, alerts: [...stored.alerts] } }, changed };
  }

  // ---------- 开关 ----------
  // setEnabled(ledger, enabled, transactions, now)：纯函数。开启时立即以
  // 当前 transactions/now 生成命中快照（首次开通即提醒当前越线行）；
  // 关闭时保留 alerts 历史与 reads（重新开启不重复提醒已读项）。幂等：
  // 同开关状态重复调用 changed=false。
  function setEnabled(ledger, enabled, transactions, now) {
    const want = enabled === true;
    const stored = readAlertState(ledger);
    if (stored.enabled === want) {
      const normalized = { enabled: want, reads: { ...stored.reads }, alerts: [...stored.alerts] };
      const changed = JSON.stringify(ledger?.budgetAlerts) !== JSON.stringify(normalized);
      return { state: { ...ledger, budgetAlerts: normalized }, changed };
    }
    if (!want) {
      return { state: { ...ledger, budgetAlerts: { enabled: false, reads: { ...stored.reads }, alerts: [...stored.alerts] } }, changed: true };
    }
    // 开启：先生成当前命中快照（走 syncAlerts 同一判定），再置 enabled。
    const base = syncAlerts({ ...ledger, budgetAlerts: { enabled: true, reads: { ...stored.reads }, alerts: [...stored.alerts] } }, transactions, now);
    return { state: base.state, changed: true };
  }

  // ---------- 读取面 ----------
  // listAlerts(ledger, transactions, now)：UI 列表。关闭 → 空数组（历史
  // 快照不展示，reads 保留在存储）；开启 → syncAlerts 的 alerts 附带
  // readAt（未读为 null）。只读：不改输入账本。
  function listAlerts(ledger, transactions, now) {
    const result = syncAlerts(ledger, transactions, now);
    return result.alerts;
  }
  function unreadCount(ledger, transactions, now) {
    return listAlerts(ledger, transactions, now).filter(alert => !alert.readAt).length;
  }

  root.QingZhangBudgetAlerts = {
    currentMonth, alertId, readAlertState, serializeAlertState, isEnabled,
    syncAlerts, markRead, markAllRead, setEnabled, listAlerts, unreadCount,
  };
})(typeof window === 'undefined' ? globalThis : window);
