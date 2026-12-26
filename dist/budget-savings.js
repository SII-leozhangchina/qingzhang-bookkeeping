(function(root) {
  'use strict';

  // =========================================================
  // budget-savings.js — 结余（储蓄）参考层（纯只读函数，DOM/存储无关）
  //
  // 语义：以"查看月份 viewedMonth"为基准（页面参数，不一定是当前月），
  // 取其上一个自然月 prevMonth，汇总该月设有预算的分类的
  // 预算 − 实际支出（整数分），供 UI 展示"上月结余参考"。
  //
  // 本模块是纯参考数据：不创建交易、不改余额、不写预算、不触碰
  // revision——导出面只有只读函数（见文件底部导出白名单），任何写入
  // 能力都不得加入。
  //
  // 统计口径（全部委托 dist/budget-stats.js，引用为只读源）：
  //  - 归集与比较：直接调用 budgetComparison(transactions, budgets)
  //    （budget-stats.js:128）。"有效支出"口径（仅 expense、整数分、
  //    币种分开、月份 YYYY-MM、按稳定 id 去重、待核对交易照常计入、
  //    未分类归 ''）全部继承自 budget-stats.js 头注与
  //    aggregateExpenses（budget-stats.js:68），本模块绝不另行复刻，
  //    只在其输出上做"上一自然月 + 有预算行"筛选。
  //  - 上月判定：viewedMonth 的上一个自然月，跨年回绕
  //    （'2027-01'→'2026-12'、'2026-01'→'2025-12'）；只依赖传入的
  //    viewedMonth，不读系统当前日期。
  //  - 只取 prevMonth 的预算行：budgetCents !== null
  //    （compareOne，budget-stats.js:111）。无预算分类的行整行排除
  //    （其支出不计入任何合计）；零预算（budgetCents===0）是显式
  //    预算行，照常计入，结余 = 0 − spentCents（即 −支出）。
  //  - 结余：每行 savings = budgetCents − spentCents（整数分，等于
  //    budgetComparison 的 remainingCents）；超支行为负、有剩余行为
  //    正，净额相加（净超支/净结余），不做逐行截断、不取绝对值。
  //  - 币种：绝不跨币种相加（同 budget-stats 口径）；输出为按币种
  //    字典序排序的逐币种行，没有任何跨币种合计字段。
  //  - 状态判定（供 UI 显式区分，不用 0 冒充"无数据"）：
  //      state 'no-budget'    prevMonth 预算行数为 0（含整月无记录）；
  //      state 'positive'     至少一个币种 savingsCents > 0。定义：
  //                           任一币种有正结余即整体 positive，即使
  //                           另一币种为负或恰好为零；
  //      state 'nonpositive'  有预算行但所有币种净额 ≤ 0（含恰好 0）。
  //    每个币种行另带自身 status（'positive'|'nonpositive'），混合
  //    币种时各行独立判定。
  //  - 输入校验：viewedMonth 必须是合法 YYYY-MM，否则抛错；预算数组
  //    的校验（月份/币种/非负整数分/重复键）由 budgetComparison 全量
  //    抛错继承——即使问题预算在其他月份也会先抛错，属继承语义，
  //    不在此放宽。
  //  - 纯度：不修改 transactions/budgets（复用层已保证，本层只读其
  //    返回值）；输出为新建对象，同输入两次调用结果一致且相互独立。
  // =========================================================

  const S = () => {
    const stats = root.QingZhangBudgetStats;
    if (!stats) throw new Error('QingZhangBudgetStats 未加载：请先引入 dist/budget-stats.js。');
    return stats;
  };
  const text = value => value == null ? '' : String(value);

  // 查看月份必须是 YYYY-MM 且月份合法（与 budget-stats 的 validMonth
  // 同规格：budget-stats.js:92）。
  const validMonth = m => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

  // viewedMonth 的上一个自然月（纯函数）：'2027-01' → '2026-12'，
  // '2026-01' → '2025-12'。年份补零到 4 位，月份补零到 2 位。
  function previousMonth(month) {
    const m = text(month);
    if (!validMonth(m)) throw new Error(`查看月份无效：${m || '(空)'}，应为 YYYY-MM。`);
    const [year, mon] = m.split('-').map(Number);
    const prevYear = mon === 1 ? year - 1 : year;
    const prevMon = mon === 1 ? 12 : mon - 1;
    return `${String(prevYear).padStart(4, '0')}-${String(prevMon).padStart(2, '0')}`;
  }

  // 结余参考（只读）：
  // savingsReference(transactions, budgets, viewedMonth) →
  // {
  //   viewedMonth,                        // 原样回显（已校验 YYYY-MM）
  //   prevMonth,                          // 上一个自然月
  //   state,                              // 'no-budget'|'positive'|'nonpositive'
  //   currencies: [                       // 按币种字典序，绝不跨币种合计
  //     { currency, status,               // status: 'positive'|'nonpositive'
  //       budgetTotalCents, spentTotalCents, savingsCents, rowCount }
  //   ]
  // }
  // currencies 仅含 prevMonth 中至少有一行预算的币种；rowCount 是该
  // 币种在 prevMonth 的预算行数（budgetComparison 键并集中带预算的行）。
  function savingsReference(transactions, budgets, viewedMonth) {
    const stats = S();
    const month = text(viewedMonth);
    if (!validMonth(month)) throw new Error(`查看月份无效：${month || '(空)'}，应为 YYYY-MM。`);
    const prevMonth = previousMonth(month);

    const perCurrency = new Map();
    for (const row of stats.budgetComparison(transactions, budgets)) {
      // 只看上一自然月；只看有预算的行（budgetCents !== null）。
      if (row.month !== prevMonth || row.budgetCents === null) continue;
      const g = perCurrency.get(row.currency) ||
        { currency: row.currency, budgetTotalCents: 0, spentTotalCents: 0, savingsCents: 0, rowCount: 0 };
      g.budgetTotalCents += row.budgetCents;
      g.spentTotalCents += row.spentCents;
      g.savingsCents += row.budgetCents - row.spentCents;
      g.rowCount += 1;
      perCurrency.set(row.currency, g);
    }

    const currencies = [...perCurrency.values()]
      .map(g => ({ ...g, status: g.savingsCents > 0 ? 'positive' : 'nonpositive' }))
      .sort((a, b) => a.currency.localeCompare(b.currency));
    const state = currencies.length === 0 ? 'no-budget'
      : currencies.some(g => g.savingsCents > 0) ? 'positive' : 'nonpositive';
    return { viewedMonth: month, prevMonth, state, currencies };
  }

  // 导出面固定为两个只读函数：不提供任何 set/write/commit/save 类写
  // 入口，也不持有状态（无缓存、无副作用）。
  root.QingZhangBudgetSavings = { previousMonth, savingsReference };
})(typeof window === 'undefined' ? globalThis : window);
