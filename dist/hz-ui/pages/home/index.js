// =========================================================
// pages/home/index.js — Home 页（hz-ui-app.js renderHome :997-1200 迁入）
//
// 迁移范围（本文件）：
//  - renderHome（:997-1200 模板逐字迁入：KPI/期间段控/视图三档/粒度与
//    custom 日期行/stats/图表/Needs you/Recent activity/Your groups/
//    上月结算卡）。
//  - homeDayLabel（:989-996）；homeUnitText（:987）。
//  - homePeriodRange/resolveHomeUnit 转发（:985-986）→ CofferLocal。
//  - 页面局部状态（:906-909 homeFlowPeriod/homeFlowUnit/homeCustomFrom/
//    homeCustomTo/homeFlowView）→ 本目录 local.js（页面实例）。
//  - 事件（原 bindUi :4823-4826 的 homeUnitSelect/homeCustomFrom/To 分支 +
//    handleAction :4499-4500 的 d.homePeriodValue/d.homeViewValue）迁到
//    页面根委托（mount 一次绑定，render 重建内容零重复绑定）。
//
// 测试钉死（tests/coffer-local.test.mjs:262-299、:798-814、:1179-1243）：
//  - `if (event.target.id === 'homeUnitSelect') { homeFlowUnit = event.target.value; renderHome(); }`
//    与 custom 分支的源码形状逐字保留（:322-323 断言）。
//  - `if (d.homeViewValue) { homeFlowView = d.homeViewValue; renderHome(); return; }`
//    （:809）、`view:homeFlowView }`（:810）、
//    `bindHomeFlowChart(chartWrap.querySelector('.qz-home-flow'), chartPoints, currency, homeFlowView)`
//    （:811）逐字保留。
//  - renderHome 段落（homeSource 切片 :1173-1177）依赖文件内顺序：
//    `// 0. Home` 段注释头 + `// Wallet` 段终点——本文件保持同形注释锚点
//    （见文件尾）。
//
// 依赖：图表原语 renderTrendSvg/bindHomeFlowChart 迁入 components/chart.js
// （同一 readAppSource 拼接内，vm 切片执行以本文件内的具名函数为准——
// 本文件从 window.QingZhangHzAppRuntime.chart 分发（运行时由 pages.js 装配），
// 沙箱切片执行时 chartApi 提供者仍是 chart.js 的导出函数本体）。
//
// §7 零相对依赖：不 import 兄弟模块；依赖来自 window.QingZhang* 与注入 context。
// =========================================================

// =========================================================
// 0. Home（Coffer 原版首页：真实数据的 KPI/收支趋势/最近交易；无后端的板块置灰占位）
// =========================================================
import { createLocal } from './local.js';

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
const T = () => host().QingZhangI18n;
const t = (key, params) => T().t(key, params);
const localeOf = () => T().localeOf();
const $ = (selector, scope) => (scope || (typeof document === 'undefined' ? null : document)).querySelector(selector);
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
const MINUS = '\u2212'; // 真减号
// 金额格式化按币种缓存：Intl.NumberFormat 构造是逐笔热点，同币种格式器
// 可复用（精度规则与 CofferLocal.money 一致：JPY/IDR 零小数，其余两位；
// 非法币种代码回退 CNY）。
const moneyFormats = new Map();
function money(n, c = 'CNY') {
  const code = /^[A-Z]{3}$/.test(c) ? c : 'CNY';
  let format = moneyFormats.get(code);
  if (!format) {
    const digits = host().QingZhangCofferLocal.amountDigits(code);
    format = new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    moneyFormats.set(code, format);
  }
  return `${code} ${format.format(Number(n) || 0)}`;
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function hook() { return host().QingZhangHzUI || null; }
// 渲染路径的只读快照：优先 store.rawState()（权威引用，页面绝不改写），
// 避免 getState() 的全账本深拷贝——首页每笔渲染都取一次快照时是 O(笔数×账本)
// 热点。store 缺席（vm/兼容宿主）时回落钩子快照，语义不变。
function contextState(context) {
  const store = (context && context.store) || host().QingZhangHzAppRouter?.store;
  if (store && typeof store.rawState === 'function') {
    const raw = store.rawState();
    if (raw) return raw;
  }
  const h = hook();
  return (h && typeof h.getState === 'function' ? h.getState() : { transactions: [], accounts: [], categories: [] }) || { transactions: [], accounts: [], categories: [] };
}
function settingsOf(context) {
  const store = context && context.store;
  if (store && typeof store.getSettings === 'function') return store.getSettings();
  try {
    const raw = (typeof localStorage !== 'undefined' ? localStorage : null)?.getItem?.('qzcoffer-settings');
    const data = raw ? JSON.parse(raw) : {};
    return { theme:'light', reduceMotion:false, hideAmounts:false, textSize:'normal', dateFormat:'d', weekStart:1, language:'zh', ...data };
  } catch { return { dateFormat:'d' }; }
}
// localDevMode 经 HzAppRouter.store.getSyncFlags（闭包可见面）。
function supportsServerFeatures() {
  const holder = host().QingZhangHzAppRouter;
  const flags = holder?.store?.getSyncFlags();
  return Boolean(flags?.localDevMode || flags?.syncMode === 'cloud');
}
// groupMode/orgMode 兼容批次经 window.QingZhangHzAppPages 注入（闭包权威）；
// 缺席时如实空态（groupCount null → notconnected 文案，不编造数据）。
function groupModeOf() {
  const bridge = host().QingZhangHzAppPages;
  return (bridge && bridge.groupMode) || { current: null, groupCount: null, inviteCount: 0 };
}
function orgModeOf() {
  const bridge = host().QingZhangHzAppPages;
  return (bridge && bridge.orgMode) || { orgCount: null, inviteCount: 0 };
}
function initialsOf(text) { return String(text || 'U').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || 'U'; }

// ---------- 分类视觉（hz-ui-app.js :40-79 同款纯函数） ----------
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
function categoryClass(t) {
  const L = host().QingZhangLedger;
  const flow = L.flowOf(t);
  if (flow === 'income') return 'hz-cat--in';
  if (flow === 'transfer') return 'hz-cat--tide';
  return '';
}
// 分类兼容视图（hz-ui-app.js :605-606 语义；config 经桥注入，缺席时直通）。
// state 由 renderHome 一次取得后向下传参，逐笔解析不再重取账本。
function categoryView(label, flow, state) {
  const CM = host().QingZhangCategoryMigration;
  if (!CM) return { effectiveCategory: label, effectiveParent: label, status: '' };
  const bridge = host().QingZhangHzAppPages;
  const config = (bridge && bridge.config) || {};
  return CM.resolve({label, flow}, config, state.categories);
}
// 每轮渲染的分类解析缓存：CM.resolve 是纯函数（label/flow/config/categories
// 决定输出），同一分类在 Recent activity 与上月分类条形里被反复解析是重复
// 热点。缓存 Map 由 renderHome 每轮新建、随渲染调用链传参，渲染结束即丢弃
// ——分类/配置被原地更新或切换账号后，下一轮天然按新数据重解析，无陈旧残留。
function transactionCategory(txn, state, cache) {
  const CM = host().QingZhangCategoryMigration;
  const flow = host().QingZhangLedger.flowOf(txn);
  if (!CM) return { effectiveCategory: txn.category, effectiveParent: txn.category, status: '' };
  if (!cache) return categoryView(txn.category, flow, state);
  const key = `${flow}|${txn.category}`;
  let view = cache.get(key);
  if (view === undefined) {
    view = categoryView(txn.category, flow, state);
    cache.set(key, view);
  }
  return view;
}

// hz-txn 单条交易（hz-ui-app.js renderHzTxn :616-628 逐字迁入；state/cache
// 传参供分类解析，避免逐笔重取账本）。
function renderHzTxn(t, state, cache, { href = '#', sub = null } = {}) {
  const L = host().QingZhangLedger;
  const flow = L.flowOf(t);
  const amount = flow === 'transfer' ? Math.abs(t.amount) : t.amount;
  const amountCls = flow === 'income' ? ' hz-amount--in' : '';
  const sign = flow === 'income' ? '+' : flow === 'transfer' ? '' : amount < 0 ? MINUS : '+';
  const categoryView = transactionCategory(t, state, cache);
  const categoryLabel = categoryView.effectiveCategory || T().t('common.unclassified');
  // 分类图标：用户自定义优先（effectiveCategory 命中，其次交易原始 category）。
  const icon = categoryIconSpan(categoryLabel, flow, categoryIconValue(state, categoryLabel, flow, t.category), categoryIcon(categoryLabel, flow));
  const subText = sub ?? `${t.currency} · ${t.account}${flow === 'transfer' && t.targetAccount ? ` → ${t.targetAccount}` : ''}`;
  const metaBits = [`${esc(categoryView.effectiveParent)} · ${esc(t.account)}`];
  if (!t.confirmed) metaBits.push(`<span class="hz-status hz-status--pending"><span class="hz-i hz-i--circle-help" aria-hidden="true"></span>${T().t('status.pending')}</span>`);
  return `<button class="hz-txn" type="button" data-edit="${esc(t.id)}"><span class="hz-cat ${categoryClass(t)}">${icon}</span><span class="hz-txn__main"><span class="hz-txn__title">${esc(t.merchant)}</span><span class="hz-txn__meta">${metaBits.join('')}</span></span><span class="hz-txn__end"><span class="hz-amount${amountCls}">${sign}${money(Math.abs(amount), t.currency)}</span><span class="hz-txn__sub">${esc(subText)}</span></span></button>`;
}

// Home 期间预设与粒度解析：纯函数来自 coffer-local-core（vm 测试直接覆盖）。
const homePeriodRange = (period, custom) => window.QingZhangCofferLocal.homePeriodRange(period, today(), custom);
const resolveHomeUnit = (unit, from, to) => window.QingZhangCofferLocal.resolveHomeUnit(unit, from, to);
const homeUnitText = unit => unit === 'day' ? t('home.flow.unit.day') : unit === 'week' ? t('home.flow.unit.week') : t('home.flow.unit.month');
// Home Recent activity 日期组标签（原版 hz-dayhead 左列）：Today/Yesterday 之外按 dateFormat 设置格式化（与 cofferDate 同三档）。
function homeDayLabel(date, settings) {
  const L = host().QingZhangLedger;
  if (date === today()) return T().lang() === 'en' ? 'Today' : '今天';
  if (date === L.dayOffset(today(), -1)) return T().lang() === 'en' ? 'Yesterday' : '昨天';
  const d = new Date(date + 'T12:00:00');
  if (settings.dateFormat === 'i') return date;
  if (settings.dateFormat === 'm') return d.toLocaleDateString(T().lang() === 'en' ? 'en-US' : 'zh-CN', { day: 'numeric', month: 'short', year: 'numeric' });
  return d.toLocaleDateString(localeOf(), { day: 'numeric', month: 'short', year: 'numeric' });
}

function renderHomeFlow(local, state, currency) {
  const L = host().QingZhangLedger;
  const periodWrap = $('#homeFlowPeriod');
  if (periodWrap) {
    const opts = [['15d', t('home.period.15d')],['month', t('home.period.month')],['3m', t('home.period.3m')],['all', t('home.period.all')],['custom', t('home.period.custom')]];
    periodWrap.innerHTML = opts.map(([k,label]) => `<button class="hz-seg__item ${local.homeFlowPeriod===k?'is-active':''}" role="radio" aria-checked="${local.homeFlowPeriod===k}" tabindex="${local.homeFlowPeriod===k?0:-1}" style="min-height:32px;font-size:13px" data-home-period="${k}" data-home-period-value="${k}">${label}</button>`).join('');
  }
  // 视图切换段控（用户指定只保留三档，无双轴默认档）：Money in（默认）/ Money out / Balance（累计净额）。
  const viewWrap = $('#homeFlowView');
  if (viewWrap) {
    const viewOpts = [['money-in', t('home.view.moneyin')],['money-out', t('home.view.moneyout')],['balance', t('home.view.balance')]];
    viewWrap.innerHTML = viewOpts.map(([k,label]) => `<button class="hz-seg__item ${local.homeFlowView===k?'is-active':''}" role="radio" aria-checked="${local.homeFlowView===k}" tabindex="${local.homeFlowView===k?0:-1}" style="min-height:32px;font-size:13px" data-home-view="${k}" data-home-view-value="${k}">${label}</button>`).join('');
  }
  // 粒度选择 + Custom 自选范围行（元素在 app.html，custom 档才显示日期输入）。
  const unitSelect = $('#homeUnitSelect');
  if (unitSelect) unitSelect.value = local.homeFlowUnit;
  const customWrap = $('#homeCustomRange');
  if (customWrap) {
    customWrap.hidden = local.homeFlowPeriod !== 'custom';
    customWrap.classList.toggle('qz-hidden', local.homeFlowPeriod !== 'custom');
    const fromInput = $('#homeCustomFrom'), toInput = $('#homeCustomTo');
    if (fromInput && fromInput.value !== local.homeCustomFrom) fromInput.value = local.homeCustomFrom;
    if (toInput && toInput.value !== local.homeCustomTo) toInput.value = local.homeCustomTo;
  }
  const statsWrap = $('#homeFlowStats');
  const chartWrap = $('#homeFlowChart');
  if (statsWrap && chartWrap) {
    // 15d=L.dayOffset(today,-14)~today；3m=当月 1 日前推 2 个月（ledger-core 无 quarter 预设）。
    const range = homePeriodRange(local.homeFlowPeriod, { from: local.homeCustomFrom, to: local.homeCustomTo });
    const customBad = local.homeFlowPeriod === 'custom' && (!range.from || !range.to || range.from > range.to);
    const rows = customBad ? [] : L.filter(state.transactions, { ...range, currency }, state.categories);
    const s = L.summary(rows);
    const totalNet = s.income - s.expense;
    statsWrap.innerHTML = `
      <span style="display:flex;flex-direction:column;gap:2px"><span class="small hz-muted" style="display:flex;align-items:center;gap:6px"><i style="width:10px;height:10px;border-radius:3px;background:var(--chart-1)"></i>${t('home.stats.in')}</span><span class="figure-lg">${money(s.income, currency)}</span></span>
      <span style="display:flex;flex-direction:column;gap:2px"><span class="small hz-muted" style="display:flex;align-items:center;gap:6px"><i style="width:10px;height:10px;border-radius:3px;background:var(--chart-2)"></i>${t('home.stats.out')}</span><span class="figure-lg">${money(s.expense, currency)}</span></span>
      <span style="display:flex;flex-direction:column;gap:2px"><span class="small hz-muted">${t('home.stats.left')}</span><span class="figure-lg" style="color:var(--inflow)">${(totalNet>=0?'+':MINUS)+money(Math.abs(totalNet), currency)}</span></span>`;
    // 粒度：auto 按跨度（≤45 天 day、≤180 天 week、更长 month），锁定档直接用。
    const unit = resolveHomeUnit(local.homeFlowUnit, range.from, range.to);
    if (customBad) {
      // 空值与 from>to 分开提示：刚切到 custom 还没填日期不应报「From 不能晚于 To」。
      const msg = (!range.from || !range.to)
        ? t('home.custom.need')
        : t('home.custom.invalid');
      chartWrap.innerHTML = `<p class="small hz-muted" style="margin:0;grid-column:1/-1">${msg}</p>`;
    } else {
      const fallback = L.trend(L.filter(state.transactions, { currency }, state.categories), '', '', 'month');
      let trend = (range.from && range.to)
        ? L.trend(L.filter(state.transactions, { currency }, state.categories), range.from, range.to, unit)
        : fallback.slice(local.homeFlowPeriod === 'month' ? -12 : undefined);
      if (local.homeFlowPeriod === 'month') trend = trend.filter(p => unit === 'day' ? p.date >= L.range('month').from : p.date >= L.range('month').from.slice(0, 7));
      // 3m 档不再 slice(-3)：auto 粒度按周聚合（约 10 桶），截断会把趋势压成最近 3 周。
      const chartPoints = trend.length ? trend : fallback;
      chartWrap.innerHTML = renderTrendSvg(chartPoints, { unit, homeFlow:true, currency, view:local.homeFlowView });
      bindHomeFlowChart(chartWrap.querySelector('.qz-home-flow'), chartPoints, currency, local.homeFlowView);
    }
  }
}

// ---------- renderHome（hz-ui-app.js:997-1200 模板逐字迁入） ----------
function renderHome(local, context) {
  const L = host().QingZhangLedger;
  // 单次 render 只取一次账本快照；KPI/趋势/Recent/上月卡全部向下传参复用。
  const state = contextState(context);
  // 本轮分类解析缓存（flow|label → 视图）：渲染结束即丢弃，不跨轮残留。
  const categoryCache = new Map();
  const settings = settingsOf(context);
  const currency = state.transactions.find(t => t.currency)?.currency || 'CNY';
  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 5 ? t('home.greeting.latenight') : hour < 12 ? t('home.greeting.morning') : hour < 18 ? t('home.greeting.afternoon') : t('home.greeting.evening');
  const auth = context?.store?.getSyncFlags?.().localDevMode ? host().QingZhangLocalDevAuth : host().QingZhangAuth;
  const user = auth?.currentUser?.();
  const userName = user?.name?.split('（')[0] || user?.email || '';
  const dateEl = $('#homeDateLabel'); if (dateEl) dateEl.textContent = now.toLocaleDateString(localeOf(), { weekday:'long', day:'numeric', month:'long' });
  const titleEl = $('#homeTitle'); if (titleEl) titleEl.textContent = userName ? `${greeting}, ${userName}` : greeting;
  const lastMonth = L.range('lastMonth');
  const lastMonthName = new Date(lastMonth.from + 'T12:00:00').toLocaleDateString(localeOf(), { month: 'long' });
  const kpiWrap = $('#homeKpis');
  if (kpiWrap) {
    // Your money（账户余额口径，与 Wallet 卡一致）/ Spent this month 有真实数据；Owed to you / Scout's wallet 无后端，置灰。
    const r = L.range('month');
    const rows = L.filter(state.transactions, { ...r, currency }, state.categories);
    const s = L.summary(rows);
    const pending = state.transactions.filter(t => !t.confirmed).length;
    // Your money：可见账户余额合计（L.balances 逐事件累计 openingBalance+流水，renderWallet 同款口径）。
    // 多币种沿用 Wallet mainBalance 规则：单币种直接合计，多币种取 CNY 合计，外币余额进 value title 注明。
    const visible = L.balances(state.accounts, state.transactions, today()).filter(a => !a.hidden);
    const byCurrency = new Map();
    for (const a of visible) {
      if (!byCurrency.has(a.currency)) byCurrency.set(a.currency, []);
      byCurrency.get(a.currency).push(a);
    }
    const mainCurrency = byCurrency.size === 1 ? [...byCurrency.keys()][0] : 'CNY';
    const mainAccounts = visible.filter(a => a.currency === mainCurrency);
    const hasMoney = mainAccounts.length > 0;
    const balanceNow = hasMoney ? L.sum(mainAccounts.map(a => a.balance)) : 0;
    // 较上月变化 = 同口径余额差（现在 vs 上月末）；今天恰为上月末次日时即上月净结余（原版 +¥3,468.00 since September 同义）。
    const balanceThen = hasMoney ? L.sum(L.balances(mainAccounts, state.transactions, lastMonth.to).map(a => a.balance)) : 0;
    const balanceDelta = balanceNow - balanceThen;
    const otherMoney = [...byCurrency.entries()].filter(([c]) => c !== mainCurrency)
      .map(([c, list]) => money(L.sum(list.map(a => a.balance)), c)).join('，');
    const valueTitle = hasMoney ? (otherMoney ? t('home.kpi.mymoney.alt', {other: otherMoney}) : '') : t('home.kpi.mymoney.none');
    const deltaText = balanceDelta > 0 ? `+${money(balanceDelta, mainCurrency)}` : balanceDelta < 0 ? `${MINUS}${money(-balanceDelta, mainCurrency)}` : money(0, mainCurrency);
    const deltaColor = balanceDelta > 0 ? ' style="color:var(--inflow)"' : '';
    const deltaFoot = hasMoney
      ? `<span class="hz-i hz-i--${balanceDelta < 0 ? 'trending-down' : 'trending-up'} hz-i--sm" aria-hidden="true"></span>${esc(t('home.stats.since', {delta: deltaText, month: lastMonthName}))}`
      : '—';
    // Owed to you KPI：跨组正净额合计。多币种组的净额不能直接相加（与 renderTogether 的
    // sameCurrency 守卫同一口径），此时显示 '—' 并在 title 注明，不按主页币种硬算。
    const groupsAvailable = supportsServerFeatures();
    const groupMode = groupModeOf();
    const homeOwedKpi = () => {
      if (!groupsAvailable) return { value: '—', foot: T().lang()==='en' ? 'Group splitting requires a connected account' : '分账需要连接账号', title: T().lang()==='en' ? 'Group splitting requires a connected account' : '分账需要连接账号' };
      const list = groupMode.groupCount;
      if (!Array.isArray(list)) return { value: '—', foot: t('home.kpi.owed.loading'), title: t('home.kpi.owed.title') };
      if (!list.length) return { value: money(0, currency), foot: t('home.kpi.owed.empty'), title: t('home.kpi.owed.title') };
      const groupCurrencies = new Set(list.map(g => g.currency || 'CNY'));
      if (groupCurrencies.size > 1) return { value: '—', foot: t('home.kpi.owed.multi', {n: list.length}), title: t('home.kpi.owed.multititle') };
      const owed = list.reduce((sum, g) => sum + (Number(g.myNet) > 0 ? Number(g.myNet) : 0), 0);
      return { value: money(owed, [...groupCurrencies][0]), foot: t('home.kpi.owed.multi', {n: list.length}), title: t('home.kpi.owed.title') };
    };
    const scoutCount = host().QingZhangBudgetScout?.buildSuggestions(state, state.transactions, now).length;
    kpiWrap.innerHTML = `
      <a class="hz-kpi" href="#/accounts" data-view="accounts" title="${esc(t('home.kpi.mymoney.title'))}" style="text-decoration:none;color:inherit"><span class="hz-kpi__label"><span class="hz-i hz-i--lock"></span>${t('home.kpi.mymoney')}</span><span class="hz-kpi__value"${valueTitle ? ` title="${esc(valueTitle)}"` : ''}>${hasMoney ? money(balanceNow, mainCurrency) : '—'}</span><span class="hz-kpi__foot"${deltaColor}${hasMoney ? '' : ` title="${esc(t('home.kpi.mymoney.nochg'))}"`}>${deltaFoot}</span></a>
      <a class="hz-kpi" href="#/transactions" data-view="transactions" title="${esc(t('home.kpi.spent.title'))}" style="text-decoration:none;color:inherit"><span class="hz-kpi__label"><span class="hz-i hz-i--receipt"></span>${esc(t('home.kpi.spent', {month: now.toLocaleDateString(localeOf(), {month:'long'})}))}</span><span class="hz-kpi__value">${money(s.expense, currency)}</span><span class="hz-kpi__foot">${esc(t('home.kpi.spent.entries', {n: s.expenseCount}))}${pending ? esc(t('home.kpi.spent.pending', {n: pending})) : ''}</span></a>
      <a class="hz-kpi" href="#/together" data-view="together" title="${esc(homeOwedKpi().title)}" style="text-decoration:none;color:inherit"><span class="hz-kpi__label"><span class="hz-i hz-i--users"></span>${t('home.kpi.owed')}</span><span class="hz-kpi__value" style="color:var(--inflow)">${homeOwedKpi().value}</span><span class="hz-kpi__foot">${esc(homeOwedKpi().foot)}</span></a>
      <a class="hz-kpi" href="#/budgets" data-view="budgets" style="background:var(--agent-soft);border-color:transparent;color:inherit;text-decoration:none"><span class="hz-kpi__label"><span class="hz-i hz-i--compass" aria-hidden="true"></span>${t('budgets.scout.title')}</span><span class="hz-kpi__value">${scoutCount ?? '—'}</span><span class="hz-kpi__foot">${t('mm.tabs.budgets')}</span></a>`;
  }
  renderHomeFlow(local, state, currency);
  // Needs you（右侧卡，恢复）：与 Inbox 的 Entries to check 同口径——未确认交易最近 5 笔，Review 跳 review 视图。
  const needsWrap = $('#homeNeedsList');
  if (needsWrap) {
    const pending = L.sort(state.transactions.filter(L.isInboxPending));
    const count = $('#homeNeedsCount'); if (count) count.textContent = String(pending.length);
    needsWrap.innerHTML = pending.length ? pending.slice(0, 5).map(txn => {
      // 分类图标：显示文案保持原始分类（不改文案），图标优先按映射后标签查用户图标。
      const flow = L.flowOf(txn);
      const mappedLabel = transactionCategory(txn, state, categoryCache).effectiveCategory || txn.category;
      const icon = categoryIconSpan(mappedLabel, flow, categoryIconValue(state, mappedLabel, flow, txn.category), categoryIcon(txn.category, flow));
      return `
      <div style="display:grid;grid-template-columns:40px minmax(0,1fr) auto;gap:12px;align-items:center;padding:12px 0;border-top:1px solid var(--line)">
        <span class="hz-cat hz-cat--sm ${categoryClass(txn)}" style="width:40px;height:40px">${icon}</span>
        <span style="min-width:0"><span style="display:block;font:600 15px/20px var(--font-sans)">${esc(txn.merchant)}</span><span style="display:block;font:400 13px/18px var(--font-sans);color:var(--ink-muted)">${esc(txn.category)} · ${esc(t('home.needsyou.hint'))}</span></span>
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-inbox-review="1">${t('home.needsyou.review')}</button>
      </div>`;
    }).join('')
      : `<p class="small hz-muted" style="margin:0;padding:12px 0">${t('home.needsyou.empty')}</p>`;
  }
  const recentWrap = $('#homeRecent');
  if (recentWrap) {
    // 原版 Recent activity（:75-89）：hz-dayhead 日期分组 + hz-txns 组容器；See all 在 app.html（#homeSeeAll）。
    const recent = L.sort(state.transactions).slice(0, 6);
    if (!recent.length) {
      recentWrap.innerHTML = `<div class="qz-empty">${t('home.recent.empty')}</div>`;
    } else {
      const dayGroups = [];
      for (const t of recent) {
        const group = dayGroups.find(g => g.date === t.date);
        if (group) group.items.push(t); else dayGroups.push({ date: t.date, items: [t] });
      }
      recentWrap.innerHTML = dayGroups.map(g => {
        // 右列小计 = 该日全部交易的净额（in−out，与 L.summary 同口径；转账不计）；今天=上月末次日时即「该日净结余」。
        // 原版样例 −¥3,225.86 = 当日 5 笔（含 +201.46 收入）代数和，故按净额而非纯支出合计。
        const dayTxns = state.transactions.filter(t => t.date === g.date);
        const mixed = new Set(dayTxns.map(t => t.currency)).size > 1;
        const inCurrency = dayTxns.filter(t => t.currency === currency);
        const dayNet = L.sum(inCurrency.filter(t => L.flowOf(t) === 'income').map(t => t.amount))
          - L.sum(inCurrency.filter(t => L.flowOf(t) === 'expense').map(t => -t.amount));
        const subtotal = (dayNet > 0 ? '+' : dayNet < 0 ? MINUS : '') + money(Math.abs(dayNet), currency);
        return `<div class="hz-dayhead"><span>${esc(homeDayLabel(g.date, settings))}</span><span${mixed ? ` title="${esc(t('tx.daysummary.mixed', {currency}))}"` : ''}>${subtotal}</span></div><div class="hz-txns">${g.items.map(txn => renderHzTxn(txn, state, categoryCache)).join('')}</div>`;
      }).join('');
    }
  }
  const groupsWrap = $('#homeGroups');
  if (groupsWrap) {
    // Together 已接通分账群组（Group）与组织（Community）：显示两者实际数量并指向 together 视图。
    const groupsAvailable = supportsServerFeatures();
    const groupMode = groupModeOf();
    const orgMode = orgModeOf();
    const groupCount = Array.isArray(groupMode.groupCount) ? groupMode.groupCount.length : null;
    const orgCount = Array.isArray(orgMode.orgCount) ? orgMode.orgCount.length : null;
    if (groupsAvailable) {
      // 原版 Home.dc.html:94-96 Your groups 为 hz-li 行（avatars + 标题/副题 + 右侧金额）。
      // 有真实群组列表时按原版行渲染；仅数量已知但列表未载时退回简报空态。
      const groupList = Array.isArray(groupMode.groupCount) ? groupMode.groupCount : null;
      groupsWrap.innerHTML = groupList && groupList.length
        ? groupList.slice(0, 4).map(g => {
          const net = Number(g.myNet) || 0;
          const avatars = (g.members || []).slice(0, 3).map((m, i) => `<span class="hz-avatar hz-avatar--sm hz-avatar--${(i % 4) + 2}">${esc(initialsOf(m.email))}</span>`).join('');
          return `<button class="hz-li" type="button" data-view="together" style="padding:12px 0;min-height:0${groupList.indexOf(g) === 0 ? ';border-top:0' : ''}">${avatars || `<span class="hz-avatar hz-avatar--sm"><span class="hz-i hz-i--users" aria-hidden="true" style="width:55%;height:55%"></span></span>`}<span class="hz-li__main"><span class="hz-li__title">${esc(g.name)}</span><span class="hz-li__sub">${esc(t('home.groups.members', {n: g.memberCount ?? (g.members || []).length, currency: g.currency || 'CNY'}))}</span></span><span class="hz-amount${net > 0 ? ' hz-amount--in' : ''}" style="font-size:15px">${net > 0 ? `+${money(net, g.currency || 'CNY')}` : net < 0 ? `${MINUS}${money(-net, g.currency || 'CNY')}` : '—'}</span></button>`;
        }).join('')
        : groupCount === null && orgCount === null
        ? `<div class="qz-empty" style="opacity:.55">${t('home.groups.notconnected')}</div>`
        : `<div class="qz-empty" style="opacity:.75">${esc(t('home.groups.summary', {groups: groupCount ?? 0, orgs: orgCount ?? 0}))}<button class="hz-textbtn" type="button" data-view="together" style="margin-left:6px">${t('home.groups.view')}</button></div>`;
    } else {
      groupsWrap.innerHTML = orgCount === null
        ? `<div class="qz-empty" style="opacity:.55">${t('home.groups.notconnected')}</div>`
        : `<div class="qz-empty" style="opacity:.75">${T().lang()==='en' ? `Communities ${orgCount} · group splitting requires a connected account` : `社区 ${orgCount} 个 · 分账需要连接账号`}<button class="hz-textbtn" type="button" data-view="together" style="margin-left:6px">${t('home.groups.view')}</button></div>`;
    }
  }
  const monthWrap = $('#homeMonthCard');
  if (monthWrap) {
    const month = lastMonth.from.slice(0, 7);
    const allRows = L.filter(state.transactions, lastMonth, state.categories);
    const budgets = host().QingZhangBudgets?.listBudgets(state, {month}) || [];
    const comparisons = host().QingZhangBudgetStats?.budgetComparison(allRows, budgets) || [];
    const currencies = new Set([...allRows, ...budgets].map(row => row.currency || 'CNY'));
    const summaries = [...currencies].map(code => {
      const spending = L.summary(allRows.filter(row => (row.currency || 'CNY') === code)).expense;
      const planned = comparisons.filter(row => row.currency === code && row.budgetCents !== null);
      const budget = planned.reduce((sum, row) => sum + row.budgetCents, 0);
      const remaining = planned.reduce((sum, row) => sum + row.remainingCents, 0);
      const over = planned.filter(row => row.overspentCents > 0).map(row => row.categoryId || t('mm.budgets.uncategorized'));
      return `<p class="small" style="margin:0">${esc(t('home.month.expense', {amount: money(spending, code)}))}
        ${esc(planned.length ? t('home.month.budget', {budget: money(budget / 100, code), remaining: money(remaining / 100, code)}) : t('home.month.nobudget'))}
        ${over.length ? esc(t('home.month.over', {categories: over.join('、')})) : ''}</p>`;
    });
    const pendingCount = allRows.filter(row => !row.confirmed).length;
    const lmRows = allRows.filter(row => (row.currency || 'CNY') === currency);
    const lmS = L.summary(lmRows);
    const byParent = new Map();
    for (const txn of lmRows.filter(row => L.flowOf(row) === 'expense')) {
      const label = transactionCategory(txn, state, categoryCache).effectiveParent || txn.category || T().t('common.unclassified');
      byParent.set(label, (byParent.get(label) || 0) + (-txn.amount));
    }
    const bars = [...byParent.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount).slice(0, 3);
    const barsHtml = bars.map((g, i) => {
      const width = Math.max(2, Math.min(100, g.amount / (lmS.expense || 1) * 100));
      return `<div class="hz-hbar"><span class="small">${esc(g.name)}</span><span class="figure" style="font-size:14px">${money(g.amount, currency)}</span><div class="hz-hbar__track"><span style="width:${width}%;${i ? 'background:var(--chart-2)' : ''}"></span></div></div>`;
    }).join('');
    monthWrap.innerHTML = `
      <section class="hz-card hz-card--tint" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="homeMonthCardH">
        <h2 class="heading" id="homeMonthCardH">${esc(t('home.month.title', {month: lastMonthName}))}</h2>
        ${allRows.length ? '' : `<p class="small hz-muted">${esc(t('home.month.empty', {month:lastMonthName}))}</p>`}
        ${summaries.join('')}
        ${pendingCount ? `<span class="hz-status hz-status--pending">${esc(t('home.month.pending', {n:pendingCount}))}</span>` : ''}
        ${barsHtml}
        <a class="hz-textbtn" href="#/reports?month=${esc(lastMonth.from.slice(0,7))}">${esc(t('home.month.report', {month: lastMonthName}))}<span class="hz-i hz-i--chevron-right hz-i--sm" aria-hidden="true"></span></a>
      </section>`;
  }
}

// 图表原语（components/chart.js 迁入后的运行时分发；沙箱内本模块自己提供）。
function chartApi() {
  const R = host().QingZhangHzAppRuntime || {};
  if (R.chart && typeof R.chart.renderTrendSvg === 'function') return R.chart;
  return null;
}
function renderTrendSvg(points, opts) {
  const api = chartApi();
  if (api) return api.renderTrendSvg(points, opts);
  return '';
}
function bindHomeFlowChart(el, points, currency, view) {
  const api = chartApi();
  if (api) return api.bindHomeFlowChart(el, points, currency, view);
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  const local = createLocal(); // :906-909 页面局部状态
  let disposed = false;
  let renderVersion = 0;
  const cleanups = [];

  function mount(root) {
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#homeView') : null);
    if (!pageRoot) return [];
    // Bootstrap loads the initial counts. On later visits refresh changes made
    // on Together or Family before showing the cached totals again.
    if (Array.isArray(groupModeOf().groupCount) && supportsServerFeatures() && typeof context.groupFetch === 'function') {
      context.groupFetch('/api/groups').then(result => {
        if (disposed) return;
        const groups = groupModeOf();
        groups.groupCount = result.groups || [];
        groups.inviteCount = result.invitations?.length || 0;
        context.updateInboxBadge?.();
        render({});
      }).catch(() => {
        if (disposed) return;
        groupModeOf().groupCount = null;
        render({});
      });
    }
    // 期间段控 / 视图三档 / data-view 跳转：页面根委托（原 handleAction
    // :4499-4500 的 d.homePeriodValue/d.homeViewValue 分支迁入）。
    function updateFlow() {
      const state = contextState(context);
      renderHomeFlow(local, state, state.transactions.find(tx => tx.currency)?.currency || 'CNY');
      $('#homeFlowChart .qz-home-flow')?.classList.add('qz-flow-changed');
    }
    const onKeyDown = event => {
      const button = event.target.closest?.('[data-home-view-value], [data-home-period-value]');
      if (!button || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      const buttons = [...button.parentElement.querySelectorAll('[role="radio"]')];
      const offset = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : (buttons.indexOf(button) + offset + buttons.length) % buttons.length;
      event.preventDefault();
      buttons[next].click();
    };
    const onClick = event => {
      if (disposed) return;
      const button = event.target.closest ? event.target.closest('button, a[data-view]') : null;
      if (!button) return;
      const d = button.dataset;
      if (d.homePeriodValue || d.homeViewValue) {
        if (d.homePeriodValue) local.homeFlowPeriod = d.homePeriodValue;
        else local.homeFlowView = d.homeViewValue;
        updateFlow();
        const group = d.homePeriodValue ? '#homeFlowPeriod' : '#homeFlowView';
        $(group + ' [aria-checked="true"]')?.focus({preventScroll:true});
        return;
      }
      if (d.inboxReview) { context.navigate({ view: 'review', params: { inbox: '1' } }); return; }
      // Ordinary data-view links bubble to the shell's navigation handler.
    };
    // 粒度 select 与 custom 日期输入：change 委托（原 bindUi :4822-4826 分支迁入，
    // 源码形状 `if (event.target.id === 'homeUnitSelect') { homeFlowUnit = ...; renderHome(); }`
    // 的闭包绑定由兼容批次闭包副本并行执行；页面接管后走本分支）。
    const onChange = event => {
      if (disposed) return;
      if (event.target.id === 'homeUnitSelect') { local.homeFlowUnit = event.target.value; updateFlow(); return; }
      if (event.target.id === 'homeCustomFrom' || event.target.id === 'homeCustomTo') {
        if (local.homeFlowPeriod === 'custom') { local.homeCustomFrom = $('#homeCustomFrom')?.value || ''; local.homeCustomTo = $('#homeCustomTo')?.value || ''; updateFlow(); return; }
      }
    };
    pageRoot.addEventListener('click', onClick);
    pageRoot.addEventListener('change', onChange);
    pageRoot.addEventListener('keydown', onKeyDown);
    const cleanup = () => {
      pageRoot.removeEventListener('click', onClick);
      pageRoot.removeEventListener('change', onChange);
      pageRoot.removeEventListener('keydown', onKeyDown);
    };
    cleanups.push(cleanup);
    return [cleanup];
  }

  function render(params) {
    const version = ++renderVersion;
    if (disposed || version !== renderVersion) return;
    renderHome(local, context);
  }

  function unmount() {
    disposed = true;
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() { return false; }

  return { id: 'home', mount, render, unmount, hasDraft, local, renderHome: () => renderHome(local, context) };
}

// =========================================================
// Wallet（Coffer 原版 Wallet.dc.html 结构，localdev 真实数据）
// =========================================================
