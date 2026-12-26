(function(root) {
  'use strict';

  // =========================================================
  // report-stats.js — Reports 月报统计层（纯函数，DOM/存储/网络无关）
  //
  // 期间解析 + 收支/分类/趋势统计。全部比较在整数分上进行；金额只在
  // 展示层经 QingZhangCofferLocal.money 投影为元（零小数币种 JPY/IDR
  // 由展示层处理，本层不感知小数位）。
  //
  // 统计口径复用依据（引用为只读源，勿在此文件外扩散）：
  //  - 行集先经 L.filter(rows,{from,to,currency},categories)
  //    （dist/shared/ledger-rules.cjs:131）按期间/币种过滤，再按
  //    L.flowOf 剔除 transfer/balance——转账两腿与余额调整一律不进
  //    收支；随后 L.summary 本身也只把 expense/income 计入收支
  //    （ledger-rules.cjs:156-165），双重防线口径一致。
  //  - 退款：本账本退款是 flow='income'、category='退款' 的正数行
  //    （classifier.js 对退款输出 flow:'income'、reviewType:'refund'，
  //    导入路径统一落独立单层分类「退款」）。口径：退款如实计入
  //    Money in（incomeCents），单列 refundCents/refundCount；普通收入
  //    ordinaryIncomeCents = Money in − 退款，绝不双记；净流量
  //    netCents = Money in − 支出（支出 100、退款 20 → Money in 20、
  //    普通收入 0、净流量 −80）。退款绝不净额冲抵支出；refundStatus
  //    只用于待核对审阅流转，不影响统计。
  //  - 待核对（confirmed===false）照常计入：budget-stats.js 头注
  //    「待确认支出照常计入」（overview/home/insights 同口径，页面上
  //    以 scope 注脚说明）。本层不按 confirmed 过滤。
  //  - 币种：按原币种分组、绝不跨币种加总、绝不折算（wallet 页头注：
  //    固定汇率演示折算已整体移除；home/insights 均单币种过滤）。
  //    主币种 = 当期收支行中首个出现的币种（home 页
  //    dist/hz-ui/pages/home/index.js:168 同款），空期兜底 'CNY'。
  //  - 分类维度：单层分类（具体分类名=叶分类）。
  //    L.group(rows,'category','expense',categories)
  //    （'parent' 维度是兼容别名，同样按具体分类分桶，绝不按旧父级合并；
  //    无分类行回落 '未分类'）。
  //  - 去重：与 budget-stats.js 同款——仅按稳定 id（含 raw['清账ID']，
  //    两者同属一个 id 空间，compat-legacy.js:4297）保守去重防上游重复
  //    入账；绝不按商户/金额/时间模糊合并。
  //  - 环比：月度期间 vs 上一自然月；YTD（本年 1/1 至今日）vs 去年同期
  //    （去年 1/1 至去年今日，L.previousRange(from,to,true) 的年平移，
  //    2/29 → 2/28 自动收敛）；上一整年 vs 再上一年。
  // =========================================================

  const L = () => {
    const rules = root.QingZhangLedger;
    if (!rules) throw new Error('QingZhangLedger 未加载：请先引入 dist/shared/ledger-rules.cjs。');
    return rules;
  };
  const text = value => value == null ? '' : String(value);
  // 币种归一化唯一入口：缺省（undefined/null/''）一律按 'CNY'。所有读取
  // 行币种的位置（currencyBreakdown 分桶、flowRows 币种过滤）都必须经此
  // 归一化，保证同一笔缺币种交易在总额/分类/按月/图表各桶里同属一个币种。
  const currencyOf = t => text(t?.currency) || 'CNY';
  const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;
  const YEAR_KEY = /^\d{4}$/;

  // 按稳定 id 去重（budget-stats.js dedupeTransactions 同口径）：同一笔
  // 已入账流水重复出现时保留先出现的一笔；不同 id 的同商户/同金额行都保留。
  function dedupeTransactions(transactions) {
    const byId = new Set(), unique = [];
    for (const t of Array.isArray(transactions) ? transactions : []) {
      if (!t) continue;
      const id = text(t.id), rawId = text(t.raw?.['清账ID']);
      if ((id && byId.has(id)) || (rawId && byId.has(rawId))) continue;
      if (id) byId.add(id);
      if (rawId) byId.add(rawId);
      unique.push(t);
    }
    return unique;
  }
  // 去重 + 币种归一化：进入任何统计口径的行集统一在此补默认币种（浅拷贝，
  // 绝不改写调用方原行），下游 L.filter 的严格相等币种过滤才能命中缺省行。
  function normalizedRows(transactions) {
    return dedupeTransactions(transactions).map(t => ({ ...t, currency: currencyOf(t) }));
  }

  function dateOf(now) {
    const rules = L();
    if (now == null) return rules.today();
    if (now instanceof Date) return rules.localDate(now);
    const value = text(now);
    if (!rules.validDate(value)) throw new Error(`期间基准日期无效：${value || '(空)'}，应为 YYYY-MM-DD。`);
    return value;
  }

  function monthBounds(key) {
    const [y, m] = key.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return { from: `${key}-01`, to: `${key}-${String(last).padStart(2, '0')}` };
  }
  function shiftMonthKey(key, step) {
    const [y, m] = key.split('-').map(Number);
    const d = new Date(y, m - 1 + step, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  // ---------- 期间解析 ----------
  // period = {kind:'month'|'ytd'|'year', key}；key 缺省时 month→当前月、
  // ytd→今年、year→上一完整自然年。输出统一携带：
  //   from/to（含端点，YYYY-MM-DD）、prev（环比期间同构）、endMonth
  //   （期间结束月 YYYY-MM，bars 锚点）、months（最近 12 个自然月选项，
  //   含当前月，新→旧）。非法 kind/key 抛错（核心不静默吞数据错误）。
  function resolvePeriod(period, now) {
    const rules = L();
    const today = dateOf(now);
    const year = Number(today.slice(0, 4));
    const monthKey = today.slice(0, 7);
    const kind = text(period?.kind);
    if (!['month', 'ytd', 'year'].includes(kind)) throw new Error(`报表期间类型无效：${kind || '(空)'}。`);
    let from, to, prev, key;
    const explicitKey = text(period?.key);
    if (kind === 'month') {
      key = explicitKey || monthKey;
      if (!MONTH_KEY.test(key)) throw new Error(`报表月份无效：${key}，应为 YYYY-MM。`);
      ({ from, to } = monthBounds(key));
      const prevKey = shiftMonthKey(key, -1);
      prev = { kind: 'month', key: prevKey, ...monthBounds(prevKey) };
    } else if (kind === 'ytd') {
      key = text(period?.key) || String(year);
      if (!YEAR_KEY.test(key)) throw new Error(`报表年份无效：${key}，应为 YYYY。`);
      if (Number(key) === year) {
        from = `${key}-01-01`; to = today;
      } else {
        // 显式选择往年「so far」时按该整年处理（正常 UI 只生成今年项）。
        from = `${key}-01-01`; to = `${key}-12-31`;
      }
      prev = rules.previousRange(from, to, true);
      prev = { kind: 'ytd', key: String(Number(key) - 1), ...prev };
    } else {
      key = text(period?.key) || String(year - 1);
      if (!YEAR_KEY.test(key)) throw new Error(`报表年份无效：${key}，应为 YYYY。`);
      from = `${key}-01-01`; to = `${key}-12-31`;
      const prevKey = String(Number(key) - 1);
      prev = { kind: 'year', key: prevKey, from: `${prevKey}-01-01`, to: `${prevKey}-12-31` };
    }
    const months = [];
    for (let i = 0; i < 12; i += 1) months.push(shiftMonthKey(monthKey, -i));
    return { kind, key, from, to, prev, endMonth: to.slice(0, 7), months, today };
  }

  // ---------- 收支行集与整数分汇总 ----------
  // 期间 × 币种过滤后剔除 transfer/balance 两腿（见头注双重防线）。
  function flowRows(rows, range, currency, categories) {
    const rules = L();
    const filtered = rules.filter(normalizedRows(rows), { from: range.from, to: range.to, currency: currency || 'all' }, categories || []);
    return filtered.filter(t => { const flow = rules.flowOf(t); return flow === 'expense' || flow === 'income'; });
  }
  // 整数分汇总：income/expense 恒非负；net 可为负；savingsRate 在零收入时
  // 为 null（与 L.summary 的 income?…:null 一致，绝不 NaN/Infinity）。
  // 退款单列：incomeCents 即 Money in（含退款）；refundCents 为其中退款
  // 部分；ordinaryIncomeCents = Money in − 退款（普通收入，不含退款、不双记）。
  const isRefundRow = t => t.category === '退款';
  function totalsOf(rows, rules = L()) {
    let incomeCents = 0, expenseCents = 0, incomeCount = 0, expenseCount = 0, refundCents = 0, refundCount = 0;
    for (const t of rows) {
      const flow = rules.flowOf(t);
      if (flow === 'income') {
        incomeCents += rules.cents(t.amount); incomeCount += 1;
        if (isRefundRow(t)) { refundCents += rules.cents(t.amount); refundCount += 1; }
      }
      else if (flow === 'expense') { expenseCents += -rules.cents(t.amount); expenseCount += 1; }
    }
    const netCents = incomeCents - expenseCents;
    return {
      incomeCents, expenseCents, netCents, incomeCount, expenseCount,
      refundCents, refundCount,
      ordinaryIncomeCents: incomeCents - refundCents,
      ordinaryIncomeCount: incomeCount - refundCount,
      count: rows.length,
      savingsRate: incomeCents > 0 ? Math.round(netCents * 1000 / incomeCents) / 10 : null,
    };
  }

  // 当期出现的全部币种（收支行序，主币种=首个）与各币种整数分汇总。
  // 绝不跨币种加总；无收支行 → currencies:[]、primaryCurrency:'CNY'。
  function currencyBreakdown(rows, range, categories, rules = L()) {
    const inPeriod = rules.filter(normalizedRows(rows), { from: range.from, to: range.to }, categories || [])
      .filter(t => ['expense', 'income'].includes(rules.flowOf(t)));
    const order = [];
    const byCurrency = new Map();
    for (const t of inPeriod) {
      const currency = currencyOf(t);
      if (!byCurrency.has(currency)) { byCurrency.set(currency, []); order.push(currency); }
      byCurrency.get(currency).push(t);
    }
    return {
      currencies: order,
      primaryCurrency: order[0] || 'CNY',
      byCurrency: order.map(currency => ({ currency, ...totalsOf(byCurrency.get(currency), rules) })),
      rowCount: inPeriod.length,
    };
  }

  // ---------- 分类统计（单层：具体分类=叶分类，L.group 同口径） ----------
  // L.group 不带币种维度：先按 期间×币种 过滤出支出行再分组（单币种口径）。
  // 'parent' 维度在共享规则里已是具体分类的兼容别名；这里显式用 'category'。
  function expenseGroups(rows, range, currency, categories) {
    const rules = L();
    const scoped = flowRows(rows, range, currency, categories).filter(t => rules.flowOf(t) === 'expense');
    return rules.group(scoped, 'category', 'expense', categories || [])
      .map(g => ({ name: g.name, amountCents: rules.cents(g.amount), count: g.count }));
  }
  // 环图分片：L.group 已按金额降序；前 5 名各占 --chart-1..5，其余归并
  // 「其他」（哨兵 isOther:true，展示名由页面 i18n 决定，本层不产 UI 文案）
  // 占 --mist。percent 为展示投影（1 位小数）；无支出 → []。
  function donutSlices(groups, maxSlices = 5) {
    const totalCents = groups.reduce((sum, g) => sum + g.amountCents, 0);
    if (totalCents <= 0 || !groups.length) return { totalCents, slices: [] };
    const head = groups.slice(0, maxSlices);
    const tail = groups.slice(maxSlices);
    const slices = head.map((g, index) => ({
      name: g.name, amountCents: g.amountCents, count: g.count, isOther: false,
      colorVar: `--chart-${index + 1}`,
      percent: Math.round(g.amountCents * 1000 / totalCents) / 10,
    }));
    if (tail.length) {
      const amountCents = tail.reduce((sum, g) => sum + g.amountCents, 0);
      slices.push({
        name: '__other__', amountCents, count: tail.reduce((sum, g) => sum + g.count, 0), isOther: true,
        colorVar: '--mist',
        percent: Math.round(amountCents * 1000 / totalCents) / 10,
      });
    }
    return { totalCents, slices };
  }
  // 分类环比表：覆盖 本期 ∪ 上期 分类并集（消失分类本期 0 也保留展示）。
  // changePercent：上期无该分类 → null（页面渲染「新增」语义，绝不 Infinity）；
  // 本期消失分类 changePercent = -100。排序按本期金额降序、上期金额次序。
  function categoryComparison(currentGroups, previousGroups) {
    const prevByName = new Map(previousGroups.map(g => [g.name, g]));
    const names = [...new Set([...currentGroups.map(g => g.name), ...previousGroups.map(g => g.name)])];
    const rows = names.map(name => {
      const cur = currentGroups.find(g => g.name === name);
      const prev = prevByName.get(name);
      const currentCents = cur ? cur.amountCents : 0;
      const previousCents = prev ? prev.amountCents : 0;
      return {
        name,
        currentCents, previousCents,
        deltaCents: currentCents - previousCents,
        isNew: !prev && currentCents > 0,
        isGone: !cur && previousCents > 0,
        changePercent: previousCents > 0 ? Math.round((currentCents - previousCents) * 1000 / previousCents) / 10 : null,
      };
    });
    return rows.sort((a, b) => b.currentCents - a.currentCents || b.previousCents - a.previousCents || a.name.localeCompare(b.name));
  }
  // 最大支出分类（Biggest cost KPI，单层具体分类）：无支出 → null。
  function biggestCost(groups, totalCents) {
    if (!groups.length || totalCents <= 0) return null;
    const top = groups[0];
    return { name: top.name, amountCents: top.amountCents, percent: Math.round(top.amountCents * 1000 / totalCents) / 10 };
  }

  // ---------- 最近 6 个月序列（以期间结束月为锚，含空月补零） ----------
  // until（可选，YYYY-MM-DD）：仅截断锚月（末月）桶里晚于该日的流水，
  // 历史月份不受影响。report 对 ytd 传 resolved.to（今年 = 今日），使
  // 「年初至今」图表末月不含今日之后的未来日期流水。
  function monthSeries(rows, endMonth, currency, categories, until) {
    const rules = L();
    const months = [];
    for (let i = 5; i >= 0; i -= 1) months.push(shiftMonthKey(endMonth, -i));
    const first = monthBounds(months[0]).from, last = monthBounds(months[5]).to;
    const scoped = flowRows(rows, { from: first, to: last }, currency, categories);
    const buckets = new Map(months.map(month => [month, []]));
    for (const t of scoped) {
      const month = text(t.date).slice(0, 7);
      if (month === endMonth && until && text(t.date) > until) continue;
      if (buckets.has(month)) buckets.get(month).push(t);
    }
    return months.map(month => ({ month, ...totalsOf(buckets.get(month)) }));
  }

  // ---------- Together 本人份额（groups[].expenses[].shares：userId→分） ----------
  // 服务端 /api/groups 列表不带 expenses；页面按需补拉 /api/groups/:id
  // 详情后把 expenses 并入 group 对象再调用本函数。详情行的 shares 经
  // split 投影（exact→split.amounts 元；shares→split.shares 分；even→
  // split.members 成员表），这里用 group-settle.sharesOf 重新推导每人
  // 份额（与存储层写入时同一算法，整数分无损）；若 group 上直接携带
  // shares（userId→分）则原样采信。只计本人 userId、按期间过滤日期；
  // 各群组按自身币种分列，绝不跨币种加总。
  function myShareOfExpense(expense, userId) {
    if (!expense || !userId) return 0;
    const direct = expense.shares && typeof expense.shares === 'object' ? expense.shares[String(userId)] : undefined;
    if (Number.isSafeInteger(direct)) return direct;
    const settle = root.QingZhangGroupSettle;
    if (!settle || typeof settle.sharesOf !== 'function') return 0;
    const amountCents = Number.isSafeInteger(expense.amountCents) ? expense.amountCents : settle.toCents(expense.amount);
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) return 0;
    const split = expense.split || {};
    const mode = expense.split_mode || expense.splitMode || '';
    const members = Array.isArray(split.members) ? split.members.map(String)
      : Object.keys(split.shares || split.amounts || expense.shares || {}).map(String);
    const shares = settle.sharesOf({ mode, split }, amountCents, members);
    const value = shares[String(userId)];
    return Number.isSafeInteger(value) ? value : 0;
  }
  function mySharedSpend(groups, userId, range) {
    const result = [];
    for (const group of Array.isArray(groups) ? groups : []) {
      if (!group || !Array.isArray(group.expenses)) continue;
      let cents = 0, count = 0, lastDate = '';
      for (const expense of group.expenses) {
        const date = text(expense?.date);
        if (!date || date < range.from || date > range.to) continue;
        const share = myShareOfExpense(expense, userId);
        if (share > 0) { cents += share; count += 1; if (date > lastDate) lastDate = date; }
      }
      result.push({ id: text(group.id), name: text(group.name), currency: text(group.currency) || 'CNY', cents, count, lastDate });
    }
    return result;
  }

  // ---------- 一次性统计（页面 render 的单一入口） ----------
  // 输出全部整数字段 + 期间元信息；不产任何 UI 文案（分类名为用户数据）。
  function report(transactions, categories, period, now, currencyOverride) {
    const resolved = resolvePeriod(period, now);
    const rows = Array.isArray(transactions) ? transactions : [];
    const breakdown = currencyBreakdown(rows, resolved, categories);
    const currency = currencyOverride && breakdown.currencies.includes(currencyOverride) ? currencyOverride : breakdown.primaryCurrency;
    const currentRows = flowRows(rows, resolved, currency, categories);
    const previousRows = flowRows(rows, resolved.prev, currency, categories);
    const current = totalsOf(currentRows);
    const previous = totalsOf(previousRows);
    const groups = expenseGroups(rows, resolved, currency, categories);
    const prevGroups = expenseGroups(rows, resolved.prev, currency, categories);
    const donut = donutSlices(groups);
    return {
      period: resolved,
      currency,
      currencies: breakdown.currencies,
      byCurrency: breakdown.byCurrency,
      empty: breakdown.rowCount === 0,
      current, previous,
      delta: {
        incomeCents: current.incomeCents - previous.incomeCents,
        expenseCents: current.expenseCents - previous.expenseCents,
        netCents: current.netCents - previous.netCents,
        refundCents: current.refundCents - previous.refundCents,
        ordinaryIncomeCents: current.ordinaryIncomeCents - previous.ordinaryIncomeCents,
      },
      groups,
      donut,
      categoryRows: categoryComparison(groups, prevGroups),
      biggest: biggestCost(groups, current.expenseCents),
      months: monthSeries(rows, resolved.endMonth, currency, categories, resolved.kind === 'ytd' ? resolved.to : undefined),
    };
  }

  const api = typeof window === 'undefined' && typeof module === 'object' && module.exports ? module.exports : {};
  Object.assign(api, {
    dedupeTransactions, resolvePeriod, monthBounds, shiftMonthKey,
    flowRows, totalsOf, currencyBreakdown, expenseGroups, donutSlices,
    categoryComparison, biggestCost, monthSeries,
    myShareOfExpense, mySharedSpend, report,
  });
  root.QingZhangReportStats = api;
})(typeof window === 'undefined' ? globalThis : window);