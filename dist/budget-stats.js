(function(root) {
  'use strict';

  // =========================================================
  // budget-stats.js — 预算统计层（纯函数，DOM/存储无关）
  //
  // 按 月份(YYYY-MM) + 分类 + 币种 归集"有效支出"（整数分）并与预算比较。
  // 预算输入是普通数据结构 {month, categoryId, currency, amountCents}，
  // 不依赖预算存储模块（dist/budgets.js 由存储层负责读写）。
  //
  // 统计口径复用/复刻依据（引用为只读源，勿在此文件外扩散）：
  //  - 流向判定 flowOf：dist/shared/ledger-rules.cjs:21 —— flow 显式优先；
  //    缺失时 category==='转账' 视为 transfer，amount>0 视为 income，否则
  //    expense。只计 flowOf(t)==='expense'，与 summary/group 的支出筛选一致
  //    （ledger-rules.cjs:132/:143）；income/transfer/balance 一律排除。
  //  - 金额单位：交易 amount 为元（负数=支出），经 L.cents 转整数分
  //    （ledger-rules.cjs:4），支出取 -cents(amount)，与 group 的
  //    cents(flow==='expense'?-t.amount:t.amount) 同口径（ledger-rules.cjs:145）。
  //    比较全部在整数分上进行，不引入浮点运算。
  //  - 币种：t.currency||'CNY'（normalize，ledger-rules.cjs:24）；不同币种
  //    分开归集，绝不跨币种相加（currencySummaryHtml/cofferSummary 同口径，
  //    dist/hz-ui/pages/transactions/index.js:297-304/:343-349）。
  //  - 月份：date.slice(0,7)，与 bucket(date,'month') 一致（ledger-rules.cjs:152）。
  //  - 分类：交易上的分类是标签（categories 以 flow|label 为键，
  //    ledger-rules.cjs:22/:84/:116），本模块 categoryId 即支出分类标签；
  //    空/缺失标签归入 ''（未分类）单独归集，不并入任何具名分类——与
  //    group dimension='category' 的 t[dimension]||'未指定' 分桶语义同构
  //    （ledger-rules.cjs:144），只是未分类桶 id 用 ''。不做 parent 归并、
  //    不做 legacyCategoryMap 映射（那是展示投影，category-migration.js:4-5
  //    明确"只读投影"，统计仍按原始标签，summary/group 均如此）。
  //  - 待确认（confirmed===false）支出照常计入：overview「含待核对交易」
  //    （dist/hz-ui/pages/overview/index.js:139）、home 支出 KPI 同口径。
  //  - 去重：已入账流水按稳定 id 唯一（导入 id 取自 清账ID 或 uid，
  //    compat-legacy.js:4297；手动/编辑记录 id 取自 uid，compat-legacy.js
  //    :3827）。模糊（signature：商户+金额+time）及 statementLine/externalId
  //    去重只存在于导入阶段（compat-legacy.js:4299-4320 的 deduplicate），
  //    统计层绝不复刻：同商户、同金额、同 time 的两笔不同 id 交易是两笔
  //    真实支出，跨月或同日都不得吞并。此处仅按稳定 id 保守去重（id 与
  //    raw['清账ID'] 同属一个 id 空间）以防御上游重复入账；重复 id 属上游
  //    问题，保留先出现的一笔。
  // =========================================================

  const L = () => {
    const rules = root.QingZhangLedger;
    if (!rules) throw new Error('QingZhangLedger 未加载：请先引入 dist/shared/ledger-rules.cjs。');
    return rules;
  };
  const text = value => value == null ? '' : String(value);

  // 按稳定 id 去重（含 raw['清账ID']——导入时 id 即取自该字段，
  // compat-legacy.js:4297，两者同属一个 id 空间）：同一笔已入账流水重复
  // 出现时保留先出现的一笔；绝不按商户/金额/时间等模糊字段跨日期合并。
  function dedupeTransactions(transactions) {
    const byId = new Set(), unique = [];
    for (const t of transactions) {
      if (!t) continue;
      const id = text(t.id), rawId = text(t.raw?.['清账ID']);
      if ((id && byId.has(id)) || (rawId && byId.has(rawId))) continue;
      if (id) byId.add(id);
      if (rawId) byId.add(rawId);
      unique.push(t);
    }
    return unique;
  }

  // 归集有效支出：返回 [{month, categoryId, currency, spentCents, count}]，
  // 按 month/categoryId/currency 字典序稳定排序。spentCents 恒为非负整数分。
  // 内部共用归集路径 aggregateWithRefs（withRefs=true 时每行额外携带
  // matched: 命中该行的去重后交易对象列表）——aggregateExpenses 与
  // budgetComparisonWithRefs 走同一条代码路径，匹配口径永不漂移。
  function aggregateWithRefs(transactions, withRefs, rules = L()) {
    const rows = Array.isArray(transactions) ? transactions : [];
    const groups = new Map();
    for (const t of dedupeTransactions(rows)) {
      if (rules.flowOf(t) !== 'expense') continue;
      const date = text(t.date);
      if (!rules.validDate(date)) continue;
      const month = date.slice(0, 7);
      const categoryId = text(t.category);
      const currency = text(t.currency) || 'CNY';
      const spentCents = -rules.cents(t.amount);
      const key = JSON.stringify([month, categoryId, currency]);
      const g = groups.get(key) || { month, categoryId, currency, spentCents: 0, count: 0, ...(withRefs ? { matched: [] } : {}) };
      g.spentCents += spentCents;
      g.count += 1;
      if (withRefs) g.matched.push(t);
      groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) =>
      a.month.localeCompare(b.month) || a.categoryId.localeCompare(b.categoryId) || a.currency.localeCompare(b.currency));
  }
  function aggregateExpenses(transactions, rules) {
    return aggregateWithRefs(transactions, false, rules);
  }

  // 预算键校验：month 必须是 YYYY-MM 且月份合法；currency 三位大写字母；
  // amountCents 必须是非负安全整数（0 是合法"零预算"，与"无预算"区分）。
  const validMonth = m => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
  function budgetKey(budget) {
    const month = text(budget?.month), categoryId = text(budget?.categoryId), currency = text(budget?.currency);
    if (!validMonth(month)) throw new Error(`预算月份无效：${month || '(空)'}，应为 YYYY-MM。`);
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`预算币种无效：${currency || '(空)'}，应为三位大写代码。`);
    return { month, categoryId, currency };
  }
  function budgetCents(budget) {
    const value = budget?.amountCents;
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`预算金额无效：${String(value)}，amountCents 需为非负整数分。`);
    return value;
  }

  // 单键状态判定（全部整数分比较）：
  //  - 无预算：budgetCents===null → status:'no-budget'，remainingCents:null；
  //  - 零预算：budgetCents===0（显式设置了 0）；
  //  - 超支：spentCents > budgetCents → status:'overspent'；
  //  - 恰好花完：spentCents === budgetCents → remainingCents:0，status:'on-budget'（不算超支）；
  //  - 有剩余：spentCents < budgetCents → status:'within-budget'。
  function compareOne(spentCents, budgetCents) {
    if (budgetCents === null) return { status: 'no-budget', budgetCents: null, remainingCents: null, overspentCents: 0 };
    const remainingCents = budgetCents - spentCents;
    return {
      status: remainingCents < 0 ? 'overspent' : remainingCents === 0 ? 'on-budget' : 'within-budget',
      budgetCents,
      remainingCents,
      overspentCents: remainingCents < 0 ? -remainingCents : 0,
    };
  }

  // 预算对比：transactions 为交易列表（元金额，同账本形状），budgets 为
  // {month, categoryId, currency, amountCents} 数组。输出覆盖两侧键的并集：
  // 有支出无预算 → no-budget；有预算无支出 → spentCents:0 照常比较。
  // 同一键重复预算条目视为数据错误，抛错而不是静默取值。
  // 返回 [{month, categoryId, currency, spentCents, count, status,
  //        budgetCents, remainingCents, overspentCents}]，排序同 aggregateExpenses。
  // 与 budgetComparisonWithRefs 共用 compareRows（同一预算键校验、同一
  // 键并集、同一排序——两条导出面永不漂移；withRefs 仅多携带 transactions）。
  function compareRows(transactions, budgets, withRefs, rules) {
    const spent = new Map(aggregateWithRefs(transactions, withRefs, rules).map(g => [JSON.stringify([g.month, g.categoryId, g.currency]), g]));
    const budgetByKey = new Map();
    for (const budget of Array.isArray(budgets) ? budgets : []) {
      const { month, categoryId, currency } = budgetKey(budget);
      const key = JSON.stringify([month, categoryId, currency]);
      if (budgetByKey.has(key)) throw new Error(`预算重复设置：${month} / ${categoryId || '(未分类)'} / ${currency}。`);
      budgetByKey.set(key, budgetCents(budget));
    }
    const keys = [...new Set([...spent.keys(), ...budgetByKey.keys()])];
    return keys.map(key => {
      const [month, categoryId, currency] = JSON.parse(key);
      const g = spent.get(key) || { month, categoryId, currency, spentCents: 0, count: 0, ...(withRefs ? { matched: [] } : {}) };
      const budgetCentsValue = budgetByKey.has(key) ? budgetByKey.get(key) : null;
      return { month, categoryId, currency, spentCents: g.spentCents, count: g.count, ...(withRefs ? { transactions: sortMatched(g.matched) } : {}), ...compareOne(g.spentCents, budgetCentsValue) };
    }).sort((a, b) =>
      a.month.localeCompare(b.month) || a.categoryId.localeCompare(b.categoryId) || a.currency.localeCompare(b.currency));
  }
  function budgetComparison(transactions, budgets, rules) {
    return compareRows(transactions, budgets, false, rules);
  }

  // 预算对比 + 命中交易引用（只读投影）：行形状与 budgetComparison 完全
  // 一致，另附 transactions 字段——命中该行（同月/同 categoryId/同币种）
  // 的去重后交易对象本身，按 date 升序、date 相同按 id 升序排序，供页面
  // 直接展示「这笔预算花了哪些真实交易」。返回交易对象本身（账本源对象，
  // 含 id/date/note/merchant/amount/currency/category/confirmed 等既有
  // 字段——引用即数据，不做二次裁剪）；去重与 budgetComparison 同一
  // 稳定 id 空间（dedupeTransactions，id 与 raw['清账ID']），绝不按商户/
  // 金额/时间模糊合并。无命中（有预算无支出）→ transactions: []。
  // 本函数是纯只读投影：不写账本、不发请求，账户/预算页共用同一
  // budget-stats 口径（Accounts Scout 与 Budgets 合并后的共享数据源）。
  function sortMatched(matched) {
    return [...(matched || [])].sort((a, b) => text(a?.date).localeCompare(text(b?.date)) || text(a?.id).localeCompare(text(b?.id)));
  }
  function budgetComparisonWithRefs(transactions, budgets) {
    return compareRows(transactions, budgets, true);
  }

  root.QingZhangBudgetStats = { dedupeTransactions, aggregateExpenses, budgetComparison, budgetComparisonWithRefs };
})(typeof window === 'undefined' ? globalThis : window);