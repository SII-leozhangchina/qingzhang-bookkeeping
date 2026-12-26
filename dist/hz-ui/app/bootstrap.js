import { pageFactories, VIEWS, installPageRuntime } from './pages.js';
// =========================================================
// app/bootstrap.js — ES module 入口（两份 HTML 里唯一的 type="module" script）
//
// 职责（迁移手册 §1.1）：
//  1. loadSettings()/applySettings()（store 模块，含 matchMedia 守卫）。
//  2. QingZhangI18n.applyStaticText()。
//  3. init 的 fetch 序列照搬（classifier-rules / merchant-overrides /
//     /api/auth/config → authMode/localDevMode/syncMode/orgMode 装配）。
//  4. state = await loadProjectLedger(...)（store）。
//  5. 创建 store → router → controller；shell 模板同步插入（不 fetch）。
//  6. 挂 window.QingZhangApp 与 window.QingZhangHzUI（§6 接口面）。
//  7. pageshow/storage 监听照搬。
//  8. orgFetch/groupFetch 静默预取。
//  9. catch 块照搬（hideLedger、t('msg.reload')、authRetry 显示）。
//
// 兼容批次（本批次）特殊约定：hz-ui-app.js 闭包仍全量运行并提供全部
// renderXxx/钩子成员。bootstrap 不重复装配 HzUI 门面（避免覆盖闭包的
// 同名钩子）——改为「门面接管协议」：
//  - 闭包已在 init 完成时挂 window.QingZhangHzUI；
//  - bootstrap 只在闭包钩子缺席（未来批次删除旧实现后）时才挂新门面。
//  本批次 bootstrap 的可见行为 = 路由接管：把 hashchange/导航映射到闭包
//  switchView（经 HzUI 钩子调用），并把 bootstrap 的 router/controller 存到
//  window.QingZhangHzAppRouter 供测试与后续批次使用。窗口上原闭包门面
//  接口面一字不减。
//
// §7 零相对依赖规则：ES module 的唯一 import 发生在本文件（入口）→
// 兄弟模块均为「无相互 import」文件；ESM 相对路径仅在浏览器/真实 module
// loader 下解析（tests/router.test.mjs 已验证该路径可加载）。
// =========================================================

import { createRouter, createDefaultRouteFactory } from './router.js';
import { createController } from './controller.js';
import { createStore, emptyState, demoTransactions, prepareRealData } from './store.js';
import { makeOrgFetch, makeGroupFetch } from './legacy-adapter.js';
import { installActions } from './actions-legacy.js';
import { createLedgerStoreBoundary } from './ledger-store-boundary.js';
import { createLedgerCommitter } from './ledger-commit.js';
import { createLedgerAssembly } from './ledger-assembly.js';
import { createLedgerCache, createCachePreference, createCacheChannel } from './ledger-cache.js';
import { ensureShellTemplates } from '../components/shell.js';

function host() { return window; }
const $ = (selector, scope) => (scope || document).querySelector(selector);
const $$ = (selector, scope) => Array.from((scope || document).querySelectorAll(selector));
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function setHidden(el, hidden) {
  if (!el) return;
  el.hidden = Boolean(hidden);
  el.classList.toggle('qz-hidden', Boolean(hidden));
}
function hideLedger() {
  const app = $('#ledgerApp');
  if (app) { app.hidden = true; app.inert = true; }
}
function revealLedger() {
  const app = $('#ledgerApp');
  setHidden($('#authLoading'), true);
  setHidden($('#authModal'), true);
  if (app) { app.hidden = false; app.inert = false; }
  document.body.style.overflow = '';
}
const t = (key, params) => host().QingZhangI18n.t(key, params);
const T = () => host().QingZhangI18n;
// store env 的 authHeaders（loadProjectLedger/persist 经 /api/ledger 与
// /api/local-ledger 携带会话令牌；authRequired 在 store flags 里，闭包读）。
let storeEnvAuthHeaders = async () => ({});

(async function bootstrap() {
  try {
    // ---------- 0. 页面桥（window.QingZhangHzAppPages）----------
    // 页面模块的动作/状态转发位。浏览器链路下历史闭包不运行（hz-ui-app.js
    // 已是薄入口），这些字段由本文件装配：读取面从 store / 运行时桥 /
    // legacy-adapter 取；未迁移进新模块的动作（保存闭环/编辑器弹窗/
    // 批量操作等）如实保持缺席（页面按空态分支处理，不造假）。
    const pagesBridge = host().QingZhangHzAppPages || {};
    installPageRuntime(host().QingZhangHzAppRuntime ||= {}, pagesBridge);
    const getDefaultRoute = createDefaultRouteFactory();
    // 登录门（compat-legacy showAuthGate/showLocalDevGate 的等价物）：localdev
    // 显示用户选择门（#localDevAuth），其他模式显示 #authModal。两个门在两份
    // HTML 壳里都是静态节点（components/shell.js 只在缺节点时插入 #authModal）。
    function showAuthGate(notice) {
      hideLedger();
      setHidden($('#authLoading'), true);
      const flags0 = store.getSyncFlags();
      if (flags0.localDevMode) {
        const form = $('#localDevAuth');
        if (form) { setHidden($('#authModal'), true); setHidden(form, false); }
        const error = $('#localDevError');
        if (error) { error.textContent = notice || ''; error.hidden = !notice; }
        return;
      }
      const form = $('#authForm');
      if (form) form.reset?.();
      const error = $('#authError');
      if (error) { error.textContent = notice || ''; error.hidden = !notice; }
      setHidden($('#authDeletedNotice'), !/(?:^|[?&])account=deleted(?:&|$)/.test((host().location || {}).search || ''));
      const gate = $('#authModal');
      if (gate) { setHidden(gate, false); document.body.style.overflow = ''; }
    }
    const toast = message => {
      const wrap = typeof document !== 'undefined' ? document.querySelector('#toastWrap') : null;
      if (!wrap) return;
      const item = document.createElement('div');
      item.className = 'hz-toast';
      item.textContent = String(message || '');
      wrap.appendChild(item);
      setTimeout(() => item.remove(), 2600);
    };
    const askConfirm = (title, message, action) => {
      if (!window.confirm) { if (action) action(); return; }
      if (window.confirm(`${title}\n\n${message || ''}`)) { if (action) action(); }
    };
    pagesBridge.toast = toast;
    pagesBridge.askConfirm = askConfirm;
    host().QingZhangHzAppPages = pagesBridge;

    // ---------- 1. store + 设置（先建 store，供 router/controller 用） ----------
    const store = createStore({
      env: {
        localStorage: host().localStorage,
        fetch: (...args) => fetch(...args),
        location: host().location,
        // authHeaders 延迟取（makeAuthHeaders 需要先有 store 读
        // authRequired；闭包引用后建实例）。
        authHeaders: (...args) => storeEnvAuthHeaders(...args),
        // 401/会话失效：锁定（清设备缓存在 store 内先行完成）。
        handleAuthExpiry: async () => {
          store.setSyncFlags({ authActive: false });
          store.resetForUserSwitch();
          showAuthGate(t('auth.expired'));
        },
      },
    });
    // 设备端加密缓存：开关按用户命名空间存本机；密钥仅内存（在线获取）。
    // 多标签广播（BroadcastChannel，缺席回落 storage 事件）协调关开关/注销。
    const cacheChannel = createCacheChannel({
      localStorage: host().localStorage,
      addEventListener: (type, fn) => window.addEventListener(type, fn),
      removeEventListener: (type, fn) => window.removeEventListener(type, fn),
    });
    const cachePreference = createCachePreference({
      localStorage: host().localStorage,
      readUserId: () => store.getSyncFlags().currentUserId,
      broadcast: message => cacheChannel.post(message),
    });
    const ledgerCache = createLedgerCache({
      fetchImpl: (...args) => fetch(...args),
      authHeaders: (...args) => storeEnvAuthHeaders(...args),
      readFlags: () => store.getSyncFlags(),
      readUserId: () => store.getSyncFlags().currentUserId,
      preference: cachePreference,
      channel: cacheChannel,
      localStorage: host().localStorage,
    });
    store.attachLedgerCache(ledgerCache);
    host().QingZhangHzLedgerCache = ledgerCache;
    host().QingZhangHzLedgerCachePreference = cachePreference;
    store.loadSettings();
    store.applySettings();

    // ---------- 2. 静态壳文案 ----------
    T()?.applyStaticText?.();

    // ---------- 3. shell 模板同步插入（登录门等，缺节点才插入，不 fetch） ----------
    ensureShellTemplates();

    // ---------- 4. init 序列（compat-legacy.js init 的等价物，store 权威）----------
    // fetch 序列照搬（hz-ui-app.js:4994-5033 → compat-legacy 同行号）：
    // classifier-rules/merchant-overrides → /api/auth/config → authMode/
    // localdev/syncMode/orgMode 装配 → KEY 计算 → ensureAuthSession →
    // loadProjectLedger。
    // ---------- 4. init 序列（compat-legacy.js init 的等价物，store 权威）----------
    // classifier-rules / merchant-overrides / /api/auth/config 三个请求相互
    // 独立，并行发出；auth/config 的 promise 先挂 catch 兜底（rules 读取失败
    // 提前抛出时不产生未处理拒绝），失败语义与串行版一致：rules 失败先报
    // cat.rulload，auth/config 失败报 auth.config.readfailed。
    const authConfigPromise = fetch('/api/auth/config', { cache: 'no-store' });
    authConfigPromise.catch(() => {});
    const responses = await Promise.all([fetch('./classifier-rules.json'), fetch('./merchant-overrides.json')]);
    if (!responses[0].ok) throw Error(t('cat.rulload'));
    const config = await responses[0].json();
    const defaultOverrides = responses[1].ok ? await responses[1].json() : {};
    const authConfigResponse = await authConfigPromise;
    if (!authConfigResponse.ok) throw Error(t('auth.config.readfailed'));
    const authConfig = await authConfigResponse.json();
    if (typeof authConfig?.required !== 'boolean') throw Error(t('auth.config.invalid'));
    if (authConfig.localdev) {
      if (!window.QingZhangLocalDevAuth) throw Error(t('auth.localdev.loadfailed'));
      window.QingZhangLocalDevAuth.restore();
      store.setSyncFlags({ localDevMode: true, authRequired: true, authActive: false, orgEnabled: authConfig.organizations === true, accountDeletionEnabled: false });
    } else if (authConfig.required) {
      if (!window.QingZhangAuth) throw Error(t('auth.loadfailed'));
      window.QingZhangAuth.configure({ url: authConfig.supabaseUrl, anonKey: authConfig.anonKey });
      store.setSyncFlags({ authRequired: true, authActive: false, orgEnabled: authConfig.organizations === true, accountDeletionEnabled: authConfig.accountDeletion === true });
    }
    store.setSyncFlags({ syncMode: (authConfig.cloud || authConfig.mode === 'cloud') ? 'cloud' : 'local' });
    store.setRuntime({ config, defaultOverrides });
    // 页面桥 config（分类映射/兼容视图读）。
    pagesBridge.config = config;

    // authHeaders/orgFetch/groupFetch：authMode.required 从 store 读。
    const authProvider = () => store.getSyncFlags().localDevMode ? window.QingZhangLocalDevAuth : window.QingZhangAuth;
    const sessionUserId = () => authProvider()?.currentUser()?.id || null;
    const authHeaders = async () => {
      const flags = store.getSyncFlags();
      if (!flags.authRequired) return {};
      const token = await authProvider()?.accessToken();
      if (flags.currentUserId && sessionUserId() !== flags.currentUserId) throw Error('登录身份已切换，请重新加载账本。');
      return token ? { Authorization: `Bearer ${token}` } : {};
    };
    storeEnvAuthHeaders = authHeaders;
    const orgFetch = makeOrgFetch(authHeaders);
    const groupFetch = makeGroupFetch(orgFetch);
    pagesBridge.orgFetch = orgFetch;
    pagesBridge.groupFetch = groupFetch;

    async function ensureAuthSession() {
      const flags = store.getSyncFlags();
      if (!flags.authRequired) return true;
      const owner = sessionUserId();
      if (!owner) {
        // 本地会话已缺席（注销/撤销后刷新）：清除设备缓存，与在线 401 同语义。
        try { await ledgerCache.handleAuthFailure(); } catch { /* 清理失败不阻断 */ }
        return false;
      }
      try {
        const response = await fetch('/api/auth/verify', { cache: 'no-store', headers: await authHeaders() });
        if (response.status === 401 || response.status === 403) {
          // 真实会话失效（撤销/过期）：锁定并清设备缓存。
          try { await ledgerCache.handleAuthFailure(); } catch { /* 清理失败不阻断 */ }
          return false;
        }
        if (!response.ok) return false;
        const verified = await response.json();
        if (verified.userId !== owner || sessionUserId() !== owner) {
          // 服务端身份与本地会话不符（切换/撤销竞态）：同样清缓存。
          try { await ledgerCache.handleAuthFailure(); } catch { /* 清理失败不阻断 */ }
          return false;
        }
        store.setSyncFlags({ authActive: true });
        return true;
      } catch {
        // 网络失败/服务不可达：不清缓存（断网可用缓存是既定语义），
        // 下次在线校验成功后照常使用。
        return false;
      }
    }

    const BASE_KEY = 'qingzhang-ledger-v1';
    const signedIn = !store.getSyncFlags().authRequired || await ensureAuthSession();
    if (store.getSyncFlags().authRequired) {
      const activeUser = store.getSyncFlags().localDevMode ? window.QingZhangLocalDevAuth.currentUser() : window.QingZhangAuth.currentUser();
      store.actions.setStorageKey(signedIn && activeUser ? `${BASE_KEY}:user:${activeUser.id}` : `${BASE_KEY}:signed-out`);
      store.actions.setCurrentUserId(activeUser?.id || null);
    }
    if (!signedIn) {
      store.setState(emptyState());
      // 评审第 2 条（登录死锁）修复：未登录时也要装登录门动作——
      // installActions 绑定 #authForm 提交 / #localDevUserList 构建 /
      // #loginBtn / #authRetry；登录成功经 afterAuthChange → location.reload()
      // 重走 bootstrap（router.start 在已登录态正常绑 hashchange）。
      installActions({
        store, controller: { switchView: () => {}, renderCurrent: () => {} },
        legacy: {},
        toast, askConfirm, showAuthGate,
        ensureAuthSession,
      });
      showAuthGate('');
      if (store.getSyncFlags().localDevMode) {
        // localdev 门：填充测试用户列表（showLocalDevGate 等价物）。
        const list = $('#localDevUserList');
        if (list) {
          let users = [];
          try {
            const response = await fetch('/api/auth/config', { cache: 'no-store' });
            users = response.ok ? (await response.json()).users || [] : [];
          } catch { /* 保留空列表 */ }
          list.innerHTML = '';
          if (!users.length) {
            const empty = document.createElement('p');
            empty.className = 'small hz-muted';
            empty.textContent = t('auth.localdev.empty');
            list.appendChild(empty);
          }
          for (const user of users) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'hz-btn hz-btn--primary';
            button.setAttribute('role', 'listitem');
            const strong = document.createElement('strong');
            strong.textContent = user.name;
            const small = document.createElement('small');
            small.textContent = user.email;
            button.append(strong, small);
            button.addEventListener('click', async () => {
              button.disabled = true;
              const error = $('#localDevError');
              if (error) { error.textContent = ''; error.hidden = true; }
              try {
                await window.QingZhangLocalDevAuth.signIn(user.id);
                location.reload();
              } catch (err) {
                if (error) { error.textContent = err.message || t('msg.localloginfailed'); error.hidden = false; }
                button.disabled = false;
              }
            });
            list.appendChild(button);
          }
        }
      }
      return;
    }
    const state = window.QingZhangClassifierRuntime.currentLedger(await store.loadProjectLedger(store.getSyncFlags().syncMode === 'cloud' ? emptyState() : store.load()),config);
    store.setState(state);
    if (!state.categories.length) { state.categories = clone(config.categories); store.patchState({ categories: state.categories }); }
    // 兼容分类视图（页面桥 categoriesFor：QingZhangClassifierRuntime.
    // compatibleCategories(config, state.categories)，与 compat-legacy
    // refreshClassifier 同口径——页面读桥，桥读 store 权威状态）。
    const refreshClassifier = () => {
      const current = store.getState();
      const viewCategories = window.QingZhangClassifierRuntime.compatibleCategories(config, current.categories);
      // 置信度阈值与规则启停来自账本（classifierSettings/disabledRules）；
      // 缺席 = 旧账本默认 .82 / 全部启用（classifier.create 内部同口径回落）。
      store.setRuntime({ viewCategories, classifier: window.QingZhangClassifier.create({ ...config, fallbackByFlow: { ...config.fallbackByFlow, ...current.fallbackByFlow }, ledgerCategories: current.categories, classifierSettings: current.classifierSettings, disabledRules: current.disabledRules }, defaultOverrides) });
      pagesBridge.classifier = store.getRuntime().classifier;
      return viewCategories;
    };
    refreshClassifier();
    pagesBridge.categoriesFor = (flow, includeHidden) => (host().QingZhangHzAppRuntime && host().QingZhangHzAppRuntime.viewCategories ? host().QingZhangHzAppRuntime.viewCategories : store.getRuntime().viewCategories || []).filter(c => (!flow || c.flow === flow) && (includeHidden || !c.hidden));
    // 每次权威写入后重建兼容分类视图 + 分类器（阈值/停用规则/新分类随之
    // 生效）：store.notify 是唯一提交通知点（committer 共同门 writeAll 与
    // 闭包 BridgeAfterSave 都经它）。此前只在 bootstrap 建一次，分类页
    // 新增/改名后 chips 与规则目标下拉停留在旧视图。
    if (typeof store.subscribe === 'function') store.subscribe(() => { try { refreshClassifier(); } catch (e) { /* 重建失败不阻断渲染 */ } });
    // 组织页与共享编辑器共用当前组织和成员权限。
    const orgModeHolder = host().QingZhangHzAppLegacyActions?._internal?.orgMode?.() || { enabled: false, orgCount: null };
    const groupModeHolder = { current: null, groupCount: null, inviteCount: 0 };
    // orgMode/groupMode 以活引用挂页面桥（pagesBridge），不整对象进
    // store.runtime（getRuntime 深拷贝语义要求可克隆；organizations 页会
    // 在 holder 上挂 API detail/visible 对象）。
    store.setRuntime({ orgMode: { enabled: orgModeHolder.enabled, current: null, detail: null, visible: null, tab: 'overview', orgCount: null }, groupMode: { current: null, groupCount: null, inviteCount: 0 } });
    orgModeHolder.enabled = store.getSyncFlags().orgEnabled;
    pagesBridge.orgMode = orgModeHolder;
    pagesBridge.groupMode = groupModeHolder;

    // ---------- 5. router + controller（页面注册表经 registry 桥） ----------
    const legacyRender = () => {}; // 历史闭包不运行（薄入口）；页面实例是唯一渲染路径。
    const controller = createController({
      store,
      orgFetch,
      groupFetch,
      pageFactories,
      modules: {
        groupMode: { get current() { return groupModeHolder.current; } },
        syncGroupRoute: id => { groupModeHolder.current = id || null; },
      },
      legacyRender,
    });
    const router = createRouter({
      registry: Object.fromEntries(VIEWS.map(view => [view, true])),
      getDefaultRoute,
      isAuthed: () => {
        const current = store.getSyncFlags();
        return !(current.authRequired && !current.authActive);
      },
      // router 建好后注入 controller（controller 先创建：注入 context 需要
      // 引用；switchView 经 router.navigate 写 hash 触发渲染链）。
      setRouter: instance => { controller.setRouter(instance); },
      getRuntime: () => store.getSyncFlags(),
      onNavigate: route => controller.onNavigate(route),
    });
    host().QingZhangHzAppRouter = { router, controller, store, groupCurrent: null };

    // ---------- 4.5 动作适配层（评审第 1/2/3 条） ----------
    // 历史闭包不运行，但业务动作（保存闭环/批量/导出/组织/登录门）经
    // compat-legacy.js 的动作表 + installActions 装回浏览器链路：
    //  - 全局 data-view 导航与 settings 主题/字号；
    //  - #authForm/#localDevAuth 登录门提交；
    //  - 弹窗族（editor/import/add/coffer）提交与键盘圈；
    //  - 页面桥（window.QingZhangHzAppPages）动作键。
    // compat-legacy.js 以经典脚本在浏览器同样装载（见壳 script 序列），
    // 其 init() 在非 module 壳会重复装配——本路径下 QingZhangHzUI 门面已由
    // bootstrap 覆盖（第 7 步），重复 init 被 bootstrap 门面覆写抵消。
    const legacyActions = host().QingZhangHzAppLegacyActions || {};
    Object.assign(host().QingZhangHzAppRuntime, {
      // openEditor 在闭包动作表缺席时（未来批次删除 compat-legacy）退化
      // window.confirm：同为「确认后执行回调」，无弹窗 DOM 仍可闭环——
      // 页面桥（actions-legacy 装配）优先闭包实现，这里是兜底层。
      openEditor: legacyActions.openEditor || ((title, html, submit) => {
        if (typeof host().confirm === 'function') { if (host().confirm(`${title}\n\n${String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')}`)) Promise.resolve(submit ? submit() : undefined).catch(() => {}); }
        else if (submit) Promise.resolve(submit()).catch(() => {});
      }),
      askConfirm: legacyActions.askConfirm || askConfirm,
      toast,
    });
    host().QingZhangHzAppLegacyAuthHeaders = authHeaders;
    // ---------- 共同提交门（第五轮建立；第六轮修复状态所有权并提取装配） ----------
    // 装配提取到 app/ledger-assembly.js（生产与回归测试共用同一份——第六轮
    // 前测试只能手抄生产装配，无法防回归）。规则：
    //   - boundary：revision 单调 + 同 revision 冲突保守拒绝 + 权威快照
    //     所有权隔离（writeAll 前深拷贝，调用者改原对象不影响权威）；
    //   - writeAll：store state/revision + 闭包镜像三面写完后统一 notify；
    //   - committer.commit 装配直接携带服务端返回的真实 revision（不猜测）。
    const legacyInternalForCommit = () => (legacyActions && legacyActions._internal) || null;
    const assembly = createLedgerAssembly({
      store,
      legacyInternal: legacyInternalForCommit,
      authHeaders: () => authHeaders(),
      saveWithRevision: window.QingZhangCofferLocal.saveWithRevision,
      ledgerCache,
      persistLocal: next => {
        const flags = store.getSyncFlags();
        if (flags.syncMode === 'cloud' && !flags.localDevMode) {
          // 云端权威在服务端：不再写整本明文镜像；权威快照已由共同提交门
          // 写入设备加密缓存（未开启缓存时仅内存态）。
          return;
        }
        const internal = legacyInternalForCommit();
        const KEY = internal && typeof internal.KEY === 'function' ? internal.KEY() : store.getStorageKey();
        try { localStorage.setItem(KEY, JSON.stringify(next)); localStorage.removeItem(`${KEY}:unsynced`); } catch (e) { /* 存储失败不阻断（服务端模式权威在服务端） */ }
      },
      readUserId: sessionUserId,
      // 服务端模式（第五轮）：localdev 与 cloud 共用同一 API 契约
      // （POST /api/ledger + expectedRevision；服务器 cloud 分支由
      // tests/cloud-server.test.mjs 验证）。cloud 下具名动作从旧「内存 +
      // savepending 提示」改为真实异步持久化，仅确认成功才提交。
      serverMode: () => {
        const flags = store.getSyncFlags();
        return Boolean(flags.localDevMode) || flags.syncMode === 'cloud';
      },
      legacySync: next => {
        // 仅 legacy local 模式（localStorage + queueProjectSave）。返回语义：
        //  - true：真实持久化成功；
        //  - false/Error：未持久化（写盘失败 / 服务端模式——服务端模式不
        //    走本通道，恒 false 由 serverMode 分流）。
        // 顺序：先写持久层、成功才 setState——写盘失败时 store 不被污染。
        try {
          const flags = store.getSyncFlags();
          if (flags.localDevMode || flags.syncMode === 'cloud') return false;
          try { localStorage.setItem(store.getStorageKey(), JSON.stringify(next)); } catch (e) { return false; }
          // 持久层成功 → 提交 store 权威 + 闭包镜像 + 项目文件队列。
          store.setState(next);
          store.notify?.();
          const internal = legacyInternalForCommit();
          if (internal) internal.state = next;
          store.queueProjectSave?.(next);
          return true;
        } catch (e) { return false; }
      },
    });
    // 装配产物挂到全局面（actions-legacy 的桥与测试经此访问生产实例）。
    host().QingZhangHzLedgerBoundary = assembly.boundary;
    host().QingZhangHzLedgerBoundaryFactory = () => createLedgerAssembly({
      store,
      legacyInternal: legacyInternalForCommit,
      authHeaders: () => authHeaders(),
      saveWithRevision: window.QingZhangCofferLocal.saveWithRevision,
    }).boundary;
    host().QingZhangHzLedgerCommitterFactory = () => assembly.committer;
    installActions({
      store, controller,
      legacy: legacyActions,
      toast, askConfirm, showAuthGate,
      ensureAuthSession,
    });

    // ---------- 6. pageshow/storage 监听照搬（compat-legacy 同语义） ----------
    window.addEventListener('pageshow', event => { if (event.persisted) { hideLedger(); location.reload(); } });
    window.addEventListener('storage', async event => {
      const current = store.getSyncFlags();
      const key = current.localDevMode ? 'qingzhang-localdev-session' : 'qingzhang-auth';
      if (!current.authRequired || (event.key !== key && event.key !== null)) return;
      if (controller.view === 'agent' && event.newValue && event.key === key) {
        // A token refresh in a second tab must not discard an active conversation.
        // Verify the incoming credential before binding it to this tab's ledger.
        try {
          const next = JSON.parse(event.newValue);
          const owner = current.currentUserId;
          const token = current.localDevMode ? next.token : next.access_token;
          if (owner && sessionUserId() === owner && next.user?.id === owner && token) {
            const response = await fetch('/api/auth/verify', {headers: {Authorization: 'Bearer ' + token}, cache: 'no-store'});
            if (localStorage.getItem(key) !== event.newValue) return; // A newer storage event owns this change.
            if (response.ok && (await response.json()).userId === owner && sessionUserId() === owner && localStorage.getItem(key) === event.newValue) {
              if (current.localDevMode) authProvider().restore();
              else authProvider().configure({url: authConfig.supabaseUrl, anonKey: authConfig.anonKey});
              return;
            }
          }
        } catch { /* Fall through to the normal sign-in gate on refresh. */ }
      }
      hideLedger();
      if (current.authRequired && !current.localDevMode && event.key === 'qingzhang-auth') { ledgerCache.handleSignOut(current.currentUserId); location.reload(); }
      if (current.localDevMode && event.key === 'qingzhang-localdev-session') location.reload();
      if (event.key === null) {
        if (!current.localDevMode) ledgerCache.handleSignOut(current.currentUserId);
        location.reload();
      }
    });

    // ---------- 7. HzUI 门面（§6：接口面与 compat-legacy:5064 一字不减） ----------
    window.QingZhangHzUI = {
      switchView: name => controller.switchView(name),
      render: () => controller.renderCurrent(),
      getSettings: () => clone(store.getSettings()),
      // store.getState() 已是深拷贝（权威隔离在 store 内完成）；门面不再
      // 二次拷贝——各页面只读消费快照，双份全账本 JSON 往返是纯热点。
      getState: () => store.getState(),
      getCategoryView: (label, flow) => clone(host().QingZhangCategoryMigration.resolve({ label, flow }, config, store.getState().categories)),
      getTransactionCategory: id => {
        const txn = store.getState().transactions.find(txn => txn.id === id) || {};
        return clone(host().QingZhangCategoryMigration.resolve({ label: txn.category, flow: host().QingZhangLedger.flowOf(txn) }, config, store.getState().categories));
      },
      getMappingReport: () => clone(host().QingZhangCategoryMigration.audit(store.getState(), config)),
      openCofferEntry: (...args) => (pagesBridge.openCofferEntry ? pagesBridge.openCofferEntry(...args) : undefined),
      openCofferDetail: id => {
        const txn = id ? store.getState().transactions.find(txn => txn.id === id) : null;
        if (!txn) return;
        const currentView = controller.view || 'transactions';
        if (currentView !== 'detail') {
          // 记住来处视图与路由参数（账户范围等）：返回时原样恢复。与
          // transactions 页 openDetail 的先行补写同口径（consume-once 由
          // detail 页 detailBack 消费后清空，这里不重复消费）。
          const current = router.current();
          store.setRuntime({ detailReturnView: currentView, detailReturnParams: { ...((current && current.params) || {}) } });
        }
        store.setRuntime({ detailEntryId: txn.id });
        controller.switchView('detail');
      },
      saveCofferEntry: (...args) => (pagesBridge.saveCofferEntry ? pagesBridge.saveCofferEntry(...args) : Promise.resolve(false)),
      getCofferDraft: () => clone(store.getRuntime().cofferDraft),
      getRevision: () => store.getRevision(),
      beginCategoryEdit: (...args) => (pagesBridge.beginCategoryEdit ? pagesBridge.beginCategoryEdit(...args) : undefined),
      saveCofferCategory: (...args) => (pagesBridge.saveCofferCategory ? pagesBridge.saveCofferCategory(...args) : Promise.resolve(false)),
      toggleCofferCategory: (...args) => (pagesBridge.toggleCofferCategory ? pagesBridge.toggleCofferCategory(...args) : Promise.resolve(false)),
      getCategoryDraft: () => clone(pageLocal('categories').categoryDraft || null),
      isCategorySaving: () => Boolean(pageLocal('categories').categorySaving),
      renderTogether: () => { const instance = controller.pageFor('together'); return instance ? instance.render({}) : undefined; },
      // 评审第 6 条：renderGroup 渲染 groupMode.current 指向的当前组
      // （与旧闭包钩子同行为——groupMode.current 是 HzUI 钩子与路由的
      // 共享状态），不传空 params 渲染空态。
      renderGroup: () => { const instance = controller.pageFor('group'); const current = groupModeHolder.current; return instance.render(current ? { id: current } : {}); },
      groupFetch,
    };
    function pageLocal(viewName) { return controller.pageLocal(viewName) || {}; }
    window.QingZhangApp = { getState: () => store.getState(), core: host().QingZhangLedger };

    // HzUI 钩子的动作成员经页面桥转发（categories 页已把 beginCategoryEdit/
    // saveCofferCategory/toggleCofferCategory 挂到钩子上消费——门面提供钩子，
    // 页面实例实现动作本体）。
    const categoriesInstance = controller.pageFor('categories');
    if (categoriesInstance) {
      if (typeof categoriesInstance.beginCategoryEdit === 'function') pagesBridge.beginCategoryEdit = (...args) => categoriesInstance.beginCategoryEdit(...args);
      if (typeof categoriesInstance.saveCofferCategory === 'function') pagesBridge.saveCofferCategory = (...args) => categoriesInstance.saveCofferCategory(...args);
      if (typeof categoriesInstance.toggleCofferCategory === 'function') pagesBridge.toggleCofferCategory = (...args) => categoriesInstance.toggleCofferCategory(...args);
    }

    // ---------- 8. 静默预取（compat-legacy:5068-5074 同语义） ----------
    const flagsNow = store.getSyncFlags();
    if (flagsNow.orgEnabled && flagsNow.authActive) {
      orgFetch('/api/organizations').then(list => { orgModeHolder.orgCount = list.organizations || []; }).catch(() => {});
    }
    if ((flagsNow.localDevMode || flagsNow.syncMode === 'cloud') && flagsNow.authActive) {
      groupFetch('/api/groups').then(list => {
        if (sessionUserId() !== flagsNow.currentUserId) return;
        groupModeHolder.groupCount = list.groups || [];
        groupModeHolder.inviteCount = (list.invitations || []).length;
        if (controller.view === 'home' || controller.view === 'inbox') controller.renderCurrent();
      }).catch(() => {});
    }

    // ---------- 8.5 localdev 壳模式（compat-legacy bindUi :4768 等价物） ----------
    // 历史闭包的 bindUi() 首行调用 configureLocalDevShell()：切 body
    // qz-coffer-local、显隐 qz-coffer-local-only/-hidden 壳元素（Home 页头
    // Upload a file 按钮、侧栏 You 区块等）、写 document.title 与各页头
    // 文案。module 壳下闭包 init 不跑，这一步必须由 bootstrap 补齐，否则
    // localdev 模式下 [data-import] 入口按钮保持 hidden，导入弹窗无入口。
    const legacyShell = host().QingZhangHzAppLegacyActions && host().QingZhangHzAppLegacyActions.configureLocalDevShell;
    if ((flagsNow.localDevMode || flagsNow.syncMode === 'cloud') && typeof legacyShell === 'function') legacyShell();

    // Profile names belong to the app profile. Keep the presentation override
    // in this verified session, separate from the provider's token and claims.
    if (flagsNow.syncMode === 'cloud' && !flagsNow.localDevMode) {
      const auth = window.QingZhangAuth;
      const owner = flagsNow.currentUserId;
      let displayName = '';
      const stillOwner = () => auth.currentUser()?.id === owner && store.getSyncFlags().currentUserId === owner;
      window.QingZhangAuth = {
        ...auth,
        currentUser() {
          const user = auth.currentUser();
          return user && user.id === owner && displayName ? { ...user, name: displayName } : user;
        },
        updateUserName(name) {
          if (!stillOwner()) return;
          displayName = typeof name === 'string' ? name.trim() : '';
        },
      };
      const loadProfileName = async () => {
        const response = await fetch('/api/profile', { headers: await authHeaders(), cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json();
        // A completed edit takes precedence over a delayed startup read.
        if (!stillOwner() || displayName || !data.hasRecord || !data.profile?.displayName) return;
        window.QingZhangAuth.updateUserName(data.profile.displayName);
        legacyActions.refreshShellIdentity?.();
        if (controller.view === 'home') controller.renderCurrent();
      };
      loadProfileName().catch(() => {}); // Profile is optional for opening the ledger.
    }

    router.start();
    revealLedger();
  } catch (error) {
    console.error(error);
    hideLedger();
    setHidden($('#authModal'), true);
    setHidden($('#authLoading'), false);
    const message = $('#authLoadingMessage');
    if (message) message.textContent = t('msg.reload');
    setHidden($('#authRetry'), false);
  }
})();
