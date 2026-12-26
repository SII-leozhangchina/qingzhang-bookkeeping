// =========================================================
// pages/reports/ — Reports 月报页（My money 月度汇总）
//
// 静态壳（页头 data-i18n mm.reports.title/subtitle）由导航批次建在
// dist/app.html 的 reportsView；本文件 render 只填 #reportsBody（与
// budgets 页完全同模式）。全部文案经 t(key) 每次 render 重新求值
// （settings 切语言 → controller.renderCurrent → render 重建），模板
// 零硬编码中英文 UI 字符串（用户数据——分类名/群组名——原样展示）。
//
// 统计口径（纯逻辑核心 dist/report-stats.js，头注含引用依据）：
//  - 行集经 L.filter 按期间/币种过滤后剔除 transfer/balance 两腿；
//    L.summary 同口径（退款=income 计入 Money in，不净额冲抵；普通收入
//    =Money in−退款，页面单列，不双记；待核对 confirmed:false 照常计入，
//    scope 注脚说明）。分类分组在本页按具体分类名重算（单层，忽略旧父级）。
//  - 多币种：按原币种分组、绝不折算；主币种=当期收支行首个币种
//    （home 页同款），多币种时出币种切换 select 与「分开统计」注脚。
//  - KPI 环比：月 vs 上月；YTD vs 去年同期；上一整年 vs 再上一年。
//    零收入储蓄率 null → 占位文案（绝不 NaN/Infinity）。
//  - 环图：具体分类前 5 名 --chart-1..5，其余归并「其他」--mist；
//    无支出不画假环（空态文案）。bars：以期间结束月为锚最近 6 个月，
//    空月补零，高度按 6 个月收/支最大值归一。
//
// 分享（dist/report-share.js 白名单投影 + 校验，服务端另行实现）：
//  - 连接账号后可创建、列出和撤销链接。POST/GET/DELETE /api/report-shares 同源 fetch，
//    鉴权头经 window.QingZhangHzAppLegacyAuthHeaders（bootstrap 装配）；
//    拿不到 headers 时如实报错，绝不虚构线上域名/假链接。
//  - URL = location.origin + '/r/' + token（当前服务地址）；到期时间
//    展示服务端权威 expiresAt；撤销后可随时确认状态。
//
// 共同开销（本人份额）：context.groupFetch('/api/groups') 拿 myGroups
// （列表不带 expenses），逐组补拉 /api/groups/:id 详情，经
// QingZhangReportStats.mySharedSpend 只计本人 userId 份额、按期间过滤；
// 各群组按自身币种分列。异步取数用 renderVersion/isStale 防串页
// （app/page.js 协议；budgets/together 页同款）。数据缺席如实空态。
//
// Scout：Reports 不再读取或展示 ledger.scout.entries/quota/手记用量
// （历史手记数据绝不影响本页金额与匿名分享载荷）。仅保留只读导航入口
// 「查看预算中的 Scout 建议」→ #/budgets（真实 <a> 哈希路由，accounts 页
// href="#/review" 同款）；该入口不参与任何统计计算。
//
// 导出：汇总 CSV 页面内自实现（BOM/转义与 compat-legacy downloadCSV
// 同款写法，但不改 compat-legacy）；交易明细经 actions bridge 上的
// QingZhangHzAppLegacyActions.exportCSV(rows, filename)（compat-legacy
// 装配的真实导出函数；QingZhangHzAppPages 页面桥只装配了
// exportFilteredCsv，没有 exportCSV）。纯转账月（无收支行）也可导出
// 明细——明细口径含转账/待核对，与账本导出一致。
//
// §7 零相对依赖：除本页 local.js 外不 import 兄弟模块；依赖经
// window.QingZhang* 与 context（协议见 app/page.js）。
// =========================================================

import { createLocal } from './local.js';

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
const T = () => host().QingZhangI18n;
const t = (key, params) => T().t(key, params);
const localeOf = () => (typeof T().localeOf === 'function' ? T().localeOf() : 'zh-CN');
const $ = (selector, scope) => (scope || (typeof document === 'undefined' ? null : document)).querySelector(selector);
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
const MINUS = '\u2212'; // 真减号（与 insights/wallet 页同约定）
// Reports 展示投影：所有币种统一 cents/100（统计分值 = 账本原币主单位
// × 100 的整数分，除数不按币种指数缩放）；展示精度 JPY/IDR 0 位小数
// （千分位分组保留，「JPY 84」「IDR 1,275」），其余币种 2 位小数
// （「CODE 1,234.56」）——与匿名分享页服务端 report-shares formatCents
// 完全同规则。不走 coffer-local-core 的 money（那是录入域展示）——
// 屏幕与分享页金额必须完全一致。整数分 + 字符串拼接，不引入浮点误差。
function money(cents, currency) {
  const code = /^[A-Z]{3}$/.test(currency) ? currency : 'CNY';
  const absolute = Math.abs(cents);
  const grouped = String(Math.floor(absolute / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = code === 'JPY' || code === 'IDR' ? '' : `.${String(absolute % 100).padStart(2, '0')}`;
  return `${code} ${grouped}${fraction}`;
}
function bridge() { return host().QingZhangHzAppPages || {}; }
// 交易明细 CSV 的真实导出函数在 actions bridge（compat-legacy 装配的
// QingZhangHzAppLegacyActions.exportCSV，compat-legacy.js:5206）上。
// 核查：actions-legacy 的页面桥 bridgeKeys 只装配 exportFilteredCsv，
// 没有 exportCSV 键——任务契约写的 QingZhangHzAppPages.exportCSV 在
// 当前装配中不存在；绝不调用页面桥同名键（那不是账本明细导出通道）。
function exportBridgeFn() {
  const actions = host().QingZhangHzAppLegacyActions;
  return actions && typeof actions.exportCSV === 'function' ? actions.exportCSV : null;
}
function statsApi() { return host().QingZhangReportStats || null; }
function shareApi() { return host().QingZhangReportShare || null; }
function storeOf(context) {
  if (context && context.store) return context.store;
  const holder = host().QingZhangHzAppRouter;
  return (holder && holder.store) || null;
}
function contextState(context) {
  // store 权威优先（budgets 页同款）；HzUI 钩子兜底（vm/冒烟）。
  const store = storeOf(context);
  if (store && typeof store.getState === 'function') return store.getState();
  const h = host().QingZhangHzUI;
  return (h && typeof h.getState === 'function' ? h.getState() : { transactions: [], accounts: [], categories: [] }) || { transactions: [], accounts: [], categories: [] };
}
function supportsServerFeatures(context) {
  const store = storeOf(context);
  const flags = store?.getSyncFlags?.();
  return Boolean(flags?.localDevMode || flags?.syncMode === 'cloud');
}
function currentUserIdOf(context) {
  const store = storeOf(context);
  try { return (store && store.getSyncFlags().currentUserId) || null; } catch { return null; }
}
function toast(message) { const b = bridge(); if (b.toast) b.toast(message); }
function option(value, label, chosen) { return `<option value="${esc(value)}"${value === chosen ? ' selected' : ''}>${esc(label)}</option>`; }

// ---------- 期间标签（全部经 i18n/locale，每次 render 求值） ----------
function monthLabel(monthKey) {
  const d = new Date(monthKey + '-01T12:00:00');
  return d.toLocaleDateString(localeOf(), { year: 'numeric', month: 'long' });
}
function monthShortLabel(monthKey) {
  const d = new Date(monthKey + '-01T12:00:00');
  return d.toLocaleDateString(localeOf(), { month: 'short' });
}
function periodLabel(period) {
  if (period.kind === 'month') return monthLabel(period.key);
  if (period.kind === 'ytd') return t('mm.reports.period.ytd', { year: period.key });
  return period.key;
}
function prevLabel(kind) {
  return t(kind === 'ytd' ? 'mm.reports.prev.ytd' : kind === 'year' ? 'mm.reports.prev.year' : 'mm.reports.prev.month');
}
function periodValue(period) { return `${period.kind}:${period.key}`; }
function parsePeriodValue(value) {
  const text = String(value || '');
  const at = text.indexOf(':');
  if (at < 0) return null;
  const kind = text.slice(0, at), key = text.slice(at + 1);
  if (!['month', 'ytd', 'year'].includes(kind)) return null;
  return { kind, key };
}

// ---------- 期间统计（单一入口；核心缺席 → null 如实降级） ----------
// 单层分类：核心 report-stats 已按具体分类分组（'parent' 是兼容别名），
// 这里再按具体分类名显式重算一遍，保证任何旧父级都不成为合并键。
// 退款单列：Money in（incomeCents）含退款，普通收入 = Money in − 退款
//（核心 totalsOf 已透出 refundCents/refundCount/ordinaryIncomeCents，
// 页面读取端同口径派生 regularIncomeCents/byCurrency 拆分），不双记；
// 净流量 = Money in − 支出，退款绝不净额冲抵支出。
function categoryGroupsOf(stats, transactions, range, currency, categories) {
  const L = host().QingZhangLedger;
  const scoped = stats.flowRows(transactions, range, currency, categories).filter(t => L.flowOf(t) === 'expense');
  return L.group(scoped, 'category', 'expense', categories || [])
    .map(g => ({ name: g.name, amountCents: L.cents(g.amount), count: g.count }));
}
function refundTotalsOf(stats, transactions, range, currency, categories) {
  const L = host().QingZhangLedger;
  const rows = stats.flowRows(transactions, range, currency, categories)
    .filter(t => L.flowOf(t) === 'income' && t.category === '退款');
  return { refundCents: rows.reduce((sum, t) => sum + L.cents(t.amount), 0), refundCount: rows.length };
}
function singleTierReport(stats, base, transactions, categories) {
  const groups = categoryGroupsOf(stats, transactions, base.period, base.currency, categories);
  const prevGroups = categoryGroupsOf(stats, transactions, base.period.prev, base.currency, categories);
  const refund = refundTotalsOf(stats, transactions, base.period, base.currency, categories);
  const prevRefund = refundTotalsOf(stats, transactions, base.period.prev, base.currency, categories);
  const byCurrency = base.byCurrency.map(entry => {
    const r = refundTotalsOf(stats, transactions, base.period, entry.currency, categories);
    return { ...entry, ...r, regularIncomeCents: entry.incomeCents - r.refundCents };
  });
  return {
    ...base,
    ...refund,
    regularIncomeCents: base.current.incomeCents - refund.refundCents,
    previousRefundCents: prevRefund.refundCents,
    byCurrency,
    groups,
    donut: stats.donutSlices(groups),
    categoryRows: stats.categoryComparison(groups, prevGroups),
    biggest: stats.biggestCost(groups, base.current.expenseCents),
  };
}
function reportOf(local, context) {
  const stats = statsApi();
  if (!stats || typeof stats.report !== 'function') return null;
  const state = contextState(context);
  try {
    const base = stats.report(state.transactions, state.categories, local.period, new Date(), local.currency || undefined);
    return singleTierReport(stats, base, state.transactions, state.categories);
  } catch { return null; }
}
// 当期交易明细行（L.filter 期间过滤，含转账/待核对——与账本导出同
// 口径；汇总统计才剔除 transfer/balance）。纯转账月也有行。
function periodEntryRows(report, context) {
  const L = host().QingZhangLedger;
  if (!report || !L || typeof L.filter !== 'function') return [];
  const state = contextState(context);
  return L.filter(state.transactions, { from: report.period.from, to: report.period.to }, state.categories);
}

// ---------- 动作行：期间 select + Share + Export ----------
function actionsRowHtml(local, context, report) {
  const stats = statsApi();
  const sharingAvailable = supportsServerFeatures(context);
  let options = '';
  if (report) {
    const chosen = periodValue(report.period);
    const months = report.period.kind === 'month' && !report.period.months.includes(report.period.key)
      ? [report.period.key, ...report.period.months] : report.period.months;
    const monthOptions = months.map(m => option(`month:${m}`, monthLabel(m), chosen));
    const year = Number(report.period.today.slice(0, 4));
    monthOptions.push(option(`ytd:${year}`, t('mm.reports.period.ytd', { year }), chosen));
    monthOptions.push(option(`year:${year - 1}`, String(year - 1), chosen));
    options = monthOptions.join('');
  }
  const shareDisabled = !sharingAvailable || !stats || !shareApi();
  const shareTitle = !sharingAvailable ? t('mm.reports.sharepanel.nonlocal') : '';
  return `<div class="hz-pagehead__actions" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
    <select class="hz-select" id="reportsPeriod" style="width:auto;min-height:44px" aria-label="${esc(t('mm.reports.period.label'))}" ${stats ? '' : 'disabled'}>${options}</select>
    <button class="hz-btn hz-btn--secondary" type="button" id="reportsShareBtn" ${shareDisabled ? 'disabled' : ''} aria-expanded="${local.shareOpen}"${shareTitle ? ` title="${esc(shareTitle)}"` : ''}><span class="hz-i hz-i--share-2" aria-hidden="true"></span>${esc(t('mm.reports.share'))}</button>
    <button class="hz-btn hz-btn--secondary" type="button" id="reportsExportBtn" ${stats ? '' : 'disabled'} aria-expanded="${local.exportOpen}"><span class="hz-i hz-i--download" aria-hidden="true"></span>${esc(t('mm.reports.export'))}</button>
    ${!sharingAvailable ? `<span class="small hz-muted">${esc(t('mm.reports.sharepanel.nonlocal'))}</span>` : ''}
  </div>`;
}

// ---------- 导出入口（真实导出，两个通道） ----------
function exportPanelHtml(local, report, context) {
  if (!local.exportOpen) return '';
  // 汇总 CSV 是收支口径（无收支行 → 禁用）；明细 CSV 口径与账本导出
  // 一致（含转账/待核对）——纯转账月（report.empty 但当期有交易行）
  // 仍可导出明细，不被「无收支数据」误禁。
  const hasRows = Boolean(report && !report.empty);
  const periodRows = periodEntryRows(report, context);
  const hasEntries = periodRows.length > 0;
  const entriesReady = Boolean(exportBridgeFn());
  return `<section class="hz-card hz-pop-in" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center" aria-label="${esc(t('mm.reports.export'))}">
    <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" id="reportsExportSummary" ${hasRows ? '' : 'disabled'}>${esc(t('mm.reports.export.summary'))}</button>
    <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="reportsExportEntries" ${hasEntries && entriesReady ? '' : 'disabled'}>${esc(t('mm.reports.export.entries'))}</button>
    ${!hasRows && !hasEntries ? `<span class="small hz-muted">${esc(t('mm.reports.export.empty'))}</span>` : ''}
    ${hasEntries && !entriesReady ? `<span class="small hz-muted">${esc(t('mm.reports.export.unavailable'))}</span>` : ''}
  </section>`;
}

// ---------- 分享面板（hz-consent，设计稿 29-40 行结构） ----------
function shareStatusText(status) {
  return t(status === 'active' ? 'mm.reports.sharepanel.status.active'
    : status === 'expired' ? 'mm.reports.sharepanel.status.expired'
    : status === 'revoked' ? 'mm.reports.sharepanel.status.revoked'
    : 'mm.reports.sharepanel.status.unknown');
}
function expiryText(value) {
  // 契约到期时间是 ISO 串；兼容数字毫秒/秒时间戳（经 shareApi.expiryMillis
  // 归一）；核心缺席时回落 Date.parse（ISO 仍可展示）。
  const share = shareApi();
  const at = share && typeof share.expiryMillis === 'function' ? share.expiryMillis(value) : Date.parse(String(value || ''));
  if (!Number.isFinite(at)) return String(value ?? '');
  return new Date(at).toLocaleString(localeOf(), { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function sharePanelHtml(local, context, report) {
  if (!local.shareOpen || !supportsServerFeatures(context)) return '';
  const share = shareApi();
  const label = report ? periodLabel(report.period) : '';
  const created = local.created;
  const createdStatus = created && share ? share.shareStatus(created, new Date()) : 'unknown';
  const linkedHtml = created ? `<div class="hz-address hz-pop-in" data-report-link="${esc(created.token)}">
      <span style="flex:1;word-break:break-all">${esc(created.url)}</span>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="reportsCopyLink"><span class="hz-i hz-i--copy" aria-hidden="true"></span>${esc(t('mm.reports.sharepanel.copy'))}</button>
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      <span class="small hz-muted">${esc(t('mm.reports.sharepanel.expires', { time: expiryText(created.expiresAt) }))}</span>
      <span class="hz-status hz-status--${createdStatus === 'active' ? 'ok' : 'neutral'}">${esc(shareStatusText(createdStatus))}</span>
      ${createdStatus === 'active' ? `<button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" id="reportsRevokeLink" ${local.revoking ? 'disabled' : ''}>${esc(local.revoking === created.token ? t('mm.reports.sharepanel.revoking') : t('mm.reports.sharepanel.revoke'))}</button>` : ''}
    </div>` : '';
  const sharesHtml = Array.isArray(local.shares) && local.shares.length ? `<div style="display:flex;flex-direction:column;gap:6px">
      <span class="label">${esc(t('mm.reports.sharepanel.list'))}</span>
      ${local.shares.map(item => {
        const status = share ? share.shareStatus(item, new Date()) : 'unknown';
        return `<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center" data-report-share="${esc(item.token)}">
          <span class="small" style="flex:1;word-break:break-all">${esc((host().location?.origin || '') + '/r/' + item.token)} · ${esc(item.period ? periodLabel(item.period) : '')}</span>
          <span class="small hz-muted">${esc(t('mm.reports.sharepanel.expires', { time: expiryText(item.expiresAt) }))}</span>
          <span class="hz-status hz-status--${status === 'active' ? 'ok' : 'neutral'}">${esc(shareStatusText(status))}</span>
          ${status === 'active' ? `<button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-report-revoke="${esc(item.token)}" ${local.revoking ? 'disabled' : ''}>${esc(local.revoking === item.token ? t('mm.reports.sharepanel.revoking') : t('mm.reports.sharepanel.revoke'))}</button>` : ''}
        </div>`;
      }).join('')}
    </div>` : '';
  return `<section class="hz-consent hz-pop-in" aria-label="${esc(t('mm.reports.sharepanel.title', { period: label }))}">
    <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start"><span class="title-sm">${esc(t('mm.reports.sharepanel.title', { period: label }))}</span><button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" id="reportsShareClose" aria-label="${esc(t('common.close'))}"><span class="hz-i hz-i--x" aria-hidden="true"></span></button></div>
    <div class="hz-consent__cols">
      <div class="hz-consent__col hz-consent__col--share"><span class="label">${esc(t('mm.reports.sharepanel.shows'))}</span><span class="hz-consent__item"><span class="hz-i hz-i--check" aria-hidden="true"></span>${esc(t('mm.reports.sharepanel.shows.totals'))}</span>${local.withCategories ? `<span class="hz-consent__item"><span class="hz-i hz-i--check" aria-hidden="true"></span>${esc(t('mm.reports.sharepanel.shows.categories'))}</span>` : ''}</div>
      <div class="hz-consent__col hz-consent__col--keep"><span class="label">${esc(t('mm.reports.sharepanel.never'))}</span><span class="hz-consent__item"><span class="hz-i hz-i--lock" aria-hidden="true"></span>${esc(t('mm.reports.sharepanel.never.entries'))}</span><span class="hz-consent__item"><span class="hz-i hz-i--lock" aria-hidden="true"></span>${esc(t('mm.reports.sharepanel.never.accounts'))}</span></div>
    </div>
    <label class="hz-switchrow" style="min-height:44px"><span class="label">${esc(t('mm.reports.sharepanel.withcats'))}</span><input class="hz-switch" type="checkbox" id="reportsWithCats" ${local.withCategories ? 'checked' : ''} ${local.creating ? 'disabled' : ''}></label>
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center"><button class="hz-btn hz-btn--primary" type="button" id="reportsCreateLink" ${local.creating || !report || report.empty ? 'disabled' : ''}>${esc(local.creating ? t('mm.reports.sharepanel.creating') : t('mm.reports.sharepanel.create'))}</button><span class="small hz-muted">${esc(t(storeOf(context)?.getSyncFlags?.().syncMode === 'cloud' ? 'mm.reports.sharepanel.publicnote' : 'mm.reports.sharepanel.localnote'))}</span></div>
    <p class="qz-formerror" id="reportsShareError" role="alert" style="margin:0" ${local.shareError ? '' : 'hidden'}>${esc(local.shareError || '')}</p>
    ${linkedHtml}
    ${sharesHtml}
  </section>`;
}

// ---------- KPI 四卡 ----------
function deltaFootHtml(deltaCents, currency, prevKind, goodWhenDown) {
  // 支出减少 / 收入·结余增加 → --inflow；反之 --danger；持平中性。
  if (deltaCents === 0) return `<span class="hz-kpi__foot">${esc(t('mm.reports.delta.same', { period: prevLabel(prevKind) }))}</span>`;
  const down = deltaCents < 0;
  const good = goodWhenDown ? down : !down;
  const text = t(down ? 'mm.reports.delta.less' : 'mm.reports.delta.more', { amount: money(Math.abs(deltaCents), currency), period: prevLabel(prevKind) });
  const icon = down ? 'trending-down' : 'trending-up';
  return `<span class="hz-kpi__foot"${good ? ' style="color:var(--inflow)"' : ' style="color:var(--danger)"'}><span class="hz-i hz-i--${icon} hz-i--sm" aria-hidden="true"></span>${esc(text)}</span>`;
}
function kpisHtml(report) {
  const { current, delta, biggest, currency, period, empty } = report;
  if (empty) {
    // 空期不显示 ¥0 假数据：四卡统一占位（金额位 '—'）。
    const card = (icon, label) => `<div class="hz-kpi"><span class="hz-kpi__label"><span class="hz-i hz-i--${icon}" aria-hidden="true"></span>${esc(label)}</span><span class="hz-kpi__value">—</span><span class="hz-kpi__foot">${esc(t('mm.reports.empty.period'))}</span></div>`;
    return `<div class="hz-kpis">${card('arrow-down-left', t('mm.reports.kpi.in'))}${card('arrow-up-right', t('mm.reports.kpi.out'))}${card('piggy-bank', t('mm.reports.kpi.left'))}${card('chart-pie', t('mm.reports.kpi.biggest'))}</div>`;
  }
  const rateFoot = current.savingsRate === null
    ? `<span class="hz-kpi__foot">${esc(t('mm.reports.kpi.rate.none'))}</span>`
    : `<span class="hz-kpi__foot">${esc(t('mm.reports.kpi.rate', { p: current.savingsRate }))}</span>`;
  const biggestHtml = biggest
    ? `<span class="hz-kpi__value" style="font-size:clamp(18px,2vw,24px)">${esc(biggest.name)}</span><span class="hz-kpi__foot">${esc(t('mm.reports.kpi.biggest.pct', { p: biggest.percent }))}</span>`
    : `<span class="hz-kpi__value">—</span><span class="hz-kpi__foot">${esc(t('mm.reports.kpi.biggest.empty'))}</span>`;
  // Money in 与普通收入区分：有退款时单列一行「其中：普通收入 X · 退款 Y」。
  // 金额不重复渲染（Money in 合计已在 KPI 卡），只列拆分项——普通收入 =
  // Money in − 退款（不双记）。无退款时保持原 KPI 形状（不多渲染金额行）。
  const refundNote = report.refundCount
    ? `<p class="small hz-muted" style="margin:0" data-report-refund-split>${esc(t('mm.reports.refund.note', { regular: money(report.regularIncomeCents, currency), refund: money(report.refundCents, currency) }))}</p>`
    : '';
  return `<div class="hz-kpis">
    <div class="hz-kpi"><span class="hz-kpi__label"><span class="hz-i hz-i--arrow-down-left" aria-hidden="true"></span>${esc(t('mm.reports.kpi.in'))}</span><span class="hz-kpi__value">${money(current.incomeCents, currency)}</span>${deltaFootHtml(delta.incomeCents, currency, period.kind, false)}</div>
    <div class="hz-kpi"><span class="hz-kpi__label"><span class="hz-i hz-i--arrow-up-right" aria-hidden="true"></span>${esc(t('mm.reports.kpi.out'))}</span><span class="hz-kpi__value">${money(current.expenseCents, currency)}</span>${deltaFootHtml(delta.expenseCents, currency, period.kind, true)}</div>
    <div class="hz-kpi"><span class="hz-kpi__label"><span class="hz-i hz-i--piggy-bank" aria-hidden="true"></span>${esc(t('mm.reports.kpi.left'))}</span><span class="hz-kpi__value"${current.netCents >= 0 ? ' style="color:var(--inflow)"' : ' style="color:var(--danger)"'}>${current.netCents < 0 ? MINUS : ''}${money(Math.abs(current.netCents), currency)}</span>${rateFoot}${deltaFootHtml(delta.netCents, currency, period.kind, false)}</div>
    <div class="hz-kpi"><span class="hz-kpi__label"><span class="hz-i hz-i--chart-pie" aria-hidden="true"></span>${esc(t('mm.reports.kpi.biggest'))}</span>${biggestHtml}</div>
  </div>${refundNote}`;
}

// ---------- Where it went：环图 + 分类环比表 ----------
function sliceName(slice) { return slice.isOther ? t('mm.reports.where.other') : slice.name; }
function donutHtml(report) {
  const { donut, currency } = report;
  if (!donut.slices.length) return `<p class="small hz-muted" style="margin:0">${esc(t('mm.reports.where.empty'))}</p>`;
  // conic-gradient 累计分片（0 → p1 → p2 …100%）；role=img + aria 列出占比。
  let cursor = 0;
  const stops = donut.slices.map(slice => {
    const from = cursor;
    cursor = Math.min(100, cursor + slice.percent);
    return `var(${slice.colorVar}) ${from}% ${cursor}%`;
  });
  if (cursor < 100) stops.push(`var(--mist) ${cursor}% 100%`);
  const aria = donut.slices.map(slice => `${sliceName(slice)} ${slice.percent}%`).join(', ');
  return `<div style="position:relative;display:grid;place-items:center">
    <div class="hz-donut" style="width:180px;background:conic-gradient(${stops.join(',')})" role="img" aria-label="${esc(aria)}"></div>
    <span style="position:absolute;display:flex;flex-direction:column;align-items:center"><span class="small hz-muted">${esc(t('mm.reports.where.spent'))}</span><span class="figure">${money(donut.totalCents, currency)}</span></span>
  </div>`;
}
function changeCellHtml(row) {
  if (row.isNew) return `<td class="is-num"><span class="hz-status hz-status--pending">${esc(t('mm.reports.table.new'))}</span></td>`;
  if (row.changePercent === null) return '<td class="is-num hz-muted">—</td>';
  const p = row.changePercent;
  if (p === 0) return '<td class="is-num hz-muted">0%</td>';
  const up = p > 0;
  return `<td class="is-num" style="color:var(${up ? '--danger' : '--inflow'})">${up ? '+' : MINUS}${Math.abs(p)}%</td>`;
}
function categoryTableHtml(report) {
  const { categoryRows, groups, currency } = report;
  if (!groups.length) return '';
  const colorOf = new Map(report.donut.slices.filter(s => !s.isOther).map(s => [s.name, s.colorVar]));
  const rows = categoryRows.map(row => {
    const color = colorOf.get(row.name) || '--mist';
    return `<tr data-report-category="${esc(row.name)}">
      <td><span style="display:inline-flex;align-items:center;gap:8px"><i style="width:10px;height:10px;border-radius:3px;background:var(${color})"></i>${esc(row.name)}</span></td>
      <td class="is-num">${money(row.currentCents, currency)}</td>
      <td class="is-num hz-hide-phone">${money(row.previousCents, currency)}</td>
      ${changeCellHtml(row)}
    </tr>`;
  }).join('');
  return `<div class="hz-tablewrap" style="flex:1;min-width:min(320px,100%);border:0">
    <table class="hz-table" style="min-width:0">
      <thead><tr><th>${esc(t('mm.reports.table.category'))}</th><th class="is-num">${esc(t('mm.reports.table.current'))}</th><th class="is-num hz-hide-phone">${esc(t('mm.reports.table.previous'))}</th><th class="is-num">${esc(t('mm.reports.table.change'))}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}
function whereCardHtml(report) {
  return `<section class="hz-card" style="display:flex;flex-direction:column;gap:18px" aria-label="${esc(t('mm.reports.where.title'))}">
    <h2 class="heading" style="margin:0">${esc(t('mm.reports.where.title'))}</h2>
    <div style="display:flex;gap:28px;align-items:center;flex-wrap:wrap">
      ${donutHtml(report)}
      ${categoryTableHtml(report)}
    </div>
  </section>`;
}

// ---------- Last 6 months：双柱 + 真实数据注脚 ----------
function monthsCardHtml(report) {
  const { months, currency } = report;
  const maxCents = Math.max(0, ...months.map(m => Math.max(m.incomeCents, m.expenseCents)));
  const hasData = months.some(m => m.count > 0);
  let inner;
  if (!hasData || maxCents <= 0) {
    inner = `<p class="small hz-muted" style="margin:0">${esc(t('mm.reports.months.empty'))}</p>`;
  } else {
    const height = cents => Math.max(cents > 0 ? 2 : 0, Math.round(cents * 100 / maxCents));
    const cols = months.map(m => `<div class="hz-bars__col"><div class="hz-bars__pair"><span class="hz-bars__bar" style="height:${height(m.incomeCents)}%" title="${esc(monthLabel(m.month))} ${money(m.incomeCents, currency)}"></span><span class="hz-bars__bar hz-bars__bar--out" style="height:${height(m.expenseCents)}%" title="${esc(monthLabel(m.month))} ${money(m.expenseCents, currency)}"></span></div><span class="hz-bars__label">${esc(monthShortLabel(m.month))}</span></div>`).join('');
    const aria = months.map(m => `${monthLabel(m.month)}: ${t('mm.reports.kpi.in')} ${money(m.incomeCents, currency)}, ${t('mm.reports.kpi.out')} ${money(m.expenseCents, currency)}`).join('; ');
    const peak = months.reduce((best, m) => (m.expenseCents > (best ? best.expenseCents : 0) ? m : best), null);
    const note = peak && peak.expenseCents > 0
      ? t('mm.reports.months.note', { month: monthLabel(peak.month), amount: money(peak.expenseCents, currency) })
      : t('mm.reports.months.none');
    inner = `<div class="hz-bars" role="img" aria-label="${esc(aria)}">${cols}</div>
      <div class="hz-legend"><span><i></i>${esc(t('mm.reports.kpi.in'))}</span><span><i style="background:var(--chart-2)"></i>${esc(t('mm.reports.kpi.out'))}</span></div>
      <p class="small hz-muted" style="margin:0">${esc(note)}</p>`;
  }
  return `<section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-label="${esc(t('mm.reports.months.title'))}">
    <h2 class="heading" style="margin:0">${esc(t('mm.reports.months.title'))}</h2>
    ${inner}
  </section>`;
}

// ---------- 底部卡：共同开销本人份额 + Scout 建议只读入口 ----------
function sharedCardHtml(local, context, report) {
  const label = report ? periodLabel(report.period) : '';
  const title = t('mm.reports.shared.title', { period: label });
  // Scout 子项：只读导航入口（真实 <a href="#/budgets">，router hashchange
  // 接管），不读 ledger.scout、不展示 quota/手记用量、不参与任何统计。
  const scoutHtml = `<div class="hz-card hz-card--sunken" style="padding:16px;display:flex;flex-direction:column;gap:8px;align-items:flex-start" data-report-scout-link>
    <a class="hz-btn hz-btn--secondary hz-btn--sm" href="#/budgets"><span class="hz-i hz-i--compass hz-i--sm" aria-hidden="true"></span>${esc(t('mm.reports.scout.link'))}</a>
    <span class="small hz-muted">${esc(t('mm.reports.scout.linknote'))}</span>
  </div>`;
  // 共同开销子项：离线 / 无 groupFetch → 如实降级；取数失败 →
  // 行内报错；无群组或本期无本人份额 → 空态（绝不示例数据）。
  let sharedHtml;
  const groupFetch = context && context.groupFetch;
  if (!supportsServerFeatures(context) || typeof groupFetch !== 'function') {
    sharedHtml = `<div class="hz-card hz-card--sunken" style="padding:16px;display:flex;flex-direction:column;gap:4px"><span class="label">${esc(t('nav.together'))}</span><span class="small hz-muted">${esc(t('mm.reports.shared.unavailable'))}</span></div>`;
  } else if (local.groups.status === 'loading' || local.groups.status === 'idle') {
    sharedHtml = `<div class="hz-card hz-card--sunken" style="padding:16px;display:flex;flex-direction:column;gap:4px"><span class="small hz-muted">${esc(t('mm.reports.shared.loading'))}</span></div>`;
  } else if (local.groups.status === 'error') {
    sharedHtml = `<div class="hz-card hz-card--sunken" style="padding:16px;display:flex;flex-direction:column;gap:4px"><span class="qz-formerror" role="alert" style="margin:0">${esc(t('mm.reports.shared.error', { message: local.groups.error }))}</span></div>`;
  } else if (!local.groups.list.length) {
    sharedHtml = `<div class="hz-card hz-card--sunken" style="padding:16px;display:flex;flex-direction:column;gap:4px"><span class="small hz-muted">${esc(t('mm.reports.shared.empty'))}</span></div>`;
  } else {
    sharedHtml = local.groups.list.map(g => `<div class="hz-card hz-card--sunken" style="padding:16px;display:flex;flex-direction:column;gap:4px" data-report-group="${esc(g.id)}">
      <span class="label">${esc(g.name)}</span>
      <span class="figure-lg">${money(g.cents, g.currency)}</span>
      <span class="small hz-muted">${esc(t('mm.reports.shared.count', { n: g.count }))}${g.lastDate ? ` · ${esc(t('mm.reports.shared.paidon', { date: g.lastDate }))}` : ''}</span>
    </div>`).join('');
  }
  return `<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-label="${esc(title)}">
    <h2 class="heading" style="margin:0">${esc(title)}</h2>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:12px">
      ${sharedHtml}
      ${scoutHtml}
    </div>
  </section>`;
}

// ---------- 币种切换 + scope 注脚 ----------
function currencyRowHtml(local, report) {
  if (!report || report.currencies.length <= 1) return '';
  const options = report.currencies.map(c => option(c, c, report.currency)).join('');
  return `<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
    <label class="qz-field" style="flex-direction:row;align-items:center;gap:8px"><span class="qz-label">${esc(t('mm.reports.currency.label'))}</span><select class="hz-select" id="reportsCurrency" style="width:auto">${options}</select></label>
    <span class="small hz-muted">${esc(t('mm.reports.currency.note'))}</span>
  </div>`;
}

// ---------- 渲染 ----------
function renderReports(local, context) {
  const body = $('#reportsBody');
  if (!body) return;
  const stats = statsApi();
  if (!stats) {
    body.innerHTML = `${actionsRowHtml(local, context, null)}<p class="qz-formerror" role="alert">${esc(t('mm.reports.unavailable'))}</p>`;
    return;
  }
  const report = reportOf(local, context);
  if (!report) {
    body.innerHTML = `${actionsRowHtml(local, context, null)}<p class="qz-formerror" role="alert">${esc(t('mm.reports.unavailable'))}</p>`;
    return;
  }
  // 币种覆盖失效（期间切换后该币种不存在）→ 回落主币种。
  if (local.currency && !report.currencies.includes(local.currency)) local.currency = '';
  body.innerHTML = `
    ${actionsRowHtml(local, context, report)}
    ${exportPanelHtml(local, report, context)}
    ${sharePanelHtml(local, context, report)}
    ${currencyRowHtml(local, report)}
    <p class="small hz-muted" style="margin:0">${esc(t('mm.reports.scope.note'))}</p>
    ${kpisHtml(report)}
    <div class="hz-pair">
      ${whereCardHtml(report)}
      ${monthsCardHtml(report)}
    </div>
    ${sharedCardHtml(local, context, report)}`;
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  const local = createLocal();
  let disposed = false;
  let renderVersion = 0;
  let groupsToken = 0; // 共同开销取数令牌（期间切换/重渲染即作废在途结果）
  const cleanups = [];

  function rerender() {
    if (disposed) return;
    renderVersion += 1;
    renderReports(local, context);
    ensureGroups();
  }

  // ---------- 共同开销取数（异步，isStale 防串页） ----------
  // /api/groups 列表不带 expenses（server/services/groups.mjs myGroups），
  // 逐组补拉 /api/groups/:id 详情（expenses[].split 投影 + amount 元），
  // mySharedSpend 用 group-settle.sharesOf 重新推导本人份额（整数分）。
  // 任一失败整卡如实报错；只保留本人份额聚合，不缓存他人数据。
  async function ensureGroups() {
    const groupFetch = context && context.groupFetch;
    if (!supportsServerFeatures(context) || typeof groupFetch !== 'function') return;
    const report = reportOf(local, context);
    if (!report) return;
    const userId = currentUserIdOf(context);
    if (!userId) { local.groups = { status: 'ready', list: [], error: '' }; return; }
    const token = ++groupsToken;
    const version = renderVersion;
    const isStale = () => disposed || token !== groupsToken || version !== renderVersion;
    local.groups = { ...local.groups, status: 'loading', error: '' };
    try {
      const list = await groupFetch('/api/groups');
      if (isStale()) return;
      const groups = Array.isArray(list?.groups) ? list.groups : [];
      const detailed = [];
      for (const group of groups) {
        const detail = await groupFetch(`/api/groups/${encodeURIComponent(group.id)}`);
        if (isStale()) return;
        detailed.push({ ...group, expenses: Array.isArray(detail?.expenses) ? detail.expenses : [] });
      }
      const stats = statsApi();
      const spend = stats ? stats.mySharedSpend(detailed, userId, report.period) : [];
      if (isStale()) return;
      local.groups = { status: 'ready', list: spend.filter(g => g.count > 0), error: '' };
    } catch (error) {
      if (isStale()) return;
      local.groups = { status: 'error', list: [], error: String(error && error.message || error) };
    }
    if (!isStale()) renderReports(local, context);
  }

  // ---------- 分享动作（服务端生成与撤销链接） ----------
  async function shareFetch(path, options = {}) {
    const authHeaders = host().QingZhangHzAppLegacyAuthHeaders;
    if (typeof authHeaders !== 'function') throw Error(t('mm.reports.sharepanel.nonlocal'));
    const response = await host().fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(await authHeaders()), ...(options.headers || {}) },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.message || `HTTP ${response.status}`);
    return data;
  }
  // 分享用统计：主币种 report + 其余币种分类分组（extraGroups），
  // buildSummary 白名单投影后 validatePayload 双防线（脱敏在客户端）。
  function shareReportOf() {
    const stats = statsApi();
    const report = reportOf(local, context);
    if (!stats || !report) return null;
    const state = contextState(context);
    const extraGroups = report.currencies.filter(c => c !== report.currency)
      .map(currency => ({ currency, groups: categoryGroupsOf(stats, state.transactions, report.period, currency, state.categories) }));
    return { ...report, extraGroups };
  }
  async function loadShares() {
    try {
      const data = await shareFetch('/api/report-shares');
      if (disposed) return;
      local.shares = Array.isArray(data?.shares) ? data.shares : [];
    } catch { if (!disposed) local.shares = null; }
    if (!disposed) renderReports(local, context);
  }
  async function createLink() {
    if (local.creating || !supportsServerFeatures(context)) return;
    const share = shareApi();
    const report = shareReportOf();
    if (!share || !report || report.empty) return;
    const period = local.period;
    const withCategories = local.withCategories;
    local.creating = true; local.shareError = '';
    renderReports(local, context);
    try {
      const payload = share.buildPayload(report, { label: periodLabel(report.period), withCategories: local.withCategories });
      share.validatePayload(payload);
      const data = await shareFetch('/api/report-shares', { method: 'POST', body: JSON.stringify(payload) });
      if (disposed) return;
      if (period !== local.period || withCategories !== local.withCategories) {
        local.creating = false;
        await loadShares();
        return;
      }
      const origin = host().location?.origin || '';
      local.created = {
        token: String(data.token || ''),
        url: share.shareUrl(origin, data.token),
        // expiresAt 原样保留（契约 ISO 串；数字毫秒/秒时间戳由
        // shareStatus/expiryText 归一，绝不 String 化成不可解析文本）。
        expiresAt: data.expiresAt ?? '',
        revoked: Boolean(data.revoked),
      };
      local.creating = false;
      await loadShares();
    } catch (error) {
      if (disposed) return;
      local.creating = false;
      local.shareError = t('mm.reports.sharepanel.failed', { message: String(error && error.message || error) });
      renderReports(local, context);
    }
  }
  async function revokeLink(token) {
    if (!token || local.revoking) return;
    local.revoking = token; local.shareError = '';
    renderReports(local, context);
    try {
      await shareFetch(`/api/report-shares/${encodeURIComponent(token)}`, { method: 'DELETE' });
      if (disposed) return;
      if (local.created && local.created.token === token) local.created = { ...local.created, revoked: true };
      local.revoking = '';
      toast(t('mm.reports.sharepanel.revoked'));
      await loadShares();
    } catch (error) {
      if (disposed) return;
      local.revoking = '';
      local.shareError = t('mm.reports.sharepanel.revokefailed', { message: String(error && error.message || error) });
      renderReports(local, context);
    }
  }
  async function copyLink() {
    if (!local.created) return;
    const clipboard = host().navigator && host().navigator.clipboard;
    try {
      if (!clipboard || typeof clipboard.writeText !== 'function') throw Error('clipboard unavailable');
      await clipboard.writeText(local.created.url);
      if (!disposed) toast(t('mm.reports.sharepanel.copied'));
    } catch {
      if (!disposed) toast(t('mm.reports.sharepanel.copyfail'));
    }
  }

  // ---------- 导出（真实文件；汇总 CSV 页面内自实现，明细走既有桥） ----------
  // csvCell/download 写法与 compat-legacy.js:3995-3996 同款（BOM + 公式
  // 注入前缀转义 + 双引号转义），但独立实现于本页，不改 compat-legacy。
  function csvCell(value) {
    let s = String(value ?? '');
    if (typeof value !== 'number' && /^[=+@\-\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function downloadText(filename, text, mime) {
    const h = host();
    if (!h.Blob || !h.URL || typeof h.URL.createObjectURL !== 'function' || typeof document === 'undefined' || !document.createElement) {
      throw Error(t('mm.reports.export.unavailable'));
    }
    const blob = new h.Blob([text], { type: mime });
    const url = h.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    h.URL.revokeObjectURL(url);
  }
  function exportSummaryCsv() {
    const stats = statsApi();
    const report = reportOf(local, context);
    if (!stats || !report || report.empty) { toast(t('mm.reports.export.empty')); return; }
    const state = contextState(context);
    const label = periodLabel(report.period);
    const lines = [];
    // 汇总段：期间 × 币种 收/支/结余。金额比较已全部在整数分完成，
    // 这里仅做展示投影（cents/100，|cents|<1e14 → ≤15 位有效数字，
    // Number 短表示无损）；数值单元格不经公式注入转义（与 compat-legacy
    // exportCSV 的数值金额同口径）。
    lines.push([t('mm.reports.csv.section.summary')]);
    lines.push([t('mm.reports.csv.period'), t('mm.reports.csv.currency'), t('mm.reports.csv.income'), t('mm.reports.csv.regularincome'), t('mm.reports.csv.refund'), t('mm.reports.csv.expense'), t('mm.reports.csv.net')]);
    const yuan = cents => cents / 100;
    for (const g of report.byCurrency) lines.push([label, g.currency, yuan(g.incomeCents), yuan(g.regularIncomeCents), yuan(g.refundCents), yuan(g.expenseCents), yuan(g.netCents)]);
    // 分类明细段：具体分类 × 币种（单层；不含单笔/商户/备注/账户）。
    lines.push([]);
    lines.push([t('mm.reports.csv.section.categories')]);
    lines.push([t('mm.reports.csv.period'), t('mm.reports.csv.currency'), t('mm.reports.csv.category'), t('mm.reports.csv.expense')]);
    for (const currency of report.currencies) {
      const groups = currency === report.currency ? report.groups : categoryGroupsOf(stats, state.transactions, report.period, currency, state.categories);
      for (const g of groups) lines.push([label, currency, g.name, yuan(g.amountCents)]);
    }
    const csv = '\uFEFF' + lines.map(row => row.map(csvCell).join(',')).join('\r\n');
    const filename = `${t('mm.reports.exportname.summary')}-${report.period.key}-${host().QingZhangLedger.today()}.csv`;
    try {
      downloadText(filename, csv, 'text/csv;charset=utf-8');
      toast(t('mm.reports.export.done'));
    } catch (error) { toast(String(error && error.message || error)); }
  }
  function exportEntriesCsv() {
    const exportCSV = exportBridgeFn();
    const report = reportOf(local, context);
    if (!exportCSV) { toast(t('mm.reports.export.unavailable')); return; }
    // 当期行（L.filter 期间过滤，含转账/待核对——明细导出口径与账本
    // 导出一致；汇总 CSV 才是收支口径）。纯转账月（report.empty）也有
    // 明细行，照常导出；只有当期真无任何交易行才提示空。全币种不折算。
    const rows = periodEntryRows(report, context);
    if (!rows.length) { toast(t('mm.reports.export.empty')); return; }
    exportCSV(rows, t('mm.reports.exportname.entries'));
  }

  // ---------- 事件委托（mount 一次绑定） ----------
  function mount(root) {
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#reportsBody') : null);
    if (!pageRoot) return [];
    const onChange = event => {
      if (disposed) return;
      const target = event.target;
      if (target.id === 'reportsPeriod') {
        const period = parsePeriodValue(target.value);
        if (period) {
          if (routeMonth && typeof context.navigate === 'function') {
            routeMonth = period.kind === 'month' ? period.key : undefined;
            context.navigate({view:'reports', params:routeMonth ? {month:routeMonth} : {}});
          }
          local.period = period;
          local.currency = '';
          local.created = null; local.shareError = '';
          local.groups = { status: 'idle', list: [], error: '' };
          rerender();
        }
        return;
      }
      if (target.id === 'reportsCurrency') { local.currency = target.value; rerender(); return; }
      if (target.id === 'reportsWithCats') { local.withCategories = Boolean(target.checked); local.created = null; renderReports(local, context); return; }
    };
    const onClick = event => {
      if (disposed) return;
      const button = event.target.closest ? event.target.closest('button') : null;
      if (!button || button.disabled) return;
      const d = button.dataset;
      if (button.id === 'reportsShareBtn') {
        local.shareOpen = !local.shareOpen;
        renderReports(local, context);
        if (local.shareOpen && local.shares === null) loadShares();
        return;
      }
      if (button.id === 'reportsShareClose') { local.shareOpen = false; renderReports(local, context); return; }
      if (button.id === 'reportsExportBtn') { local.exportOpen = !local.exportOpen; renderReports(local, context); return; }
      if (button.id === 'reportsExportSummary') { exportSummaryCsv(); return; }
      if (button.id === 'reportsExportEntries') { exportEntriesCsv(); return; }
      if (button.id === 'reportsCreateLink') { createLink(); return; }
      if (button.id === 'reportsCopyLink') { copyLink(); return; }
      if (button.id === 'reportsRevokeLink') { if (local.created) revokeLink(local.created.token); return; }
      if (d.reportRevoke) { revokeLink(d.reportRevoke); return; }
    };
    pageRoot.addEventListener('change', onChange);
    pageRoot.addEventListener('click', onClick);
    const cleanup = () => {
      pageRoot.removeEventListener('change', onChange);
      pageRoot.removeEventListener('click', onClick);
    };
    cleanups.push(cleanup);
    return [cleanup];
  }

  let routeMonth;
  function render(params) {
    const version = ++renderVersion;
    if (disposed || version !== renderVersion) return;
    if (params?.month !== routeMonth) {
      routeMonth = params?.month;
      local.period = {kind: 'month', key: routeMonth || ''};
      local.currency = '';
      local.created = null;
      local.shareError = '';
      local.groups = { status: 'idle', list: [], error: '' };
    }
    renderReports(local, context);
    ensureGroups();
  }

  function unmount() {
    disposed = true;
    groupsToken += 1;
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() { return false; } // 本页无表单草稿（开关/选择不算输入草稿）

  return { id: 'reports', mount, render, unmount, hasDraft, local, renderReports: () => renderReports(local, context) };
}