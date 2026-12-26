import { libraryHtml, libraryAction } from './library.js';
// =========================================================
// pages/transactions/index.js — 全部交易页（hz-ui-app.js :1453-2008 迁入）
//
// 迁移范围（本文件）：
//  - renderTransactions（:1898-1901 localdev 分支：renderCofferActivity /
//    renderLegacyTransactions）。
//  - Coffer Activity 域（localdev）：cofferRows/coffeeSummary/cofferDate/
//    cofferEntryHtml/renderCofferActivity（:1603-1666，activityFilters/
//    activitySelected 页面局部）。
//  - legacy 域：filterFields/readFilters/setFilters/filterProblem/
//    filteredRows/refreshFilterOptions/buildAdvancedFilters/renderClauses/
//    currencySummaryHtml/transactionRowHtml/renderLegacyTransactions/
//    renderCalendarHtml（:1453-1576/:1577-1602/:1902-2008，filters/page/
//    ledgerMode/selected/clauses/advancedFiltersBuilt 页面局部）。
//  - 事件：#transactionsBody 的 input/change/click 委托（原 bindUi
//    :4767-4779 迁入）+ 高级筛选构建时的行内绑定（buildAdvancedFilters
//    :1533-1565 原样，挂在每次重建的 details 节点上，随 innerHTML 丢弃——
//    语义与闭包一致）。renderLegacyTransactions 的 dataset.bound 模式
//    （:1966-1974）逐字保留。
//  - 动作（deleteCofferSelection/exportFilteredCsv/undoImport/downloadBackup/
//    batch* / deleteTransactions / deleteCofferSelection 等）仍在闭包
//    （保存闭环/导入撤回是业务算法，§4 不得重写）——经
//    window.QingZhangHzAppPages 桥转发；桥缺席时 no-op 记入 remaining。
//
// 注意：兼容批次闭包仍是运行权威（controller 在闭包钩子在场时经
// legacyRender 分发闭包 renderXxx）。本页 createPage 提供接管实现，
// 桥字段由迁移控制器/后续批次注入。
//
// §7 零相对依赖：不 import 兄弟模块；依赖来自 window.QingZhang* 与注入 context。
// =========================================================

import { createLocal } from './local.js';

// 跨实例 UI 记忆（仅视图态，非账本数据）：controller 在离开视图时销毁页面
// 实例（onNavigate → unmount + delete instances），返回时重建——筛选/页码/
// 勾选/来源行焦点若只存实例 local 会全部丢失。这里按「用户 id + 账户范围」
// 存模块级快照：同用户返回恢复；切换用户/账号后键不同，绝不携带旧账号的
// 视图态。账本数据本身永远读当前权威 state（ID 归属按当前数据校验）。
const viewMemory = new Map();
function memoryKey() {
  const holder = host().QingZhangHzAppRouter;
  const userId = holder?.store?.getSyncFlags?.().currentUserId || '';
  return String(userId);
}

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
const T = () => host().QingZhangI18n;
const t = (key, params) => T().t(key, params);
const localeOf = () => T().localeOf();
const $ = (selector, scope) => (scope || (typeof document === 'undefined' ? null : document)).querySelector(selector);
const $$ = (selector, scope) => Array.from((scope || (typeof document === 'undefined' ? null : document)).querySelectorAll(selector));
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
const MINUS = '\u2212'; // 真减号
// 金额格式化缓存：QingZhangCofferLocal.money 每次调用都会 new
// Intl.NumberFormat（渲染循环里每行至少一次，是本页面最热的重复开销）。
// 输出只由 (数值, 币种) 决定，缓存结果语义不变。
const moneyFormatCache = new Map();
function money(n, c = 'CNY') {
  const value = Number(n) || 0;
  const key = `${c}|${value}`;
  let text = moneyFormatCache.get(key);
  if (text === undefined) {
    text = host().QingZhangCofferLocal.money(value, c);
    if (moneyFormatCache.size > 8000) moneyFormatCache.clear();
    moneyFormatCache.set(key, text);
  }
  return text;
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
// 时间兼容解析：记录可能存「仅时分秒」（导入/夹具 time:"09:30:00"）或
// 「日期+时间」（手动保存 time:"2026-11-02 09:30:00" / ISO）。旧写法
// time.slice(11,19) 对仅时分秒记录取到空串——列表显示空白、详情伪造
// 00:00。这里统一提取 HH:MM:SS；无法解析 → ''（展示层显示占位，不伪造）。
function clockOf(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const match = raw.match(/(?:T|\s|^)(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return '';
  const hh = Number(match[1]), mm = Number(match[2]), ss = Number(match[3] || 0);
  if (hh > 23 || mm > 59 || ss > 59) return '';
  return `${String(hh).padStart(2, '0')}:${match[2]}:${String(ss).padStart(2, '0')}`;
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function hook() { return host().QingZhangHzUI || null; }
// 渲染路径的只读快照：优先 controller 注入的 store.rawState()（权威引用，
// 页面绝不改写），避免 HzUI.getState() 的「store 深拷贝 + 门面再深拷贝」
// ——旧实现每个行/每次分类解析都触发一次全账本 JSON 往返（O(行数×账本)）。
// store 缺席（vm/兼容宿主）时回落钩子快照，语义不变。
function readState() {
  const holder = host().QingZhangHzAppRouter;
  const store = holder && holder.store;
  if (store && typeof store.rawState === 'function') {
    const raw = store.rawState();
    if (raw) return raw;
  }
  const h = hook();
  return (h && typeof h.getState === 'function' ? h.getState() : null) || { transactions: [], accounts: [], categories: [], tags: [], importBatches: [] };
}
function contextState() { return readState(); }
function bridge() { return host().QingZhangHzAppPages || {}; }
function settingsOf(context) {
  const store = context && context.store;
  if (store && typeof store.getSettings === 'function') return store.getSettings();
  try {
    const raw = (typeof localStorage !== 'undefined' ? localStorage : null)?.getItem?.('qzcoffer-settings');
    const data = raw ? JSON.parse(raw) : {};
    return { theme:'light', reduceMotion:false, hideAmounts:false, textSize:'normal', dateFormat:'d', weekStart:1, language:'zh', ...data };
  } catch { return { dateFormat:'d' }; }
}
function supportsServerFeatures() {
  const holder = host().QingZhangHzAppRouter;
  const flags = holder?.store?.getSyncFlags();
  return Boolean(flags?.localDevMode || flags?.syncMode === 'cloud');
}
function hiddenOf() {
  const h = hook();
  return (h && typeof h.getRuntime === 'function' && h.getRuntime) ? h.getRuntime().highlightedEntryId || '' : '';
}
function errorAt(selector, message) {
  const el = typeof document !== 'undefined' ? document.querySelector(selector) : null;
  if (!el) return;
  el.textContent = message || '';
  el.hidden = !message;
}
function toast(message) { const b = bridge(); if (b.toast) b.toast(message); }
function askConfirm(title, message, action) { const b = bridge(); if (b.askConfirm) b.askConfirm(title, message, action); }
function option(value, label, chosen) { return `<option value="${esc(value)}"${value===chosen?' selected':''}>${esc(label)}</option>`; }
function options(select, values, first) {
  if (!select) return;
  const old = select.value;
  select.innerHTML = (first?option('all',first):'')+values.map(v => typeof v==='string'?option(v,v):option(v.value,v.label)).join('');
  if ([...select.options].some(o => o.value===old)) select.value = old;
}
// 布局判定：与 CSS 断点一致（hz/bundle.css：max-width 599px = 手机）。
// 同一时刻只渲染当前屏幕适用的一种布局（桌面表格或手机卡片），不再两套
// DOM 都生成；resize 跨越断点时重绘列表区域并保留勾选/页码（钳制）。
const PHONE_QUERY = '(max-width: 599px)';
function isPhoneLayout() {
  const mm = host().matchMedia;
  try { return Boolean(mm && mm(PHONE_QUERY).matches); } catch { return false; }
}
function flowNames() { return host().QingZhangLedger.flowNames; }
function allCurrencies() {
  const state = contextState();
  return [...new Set(['CNY', ...state.accounts.map(a=>a.currency), ...state.transactions.map(t=>t.currency)])].sort();
}

// ---------- 账户范围（accountId 路由参数） ----------
// 路由是唯一权威：render(params) 每次从 params.accountId 重算 local.accountScope，
// 清除筛选=导航到无参 #/transactions（刷新/前进后退自然还原，无粘滞状态）。
// 行匹配走 ledger-rules.accountMatch：id 优先（转账两条腿都算），无 id 的
// 旧行按 名称+币种 回退（同名不同币种账户互相隔离）。
function scopedAccount(local) {
  if (!local.accountScope) return null;
  return contextState().accounts.find(a => a.id === local.accountScope) || null;
}
function scopeRows(local, rows) {
  const account = scopedAccount(local);
  if (!account) return rows;
  return host().QingZhangLedger.filterByAccount(rows, account);
}
function accountLabel(account) {
  const L = host().QingZhangLedger;
  const masked = L.maskedCardNumber(account.cardNumber || '');
  return `${account.name} (${account.currency||'CNY'})${masked?` · ${masked}`:''}`;
}
// id 型账户下拉（两模式共用）：选项带币种消歧同名账户；变更经导航改路由。
// 390px 手机：label/select 一律可收缩换行（select 加 max-width:100%），
// 长账户名不再把整行撑出视口（原生 select 宽度按最长 option 计量）。
function accountScopeSelectHtml(local) {
  const state = contextState();
  const chosen = local.accountScope || 'all';
  return `<label class="qz-field" style="flex-direction:row;align-items:center;flex-wrap:wrap;gap:8px;min-width:0;max-width:100%;overflow-wrap:anywhere"><span class="qz-label">${esc(t('filter.accountid'))}</span><select class="hz-select" id="accountScopeFilter" style="width:auto;min-height:40px;min-width:0;max-width:100%" aria-label="${esc(t('filter.accountid'))}">${option('all', t('filter.allaccounts2'), chosen)}${state.accounts.map(a => option(a.id, accountLabel(a), chosen)).join('')}</select></label>`;
}
// 范围 chip：账户名+币种+脱敏卡号 + 匹配笔数 + 清除按钮（导航无参路由）。
function accountScopeBannerHtml(local, count) {
  const account = scopedAccount(local);
  const missing = local.accountScope && !account
    ? `<div class="hz-pop-in" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;border:1px solid var(--line);border-radius:var(--radius-md)" role="status"><span class="small">${esc(t('tx.scope.missing'))}</span><button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" id="accountScopeDismiss" aria-label="${esc(t('common.close'))}"><span class="hz-i hz-i--x hz-i--sm" aria-hidden="true"></span></button></div>`
    : '';
  const chip = account
    ? `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;border:1px solid var(--line);border-radius:var(--radius-md);min-width:0;max-width:100%" role="status" aria-live="polite"><span class="hz-chip is-active" style="cursor:default;white-space:normal;overflow-wrap:anywhere;min-width:0;max-width:100%">${esc(t('tx.scope.label', {account: accountLabel(account), n: count}))}</span><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="accountScopeClear"><span class="hz-i hz-i--x hz-i--sm" aria-hidden="true"></span>${esc(t('tx.scope.clear'))}</button></div>`
    : '';
  return missing + chip;
}
// 最近导入时间：每次渲染从 state.importBatches 现算（撤销后自动更新，不缓存）。
// 只计未撤回批次的 max(Date.parse(importedAt))；账户范围下还须至少一笔交易
// 属于该账户（batch.transactionIds ∩ 账户匹配行）。非有限日期→common.unknown；
// 无有效批次→none 文案。
function latestImportHtml(state, account, prefix) {
  const L = host().QingZhangLedger;
  const batches = (Array.isArray(state.importBatches) ? state.importBatches : []).filter(b => !b.undoneAt);
  let candidates = batches;
  if (account) {
    const idsInScope = new Set(state.transactions.filter(txn => L.accountMatch(txn, account)).map(txn => txn.id));
    candidates = batches.filter(b => (b.transactionIds || []).some(id => idsInScope.has(id)));
  }
  const times = candidates.map(b => Date.parse(b.importedAt)).filter(Number.isFinite);
  if (!times.length) return `<p class="small hz-muted" style="margin:0">${esc(t(`${prefix}.latest.none`))}</p>`;
  const time = new Date(Math.max(...times)).toLocaleString(localeOf());
  return `<p class="small hz-muted" style="margin:0">${esc(t(`${prefix}.latest`, {time}))}</p>`;
}
// 来源展示归一：''/null/undefined → 来源未知；'手动' 等原样保留。
function sourceLabel(value) {
  const raw = String(value ?? '').trim();
  return raw || t('common.unknownsource');
}
// 缺失来源判定（normalize 会把 falsy source 默认为 '手动'，数据层无法区分
// 真空与手动——按锁定契约 ''/null/undefined 一律视为未知）。
function isMissingSource(value) {
  return String(value ?? '').trim() === '';
}
// 账户筛选导航：经 router 写 hash（hashchange 承接渲染）；桥缺席时回落
// hook.switchView + 本地镜像（legacy 壳兼容路径）。
function navigateAccountScope(local, accountId, context) {
  const params = accountId ? { accountId } : {};
  const holder = host().QingZhangHzAppRouter;
  if (holder && holder.router && typeof holder.router.navigate === 'function') {
    holder.router.navigate({ view: 'transactions', params });
    return;
  }
  const h = hook();
  if (h && h.switchView) h.switchView('transactions');
  local.accountScope = accountId || '';
  local.accountMissing = false;
  renderTransactions(local, context);
}

// 分类视觉与兼容视图（hz-ui-app.js :40-79 / :605-607 同款）。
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
function categoryView(label, flow) {
  const CM = host().QingZhangCategoryMigration;
  if (!CM) return { effectiveCategory: label, effectiveParent: label, status: '', reason: '' };
  const config = (bridge().config) || {};
  return CM.resolve({label, flow}, config, contextState().categories);
}
function transactionCategory(txn) { return categoryView(txn.category, host().QingZhangLedger.flowOf(txn)); }
// 每轮渲染的分类解析缓存：CM.resolve 是纯函数（label/flow/config/categories
// 决定输出），同一分类在筛选、汇总、每行渲染里被反复解析是重复热点。
// 缓存以本轮 state.categories 引用 + config 引用为界，账本/配置变更即失效；
// 弱引用宿主缺席时退化为每轮新建（Map 生命周期 = 一次渲染调用链）。
let categoryResolveCache = null;
function categoryCacheFor(state) {
  const config = (bridge().config) || null;
  if (!categoryResolveCache || categoryResolveCache.categories !== state.categories || categoryResolveCache.config !== config) {
    categoryResolveCache = { categories: state.categories, config, map: new Map() };
  }
  return categoryResolveCache.map;
}
function cachedCategoryView(txn, state) {
  const CM = host().QingZhangCategoryMigration;
  const flow = host().QingZhangLedger.flowOf(txn);
  if (!CM) return { effectiveCategory: txn.category, effectiveParent: txn.category, status: '', reason: '' };
  const cache = categoryCacheFor(state);
  const key = `${flow}|${txn.category}`;
  let view = cache.get(key);
  if (view === undefined) {
    view = CM.resolve({ label: txn.category, flow }, (bridge().config) || {}, state.categories);
    cache.set(key, view);
  }
  return view;
}
function categoryHint(view) { return view.status === 'mapped' ? t('cat.hint.mapped', {source: view.sourceCategory}) : view.status === 'deferred' ? t('cat.hint.deferred') : ''; }
function categoriesFor(flow, includeHidden = false) {
  const b = bridge();
  return (b && typeof b.categoriesFor === 'function') ? b.categoriesFor(flow, includeHidden) : [];
}
// 单层分类选项：扁平列表按资金方向分组（optgroup 标签 = 支出/收入方向名，
// 不再是旧父级）；flow 给定时只列该方向。退款是普通 income 分类，自然可选。
function categoryOptions(flow, current='', valuesAsKeys=false) {
  const L = host().QingZhangLedger;
  const names = flowNames();
  const groups = new Map();
  for (const c of categoriesFor(flow)) {
    if (!groups.has(c.flow)) groups.set(c.flow, []);
    groups.get(c.flow).push(c);
  }
  let html = [...groups].map(([direction, cs]) => `<optgroup label="${esc(names[direction]||direction)}">${cs.map(c => option(valuesAsKeys?L.keyOf(c):c.label, c.label, current)).join('')}</optgroup>`).join('');
  if (current && !categoriesFor(flow).some(c => (valuesAsKeys?L.keyOf(c):c.label)===current)) html += option(current, current+'（已有分类）', current);
  return html;
}

// =========================================================
// 2. 全部交易
// =========================================================
const filterFields = { search:'searchFilter', from:'fromFilter', to:'toFilter', flow:'flowFilter', status:'statusFilter', category:'categoryFilter', account:'accountFilter', tag:'tagFilter', min:'minFilter', max:'maxFilter', source:'sourceFilter', currency:'currencyFilter' };
function readFilters(local) {
  return {...local.filters, clauses:clone(local.clauses)};
}
function setFilters(local, f = {}) {
  local.advanced = true;
  local.filters = clone(f);
  if (f.account && !contextState().accounts.some(a => a.name === f.account)) delete local.filters.account;
  local.clauses = clone(f.clauses || []);
  local.page = 1;
  local.selected.clear();
}
function restoreControls(local) {
  refreshFilterOptions();
  for (const [key, id] of Object.entries(filterFields)) {
    const el = $('#'+id);
    if (el) el.value = local.filters[key] ?? (el.tagName === 'SELECT' ? 'all' : '');
  }
  const logic = $('#filterLogic');
  if (logic) logic.value = local.filters.logic || 'and';
  renderClauses(local);
}
function filterProblem(f) {
  if (f.from && f.to && f.from > f.to) return t('filter.error.daterange');
  if ((f.min!=='' && Number(f.min)<0) || (f.max!=='' && Number(f.max)<0)) return t('filter.error.nonnegative');
  if (f.min!=='' && f.max!=='' && Number(f.min)>Number(f.max)) return t('filter.error.minmax');
  return '';
}
function filteredRows(local) {
  local.filters = readFilters(local);
  const L = host().QingZhangLedger;
  const state = contextState();
  if (filterProblem(local.filters)) return [];
  // sourceFilter 选项按 sourceLabel 归一（空来源→来源未知）：比较前先归一，
  // 选中「来源未知」能命中空来源行；'手动' 等原值不受影响。
  let base;
  if (local.filters.source && local.filters.source !== 'all') {
    const wanted = local.filters.source;
    base = L.filter(state.transactions, { ...local.filters, source:'all' }, state.categories).filter(txn => sourceLabel(txn.source) === wanted);
  } else {
    base = L.filter(state.transactions, local.filters, state.categories);
  }
  // 账户范围在其余筛选之后套用（accountMatch：转账两腿 + 名称/币种回退）。
  const rows = scopeRows(local, base);
  return L.sort(rows, local.sort || 'date-desc');
}
function refreshFilterOptions() {
  const L = host().QingZhangLedger;
  const state = contextState();
  // 单层分类筛选：候选 = 登记表 ∪ 交易里出现的具体分类（含退款），一律
  // 按 flow|label 键，不读旧 parent、不按旧父级级联。登记键先入 Set，
  // 避免每笔交易 × 每分类的 O(n×m) some 扫描。
  const registered = new Set(state.categories.map(c => L.keyOf(c)));
  const cats = [...state.categories, ...state.transactions.filter(t => !registered.has(`${t.flow}|${t.category}`)).map(t => ({label:t.category, flow:t.flow}))];
  const names = flowNames();
  options($('#categoryFilter'), [...new Map(cats.map(c => [L.keyOf(c), {value:L.keyOf(c), label:`${names[c.flow]} · ${c.label}`}])).values()], t('filter.allcategories'));
  options($('#sourceFilter'), [...new Set(state.transactions.map(txn => sourceLabel(txn.source)))], t('filter.allsources'));
  options($('#accountFilter'), [...new Set(state.accounts.map(a => a.name))], t('filter.allaccounts'));
  options($('#tagFilter'), [{value:'__untagged__', label:t('common.untagged')}, ...[...new Set([...state.tags, ...state.transactions.flatMap(t=>t.tags)])].map(t => ({value:t, label:t}))], t('filter.alltags'));
  options($('#currencyFilter'), allCurrencies(), t('filter.allcurrencies'));
  ['overviewCurrency'].forEach(id => options($('#'+id), allCurrencies()));
  ['analysisCurrency'].forEach(id => { const el = $('#'+id); if (el) options(el, allCurrencies()); });
}
// 高级筛选（details 折叠，内部 hz-field 网格惰性生成：首次打开才构建）。
function buildAdvancedFilters(local) {

  const details = $('#advancedFilters');
  if (!details) return;

  details.innerHTML = `
    <summary class="hz-textbtn" style="font-weight:600"><span class="hz-i hz-i--sliders-horizontal hz-i--sm" aria-hidden="true"></span>${esc(t('filter.advanced'))}<span class="small hz-muted">${esc(t('filter.advanced.note'))}</span></summary>
    <div class="qz-formgrid" style="margin-top:14px">
      <label class="qz-field">已保存的筛选<select class="hz-select" id="savedQuery">${option('','选择筛选')}${(contextState().queries||[]).map(q => option(q.id,q.name,local.queryId)).join('')}</select></label>
      <div class="hz-actions"><button type="button" class="hz-textbtn" id="saveQuery">保存当前筛选</button> <button type="button" class="hz-textbtn" id="deleteQuery" ${local.queryId?'':'disabled'}>删除已选筛选</button></div>
      <label class="qz-field"><span class="qz-label">${t('filter.from')}</span><input class="hz-input" type="date" id="fromFilter"></label>
      <label class="qz-field"><span class="qz-label">${t('filter.to')}</span><input class="hz-input" type="date" id="toFilter"></label>
      <label class="qz-field"><span class="qz-label">${t('filter.category')}</span><select class="hz-select" id="categoryFilter"></select></label>
      <label class="qz-field"><span class="qz-label">${t('filter.account')}</span><select class="hz-select" id="accountFilter"></select></label>
      <label class="qz-field"><span class="qz-label">${t('filter.tags')}</span><select class="hz-select" id="tagFilter"></select></label>
      <label class="qz-field"><span class="qz-label">${t('filter.source')}</span><select class="hz-select" id="sourceFilter"></select></label>
      <label class="qz-field"><span class="qz-label">${t('filter.currency')}</span><select class="hz-select" id="currencyFilter"></select></label>
      <label class="qz-field"><span class="qz-label">${t('filter.status')}</span><select class="hz-select" id="statusFilter"><option value="all">${t('filter.status.all')}</option><option value="confirmed">${t('filter.status.confirmed')}</option><option value="pending">${t('filter.status.pending')}</option></select></label>
      <label class="qz-field"><span class="qz-label">${t('filter.min')}</span><input class="hz-input" type="number" min="0" step="0.01" id="minFilter" placeholder="${T().lang()==='en'?'No limit':'不限'}"></label>
      <label class="qz-field"><span class="qz-label">${t('filter.max')}</span><input class="hz-input" type="number" min="0" step="0.01" id="maxFilter" placeholder="${T().lang()==='en'?'No limit':'不限'}"></label>
    </div>
    <div class="qz-formgrid" style="margin-top:14px" id="clauseArea">
      <div class="qz-field" style="grid-column:1/-1">
        <span class="qz-label">${t('filter.custom')}</span>
        <div id="clauseList" class="qz-viewbody" style="gap:10px"></div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
          <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="addClause"><span class="hz-i hz-i--plus hz-i--sm" aria-hidden="true"></span>${t('filter.addclause')}</button>
          <label class="qz-field" style="flex-direction:row;align-items:center;gap:8px"><span class="qz-label">${t('filter.logic')}</span><select class="hz-select" id="filterLogic" style="width:auto;min-height:36px"><option value="and">${t('filter.logic.and')}</option><option value="or">${t('filter.logic.or')}</option></select></label>
        </div>
      </div>
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="resetFilters"><span class="hz-i hz-i--undo-2 hz-i--sm" aria-hidden="true"></span>${t('filter.reset')}</button>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="analyzeFiltered"><span class="hz-i hz-i--chart-pie hz-i--sm" aria-hidden="true"></span>${t('filter.analyze')}</button>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="exportFiltered"><span class="hz-i hz-i--download hz-i--sm" aria-hidden="true"></span>${t('filter.export')}</button>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="backupBtn"><span class="hz-i hz-i--download hz-i--sm" aria-hidden="true"></span>${t('filter.backup')}</button>
    </div>`;
  const renderTxns = () => renderTransactions(local, null);
  for (const [k, id] of Object.entries(filterFields)) {
    const el = $('#'+id);
    if (!el || k === 'search') continue;
    el.addEventListener('change', () => {
      local.filters[k] = el.value;
      local.page = 1; local.selected.clear(); renderTxns();
    });
  }
  $('#addClause')?.addEventListener('click', () => { local.clauses.push({field:'merchant', op:'contains', value:''}); renderClauses(local); });
  $('#clauseList')?.addEventListener('change', e => {
    const d = e.target.dataset;
    if ('clauseField' in d) { const c = local.clauses[Number(d.clauseField)]; if (c) { c.field = e.target.value; c.op = c.field==='amount'?'gte':'contains'; renderClauses(local); } }
    if ('clauseOp' in d) { const c = local.clauses[Number(d.clauseOp)]; if (c) c.op = e.target.value; }
    if ('clauseValue' in d) { const c = local.clauses[Number(d.clauseValue)]; if (c) c.value = e.target.value; }
    local.page = 1; renderTxns();
  });
  $('#filterLogic')?.addEventListener('change', e => { local.filters.logic = e.target.value; local.page = 1; renderTxns(); });
  $('#resetFilters')?.addEventListener('click', () => { setFilters(local, {}); local.queryId = ''; renderTxns(); });
  $('#analyzeFiltered')?.addEventListener('click', () => {
    const f = readFilters(local);
    const problem = filterProblem(f);
    if (problem) { toast(problem); return; }
    const b = bridge();
    if (b.setAnalysisBase) b.setAnalysisBase({ from:'', to:'', ...f, scopeAccountId:scopedAccount(local)?.id || '' });
    // 跳收支分析（原 switchView('insights')）。
    const holder = host().QingZhangHzAppRouter;
    if (holder && holder.router) holder.router.navigate({ view: 'insights', params: {} });
    else { const h = hook(); if (h && h.switchView) h.switchView('insights'); }
  });
  $('#exportFiltered')?.addEventListener('click', () => { const b = bridge(); const rows = filteredRows(local); if (filterProblem(local.filters)) { toast(filterProblem(local.filters)); return; } askConfirm(t('filter.export'), `导出当前范围的 ${rows.length} 笔交易？`, () => b.exportRows(rows,t('msg.exportname.filtered'))); });
  $('#backupBtn')?.addEventListener('click', () => {
    const state = contextState();
    askConfirm(t('tx.batchbackup.title'), t('tx.batchbackup.message', {txns: state.transactions.length, accounts: state.accounts.length}), () => { const b = bridge(); if (b.downloadBackup) b.downloadBackup(); });
  });
}
function renderClauses(local) {
  const list = $('#clauseList');
  if (!list) return;
  // 单层：新条件只提供具体分类字段。旧保存/迁移后的条件绝不静默改写：
  //  - parent（未迁移的旧一级条件）：保留原值 + 旧标注，由共享规则兼容
  //    匹配（按具体分类/旧成员集合求值），范围不放大；
  //  - categoryAny（模型迁移产物的具体分类集合 {op:in|notIn, values}）：
  //    字段/运算符下拉禁用（防触碰即改写成 merchant 的范围事故），值以
  //    只读摘要展示；删除按钮保留（显式删除是知情操作）。
  const fieldOptions = [['merchant',t('filter.field.merchant')],['note',t('filter.field.note')],['amount',t('filter.field.amount')],['category',t('filter.category')],['account',t('filter.field.account')],['tags',t('filter.field.tag')],['source',t('filter.source')]];
  const clauseFieldOptions = c => c.field==='parent' ? [...fieldOptions,['parent',t('filter.parent.legacy')]]
    : c.field==='categoryAny' ? [...fieldOptions,['categoryAny',t('filter.categoryany')]] : fieldOptions;
  list.innerHTML = local.clauses.map((c, i) => {
    const isAny = c.field === 'categoryAny';
    const ops = c.field==='amount'?[['eq',t('filter.op.amount.eq')],['gte',t('filter.op.amount.gte')],['lte',t('filter.op.amount.lte')]]
      : isAny?[['in',t('filter.op.any.in')],['notIn',t('filter.op.any.notin')]]
      : [['contains',t('filter.op.contains')],['eq',t('filter.op.eq')],['not',t('filter.op.excludes')]];
    const valueCell = isAny
      ? `<input class="hz-input" data-clause-value="${i}" aria-label="${esc(t('filter.clause.value.aria', {n: i+1}))}" value="${esc((Array.isArray(c.values)?c.values:[]).join('、'))}" type="text" readonly disabled>`
      : `<input class="hz-input" data-clause-value="${i}" aria-label="${esc(t('filter.clause.value.aria', {n: i+1}))}" value="${esc(c.value)}" ${c.field==='amount'?'type="number" min="0"':'type="text"'} placeholder="${esc(t('filter.value.placeholder'))}">`;
    return `<div class="qz-formgrid qz-filter-clause">
    <label class="qz-field"><span class="qz-label">${t('filter.field')}</span><select class="hz-select" data-clause-field="${i}" aria-label="${esc(t('filter.clause.field.aria', {n: i+1}))}" ${isAny?'disabled':''}>${clauseFieldOptions(c).map(([v,n]) => option(v,n,c.field)).join('')}</select></label>
    <label class="qz-field"><span class="qz-label">${t('filter.op')}</span><select class="hz-select" data-clause-op="${i}" aria-label="${esc(t('filter.clause.op.aria', {n: i+1}))}" ${isAny?'disabled':''}>${ops.map(([v,n]) => option(v,n,c.op)).join('')}</select></label>
    <label class="qz-field"><span class="qz-label">${t('filter.value')}</span>${valueCell}</label>
    <button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-clause-remove="${i}" aria-label="${esc(t('filter.clause.remove.aria', {n: i+1}))}"><span class="hz-i hz-i--x" aria-hidden="true"></span></button>
  </div>`;
  }).join('');
}
function currencySummaryHtml(rows) {
  const L = host().QingZhangLedger;
  const currencies = [...new Set(rows.map(t => t.currency))];
  return currencies.map(c => {
    const s = L.summary(rows.filter(t => t.currency===c));
    return `<div class="hz-kpi"><span class="hz-kpi__label"><span class="hz-i hz-i--coins" aria-hidden="true"></span>${esc(c)} · ${s.count} ${T().lang()==='en'?'entries':'笔'}</span><span class="hz-kpi__value">${T().lang()==='en'?'Out':'支出'} ${money(s.expense, c)} · ${T().lang()==='en'?'In':'收入'} <span style="color:var(--inflow)">${money(s.income, c)}</span></span><span class="hz-kpi__foot">${t('overview.flow.net')} ${(s.net>=0?'+':MINUS)+money(Math.abs(s.net), c)}</span></div>`;
  }).join('') || `<div class="hz-kpi"><span class="hz-kpi__label">${t('filter.result')}</span><span class="hz-kpi__value">${t('filter.result.empty')}</span></div>`;
}
function transactionRowHtml(txn, local) {
  const L = host().QingZhangLedger;
  const t = txn;
  const flow = L.flowOf(t);
  const amountCls = flow==='income' ? ' hz-amount--in' : '';
  const sign = flow==='income' ? '+' : flow==='transfer' ? '' : t.amount<0 ? MINUS : '+';
  const amountShown = flow==='transfer' ? Math.abs(t.amount) : Math.abs(t.amount);
  const selected = local.selected;
  // 整行可点（data-row-detail 行级委托，金额列等非交互区域也进详情）；
  // 行内原生 button data-edit 保持键盘可达，复选框/操作按钮在委托里排除。
  return `<tr data-row-detail="${esc(t.id)}" style="cursor:pointer">
    <td><input class="hz-check" type="checkbox" data-select="${esc(t.id)}" aria-label="${esc(T().t('filter.selectmerchant', {merchant: t.merchant}))}" ${selected.has(t.id)?'checked':''}></td>
    <td><button class="hz-textbtn" type="button" data-edit="${esc(t.id)}" style="font-weight:600">${esc(t.merchant)}</button><span class="small hz-muted" style="display:block">${esc(t.category)}${!t.confirmed?' · <span class="hz-status hz-status--pending"><span class="hz-i hz-i--circle-help" aria-hidden="true"></span>待核对</span>':''}</span></td>
    <td>${esc(t.date)}<span class="small hz-muted" style="display:block">${esc(clockOf(t.time))}</span></td>
    <td>${esc(t.account)}${flow==='transfer'?` → ${esc(t.targetAccountId&&t.targetAccountId===t.accountId?T().t('tx.transfer.internal'):t.targetAccount||T().t('common.unspecified'))}`:''}<span class="small hz-muted" style="display:block">${esc(sourceLabel(t.source))}</span></td>
    <td>${t.tags.map(tag => `<span class="hz-chip" style="cursor:default;min-height:26px;font:500 13px/18px var(--font-sans)">${esc(tag)}</span>`).join(' ')||'—'}</td>
    <td class="is-num"><span class="hz-amount${amountCls}">${sign}${money(amountShown, t.currency)}</span><span class="small hz-muted" style="display:block">${flowNames()[flow]} · ${esc(t.currency)}</span></td>
    <td><div style="display:flex;gap:4px;justify-content:flex-end">
      <button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-edit="${esc(t.id)}" aria-label="${esc(T().t('filter.selectmerchant.edit', {merchant: t.merchant}))}"><span class="hz-i hz-i--pencil" aria-hidden="true"></span></button>
      <button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-duplicate="${esc(t.id)}" aria-label="${esc(T().t('filter.selectmerchant.copy', {merchant: t.merchant}))}"><span class="hz-i hz-i--copy" aria-hidden="true"></span></button>
      <button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-delete="${esc(t.id)}" aria-label="${esc(T().t('filter.selectmerchant.delete', {merchant: t.merchant}))}"><span class="hz-i hz-i--trash-2" aria-hidden="true"></span></button>
    </div></td>
  </tr>`;
}
function batchEdit(selection, kind) {
  const b = bridge(), ids = new Set(selection);
  const flows = new Set(contextState().transactions.filter(row=>ids.has(row.id)).map(row=>row.flow));
  const category = kind === 'category', flow = [...flows][0];
  if (category && (flows.size !== 1 || flow === 'balance')) { toast(t('msg.batchcategory')); return; }
  const title = t(category?'tx.batch.category':'tx.batch.tags');
  const field = category ? `<select class="hz-select" name="category">${categoryOptions(flow)}</select>` : '<input class="hz-input" required name="tags">';
  b.openEditor(title,`<label class="qz-field">${title}${field}</label>`,fd => b.saveLedgerChange(p => {
    const tags = String(fd.get('tags')||'').split(/[,，]/).map(x=>x.trim()).filter(Boolean);
    if (!category && !tags.length) throw Error('请输入标签');
    for (const row of p.transactions.filter(row=>ids.has(row.id))) {
      if (category) {
        if (row.flow!==flow) throw Error('交易类型已变更');
        row.category = fd.get('category');
        // 单层：批量改分类不再写 parent；旧行残留的父级字段一并清除。
        delete row.parent;
      } else row.tags = [...new Set([...row.tags,...tags])];
    }
    if (!category) p.tags = [...new Set([...p.tags,...tags])];
  }, t(category?'msg.batchcategorydone':'msg.batchtagdone')));
}
function activityRange(period) {
  const L = host().QingZhangLedger;
  if (period === 'month') return L.range('month');
  if (period === '14days') return {from:L.dayOffset(L.today(),-13),to:L.today()};
  return {from:'',to:''};
}
function cofferRows(local) {
  const L = host().QingZhangLedger;
  const state = contextState();
  const q = local.activityFilters.search.trim().toLowerCase();
  const range = activityRange(local.activityFilters.period);
  const account = scopedAccount(local);
  return L.sort(state.transactions.filter(txn => {
    const flow = L.flowOf(txn);
    // 账户范围（路由 accountId）：转账两腿 + 旧行名称/币种回退。
    if (account && !L.accountMatch(txn, account)) return false;
    if (local.activityFilters.flow === 'income' && flow !== 'income') return false;
    if (local.activityFilters.flow === 'expense' && flow !== 'expense') return false;
    if (range.from && txn.date < range.from) return false;
    if (range.to && txn.date > range.to) return false;
    if (!q) return true;
    // 分类解析只在有搜索词时进行，且经本轮缓存（同分类不重复 resolve）。
    const view = cachedCategoryView(txn, state);
    return [txn.merchant,txn.note,txn.category,view.effectiveCategory,txn.account,String(Math.abs(txn.amount))].join(' ').toLowerCase().includes(q);
  }));
}
function cofferSummary(rows) {
  const L = host().QingZhangLedger;
  // 汇总按全部筛选结果（不是当前页）计算；按币种分组后沿用 L.sum 的
  // 分位求和口径（避免浮点累计误差），flowOf 每行只算一次。
  const income = new Map(), expense = new Map();
  for (const t of rows) {
    const flow = L.flowOf(t);
    if (flow !== 'income' && flow !== 'expense') continue;
    const bucket = flow === 'income' ? income : expense;
    if (!bucket.has(t.currency)) bucket.set(t.currency, []);
    bucket.get(t.currency).push(flow === 'income' ? t.amount : -t.amount);
  }
  const currencies = [...new Set([...income.keys(), ...expense.keys()])];
  const byCurrency = currencies.map(c => ({ c, income: L.sum(income.get(c) || []), out: L.sum(expense.get(c) || []) }));
  const totals = key => byCurrency.map(x => (key==='out'?MINUS:'')+money(x[key],x.c)).join(' · ');
  // In/Out 合计金额加 qz-amount（金额隐藏时模糊；复用既有类，不新增样式）。
  // 每段都允许在自身内断行（390px 手机：多币种合计很长时也不横向溢出）。
  const wrapStyle = 'min-width:0;max-width:100%;overflow-wrap:anywhere';
  return `<span class="small hz-muted" style="${wrapStyle}">${esc(T().t('mm.entries', {n: rows.length}))}</span><span class="small" style="${wrapStyle}">${T().t('mm.summary.in')} <strong class="qz-amount" style="color:var(--inflow)">${totals('income')||money(0,'CNY')}</strong></span><span class="small" style="${wrapStyle}">${t('mm.summary.out')} <strong class="qz-amount">${totals('out')||money(0,'CNY')}</strong></span>`;
}
function cofferDate(txn, settings) {
  // 'Today' 逻辑保留（三档格式均显示 Today）；其余按 dateFormat 设置格式化：
  // d = 1 Nov 2026 / i = 2026-11-01 / m = Nov 1, 2026。
  if (txn.date === today()) return T().lang() === 'en' ? 'Today' : '今天';
  const date = new Date(txn.date+'T12:00:00');
  if (settings.dateFormat === 'i') return txn.date;
  if (settings.dateFormat === 'm') return date.toLocaleDateString(localeOf(),{day:'numeric',month:'short',year:'numeric'});
  return date.toLocaleDateString(localeOf(),{day:'numeric',month:'short',year:'numeric'});
}
// 行/卡片 HTML：整行（含金额列等非交互区域）可点进详情，勾选框绝不触发。
// 键盘可达：行本体仍是普通元素（role=row），行内保留原生 button
// data-coffer-detail（商户区），Enter/Space 天然触发；行级 click 委托负责
// 其余区域。复选框/链接/输入等交互控件在委托里显式排除。
function cofferEntryHtml(txn, local, settings, phone=false, state=contextState()) {
  const L = host().QingZhangLedger;
  const t = txn;
  const flow = L.flowOf(t), sign = flow==='income'?'+':flow==='transfer'?'':t.amount<0?MINUS:'';
  const view = cachedCategoryView(t, state), label = view.effectiveCategory;
  const hint = categoryHint(view);
  const amount = `${sign}${money(Math.abs(t.amount),t.currency)}`;
  const selected = local.activitySelected.has(t.id);
  const highlightedEntryId = hiddenOf();
  const common = `data-entry-id="${esc(t.id)}" ${selected||highlightedEntryId===t.id?'data-highlighted="true"':''}`;
  // 分类图标：用户自定义优先（effectiveCategory 命中，其次交易原始 label）。
  const icon = categoryIconSpan(label, flow, categoryIconValue(state, label, flow, t.category), categoryIcon(label, flow));
  if (phone) return `<div class="hz-txn" role="button" tabindex="0" data-coffer-detail="${esc(t.id)}" ${common} style="cursor:pointer" aria-label="${esc(T().t('mm.selectmerchant', {merchant: t.merchant}))}"><span class="hz-cat ${categoryClass(t)}">${icon}</span><span class="hz-txn__main"><span class="hz-txn__title">${esc(t.merchant)}</span><span class="hz-txn__meta">${esc(cofferDate(t, settings))}, ${esc(label)}${view.status === 'deferred' ? ` · ${T().t('mm.entry.deferred')}` : ''}</span></span><span class="hz-txn__end"><span class="hz-amount ${flow==='income'?'hz-amount--in':''}">${amount}</span></span></div>`;
  return `<div class="hz-rows__row${selected||highlightedEntryId===t.id?' is-selected':''}" role="row" ${common} data-coffer-row="${esc(t.id)}" style="cursor:pointer">
    <span role="cell"><input class="hz-check" type="checkbox" data-coffer-select="${esc(t.id)}" aria-label="${esc(T().t('mm.selectmerchant', {merchant: t.merchant}))}" ${selected?'checked':''}></span>
    <span role="cell" class="hz-muted" style="white-space:nowrap">${esc(cofferDate(t, settings))}</span>
    <button role="cell" type="button" data-coffer-detail="${esc(t.id)}" class="hz-rows__cell qz-coffer-entry"><span class="hz-cat hz-cat--sm ${categoryClass(t)}">${icon}</span><span class="qz-coffer-entry-text"><strong>${esc(t.merchant)}</strong><span class="small hz-muted">${esc(isMissingSource(t.source)?sourceLabel(t.source):(t.note||sourceLabel(t.source)))}</span></span></button>
    <span role="cell" class="hz-rows__cell" title="${esc(hint || view.reason)}">${esc(label)}${hint?`<span class="small hz-muted" style="display:block">${esc(hint)}</span>`:''}</span><span role="cell" class="hz-rows__cell hz-muted">${esc(t.account)}</span>
    <span role="cell"><span class="hz-scope hz-scope--private"><span class="hz-i hz-i--lock hz-i--sm" aria-hidden="true"></span>${T().t('mm.onlyyou')}</span></span>
    <span role="cell" class="is-num"><span class="hz-amount ${flow==='income'?'hz-amount--in':''}">${amount}</span></span></div>`;
}
function cofferUndoableCount(batch, state) {
  // 当前可撤销笔数：按实际撤销规则计算（id ∈ batch.transactionIds 且
  // t.importBatchId 缺失或等于该批；绝不按文件名/商户/日期/金额猜测）。
  const ids = new Set(batch.transactionIds || []);
  return (state.transactions || []).filter(txn => ids.has(txn.id) && (!txn.importBatchId || txn.importBatchId === batch.id)).length;
}
// Activity 分页条（与 legacy 同款 40/页；页码存 local.activityPage，跨页
// 勾选保留——activitySelected 不随翻页清空）。
function activityPagerHtml(local, total, pages) {
  if (total <= 40) return '';
  return `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:space-between">
    <span class="small hz-muted" id="activityPageInfo">${esc(t('tx.pageinfo', {total, page: local.activityPage, pages}))}</span>
    <div style="display:flex;gap:8px;align-items:center">
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="activityPrevPage" ${local.activityPage<=1?'disabled':''}><span class="hz-i hz-i--chevron-left hz-i--sm" aria-hidden="true"></span>${t('tx.prev')}</button>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="activityNextPage" ${local.activityPage>=pages?'disabled':''}>${t('tx.next')}<span class="hz-i hz-i--chevron-right hz-i--sm" aria-hidden="true"></span></button>
    </div>
  </div>`;
}
// 列表区域 HTML（搜索输入/勾选/翻页只重绘这一段，不重建搜索框——IME
// composition 与焦点因此不丢）。同一时刻只生成当前屏幕适用的一种布局。
function activityListHtml(local, rows, settings, state) {
  const pages = Math.max(1, Math.ceil(rows.length/40));
  local.activityPage = Math.min(Math.max(1, local.activityPage||1), pages);
  const visible = rows.slice((local.activityPage-1)*40, local.activityPage*40);
  const phone = isPhoneLayout();
  // 桌面表格：父级 .qz-tx-rows 统一 grid 轨道，表头/各行 subgrid 继承（40 行逐列对齐）；
  // 日期/金额 max-content 不截断，其余列 minmax 弹性；窄视口由 .qz-tx-scroll 内部横向滚动。
  const desktopCols = '28px max-content minmax(140px,2.4fr) minmax(72px,1.1fr) minmax(72px,1.1fr) minmax(88px,1fr) max-content';
  const listHtml = phone
    ? `<div class="hz-card hz-card--flush hz-only-phone" style="padding:2px 16px"><div class="hz-txns">${visible.map(row=>cofferEntryHtml(row, local, settings, true, state)).join('')}</div></div>`
    : `<div class="qz-tx-scroll"><div class="hz-rows qz-tx-rows hz-hide-phone" role="table" aria-label="${esc(t('mm.entries', {n: rows.length}))}" style="grid-template-columns:${desktopCols}"><div class="hz-rows__head" role="row"><span role="columnheader"><span class="hz-visually-hidden">${t('mm.col.select')}</span></span><span role="columnheader">${t('mm.col.date')}</span><span role="columnheader">${t('mm.col.entry')}</span><span role="columnheader">${t('mm.col.category')}</span><span role="columnheader">${t('mm.col.account')}</span><span role="columnheader">${t('mm.col.who')}</span><span role="columnheader" class="is-num">${t('mm.col.amount')}</span></div>${visible.map(row=>cofferEntryHtml(row, local, settings, false, state)).join('')}</div></div>`;
  return `${listHtml}
    ${activityPagerHtml(local, rows.length, pages)}
    ${!rows.length?`<div class="hz-empty"><span class="hz-i hz-i--search hz-i--xl" aria-hidden="true" style="color:var(--tide)"></span><span class="hz-empty__title">${esc(t('mm.empty.title', {query: local.activityFilters.search}))}</span><span class="hz-empty__text">${t('mm.empty.text')}</span><button class="hz-btn hz-btn--secondary" type="button" id="cofferReset">${t('mm.empty.reset')}</button></div>`:''}`;
}
// 局部重绘：仅列表区域（汇总/勾选工具栏一并更新——它们随筛选/勾选变化）。
// 搜索框、筛选控件、导入历史等节点原样保留（焦点/IME 不丢）。
function renderActivityListRegion(local, context) {
  const region = $('#activityListRegion');
  if (!region) { renderCofferActivity(local, context); return; }
  const state = contextState();
  const settings = settingsOf(context);
  const rows = cofferRows(local);
  const matchingIds = new Set(rows.map(t => t.id));
  for (const id of local.activitySelected) if (!matchingIds.has(id)) local.activitySelected.delete(id);
  region.innerHTML = activityListHtml(local, rows, settings, state);
  const summary = $('#activitySummary');
  if (summary) summary.innerHTML = cofferSummary(rows);
  const banner = $('#activityScopeBanner');
  if (banner) banner.innerHTML = accountScopeBannerHtml(local, rows.length);
  renderActivityToolbar(local);
}
// 勾选工具栏：独立容器，勾选变化只更新这里与对应行，不整页重绘。
function accountToolbarButtons() {
  const english = T().lang() === 'en';
  return `<button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" id="selectFilteredRows">${english?'Select filtered results':'选中筛选结果'}</button><button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" id="batchAccount">${english?'Change accounts':'批量更改账户'}</button>`;
}
function activityToolbarHtml(local) {
  if (!local.activitySelected.size) return '';
  return `<div class="hz-pop-in" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px 10px 18px;border-radius:var(--radius-md);background:var(--brand);color:var(--on-brand)" role="region" aria-label="${esc(t('mm.selected.aria'))}"><span class="label" style="margin-right:auto">${esc(t('mm.selected', {n: local.activitySelected.size}))}</span>${accountToolbarButtons()}${[['batchConfirm','tx.batch.confirm'],['batchCategory','tx.batch.category'],['batchTags','tx.batch.tags']].map(([id,key])=>`<button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" id="${id}">${t(key)}</button>`).join('')}<button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" id="cofferDelete">${t('common.delete')}</button><button class="hz-btn hz-btn--sm hz-btn--ghost" type="button" id="cofferClearSelection" style="color:var(--on-brand)">${t('tx.batch.clear')}</button></div>`;
}
function renderActivityToolbar(local) {
  const wrap = $('#activityToolbar');
  if (wrap) wrap.innerHTML = activityToolbarHtml(local);
}
// 单行勾选态更新：只动对应行的复选框/高亮类，不重绘列表。
function updateActivityRowSelection(local, id) {
  const body = $('#transactionsBody');
  if (!body || typeof body.querySelectorAll !== 'function') { renderActivityToolbar(local); return; }
  const selected = local.activitySelected.has(id);
  const highlighted = hiddenOf() === id;
  for (const row of Array.from(body.querySelectorAll('[data-entry-id]'))) {
    if (row.getAttribute('data-entry-id') !== id) continue;
    row.classList.toggle('is-selected', selected || highlighted);
    if (selected || highlighted) row.setAttribute('data-highlighted', 'true');
    else row.removeAttribute('data-highlighted');
    const check = row.querySelector('[data-coffer-select]');
    if (check) check.checked = selected;
  }
  renderActivityToolbar(local);
}
function renderCofferActivity(local, context) {
  const body = $('#transactionsBody'); if (!body) return;
  const settings = settingsOf(context);
  const state = contextState();
  const rows = cofferRows(local);
  // 跨页勾选保留：只剔除当前筛选结果之外的 id（换筛选/删行后失效），
  // 不再按「当前页可见」清空——翻页/resize 不丢勾选。
  const visibleIds = new Set(rows.map(row=>row.id));
  for (const id of local.activitySelected) if (!visibleIds.has(id)) local.activitySelected.delete(id);
  // 导入历史懒计算：区块展开（local.importUndoOpen）才扫描批次/可撤销数。
  const importsSection = local.importUndoOpen ? cofferImportsHtml(local, state) : '';
  body.innerHTML = `
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      <label class="hz-search" style="flex:1;min-width:min(260px,100%);max-width:420px"><span class="hz-i hz-i--search" aria-hidden="true"></span><input id="cofferSearch" placeholder="${esc(t('mm.search'))}" value="${esc(local.activityFilters.search)}" aria-label="${esc(t('mm.search.aria'))}"></label>
      <a class="hz-textbtn" style="min-height:44px" href="#/review${local.accountScope ? '?accountId=' + encodeURIComponent(local.accountScope) : ''}"><span class="hz-i hz-i--circle-help" aria-hidden="true"></span>${esc(t('detail.reviewQueue'))}</a>
      <div style="display:flex;gap:6px;flex-wrap:wrap" role="radiogroup" aria-label="${esc(t('mm.show.aria'))}">${[['all', t('common.all2')],['income', t('mm.chip.in')],['expense', t('mm.chip.out')]].map(([v,n])=>`<button class="hz-chip${local.activityFilters.flow===v?' is-active':''}" type="button" role="radio" aria-checked="${local.activityFilters.flow===v}" data-coffer-flow="${v}">${n}</button>`).join('')}</div>
      <select class="hz-select" id="cofferPeriod" style="width:auto;min-height:40px" aria-label="${esc(t('mm.period'))}"><option value="all">${t('mm.period.all')}</option><option value="14days">${t('mm.period.14days')}</option><option value="month">${t('mm.period.month')}</option></select>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="advancedActivity">${t('filter.advanced')} · ${t('tx.mode.calendar')}</button>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="manageActivity">模板与标签</button>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="cofferImportsToggle" aria-controls="cofferImportsPanel" aria-expanded="${local.importUndoOpen}" style="margin-left:auto"><span class="hz-i hz-i--undo-2 hz-i--sm" aria-hidden="true"></span>${t('mm.imports.toggle')}</button>
    </div>
    ${accountScopeSelectHtml(local)}
    <div id="activityScopeBanner">${accountScopeBannerHtml(local, rows.length)}</div>
    <div id="activitySummary" style="display:flex;gap:24px;flex-wrap:wrap;align-items:baseline;min-width:0;max-width:100%;overflow-wrap:anywhere" aria-live="polite">${cofferSummary(rows)}</div>
    <div id="activityToolbar">${activityToolbarHtml(local)}</div>
    ${local.manageOpen ? libraryHtml(state) : ''}
    <div id="cofferImportsPanel" ${local.importUndoOpen ? '' : 'hidden'}>${importsSection}</div>
    <div id="activityListRegion">${activityListHtml(local, rows, settings, state)}</div>`;
  $('#cofferPeriod').value = local.activityFilters.period;
}
// 导入历史区块（懒计算）：只有展开时才走到这里。
function cofferImportsHtml(local, state) {
  const importBatches = Array.isArray(state.importBatches) ? state.importBatches : [];
  const batches = [...importBatches].reverse(); // 最新导入在前
  const activeBatches = batches.filter(batch => !batch.undoneAt);
  const selected = local.importUndoSelected;
  const selectedCount = [...selected].filter(id => activeBatches.some(batch => batch.id === id)).length;
  const batchesHtml = batches.length ? batches.map(batch => {
    const undone = Boolean(batch.undoneAt);
    const undoable = cofferUndoableCount(batch, state);
    const date = Date.parse(batch.importedAt);
    const meta = undone
      ? t('mm.imports.undonemeta', { date: Number.isFinite(date) ? new Date(date).toLocaleDateString(localeOf()) : t('common.unknown'), count: batch.transactionIds?.length || 0 })
      : t('mm.imports.meta', { date: Number.isFinite(date) ? new Date(date).toLocaleDateString(localeOf()) : t('common.unknown'), count: batch.transactionIds?.length || 0, undoable });
    const undoneAt = Date.parse(batch.undoneAt);
    return `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)">
      <div style="min-width:0;flex:1"><strong style="font:600 15px/20px var(--font-sans)">${esc(batch.label||t('tx.batches.label'))}</strong><span class="small hz-muted" style="display:block">${esc(meta)}</span></div>
      ${undone
        ? `<span class="small hz-muted" style="white-space:nowrap">${esc(t('mm.imports.undoneat', { time: Number.isFinite(undoneAt) ? new Date(undoneAt).toLocaleString(localeOf()) : t('common.unknown') }))}</span><span class="hz-status hz-status--neutral">${t('status.undone')}</span>`
        : `<input class="hz-check" type="checkbox" data-import-batch-select="${esc(batch.id)}" aria-label="${esc(t('mm.imports.select', {label: batch.label||t('tx.batches.label')}))}" ${selected.has(batch.id)?'checked':''}><button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-import-batch-undo="${esc(batch.id)}">${t('mm.imports.undoone')}</button>`}
    </div>`;
  }).join('') : `<p class="small hz-muted">${t('mm.imports.empty')}</p>`;
  return `
    <section class="hz-card hz-card--flush" style="padding:2px 20px" aria-labelledby="cofferImports">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:16px 2px 4px"><h2 class="heading" id="cofferImports">${t('mm.imports.title')}</h2><span class="small hz-muted">${t('mm.imports.note')}</span></div>
      <div style="padding:6px 2px">${latestImportHtml(state, scopedAccount(local), 'mm.imports')}</div>
      ${batches.length && activeBatches.length ? `<div style="display:flex;justify-content:flex-end;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 0"><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="importUndoSelectAll" ${activeBatches.every(batch => selected.has(batch.id))?'disabled':''}>${t('mm.imports.selectall')}</button><button class="hz-btn hz-btn--danger hz-btn--sm" type="button" id="importUndoSelected" ${selectedCount?'':'disabled'}>${t('mm.imports.undoselected', {n: selectedCount})}</button></div>`:''}
      ${batchesHtml}
    </section>`;
}
  function renderTransactions(local, context) {
    if (supportsServerFeatures() && !local.advanced) { renderCofferActivity(local, context); return; }
    renderLegacyTransactions(local, context);
  }
function renderLegacyTransactions(local, context) {
  const filtersOpen = $('#advancedFilters')?.open ?? true;
  const settings = settingsOf(context);

  const rows = filteredRows(local);
  const problem = filterProblem(local.filters);
  // 跨页勾选保留：只按「全部筛选结果」剔除失效 id（旧实现按当前页 rows
  // 判定其实也是全量 rows——语义保留），翻页不清空。
  const rowIds = new Set(rows.map(t => t.id));
  local.selected = new Set([...local.selected].filter(id => rowIds.has(id)));
  const pages = Math.max(1, Math.ceil(rows.length/40));
  local.page = Math.min(Math.max(1, local.page||1), pages);
  const visible = rows.slice((local.page-1)*40, local.page*40);
  const body = $('#transactionsBody');
  if (!body) return;
  const state = contextState();
  // legacy 导入历史区块保持既有「常显」契约（tests/transactions-account-
  // filter.test.mjs 钉死首次渲染即含最近导入）；懒计算落在 localdev
  // Activity 的导入历史（cofferImportsHtml，展开才算）。
  const batchesSection = legacyBatchesHtml(local, state);

  body.innerHTML = `
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      <label class="hz-search" style="flex:1;min-width:min(260px,100%);max-width:420px"><span class="hz-i hz-i--search" aria-hidden="true"></span><input placeholder="${esc(t('tx.search'))}" id="searchFilter" value="${esc(local.filters.search||'')}" aria-label="${esc(t('tx.search.aria'))}"></label>
      <div style="display:flex;gap:6px;flex-wrap:wrap" role="radiogroup" aria-label="${t('flow.mixed')}">
        ${[['all',t('tx.chips.all')],['expense',t('tx.chips.expense')],['income',t('tx.chips.income')],['transfer',t('tx.chips.transfer')],['balance',t('tx.chips.balance')]].map(([v,n]) => `<button class="hz-chip${(local.filters.flow||'all')===v?' is-active':''}" type="button" role="radio" aria-checked="${(local.filters.flow||'all')===v}" data-flow-chip="${v}">${n}</button>`).join('')}
      </div>
      <div class="hz-seg" role="radiogroup" aria-label="${t('tx.mode.aria')}" style="margin-left:auto">
        <button class="hz-seg__item${local.ledgerMode==='list'?' is-active':''}" type="button" role="radio" aria-checked="${local.ledgerMode==='list'}" data-ledger-mode="list"><span class="hz-i hz-i--list hz-i--sm" aria-hidden="true"></span>${t('tx.mode.list')}</button>
        <button class="hz-seg__item${local.ledgerMode==='calendar'?' is-active':''}" type="button" role="radio" aria-checked="${local.ledgerMode==='calendar'}" data-ledger-mode="calendar"><span class="hz-i hz-i--calendar hz-i--sm" aria-hidden="true"></span>${t('tx.mode.calendar')}</button>
      </div>
    </div>
    <div><label>排序 <select class="hz-select" id="sortFilter">${[['date-desc','日期降序'],['date-asc','日期升序'],['amount-desc','金额降序'],['amount-asc','金额升序']].map(([v,n])=>option(v,n,local.sort||'date-desc')).join('')}</select></label>
    ${supportsServerFeatures()?'<button class="hz-textbtn" type="button" id="simpleActivity">返回 Activity</button>':''}</div>
    <details ${filtersOpen?'open':''} class="hz-card" id="advancedFilters" style="padding:14px 18px"></details>
    ${accountScopeSelectHtml(local)}
    <div id="legacyScopeBanner">${accountScopeBannerHtml(local, rows.length)}</div>
    <p class="qz-formerror" id="filterError" role="alert" hidden></p>
    <div class="hz-kpis" id="legacySummary">${currencySummaryHtml(rows)}</div>
    <div id="legacyToolbar">${legacyToolbarHtml(local)}</div>
    <div id="legacyListRegion">${legacyListHtml(local, rows, visible, settings, pages)}</div>
    ${batchesSection}
  `;
  buildAdvancedFilters(local);
  restoreControls(local);
  errorAt('#filterError', problem);
}
// legacy 勾选工具栏（独立容器：勾选只更新这里与对应行）。
function legacyToolbarHtml(local) {
  if (!local.selected.size) return '';
  return `<div class="hz-pop-in" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px 10px 18px;border-radius:var(--radius-md);background:var(--brand);color:var(--on-brand)" role="region" aria-label="${t('tx.selected.aria')}">
      <span class="label" style="margin-right:auto">${esc(t('tx.selected', {n: local.selected.size}))}</span>
      ${accountToolbarButtons()}
      <button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" id="batchConfirm"><span class="hz-i hz-i--check hz-i--sm" aria-hidden="true"></span>${t('tx.batch.confirm')}</button>
      <button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" id="batchCategory">${t('tx.batch.category')}</button>
      <button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" id="batchTags">${t('tx.batch.tags')}</button>
      <button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" id="batchDelete"><span class="hz-i hz-i--trash-2 hz-i--sm" aria-hidden="true"></span>${t('tx.batch.delete')}</button>
      <button class="hz-btn hz-btn--sm hz-btn--ghost" type="button" id="batchClear" style="color:var(--on-brand)">${t('tx.batch.clear')}</button>
    </div>`;
}
// legacy 列表区域（表格/日历 + 分页）：搜索输入/勾选/翻页只重绘这一段。
function legacyListHtml(local, rows, visible, settings, pages) {
  return `${local.ledgerMode==='list' ? `
    <div class="hz-tablewrap">
      <table class="hz-table" style="--cols">
        <thead><tr><th><span class="hz-visually-hidden">${t('tx.col.select')}</span></th><th>${t('tx.col.txncat')}</th><th>${t('tx.col.date')}</th><th>${t('tx.col.account')}</th><th>${t('tx.col.tags')}</th><th class="is-num">${t('tx.col.amount')}</th><th><span class="hz-visually-hidden">${t('tx.col.actions')}</span></th></tr></thead>
        <tbody>${visible.map(txn => transactionRowHtml(txn, local)).join('') || `<tr><td colspan="7" style="text-align:center;padding:32px 16px;color:var(--ink-muted)">${t('tx.empty')}</td></tr>`}</tbody>
      </table>
    </div>
    <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:space-between">
      <span class="small hz-muted" id="pageInfo">${esc(t('tx.pageinfo', {total: rows.length, page: local.page, pages}))}</span>
      <div style="display:flex;gap:8px;align-items:center">
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="prevPage" ${local.page<=1?'disabled':''}><span class="hz-i hz-i--chevron-left hz-i--sm" aria-hidden="true"></span>${t('tx.prev')}</button>
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="nextPage" ${local.page>=pages?'disabled':''}>${t('tx.next')}<span class="hz-i hz-i--chevron-right hz-i--sm" aria-hidden="true"></span></button>
      </div>
    </div>` : renderCalendarHtml(rows, settings)}`;
}
// legacy 列表区域局部重绘（搜索 IME 保焦点：不重建 #searchFilter）。
function renderLegacyListRegion(local, context) {
  const region = $('#legacyListRegion');
  if (!region) { renderLegacyTransactions(local, context); return; }
  const settings = settingsOf(context);
  const rows = filteredRows(local);
  const rowIds = new Set(rows.map(t => t.id));
  local.selected = new Set([...local.selected].filter(id => rowIds.has(id)));
  const pages = Math.max(1, Math.ceil(rows.length/40));
  local.page = Math.min(Math.max(1, local.page||1), pages);
  const visible = rows.slice((local.page-1)*40, local.page*40);
  region.innerHTML = legacyListHtml(local, rows, visible, settings, pages);
  const summary = $('#legacySummary');
  if (summary) summary.innerHTML = currencySummaryHtml(rows);
  const banner = $('#legacyScopeBanner');
  if (banner) banner.innerHTML = accountScopeBannerHtml(local, rows.length);
  const toolbar = $('#legacyToolbar');
  if (toolbar) toolbar.innerHTML = legacyToolbarHtml(local);
  errorAt('#filterError', filterProblem(local.filters));
}
// legacy 单行勾选态更新（不整页重绘）。
function updateLegacyRowSelection(local, id) {
  const body = $('#transactionsBody');
  const toolbar = $('#legacyToolbar');
  if (toolbar) toolbar.innerHTML = legacyToolbarHtml(local);
  if (!body || typeof body.querySelectorAll !== 'function') return;
  const selected = local.selected.has(id);
  for (const check of Array.from(body.querySelectorAll('[data-select]'))) {
    if (check.getAttribute('data-select') !== id) continue;
    check.checked = selected;
  }
}
// legacy 导入历史区块（懒计算：展开才扫描批次）。
function legacyBatchesHtml(local, state) {
  const importBatches = Array.isArray(state.importBatches) ? state.importBatches : [];
  const present = new Set(state.transactions.map(t => t.id));
  const batchesHtml = importBatches.length ? [...importBatches].reverse().map(batch => {
    const remaining = (batch.transactionIds||[]).filter(id => present.has(id)).length;
    const date = Date.parse(batch.importedAt);
    return `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)">
      <div style="min-width:0;flex:1"><strong style="font:600 15px/20px var(--font-sans)">${esc(batch.label||t('tx.batches.label'))}</strong><span class="small hz-muted" style="display:block">${esc(t('tx.batches.meta', {date: Number.isFinite(date)?new Date(date).toLocaleString(localeOf()):t('common.unknown'), count: batch.transactionIds?.length||0, accounts: batch.createdAccounts?.length?esc(t('tx.batches.newaccounts', {n: batch.createdAccounts.length})):'', remaining: !batch.undoneAt&&remaining!==batch.transactionIds?.length?esc(t('tx.batches.remaining', {n: remaining})):''}))}</span></div>
      ${batch.undoneAt?`<span class="hz-status hz-status--neutral">${t('status.undone')}</span>`:`<button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-undo-import="${esc(batch.id)}"><span class="hz-i hz-i--undo-2" aria-hidden="true"></span>${t('tx.batches.undo')}</button>`}
    </div>`;
  }).join('') : `<p class="small hz-muted">${t('tx.batches.empty')}</p>`;
  return `
    <section class="hz-card hz-card--flush" style="padding:2px 20px" aria-labelledby="txBatches">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 2px 4px"><h2 class="heading" id="txBatches">${t('tx.batches')}</h2><span class="small hz-muted">${t('tx.batches.note')}</span></div>
      <div style="padding:6px 2px">${latestImportHtml(state, scopedAccount(local), 'tx.batches')}</div>
      ${batchesHtml}
    </section>`;
}
// 日历视图（动态构建 7 列 hz-card 网格，语义对齐原 renderCalendar）。
function renderCalendarHtml(rows, settings) {
  const L = host().QingZhangLedger;
  const key = $('#calendarMonth')?.value || today().slice(0,7);
  const [y, m] = key.split('-').map(Number);
  const offset = (new Date(y, m-1, 1).getDay()+6)%7;
  const days = new Date(y, m, 0).getDate();
  const cells = Array.from({length:days}, (_, i) => {
    const date = key+'-'+String(i+1).padStart(2,'0');
    const items = rows.filter(t => t.date===date);
    const currencies = [...new Set(items.map(t => t.currency))];
    const summary = currencies.length===1 ? L.summary(items) : null;
    return `<button class="qz-cal-cell${date===today()?' qz-cal-cell--today':''}" type="button" data-calendar-day="${date}" aria-label="${esc(t('calendar.seeall', {n: items.length, date}))}">
      <b>${i+1}</b>
      ${summary ? `${summary.expense?`<small style="color:var(--ink)">${MINUS}${money(summary.expense, currencies[0])}</small>`:''}${summary.income?`<small style="color:var(--inflow)">+${money(summary.income, currencies[0])}</small>`:''}` : currencies.length>1?`<small>${t('calendar.multicurrency')}</small>`:''}
      ${items.length?`<small>${items.length} ${T().lang()==='en'?'entries':'笔'}</small>`:''}
    </button>`;
  }).join('');
  return `<section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="calH">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
      <h2 class="heading" id="calH">${T().lang()==='en'?`${y} / ${m}`:`${y} 年 ${m} 月`}</h2>
      <div style="display:flex;gap:8px;align-items:center">
        <button class="hz-btn hz-btn--secondary hz-btn--icon hz-btn--sm" type="button" id="prevCalendar" aria-label="${t('review.month.prev')}"><span class="hz-i hz-i--chevron-left" aria-hidden="true"></span></button>
        <input class="hz-input" type="month" id="calendarMonth" value="${esc(key)}" aria-label="${t('review.month.select')}" style="min-height:36px;width:auto">
        <button class="hz-btn hz-btn--secondary hz-btn--icon hz-btn--sm" type="button" id="nextCalendar" aria-label="${t('review.month.next')}"><span class="hz-i hz-i--chevron-right" aria-hidden="true"></span></button>
      </div>
    </div>
    <div class="qz-cal-grid">
      ${(T().lang()==='en'?['Mon','Tue','Wed','Thu','Fri','Sat','Sun']:['一','二','三','四','五','六','日']).map(d => `<span class="qz-cal-head">${d}</span>`).join('')}
      ${'<span class="qz-cal-cell qz-cal-cell--empty"></span>'.repeat(offset)}
      ${cells}
    </div>
  </section>`;
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  const local = createLocal();
  let disposed = false;
  let renderVersion = 0;
  let renderVersionRestored = false;
  const cleanups = [];

  // 保存/恢复视图态快照（不含任何账本数据）。clauses/filters 深拷贝，
  // 集合转数组——快照与实例互不共享可变引用。
  function saveMemory() {
    try {
      viewMemory.set(memoryKey(), {
        activityFilters: { ...local.activityFilters },
        activitySelected: [...local.activitySelected],
        activityPage: local.activityPage,
        filters: clone(local.filters || {}),
        clauses: clone(local.clauses || []),
        page: local.page,
        ledgerMode: local.ledgerMode,
        selected: [...local.selected],
        advanced: local.advanced,
        sort: local.sort,
        queryId: local.queryId,
        importUndoOpen: local.importUndoOpen,
        importUndoSelected: [...local.importUndoSelected],
        detailFocusId: local.detailFocusId,
        accountScope: local.accountScope,
      });
    } catch { /* 快照失败不阻断 */ }
  }
  // 恢复视图态快照（不含任何账本数据）。clauses/filters 深拷贝，集合转
  // 数组——快照与实例互不共享可变引用。只在「返回详情」场景消费
  // （detailFocusId 在场且账户范围一致）：普通视图切换保持既有全新态
  // 语义（tests/single-tier-ui 等钉死每次进入是干净 Activity），详情
  // 返回则恢复筛选/页码/勾选/焦点（consume-once，取走即清）。
  function restoreMemory() {
    const key = memoryKey();
    const snap = viewMemory.get(key);
    if (!snap || !snap.detailFocusId) return;
    if ((snap.accountScope || '') !== (local.accountScope || '')) { local.detailFocusId = ''; return; }
    local.detailFocusId = snap.detailFocusId;
    local.activityFilters = { ...snap.activityFilters };
    local.activitySelected = new Set(snap.activitySelected);
    local.activityPage = snap.activityPage || 1;
    local.filters = clone(snap.filters || {});
    local.clauses = clone(snap.clauses || []);
    local.page = snap.page || 1;
    local.ledgerMode = snap.ledgerMode || 'list';
    local.selected = new Set(snap.selected);
    local.advanced = Boolean(snap.advanced);
    local.sort = snap.sort || 'date-desc';
    local.queryId = snap.queryId || '';
    local.importUndoOpen = Boolean(snap.importUndoOpen);
    local.importUndoSelected = new Set(snap.importUndoSelected);
    // consume-once：焦点记忆只服务一次返回；快照保留其余视图态供保存。
    viewMemory.set(key, { ...snap, detailFocusId: '' });
  }

  function mount(root) {
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#transactionsBody') : null);
    if (!pageRoot) return [];
    // Coffer Activity 委托（原 bindUi :4767-4779 迁入）+ legacy 域的
    // flow chips/ledgerMode/calendarDay/undo-import/编辑删除复制/批量操作/
    // 分页（原 handleAction 相应分支迁入；动作本体经桥转发闭包实现）。
    const onInput = event => {
      if (disposed) return;
      // IME composition 进行中不重绘（compositionend 补一次）；重绘只落
      // 列表区域，不重建输入框——焦点/光标/输入法状态天然保留。
      if (event.isComposing) return;
      if (event.target.id === 'cofferSearch') { local.activityFilters.search = event.target.value; local.activityPage = 1; renderActivityListRegion(local, context); return; }
      if (event.target.id === 'searchFilter') { local.filters.search = event.target.value; local.page = 1; local.selected.clear(); renderLegacyListRegion(local, context); return; }
    };
    const onCompositionEnd = event => {
      if (disposed) return;
      if (event.target.id === 'cofferSearch') { local.activityFilters.search = event.target.value; local.activityPage = 1; renderActivityListRegion(local, context); return; }
      if (event.target.id === 'searchFilter') { local.filters.search = event.target.value; local.page = 1; local.selected.clear(); renderLegacyListRegion(local, context); return; }
    };
    // 导入历史撤销流程（localdev「我的账本」）：
    //  - 勾选（data-import-batch-select，onChange 处理）只更新独立批次多
    //    选集 local.importUndoSelected，与交易列表 activitySelected /
    //    selected 互不影响；已撤销批次不渲染复选框（不可勾选）。
    //  - 行内「撤销」（data-import-batch-undo）等价于只选该行并直接预览。
    //  - 「撤销所选 N 个批次」对多选集整体预览。预览→确认弹窗→经
    //    bridge.undoImportBatches（ledger-actions 具名动作，一次
    //    POST /api/ledger）提交；取消/关闭只关弹窗，不改账本/版本/批次
    //    状态、不发任何请求。
    const escHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
    function cofferImportUndoPreview(ids) {
      const state = contextState();
      const active = (state.importBatches || []).filter(batch => !batch.undoneAt && ids.includes(batch.id));
      if (active.length !== [...new Set(ids)].length) { toast(t('msg.undoimportmissing')); return; }
      const b = bridge();
      if (typeof b.previewImportUndo !== 'function') { toast(t('msg.undofailed')); return; }
      let preview;
      try { preview = b.previewImportUndo(ids); }
      catch (error) { toast(error && error.message ? error.message : t('msg.undofailed')); return; }
      const batchNames = (preview.token.batchIds || []).map(id => (state.importBatches || []).find(batch => batch.id === id)?.label || t('tx.batches.label'));
      const lines = [
        t('mm.imports.confirm.lines', { batches: batchNames.join('、') }),
        t('mm.imports.confirm.transactions', { n: preview.removedTransactions }),
        t('mm.imports.confirm.accounts', { n: preview.removedAccounts }),
        t('mm.imports.confirm.openings', { n: preview.revertedOpeningAccounts }),
      ];
      const message = `${lines.map(escHtml).join('<br>')}<br><span class="small hz-muted">${escHtml(t('mm.imports.confirm.note'))}</span>`;
      if (typeof b.openEditor === 'function') b.openEditor(t('mm.imports.confirm.title'), `<div class="body">${message}</div>`, () => {
        if (typeof b.undoImportBatches !== 'function') { toast(t('msg.undofailed')); return; }
        // editorForm 的异步约定：返回 Promise → resolve 才关弹窗，reject
        // 时错误显示在 #editorError 且弹窗不关（actions-legacy.js:219-223）。
        // undoImportBatches 失败统一 reject：页面在此分流（409/待核对/其余），
        // 并把需要用户看到的文案以 rejected Promise 回给弹窗处理。
        return Promise.resolve(b.undoImportBatches(ids)).then(() => undefined, error => {
          // 409（REVISION_CONFLICT）：账本已被其他页面更新，commit 路径的
          // onRejected 已显示存储警告条——这里补「请重新预览」提示，不
          // 自动重试。
          if (error && error.code === 'REVISION_CONFLICT') { toast(t('mm.imports.stale')); return; }
          // 断网/超时/响应丢失：保存可能已生效也可能未生效——不自动重
          // 试（避免双写），显示「保存结果待核对」并重读账本核对（已生
          // 效 → 刷新为已撤销；未生效 → 允许重新预览；重读失败继续待核
          // 对）。此类结果未知，静默关闭弹窗让用户重新进入流程。
          const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
          if ((offline || /网络|fetch|network|Failed to fetch|timeout|Timeout/i.test(String(error && error.message || ''))) && typeof b.verifyImportUndoOutcome === 'function') {
            toast(t('mm.imports.pending'));
            b.verifyImportUndoOutcome();
            return;
          }
          // 其余拒绝（预检「批次不存在或已撤回」、确认段版本/用户核对、
          // 服务器 500 等）：preCommit 错误尚未 toast 过，这里补上；commit
          // 路径内发生的错误已由 commitLedgerAction 的 onRejected toast，
          // 不重复。两类都保证「确认撤销」之后界面有明确结果反馈。
          if (error && error.preCommit) toast(String(error.message || t('msg.undofailed')));
          return;
        });
      }, t('mm.imports.confirm.ok'));
    }
    const onChange = event2 => {
      if (disposed) return;
      // id 型账户下拉（两模式共用）：变更经导航写路由，渲染由 hashchange 承接。
      if (event2.target.id === 'sortFilter') { local.sort = event2.target.value; local.page = 1; renderTransactions(local, context); return; }
      if (event2.target.id === 'savedQuery') {
        local.queryId = event2.target.value;
        const query = contextState().queries.find(q => q.id === local.queryId);
        if (query) {
          setFilters(local, query.filters);
          local.sort = query.sort || 'date-desc';
          const savedScope = query.scopeAccountId || '';
          const scopeMissing = savedScope && !contextState().accounts.some(a => a.id === savedScope);
          if (scopeMissing) local.filters.accountId = savedScope;
          const nextScope = scopeMissing ? '' : savedScope;
          if (nextScope !== (local.accountScope || '')) {
            navigateAccountScope(local, nextScope, context);
            return;
          }
        }
        renderTransactions(local,context); return;
      }
      if (event2.target.id === 'accountScopeFilter') { navigateAccountScope(local, event2.target.value === 'all' ? '' : event2.target.value, context); return; }
      if (event2.target.id === 'cofferPeriod') { local.activityFilters.period = event2.target.value; local.activityPage = 1; renderActivityListRegion(local, context); return; }
      if (event2.target.dataset.cofferSelect) {
        // 勾选只更新对应行与工具栏，不整页重绘（搜索框/焦点不受影响）。
        event2.target.checked ? local.activitySelected.add(event2.target.dataset.cofferSelect) : local.activitySelected.delete(event2.target.dataset.cofferSelect);
        updateActivityRowSelection(local, event2.target.dataset.cofferSelect);
        return;
      }
      if (event2.target.dataset.importBatchSelect) { event2.target.checked ? local.importUndoSelected.add(event2.target.dataset.importBatchSelect) : local.importUndoSelected.delete(event2.target.dataset.importBatchSelect); renderCofferActivity(local, context); return; }
      if (event2.target.dataset.select) {
        event2.target.checked ? local.selected.add(event2.target.dataset.select) : local.selected.delete(event2.target.dataset.select);
        updateLegacyRowSelection(local, event2.target.dataset.select);
        return;
      }
      if (event2.target.id === 'calendarMonth') { renderLegacyListRegion(local, context); return; }
    };
    // 打开详情前记住来源行（返回时恢复焦点）；桥/钩子双路径同一入口。
    // 快照立即落盘：controller 离开视图即销毁实例，焦点记忆必须存活。
    // 来处路由参数（账户范围）也在此记录：生产桥 openCofferDetail 在
    // C 的 actions-legacy（只记 detailReturnView，不记参数）——页面在
    // 调桥前补写 detailReturnParams，detail 页 detailBack 据此恢复范围。
    function openDetail(id) {
      if (!id) return;
      local.detailFocusId = id;
      saveMemory();
      const holder = host().QingZhangHzAppRouter;
      const store = holder && holder.store;
      const current = holder && holder.router ? holder.router.current() : null;
      if (store && typeof store.setRuntime === 'function' && current && current.view !== 'detail') {
        store.setRuntime({ detailReturnView: current.view, detailReturnParams: { ...(current.params || {}) } });
      }
      const b = bridge();
      if (b.openCofferDetail) { b.openCofferDetail(id); return; }
      const h = hook();
      if (h && typeof h.openCofferDetail === 'function') h.openCofferDetail(id);
    }
    // 行级点击兜底：非交互区域（含金额列）整行进详情；复选框/按钮/链接/
    // 输入等真正交互控件不触发。button 命中时仍走下方按钮分发（保持既有
    // data-edit/data-duplicate 等语义）。
    function rowDetailFallback(event) {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return false;
      if (target.closest('button, a, input, select, textarea, label, [data-no-row-detail]')) return false;
      const row = target.closest('[data-coffer-row], [data-row-detail]');
      if (!row) return false;
      const id = row.getAttribute('data-coffer-row') || row.getAttribute('data-row-detail');
      if (!id) return false;
      openDetail(id);
      return true;
    }
    const onClick = event => {
      if (disposed) return;
      const target = event.target;
      const closest = target && typeof target.closest === 'function' ? sel => target.closest(sel) : () => null;
      // 手机卡片：role=button 的 div（非原生 button），点击直接进详情。
      const card = closest('[data-coffer-detail][role="button"]');
      if (card) { openDetail(card.getAttribute('data-coffer-detail')); return; }
      const button = closest('button');
      if (!button) { rowDetailFallback(event); return; }
      const b = bridge();
      const d = button.dataset;
      // 清除账户筛选/关闭「账户不存在」提示：一律导航到无参 #/transactions
      //（路由是唯一权威，刷新与前进后退随之还原）。
      if (button.id === 'manageActivity') { local.manageOpen = !local.manageOpen; renderTransactions(local, context); return; }
      if (libraryAction(button, contextState(), b, categoryOptions)) return;
      if (button.id === 'saveQuery') {
        const filters = readFilters(local), scopeAccountId = local.accountScope, sort = local.sort;
        if (filterProblem(filters)) { toast(filterProblem(filters)); return; }
        b.openEditor('保存筛选','<label>筛选名称<input class="hz-input" name="name" maxlength="80" required></label>', fd => {
          const name = fd.get('name').trim();
          if (!name) throw Error('请输入筛选名称');
          const id = crypto.randomUUID();
          return b.saveLedgerChange(p => p.queries.push({id,name,filters,scopeAccountId,sort}), '筛选已保存');
        }); return;
      }
      if (button.id === 'deleteQuery') {
        const id = local.queryId;
        b.openEditor('删除筛选','<p>删除选中的已保存筛选？</p>', () => b.saveLedgerChange(p => { p.queries = p.queries.filter(q=>q.id!==id); }, '筛选已删除').then(()=>{local.queryId=''; renderTransactions(local,context);})); return;
      }
      if (button.id === 'advancedActivity') {
        const {search,flow,period} = local.activityFilters;
        const range = activityRange(period);
        setFilters(local,{search,flow,...range}); renderTransactions(local,context); return;
      }
      if (button.id === 'simpleActivity') { local.advanced = false; renderTransactions(local,context); return; }
      if (button.id === 'accountScopeClear' || button.id === 'accountScopeDismiss') { navigateAccountScope(local, '', context); return; }
      if (button.id === 'cofferImportsToggle') {
        const panel = $('#cofferImportsPanel');
        local.importUndoOpen = !local.importUndoOpen;
        button.setAttribute('aria-expanded', String(local.importUndoOpen));
        panel.hidden = !local.importUndoOpen;
        panel.innerHTML = local.importUndoOpen ? cofferImportsHtml(local, contextState()) : '';
        return;
      }
      if (button.id === 'importUndoSelectAll') {
        const state = contextState();
        for (const batch of (state.importBatches || [])) if (!batch.undoneAt) local.importUndoSelected.add(batch.id);
        renderCofferActivity(local, context); return;
      }
      if (button.id === 'importUndoSelected') {
        const ids = [...local.importUndoSelected];
        if (!ids.length) return;
        cofferImportUndoPreview(ids); return;
      }
      if (d.importBatchUndo) {
        // 单行「撤销」= 只选该行并直接预览。
        const id = d.importBatchUndo;
        const state = contextState();
        if (!(state.importBatches || []).some(batch => batch.id === id && !batch.undoneAt)) { toast(t('msg.undoimportmissing')); return; }
        local.importUndoSelected.clear(); local.importUndoSelected.add(id);
        renderCofferActivity(local, context);
        cofferImportUndoPreview([id]); return;
      }
      if (d.cofferFlow) { local.activityFilters.flow = d.cofferFlow; local.activityPage = 1; renderCofferActivity(local, context); return; }
      if (d.cofferDetail) { openDetail(d.cofferDetail); return; }
      if (button.id === 'activityPrevPage') { local.activityPage = Math.max(1, (local.activityPage||1)-1); renderActivityListRegion(local, context); return; }
      if (button.id === 'activityNextPage') { local.activityPage = (local.activityPage||1)+1; renderActivityListRegion(local, context); return; }
      if (button.id === 'cofferReset') { local.activityFilters = {search:'',flow:'all',period:'all'}; local.activityPage = 1; renderCofferActivity(local, context); return; }
      if (button.id === 'cofferClearSelection') { local.activitySelected.clear(); renderCofferActivity(local, context); return; }
      if (button.id === 'cofferDelete') { if (b.deleteCofferSelection) b.deleteCofferSelection(); return; }
      if (d.flowChip) {
        const f = readFilters(local);
        f.flow = d.flowChip;
        setFilters(local, f);
        renderTransactions(local, context);
        return;
      }
      if (d.ledgerMode) { local.ledgerMode = d.ledgerMode; renderTransactions(local, context); return; }
      if (d.calendarDay) {
        const f = readFilters(local);
        setFilters(local, {...f, from:d.calendarDay, to:d.calendarDay});
        local.ledgerMode = 'list';
        renderTransactions(local, context);
        return;
      }
      if (d.undoImport) { if (supportsServerFeatures()) { cofferImportUndoPreview([d.undoImport]); return; } if (b.undoImport) b.undoImport(d.undoImport); return; }
      if (d.editEdit) { if (b.openCofferEntry) b.openCofferEntry(d.editEdit); else if (b.openEntry) b.openEntry(d.editEdit); return; }
      if (d.edit) {
        // localdev 下 data-edit 改道只读详情层；legacy 模式保持 openEntry（原
        // handleAction :4529 分支，闭包权威实现经桥）。
        if (supportsServerFeatures()) { openDetail(d.edit); }
        else if (b.openEntry) b.openEntry(d.edit);
        return;
      }
      if (d.duplicate) { if (b.openEntry) b.openEntry(d.duplicate, true); return; }
      if (d.delete) { if (b.deleteTransactions) b.deleteTransactions(new Set([d.delete])); return; }
      if ('clauseRemove' in d) { local.clauses.splice(Number(d.clauseRemove),1); renderClauses(local); local.page=1; renderTransactions(local, context); return; }
      const selection = supportsServerFeatures() && !local.advanced ? local.activitySelected : local.selected;
      if (button.id === 'selectFilteredRows' || button.id === 'batchAccount') {
        const currentRows = () => supportsServerFeatures() && !local.advanced ? cofferRows(local) : filteredRows(local);
        if (button.id === 'selectFilteredRows') {
          currentRows().forEach(row => selection.add(row.id));
          renderTransactions(local,context);
          return;
        }
        host().QingZhangBulkAccountUI.open({
          ledger:contextState, identity:memoryKey,
          selection:() => currentRows().filter(row => selection.has(row.id)).map(row => row.id),
          openEditor:b.openEditor, esc, english:T().lang()==='en',
          save:mutate => b.saveLedgerChange(mutate,t('entry.saved')).then(() => renderTransactions(local,context))
        });
        return;
      }
      if (button.id === 'batchConfirm') { if (b.batchConfirm) b.batchConfirm([...selection]); return; }
      if (button.id === 'batchCategory') { batchEdit(selection, 'category'); return; }
      if (button.id === 'batchTags') { batchEdit(selection, 'tags'); return; }
      if (button.id === 'batchDelete') { if (b.deleteTransactions) b.deleteTransactions(local.selected); return; }
      if (button.id === 'batchClear') { local.selected.clear(); renderTransactions(local, context); return; }
      if (button.id === 'prevPage') { local.page--; renderLegacyListRegion(local, context); return; }
      if (button.id === 'nextPage') { local.page++; renderLegacyListRegion(local, context); return; }
      if (button.id === 'prevCalendar' || button.id === 'nextCalendar') {
        const monthInput = $('#calendarMonth');
        if (monthInput) {
          const L = host().QingZhangLedger;
          const step = button.id==='prevCalendar'?-1:1;
          const [y, m] = monthInput.value.split('-').map(Number);
          monthInput.value = L.localDate(new Date(y, m-1+step, 1)).slice(0,7);
          renderTransactions(local, context);
        }
        return;
      }
    };
    // 键盘可达：手机卡片是 role=button tabindex=0 的 div（无原生 button
    // 语义），Enter/Space 显式触发 click；桌面行内商户按钮原生支持。
    const onKeydown = event => {
      if (disposed) return;
      if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
      const target = event.target;
      if (!target || typeof target.closest !== 'function' || typeof target.getAttribute !== 'function') return;
      if (target.getAttribute('role') !== 'button' || !target.getAttribute('data-coffer-detail')) return;
      event.preventDefault?.();
      openDetail(target.getAttribute('data-coffer-detail'));
    };
    // resize 跨断点：只重绘列表区域（勾选/页码保留，页码在渲染时钳制）。
    let phoneLayout = isPhoneLayout();
    const onResize = () => {
      if (disposed) return;
      const next = isPhoneLayout();
      if (next === phoneLayout) return;
      phoneLayout = next;
      if (!local.advanced && supportsServerFeatures()) renderActivityListRegion(local, context);
    };
    const w = host();
    if (typeof w.addEventListener === 'function') w.addEventListener('resize', onResize);
    pageRoot.addEventListener('input', onInput);
    pageRoot.addEventListener('compositionend', onCompositionEnd);
    pageRoot.addEventListener('change', onChange);
    pageRoot.addEventListener('click', onClick);
    pageRoot.addEventListener('keydown', onKeydown);
    const cleanup = () => {
      pageRoot.removeEventListener('input', onInput);
      pageRoot.removeEventListener('compositionend', onCompositionEnd);
      pageRoot.removeEventListener('change', onChange);
      pageRoot.removeEventListener('click', onClick);
      pageRoot.removeEventListener('keydown', onKeydown);
      if (typeof w.removeEventListener === 'function') w.removeEventListener('resize', onResize);
    };
    cleanups.push(cleanup);
    return [cleanup];
  }

  function render(params) {
    const version = ++renderVersion;
    if (disposed || version !== renderVersion) return;
    // 账户范围每次渲染从路由参数重算（不粘滞）：id 未知 → 提示 + 回落全量。
    const accountId = params && typeof params.accountId === 'string' ? params.accountId : '';
    // 新实例（返回视图时 controller 重建）先恢复同用户同范围的视图态。
    if (!renderVersionRestored) { renderVersionRestored = true; local.accountScope = accountId; restoreMemory(); }
    local.accountScope = accountId;
    local.accountMissing = Boolean(accountId) && !contextState().accounts.some(a => a.id === accountId);
    renderTransactions(local, context);
    saveMemory();
    // 详情返回：焦点恢复到打开详情的那一行/卡片（行内可聚焦按钮优先，
    // 其次手机卡片本体）。consume-once：恢复一次即清，普通重渲染不抢焦点。
    const focusId = local.detailFocusId;
    if (focusId) {
      local.detailFocusId = '';
      const body = $('#transactionsBody');
      if (body && typeof body.querySelectorAll === 'function') {
        for (const row of Array.from(body.querySelectorAll('[data-entry-id], [data-row-detail]'))) {
          const id = row.getAttribute('data-entry-id') || row.getAttribute('data-row-detail');
          if (id !== focusId) continue;
          const focusable = (typeof row.querySelector === 'function' && row.querySelector('button[data-coffer-detail], button[data-edit]')) || (row.getAttribute && row.getAttribute('tabindex') === '0' ? row : null);
          if (focusable && typeof focusable.focus === 'function') { try { focusable.focus(); } catch { /* 焦点失败不阻断 */ } }
          break;
        }
      }
    }
  }

  function unmount() {
    saveMemory();
    disposed = true;
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() {
    // §2 规则 7 表单草稿保护：筛选栏有内容或已勾选行时视为有草稿。
    return Boolean(local.activityFilters.search) || local.activitySelected.size > 0
      || Boolean(local.filters && local.filters.search) || local.selected.size > 0;
  }

  return { id: 'transactions', mount, render, unmount, hasDraft, local, renderTransactions: () => renderTransactions(local, context), setFilters: f => setFilters(local, f) };
}
