// =========================================================
// app/controller.js — 门面/控制器（迁移手册 §1.1 / §6）
//
// 职责：
//  1. 装配页面注册表（registry：17 视图，含 reports/money-flows）并驱动 router。
//  2. switchView(name)/render() 的对外行为与旧闭包一致（更新 .qz-viewnav
//     aria-current/is-active、隐藏其余 .qz-view、renderCurrent 分发、
//     scrollTo 顶部，hz-ui-app.js:517-550），内部改为 router.navigate +
//     页面实例 render（本批次页面仍是兼容包装，分发回闭包 renderer）。
//  3. HzUI 钩子宿主（§6：接口面与 hz-ui-app.js:5047 一字不减）——由
//     bootstrap.js 装配到 window.QingZhangHzUI（见 bootstrap）。
//
// §7 零相对依赖规则：不 import 兄弟模块；store/router/pages/HzUI 桥全部
// 经 createController 参数注入或从 window.QingZhangHzAppModules 取。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
function dom() { return typeof document === 'undefined' ? null : document; }
const $$ = (selector, scope) => Array.from((scope || dom() || { querySelectorAll: () => [] }).querySelectorAll(selector));
const $ = (selector, scope) => (scope || dom()).querySelector(selector);
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function setHidden(el, hidden) {
  if (!el) return;
  el.hidden = Boolean(hidden);
  el.classList.toggle('qz-hidden', Boolean(hidden));
}

// createController({ store, router, pageFactories, legacyRender, modules })
//  - pageFactories：{ view → createPage 工厂 }（bootstrap 从 window.QingZhangHzAppModules 收集）。
//  - legacyRender(viewName)：兼容包装；本批次页面未迁完时调用闭包 renderXxx。
//  - modules：window.QingZhangHzAppModules（HzUI 桥转发面，见 bootstrap）。
export function createController(options) {
  const store = options.store;
  let router = options.router || null;
  const modules = options.modules || {};
  const legacyRender = options.legacyRender || (() => {});
  const T = () => host().QingZhangI18n;
  const t = (key, params) => T().t(key, params);
  const motionReduced = () => {
    const settings = store.getSettings();
    return settings.reduceMotion === true || (host().matchMedia && host().matchMedia('(prefers-reduced-motion: reduce)').matches);
  };

  // ---------- 页面实例注册表（兼容包装或真页面工厂） ----------
  const pageFactories = options.pageFactories || {};
  const instances = {}; // view → { factory, instance }
  function pageFor(view) {
    if (!instances[view]) {
      const factory = pageFactories[view] || null;
      instances[view] = { factory, instance: factory ? factory(controllerContext) : null };
    }
    return instances[view].instance;
  }
  function pageLocal(view) {
    const instance = instances[view] && instances[view].instance;
    return instance && instance.local ? instance.local : {};
  }
  function clearPageInstances() {
    for (const view of Object.keys(instances)) {
      const instance = instances[view].instance;
      if (instance && typeof instance.unmount === 'function') { try { instance.unmount(); } catch { /* 忽略 */ } }
    }
    for (const view of Object.keys(instances)) delete instances[view];
  }

  // ---------- 旧 switchView 的对外行为（hz-ui-app.js:517-530 逐语义） ----------
  let view = 'transactions';
  function applyViewChrome(name) {
    view = name;
    store.setView(name);
    $$('.qz-viewnav').forEach(node => {
      const active = node.dataset.view === name;
      node.classList.toggle('is-active', active);
      if (node.hasAttribute('aria-current')) node.setAttribute('aria-current', active ? 'page' : 'false');
    });
    $$('.hz-tabs [data-view]').forEach(node => {
      const active = node.dataset.view === name;
      node.classList.toggle('is-active', active);
      if (active) node.setAttribute('aria-current', 'page'); else node.removeAttribute('aria-current');
    });
    $$('.qz-view').forEach(node => setHidden(node, node.id !== name + 'View'));
  }
  function scrollTop() {
    host().scrollTo?.({ top: 0, behavior: motionReduced() ? 'auto' : 'smooth' });
  }

  // renderCurrent 的 map（hz-ui-app.js:531-533 形状钉死：detail: renderDetail
  // 出现在 map 字面量里，tests/coffer-local.test.mjs:1233——该断言钉的是
  // compat-legacy 旧闭包 map 的 detail 项存在，不是本 map 的全量形状）——
  // map 保留在本模块；本批次每项仍是「闭包 renderer 名」的兼容分发。
  // reports/money-flows：My money 新视图批次追加（工厂缺席时 pageFor 得
  // null 实例 → legacyRender no-op，不出错也不造假渲染）。
  const renderMap = { home: renderCurrentPage('home'), overview: renderCurrentPage('overview'), transactions: renderCurrentPage('transactions'), review: renderCurrentPage('review'), insights: renderCurrentPage('insights'), categories: renderCurrentPage('categories'), accounts: renderCurrentPage('accounts'), organizations: renderCurrentPage('organizations'), together: renderCurrentPage('together'), group: renderCurrentPage('group'), wallet: renderCurrentPage('wallet'), settings: renderCurrentPage('settings'), detail: renderCurrentPage('detail'), inbox: renderCurrentPage('inbox'), budgets: renderCurrentPage('budgets'), reports: renderCurrentPage('reports'), 'money-flows': renderCurrentPage('money-flows'), privacy: renderCurrentPage('privacy'), agent: renderCurrentPage('agent'), help: renderCurrentPage('help') };
  function renderCurrentPage(viewName) {
    return function () {
      const instance = pageFor(viewName);
      if (instance && typeof instance.render === 'function' && !instance.legacyRender) instance.render(currentParams());
      else legacyRender(viewName);
    };
  }
  function currentParams() {
    const route = router ? router.current() : null;
    return route && route.params ? { ...route.params } : {};
  }

  function updateInboxBadge() {
    // 评审第 5 条：优先调用 inbox 页实例的真实现（读待核对数/组邀请数/
    // 组织邀请数——pages/inbox/index.js 的 updateInboxBadge(local)）；
    // 实例不可用时退回运行时桥（runtime.js 转发位），最后兜底为 0。
    const instance = pageFor('inbox');
    if (instance && typeof instance.updateInboxBadge === 'function' && !instance.disposed) { instance.updateInboxBadge(); return; }
    const R = host().QingZhangHzAppRuntime;
    if (R && typeof R.updateInboxBadge === 'function') R.updateInboxBadge();
  }

  function renderCurrent() {
    try { updateInboxBadge(); } catch (e) { /* 徽标失败不阻断页面渲染 */ }
    try { updateShellCounts(); } catch (e) { /* 壳计数失败不阻断页面渲染 */ }
    (renderMap[view] || (() => {}))();
  }
  // 壳顶部计数（compat-legacy render() 的壳部分等价物，module 壳下由本
  // 控制器承接）：#navReviewCount 恒为全局待核对数；#reviewPageCount 在
  // review 视图带账户范围（#/review?accountId=…）时与页体同口径——按
  // L.accountMatch（转账两腿 + 旧行名称/币种回退）计数；accountId 未知
  // 时页体回落全量，徽标同样回落全量，绝不与页体矛盾。
  function updateShellCounts() {
    const transactions = store.getState().transactions || [];
    const pending = transactions.filter(txn => !txn.confirmed);
    const navReviewCount = $('#navReviewCount');
    if (navReviewCount) navReviewCount.textContent = pending.length;
    const reviewPageCount = $('#reviewPageCount');
    if (reviewPageCount) {
      let shown = pending.length;
      if (view === 'review') {
        const {accountId, inbox} = currentParams();
        const account = accountId ? (store.getState().accounts || []).find(a => a.id === accountId) : null;
        const L = host().QingZhangLedger;
        const queue = inbox === '1' ? pending.filter(L.isInboxPending) : pending;
        shown = account && L && typeof L.accountMatch === 'function' ? queue.filter(txn => L.accountMatch(txn, account)).length : queue.length;
      }
      reviewPageCount.textContent = shown ? t('review.pendingcount', { n: shown }) : t('review.nocount');
    }
    const todayLabel = $('#todayLabel');
    if (todayLabel) todayLabel.textContent = new Date().toLocaleDateString(T().localeOf(), { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  }
  function render() {
    // 旧闭包的 render() = 顶部计数/日期 + renderCurrent（compat-legacy:547-560
    // 语义）。计数与日期随页面 render 更新；这里驱动当前页 renderCurrent。
    renderCurrent();
  }

  // ---------- switchView：HzUI 钩子行为不变，内部走 navigate ----------
  function switchView(name, settingsTab) {
    if (!Object.prototype.hasOwnProperty.call(renderMap, name)) return;
    const flags = store.getSyncFlags();
    // 路由参数：detail 从 store.runtime.detailEntryId；group 从 store.runtime
    // （groupMode.current 经 store 的 runtime 暴露，见 bootstrap 装配）。
    const runtime = store.getRuntime();
    let params = {};
    if (name === 'settings' && settingsTab) params = { tab: settingsTab };
    if (name === 'detail' && runtime.detailEntryId) params = { id: runtime.detailEntryId };
    if (name === 'group') {
      const groupCurrent = modules.groupMode && modules.groupMode.current;
      if (groupCurrent) params = { id: groupCurrent };
    }
    const target = { view: name, params };
    if (router) {
      if (!confirmDraftLeave(name)) return; // 草稿保护（§2 规则 7）：用户取消则不离开
      const ok = router.navigate(target);
      if (!ok) return; // hash 写入被拒（不可格式化路由等）：不渲染
      if (router.current() && router.current().view === name) { applyViewChrome(name); scrollTop(); }
      return;
    }
    applyViewChrome(name);
    renderCurrent();
    scrollTop();
  }

  // ---------- 草稿保护（§2 规则 7，评审第 4 条） ----------
  // 离开有草稿的页面（transactions 的筛选/勾选，categories 的编辑草稿）
  // 前先确认。用户取消则留在原视图，草稿不丢。
  // 唯一豁免：transactions → detail。列表进只读详情是「查看」不是「离开」
  // ——筛选/勾选已由页面 viewMemory 快照，返回时恢复（consume-once），
  // 此处弹确认既误导（草稿并不会丢）又阻断正常详情动线。其它来源视图
  // （categories 等编辑页）进 detail 不豁免：编辑草稿无返回恢复机制，
  // 照常确认；切往非 detail 视图的保护语义一律不变。
  function confirmDraftLeave(name) {
    if (name === view) return true;
    if (view === 'transactions' && name === 'detail') return true;
    const previous = instances[view] && instances[view].instance;
    if (!previous || typeof previous.hasDraft !== 'function' || !previous.hasDraft()) return true;
    const T0 = host().QingZhangI18n;
    const en = (T0 && typeof T0.lang === 'function' && T0.lang() === 'en');
    const message = en ? `Leave this view? Unsaved draft input (filters, selections, category edits) will be lost.` : `离开此视图吗？未保存的草稿输入（筛选、勾选、分类编辑）会丢失。`;
    const confirmed = typeof host().confirm === 'function' ? host().confirm(message) : true;
    if (!confirmed) return false;
    return true;
  }

  // ---------- 导航入口（外壳 onNavigate → applyView + render） ----------
  function onNavigate(route) {
    const name = route.view;
    if (!Object.prototype.hasOwnProperty.call(renderMap, name)) return;
    const previousView = view;
    // 同 view 不同 params：只 render 不 unmount（§2 规则 6，如 group A→B）。
    if (previousView !== name) {
      const previous = pageFor(previousView);
      if (previous && typeof previous.unmount === 'function') previous.unmount();
      // unmount 后清缓存：实例 disposed 后 render 永远短路（页面协议 §1.3
      // disposed 守卫），复用缓存会让「切走再切回」呈现空白页。清掉后
      // 下次 pageFor 重建并重新 mount。
      if (previous) delete instances[previousView];
    }
    // 路由参数写回 store.runtime（detail/group 的 id 权威来源，§2 规则 3）。
    if (name === 'detail' && route.params && route.params.id !== undefined) store.setRuntime({ detailEntryId: route.params.id });
    if (name === 'group') {
      if (modules.syncGroupRoute) modules.syncGroupRoute(route.params && route.params.id);
      // groupMode.current（HzUI 钩子与闭包读取的共享状态）同步到 store。
      const actions = store.actions || {};
      if (typeof actions.setGroupMode === 'function') actions.setGroupMode({ current: (route.params && route.params.id) || null });
    }
    const instance = pageFor(name);
    if (instance && instance.mount && !instance.__mounted) {
      const root = dom() && $(`#${name}View`);
      instance.mount(root);
      instance.__mounted = true;
    }
    applyViewChrome(name);
    renderCurrent();
    scrollTop();
  }

  // ---------- 用户切换（§2 规则 5） ----------
  function resetForUserSwitch() {
    store.resetForUserSwitch();
    clearPageInstances();
    const flags = store.getSyncFlags();
    const fallback = { view: (flags.localDevMode || flags.syncMode === 'cloud') ? 'home' : 'overview', params: {} };
    if (router) router.navigate(fallback, { replace: true });
    else { applyViewChrome(fallback.view); renderCurrent(); }
  }

  const controllerContext = {
    store,
    orgFetch: options.orgFetch,
    groupFetch: options.groupFetch,
    updateInboxBadge,
    // Together 首次打开时 group 尚未 mount，按需取得动作实例。
    groupNewPrompt: () => pageFor('group').groupNewPrompt(),
    groupJoinPrompt: () => pageFor('group').groupJoinPrompt(),
    navigate: route => (router ? router.navigate(route) : false),
    currentParams,
    // pages/* 兼容批次需要的窄口（手册 §1.3 context 契约子集）：
    // 真页面 render 已接管时 legacyRender 分发不再走到（见 renderCurrentPage）。
    legacyRender: viewName => legacyRender(viewName),
  };

  const controller = {
    switchView, render, renderCurrent, onNavigate,
    resetForUserSwitch, clearPageInstances,
    pageFor, pageLocal,
    get view() { return view; },
    renderMap,
    setRouter(instance) { router = instance || null; },
  };
  return controller;
}
