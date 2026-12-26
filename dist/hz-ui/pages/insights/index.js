import { chartControls } from './charts.js';
import { renderCategoryMix } from './category-mix.js';
// =========================================================
// pages/insights/ — 收支分析页（hz-ui-app.js :2206-2372 迁入）
//
// 迁移范围（本文件）：
//  - buildInsightsControls（:2210-2242，含 insightsControlsBuilt 守卫 → 页面
//    实例字段）/ resetAnalysisPeriod（:2243-2248）/ analysisFilters（:2206-2209）。
//  - renderInsights（:2249-2343 模板逐字迁入：KPI/趋势/分组条/环比表/星期条/Top）。
//  - drillGroup（:2344-2357）/ drillComparisonRow（:2358-2372）：下钻 →
//    setFilters + 跳 transactions 视图。setFilters 在闭包（未导出）——
//    兼容批次经 window.QingZhangHzAppPages.setFilters 转发（迁移控制器
//    提供前为空，点击如实 no-op 并记入 remaining）。
//  - analysisBase（跨页共享，手册 §1.3 insights 行：放 store.runtime——
//    兼容批次闭包仍持有一份；本页读写均经本页实例字段 + store.runtime 同步）。
//  - 组织页将当前查看者的可见流水放入 store.runtime.orgAnalysis；本页挂载时
//    取走快照，退出组织模式或卸载页面时清除。
//
// 图表渲染（renderTrendSvg/renderHbars/renderKpi）仍在闭包
// （components/chart.js 等组件文件是批次 2 其他工程师/后续批次范围）——
// 本页经 window.QingZhangHzAppPages.chart 分发（迁移控制器注入；缺席时
// 如实跳过图表段并记入 remaining）。
//
// §7 零相对依赖：不 import 兄弟模块；依赖来自 window.QingZhang* 与注入 context。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
const T = () => host().QingZhangI18n;
const t = (key, params) => T().t(key, params);
const label = (zh, en) => T().lang()==='en' ? en : zh;
const $ = (selector, scope) => (scope || (typeof document === 'undefined' ? null : document)).querySelector(selector);
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
const MINUS = '−';
function hook() { return host().QingZhangHzUI || null; }
function contextState() {
  const h = hook();
  return (h && typeof h.getState === 'function' ? h.getState() : { transactions: [], accounts: [], categories: [] }) || { transactions: [], accounts: [], categories: [] };
}
function money(n, c) { return host().QingZhangCofferLocal.money(n, c); }
function signedAmount(n, c) { return (n < 0 ? MINUS : n > 0 ? '+' : '') + money(Math.abs(n), c); }
function percentText(p) { return `${p > 0 ? '+' : ''}${p.toFixed(1)}%`; }
function comparisonChangeClass(delta, flow) {
  if (!delta) return '';
  return (flow === 'income' ? delta > 0 : delta < 0) ? ' hz-delta--up' : ' hz-delta--down';
}
function comparisonModeLabel(unit) {
  if (unit === 'week') return label('独立选周','Independent week');
  if (unit === 'month') return label('独立选月','Independent month');
  return label('跟随所选区间','Follow selected range');
}
function comparisonNotice(unit, preset, from, to) {
  if (unit !== 'follow') return label('请选择今天或之前的有效对比日期。','Choose a valid comparison date on or before today.');
  if (preset === 'all') return label('全时段没有对应的上期。选择一个有起止日期的区间即可比较。','All time has no previous period. Choose a range with a start and end date to compare.');
  if (!from || !to) return label('请补全开始和结束日期以比较上一时段。','Set both the start and end dates to compare with the previous period.');
  if (from > to) return t('filter.error.daterange');
  return label('无法计算上期，请选择有效的日期范围。','A previous period is unavailable. Choose a valid date range.');
}
function comparisonGroupName(name, dimension) {
  if (dimension === 'tags' && name === '无标签') return t('common.untagged');
  if (dimension === 'source' && name === '未指定') return t('common.unknownsource');
  return name;
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function validDate(s) { return host().QingZhangLedger.validDate(s); }

// option()（hz-ui-app.js 组件段同款纯函数）
function option(value, label, selected) {
  return `<option value="${esc(value)}"${value===selected?' selected':''}>${esc(label)}</option>`;
}

const flowNames = { get expense() { return t('flow.expense'); }, get income() { return t('flow.income'); }, get transfer() { return t('flow.transfer'); }, get balance() { return t('flow.balance'); } };

// ---------- 主趋势余额重放（参考 analytics-core assetTrend 的事件重放） ----------
// 期初 = L.balances(选中账户, 未按时间截断的全部流水, 区间前一日) 的合计（含
// 区间前流水与负数余额）；随后把区间内的 openingDate 与 L.balanceEvents（调整、
// 内部/跨币种转账两腿均按 L.balances 同一实现）合成一条按日期排序一次的事件流，
// 单遍扫描推进各桶期末（point.to 当天）合计余额。空日自然延续前值；周/月/年桶
// 取期末值而非均值/求和。不逐日构建数组、不每桶重扫历史。
// 仅个人模式调用；组织共享分析（orgAnalysis）绝不携带 balance 字段。
// 同遍顺带构建各账户「按桶变动」稀疏索引（只记录有变动的事件/桶，含期初），
// 供余额图 tooltip 用 getBucketAccountBalances 按选中桶读取各账户精确余额；
// 索引只存内存，不写 DOM/data 属性，pointermove 不重扫账本。
function attachTrendBalances(trend, accounts, transactions) {
  const L = host().QingZhangLedger;
  const points = trend.points || [];
  if (!points.length || !accounts.length) return;
  const from = points[0].from, end = points[points.length - 1].to;
  const priorDay = L.dayOffset(from, -1);
  const opening = L.balances(accounts, transactions, priorDay);
  let total = opening.reduce((sum, a) => sum + L.cents(a.balance), 0);
  const events = [];
  for (let index = 0; index < accounts.length; index++) {
    const a = accounts[index];
    if (a.openingDate && a.openingDate >= from && a.openingDate <= end) events.push({ date: a.openingDate, index, cents: L.cents(a.openingBalance) });
  }
  for (const event of L.balanceEvents(accounts, transactions)) {
    if (event.date >= from && event.date <= end) events.push(event);
  }
  events.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  // 稀疏索引：accounts 按 chartAccounts 顺序（id+name，同名不同 id 天然分行）；
  // openingCents = 区间前一日的各账户余额（已含期初与区间前流水）；
  // deltas[i] = 账户 i 的 [{bucket, cents}]，只记有变动的桶，按桶号升序，
  // cents 为该桶末的累计余额（非增量）——读取二分即得，不逐次累加历史。
  const running = opening.map(a => L.cents(a.balance));
  const deltas = accounts.map(() => []);
  let i = 0;
  for (let bucket = 0; bucket < points.length; bucket++) {
    const point = points[bucket];
    while (i < events.length && events[i].date <= point.to) {
      const event = events[i];
      total += event.cents;
      running[event.index] += event.cents;
      const list = deltas[event.index];
      const last = list[list.length - 1];
      if (last && last.bucket === bucket) last.cents = running[event.index];
      else list.push({ bucket, cents: running[event.index] });
      i++;
    }
    point.balance = total / 100;
  }
  trend.accountBalanceIndex = {
    accounts: accounts.map((a, i) => ({ id: a.id, name: a.name, openingCents: L.cents(opening[i].balance) })),
    deltas,
  };
}

// 按选中桶读取各账户截至桶末（point.to 当天）的精确余额（分 → 元）。
// 各账户变动节点存累计余额：二分查最后一个 bucket ≤ bucketIndex 的节点，
// 无节点（或全在其后）取期初；O(log 变动桶数)，不重扫账本、不累加历史。
// 返回顺序与 chartAccounts 一致；负数/零余额账户照常返回。
export function getBucketAccountBalances(index, bucketIndex) {
  if (!index || !Array.isArray(index.accounts)) return [];
  return index.accounts.map((account, i) => {
    const list = index.deltas[i] || [];
    let lo = 0, hi = list.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].bucket <= bucketIndex) { found = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    const cents = found >= 0 ? list[found].cents : account.openingCents;
    return { id: account.id, name: account.name, balance: cents / 100 };
  });
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  const store = context.store;
  let routeMonth;
  const local = {
    insightsControlsBuilt: false, // :112 守卫迁页面实例字段
    comparisonUnit: 'follow',
    comparisonAnchor: null,
    analysisResult: null,         // :107 页面局部
    get analysisBase() { return routeMonth ? {} : store.getRuntime().analysisBase || {}; },
    set analysisBase(value) { store.setRuntime({ analysisBase: value }); },
    orgAnalysis: null,            // One visible-rows snapshot, consumed on mount.
  };
  let disposed = false;
  let renderVersion = 0;
  const cleanups = [];
  // 双图 tooltip 绑定（components/chart.js bindTrendSplitCharts）：每次
  // renderInsightsBody 重绘先解除上一轮监听/浮层，再在新 DOM 上重绑。
  let trendTooltipCleanup = null;
  function scopeState() {
    return local.orgAnalysis ? {transactions:local.orgAnalysis.rows, accounts:[], categories:[]} : contextState();
  }
  function currentViewer() {
    const flags = store.getSyncFlags();
    const auth = flags.localDevMode ? host().QingZhangLocalDevAuth : host().QingZhangAuth;
    return !local.orgAnalysis || (local.orgAnalysis.userId === flags.currentUserId && local.orgAnalysis.userId === auth?.currentUser()?.id);
  }

  // 图表组件经页面桥分发。
  function chart() {
    const bridge = host().QingZhangHzAppPages;
    return (bridge && bridge.chart) || null;
  }
  function renderTrendSvg(points, options) { const c = chart(); return c && c.renderTrendSvg ? c.renderTrendSvg(points, options) : ''; }
  function renderHbars(groups, total, currency, opts) { const c = chart(); return c && c.renderHbars ? c.renderHbars(groups, total, currency, opts) : ''; }
  function renderKpi(kpi) { const c = chart(); return c && c.renderKpi ? c.renderKpi(kpi) : ''; }
  function refreshFilterOptions() {
    const bridge = host().QingZhangHzAppPages;
    if (bridge && typeof bridge.refreshFilterOptions === 'function') bridge.refreshFilterOptions();
  }
  function setFilters(f) {
    const bridge = host().QingZhangHzAppPages;
    if (bridge && typeof bridge.setFilters === 'function') bridge.setFilters(f);
  }
  function errorAt(selector, message) {
    const el = typeof document !== 'undefined' ? document.querySelector(selector) : null;
    if (el) { el.textContent = String(message || ''); el.hidden = !message; }
  }

  // ---------- analysisFilters（:2206-2209 逐字） ----------
  function analysisFilters() {
    const f = { ...local.analysisBase, from: $('#insightsFrom')?.value||'', to: $('#insightsTo')?.value||'', currency: $('#insightsCurrency')?.value||'CNY' };
    // 单层化：新 UI 只提供具体分类条件；旧「分析当前筛选」带来的 parent
    // 条件绝不删除（删除会把范围放大成全部）——原样透传给共享规则的
    // 兼容匹配（按具体分类/旧成员集合求值），模型侧迁移落地后读到的已是
    // 具体分类集合条件，这里天然直通。
    return f;
  }

  // ---------- buildInsightsControls（:2210-2242，守卫实例化） ----------
  function buildInsightsControls() {
    if (local.insightsControlsBuilt) return;
    local.insightsControlsBuilt = true;
    const flowOptions = [['expense', t('insights.expense.mix')],['income', t('insights.income.mix')]];
    const dimensionOptions = [['category', t('filter.category')],['account', t('filter.account')],['tags', t('filter.tags')],['merchant', t('filter.field.merchant')],['source', t('filter.source')]];
    const unitOptions = [['auto', label('自动','Automatic')], ...['day','week','month','year'].map(unit=>[unit,t('insights.unit.'+unit)])];
    const periodOptions = [['month', t('insights.preset.month')],['week', t('insights.preset.week')],['lastMonth', t('insights.preset.lastmonth')],['year', t('insights.preset.year')],['30days', t('insights.preset.last30')],['all', t('insights.preset.all')],['custom', t('insights.preset.custom')]];
    const field = (label, inner) => `<label class="qz-field"><span class="qz-label">${label}</span>${inner}</label>`;
    const controls = `
    <div class="qz-formgrid">
      ${field(t('insights.period'), `<select class="hz-select" id="insightsPeriod">${periodOptions.map(([v,n]) => option(v,n,'month')).join('')}</select>`)}
      ${field(t('filter.from'), `<input class="hz-input" type="date" id="insightsFrom">`)}
      ${field(t('filter.to'), `<input class="hz-input" type="date" id="insightsTo">`)}
      ${field(t('filter.currency'), `<select class="hz-select" id="insightsCurrency"></select>`)}
      ${field(t('insights.filter.view'), `<select class="hz-select" id="insightsFlow">${flowOptions.map(([v,n]) => option(v,n,'expense')).join('')}</select>`)}
      ${field(t('insights.filter.group'), `<select class="hz-select" id="insightsDimension">${dimensionOptions.map(([v,n]) => option(v,n,'category')).join('')}</select>`)}
      ${field(t('insights.filter.granularity'), `<select class="hz-select" id="insightsUnit">${unitOptions.map(([v,n]) => option(v,n,'auto')).join('')}</select>`)}
    </div>`;
    const body = $('#insightsBody');
    if (!body) return;
    body.innerHTML = `${controls}
    <p class="qz-formerror" id="analysisError" role="alert" hidden></p>
    <button class="hz-btn hz-btn--secondary" type="button" id="exportAnalysis">${label('导出当前分析','Export current analysis')}</button>
    <div class="qz-viewbody" id="insightsContent"></div>
    <div id="interactiveAnalysis" class="qz-viewbody">${local.orgAnalysis?'':chartControls(T().lang()==='en')}</div>`;
    $('#insightsPeriod').addEventListener('change', () => {
      if ($('#insightsPeriod').value !== 'custom') resetAnalysisPeriod();
      renderInsightsBody();
    });
    ['insightsFrom','insightsTo','insightsCurrency','insightsDimension','insightsFlow','insightsUnit'].forEach(id => $('#'+id).addEventListener('change', () => {
      if (id==='insightsFrom'||id==='insightsTo') { const p = $('#insightsPeriod'); if (p) p.value = 'custom'; }
      renderInsightsBody();
    }));
    const base = local.analysisBase, state = scopeState();
    const currencies = [...new Set([...(local.orgAnalysis ? [] : ['CNY']), ...state.accounts.map(a=>a.currency),...state.transactions.map(row=>row.currency || 'CNY')])];
    if (!currencies.length) currencies.push('CNY');
    const firstFlow = local.orgAnalysis && state.transactions.find(row=>['income','expense'].includes(host().QingZhangLedger.flowOf(row)));
    const currency = currencies.includes(base.currency) ? base.currency : firstFlow?.currency || state.accounts.find(a=>a.id===base.scopeAccountId)?.currency || currencies[0];
    $('#insightsCurrency').innerHTML = currencies.map(value=>option(value,value,currency)).join('');
    if (['income','expense'].includes(base.flow)) $('#insightsFlow').value=base.flow;
    const range = routeMonth ? host().QingZhangReportStats.monthBounds(routeMonth) : base;
    if (Object.hasOwn(range,'from') || Object.hasOwn(range,'to')) {
      $('#insightsPeriod').value = 'custom';
      $('#insightsFrom').value = range.from || ''; $('#insightsTo').value = range.to || '';
    } else {
      if (local.orgAnalysis) $('#insightsPeriod').value = 'all';
      resetAnalysisPeriod();
    }
    $('#analysisChart')?.addEventListener('change', renderInsightsBody);
  }

  // ---------- resetAnalysisPeriod（:2243-2248 逐字） ----------
  function resetAnalysisPeriod() {
    const L = host().QingZhangLedger;
    const r = L.range($('#insightsPeriod')?.value || 'month');
    const from = $('#insightsFrom'), to = $('#insightsTo');
    if (from) from.value = r.from;
    if (to) to.value = r.to;
  }

  // ---------- renderInsights（:2249-2343 模板逐字迁入） ----------
  function renderInsightsBody() {
    // 重绘先清理上一轮双图 tooltip（监听/浮层/标记），旧节点随 innerHTML 重建销毁。
    if (trendTooltipCleanup) { try { trendTooltipCleanup(); } catch { /* 清理失败不阻断 */ } trendTooltipCleanup = null; }
    if (!currentViewer()) {
      local.analysisResult = null;
      $('#insightsBody')?.replaceChildren();
      return;
    }
    buildInsightsControls();
    refreshFilterOptions();
    const content = $('#insightsContent');
    if (!content) return;
    const L = host().QingZhangLedger;
    const state = scopeState();
    const f = analysisFilters();
    const currency = f.currency;
    const { from, to } = f;
    const problem = from && to && from > to ? t('filter.error.daterange') : '';
    errorAt('#analysisError', problem);
    const orgAnalysis = local.orgAnalysis;
    const scopedAccounts = f.scopeAccountId ? state.accounts.filter(a=>a.id===f.scopeAccountId) : state.accounts;
    let analysisTransactions = f.scopeAccountId ? (scopedAccounts.length?L.filterByAccount(state.transactions,scopedAccounts[0]):[]) : state.transactions;
    if (f.source && f.source!=='all') analysisTransactions = analysisTransactions.filter(row=>(row.source || t('common.unknownsource'))===f.source).map(row=>({...row,source:f.source}));
    const rows = problem ? [] : L.filter(analysisTransactions, f, state.categories);
    const s = L.summary(rows);
    // 单层：默认按具体分类分组；历史保存的 'parent' 维度请求一律按分类
    // 处理（绝不因旧父级相同而把不同分类合并成一桶）。
    const requestedDimension = $('#insightsDimension')?.value || 'category';
    const dimension = requestedDimension === 'parent' ? 'category' : requestedDimension;
    const flow = $('#insightsFlow')?.value || 'expense';
    const unit = $('#insightsUnit')?.value || 'auto';
    const groups = L.group(rows, dimension, flow, state.categories);
    const total = flow==='expense' ? s.expense : s.income;
    const flowRows = rows.filter(txn => L.flowOf(txn) === flow);
    const income = flow === 'income';
    // Money in 与普通收入区分（不双记）：退款 = income + 分类「退款」，
    // 计入 Money in（s.income），单列展示；普通收入 = Money in − 退款。
    const refundRows = income ? flowRows.filter(txn => txn.category === '退款') : [];
    const refundCents = refundRows.reduce((sum, txn) => sum + L.cents(txn.amount), 0);
    const regularIncomeCents = L.cents(s.income) - refundCents;
    const flowCents = txn => L.cents(income ? txn.amount : -txn.amount);
    const top = L.sort(flowRows.filter(txn => flowCents(txn) > 0), 'amount-desc').slice(0, 7);
    const emptyFlow = t(income ? 'insights.noincome' : 'insights.noexp');
    const A = host().QingZhangAnalyticsCore;
    const trend = A.flowTrend(rows, from, to, unit);
    // 选中账户口径（与资产图/账户余额明细一致）：账户筛选 + 所选币种。余额
    // 始终按真实流水重放（不受分类/来源等展示筛选截断），仅个人模式附加；
    // 组织共享分析绝不携带 balance（无权访问实际余额）。
    const chartAccounts = scopedAccounts.filter(a=>(!f.account || f.account==='all' || a.name===f.account) && a.currency===currency);
    if (!orgAnalysis) attachTrendBalances(trend, chartAccounts, state.transactions);
    const hasTrendBalance = (trend.points || []).some(p => typeof p.balance === 'number');
    // 主趋势表退款拆列：按桶 from 日期聚合退款金额（元，与 points.income
    // 同单位）；trendTable 第 4 参收 Map（普通收入 = Money in − 退款，不双记）。
    const trendRefunds = new Map();
    for (const point of trend.points || []) {
      const cents = rows.reduce((sum, txn) => (L.flowOf(txn) === 'income' && txn.category === '退款' && txn.date >= point.from && txn.date <= point.to) ? sum + L.cents(txn.amount) : sum, 0);
      trendRefunds.set(point.from, cents / 100);
    }
    // 个人三图卡片标题点明余额（图名「合计余额」由 chart.js 渲染）；组织双图沿用旧标题。
    const chartTitle = [hasTrendBalance ? label('收入、支出与余额随时间的变化','Money in, out and balance over time') : t('overview.flow.aria'), trend.unit !== 'auto' && t('insights.unit.'+trend.unit)].filter(Boolean).join(' · ');
    const asOf = today();
    const anchor = local.comparisonAnchor ?? (validDate(to) && to <= asOf ? to : asOf);
    const comparisonUnit = local.comparisonUnit;
    const preset = $('#insightsPeriod').value;
    const follows = comparisonUnit === 'follow';
    const calendarPeriod = !follows && validDate(anchor) && anchor <= asOf ? A.period(anchor, comparisonUnit) : null;
    const periods = follows ? A.selectedComparisonPeriods(preset, from, to)
      : calendarPeriod && A.comparisonPeriods(anchor, comparisonUnit, asOf);
    const comparison = A.compareFlows(analysisTransactions, f, state.categories, periods, dimension, flow);
    const notice = comparison ? '' : comparisonNotice(comparisonUnit, preset, from, to);
    local.analysisResult = { rows, s, groups, trend, currency, flow, dimension, comparison, comparisonUnit, filters:f, notice };
    if (!orgAnalysis) host().QingZhangAnalytics.renderCharts({
      state:{accounts:chartAccounts,transactions:analysisTransactions}, filters:f, categories:state.categories, currency, unit,
      scoped:true, scopeName:f.scopeAccountId ? scopedAccounts[0]?.name : '', userId:store.getSyncFlags().currentUserId,
      onTransactions:showTransactions,
      onAssets:date=>{
        const balances = L.balances(chartAccounts,state.transactions,date);
        $('#assetBalances').innerHTML = `<strong>${esc(date)} · ${esc(currency)}</strong>${balances.map(a=>`<p>${esc(a.name)}　${money(a.balance,currency)}</p>`).join('') || `<p>${label('暂无账户','No accounts')}</p>`}`;
      },
      balanceTransactions:state.transactions
    });
    const scopeText = Object.keys(local.analysisBase).length
      ? `<span class="hz-scope hz-scope--shared"><span class="hz-i hz-i--filter" aria-hidden="true"></span>${t('insights.filtered.analysis')}</span> <button class="hz-textbtn" type="button" id="clearAnalysisScope">${t('insights.org.cancelfilter')}</button>`
      : orgAnalysis
        ? `<span class="hz-scope hz-scope--shared"><span class="hz-i hz-i--users" aria-hidden="true"></span>${esc(t('insights.org.analysis', {name: orgAnalysis.name}))}</span> <button class="hz-textbtn" type="button" id="clearOrgAnalysis">${t('insights.org.back')}</button>`
        : `<span class="small hz-muted">${t('insights.note.all')}</span>`;

    content.innerHTML = `
    <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">${scopeText}</div>
    <div class="hz-kpis">
      ${renderKpi({ icon:'arrow-up-right', label:t('overview.flow.out'), value:money(s.expense, currency), foot:`${s.expenseCount} ${T().lang()==='en'?'entries':'笔'} · ${T().lang()==='en'?'avg':'平均每笔'} ${money(s.average, currency)}` })}
      ${renderKpi({ icon:'arrow-down-left', label:t('overview.flow.in'), value:money(s.income, currency), valueCls:'hz-amount--in', foot: income ? esc(t('insights.income.split', {regular: money(regularIncomeCents / 100, currency), refund: money(refundCents / 100, currency), n: refundRows.length})) : `${s.incomeCount} ${T().lang()==='en'?'entries of income':'笔收入'}`, footCls:'hz-amount--in' })}
      ${renderKpi({ icon:'trending-up', label:t('overview.flow.net'), value:(s.net>=0?'+':MINUS)+money(Math.abs(s.net), currency), valueCls:s.net>=0?'hz-amount--in':'', foot:s.savingsRate===null?t('insights.noincome'):esc(t('overview.net.saved.pct', {p: s.savingsRate.toFixed(1)})) })}
      ${renderKpi({ icon:'chart-pie', label:t('insights.flow.mix', {flow: flowNames[flow]}), value: groups.length ? esc(t('insights.groups.items', {n: groups.length})) : label('暂无','None'), foot:esc(t('common.transactions', {n:flowRows.length}) + (dimension==='tags' ? ' · '+t('insights.tagmode.multi') : '')) })}
    </div>
    <div class="hz-pair">
      <section class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-labelledby="insTrend">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <h2 class="heading" id="insTrend">${esc(chartTitle)}</h2>
          <span class="small hz-muted">${trend.from && trend.to && !problem ? `${esc(trend.from)} — ${esc(trend.to)} · ${esc(currency)}` : ''}</span>
        </div>
        ${trend.points.length ? renderTrendSvg(trend.points, {unit:trend.unit, linear:true, split:true, currency, ariaLabel:chartTitle}) : ''}
        ${trend.tooMany ? `<p class="small hz-muted">${host().QingZhangAnalytics.tooManyMessage()}</p>` : !problem && !s.incomeCount && !s.expenseCount ? `<p class="small hz-muted">${t('chart.empty.range')}</p>` : ''}
        ${trend.points.length ? `<details class="trend-table"><summary>${label('查看主趋势数据表','View main trend data')}</summary><div id="insTrendData" class="analysis-table-scroll">${host().QingZhangAnalytics.trendTable(trend.points,currency,false,trendRefunds)}</div></details>` : ''}
      </section>
      <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="insComp">
        <h2 class="heading" id="insComp">${esc(t('insights.flow.mix', {flow: flowNames[flow]}))} · ${esc(t(({category:'filter.category',account:'filter.account',tags:'filter.tags',merchant:'filter.field.merchant',source:'filter.source'})[dimension]))}</h2>
        ${dimension === 'category'
          ? renderCategoryMix(groups, currency, flow)
          : renderHbars(groups, total, currency, { action:'data-analysis-group' })}
      </section>
    </div>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="insTable">
      <h2 class="heading" id="insTable">${flowNames[flow]} · ${label('与上期比较','Period comparison')}</h2>
      ${comparison ? `<p id="insComparisonTotals" style="display:flex;flex-wrap:wrap;gap:4px 16px;margin:0">
        <span>${t('insights.compare.col.current')} <strong>${money(comparison.totals.current,currency)}</strong></span>
        <span>${t('insights.compare.col.previous')} <strong>${money(comparison.totals.previous,currency)}</strong></span>
        <span>${t('insights.compare.col.change')} <strong class="hz-amount${comparisonChangeClass(comparison.totals.delta,flow)}">${signedAmount(comparison.totals.delta,currency)}</strong></span>
      </p>` : ''}
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <label class="qz-field"><span class="qz-label">${label('对比周期','Compare by')}</span><select class="hz-select" id="insComparisonUnit">${['follow','week','month'].map(unit=>option(unit,comparisonModeLabel(unit),comparisonUnit)).join('')}</select></label>
        ${follows ? '' : `<label class="qz-field"><span class="qz-label">${label('选择对比日期','Comparison date')}</span><input class="hz-input" type="date" id="insComparisonDate" value="${esc(anchor)}" max="${asOf}"></label>
        <button class="hz-btn hz-btn--secondary" type="button" data-ins-period="-1" ${!calendarPeriod?'disabled':''}>${label('上一期','Previous period')}</button>
        <button class="hz-btn hz-btn--secondary" type="button" data-ins-period="1" ${!calendarPeriod || calendarPeriod.to>=asOf?'disabled':''}>${label('下一期','Next period')}</button>`}
      </div>
      ${comparison ? `<p class="small hz-muted" style="margin:0">${t('insights.compare.col.current')} ${periods.current.from} — ${periods.current.to} · ${t('insights.compare.col.previous')} ${periods.previous.from} — ${periods.previous.to}${periods.partial?esc(t('insights.compare.progress')):''}</p>
      <div class="hz-tablewrap">
        <table class="hz-table">
          <caption class="small hz-muted" style="text-align:start;padding:8px 12px">${label('按金额变动幅度排序','Sorted by absolute change')}${dimension==='tags' ? label(' · 同一笔流水可计入多个标签',' · An entry can appear under multiple tags') : ''}</caption>
          <thead><tr><th>${t('insights.compare.col.item')}</th><th class="is-num">${t('insights.compare.col.current')}</th><th class="is-num">${t('insights.compare.col.previous')}</th><th class="is-num">${t('insights.compare.col.change')}</th></tr></thead>
          <tbody>
            ${comparison.groups.length ? comparison.groups.map((g, i) => `<tr>
              <td><button class="hz-textbtn" type="button" data-comparison-row="${i}" ${g.count?'':'data-comparison-previous="true"'} style="font-weight:600">${esc(comparisonGroupName(g.name,dimension))}</button><span class="small hz-muted" style="display:block">${t('insights.compare.col.current')} ${g.count} · ${t('insights.compare.col.previous')} ${g.previousCount}</span></td>
              <td class="is-num"><button type="button" class="hz-textbtn" data-comparison-row="${i}">${money(g.current, currency)}</button></td>
              <td class="is-num"><button type="button" class="hz-textbtn" data-comparison-row="${i}" data-comparison-previous="true">${money(g.previous, currency)}</button></td>
              <td class="is-num"><span class="hz-amount${comparisonChangeClass(g.delta,flow)}">${signedAmount(g.delta, currency)}</span><span class="small hz-muted" style="display:block">${g.percent===null?(g.current?t('insights.compare.prevzero'):t('insights.compare.flat')):percentText(g.percent)}</span></td>
            </tr>`).join('') : `<tr><td colspan="4" style="text-align:center;padding:24px;color:var(--ink-muted)">${t('insights.compare.empty')}</td></tr>`}
          </tbody>
        </table>
      </div>
      <div id="insComparisonDetail" hidden tabindex="-1"></div>` : `<p class="small hz-muted" role="status" style="margin:0">${esc(notice)}</p>`}
    </section>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="insWeekday">
      <h2 class="heading" id="insWeekday">${income ? label('按星期看的收入','Income by weekday') : t('insights.weekday')}</h2>
      <div class="hz-viewbody" style="gap:10px" id="insWeekdayBars"></div>
    </section>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="insTop">
      <h2 class="heading" id="insTop">${income ? label('金额最大的几笔收入','Largest income entries') : t('insights.top')}</h2>
      ${top.length ? top.map(txn => {
        const entry = `<span class="hz-li__main"><span class="hz-li__title">${esc(txn.merchant || txn.category || t('mm.unnamed'))}</span><span class="hz-li__sub">${esc(txn.date)}</span></span>
          <span class="hz-amount${income ? ' hz-amount--in' : ''}">${signedAmount(txn.amount, currency)}</span>`;
        return orgAnalysis ? `<div class="hz-li">${entry}</div>` : `<button type="button" class="hz-li" data-edit="${esc(txn.id)}">${entry}</button>`;
      }).join('') : `<p class="small hz-muted">${flowRows.length ? label('当前范围内没有可排行的金额。','No amounts to rank in this range.') : emptyFlow}</p>`}
    </section>
  `;
    // 双图 hover/touch tooltip：绑定在新渲染的 .qz-trend-split 上（桥缺席时如实跳过）。
    const splitRoot = $('#insightsContent .qz-trend-split');
    const bindSplit = chart()?.bindTrendSplitCharts;
    if (splitRoot && typeof bindSplit === 'function' && trend.points.length) {
      // 余额源 tooltip 账户明细：只传稀疏索引读取函数（组织模式无索引 → 无明细）。
      const accountBalanceIndex = trend.accountBalanceIndex || null;
      trendTooltipCleanup = bindSplit(splitRoot, trend.points, {
        unit: trend.unit, currency,
        accountBalances: accountBalanceIndex ? index => getBucketAccountBalances(accountBalanceIndex, index) : null,
      }) || null;
    }
    // 星期条形图（按 weekStart 设置排列：0 周日 / 1 周一 / 6 周六）。
    const dayNames = [t('insights.weekday.sun'),t('insights.weekday.mon'),t('insights.weekday.tue'),t('insights.weekday.wed'),t('insights.weekday.thu'),t('insights.weekday.fri'),t('insights.weekday.sat')];
    const weekStart = settingsWeekStart();
    const weekdayOrder = Array.from({length:7}, (_, i) => (weekStart + i) % 7);
    const weekdayCents = Array(7).fill(0);
    for (const txn of flowRows) {
      const day = new Date(txn.date+'T12:00:00Z').getUTCDay();
      weekdayCents[day] += flowCents(txn);
    }
    const max = Math.max(...weekdayCents);
    const showBars = max > 0 && weekdayCents.every(amount => amount >= 0);
    $('#insWeekdayBars').innerHTML = weekdayCents.some(amount => amount !== 0) ? weekdayOrder.map(day => {
      const amount = weekdayCents[day];
      return `<div class="hz-hbar"><span class="small">${dayNames[day]}</span><span class="figure" style="font-size:14px">${money(amount / 100, currency)}</span>
        ${showBars ? `<div class="hz-hbar__track"><span style="width:${amount / max * 100}%;background:var(--chart-${income ? 1 : 2})"></span></div>` : ''}</div>`;
    }).join('') : `<p class="small hz-muted">${flowRows.length ? label('各星期的合计金额均为零。','All weekday totals are zero.') : emptyFlow}</p>`;
  }

  function settingsWeekStart() {
    try {
      const raw = (typeof localStorage !== 'undefined' ? localStorage : null)?.getItem?.('qzcoffer-settings');
      const data = raw ? JSON.parse(raw) : {};
      return [0,1,6].includes(data.weekStart) ? data.weekStart : 1;
    } catch { return 1; }
  }

  // ---------- drillGroup / drillComparisonRow（:2344-2372 逐字迁入） ----------
  function showTransactions(f) {
    const { scopeAccountId, ...filters } = f;
    setFilters(filters);
    context.navigate({view:'transactions',params:scopeAccountId?{accountId:scopeAccountId}:{}});
  }
  function exportAnalysis() {
    const r = local.analysisResult;
    const chart = local.orgAnalysis ? null : host().QingZhangAnalytics.getChartData();
    const cmp = r.comparison;
    const trendSection = (title, series) => [
      [], [title], [t('filter.from'),t('filter.to'),t('insights.filter.granularity')],
      [series.from || '',series.to || '',series.unit && series.unit!=='auto' ? t('insights.unit.'+series.unit) : ''],
      [label('期间开始','Period start'),label('期间结束','Period end'),t('flow.income'),t('flow.expense'),label('结余','Net'),t('filter.currency')],
      ...series.points.map(p=>[p.from,p.to,p.income,p.expense,p.net,r.currency]),
      ...(series.tooMany ? [[host().QingZhangAnalytics.tooManyMessage()]] : [])
    ];
    host().QingZhangHzAppPages.downloadCSV(`清账-分析-${today()}.csv`,[
      [label('构成类型','Flow'),label('维度','Dimension'),label('项目','Item'),label('笔数','Entries'),label('金额','Amount'),t('filter.currency')],...r.groups.map(g=>[flowNames[r.flow],r.dimension,g.name,g.count,g.amount,r.currency]),
      ...trendSection(label('主趋势（页面筛选日期）','Main trend (page dates)'),r.trend),
      ...(chart ? [
        ...trendSection(label('交互收支趋势（独立图表日期）','Interactive cash flow (chart dates)'),{...chart.window, unit:chart.unit, points:chart.trend, tooMany:chart.tooMany}),
        [],[label('资产趋势（独立图表日期，按日）','Asset trend (chart dates, daily)')],
        [label('日期','Date'),label('净资产','Net worth'),label('总资产','Total assets'),label('负债','Liabilities'),t('filter.currency')],
        ...chart.assets.map(p=>[p.date,p.net,p.assets,p.debt,r.currency])
      ] : []),
      [],[label('与上期比较','Period comparison'),comparisonModeLabel(r.comparisonUnit),flowNames[r.flow],r.currency,r.dimension],
      ...(cmp ? [
        [label('本期开始','Current start'),label('本期结束','Current end'),label('上期开始','Previous start'),label('上期结束','Previous end')],
        [cmp.periods.current.from,cmp.periods.current.to,cmp.periods.previous.from,cmp.periods.previous.to],
        [label('本期总额','Current total'),label('上期总额','Previous total'),label('变动','Change')],
        [cmp.totals.current,cmp.totals.previous,cmp.totals.delta],
        [label('项目','Item'),label('本期金额','Current amount'),label('上期金额','Previous amount'),label('变动','Change'),label('变动百分比','Change (%)')],
        ...cmp.groups.map(g=>[comparisonGroupName(g.name,r.dimension),g.current,g.previous,g.delta,g.percent??''])
      ] : [[r.notice]])
    ]);
  }
  function drillGroup(index) {
    const g = (local.analysisResult?.groups||[])[index];
    if (!g) return;
    if (local.orgAnalysis) { /* org 模式下钻提示在闭包 toast；兼容批次经桥转发 */ const bridge = host().QingZhangHzAppPages; if (bridge && bridge.toast) bridge.toast(t('org.orgmodejump')); return; }
    const { dimension, flow } = local.analysisResult;
    const f = { ...analysisFilters(), flow };
    if (dimension==='category') f.category = `${flow}|${g.name}`;
    else if (dimension==='tags') f.tag = g.name==='无标签'?'__untagged__':g.name;
    else if (dimension==='merchant') f.clauses = [...(f.clauses||[]), {field:'merchant', op:'eq', value:g.name}];
    else f[dimension] = g.name;
    showTransactions(f);
  }
  function drillComparisonRow(index, previous=false) {
    const result = local.analysisResult;
    const cmp = result?.comparison;
    const group = cmp?.groups[index];
    if (!group || !currentViewer()) return;
    const { dimension, flow, currency, filters } = result;
    const side = previous ? 'previous' : 'current';
    const f = { ...filters, ...cmp.periods[side], flow };
    if (dimension==='category') f.category = `${flow}|${group.name}`;
    else if (dimension==='tags') f.tag = group.name==='无标签'?'__untagged__':group.name;
    else if (dimension==='merchant') f.clauses = [...(f.clauses||[]), {field:'merchant', op:'eq', value:group.name}];
    else f[dimension] = comparisonGroupName(group.name,dimension);
    const state = scopeState();
    const L = host().QingZhangLedger;
    const rows = cmp.rows[side].filter(row=>L.group([row],dimension,flow,state.categories).some(g=>g.name===group.name));
    if (!local.orgAnalysis) {
      // A single tag and a flat AND/OR expression cannot represent every group.
      // Navigate only when the transaction filters select the same entries.
      const account = state.accounts.find(a=>a.id===f.scopeAccountId);
      const base = account ? L.filterByAccount(state.transactions,account) : state.transactions;
      const accountName = state.accounts.some(a=>a.name===f.account) ? f.account : '';
      const source = row=>String(row.source || '').trim() || t('common.unknownsource');
      const matched = L.filter(base,{...f,account:accountName,source:'all'},state.categories)
        .filter(row=>!f.source || f.source==='all' || source(row)===f.source);
      const expectedIds = new Set(rows.map(row=>row.id));
      if (matched.length===rows.length && matched.every(row=>expectedIds.has(row.id))) {
        showTransactions(f);
        return;
      }
    }
    const detail = $('#insComparisonDetail');
    detail.innerHTML = `<strong>${esc(comparisonGroupName(group.name,dimension))} · ${t('insights.compare.col.'+side)} · ${money(group[side],currency)}</strong>
      <p class="small hz-muted">${f.from} — ${f.to}</p>
      ${rows.length ? L.sort(rows).map(row=>`<p>${esc(row.date)} · ${esc(row.merchant || row.category)} · ${money(flow==='expense'?-row.amount:row.amount,currency)}</p>`).join('') : `<p>${t('chart.empty.range')}</p>`}`;
    detail.hidden = false;
    detail.focus();
  }

  function mount(root) {
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#insightsBody') : null);
    if (!pageRoot) return [];
    local.orgAnalysis = store.getRuntime().orgAnalysis || null;
    store.setRuntime({orgAnalysis:null});
    // 下钻（data-analysis-group 分组条 / data-comparison-row 环比行）与
    // clearAnalysisScope / clearOrgAnalysis：页面根委托（原 handleAction
    // :4612-4613 与 renderHbars action 分发迁入）。
    const onClick = event => {
      if (disposed) return;
      if (!currentViewer()) { renderInsightsBody(); return; }
      const button = event.target.closest ? event.target.closest('button') : null;
      if (!button) return;
      if (button.dataset.edit && !local.orgAnalysis) { hook()?.openCofferDetail(button.dataset.edit); return; }
      if (button.hasAttribute('data-ins-period')) {
        const anchor = $('#insComparisonDate').value;
        const period = host().QingZhangAnalyticsCore.period(anchor, local.comparisonUnit);
        if (!period) return;
        const step = Number(button.dataset.insPeriod);
        local.comparisonAnchor = host().QingZhangLedger.dayOffset(step < 0 ? period.from : period.to, step);
        renderInsightsBody();
        return;
      }
      if (button.id === 'exportAnalysis') { exportAnalysis(); return; }
      if (button.dataset.analysisGroup) { const idx = (local.analysisResult?.groups||[]).findIndex(g=>g.name===button.dataset.analysisGroup); if (idx>=0) drillGroup(idx); return; }
      if (button.dataset.comparisonRow !== undefined) { drillComparisonRow(Number(button.dataset.comparisonRow), button.dataset.comparisonPrevious==='true'); return; }
      if (button.id === 'clearAnalysisScope') { local.analysisBase = {}; renderInsightsBody(); return; }
      if (button.id === 'clearOrgAnalysis') {
        local.orgAnalysis = null;
        local.insightsControlsBuilt = false;
        renderInsightsBody();
        return;
      }
    };
    pageRoot.addEventListener('click', onClick);
    const onComparisonChange = event => {
      if (event.target.id === 'insComparisonUnit') {
        local.comparisonUnit = event.target.value;
        if (local.comparisonUnit !== 'follow' && local.comparisonAnchor === null) {
          const end = $('#insightsTo').value, asOf = today();
          local.comparisonAnchor = validDate(end) && end <= asOf ? end : asOf;
        }
      }
      else if (event.target.id === 'insComparisonDate') {
        const date = event.target.value;
        local.comparisonAnchor = date;
      } else return;
      renderInsightsBody();
    };
    pageRoot.addEventListener('change', onComparisonChange);
    const cleanup = () => {
      pageRoot.removeEventListener('click', onClick);
      pageRoot.removeEventListener('change', onComparisonChange);
    };
    cleanups.push(cleanup);
    return [cleanup];
  }

  function render(params) {
    const version = ++renderVersion;
    if (disposed || version !== renderVersion) return;
    if (params?.month !== routeMonth) {
      routeMonth = params?.month;
      local.insightsControlsBuilt = false;
      local.orgAnalysis = null;
    }
    renderInsightsBody();
  }

  function unmount() {
    if (trendTooltipCleanup) { try { trendTooltipCleanup(); } catch { /* 清理失败不阻断 */ } trendTooltipCleanup = null; }
    host().QingZhangAnalytics?.clearCharts?.();
    if (local.orgAnalysis) $('#insightsBody')?.replaceChildren();
    local.orgAnalysis = null;
    local.analysisResult = null;
    disposed = true;
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() { return false; }

  return { id: 'insights', mount, render, unmount, hasDraft, local, drillGroup, drillComparisonRow, renderInsights: renderInsightsBody };
}
