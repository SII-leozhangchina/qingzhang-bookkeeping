// =========================================================
// app/store.js — 共享状态唯一权威来源（迁移手册 §1.1）
//
// getState()/getSettings()/getRuntime() 返回深拷贝（对齐 hz-ui-app.js:5047
// 的 clone(...) 语义，防止测试与外部脚本改内部态）。修改共享状态只经
// setState/patchSettings/setRuntime/具名 action。
//
// 状态字段清单 = 闭包 :82-113 迁出（state/settings/view/currentUserId/
// localDevMode/syncMode/authMode/orgMode/groupMode/serverRevision/
// projectLedgerEnabled/accountDeletionEnabled）+ runtime（非持久：
// classifier/viewCategories/defaultOverrides/config/importSession/
// analysisBase/orgAnalysis/cofferDraft/highlightedEntryId/detailEntryId/
// detailReturnView）。
//
// 持久化语义逐字保留（persist/load/loadProjectLedger/queueProjectSave/
// saveAndRender，hz-ui-app.js:173-283）：localdev 抛
// 「localdev 保存必须使用带 expectedRevision 的异步闭环。」、
// syncMode==='cloud'||localDevMode 早退（tests/coffer-local.test.mjs:142-144
// 钉死）。测试 vm 沙箱无 window 时这些 IO 由注入的 env 承接。
//
// §7 零相对依赖规则：不 import 兄弟模块；i18n t() 从 window.QingZhangI18n 取。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
function now() { return host(); }
function T() { return host().QingZhangI18n; }
const t = (key, params) => T().t(key, params);
function clone(value) { return JSON.parse(JSON.stringify(value)); }

// ---------- emptyState / demoTransactions（hz-ui-app.js:124-139 原样） ----------
export const emptyState = () => ({ version: 2, transactions: [], rules: {}, exactRules: {}, fallbackByFlow: {}, categories: [], accounts: [], tags: [], templates: [], queries: [], importBatches: [], statementLinks: [], demo: false });
export function demoTransactions() {
  const L = host().QingZhangLedger;
  const day = new Date().getDate();
  const todayStr = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
  const m = todayStr.slice(0, 7);
  const samples = [
    ['01','工资收入',12800,'工资劳务','income','银行'],
    ['02','瑞幸咖啡',-28,'餐饮','expense','微信'],
    ['03','盒马鲜生',-136.8,'餐饮','expense','支付宝'],
    ['04','地铁出行',-6,'交通出行','expense','微信'],
    ['05','城市水务',-54.2,'居家账单','expense','银行'],
    ['06','某商户收款',-89,'其他支出','expense','微信'],
    ['07','AI工具订阅',-145,'教育学习','expense','银行'],
    ['08','周末电影',-75,'娱乐休闲','expense','支付宝'],
    ['09','转入零钱',-200,'转账','transfer','银行'],
  ];
  return samples.filter(r => Number(r[0]) <= day).map((r,i) => L.normalize({id:'demo-'+i, date:m+'-'+r[0], merchant:r[1], amount:r[2], category:r[3], flow:r[4], source:r[5], account:r[5], targetAccount:r[4]==='transfer'?'微信':'', targetAmount:200, note:'演示交易', confidence:i===5?.45:.98, confirmed:i!==5, reason:i===5?'商户信息不足':'演示分类', tags:i===7?['周末']:[]}));
}
export function prepareRealData(state) {
  if (state.demo) { state.transactions = []; state.accounts = []; state.demo = false; }
}

const BASE_KEY = 'qingzhang-ledger-v1';
const SETTINGS_KEY = 'qzcoffer-settings';
// view（standard/simple 展示密度）与 currency（新增流水默认币种）由 Settings
// 外观 tab 实装（密度切换真实作用于 html.qz-view-simple；币种遵循「已选账户
// 以账户币种为准」的现有 ledger 约定）。
// currency 契约（自动/显式两态）：null = 自动「跟随首个未归档账户币种」
// （存储层不写 currency 键——旧用户从未显式选过币种的既有形态）；白名单内
// 字符串 = 用户显式偏好。保存主题/语言等无关 patch 绝不把默认币种序列化进
// qzcoffer-settings（否则 compat-legacy preferredEntryCurrency 会把「只改过
// 主题的旧用户」误判为显式偏好，取消首账户预选）。
// theme 默认 auto（跟随系统 prefers-color-scheme）：无保存偏好/坏值时经
// resolveTheme + matchMedia 监听实时跟随系统深浅色；已存的四档有效偏好原样保留。
const DEFAULT_SETTINGS = { theme:'auto', reduceMotion:false, hideAmounts:false, textSize:'normal', dateFormat:'d', weekStart:1, language:'zh', view:'standard', currency:null };
// 设置币种白名单（含设计稿 Settings.dc.html 的 SGD）；与 settings 页
// CURRENCY_CHOICES、compat-legacy preferredEntryCurrency/cofferCurrencies 同款。
const SETTINGS_CURRENCIES = ['CNY','USD','EUR','HKD','JPY','IDR','GBP','SGD'];

// createStore(options) → store 实例。
// options.env（可选注入，测试用）：{ localStorage, fetch, location, authHeaders,
// showStorageWarning, hideStorageWarning, toast, refreshClassifier, rerender,
// classifierConfigProvider }。缺省取浏览器环境。
export function createStore(options = {}) {
  const env = options.env || {};
  const ls = env.localStorage || (typeof localStorage !== 'undefined' ? localStorage : { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const doFetch = env.fetch || (typeof fetch !== 'undefined' ? fetch : () => Promise.resolve({ ok: false }));
  const authHeaders = env.authHeaders || (async () => ({}));
  const location = env.location || (typeof location !== 'undefined' ? location : { hostname: 'localhost', search: '' });
  const showStorageWarning = env.showStorageWarning || (() => {});
  const hideStorageWarning = env.hideStorageWarning || (() => {});
  const toast = env.toast || (() => {});
  const refreshClassifier = env.refreshClassifier || (() => {});
  const rerender = env.rerender || (() => {});
  const classifierConfigProvider = env.classifierConfigProvider || (() => ({}));
  // 设备端加密缓存（app/ledger-cache.js 实例，bootstrap 注入；测试可缺省）。
  // store 只调用其读写/清理接口，不感知 IndexedDB/WebCrypto 细节。
  let ledgerCache = env.ledgerCache || null;

  // ---------- 持久层状态（闭包 :82-113 迁出） ----------
  let state = emptyState();
  let settings = { ...DEFAULT_SETTINGS };
  let view = 'transactions';
  let currentUserId = null;
  let localDevMode = false;
  let syncMode = 'local';
  let authMode = { required: false, active: false };
  let orgMode = { enabled: false, current: null, detail: null, visible: null, tab: 'overview', orgCount: null };
  let groupMode = { current: null, groupCount: null, inviteCount: 0 };
  let serverRevision = 0;
  let projectLedgerEnabled = false;
  let projectSaveQueue = Promise.resolve();
  let syncDirty = false, syncPaused = false;
  let accountDeletionEnabled = false;
  let accountDeleting = false;
  let KEY = BASE_KEY;
  let settingsApplied = false;

  // ---------- runtime（非持久、非路由） ----------
  const runtime = {
    classifier: null,
    viewCategories: [],
    defaultOverrides: {},
    config: {},
    importSession: null,
    importDraft: null,
    analysisBase: {},
    orgAnalysis: null,
    cofferDraft: { flow:'expense', raw:'', currency:'CNY', category:'', accountId:'', date:'', clock:'12:00:00', merchant:'', tags:'', note:'' },
    highlightedEntryId: '',
    detailEntryId: '',
    detailReturnView: 'transactions',
  };

  // ---------- settings（hz-ui-app.js:917-983 语义迁出） ----------
  function loadSettings() {
    try {
      const raw = ls.getItem(SETTINGS_KEY);
      if (raw) {
        const data = JSON.parse(raw);
        if (['light','dark','contrast','auto'].includes(data.theme)) settings.theme = data.theme;
        if (typeof data.reduceMotion === 'boolean') settings.reduceMotion = data.reduceMotion;
        if (typeof data.hideAmounts === 'boolean') settings.hideAmounts = data.hideAmounts;
        if (['normal','large','xl'].includes(data.textSize)) settings.textSize = data.textSize;
        if (['d','i','m'].includes(data.dateFormat)) settings.dateFormat = data.dateFormat;
        if ([0,1,6].includes(data.weekStart)) settings.weekStart = data.weekStart;
        if (['zh','en'].includes(data.language)) settings.language = data.language;
        if (['standard','simple'].includes(data.view)) settings.view = data.view;
        // currency：白名单内 = 显式偏好入库；键缺席/坏值 = 自动（null，
        // 跟随首个未归档账户币种——旧用户兼容）。旧存储的有效显式偏好原样保留。
        if (SETTINGS_CURRENCIES.includes(data.currency)) settings.currency = data.currency;
        else settings.currency = null;
      }
    } catch { /* 坏 JSON 直接用默认值 */ }
    return getSettings();
  }
  function resolveTheme(choice = settings.theme) {
    if (choice !== 'auto') return choice;
    const mm = host().matchMedia;
    return mm && mm('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function applySettings() {
    const html = typeof document !== 'undefined' ? document.documentElement : null;
    T()?.setLang?.(settings.language);
    if (html) html.setAttribute('data-theme', resolveTheme());
    if (settings.reduceMotion) html?.classList.add('qz-reduce-motion'); else html?.classList.remove('qz-reduce-motion');
    html?.classList.toggle('qz-text-large', settings.textSize === 'large');
    html?.classList.toggle('qz-text-xl', settings.textSize === 'xl');
    // 展示密度（standard/simple）真实作用于渲染：simple 收紧密度、放大正文
    // （CSS 规则见 dist/coffer-app.css 的 html.qz-view-simple 段）。
    html?.classList.toggle('qz-view-simple', settings.view === 'simple');
    if (typeof document !== 'undefined' && document.body) document.body.classList.toggle('qz-amounts-hidden', settings.hideAmounts);
    if (env.applySettingsSideEffects) env.applySettingsSideEffects(settings);
    if (!settingsApplied) {
      settingsApplied = true;
      host().matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener?.('change', () => {
        if (settings.theme === 'auto' && typeof document !== 'undefined') document.documentElement?.setAttribute('data-theme', resolveTheme());
      });
    }
  }
  function saveSettingsPatch(patch) {
    settings = { ...settings, ...patch };
    // currency 两态序列化：白名单内显式偏好原样入库；自动（null/坏值）
    // 一律**不写 currency 键**——保存主题/语言等无关 patch 时存储保持
    // 「无 currency 键 = 自动」的旧用户形态，preferredEntryCurrency 才能
    // 正确区分「从未选过币种」与「显式选了 CNY」。
    try {
      const persisted = { ...settings };
      if (!SETTINGS_CURRENCIES.includes(persisted.currency)) delete persisted.currency;
      ls.setItem(SETTINGS_KEY, JSON.stringify(persisted));
    } catch { /* 存储失败保持内存态 */ }
    applySettings();
    return getSettings();
  }

  // ---------- 账本读取与文件同步（hz-ui-app.js:173-283 语义迁出） ----------
  function storageWarn(message) { showStorageWarning(message); }

  function load() {
    try {
      const raw = ls.getItem(KEY);
      if (raw) {
        const data = JSON.parse(raw);
        if (!Array.isArray(data.transactions)) throw Error(t('msg.invalid'));
        const L = host().QingZhangLedger;
        return { ...emptyState(), ...data, transactions: data.transactions.map(txn => L.normalize(txn)), demo: data.demo === true };
      }
    } catch (e) {
      storageWarn(t('msg.storagewarn.read', {message: e.message}));
      throw e;
    }
    return { ...emptyState(), transactions: demoTransactions(), demo: true };
  }
  async function handleAuthExpiry() {
    // 会话失效：锁定并清除设备加密缓存（含其他标签广播），再走宿主回调。
    try { await ledgerCache?.handleAuthFailure?.(); } catch { /* 清理失败不阻断锁定 */ }
    if (env.handleAuthExpiry) await env.handleAuthExpiry();
  }
  async function readServerLedger({ ifRevision } = {}) {
    const owner = currentUserId;
    const provider = localDevMode ? host().QingZhangLocalDevAuth : host().QingZhangAuth;
    const assertOwner = () => {
      if (!authMode.active || owner !== currentUserId || (provider?.currentUser && provider.currentUser()?.id !== owner)) {
        throw Error('登录身份已切换，请重新加载账本。');
      }
    };
    assertOwner();
    // 条件读取：仅在调用方明确给出版本时携带 ifRevision（旧服务端忽略该
    // 参数并回完整快照，行为不变）；命中时响应只有元数据，无交易正文。
    const conditional = Number.isSafeInteger(ifRevision) && ifRevision >= 0;
    const url = conditional ? `/api/ledger?ifRevision=${ifRevision}` : '/api/ledger';
    const response = await doFetch(url, { cache: 'no-store', headers: await authHeaders() });
    assertOwner();
    if (response.status === 401) { await handleAuthExpiry(); throw Error(t('msg.expired')); }
    if (!response.ok) throw Error(t(localDevMode ? 'msg.loadfailed' : 'msg.loadfailed.cloud', {status: response.status}));
    const data = await response.json();
    assertOwner();
    const revision = data.revision ?? 0;
    if (!Number.isSafeInteger(revision) || revision < serverRevision) throw Error('账本读取版本已过期，请重新加载。');
    host().QingZhangCofferLocal?.setLedgerUploadEncoding?.(response.headers);
    if (data.matched === true) return { matched: true, snapshot: null, revision };
    if (!data.ledger) return { matched: false, snapshot: emptyState(), revision };
    const L = host().QingZhangLedger;
    const decoded = L.validateBackup(data.ledger);
    const snapshot = { ...decoded, demo: false };
    for (const [key, fallback] of Object.entries(emptyState())) snapshot[key] ??= fallback;
    return { matched: false, snapshot, revision };
  }
  async function loadProjectLedger(browserState) {
    if (localDevMode || syncMode === 'cloud') {
      if (!authMode.active) return emptyState();
      try {
        // 云端个人账本 + 设备缓存开启：先读加密缓存元数据（不解密），用其
        // revision 发条件请求；命中（服务端 matched:true）只取元数据，随后
        // 一次解密展示。缓存损坏/被清 → 自动重新完整 GET；401 才锁定。
        let cached = null;
        if (syncMode === 'cloud' && !localDevMode && ledgerCache) {
          try { cached = await ledgerCache.loadForBootstrap(); } catch { cached = null; }
        }
        let result = null;
        if (cached && Number.isSafeInteger(cached.revision)) {
          try {
            result = await readServerLedger({ ifRevision: cached.revision });
          } catch (error) {
            // 会话失效不重试（锁定语义）；其余异常回退无条件完整读取。
            if (!authMode.active) throw error;
            result = await readServerLedger();
          }
          if (result.matched === true) {
            const confirmed = await ledgerCache.decryptConfirmed(result.revision);
            if (confirmed) {
              serverRevision = result.revision;
              syncDirty = false; syncPaused = false;
              return confirmed.snapshot;
            }
            // 命中后条目被清/损坏：不抛错，自动重新完整读取。
            result = await readServerLedger();
          }
        } else {
          result = await readServerLedger();
        }
        const snapshot = result.snapshot;
        serverRevision = result.revision;
        if (localDevMode) projectLedgerEnabled = true;
        if (syncMode === 'cloud' && !localDevMode) {
          // 云端已确认读取：清除旧明文整本镜像（未同步草稿/恢复副本不动），
          // 并把权威快照写入加密缓存供下次条件读取。
          try { ledgerCache?.purgePlaintextMirror?.(currentUserId); } catch { /* 清理失败不阻断 */ }
          try { await ledgerCache?.cacheServerSnapshot?.({ snapshot, revision: result.revision }); } catch { /* 缓存失败不阻断 */ }
        } else {
          try { ls.setItem(KEY, JSON.stringify(snapshot)); } catch { /* 服务端已确认读取 */ }
        }
        syncDirty = false; syncPaused = false;
        return snapshot;
      } catch (error) {
        storageWarn(t(localDevMode ? 'msg.storagewarn.local' : 'msg.storagewarn.cloud', {message: error.message}));
        throw error;
      }
    }
    if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return browserState;
    if (authMode.required && !authMode.active) return browserState;
    try {
      const status = await doFetch('/api/local-ledger/status', { cache:'no-store', headers: await authHeaders() });
      if (status.status === 401) { await handleAuthExpiry(); return browserState; }
      if (!status.ok || !(await status.json()).available) return browserState;
      projectLedgerEnabled = true;
      const response = await doFetch('/api/local-ledger', { cache:'no-store', headers: await authHeaders() });
      if (response.status === 401) { await handleAuthExpiry(); return browserState; }
      if (response.status === 404) { if (!browserState.demo) queueProjectSave(browserState); return authMode.required && browserState.demo ? emptyState() : browserState; }
      if (!response.ok) throw Error(t('msg.loadfailed.project'));
      const L = host().QingZhangLedger;
      const fileState = L.validateBackup(await response.json());
      if (!browserState.demo && Number(browserState.savedAt) > Number(fileState.savedAt || 0)) { queueProjectSave(browserState); return browserState; }
      const next = { ...emptyState(), ...fileState, transactions: fileState.transactions.map(txn => L.normalize(txn)), demo: false };
      ls.setItem(KEY, JSON.stringify(next));
      return next;
    } catch (error) {
      storageWarn(t('msg.storagewarn.project', {message: error.message}));
      return browserState;
    }
  }
  function queueProjectSave(snapshot) {
    if (syncMode === 'cloud' || localDevMode) return;
    if (!projectLedgerEnabled) return;
    const owner = authMode.required ? host().QingZhangAuth.currentUser()?.id : null;
    const headers = authHeaders();
    const body = JSON.stringify({ format: 'qingzhang-backup', ...snapshot });
    projectSaveQueue = projectSaveQueue.catch(() => {}).then(async () => {
      const response = await doFetch('/api/local-ledger', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await headers) }, body });
      if (response.status === 401) { if (owner === host().QingZhangAuth?.currentUser()?.id) await handleAuthExpiry(); throw Error(t('msg.expired')); }
      if (!response.ok) throw Error(t('msg.savefailed.project', {status: response.status}));
      hideStorageWarning();
    }).catch(error => {
      storageWarn(t('msg.autosave', {message: error.message}));
    });
  }
  function persist() {
    if (accountDeleting || (authMode.required && !authMode.active)) return false;
    if (localDevMode || syncMode === 'cloud') throw Error('服务端保存必须使用带 expectedRevision 的异步闭环。');
    try {
      state.savedAt = Math.max(Date.now(), Number(state.savedAt || 0) + 1);
      if (syncMode !== 'cloud') ls.setItem(KEY, JSON.stringify(state));
      queueProjectSave(state);
      if (syncMode !== 'cloud') hideStorageWarning();
      return true;
    } catch (e) {
      storageWarn(t('msg.storagewrite'));
      toast(t('msg.backupfirst'));
      return false;
    }
  }
  function saveAndRender(message) {
    const ok = persist();
    refreshClassifier();
    rerender();
    if (ok && message) toast(message);
    return ok;
  }

  // ---------- 读取（深拷贝语义，对齐 :5047 clone） ----------
  function getState() { return clone(state); }
  function getSettings() { return clone(settings); }
  function getRuntime() { return clone(runtime); }
  // 供保存闭环等需要「活着」的 state 引用的内部路径（不对外暴露引用语义）：
  function rawState() { return state; }

  function setState(next) {
    state = next || emptyState();
    return getState();
  }
  function patchState(patch) {
    state = { ...state, ...(patch || {}) };
    return getState();
  }
  function setView(name) { view = name; return view; }
  function getView() { return view; }

  const subscribers = [];
  function subscribe(listener) {
    subscribers.push(listener);
    return () => { const at = subscribers.indexOf(listener); if (at >= 0) subscribers.splice(at, 1); };
  }
  function notify() { for (const listener of [...subscribers]) listener(getState()); }

  // ---------- 具名 action（页面/控制器改共享状态的入口） ----------
  const actions = {
    saveAndRender,
    persist,
    prepareRealData: () => prepareRealData(state),
    saveSettingsPatch,
    setLocalDevMode(value) { localDevMode = Boolean(value); },
    setSyncMode(value) { syncMode = value; },
    setAuthMode(next) { authMode = next; },
    setOrgMode(next) { orgMode = next; },
    setGroupMode(next) { groupMode = next; },
    getGroupMode: () => clone(groupMode),
    getOrgMode: () => clone(orgMode),
    setProjectLedgerEnabled(value) { projectLedgerEnabled = Boolean(value); },
    setAccountDeletionEnabled(value) { accountDeletionEnabled = Boolean(value); },
    setServerRevision(value) { serverRevision = Number(value) || 0; },
    setCurrentUserId(value) { currentUserId = value; },
    setStorageKey(nextKey) { KEY = nextKey || BASE_KEY; },
    setAccountDeleting(value) { accountDeleting = Boolean(value); },
  };

  // 切换用户/登出：清空 state → emptyState()、groupMode/orgMode 归零、
  // serverRevision=0、runtime 路由参数归零（对应 handleAuthExpiry :369-378 面）。
  // 页面实例缓存清空与回默认页由 controller 执行（store 不碰 DOM/路由）。
  function resetForUserSwitch() {
    // 切换用户/登出：设备加密缓存一律清除（旧账号数据不得留给新账号）。
    try { ledgerCache?.clearAll?.(); } catch { /* 清理失败不阻断重置 */ }
    state = emptyState();
    orgMode = { enabled: orgMode.enabled, current: null, detail: null, visible: null, tab: 'overview', orgCount: null };
    groupMode = { current: null, groupCount: null, inviteCount: 0 };
    serverRevision = 0;
    syncDirty = false; syncPaused = false;
    projectLedgerEnabled = false;
    runtime.detailEntryId = '';
    runtime.detailReturnView = 'transactions';
    runtime.highlightedEntryId = '';
    notify();
    return getState();
  }

  return {
    // 读取（深拷贝）
    getState, getSettings, getRuntime,
    // 写入（具名面）
    setState, patchState, setView, getView,
    patchSettings: saveSettingsPatch,
    saveSettings: saveSettingsPatch,
    subscribe, notify,
    setRuntime: (patch) => { Object.assign(runtime, patch || {}); },
    resetForUserSwitch,
    // 持久化（语义逐字保留）
    load, readServerLedger, loadProjectLedger, queueProjectSave, persist, saveAndRender,
    loadSettings, applySettings,
    // 设备加密缓存注入（bootstrap 装配；实例须以本 store 的 flags 为资格门）。
    attachLedgerCache: instance => { ledgerCache = instance || null; },
    actions,
    // 只读原值（供控制器/HzUI 门面取引用值：serverRevision 等）
    rawState,
    getRevision: () => serverRevision,
    getStorageKey: () => KEY,
    getGroupMode: () => clone(groupMode),
    getOrgMode: () => clone(orgMode),
    getSyncFlags: () => ({ localDevMode, syncMode, authRequired: authMode.required, authActive: authMode.active, orgEnabled: orgMode.enabled, projectLedgerEnabled, accountDeletionEnabled, currentUserId }),
    setSyncFlags: (patch = {}) => {
      if ('localDevMode' in patch) localDevMode = Boolean(patch.localDevMode);
      if ('syncMode' in patch) syncMode = patch.syncMode;
      if ('authRequired' in patch || 'authActive' in patch) authMode = { required: 'authRequired' in patch ? Boolean(patch.authRequired) : authMode.required, active: 'authActive' in patch ? Boolean(patch.authActive) : authMode.active };
      if ('orgEnabled' in patch) orgMode = { ...orgMode, enabled: Boolean(patch.orgEnabled) };
      if ('accountDeletionEnabled' in patch) accountDeletionEnabled = Boolean(patch.accountDeletionEnabled);
      if ('currentUserId' in patch) currentUserId = patch.currentUserId;
    },
    resolveTheme,
  };
}
