// =========================================================
// pages/money-flows/flows.js — 资金流向纯聚合层（DOM/window 无关）
//
// 输入：transactions（账本行，经 L.normalize 与否皆可——本模块按
// ledger-rules 同一口径现算 flow/currency，分桶用具体分类名）、period
// ('month'|'lastMonth'|'year')、anchor('YYYY-MM-DD')、categories（兼容
// 签名保留；单层分桶不再读其 parent）、可选 rules（浏览器全局
// QingZhangLedger 的引用；Node 直接 import 时缺席 → 本模块内置同口径实现）。
// 输出：{ period, anchor, from, to, total, periodCount, currencies[],
//         transferCount }——金额一律整数分（*Cents），绝不跨币种相加。
//
// 口径（与 overview/budget-stats 一致）：
//  - flow 判定 = L.flowOf：t.flow || (category==='转账'?'transfer':
//    amount>0?'income':'expense')。
//  - Money in 只计 income 且含退款（退款 = income+category'退款'）；
//    普通收入 = Money in − 退款（regularIncomeCents，不双记）；退款单列
//    refunds[]（按分类聚合，通常一桶「退款」），不混入普通收入来源。
//    支出只计 expense；transfer 与 balance（余额调整）一律不进收支与
//    结余（内部划转/对账调整不是真实的钱进出）。待确认 confirmed:false
//    照常计入（与 overview/budget-stats 同口径）。
//  - 期间 = L.range(period, anchor)：month 本月1号→anchor；lastMonth
//    上一自然月整月；year 今年1月1日→anchor。
//  - 单层分类契约：分桶一律用具体分类名（t.category），绝不读旧 parent、
//    绝不因旧父级相同而合并不同分类。sources（普通收入来源）按 merchant
//    聚合；merchant 缺席/为 normalize 的 '未命名交易' 哨兵时回退具体分类
//    名，最后 UNCATEGORIZED 哨兵（'' = 未分类，渲染层翻译）。
//  - spends（分项支出）按具体分类名（t.category → UNCATEGORIZED）。
//  - currencies 按收入总额降序（同额按币种代码字典序稳定）；只含期间内
//    出现收支的币种（纯转账/调整币种不出节）。
//  - netCents = incomeCents − expenseCents（可为负）；leftoverPct =
//    round(net*1000/income)/10（一位小数，如 18.7），income≤0 → null
//    （渲染 '—'，不用 0 冒充）。
//  - 有符号口径（与 L.summary/L.group 完全一致）：收入 = Σamount、
//    支出 = Σ(−amount)，均不 abs。负金额收入（收入冲销）如实减小收入
//    合计（可为负）；正金额支出（支出冲销）同理。分桶 amountCents 为
//    桶内有符号净额（正负相抵），降序排列（负桶排末尾）。
// =========================================================

export const PERIODS = ['month', 'lastMonth', 'year'];
export const UNCATEGORIZED = ''; // '' 哨兵 = 未分类（渲染层经 common.unclassified 翻译）

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
const rulesOf = rules => rules || host().QingZhangLedger || null;
// 整数分（与 L.cents 同口径：Math.round(Number(n||0)*100)）。
export const centsOf = n => Math.round(Number(n || 0) * 100);

function localDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// 与 L.range 同口径（month/lastMonth/year 三档；其他值返回全空范围）。
export function periodRange(period, anchor, rules) {
  const L = rulesOf(rules);
  if (L && typeof L.range === 'function') return L.range(period, anchor);
  const d = new Date(anchor + 'T12:00:00');
  const y = d.getFullYear(), m = d.getMonth();
  if (period === 'month') return { from: `${anchor.slice(0, 7)}-01`, to: anchor };
  if (period === 'lastMonth') return { from: localDate(new Date(y, m - 1, 1)), to: localDate(new Date(y, m, 0)) };
  if (period === 'year') return { from: `${y}-01-01`, to: anchor };
  return { from: '', to: '' };
}
function flowOf(t, rules) {
  const L = rulesOf(rules);
  if (L && typeof L.flowOf === 'function') return L.flowOf(t);
  return t.flow || (t.category === '转账' ? 'transfer' : Number(t.amount) > 0 ? 'income' : 'expense');
}
// 单层：具体分类名（t.category）；旧 parent 一律忽略。
function categoryName(t) {
  return normalizeName(t.category);
}
// 分类名归一：'未分类'/'未指定'/空 → UNCATEGORIZED 哨兵（''），其余原样。
function normalizeName(name) {
  const text = String(name ?? '');
  return !text || text === '未分类' || text === '未指定' ? UNCATEGORIZED : text;
}
// 退款判定：income + 分类「退款」（现有资金方向/核对口径不变）。
export function isRefundRow(t, rules) {
  return flowOf(t, rules) === 'income' && t.category === '退款';
}
// 普通收入来源名：merchant 优先；缺席或 normalize 哨兵 '未命名交易' →
// 具体分类名回退（未分类时保持哨兵，渲染层统一翻译）。
function sourceName(t) {
  const merchant = String(t.merchant ?? '');
  if (merchant && merchant !== '未命名交易') return merchant;
  return categoryName(t);
}
// 降序聚合成 [{name, amountCents, count}]。amountCents 为有符号整数分
// 净额（sign=+1 收入桶取 amount，sign=−1 支出桶取 −amount；与 L.group
// 同口径，桶内正负相抵，不 abs 每笔）。
function groupBy(rows, nameFn, sign) {
  const map = new Map();
  for (const t of rows) {
    const name = nameFn(t);
    const g = map.get(name) || { name, amountCents: 0, count: 0 };
    g.amountCents += sign * centsOf(t.amount);
    g.count += 1;
    map.set(name, g);
  }
  return [...map.values()].sort((a, b) => b.amountCents - a.amountCents || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// aggregateFlows(transactions, { period, anchor, categories, rules })
// → { period, anchor, from, to, total, periodCount, transferCount,
//     currencies: [{ currency, incomeCents, expenseCents, netCents,
//                    leftoverPct, incomeCount, expenseCount, count,
//                    refundCents, refundCount, regularIncomeCents,
//                    sources[], refunds[], spends[] }] }
// incomeCents = Money in（含退款）；regularIncomeCents = 普通收入（不含
// 退款）；refunds[] 单列退款桶；sources[] 只含普通收入。categories/rules
// 参数保留兼容签名（期间/flow 判定用），分桶不再读分类表的 parent。
export function aggregateFlows(transactions, { period = 'month', anchor, categories = [], rules = null } = {}) {
  const rows = Array.isArray(transactions) ? transactions : [];
  const { from, to } = periodRange(period, anchor, rules);
  const inPeriod = rows.filter(t => t && typeof t.date === 'string' && t.date >= from && t.date <= to);
  const byCurrency = new Map();
  let transferCount = 0;
  for (const t of inPeriod) {
    const flow = flowOf(t, rules);
    if (flow === 'transfer') { transferCount += 1; continue; }
    if (flow !== 'income' && flow !== 'expense') continue; // balance 调整不进收支
    const currency = t.currency || 'CNY';
    const bucket = byCurrency.get(currency) || { currency, income: [], expense: [] };
    bucket[flow].push(t);
    byCurrency.set(currency, bucket);
  }
  const currencies = [...byCurrency.values()].map(bucket => {
    // 有符号合计（L.summary 同口径）：收入=Σamount、支出=Σ(−amount)。
    const incomeCents = bucket.income.reduce((total, t) => total + centsOf(t.amount), 0);
    const expenseCents = bucket.expense.reduce((total, t) => total - centsOf(t.amount), 0);
    const netCents = incomeCents - expenseCents;
    // 退款单列（有符号净额，冲销可为负）；普通收入 = Money in − 退款，不双记。
    const refundRows = bucket.income.filter(t => isRefundRow(t, rules));
    const regularRows = bucket.income.filter(t => !isRefundRow(t, rules));
    const refundCents = refundRows.reduce((total, t) => total + centsOf(t.amount), 0);
    return {
      currency: bucket.currency,
      incomeCents, expenseCents, netCents,
      leftoverPct: incomeCents > 0 ? Math.round(netCents * 1000 / incomeCents) / 10 : null,
      incomeCount: bucket.income.length,
      expenseCount: bucket.expense.length,
      count: bucket.income.length + bucket.expense.length,
      refundCents,
      refundCount: refundRows.length,
      regularIncomeCents: incomeCents - refundCents,
      sources: groupBy(regularRows, t => sourceName(t), 1),
      refunds: groupBy(refundRows, t => categoryName(t), 1),
      spends: groupBy(bucket.expense, t => categoryName(t), -1),
    };
  }).sort((a, b) => b.incomeCents - a.incomeCents || (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0));
  return {
    period, anchor, from, to,
    total: rows.length,
    periodCount: inPeriod.length,
    transferCount,
    currencies,
  };
}

// phoneBars(group, t) — 手机横条列表纯投影：前 2 大支出分类 + 结余
// （或超支）+ 其余合并一条。base = 收入>0 ? 收入 : 支出总额（percentBase
// 'income'|'expense'|'none'：收入与支出总额皆≤0 → 'none'，百分比一律 0，
// 渲染层可据此判定无基数）。金额一律有符号整数分：负桶（支出冲销净额
// 为负）如实输出负 amountCents，pct 可为负（渲染层需钳制显示宽度）。
// 百分比只做展示投影（整数分比较后换算，上限封顶 100，不设下限）。
// 输入 group 为 aggregateFlows 的单币种节。
export function phoneBars(group) {
  const base = group.incomeCents > 0 ? group.incomeCents : group.expenseCents;
  const percentBase = group.incomeCents > 0 ? 'income' : group.expenseCents > 0 ? 'expense' : 'none';
  const pct = cents => base > 0 ? Math.min(100, Math.round(cents * 100 / base)) : 0;
  const bars = [];
  const top = group.spends.slice(0, 2);
  const rest = group.spends.slice(2);
  const restCents = rest.reduce((total, s) => total + s.amountCents, 0);
  top.forEach((s, i) => bars.push({ kind: 'spend', name: s.name, amountCents: s.amountCents, pct: pct(s.amountCents), color: `var(--chart-${i + 1})` }));
  if (group.netCents < 0) {
    bars.push({ kind: 'overspent', name: null, amountCents: -group.netCents, pct: pct(-group.netCents), color: 'var(--danger)' });
  } else {
    bars.push({ kind: 'leftover', name: null, amountCents: group.netCents, pct: pct(group.netCents), color: 'var(--inflow)' });
  }
  // 其余合并条按有符号净额输出（净额≠0 即输出，负净额如实显示）。
  if (restCents !== 0) bars.push({ kind: 'rest', name: rest.map(s => s.name), amountCents: restCents, pct: pct(restCents), color: 'var(--chart-3)' });
  return { baseCents: base, percentBase, bars };
}