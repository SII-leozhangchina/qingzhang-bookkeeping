(function(root) {
  'use strict';

  // =========================================================
  // budget-scout.js — 跨预算额度调整建议（Scout，纯函数，DOM/网络无关）。
  //
  // 职责：在「当前自然月」（调用方显式传入 now）识别可执行的
  // 「缺口分类 ← 结余分类」额度调整建议：
  //   - 目标（缺口/超支）分类：最近四个已完结自然月中，至少三个月
  //     status==='overspent'（budgetComparison 口径，spentCents>budgetCents，
  //     恰好花完不算超支）且该月是有预算月（budgetCents !== null）；
  //   - 捐赠（结余）分类：同一 (categoryId, currency) 在至少三个有预算月
  //     remainingCents > 0（within-budget，恰好花完不算结余），且与目标分类
  //     同币种（绝不跨币种调拨：跨币种剩余对缺口无意义，同
  //     budget-stats/预算页的币种隔离口径）；
  //   - 双方当月预算都在（budgetCents !== null，同币种）才出建议；
  //   - 调整额 adjustCents = min(目标历史平均缺口, 捐赠历史平均结余,
  //     捐赠当月可用 = 捐赠当月预算 − 捐赠当月已支出)，全部整数分；
  //     平均值除不尽时向下取整（floor）——只承诺可全额落地的整数分，绝不
  //     四舍五入成不可执行的金额。adjustCents <= 0 → 无建议。
  //
  // 口径依据（与 dist/budget-alerts.js 同一引用纪律）：
  //   - 历史/现状计算一律复用 dist/budget-stats.js
  //     budgetComparison(transactions, budgets)：有效支出归集（flowOf/
  //     稳定 id 去重/币种归集/未分类 '' 桶）、超支/结余判定、整数分比较
  //     全部不在此重算，只消费行结果，保证与预算页同一口径；
  //   - 预算行来自 dist/budgets.js readBudgets(ledger)（老账本无 budgets
  //     字段 → 空预算，绝不迁移/报错）；当月预算改写（接受建议）经
  //     setBudget 纯函数同一条路径；
  //   - 月份窗：now 所在月的「前四个已完结自然月」（严格早于当前月）。
  //     月份算术显式处理跨年：now=2026-11 → 2026-07..2026-10；
  //     now=2027-01 → 2026-09..2026-12；now=2026-01 → 2025-09..2025-12。
  //     纯函数一律显式收 now 参数，核心不藏 Date.now()。
  //
  // 建议身份：id = `scout:${JSON.stringify([currentMonth, target.categoryId,
  //   donor.categoryId, currency])}`——四段中 categoryId 是不透明字符串，
  // 可能含 ':'、可能恰好等于月份串，直接 'a:b' 拼接会产生伪碰撞
  // （('a:b','c') 与 ('a','b:c') 同串）。JSON 数组编码每段被引号包围，
  // 分隔符字符被转义，任何构造串只对应唯一 JSON 文本，不可能碰撞
  // （与 budget-alerts.js alertId 同一选择）。
  //
  // 存储位置：账本 payload 顶层 `budgetScout`
  //   { dismissed: [{id, dismissedAt}], accepted: [{id, acceptedAt, adjustCents}] }
  // （复用 budgets 数组的存储模式哲学：老账本缺席该字段 → 空，读取绝不
  //  迁移、绝不报错，首次写入自然长出字段。）
  //   - dismissed：用户明确「保持现状」的 id 记录（保持计划）；dismiss
  //     绝不改任何预算，只追加该列表（幂等：重复 dismiss changed=false，
  //     保留首次 dismissedAt）；
  //   - accepted：接受记录。仅靠改写当月预算（目标↑/捐赠↓）不能保证
  //     建议不复活（同一形态若仍数学达标会重新生成），故接受时同时把
  //     id 记入 accepted，buildSuggestions 排除 accepted+dismissed 的 id，
  //     彻底杜绝同一建议重复出现。
  //
  // 并发写入边界（与 budgets/budget-alerts 同款）：本模块绝不 POST/写盘。
  // acceptSuggestion/dismissSuggestion 是纯函数，返回 {state, changed}；
  // 调用方（ledger-actions.js acceptBudgetScout/dismissBudgetScout）把
  // state 的 budgets/budgetScout 并入 pending 副本，经既有
  // commit(expectedRevision) 通道一次提交（原子：单次 POST，无部分写）。
  // 409（REVISION_CONFLICT）冲突即既有乐观锁机制：失败保持 before。
  //
  // acceptSuggestion 写入前强制复核（revalidate）：从 (ledger,
  // transactions, now) 重新计算当前建议，逐项核对传入 suggestion 的 id
  // 仍存在且 adjustCents 与当前计算一致；任何不符 → throw（调用方按
  // 冲突/过期处理，绝不带着旧建议写预算）。这是 stale 建议的最后一道
  // 防线（等待确认弹窗期间账本可能已被其他通道改动）。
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
  const HISTORY_WINDOW = 4;     // 最近四个已完结自然月。
  const MIN_QUALIFYING = 3;     // 双侧各自至少 3 个达标月（4 个月窗内允许 1 个月不达标）。
  const MAX_SCOUT_ENTRIES = 10000; // 与服务端 MAX_BUDGETS 同量级（见 server-ledger-validate.mjs）。

  // now（Date 或可转 Date 的值）→ 'YYYY-MM'（本地时区自然月，与
  // budget-alerts.js currentMonth 同口径）。非法输入抛错。
  function currentMonth(now) {
    const date = now instanceof Date ? now : new Date(now);
    if (Number.isNaN(date.getTime())) throw new Error('now 必须是合法时间。');
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }

  // 月份算术（跨年正确）：'YYYY-MM' 前移 n 个月。
  // monthMinus('2026-11', 4) → '2026-07'；monthMinus('2027-01', 4) → '2026-09'；
  // monthMinus('2026-01', 4) → '2025-09'。
  function monthMinus(month, n) {
    if (!MONTH_PATTERN.test(month)) throw new Error(`月份无效：${month || '(空)'}，应为 YYYY-MM。`);
    const year = Number(month.slice(0, 4)), monthNumber = Number(month.slice(5));
    const total = year * 12 + (monthNumber - 1) - n;
    const yearAfter = Math.floor(total / 12), monthAfter = total % 12 + 1;
    return `${yearAfter}-${String(monthAfter).padStart(2, '0')}`;
  }

  // 建议窗：当前月的前 HISTORY_WINDOW 个已完结自然月（严格早于当前月），
  // 升序（如 2026-07..2026-10）。
  function historyMonths(now) {
    const current = currentMonth(now);
    const months = [];
    for (let i = HISTORY_WINDOW; i >= 1; i--) months.push(monthMinus(current, i));
    return months;
  }

  // 建议 id：JSON 数组编码四段键（currentMonth, target categoryId,
  // donor categoryId, currency）。categoryId 是不透明字符串（可含 ':'、
  // 可等于月份串），JSON 编码保证无碰撞（见头注）。
  function suggestionId(current, targetCategoryId, donorCategoryId, currency) {
    return `scout:${JSON.stringify([String(current), String(targetCategoryId), String(donorCategoryId), String(currency)])}`;
  }

  // ---------- 反序列化（老账本兼容） ----------
  // payload.budgetScout 缺席/null/非对象 → { dismissed: [], accepted: [] }；
  // 列表损坏（非数组）降级为空；条目损坏（非对象/id 非字符串）跳过。
  // 读取绝不因建议数据失败（与 budgets readBudgets 同一宽容边界）。
  function readScoutState(ledger) {
    const raw = ledger && typeof ledger === 'object' ? ledger.budgetScout : null;
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const keep = list => (Array.isArray(list) ? list : [])
      .filter(item => item && typeof item === 'object' && typeof item.id === 'string');
    return { dismissed: keep(source.dismissed), accepted: keep(source.accepted) };
  }
  function serializeScoutState(ledger) { return copy(readScoutState(ledger)); }

  // id → 是否已 dismiss / 已 accept（读取面，供 UI 判断）。
  function isDismissed(ledger, id) {
    return readScoutState(ledger).dismissed.some(item => item.id === id);
  }
  function isAccepted(ledger, id) {
    return readScoutState(ledger).accepted.some(item => item.id === id);
  }

  // ---------- 建议生成 ----------
  // 按币种分组收集候选：
  //   - 缺口（目标）候选：历史窗内有预算月中 overspent 的月 ≥3 个；
  //   - 结余（捐赠）候选：同 (categoryId, currency) 有预算月中
  //     remainingCents > 0 的月 ≥3 个。
  // 月行从 budgetComparison(transactions, readBudgets(ledger)) 读取——
  // 同一调用覆盖全部月份，历史窗与当月行都出自同一口径。
  function collectCandidates(comparison, months) {
    const monthSet = new Set(months);
    const byKey = new Map();
    for (const row of comparison) {
      if (!monthSet.has(row.month)) continue;
      const key = JSON.stringify([row.categoryId, row.currency]);
      const g = byKey.get(key) || { categoryId: row.categoryId, currency: row.currency, overspentMonths: [], surplusMonths: [] };
      // 有预算月才参与判定（budgetCents === null 的 no-budget 行不算数）。
      if (row.budgetCents !== null && row.budgetCents !== undefined) {
        if (row.status === 'overspent') {
          g.overspentMonths.push({ month: row.month, budgetCents: row.budgetCents, spentCents: row.spentCents, deficitCents: row.spentCents - row.budgetCents });
        } else if (row.status === 'within-budget' && row.remainingCents > 0) {
          g.surplusMonths.push({ month: row.month, budgetCents: row.budgetCents, spentCents: row.spentCents, surplusCents: row.remainingCents });
        }
      }
      byKey.set(key, g);
    }
    const deficits = [], surpluses = [];
    for (const g of byKey.values()) {
      if (g.overspentMonths.length >= MIN_QUALIFYING) deficits.push(g);
      if (g.surplusMonths.length >= MIN_QUALIFYING) surpluses.push(g);
    }
    return { deficits, surpluses };
  }

  // 平均缺口/结余：达标月合计 ÷ 月数，向下取整（floor）到整数分——
  // 平均可能除不尽（如 1000/3），floor 保证只承诺可全额执行的整数分
  // （绝不上取整成超出历史证据的金额）。
  const floorAverage = (rows, valueOf) => Math.floor(rows.reduce((sum, row) => sum + valueOf(row), 0) / rows.length);

  // buildSuggestions(ledger, transactions, now) → 建议列表（稳定排序）：
  //   - 历史/当月行均出自 budgetComparison（同一口径）；
  //   - 同币种配对：目标与捐赠同 currency 才可调拨（绝不跨币种）；
  //   - 双方当月预算必须在（budgetCents !== null）；缺任一侧 → 不出建议；
  //   - adjustCents = min(目标平均缺口, 捐赠平均结余, 捐赠当月可用)；
  //     捐赠当月可用 = 当月预算 − 当月已支出（可为负：当月已超支的
  //     捐赠者无可用额度 → min 后非正 → 无建议）；<= 0 → 丢弃；
  //   - 排除 accepted+dismissed 的 id（不重复打扰：接受过的即使数学上
  //     仍达标也不再出现；明确忽略过的同样不出现）。
  // 输出建议对象携带 UI 展示证据与前后对比所需的全部字段：
  //   { id, currentMonth, currency,
  //     target: { categoryId, currency, deficitMonths, avgDeficitCents,
  //               currentBudgetCents, currentSpentCents, targetBudgetAfterCents },
  //     donor: { categoryId, currency, surplusMonths, avgSurplusCents,
  //              currentBudgetCents, currentSpentCents, currentAvailableCents,
  //              donorBudgetAfterCents },
  //     adjustCents }
  // 其中 targetBudgetAfterCents = 目标当月预算 + adjustCents；
  // donorBudgetAfterCents = 捐赠当月预算 − adjustCents（adjustCents ≤
  // 捐赠当月可用 ≤ 当月预算，故恒非负；生成侧仍断言兜底）。
  function buildSuggestions(ledger, transactions, now) {
    const comparison = S().budgetComparison(transactions, B().readBudgets(ledger));
    return suggestionsFromComparison(ledger, comparison, now);
  }

  // 只读消费者可复用同一份比较结果，并限制备用组合的生成数量。
  function suggestionsFromComparison(ledger, comparison, now, limit = Infinity) {
    const current = currentMonth(now);
    const months = historyMonths(now);
    const { deficits, surpluses } = collectCandidates(comparison, months);
    // 当月行索引：(categoryId, currency) → row（含 spentCents/budgetCents）。
    const currentRows = new Map();
    for (const row of comparison) {
      if (row.month !== current) continue;
      currentRows.set(JSON.stringify([row.categoryId, row.currency]), row);
    }
    const blocked = new Set([
      ...readScoutState(ledger).dismissed.map(item => item.id),
      ...readScoutState(ledger).accepted.map(item => item.id),
    ]);
    const suggestions = [];
    pairs: for (const target of deficits) {
      for (const donor of surpluses) {
        if (donor.categoryId === target.categoryId && donor.currency === target.currency) continue; // 同键不自配对。
        if (donor.currency !== target.currency) continue;                       // 绝不跨币种调拨。
        const targetRow = currentRows.get(JSON.stringify([target.categoryId, target.currency]));
        const donorRow = currentRows.get(JSON.stringify([donor.categoryId, donor.currency]));
        // 双方当月预算都在才可改写（budgetCents !== null；当月无支出但有预算的行
        // spentCents=0，照常参与）。
        if (!targetRow || targetRow.budgetCents === null || targetRow.budgetCents === undefined) continue;
        if (!donorRow || donorRow.budgetCents === null || donorRow.budgetCents === undefined) continue;
        const avgDeficitCents = floorAverage(target.overspentMonths, row => row.deficitCents);
        const avgSurplusCents = floorAverage(donor.surplusMonths, row => row.surplusCents);
        const currentAvailableCents = donorRow.budgetCents - donorRow.spentCents;
        const adjustCents = Math.min(avgDeficitCents, avgSurplusCents, currentAvailableCents);
        if (!(adjustCents > 0)) continue;                                        // 无可执行额度 → 不建议。
        const targetBudgetAfterCents = targetRow.budgetCents + adjustCents;
        const donorBudgetAfterCents = donorRow.budgetCents - adjustCents;
        if (donorBudgetAfterCents < 0) continue;                                 // 防御断言：绝不写负预算。
        const id = suggestionId(current, target.categoryId, donor.categoryId, target.currency);
        if (blocked.has(id)) continue;                                           // 已接受/已忽略不重复出现。
        suggestions.push({
          id,
          currentMonth: current,
          currency: target.currency,
          target: {
            categoryId: target.categoryId,
            currency: target.currency,
            deficitMonths: target.overspentMonths.slice().sort((a, b) => a.month.localeCompare(b.month)),
            avgDeficitCents,
            currentBudgetCents: targetRow.budgetCents,
            currentSpentCents: targetRow.spentCents,
            targetBudgetAfterCents: targetBudgetAfterCents,
          },
          donor: {
            categoryId: donor.categoryId,
            currency: donor.currency,
            surplusMonths: donor.surplusMonths.slice().sort((a, b) => a.month.localeCompare(b.month)),
            avgSurplusCents,
            currentBudgetCents: donorRow.budgetCents,
            currentSpentCents: donorRow.spentCents,
            currentAvailableCents,
            donorBudgetAfterCents: donorBudgetAfterCents,
          },
          adjustCents,
        });
        if (suggestions.length >= limit) break pairs;
      }
    }
    // 稳定排序：currency → target.categoryId → donor.categoryId（幂等输出）。
    return suggestions.sort((a, b) =>
      a.currency.localeCompare(b.currency) ||
      a.target.categoryId.localeCompare(b.target.categoryId) ||
      a.donor.categoryId.localeCompare(b.donor.categoryId));
  }

  // ---------- 写入面（纯函数，输入账本不被改动） ----------
  // 输出 state 是浅拷贝账本 + 全新 budgetScout 字段（其余字段原引用保持，
  // 与 budgets.js withRecords 同约定）。changed=false 表示幂等重放。

  // dismissSuggestion(ledger, id, now)：把建议 id 记入 dismissed（保持现状，
  // 绝不改任何预算）。幂等：重复 dismiss → changed=false、保留首次
  // dismissedAt。id 非字符串 → 抛错（调用方传参错误，不静默吞）。
  function dismissSuggestion(ledger, id, now) {
    if (typeof id !== 'string' || !id) throw new Error('建议 id 必须是非空字符串。');
    const date = now instanceof Date ? now : new Date(now);
    if (Number.isNaN(date.getTime())) throw new Error('now 必须是合法时间。');
    const stored = readScoutState(ledger);
    if (stored.dismissed.some(item => item.id === id)) {
      return { state: withScout(ledger, stored), changed: false };
    }
    const dismissed = [...stored.dismissed, { id, dismissedAt: date.toISOString() }];
    return { state: withScout(ledger, { dismissed, accepted: stored.accepted }), changed: true };
  }

  // acceptSuggestion(ledger, suggestion, transactions, now)：接受建议——
  //   1. 复核（revalidate）：从 (ledger, transactions, now) 重新计算建议，
  //      传入 suggestion.id 必须仍在当前建议列表中，且 adjustCents 与
  //      当前计算一致；不符 → throw（等待确认期间账本已变，调用方按
  //      冲突/过期处理，绝不带着旧建议写预算）；
  //   2. 原子改写：在同一次纯变换内经 B().setBudget 两条调用改写当月预算
  //      （目标 = 当月预算 + adjustCents；捐赠 = 当月预算 − adjustCents）
  //      并把 {id, acceptedAt, adjustCents} 追加进 accepted。返回单一
  //      state（调用方一次 commit 提交，无部分写）。
  // 幂等重放：同 id 已在 accepted → changed=false 原样返回（不再复核
  // 预算数值——已接受过的建议不因后续预算再次变化而二次写）。
  function acceptSuggestion(ledger, suggestion, transactions, now) {
    if (!suggestion || typeof suggestion !== 'object' || typeof suggestion.id !== 'string') {
      throw new Error('建议对象必须携带字符串 id。');
    }
    const date = now instanceof Date ? now : new Date(now);
    if (Number.isNaN(date.getTime())) throw new Error('now 必须是合法时间。');
    const stored = readScoutState(ledger);
    const already = stored.accepted.find(item => item.id === suggestion.id);
    if (already) {
      return { state: withScout(ledger, stored), changed: false, accepted: copy(already) };
    }
    // 复核：重新计算并逐项核对。
    const fresh = buildSuggestions(ledger, transactions, now);
    const match = fresh.find(item => item.id === suggestion.id);
    if (!match) throw new Error('建议已失效：账本或支出已更新，请刷新后重试。');
    if (!Number.isSafeInteger(suggestion.adjustCents) || suggestion.adjustCents !== match.adjustCents) {
      throw new Error('建议金额已变化：账本或支出已更新，请刷新后重试。');
    }
    const key = { month: match.currentMonth, currency: match.currency };
    // 两条 setBudget 都在纯内存中链式执行（setBudget 返回新 state），
    // 单一返回值 = 单一提交单元。
    const targetSet = B().setBudget(ledger, { ...key, categoryId: match.target.categoryId }, match.target.targetBudgetAfterCents);
    const donorSet = B().setBudget(targetSet.state, { ...key, categoryId: match.donor.categoryId }, match.donor.donorBudgetAfterCents);
    const accepted = [...stored.accepted, { id: match.id, acceptedAt: date.toISOString(), adjustCents: match.adjustCents }];
    const state = withScout(donorSet.state, { dismissed: stored.dismissed, accepted });
    return { state, changed: true, accepted: copy(accepted[accepted.length - 1]) };
  }

  // 浅拷贝账本 + 全新 budgetScout 字段（其余字段原引用保持）。
  function withScout(ledger, scoutState) {
    return { ...ledger, budgetScout: scoutState };
  }

  root.QingZhangBudgetScout = {
    currentMonth, monthMinus, historyMonths, suggestionId,
    readScoutState, serializeScoutState, isDismissed, isAccepted,
    buildSuggestions, suggestionsFromComparison, dismissSuggestion, acceptSuggestion,
  };
})(typeof window === 'undefined' ? globalThis : window);
