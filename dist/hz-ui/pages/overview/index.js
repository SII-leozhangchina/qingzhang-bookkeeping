// =========================================================
// pages/overview/index.js — 总览页（hz-ui-app.js renderOverview :1396-1448 迁入）
//
// 迁移范围（本文件）：
//  - renderOverview（:1396-1448 模板逐字迁入：KPI 四卡 / 收支趋势 / 支出
//    构成条 / 最近交易 / demo notice insertAdjacentHTML）。
//  - 页面局部状态：无（overviewCurrency 读取 DOM，手册 §1.3 overview 行）。
//  - 事件：#overviewCurrency change（原 bindUi :4890）迁到页面 mount 的
//    根委托；data-overview-category 构成条下钻（原 handleAction :4611 →
//    setFilters + 跳 transactions）经桥 setFilters 转发 + context.navigate。
//  - clearDemoBtn（data-demo 置换）经桥 prepareRealData/saveAndRender 转发
//    （闭包权威；桥缺席时 no-op 记入 remaining）。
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
const localeOf = () => T().localeOf();
const $ = (selector, scope) => (scope || (typeof document !== 'undefined' ? document : null))?.querySelector(selector);
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
const MINUS = '\u2212'; // 真减号
function money(n, c = 'CNY') { return host().QingZhangCofferLocal.money(n, c); }
function hook() { return host().QingZhangHzUI || null; }
function contextState() {
  const h = hook();
  return (h && typeof h.getState === 'function' ? h.getState() : { transactions: [], accounts: [], categories: [] }) || { transactions: [], accounts: [], categories: [] };
}
function bridge() { return host().QingZhangHzAppPages || {}; }

// hz-kpi 单卡（hz-ui-app.js:631-633 逐字）。
function renderKpi({ icon, label, value, valueCls = '', foot = '', footCls = '' }) {
  return `<div class="hz-kpi"><span class="hz-kpi__label"><span class="hz-i hz-i--${icon}" aria-hidden="true"></span>${esc(label)}</span><span class="hz-kpi__value${valueCls?' '+valueCls:''}">${value}</span>${foot?`<span class="hz-kpi__foot${footCls?' '+footCls:''}">${foot}</span>`:''}</div>`;
}

// hz-hbar 构成条（hz-ui-app.js:636-644 逐字）。
function renderHbars(groups, total, currency, { action = '' } = {}) {
  if (!groups.length) return `<div class="qz-empty">${t('chart.empty.range')}</div>`;
  const max = Math.max(...groups.map(g => g.amount), 1);
  return groups.map(g => {
    const width = Math.max(2, Math.min(100, g.amount/(total||1)*100));
    const pct = total ? (g.amount/total*100).toFixed(1) : '0.0';
    return `<div class="hz-hbar"><button class="hz-textbtn" type="button" style="justify-content:flex-start;font-weight:600" ${action?`${action}="${esc(g.name)}"`:''}>${esc(g.name)}</button><span class="figure" style="font-size:14px">${money(g.amount, currency)}<span class="small hz-muted"> · ${pct}%</span></span><div class="hz-hbar__track"><span style="width:${width}%;background:var(--chart-2)"></span></div></div>`;
  }).join('');
}

// 分类视觉（hz-ui-app.js :40-79 同款纯函数，Home/Review 页共用同形）。
function categoryIcon(name, flow) {
  return host().QingZhangCofferLocal.categoryIcon(name, flow);
}
// 分类图标（用户自定义优先；未自定义维持本页既有默认）。
// 按 flow+label 的查找与图标渲染统一由 coffer-local-core 提供（WeakMap 索引 +
// 原始名称回退 + PNG 归一化缓存）；本页只转发参数，不再本地建索引/缓存。
function categoryIconValue(state, label, flow, rawLabel = label) {
  const core = host().QingZhangCofferLocal;
  return core && typeof core.categoryIconValue === 'function' ? core.categoryIconValue(state, label, flow, rawLabel) : undefined;
}
function categoryIconSpan(label, flow, icon, fallbackSlug) {
  const core = host().QingZhangCofferLocal;
  if (core && typeof core.categoryIconSpan === 'function') return core.categoryIconSpan(label, flow, icon, fallbackSlug);
  // 宿主核心过旧（无共享渲染）：沿用本页既有默认图标，不伪造自选样式。
  return `<span class="hz-i hz-i--${fallbackSlug}" aria-hidden="true"></span>`;
}
function categoryClass(txn) {
  const L = host().QingZhangLedger;
  const flow = L.flowOf(txn);
  if (flow === 'income') return 'hz-cat--in';
  if (flow === 'transfer') return 'hz-cat--tide';
  return '';
}
function categoryView(label, flow, state = contextState()) {
  const CM = host().QingZhangCategoryMigration;
  if (!CM) return { effectiveCategory: label, effectiveParent: label, status: '' };
  const config = (bridge().config) || {};
  return CM.resolve({label, flow}, config, state.categories);
}
function transactionCategory(txn, state = contextState()) { return categoryView(txn.category, host().QingZhangLedger.flowOf(txn), state); }

// hz-txn 单条交易（hz-ui-app.js renderHzTxn :616-628 逐字迁入）。
function renderHzTxn(txn, state = contextState(), { href = '#', sub = null } = {}) {
  const L = host().QingZhangLedger;
  const t = txn;
  const flow = L.flowOf(t);
  const amount = flow === 'transfer' ? Math.abs(t.amount) : t.amount;
  const amountCls = flow === 'income' ? ' hz-amount--in' : '';
  const sign = flow === 'income' ? '+' : flow === 'transfer' ? '' : amount < 0 ? MINUS : '+';
  const catView = transactionCategory(t, state);
  const categoryLabel = catView.effectiveCategory || T().t('common.unclassified');
  // 分类图标：用户自定义优先（effectiveCategory 命中，其次交易原始 category）。
  const icon = categoryIconSpan(categoryLabel, flow, categoryIconValue(state, categoryLabel, flow, t.category), categoryIcon(categoryLabel, flow));
  const subText = sub ?? `${t.currency} · ${t.account}${flow === 'transfer' && t.targetAccount ? ` → ${t.targetAccount}` : ''}`;
  const metaBits = [`${esc(catView.effectiveParent)} · ${esc(t.account)}`];
  if (!t.confirmed) metaBits.push(`<span class="hz-status hz-status--pending"><span class="hz-i hz-i--circle-help" aria-hidden="true"></span>${T().t('status.pending')}</span>`);
  return `<button class="hz-txn" type="button" data-edit="${esc(t.id)}"><span class="hz-cat ${categoryClass(t)}">${icon}</span><span class="hz-txn__main"><span class="hz-txn__title">${esc(t.merchant)}</span><span class="hz-txn__meta">${metaBits.join('')}</span></span><span class="hz-txn__end"><span class="hz-amount${amountCls}">${sign}${money(Math.abs(amount), t.currency)}</span><span class="hz-txn__sub">${esc(subText)}</span></span></button>`;
}

// 趋势 SVG（非 homeFlow 共享轴版；components/chart.js 迁入后的运行时分发）。
function renderTrendSvg(trend) {
  const R = host().QingZhangHzAppRuntime || {};
  if (R.chart && typeof R.chart.renderTrendSvg === 'function') return R.chart.renderTrendSvg(trend);
  return '';
}

// ---------- renderOverview（hz-ui-app.js:1396-1448 模板逐字迁入） ----------
// =========================================================
// 1. 总览
// =========================================================
function renderOverviewBody() {
  const L = host().QingZhangLedger;
  const state = contextState();
  const currency = $('#overviewCurrency')?.value || 'CNY';
  const r = L.range('month');
  const rows = L.filter(state.transactions, { ...r, currency }, state.categories);
  const s = L.summary(rows);
  const totalNet = L.sum(rows.filter(t => L.flowOf(t)==='income').map(t=>t.amount)) - L.sum(rows.filter(t=>L.flowOf(t)==='expense').map(t=>-t.amount));
  const groups = L.group(rows, 'parent', 'expense', state.categories).slice(0, 6);
  const recent = L.sort(state.transactions).slice(0, 6);
  const trend = L.trend(L.filter(state.transactions, { currency }, state.categories), '', '', 'month').slice(-6);

  const body = $('#overviewBody');
  if (!body) return;
  body.innerHTML = `
    <div class="hz-kpis">
      ${renderKpi({ icon:'arrow-up-right', label:t('overview.kpi.expense'), value:money(s.expense, currency), foot:`${s.expenseCount} ${T().lang()==='en'?'entries':'笔'} · ${T().lang()==='en'?'incl. to check':'含待核对交易'}` })}
      ${renderKpi({ icon:'arrow-down-left', label:t('overview.kpi.income'), value:money(s.income, currency), valueCls:'hz-amount--in', foot:`${s.incomeCount} ${T().lang()==='en'?'entries of income':'笔收入'}`, footCls:'hz-amount--in' })}
      ${renderKpi({ icon:'trending-up', label:t('overview.kpi.net'), value:(totalNet>=0?'+':MINUS)+money(Math.abs(totalNet), currency), valueCls: totalNet>=0?'hz-amount--in':'', foot: s.savingsRate===null?t('overview.kpi.net.noratio'):esc(t('overview.net.saved.pct', {p: s.savingsRate.toFixed(1)})) })}
      ${renderKpi({ icon:'list', label:t('overview.kpi.ledger'), value:esc(t('entry.count', {n: state.transactions.length})), foot:esc(t('overview.kpi.ledger.foot', {accounts: state.accounts.length, days: s.activeDays})) })}
    </div>
    <div class="hz-pair">
      <section class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-labelledby="ovFlow">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <h2 class="heading" id="ovFlow">${t('overview.flow')}</h2>
          <span class="small hz-muted">${r.from} — ${r.to} · ${esc(currency)}</span>
        </div>
        <div style="display:flex;gap:28px;flex-wrap:wrap">
          <span style="display:flex;flex-direction:column;gap:2px"><span class="small hz-muted" style="display:flex;align-items:center;gap:6px"><i style="width:10px;height:10px;border-radius:3px;background:var(--chart-1)"></i>${t('overview.flow.in')}</span><span class="figure-lg">${money(s.income, currency)}</span></span>
          <span style="display:flex;flex-direction:column;gap:2px"><span class="small hz-muted" style="display:flex;align-items:center;gap:6px"><i style="width:10px;height:10px;border-radius:3px;background:var(--chart-2)"></i>${t('overview.flow.out')}</span><span class="figure-lg">${money(s.expense, currency)}</span></span>
          <span style="display:flex;flex-direction:column;gap:2px"><span class="small hz-muted">${t('overview.flow.net')}</span><span class="figure-lg" style="color:var(--inflow)">${(totalNet>=0?'+':MINUS)+money(Math.abs(totalNet), currency)}</span></span>
        </div>
        ${renderTrendSvg(trend)}
      </section>
      <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="ovCats">
        <h2 class="heading" id="ovCats">${t('overview.cats')}</h2>
        ${renderHbars(groups, s.expense, currency, { action:'data-overview-category' })}
      </section>
    </div>
    <section class="hz-card" style="padding:18px 22px 8px" aria-labelledby="ovRecent">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px">
        <h2 class="heading" id="ovRecent">${t('overview.recent')}</h2>
        <button class="hz-textbtn" type="button" data-view="transactions">${t('overview.recent.seeall')}<span class="hz-i hz-i--chevron-right hz-i--sm" aria-hidden="true"></span></button>
      </div>
      <div class="hz-txns">
        ${recent.length ? recent.map(txn => renderHzTxn(txn, state)).join('') : `<div class="qz-empty">${t('overview.recent.empty')}</div>`}
      </div>
    </section>
  `;
  if (state.demo && !$('#hzDemoNotice')) {
    body.insertAdjacentHTML('afterbegin', `<div class="hz-notice" id="hzDemoNotice" role="status"><span class="hz-i hz-i--info" aria-hidden="true"></span><span><strong>${t('overview.demo.notice')}</strong>${t('overview.demo.note')}</span><button class="hz-textbtn" type="button" id="clearDemoBtn" style="align-self:center">${t('overview.demo.clear')}</button></div>`);
  } else if (!state.demo) {
    $('#hzDemoNotice')?.remove();
  }
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  const local = {}; // overview 无跨渲染局部（currency 读 DOM）
  let disposed = false;
  let renderVersion = 0;
  const cleanups = [];

  function mount(root) {
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#overviewView') : null);
    if (!pageRoot) return [];
    // 币种 select（原 bindUi :4890 #overviewCurrency 绑定）+ 构成条下钻
    // （原 handleAction :4611 data-overview-category → setFilters + 跳
    // transactions）+ clearDemoBtn（:4713）+ data-view 跳转：页面根委托。
    const onChange = event => {
      if (disposed) return;
      if (event.target.id === 'overviewCurrency') { render({}); return; }
    };
    const onClick = event => {
      if (disposed) return;
      const button = event.target.closest ? event.target.closest('button, a[data-view]') : null;
      if (!button) return;
      const b = bridge();
      if (button.dataset.overviewCategory) {
        if (b.setFilters) b.setFilters({...host().QingZhangLedger.range('month'), currency:$('#overviewCurrency')?.value||'CNY', flow:'expense', parent:'expense|'+button.dataset.overviewCategory});
        context.navigate({ view: 'transactions', params: {} });
        return;
      }
      if (button.id === 'clearDemoBtn') { if (b.clearDemoFlow) b.clearDemoFlow(); return; }
      if (button.dataset.view) { context.navigate({ view: button.dataset.view, params: {} }); return; }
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

  function render(params) {
    const version = ++renderVersion;
    if (disposed || version !== renderVersion) return;
    renderOverviewBody();
  }

  function unmount() {
    disposed = true;
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() { return false; }

  return { id: 'overview', mount, render, unmount, hasDraft, local, renderOverview: renderOverviewBody };
}
