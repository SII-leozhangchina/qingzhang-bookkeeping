// =========================================================
// pages/money-flows/i18n-text.js — 页面私有双语文案（不改共享 i18n.js）
//
// mfText(lang) → t(key, params?)：先查 window.QingZhangI18n（共享字典
// 已有 key 直接复用：mm.* / overview.flow.* / common.*），缺的 key 落
// 本页私有 zh/en 字典；两边都缺 → 返回 key 本身（如实降级，不编造）。
// 语言每次 render 现取（QingZhangI18n.lang() || 'zh'），切语言后 render
// 即生效。插值与共享 t() 同款：{name} 占位替换。
// Scout 手记 key 已随旧展示一并移除（仲裁裁定）：本页只保留只读链接卡
// 文案 mf.scout.link / mf.scout.linknote，不再有任何额度/用量词条。
// 降级说明按原因分 key（mf.signed.note.*：no-income/negative-income/
// overspent/negative-expense/nonpositive/fallback），「含负数冲销桶」
// （nonpositive）只在真的存在负数冲销桶时使用，不做通用兜底；
// 结余占比唯一来源 group.leftoverPct（一位小数），无旧整数 pct 词条。
// =========================================================

const zh = {
  'mf.period.aria': '期间',
  'mf.period.lastMonth': '上月（{month}）',
  'mf.period.year': '{year}年至今',
  'mf.card.title.month': '{month}的钱从哪来、到哪去',
  'mf.card.title.lastMonth': '{month}的钱从哪来、到哪去',
  'mf.card.title.year': '{year}年至今的钱从哪来、到哪去',
  'mf.card.subtitle': '本人账户之间的转账不计入。',
  'mf.camein': '流入',
  'mf.camein.multi': '多币种流入，按币种分列',
  'mf.yourmoney': '你的资金',
  'mf.leftover': '结余',
  'mf.overspent': '超支',
  'mf.other': '其他',
  'mf.leftover.pct': '占收入 {p}%',
  'mf.summary.leftover': '结余 {amount}（占收入 {p}%）',
  'mf.summary.overspent': '结余 {amount}，支出超过收入',
  'mf.summary.noincome': '本期无收入，支出 {amount}',
  'mf.summary.negative-income': '本期收入被冲销为负（净收入 {income}），支出 {amount}',
  'mf.empty.all.title': '还没有记账',
  'mf.empty.all.text': '记下第一笔收入或支出后，这里会画出你的资金流向。',
  'mf.empty.period.title': '本期还没有记账',
  'mf.empty.period.text': '这个期间没有账目；其他期间有记录，换个期间看看。',
  'mf.transferonly.title': '本期只有转账/余额调整',
  'mf.transferonly.text': '没有可计入的收支：转账和余额调整不算收入或支出，这里不画资金流。',
  'mf.signed.note.no-income': '本期没有收入，无法按收入比例绘图；下面是本期有符号明细。',
  'mf.signed.note.negative-income': '本期收入被冲销为负（并非没有收入），无法按守恒比例绘图；下面是本期有符号明细。',
  'mf.signed.note.overspent': '本期支出超过收入，不绘制资金流图（避免误导性的反向连线）；下面是本期有符号明细与净结余。',
  'mf.signed.note.negative-expense': '本期支出净额为负（支出冲销超过支出），无法按守恒比例绘图；下面是本期有符号明细。',
  'mf.signed.note.nonpositive': '含负数冲销桶（净额≤0 的来源或分项），无法按守恒比例绘图；下面是本期有符号明细。',
  'mf.signed.note.fallback': '本期数据无法按守恒比例绘图；下面是本期有符号明细。',
  'mf.signed.net': '净结余',
  'mf.sources.title': '本期普通收入来源',
  'mf.refunds.title': '本期退款（单列，不并入普通收入）',
  'mf.refunds': '退款',
  'mf.income.split': '普通收入 {regular} · 退款 {refund}（{n} 笔）',
  'mf.spendlist.title': '本期支出分项',
  'mf.table.name': '名称',
  'mf.table.amount': '金额',
  'mf.table.empty': '本期没有这类账目。',
  'mf.phone.base.expense': '本期无收入，条形以支出总额为基数。',
  'mf.phone.rest': '{names}',
  'mf.entries': '{n} 笔',
  'mf.sankey.aria': '{sources} 流入你的资金，然后流向 {spends}，结余 {leftover}。',
  'mf.between.title': '你与他人之间',
  'mf.between.subtitle': '只显示你自己的一侧，他人的账本仍归他人。',
  'mf.group.members': '{n} 人',
  'mf.group.paid': '期间本人实付',
  'mf.group.share': '本人分摊',
  'mf.group.settledin': '已收还款',
  'mf.group.settledout': '已付还款',
  'mf.group.pending': '截至期末（{date}）',
  'mf.group.owed': '待收（他人欠我）',
  'mf.group.owe': '待付（我欠人）',
  'mf.group.settled': '已结清',
  'mf.group.loading': '正在读取群组数据…',
  'mf.group.unavailable': '群组数据暂不可用。',
  'mf.group.none': '还没有加入任何群组。',
  'mf.group.error': '群组数据读取失败：{message}',
  'mf.group.retry': '重试',
  'mf.scout.link': '查看预算中的 Scout 建议',
  'mf.scout.linknote': '只读入口：Scout 建议在预算页查看，不计入本页收支。',
};
const en = {
  'mf.period.aria': 'Period',
  'mf.period.lastMonth': 'Last month ({month})',
  'mf.period.year': '{year} so far',
  'mf.card.title.month': 'Where {month}\u2019s money came from and went',
  'mf.card.title.lastMonth': 'Where {month}\u2019s money came from and went',
  'mf.card.title.year': 'Where money came from and went in {year} so far',
  'mf.card.subtitle': 'Moves between your own accounts are left out.',
  'mf.camein': 'came in',
  'mf.camein.multi': 'came in, split by currency',
  'mf.yourmoney': 'Your money',
  'mf.leftover': 'Left over',
  'mf.overspent': 'Overspent',
  'mf.other': 'Other',
  'mf.leftover.pct': '{p}% of income',
  'mf.summary.leftover': 'Left over {amount} ({p}% of income)',
  'mf.summary.overspent': 'Left over {amount}; spending exceeded income',
  'mf.summary.noincome': 'No income this period; spending {amount}',
  'mf.summary.negative-income': 'Income was reversed below zero this period (net income {income}); spending {amount}',
  'mf.empty.all.title': 'No entries yet',
  'mf.empty.all.text': 'Record your first income or expense and your money flows will appear here.',
  'mf.empty.period.title': 'Nothing recorded this period',
  'mf.empty.period.text': 'No entries in this period; other periods have records — try another period.',
  'mf.transferonly.title': 'Only transfers / balance adjustments this period',
  'mf.transferonly.text': 'Nothing counts as income or spending: transfers and balance adjustments are excluded, so no flow chart is drawn.',
  'mf.signed.note.no-income': 'No income this period, so proportional drawing is not possible; here is the signed breakdown for this period.',
  'mf.signed.note.negative-income': 'Income was reversed below zero this period (there was income, not none), so proportional drawing is not possible; here is the signed breakdown.',
  'mf.signed.note.overspent': 'Spending exceeded income this period, so no flow chart is drawn (a reversed gap ribbon would mislead); here is the signed breakdown and net balance.',
  'mf.signed.note.negative-expense': 'Net spending is negative this period (spending reversals exceed spending), so proportional drawing is not possible; here is the signed breakdown.',
  'mf.signed.note.nonpositive': 'Negative reversal buckets (a source or spending bucket nets to zero or below) break proportional drawing; here is the signed breakdown for this period.',
  'mf.signed.note.fallback': 'This period\u2019s data cannot be drawn proportionally; here is the signed breakdown.',
  'mf.signed.net': 'Net balance',
  'mf.sources.title': 'Regular income sources this period',
  'mf.refunds.title': 'Refunds this period (listed separately, not regular income)',
  'mf.refunds': 'Refunds',
  'mf.income.split': 'Regular income {regular} · Refunds {refund} ({n} entries)',
  'mf.spendlist.title': 'Spending this period',
  'mf.table.name': 'Name',
  'mf.table.amount': 'Amount',
  'mf.table.empty': 'No entries of this kind this period.',
  'mf.phone.base.expense': 'No income this period; bars are sized against total spending.',
  'mf.phone.rest': '{names}',
  'mf.entries': '{n} entries',
  'mf.sankey.aria': '{sources} flows into your money, then out to {spends}, with {leftover} left over.',
  'mf.between.title': 'Between you and other people',
  'mf.between.subtitle': 'Only your side is shown. Other people\u2019s books stay theirs.',
  'mf.group.members': '{n} people',
  'mf.group.paid': 'You paid this period',
  'mf.group.share': 'Your share',
  'mf.group.settledin': 'Repayments received',
  'mf.group.settledout': 'Repayments paid',
  'mf.group.pending': 'As of period end ({date})',
  'mf.group.owed': 'To receive (owed to you)',
  'mf.group.owe': 'To pay (you owe)',
  'mf.group.settled': 'All settled',
  'mf.group.loading': 'Loading group data…',
  'mf.group.unavailable': 'Group data is not available right now.',
  'mf.group.none': 'You are not in any groups yet.',
  'mf.group.error': 'Could not load group data: {message}',
  'mf.group.retry': 'Retry',
  'mf.scout.link': 'View Scout suggestions in Budgets',
  'mf.scout.linknote': 'Read-only link: Scout suggestions live in Budgets and never count toward this page\u2019s income or spending.',
};

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
function interpolate(text, params) {
  let out = String(text);
  if (params) for (const k of Object.keys(params)) out = out.split('{' + k + '}').join(String(params[k]));
  return out;
}
// mfText(lang?) → t(key, params?)。lang 缺席时现取 QingZhangI18n.lang()。
export function mfText(lang) {
  const I = host().QingZhangI18n;
  const current = lang || (I && typeof I.lang === 'function' ? I.lang() : 'zh') || 'zh';
  const dict = current === 'en' ? en : zh;
  return function t(key, params) {
    if (I && typeof I.t === 'function' && I.dicts && I.dicts[current] && I.dicts[current][key] != null) {
      return I.t(key, params);
    }
    if (dict[key] != null) return interpolate(dict[key], params);
    if (I && typeof I.t === 'function') return I.t(key, params); // 共享字典兜底（含 zh 回落）
    return key;
  };
}
// 私有字典 key 列表（回归用：zh/en key 集合必须一致）。
export function mfPrivateKeys(lang) { return Object.keys(lang === 'en' ? en : zh); }