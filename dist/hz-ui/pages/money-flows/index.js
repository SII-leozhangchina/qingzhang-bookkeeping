// =========================================================
// pages/money-flows/ — 资金流向页（My money 本地范围，纯展示只读）
//
// 数据口径（详见 flows.js / sankey.js 头注）：
//  - 权威只读：context.store.getState() 优先（controllerContext.store），
//    QingZhangHzAppRouter.store / HzUI.getState() 兜底；皆无 → 空态。
//    绝不写入、不碰 revision、无本地存储写。
//  - 期间三档（month/lastMonth/year，L.range 口径），选择存 local.period，
//    change 即重渲染；默认本月。
//  - 收支聚合只吃 transactions：收入只计 income、支出只计 expense；
//    transfer/balance 不进收支与结余；待确认照常计入（overview 同口径）。
//    金额一律整数分、有符号（冲销可为负，渲染如实 MINUS+danger，不取绝对值）。
//  - 按币种分节绝不合并/折算；金额展示经 QingZhangCofferLocal.money（缺席
//    时本地同格式兜底：币种代码前缀 + en-US 千分位 + JPY/IDR 0 位小数）。
//  - 桌面 SVG Sankey（sankeyLayout drawable:true 才画）；drawable:false
//    （零/负收入、支出超过收入、负冲销桶等不守恒输入）→ 有符号明细表
//    降级（收入来源表 + 支出分项表 + 净结余行，负数 MINUS+danger），
//    说明文案按 layout.degrade 精确对应（mf.signed.note.*），绝不通用
//    兜底成「含负数冲销桶」；net<0 绝不画反向缺口带；手机 hz-hbar 负桶如实红。
//  - 结余百分比唯一数据来源 = group.leftoverPct（flows.js 一位小数），
//    SVG leftover 标签与 KPI/摘要同源同值（如 97.1%），绝不重算整数 pct。
//  - 期间有交易但收支笔数均 0（仅转账/调整）→ 专门说明文案，不画假图、
//    不伪装无交易空态；零交易整页空态、期间空但他期有提示分层保持。
//  - 第二区群组：groups.js createGroupsData（并行批次落地，动态 import
//    消费——模块缺席时如实降级「群组数据暂不可用」空态；落地后自然生效）。
//    每卡只显示本人一侧（实付/分摊/还款/待收付），失败组逐条错误行不吞。
//  - Scout：只读链接卡 → budgets（context.navigate 优先，href="#/budgets"
//    兜底）。不读任何手记段/额度/用量，绝不计入个人收支。
//  - 全部用户数据（类别名/商户/群组名/错误 message）经 esc 转义后才进
//    innerHTML；zh/en 每次 render 现求值。
//
// 外壳契约（app/page.js §1.3）：createPage(context) → { id:'money-flows',
// mount(root), render(params), unmount(), hasDraft(), local, renderMoneyFlows }。
// mount(root)：容器解析 [data-money-flows-body] → #moneyFlowsBody（root 内
// → document）→ root 自建 div → 连 root 都无静默不渲染。事件委托
// 'change'/'click' 一次绑 body；render ++renderVersion + disposed 守卫防
// 串页；unmount 移除监听 + groupsData.dispose()。hasDraft 恒 false。
// =========================================================

import { aggregateFlows, phoneBars, PERIODS, UNCATEGORIZED } from './flows.js';
import { sankeyLayout } from './sankey.js';
import { mfText } from './i18n-text.js';

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
const $ = (selector, scope) => (scope || (typeof document === 'undefined' ? null : document))?.querySelector(selector) || null;
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
const MINUS = '\u2212'; // 真减号
const ZERO_DECIMAL = new Set(['JPY', 'IDR']);
// 金额格式化：CofferLocal 优先；缺席时本地同格式兜底（绝不硬编码汇率）。
function money(n, currency = 'CNY') {
  const api = host().QingZhangCofferLocal;
  if (api && typeof api.money === 'function') return api.money(n, currency);
  const code = /^[A-Z]{3}$/.test(currency) ? currency : 'CNY';
  const digits = ZERO_DECIMAL.has(code) ? 0 : 2;
  const value = new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(n) || 0);
  return `${code} ${value}`;
}
const centsMoney = (cents, currency) => money(cents / 100, currency);
// 有符号金额：负数 MINUS + 绝对值格式化（绝不 "+-"、绝不吞负号）；
// withPlus=true 时正数补 '+'（有符号明细的「收入 +60」展示，0 不加）。
const signedMoney = (cents, currency, withPlus = false) => (cents < 0 ? MINUS : withPlus && cents > 0 ? '+' : '') + centsMoney(Math.abs(cents), currency);
const pct1 = n => (Math.round(Number(n) * 10) / 10).toFixed(1);
function storeOf(context) {
  return (context && context.store) || (host().QingZhangHzAppRouter && host().QingZhangHzAppRouter.store) || null;
}
function contextState(context) {
  // store 权威优先（与 budgets/reports 页同一取数序）；HzUI 钩子兜底。
  const store = storeOf(context);
  if (store && typeof store.getState === 'function') return store.getState();
  const h = host().QingZhangHzUI;
  return (h && typeof h.getState === 'function' ? h.getState() : null) || { transactions: [], accounts: [], categories: [] };
}
function currentUserIdOf(context) {
  const store = storeOf(context);
  try { return (store && typeof store.getSyncFlags === 'function' && store.getSyncFlags().currentUserId) || null; } catch { return null; }
}
function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function langOf() {
  const I = host().QingZhangI18n;
  return (I && typeof I.lang === 'function' ? I.lang() : 'zh') || 'zh';
}
// 期间标签：本月/上月显示月份名（2026年11月 / November 2026）；今年至今。
function monthLabel(month, lang) {
  const d = new Date(month + '-01T12:00:00');
  if (lang === 'en') return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  return `${d.getFullYear()}年${d.getMonth() + 1}月`;
}
function shiftMonthStr(month, step) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + step, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
// 分类/来源名展示：'' 哨兵 → 未分类翻译；其余用户数据原样（调用处 esc）。
function nameOf(name, t) { return name === UNCATEGORIZED || name == null ? t('common.unclassified') : String(name); }

// ---------- 期间选择 ----------
function periodSelectHtml(local, t, lang, anchor) {
  const thisMonth = anchor.slice(0, 7);
  const options = [
    { value: 'month', label: monthLabel(thisMonth, lang) },
    { value: 'lastMonth', label: t('mf.period.lastMonth', { month: monthLabel(shiftMonthStr(thisMonth, -1), lang) }) },
    { value: 'year', label: t('mf.period.year', { year: anchor.slice(0, 4) }) },
  ];
  return `<select class="hz-select" id="moneyFlowsPeriod" aria-label="${esc(t('mf.period.aria'))}" style="width:auto;min-height:44px">${options.map(o => `<option value="${o.value}"${o.value === local.period ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
}

// ---------- Sankey SVG（桌面；仅 drawable:true 时调用） ----------
function sankeySvg(group, layout, t) {
  // 退款单列节点：sources 末尾追加的退款桶（flows.js refunds）；布局层
  // 左列 key 恒为 source-i，按「索引 ≥ 普通收入来源数」识别退款节点。
  // 金额守恒不变（退款本就计入 Money in，不双记）。
  const regularCount = (group.sources || []).length;
  const leftName = node => {
    const index = Number(String(node.key).replace('source-', ''));
    return Number.isInteger(index) && index >= regularCount ? t('mf.refunds') : nameOf(node.name, t);
  };
  const label = (node, text, amountText, color, sub) => {
    const { x, y, twoLine } = node.label;
    if (twoLine) {
      return `<text x="${x}" y="${Math.round(y - 4)}"${color ? ` style="fill:${color}"` : ''}>${esc(text)}</text><text x="${x}" y="${Math.round(y + 16)}" style="font-weight:400;fill:var(--ink-muted)">${esc(sub != null ? `${amountText}, ${sub}` : amountText)}</text>`;
    }
    return `<text x="${x}" y="${Math.round(y + 5)}"${color ? ` style="fill:${color}"` : ''}>${esc(`${text} ${amountText}`)}</text>`;
  };
  const leftTexts = layout.left.map(node => label(node, leftName(node), signedMoney(node.amountCents, group.currency), node.amountCents < 0 ? 'var(--danger)' : ''));
  const rightTexts = layout.right.map(node => {
    const text = node.key === 'other' ? t('mf.other') : node.key === 'leftover' ? t('mf.leftover') : nameOf(node.name, t);
    const color = node.key === 'leftover' ? 'var(--inflow)' : node.amountCents < 0 ? 'var(--danger)' : '';
    const amountText = signedMoney(node.amountCents, group.currency);
    // leftover 百分比：唯一来源 group.leftoverPct（经 layout 原样携带，
    // 一位小数），与 KPI/摘要同值；pct==null 不显示（不用 0 冒充）。
    const sub = node.key === 'leftover' && node.pct != null ? t('mf.leftover.pct', { p: pct1(node.pct) }) : null;
    return label(node, text, amountText, color, sub);
  });
  // 叙述性 aria-label：来源列表（含单列退款）→ 支出列表 → 结余（金额有符号）。
  const sourcesText = layout.left.map(n => `${leftName(n)} ${signedMoney(n.amountCents, group.currency)}`).join(', ');
  const spendsText = layout.right.filter(n => n.key === 'spend' || n.key === 'other').map(n => `${n.key === 'other' ? t('mf.other') : nameOf(n.name, t)} ${signedMoney(n.amountCents, group.currency)}`).join(', ');
  const tail = layout.right.find(n => n.key === 'leftover');
  const aria = t('mf.sankey.aria', { sources: sourcesText, spends: spendsText, leftover: signedMoney(tail ? tail.amountCents : 0, group.currency) });
  const bands = layout.bands.map(b => `<path d="${b.path}" style="fill:${b.fill};opacity:${b.opacity}"></path>`).join('');
  const rects = [
    ...layout.left.map(n => `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="3" style="fill:${n.color}"></rect>`),
    `<rect x="${layout.mid.x}" y="${layout.mid.y}" width="${layout.mid.w}" height="${layout.mid.h}" rx="3" style="fill:var(--brand)"></rect>`,
    ...layout.right.map(n => `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="3" style="fill:${n.color}"></rect>`),
  ].join('');
  const midLabel = `<text x="${layout.mid.x + layout.mid.w + 14}" y="${Math.round(layout.mid.y - 10)}" style="fill:var(--brand)">${esc(t('mf.yourmoney'))}</text>`;
  return `<svg viewBox="0 0 ${layout.width} ${layout.height}" style="width:100%;height:auto;display:block" role="img" aria-label="${esc(aria)}">${bands}${rects}<g style="font:600 15px var(--font-sans);fill:var(--ink)">${leftTexts.join('')}${midLabel}${rightTexts.join('')}</g></svg>`;
}

// ---------- 有符号明细表降级（drawable:false：收入来源表 + 支出分项表 + 净结余） ----------
// 全部行按资金方向有符号展示：收入行 +amountCents（「收入 +60」）、
// 支出行 −amountCents（「支出 −100」；桶净额本为支出方向正值，冲销净负
// 则反号成 +，如实表示资金回流）。任何行绝不出现 "+-"。净结余行独立于
// 两表，负数 MINUS+danger。
function signedTableHtml(title, rows, currency, t, sign = 1) {
  const head = `<div class="hz-rows__head" role="row"><span role="columnheader" class="hz-rows__cell">${esc(t('mf.table.name'))}</span><span role="columnheader" class="hz-rows__cell is-num">${esc(t('mf.table.amount'))}</span></div>`;
  const body = rows.length
    ? rows.map(r => {
      const cents = sign * r.amountCents;
      return `<div class="hz-rows__row" role="row" style="min-height:44px"><span role="cell" class="hz-rows__cell">${esc(nameOf(r.name, t))}</span><strong role="cell" class="hz-rows__cell is-num"${cents < 0 ? ' style="color:var(--danger)"' : ''}>${esc(signedMoney(cents, currency, true))}</strong></div>`;
    }).join('')
    : `<div class="hz-rows__row" role="row" style="min-height:44px"><span role="cell" class="hz-rows__cell hz-muted" style="grid-column:1/-1">${esc(t('mf.table.empty'))}</span></div>`;
  return `<div style="display:flex;flex-direction:column;gap:8px"><h3 class="title-sm" style="margin:0">${esc(title)}</h3><div class="hz-rows" role="table" aria-label="${esc(title)}" style="--cols:minmax(0,1fr) auto">${head}${body}</div></div>`;
}
// 降级原因 → 精确文案 key（绝不用「含负数冲销桶」做通用兜底）：
//  - no-income：有收入行但净额≤0 → 负收入冲销（不得说成「没有收入」）；
//    零收入行 → 真正零收入。
//  - overspent：支出超过收入（net<0，不再画反向缺口带）。
//  - negative-expense / nonpositive-source / nonpositive-spend /
//    nonpositive-other：真的存在负数（冲销）桶。
//  - 未知原因：如实中性说明（不臆测原因）。
function degradeNoteKey(group, degrade) {
  if (degrade === 'overspent') return 'mf.signed.note.overspent';
  if (degrade === 'no-income') return group.incomeCount > 0 ? 'mf.signed.note.negative-income' : 'mf.signed.note.no-income';
  if (degrade === 'negative-expense') return 'mf.signed.note.negative-expense';
  if (degrade === 'nonpositive-source' || degrade === 'nonpositive-spend' || degrade === 'nonpositive-other') return 'mf.signed.note.nonpositive';
  return 'mf.signed.note.fallback';
}
function signedTablesHtml(group, t, degrade) {
  const netColor = group.netCents < 0 ? 'var(--danger)' : group.netCents > 0 ? 'var(--inflow)' : 'var(--ink)';
  const refundRows = (group.refunds || []).map(r => ({ ...r, name: t('mf.refunds') }));
  return `<div style="display:flex;flex-direction:column;gap:12px" data-money-flows-signed>
    <p class="small hz-muted" style="margin:0" data-money-flows-degrade="${esc(degrade || '')}">${esc(t(degradeNoteKey(group, degrade)))}</p>
    ${signedTableHtml(t('mf.sources.title'), group.sources || [], group.currency, t, 1)}
    ${refundRows.length ? signedTableHtml(t('mf.refunds.title'), refundRows, group.currency, t, 1) : ''}
    ${signedTableHtml(t('mf.spendlist.title'), group.spends || [], group.currency, t, -1)}
    <div class="hz-rows__row" role="row" data-money-flows-net style="min-height:44px;display:flex;justify-content:space-between;align-items:center;gap:12px;border-top:1px solid var(--line);padding-top:8px"><span class="small">${esc(t('mf.signed.net'))}</span><strong class="is-num" style="color:${netColor}">${esc(signedMoney(group.netCents, group.currency))}</strong></div>
  </div>`;
}

// ---------- 手机横条（前2大支出 + 结余/超支 + 其余合并；负桶如实红） ----------
function phoneBarsHtml(group, t) {
  const { percentBase, bars } = phoneBars(group);
  const rows = bars.map(bar => {
    const text = bar.kind === 'leftover' ? t('mf.leftover') : bar.kind === 'overspent' ? t('mf.overspent') : bar.kind === 'rest' ? t('mf.phone.rest', { names: bar.name.map(n => nameOf(n, t)).join(', ') }) : nameOf(bar.name, t);
    const amountText = (bar.kind === 'overspent' && bar.amountCents > 0 ? MINUS : '') + signedMoney(bar.amountCents, group.currency);
    const negative = bar.amountCents < 0;
    const figureStyle = bar.kind === 'leftover' && !negative ? 'color:var(--inflow)' : bar.kind === 'overspent' || negative ? 'color:var(--danger)' : '';
    const width = Math.min(100, Math.abs(Number(bar.pct) || 0));
    const fill = negative ? 'var(--danger)' : bar.color;
    return `<div class="hz-hbar"><span class="small">${esc(text)}</span><span class="figure" style="font-size:14px;${figureStyle}">${esc(amountText)}</span><div class="hz-hbar__track"><span style="width:${width}%;background:${fill}"></span></div></div>`;
  }).join('');
  const note = percentBase === 'expense' ? `<p class="small hz-muted" style="margin:0">${esc(t('mf.phone.base.expense'))}</p>` : '';
  return `<div class="hz-only-phone" style="display:flex;flex-direction:column;gap:12px">${rows}${note}</div>`;
}

// ---------- 摘要 KPI（Money in/支出/结余有符号 + 占比一位小数） ----------
// Money in 含退款；foot 单列「普通收入 X · 退款 Y（n 笔）」，普通收入 =
// Money in − 退款（flows.js regularIncomeCents），绝不双记。
function kpisHtml(group, t) {
  const incomeColor = group.incomeCents < 0 ? 'var(--danger)' : 'var(--inflow)';
  const incomeText = (group.incomeCents > 0 ? '+' : '') + signedMoney(group.incomeCents, group.currency);
  const incomeFoot = group.refundCount > 0
    ? t('mf.income.split', { regular: signedMoney(group.regularIncomeCents, group.currency), refund: signedMoney(group.refundCents, group.currency), n: group.refundCount })
    : t('mf.entries', { n: group.incomeCount });
  const expenseColor = group.expenseCents < 0 ? ' style="color:var(--danger)"' : '';
  const netColor = group.netCents < 0 ? 'var(--danger)' : group.netCents > 0 ? 'var(--inflow)' : 'var(--ink)';
  const pctText = group.leftoverPct == null ? '—' : t('mf.leftover.pct', { p: pct1(group.leftoverPct) });
  return `<div class="hz-kpis">
    <div class="hz-kpi"><span class="hz-kpi__label">${esc(t('overview.flow.in'))}</span><span class="hz-kpi__value" style="color:${incomeColor}">${esc(incomeText)}</span><span class="hz-kpi__foot">${esc(incomeFoot)}</span></div>
    <div class="hz-kpi"><span class="hz-kpi__label">${esc(t('overview.flow.out'))}</span><span class="hz-kpi__value"${expenseColor}>${esc(signedMoney(group.expenseCents, group.currency))}</span><span class="hz-kpi__foot">${esc(t('mf.entries', { n: group.expenseCount }))}</span></div>
    <div class="hz-kpi"><span class="hz-kpi__label">${esc(t('overview.flow.net'))}</span><span class="hz-kpi__value" style="color:${netColor}">${esc(signedMoney(group.netCents, group.currency))}</span><span class="hz-kpi__foot">${esc(pctText)}</span></div>
  </div>`;
}
// 文字摘要（负结余 danger 明确；零收入与负收入冲销分开如实说明；
// 结余占比唯一来源 group.leftoverPct，一位小数，与 SVG 标签同值）。
function summaryLineHtml(group, t) {
  if (group.incomeCents <= 0) {
    // 有收入行但净额≤0 = 收入冲销超过收入：不得说成「没有收入」。
    const key = group.incomeCount > 0 ? 'mf.summary.negative-income' : 'mf.summary.noincome';
    return `<p class="small" style="margin:0;color:var(--danger)">${esc(t(key, { income: signedMoney(group.incomeCents, group.currency), amount: signedMoney(group.expenseCents, group.currency) }))}</p>`;
  }
  if (group.netCents < 0) {
    return `<p class="small" style="margin:0;color:var(--danger)">${esc(t('mf.summary.overspent', { amount: signedMoney(group.netCents, group.currency) }))}</p>`;
  }
  return `<p class="small hz-muted" style="margin:0">${esc(t('mf.summary.leftover', { amount: signedMoney(group.netCents, group.currency), p: pct1(group.leftoverPct) }))}</p>`;
}

// ---------- 单币种节（drawable 画 Sankey；否则有符号明细表降级） ----------
function currencySectionHtml(group, t, multi) {
  const chip = multi ? `<span class="hz-chip" style="cursor:default">${esc(group.currency)}</span>` : '';
  let visual;
  if (!(group.count > 0)) {
    // 期间内该币种无收支行（仅转账/调整）：专门说明，不画假图不伪装无交易。
    visual = `<div class="hz-empty" data-money-flows-transferonly><span class="hz-empty__title">${esc(t('mf.transferonly.title'))}</span><span class="hz-empty__text">${esc(t('mf.transferonly.text'))}</span></div>`;
  } else {
    // 退款单列：普通收入来源在前、退款桶殿后（同一左列，金额守恒不变；
    // 退款净额≤0 时 sankey 按 nonpositive-source 如实降级有符号明细表）。
    const layout = sankeyLayout({ ...group, sources: [...(group.sources || []), ...(group.refunds || [])] });
    if (layout && layout.drawable) {
      visual = `<div class="hz-hide-phone">${sankeySvg(group, layout, t)}</div>${phoneBarsHtml(group, t)}`;
    } else {
      // 有符号明细表（桌面+手机通用），说明文案按 layout.degrade 精确
      // 对应；净结余行随表输出。零收支行（仅转账/调整）时表格为空，
      // 说明文案已由外层给出，不重复渲染空表。
      visual = group.count > 0 ? signedTablesHtml(group, t, layout && layout.degrade) : '';
    }
  }
  return `<div style="display:flex;flex-direction:column;gap:14px" data-money-flows-currency="${esc(group.currency)}">
    ${chip ? `<div>${chip}</div>` : ''}
    ${visual}
    ${kpisHtml(group, t)}
    ${summaryLineHtml(group, t)}
  </div>`;
}

// ---------- 主卡 ----------
function mainCardHtml(agg, local, t, lang) {
  const anchor = agg.anchor;
  const titleKey = local.period === 'year' ? 'mf.card.title.year' : local.period === 'lastMonth' ? 'mf.card.title.lastMonth' : 'mf.card.title.month';
  const titleParam = local.period === 'year'
    ? { year: anchor.slice(0, 4) }
    : { month: monthLabel(local.period === 'lastMonth' ? shiftMonthStr(anchor.slice(0, 7), -1) : anchor.slice(0, 7), lang) };
  const title = t(titleKey, titleParam);
  // 右上角期间总收入：单币种直接有符号金额；多币种绝不合并，如实注明分列。
  const cameIn = agg.currencies.length === 1
    ? `<span class="small"><strong>${esc(signedMoney(agg.currencies[0].incomeCents, agg.currencies[0].currency))}</strong> ${esc(t('mf.camein'))}</span>`
    : agg.currencies.length > 1
      ? `<span class="small hz-muted">${esc(t('mf.camein.multi'))}</span>`
      : '';
  let inner;
  if (agg.total === 0) {
    inner = `<div class="hz-empty"><span class="hz-empty__title">${esc(t('mf.empty.all.title'))}</span><span class="hz-empty__text">${esc(t('mf.empty.all.text'))}</span></div>`;
  } else if (agg.periodCount === 0) {
    inner = `<div class="hz-empty"><span class="hz-empty__title">${esc(t('mf.empty.period.title'))}</span><span class="hz-empty__text">${esc(t('mf.empty.period.text'))}</span></div>`;
  } else if (!agg.currencies.length) {
    // 期间有交易但没有任何收支行（仅转账/余额调整）：整卡专门说明。
    inner = `<div class="hz-empty" data-money-flows-transferonly><span class="hz-empty__title">${esc(t('mf.transferonly.title'))}</span><span class="hz-empty__text">${esc(t('mf.transferonly.text'))}</span></div>`;
  } else {
    inner = agg.currencies.map(group => currencySectionHtml(group, t, agg.currencies.length > 1)).join('<hr style="border:0;border-top:1px solid var(--line);margin:4px 0">');
  }
  return `<section class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-label="${esc(title)}">
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap">
      <div style="display:flex;flex-direction:column;gap:4px"><h2 class="heading" style="margin:0">${esc(title)}</h2><span class="small hz-muted">${esc(t('mf.card.subtitle'))}</span></div>
      ${cameIn}
    </div>
    ${inner}
  </section>`;
}

// ---------- 第二区：群组卡（groups.js snapshot 同步取，只本人一侧） ----------
const EMPTY_SNAPSHOT = { status: 'idle', groups: [], errors: [] };
function groupCardHtml(g, t) {
  const currency = g.currency || 'CNY';
  const paid = Number(g.paidCents) || 0;
  const share = Number(g.shareCents) || 0;
  const settledIn = Number(g.settledInCents) || 0;
  const settledOut = Number(g.settledOutCents) || 0;
  const pending = Number(g.pendingCents) || 0;
  const members = Number.isFinite(g.memberCount) ? g.memberCount : 0;
  const row = (label, cents, color) => `<span class="hz-muted">${esc(label)}</span><strong class="is-num" style="text-align:right${color ? `;color:${color}` : ''}">${esc(signedMoney(cents, currency))}</strong>`;
  const pendingLabel = pending > 0 ? t('mf.group.owed') : pending < 0 ? t('mf.group.owe') : t('mf.group.settled');
  const pendingColor = pending > 0 ? 'var(--inflow)' : pending < 0 ? 'var(--danger)' : 'var(--ink-muted)';
  const pendingRow = pending === 0
    ? row(`${t('mf.group.pending', { date: String(g.asOf || '') })} · ${pendingLabel}`, 0, pendingColor)
    : row(`${t('mf.group.pending', { date: String(g.asOf || '') })} · ${pendingLabel}`, pending, pendingColor);
  return `<div class="hz-card" style="display:flex;flex-direction:column;gap:12px" data-money-flows-group="${esc(g.id)}">
    <span style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><span class="hz-scope hz-scope--shared"><span class="hz-i hz-i--users" aria-hidden="true"></span>${esc(g.name)}</span><span class="small hz-muted">${esc(currency)} · ${esc(t('mf.group.members', { n: members }))}</span></span>
    <span style="display:grid;grid-template-columns:1fr auto;gap:6px 12px;font:400 15px/22px var(--font-sans)">
      ${row(t('mf.group.paid'), paid)}
      ${row(t('mf.group.share'), share)}
      ${row(t('mf.group.settledin'), settledIn)}
      ${row(t('mf.group.settledout'), settledOut)}
      ${pendingRow}
    </span>
    <span class="small hz-muted">${esc(t('mf.between.subtitle'))}</span>
  </div>`;
}
function groupErrorRowHtml(err, t) {
  const name = err && (err.name || err.groupId) || '';
  const message = String((err && err.message) || '');
  return `<div class="hz-card" style="display:flex;flex-direction:column;gap:6px" data-money-flows-group-error="${esc(err && err.groupId || '')}">
    <span class="hz-scope hz-scope--shared" style="align-self:flex-start"><span class="hz-i hz-i--users" aria-hidden="true"></span>${esc(name)}</span>
    <p class="qz-formerror" role="alert" style="margin:0">${esc(t('mf.group.error', { message }))}</p>
  </div>`;
}
function groupCardsHtml(snapshot, t) {
  const snap = snapshot && typeof snapshot === 'object' ? snapshot : { status: 'unavailable', groups: [], errors: [] };
  const badge = `<span class="hz-scope hz-scope--shared" style="align-self:flex-start"><span class="hz-i hz-i--users" aria-hidden="true"></span>${esc(t('mf.between.title'))}</span>`;
  const notice = text => `<div class="hz-card" style="display:flex;flex-direction:column;gap:8px">${badge}<p class="small hz-muted" style="margin:0">${esc(text)}</p></div>`;
  if (snap.status === 'loading') return notice(t('mf.group.loading'));
  if (snap.status === 'idle') return notice(t('mf.group.loading')); // 首帧：取数即将开始
  if (snap.status === 'unavailable') return notice(t('mf.group.unavailable'));
  if (snap.status === 'error') {
    const message = String((snap.errors && snap.errors[0] && snap.errors[0].message) || '');
    return `<div class="hz-card" style="display:flex;flex-direction:column;gap:8px" data-money-flows-groups-error>${badge}
      <p class="qz-formerror" role="alert" style="margin:0">${esc(t('mf.group.error', { message }))}</p>
      <button type="button" class="hz-btn hz-btn--secondary hz-btn--sm" data-money-flows-groups-retry style="align-self:flex-start">${esc(t('mf.group.retry'))}</button>
    </div>`;
  }
  const groups = Array.isArray(snap.groups) ? snap.groups : [];
  const errors = Array.isArray(snap.errors) ? snap.errors : [];
  if (!groups.length && !errors.length) return notice(t('mf.group.none'));
  // ready/partial：每组一卡；失败组逐条错误行（不吞错、不影响其他组）。
  return groups.map(g => groupCardHtml(g, t)).join('') + errors.map(e => groupErrorRowHtml(e, t)).join('');
}

// ---------- Scout 只读链接卡（不读任何手记段；navigate 优先，hash 兜底） ----------
function scoutLinkCardHtml(t) {
  return `<div class="hz-card" style="display:flex;flex-direction:column;gap:8px;align-items:flex-start" data-money-flows-scout-link>
    <a class="hz-btn hz-btn--secondary hz-btn--sm" href="#/budgets" data-money-flows-scout-nav><span class="hz-i hz-i--compass hz-i--sm" aria-hidden="true"></span>${esc(t('mf.scout.link'))}</a>
    <span class="small hz-muted">${esc(t('mf.scout.linknote'))}</span>
  </div>`;
}

function betweenSectionHtml(snapshot, t) {
  return `<section style="display:flex;flex-direction:column;gap:12px" aria-label="${esc(t('mf.between.title'))}">
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap"><h2 class="title-sm" style="margin:0">${esc(t('mf.between.title'))}</h2><span class="small hz-muted">${esc(t('mf.between.subtitle'))}</span></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(250px,100%),1fr));gap:12px">
      ${groupCardsHtml(snapshot, t)}
      ${scoutLinkCardHtml(t)}
    </div>
  </section>`;
}

// ---------- groups.js 桥（动态 import：模块缺席/导出异常如实降级） ----------
// 模块级 promise 缓存：同进程内只探测一次；reject（文件缺席/加载失败）
// 落 null → snapshot unavailable（如实空态）。失败不永久缓存：后续挂载
// 可再探测（并行批次落地前后同进程都能自然生效），在途 promise 复用防抖。
let groupsModulePromise = null;
function loadGroupsModule() {
  if (!groupsModulePromise) {
    groupsModulePromise = import('./groups.js')
      .then(mod => (mod && typeof mod.createGroupsData === 'function' ? mod : null))
      .catch(() => { groupsModulePromise = null; return null; });
  }
  return groupsModulePromise;
}

// ---------- 渲染（每次现取权威 state、现求值 t()） ----------
// getSnapshot 缺席 → null → 群组区如实「暂不可用」（不伪装未加载）。
function renderMoneyFlows(local, context, getBody, getSnapshot) {
  const body = getBody();
  if (!body) return;
  if (!PERIODS.includes(local.period)) local.period = 'month';
  const t = mfText(langOf());
  const lang = langOf();
  const state = contextState(context);
  const anchor = todayStr();
  const agg = aggregateFlows(state.transactions || [], { period: local.period, anchor, categories: state.categories || [] });
  const snapshot = typeof getSnapshot === 'function' ? getSnapshot() : { status: 'unavailable', groups: [], errors: [] };
  body.innerHTML = `
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      ${periodSelectHtml(local, t, lang, anchor)}
      <span class="small hz-muted" style="margin-left:auto">${esc(t('mm.subtitle'))}</span>
    </div>
    ${mainCardHtml(agg, local, t, lang)}
    ${betweenSectionHtml(snapshot, t)}`;
}

// 从 innerHTML 重建的控件没有真 DOM closest：委托匹配先看 dataset 标记
// （shim/冒烟等价物），真 DOM 走 closest（点在链接内层 span 也命中）。
function markedTarget(target, camelKey, selector) {
  if (target && target.dataset && target.dataset[camelKey] != null) return target;
  return target && typeof target.closest === 'function' ? target.closest(selector) : null;
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  const local = { period: 'month' }; // 纯展示页唯一本地状态：期间选择
  let disposed = false;
  let renderVersion = 0;
  let bodyEl = null;
  const cleanups = [];

  // 群组数据（B 层）：状态签名防循环——load 完成只在快照变化时触发重渲染。
  let groupsData = null;
  let groupsUnavailable = false;
  let groupsToken = 0;
  let lastGroupsSig = '';
  let lastGroupsPeriod = '';
  const getPeriod = () => {
    const range = aggregateFlows([], { period: local.period, anchor: todayStr() });
    return { from: range.from, to: range.to, period: local.period };
  };
  const groupsSnapshot = () => {
    if (groupsData && typeof groupsData.snapshot === 'function') {
      try {
        const snap = groupsData.snapshot();
        // dispose 后 B 恒回 idle：如实落「暂不可用」，不伪装未加载。
        if (disposed && snap && snap.status === 'idle') return { status: 'unavailable', groups: [], errors: [] };
        return snap;
      } catch { return { status: 'error', groups: [], errors: [{ groupId: '', message: 'snapshot failed' }] }; }
    }
    // 桥/模块/取数口缺席 → 如实「暂不可用」（本地模式无群组数据）。
    return groupsUnavailable ? { status: 'unavailable', groups: [], errors: [] } : EMPTY_SNAPSHOT;
  };
  const sigOf = snap => JSON.stringify([snap && snap.status, snap && snap.groups, snap && snap.errors]);
  const rerender = () => {
    if (disposed) return;
    renderVersion += 1;
    renderMoneyFlows(local, context, getBody, groupsSnapshot);
  };
  async function ensureGroupsData() {
    if (disposed) return;
    const token = ++groupsToken;
    lastGroupsPeriod = local.period;
    // 取数口缺席但模块在 → 照常建桥（B 落 no-group-fetch error，如实报错）；
    // 模块缺席且取数口也缺席（纯本地模式）→ 直接如实降级，不反复探测。
    const mod = await loadGroupsModule();
    if (disposed || token !== groupsToken) return;
    if (!mod) {
      groupsUnavailable = true;
      const sig0 = sigOf(groupsSnapshot());
      if (sig0 !== lastGroupsSig) { lastGroupsSig = sig0; rerender(); }
      return;
    }
    if (!groupsData) {
      try {
        groupsData = mod.createGroupsData({
          groupFetch: context && context.groupFetch,
          getPeriod,
          getCurrentUserId: () => currentUserIdOf(context),
        });
      } catch { groupsData = null; }
      if (!groupsData || typeof groupsData.load !== 'function' || typeof groupsData.snapshot !== 'function') {
        // 桥构造失败/契约不符：如实降级，不抛不假数据。
        groupsData = null;
        groupsUnavailable = true;
        const sig1 = sigOf(groupsSnapshot());
        if (sig1 !== lastGroupsSig) { lastGroupsSig = sig1; rerender(); }
        return;
      }
    }
    // 期间变化/重试一律 invalidate（B 契约：终态重试须先 invalidate；
    // 同期间幂等由 B 的 load 短路保证，不会重复 fetch）。
    groupsData.invalidate();
    try {
      const result = groupsData.load();
      if (result && typeof result.then === 'function') await result;
    } catch { /* B 内部落 error 快照；页面经 snapshot 如实呈现 */ }
    if (disposed || token !== groupsToken) return;
    const sig = sigOf(groupsSnapshot());
    if (sig !== lastGroupsSig) { lastGroupsSig = sig; rerender(); }
  }

  function resolveBody(root) {
    return (root && root.querySelector('[data-money-flows-body]'))
      || (root && root.querySelector('#moneyFlowsBody'))
      || $('#moneyFlowsBody')
      || null;
  }
  const getBody = () => bodyEl;

  function mount(root) {
    if (disposed) return [];
    let body = resolveBody(root);
    if (!body && root && typeof root.appendChild === 'function' && typeof document !== 'undefined' && document.createElement) {
      body = document.createElement('div');
      body.className = 'qz-viewbody';
      body.id = 'moneyFlowsBody';
      body.setAttribute('data-money-flows-body', '');
      root.appendChild(body);
    }
    if (!body) return []; // 连 root 都无：静默不渲染（budgets 惯例）
    bodyEl = body;
    const onChange = event => {
      if (disposed) return;
      const target = event.target;
      if (target && target.id === 'moneyFlowsPeriod') {
        const value = target.value;
        if (PERIODS.includes(value)) {
          local.period = value;
          rerender(); // 期间 change：先重渲染（loading/新期间），再取数
          ensureGroupsData();
        } else target.value = local.period;
      }
    };
    const onClick = event => {
      if (disposed) return;
      const target = event.target;
      if (!target) return;
      const retry = markedTarget(target, 'moneyFlowsGroupsRetry', '[data-money-flows-groups-retry]');
      if (retry) { ensureGroupsData(); return; }
      // Scout 链接：context.navigate 优先（budgets/wallet 惯例）；桥缺席
      // 时不拦截，让真实 <a href="#/budgets"> 走 router hashchange 兜底。
      const link = markedTarget(target, 'moneyFlowsScoutNav', '[data-money-flows-scout-nav]');
      if (link && context && typeof context.navigate === 'function') {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        context.navigate({ view: 'budgets', params: {} });
      }
    };
    body.addEventListener('change', onChange);
    body.addEventListener('click', onClick);
    const cleanup = () => {
      body.removeEventListener('change', onChange);
      body.removeEventListener('click', onClick);
    };
    cleanups.push(cleanup);
    return [cleanup];
  }

  function render(params) {
    const version = ++renderVersion;
    if (disposed || version !== renderVersion) return;
    renderMoneyFlows(local, context, getBody, groupsSnapshot);
    // 期间变了（外部改 local）或首次挂载 → 作废群组缓存重取；防循环：
    // ensureGroupsData 内部只在快照签名变化时才 rerender。
    if (!disposed && ((!groupsData && !groupsUnavailable) || lastGroupsPeriod !== local.period)) ensureGroupsData();
  }

  function unmount() {
    disposed = true;
    groupsToken += 1; // 在途取数即刻作废（B 内部另有守卫，双保险）
    bodyEl = null;
    if (groupsData && typeof groupsData.dispose === 'function') { try { groupsData.dispose(); } catch { /* 清理失败不阻断 */ } }
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() { return false; } // 纯展示，无草稿

  return {
    id: 'money-flows', mount, render, unmount, hasDraft, local,
    renderMoneyFlows: () => {
      if (disposed) return;
      renderVersion += 1;
      renderMoneyFlows(local, context, getBody, groupsSnapshot);
    },
  };
}