// =========================================================
// app/compat-legacy.js — 历史实现保留区（纯历史文件，迁移手册 §5 批次 5）
//
// 用途：原 dist/hz-ui/hz-ui-app.js（5060 行 IIFE 闭包）的完整实现，在
// 模块化迁移期间原样搬入本文件（逐字复制，已程序化 diff 校验）。hz-ui-app.js
// 已缩减为薄启动兼容入口（见该文件）：本文件是唯一的历史实现载体。
//
// 载入语义：与旧 hz-ui-app.js 完全相同（IIFE 自动执行 init()，挂
// window.QingZhangHzUI :5047 接口面）。浏览器 HTML 不再加载本文件——
// 只有需要「旧闭包全量源码/行为」的路径（tests/coffer-local.test.mjs
// 的 readAppSource 源码装配与 vm 沙箱、dist/hz-ui/smoke-test.cjs 的
// DOM shim 冒烟）继续使用它。
//
// 拆分收尾（全部钉死断言的宿主模块化后）：本文件整体删除。
//
// §7 零相对依赖：经典脚本语义（无 import/export），依赖 window.QingZhang*。
// =========================================================
(() => {
'use strict';
// dist/hz-ui/hz-ui-app.js — 清账 · Coffer Horizon 风格前端（第 2 步：全部视图渲染）。
// 只复用 dist/ 现有数据层与业务模块（QingZhangLedger、QingZhangImportSession、
// QingZhangImportBatches、QingZhangAnalytics、QingZhangProductUI、QingZhangClassifier 等），
// 不重写业务逻辑；视觉与文案对齐 dist/hz/tokens.css + bundle.css 与设计规范 README。
// 金额规则：收入 +¥1,234.56（hz-amount--in），支出 −¥1,234.56（真减号 U+2212）。

const L = window.QingZhangLedger;
const BASE_KEY = 'qingzhang-ledger-v1';
let KEY = BASE_KEY;

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone = x => JSON.parse(JSON.stringify(x));
const uid = () => crypto.randomUUID?.() || Date.now()+'-'+Math.random().toString(36).slice(2);
const today = L.today, validDate = L.validDate;
const flowNames = L.flowNames;
const MINUS = '\u2212'; // 真减号
// 时间兼容解析（与 transactions/detail 页 clockOf 同口径）：记录可能存
// 「仅时分秒」（导入/夹具 time:"09:30:00"）或「日期+时间」（手动保存
// "2026-11-02 09:30:00" / ISO）。旧写法 time.slice(11,16) 对仅时分秒记录
// 取到空串并伪造 '00:00'。无法解析/缺失 → ''（展示层不伪造时间）。
function clockOf(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const match = raw.match(/(?:T|\s|^)(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return '';
  const hh = Number(match[1]), mm = Number(match[2]), ss = Number(match[3] || 0);
  if (hh > 23 || mm > 59 || ss > 59) return '';
  return `${String(hh).padStart(2, '0')}:${match[2]}`;
}
// 完整 HH:MM:SS（列表/编辑器草稿用；与 transactions 页 clockOf 同口径）。
function clockOfFull(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const match = raw.match(/(?:T|\s|^)(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return '';
  const hh = Number(match[1]), mm = Number(match[2]), ss = Number(match[3] || 0);
  if (hh > 23 || mm > 59 || ss > 59) return '';
  return `${String(hh).padStart(2, '0')}:${match[2]}:${String(ss).padStart(2, '0')}`;
}

// ---------- i18n（dist/hz-ui/i18n.js 先于本文件加载） ----------
const T = window.QingZhangI18n;
const t = (key, params) => T.t(key, params);
const localeOf = () => T.localeOf();

// ---------- 金额与文案（对齐设计规范） ----------
const money = (n, c='CNY') => window.QingZhangCofferLocal.money(n, c);
// 收入 +，支出/转账 −（收入用 hz-amount--in；支出颜色为 ink，不用红）。
const signedAmount = (n, c='CNY') => (n>0?'+':n<0?MINUS:'')+money(Math.abs(n), c);
const plainAmount = (n, c='CNY') => money(n, c);
const percentText = p => p===null ? t('insights.compare.prevzero') : (p>0?'+'+p.toFixed(1):p<0?MINUS+p.toFixed(1):'0.0')+'%';
const compareLabel = (value, previous) => {
  if (!previous) return value ? t('insights.compare.prevzero') : t('insights.compare.nochg');
  return percentText((value-previous)/Math.abs(previous)*100);
};

function categoryIcon(name, flow) {
  return window.QingZhangCofferLocal.categoryIcon(name, flow);
}
// 分类图标（用户自定义优先；未自定义维持既有默认）。
// 按 flow+label 的查找与图标渲染统一由 coffer-local-core 提供（WeakMap 索引以
// state.categories 数组引用为界 + 原始名称回退 + PNG 归一化缓存），闭包只转发
// 当前账本分类，不再本地复制索引/缓存/渲染分支。
function categoryIconValue(label, flow, rawLabel = label) {
  const core = window.QingZhangCofferLocal;
  return core && typeof core.categoryIconValue === 'function' ? core.categoryIconValue(state?.categories, label, flow, rawLabel) : undefined;
}
function categoryIconSpan(label, flow, icon, fallbackSlug) {
  const core = window.QingZhangCofferLocal;
  if (core && typeof core.categoryIconSpan === 'function') return core.categoryIconSpan(label, flow, icon, fallbackSlug);
  // 宿主核心过旧（无共享渲染）：沿用本页既有默认图标，不伪造自选样式。
  return `<span class="hz-i hz-i--${fallbackSlug}" aria-hidden="true"></span>`;
}
function categoryColor(c) {
  const palette = ['var(--chart-1)','var(--chart-2)','var(--chart-3)','var(--chart-4)','var(--chart-5)'];
  if (c?.color && /^#[0-9a-f]{6}$/i.test(c.color)) return c.color;
  const name = c?.label || '';
  return palette[[...name].reduce((n,ch)=>n+ch.charCodeAt(0),0)%palette.length];
}
function categoryClass(t) {
  const flow = L.flowOf(t);
  if (flow === 'income') return 'hz-cat--in';
  if (flow === 'transfer') return 'hz-cat--tide';
  return '';
}

// ---------- 全局状态（对齐 dist/app.js 语义） ----------
let state, config, classifier, defaultOverrides = {};
// UI 展示层兼容视图：旧账本分类经 compatibleCategories 映射为新 15 类 + 自定义/隐藏类，
// 不改写账本数据；state.categories 仍是持久层事实来源。
let viewCategories = [];
let view = 'transactions';
let cofferFlow = false, cofferSaving = false, cofferSavedId = '', cofferReturnFocus = null;
let cofferDraft = { flow:'expense', raw:'', currency:'CNY', category:'', accountId:'', date:today(), clock:'12:00:00', merchant:'', tags:'', note:'' };
let activityFilters = { search:'', flow:'all', period:'all' }, activitySelected = new Set(), highlightedEntryId = '';
// 交易详情层（原版 TxnDetail.dc.html，只读）：detailEntryId=当前展示的交易，detailReturnView=返回目标视图。
let detailEntryId = '', detailReturnView = 'transactions';
// Inbox 待办中心（原版 Inbox.dc.html）：当前筛选档（all/needs/coffer 有本地数据支撑；scout/people/club 无数据源，chip 置灰）。
let inboxFilter = 'all';
let reviewFromInbox = false;
let localDevMode = false;
let syncMode = 'local';
const serverLedgerMode = () => localDevMode || syncMode === 'cloud';
const sessionAuth = () => localDevMode ? window.QingZhangLocalDevAuth : window.QingZhangAuth;
let authMode = { required: false, active: false };
const orgMode = { enabled: false, current: null, detail: null, visible: null, tab: 'overview', orgCount: null };
// Together（Group 分账）：groupMode.current=当前打开的组 id；列表缓存供 Home 卡片与 Inbox chip 使用。
let groupMode = { current: null, groupCount: null, inviteCount: 0 };
let projectLedgerEnabled = false;
let projectSaveQueue = Promise.resolve();
let serverRevision = 0, syncDirty = false, syncPaused = false, syncGeneration = 0;
let accountDeletionEnabled = false, accountDeleting = false;
let toastTimer;
let editingId = null, editorSubmit = null;
// 编辑器弹窗关闭回调（待核对批量预览装配；关闭时消费一次即清空——见 closeModals）。
let editorModalCloseHook = null;
let stagedEntryOriginal = null, stagedEntryBaseline = null, stagedEntryEditId = '';
let filters = {}, page = 1, ledgerMode = 'list', selected = new Set(), clauses = [], analysisBase = {}, analysisResult = null, manageTab = 'categories';
let categorySaving = false, categoryDraft = null, cofferRuleDraft = null, categoryMappingDrafts = {};
let categoryDeletePending = false;
let categoryConfidence = Math.round(.82 * 100);
let orgAnalysis = null;
let advancedFiltersBuilt = false, insightsControlsBuilt = false, reviewBound = false;
let currentUserId = null; // localdev 下共享归属判断用

const importSession = window.QingZhangImportSession.create({
  getLedger: () => state,
  potentialDuplicates,
  reconcileBankBalances,
  onChange: renderImportPreview,
});
const importDraft = importSession.draft;
const { validRepaymentBank, selectedCreditAccount, repaymentDraftFor, ignoredRepaymentIds, validateRepaymentDrafts, currentCreditPlan, selectedImportItems, isSkipDecision, recalculateImportPlan, importAccountCandidates, chooseImportAccount, walletCandidates, chooseWalletAccount, chooseWalletRemember, paymentMethodCandidates, choosePaymentMethodAccount, setImportEntryAccountOverride, clearImportEntryAccountOverride, chooseCreditAccount, chooseRepaymentMode, chooseRepaymentRemember, chooseRepaymentSource, chooseRepaymentLink, chooseImportDuplicate } = importSession;

const emptyState = () => ({ version: 2, transactions: [], rules: {}, exactRules: {}, fallbackByFlow: {}, categories: [], accounts: [], tags: [], templates: [], queries: [], importBatches: [], statementLinks: [], demo: false });
function demoTransactions() {
  const day = new Date().getDate(), m = today().slice(0, 7);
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

// ---------- 显隐工具 ----------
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
  if (authMode.required && !authMode.active) return;
  setHidden($('#authLoading'), true);
  setHidden($('#authModal'), true);
  const app = $('#ledgerApp');
  app.hidden = false;
  app.inert = false;
  document.body.style.overflow = '';
}

// ---------- 认证请求头 ----------
async function authHeaders() {
  if (window.QingZhangHzAppLegacyAuthHeaders) return window.QingZhangHzAppLegacyAuthHeaders();
  const token = authMode.required ? await sessionAuth()?.accessToken() : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

// ---------- 账本读取与文件同步（localdev = /api/local-ledger 文件模式） ----------
function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const data = JSON.parse(raw);
      if (!Array.isArray(data.transactions)) throw Error(t('msg.invalid'));
      return { ...emptyState(), ...data, transactions: data.transactions.map(L.normalize), demo: data.demo === true };
    }
  } catch (e) {
    showStorageWarning(t('msg.storagewarn.read', {message: e.message}));
    throw e;
  }
  return { ...emptyState(), transactions: demoTransactions(), demo: true };
}
async function loadProjectLedger(browserState) {
  if (localDevMode) {
    if (!authMode.active) return emptyState();
    try {
      const response = await fetch('/api/ledger', { cache: 'no-store', headers: await authHeaders() });
      if (response.status === 401) { await handleAuthExpiry(); return emptyState(); }
      if (!response.ok) throw Error(t('msg.loadfailed', {status: response.status}));
      const data = await response.json();
      serverRevision = data.revision || 0;
      projectLedgerEnabled = true;
      if (!data.ledger) return emptyState();
      const fileState = L.validateBackup(data.ledger);
      const next = { ...emptyState(), ...fileState, transactions: fileState.transactions.map(L.normalize), demo: false };
      // 云端已确认读取：整本明文镜像不再写入；旧镜像清除（未同步草稿
      // `:unsynced` 与恢复副本 `:recovery` 是用户唯一数据，绝不删除）。
      try { localStorage.removeItem(KEY); } catch (e) { /* 清除失败不阻断 */ }
      syncDirty = false; syncPaused = false;
      return next;
    } catch (error) {
      showStorageWarning(t('msg.storagewarn.cloud', {message: error.message}));
      throw error;
    }
  }
  if (syncMode === 'cloud') {
    if (!authMode.active) return emptyState();
    try {
      const response = await fetch('/api/ledger', { cache: 'no-store', headers: await authHeaders() });
      if (response.status === 401) { await handleAuthExpiry(); return emptyState(); }
      if (!response.ok) throw Error(t('msg.loadfailed.cloud', {status: response.status}));
      const data = await response.json();
      serverRevision = data.revision || 0;
      if (!data.ledger) { serverRevision = 0; return emptyState(); }
      const cloudState = L.validateBackup(data.ledger);
      const next = { ...emptyState(), ...cloudState, transactions: cloudState.transactions.map(L.normalize), demo: false };
      localStorage.setItem(KEY, JSON.stringify(next));
      syncDirty = false; syncPaused = false;
      return next;
    } catch (error) {
      showStorageWarning(t('msg.storagewarn.cloud', {message: error.message}));
      throw error;
    }
  }
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return browserState;
  if (authMode.required && !authMode.active) return browserState;
  try {
    const status = await fetch('/api/local-ledger/status', { cache: 'no-store', headers: await authHeaders() });
    if (status.status === 401) { await handleAuthExpiry(); return browserState; }
    if (!status.ok || !(await status.json()).available) return browserState;
    projectLedgerEnabled = true;
    const response = await fetch('/api/local-ledger', { cache: 'no-store', headers: await authHeaders() });
    if (response.status === 401) { await handleAuthExpiry(); return browserState; }
    if (response.status === 404) { if (!browserState.demo) queueProjectSave(browserState); return authMode.required && browserState.demo ? emptyState() : browserState; }
    if (!response.ok) throw Error(t('msg.loadfailed.project'));
    const fileState = L.validateBackup(await response.json());
    if (!browserState.demo && Number(browserState.savedAt) > Number(fileState.savedAt || 0)) { queueProjectSave(browserState); return browserState; }
    const next = { ...emptyState(), ...fileState, transactions: fileState.transactions.map(L.normalize), demo: false };
    localStorage.setItem(KEY, JSON.stringify(next));
    return next;
  } catch (error) {
    showStorageWarning(t('msg.storagewarn.project', {message: error.message}));
    return browserState;
  }
}
function queueProjectSave(snapshot) {
  if (syncMode === 'cloud' || localDevMode) return;
  if (!projectLedgerEnabled) return;
  const owner = authMode.required ? window.QingZhangAuth.currentUser()?.id : null;
  const headers = authHeaders();
  const body = JSON.stringify({ format: 'qingzhang-backup', ...snapshot });
  projectSaveQueue = projectSaveQueue.catch(() => {}).then(async () => {
    const response = await fetch('/api/local-ledger', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await headers) }, body });
    if (response.status === 401) { if (owner === window.QingZhangAuth?.currentUser()?.id) await handleAuthExpiry(); throw Error(t('msg.expired')); }
    if (!response.ok) throw Error(t('msg.savefailed.project', {status: response.status}));
    hideStorageWarning();
  }).catch(error => {
    showStorageWarning(t('msg.autosave', {message: error.message}));
  });
}
function persist() {
  if (accountDeleting || (authMode.required && !authMode.active)) return false;
  if (localDevMode) throw Error('localdev 保存必须使用带 expectedRevision 的异步闭环。');
  if (syncMode === 'cloud') throw Error('云端保存必须使用带 expectedRevision 的异步闭环。');
  try {
    state.savedAt = Math.max(Date.now(), Number(state.savedAt || 0) + 1);
    if (syncMode !== 'cloud') localStorage.setItem(KEY, JSON.stringify(state));
    queueProjectSave(state);
    if (syncMode !== 'cloud') hideStorageWarning();
    return true;
  } catch (e) {
    showStorageWarning(t('msg.storagewrite'));
    toast(t('msg.backupfirst'));
    return false;
  }
}
function saveSnapshot(next, { message, intent, inlineError } = {}) {
  return window.QingZhangHzAppPages.saveLedgerChange(pending => {
    const savedAt = pending.savedAt;
    for (const key of Object.keys(pending)) delete pending[key];
    Object.assign(pending, next, { savedAt });
  }, message, intent, { inlineError });
}
function saveAndRender(message, intent) {
  if (serverLedgerMode() && window.QingZhangHzAppPages?.saveLedgerChange) {
    const next = state;
    state = window.QingZhangHzAppRouter.store.getState();
    return saveSnapshot(next, { message, intent });
  }
  const ok = persist();
  refreshClassifier();
  render();
  if (ok && message) toast(message);
  return ok;
}
function prepareRealData() {
  if (state.demo) { state.transactions = []; state.accounts = []; state.demo = false; }
}
// 第六轮（状态所有权）：pending 副本版的 prepareRealData/ensureAccounts/
// prepareCommittedClone——闭包写动作的草稿化辅助（不触碰权威 state）。
function prepareRealDataOn(pending) {
  if (pending.demo) { pending.transactions = []; pending.accounts = []; pending.demo = false; }
}
function ensureAccountsOn(pending) {
  const seen = new Set(pending.accounts.map(a => `${a.name}|${a.currency}`));
  for (const t of pending.transactions) {
    for (const [name, currency, target] of [[t.account, t.currency, false],[t.targetAccount, t.targetCurrency||t.currency, true]]) {
      if (!name) continue;
      let a = pending.accounts.find(a => a.id===(target?t.targetAccountId:t.accountId)) || pending.accounts.find(a => a.name===name&&a.currency===currency);
      if (!a) {
        a = { id: uid(), name, currency, kind: '其他', openingBalance: 0, hidden: false };
        pending.accounts.push(a);
        seen.add(`${name}|${currency}`);
      }
      if (target) t.targetAccountId = a.id; else t.accountId = a.id;
    }
  }
  L.syncAccountNames(pending.accounts, pending.transactions);
}
// 成功提交后的权威快照：深拷贝一次（与 store 面共享同一引用由
// BridgeAfterSave 的共同门 writeAll 决定——门内已另行深拷贝，这里保持
// 闭包 state 独立于 pending 草稿即可；闭包后续原地改不会影响已提交快照）。
function prepareCommittedClone(pending) { return clone(pending); }

// ---------- 会话验证与登录门 ----------
async function ensureAuthSession() {
  if (!authMode.required) return true;
  if (localDevMode) {
    const auth = window.QingZhangLocalDevAuth;
    if (!auth?.currentUser()) return false;
    try {
      const response = await fetch('/api/auth/verify', { cache: 'no-store', headers: await authHeaders() });
      if (response.ok) { authMode.active = true; refreshAuthControls(); return true; }
    } catch { /* 网络错误：回落到登录界面 */ }
    return false;
  }
  const auth = window.QingZhangAuth;
  const user = auth ? auth.currentUser() : null;
  if (!user) return false;
  try {
    const response = await fetch('/api/auth/verify', { cache: 'no-store', headers: await authHeaders() });
    if (response.ok) { authMode.active = true; refreshAuthControls(); return true; }
  } catch { /* 网络错误：回落到登录界面 */ }
  return false;
}
async function showLocalDevGate(notice) {
  hideLedger();
  setHidden($('#authLoading'), true);
  setHidden($('#authModal'), true);
  openModal('#localDevAuth');
  document.body.style.overflow = '';
  errorAt('#localDevError', notice || '');
  const list = $('#localDevUserList');
  if (!list) return;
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
    return;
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
      errorAt('#localDevError', '');
      try {
        await window.QingZhangLocalDevAuth.signIn(user.id);
        location.reload();
      } catch (error) {
        errorAt('#localDevError', error.message || t('msg.localloginfailed'));
        button.disabled = false;
      }
    });
    list.appendChild(button);
  }
}
function showAuthGate(notice) {
  if (localDevMode) { showLocalDevGate(notice); return; }
  const form = $('#authForm');
  if (form) form.reset();
  errorAt('#authError', notice || '');
  setHidden($('#authDeletedNotice'), !/(?:^|[?&])account=deleted(?:&|$)/.test(location.search || ''));
  if (authMode.required && !authMode.active) {
    hideLedger();
    setHidden($('#authLoading'), true);
    openModal('#authModal');
    document.body.style.overflow = '';
  }
  refreshAuthControls();
}
async function handleAuthExpiry() {
  projectLedgerEnabled = false;
  authMode.active = false;
  syncPaused = true; serverRevision = 0;
  KEY = `${BASE_KEY}:signed-out`;
  // 会话失效：清除设备加密缓存并广播其他标签（绝不再用旧缓存）。
  try { await window.QingZhangHzLedgerCache?.handleAuthFailure?.(); } catch (e) { /* 清理失败不阻断锁定 */ }
  hideLedger();
  state = emptyState();
  delete window.QingZhangApp;
  showAuthGate(t('auth.expired'));
}
function refreshAuthControls() {
  const user = authMode.required ? (localDevMode ? (window.QingZhangLocalDevAuth?.currentUser() || null) : (window.QingZhangAuth ? window.QingZhangAuth.currentUser() : null)) : null;
  const loginBtn = $('#loginBtn'), userBtn = $('#authUser');
  setHidden(loginBtn, Boolean(user));
  if (userBtn) { setHidden(userBtn, !user); if (user) userBtn.textContent = user.email ? user.email.split('@')[0] : t('role.member'); }
  const navOrg = $('#navOrganizations');
  if (navOrg) { navOrg.hidden = !(orgMode.enabled && authMode.active); navOrg.classList.toggle('qz-hidden', !(orgMode.enabled && authMode.active)); }
  // Together 入口：localdev 有 /api/groups（分账群组）可进；cloud 模式无群组后端，
  // 点进去只会命中 404 错误横幅，故对齐 navOrganizations 的 orgMode 门控——
  // cloud 未启用组织时不显示入口（复审 #6）。localdev 始终显示。
  const navTogether = $('#navTogether');
  if (navTogether) {
    const togetherReady = localDevMode || (orgMode.enabled && authMode.active);
    navTogether.hidden = !togetherReady;
    navTogether.classList.toggle('qz-hidden', !togetherReady);
  }
}

// ---------- 弹窗 / 提示 ----------
let lastFocus = null;
function openModal(id) {
  const scrim = $(id);
  if (!scrim) return;
  lastFocus = document.activeElement;
  scrim.dataset.lastFocus = '';
  setHidden(scrim, false);
  document.body.style.overflow = 'hidden';
  setTimeout(() => scrim.querySelector('input:not([type=hidden]),select,textarea,button')?.focus(), 0);
}
function closeModals() {
  // A revision-confirmed delete must not be cancelled by Escape, scrim or X while
  // the request is in flight. Other modal workflows retain their existing behavior.
  if (categoryDeletePending) return;
  const confirmation = $('#editorModal');
  if (confirmation?.inert) return;
  if (confirmation?.dataset?.entryDelete) {
    if (confirmation.querySelector('button[type="submit"]')?.disabled) return;
    delete confirmation.dataset.entryDelete;
    setHidden(confirmation,true);
    if (cofferFlow) document.body.style.overflow='';
    lastFocus?.focus?.();
    return;
  }
  // 待核对批量预览（editorModal 通道）：取消/关闭时通知预览方作废授权名单
  //（零写入；回调只在预览打开时装配，其余弹窗关闭路径零影响）。
  const editorScrim = $('#editorModal');
  if (editorModalCloseHook && editorScrim && !editorScrim.hidden) {
    const hook = editorModalCloseHook; editorModalCloseHook = null;
    try { hook(); } catch (e) { /* 预览清理失败不阻断关闭 */ }
  }
  ['#importModal', '#addModal', '#editorModal', '#localDevAuth', '#authModal'].forEach(id => setHidden($(id), true));
  document.body.style.overflow = '';
  const back = $('#importEntryBack');
  if (back) setHidden(back, true);
  lastFocus?.focus?.();
}
function openEditor(title, html, submit, buttonLabel = null) {
  const t = $('#editorTitle');
  if (t) t.textContent = title;
  const fields = $('#editorFields');
  if (fields) fields.innerHTML = html;
  errorAt('#editorError', '');
  for (const close of $$('#editorModal [data-close]')) close.disabled = false;
  const button = $('#editorForm button[type="submit"]');
  if (button) { button.disabled=false; button.textContent = buttonLabel || T.t('common.confirm'); button.classList.remove('hz-btn--danger'); }
  editorSubmit = submit;
  openModal('#editorModal');
}
async function submitEditorForm(event) {
  event.preventDefault();
  if (categoryDeletePending) return;
  const action = editorSubmit;
  const controls = $$('#editorForm button, #editorModal [data-close]');
  const current = () => action === editorSubmit && !$('#editorModal')?.hidden;
  try {
    const result = action?.(new FormData(event.currentTarget));
    if (result && typeof result.then === 'function') {
      controls.forEach(button => button.disabled = true);
      await result;
    }
  } catch (error) {
    if (current()) errorAt('#editorError', error.message || '保存失败');
    return;
  } finally {
    if (action === editorSubmit) controls.forEach(button => button.disabled = false);
  }
  if (current()) closeModals();
}
function askConfirm(title, message, action) {
  openEditor(title, `<p class="body hz-muted">${esc(message)}</p>`, action, t('common.confirm'));
}
function toast(message) {
  const wrap = $('#toastWrap');
  if (!wrap) return;
  const item = document.createElement('div');
  item.className = 'hz-toast';
  const icon = document.createElement('span');
  icon.className = 'hz-i hz-i--circle-check';
  icon.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.textContent = message;
  item.append(icon, text);
  wrap.append(item);
  while (wrap.children.length > 3) wrap.firstElementChild?.remove();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { item.remove(); }, 4500);
}
function showStorageWarning(message) {
  const warning = $('#storageWarning');
  if (!warning) return;
  const text = $('#storageWarningText');
  if (text) text.textContent = message;
  setHidden(warning, false);
}
function hideStorageWarning() {
  setHidden($('#storageWarning'), true);
}
function errorAt(selector, message) {
  const el = $(selector);
  if (!el) return;
  el.textContent = message || '';
  setHidden(el, !message);
}

// ---------- 通用小工具（对齐 app.js） ----------
function option(value, label, chosen) { return `<option value="${esc(value)}"${value===chosen?' selected':''}>${esc(label)}</option>`; }
function options(select, values, first) {
  if (!select) return;
  const old = select.value;
  select.innerHTML = (first?option('all',first):'')+values.map(v => typeof v==='string'?option(v,v):option(v.value,v.label)).join('');
  if ([...select.options].some(o => o.value===old)) select.value = old;
}
// UI 读取分类一律走兼容视图：旧账本显示映射后的新 15 类与用户自定义类；
// 编辑/保存操作仍写回 state.categories（1394 等处直接读账本，不经此函数）。
function categoriesFor(flow, includeHidden=false) { return viewCategories.filter(c => (!flow||c.flow===flow)&&(includeHidden||!c.hidden)); }
function categoryOptions(flow, current='', valuesAsKeys=false) {
  // 单层分类：平铺具体分类，不再按旧一级父级分组。
  let html = categoriesFor(flow).map(c => option(valuesAsKeys?L.keyOf(c):c.label, c.label, current)).join('');
  if (current && categoriesFor(flow,true).some(c => c.hidden && (valuesAsKeys?L.keyOf(c):c.label)===current)) html += option(current, current+'（已有分类）', current);
  return html;
}
function allCurrencies() { return [...new Set(['CNY', ...state.accounts.map(a=>a.currency), ...state.transactions.map(t=>t.currency)])].sort(); }
function ensureAccounts() {
  const seen = new Set(state.accounts.map(a => `${a.name}|${a.currency}`));
  for (const t of state.transactions) {
    for (const [name, currency, target] of [[t.account, t.currency, false],[t.targetAccount, t.targetCurrency||t.currency, true]]) {
      if (!name) continue;
      let a = state.accounts.find(a => a.id===(target?t.targetAccountId:t.accountId)) || state.accounts.find(a => a.name===name&&a.currency===currency);
      if (!a) {
        a = { id: uid(), name, currency, kind: '其他', openingBalance: 0, hidden: false };
        state.accounts.push(a);
        seen.add(`${name}|${currency}`);
      }
      if (target) t.targetAccountId = a.id; else t.accountId = a.id;
    }
  }
  L.syncAccountNames(state.accounts, state.transactions);
}
function cents(n) { return Math.round((Number(n)||0)*100); }
function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], {type}));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function downloadBackup() {
  // 新备份只写具体分类（剥离旧一级 parent），旧两层备份仍可恢复。
  download(t('msg.exportname.backup').replace('{date}', today()), JSON.stringify({format:'qingzhang-backup', ...L.singleTierLedger(state), exportedAt: new Date().toISOString()}, null, 2), 'application/json');
  toast(t('msg.backupdownloaded'));
}

// ---------- 视图切换 ----------
function switchView(name, fromInbox = false) {
  reviewFromInbox = name === 'review' && fromInbox === true;
  view = name;
  $$('.qz-viewnav').forEach(n => {
    const active = n.dataset.view === name;
    n.classList.toggle('is-active', active);
    if (n.hasAttribute('aria-current')) n.setAttribute('aria-current', active ? 'page' : 'false');
  });
  if (serverLedgerMode()) $$('.hz-tabs [data-view]').forEach(n => {
    const active = n.dataset.view === name;
    n.classList.toggle('is-active', active);
    if (active) n.setAttribute('aria-current', 'page'); else n.removeAttribute('aria-current');
  });
  $$('.qz-view').forEach(n => setHidden(n, n.id !== name + 'View'));
  renderCurrent();
  window.scrollTo({ top: 0, behavior: motionReduced() ? 'auto' : 'smooth' });
}
function renderCurrent() {
  // Inbox 徽标随每次渲染刷新（render() 与 switchView 都经过这里），保证三源变化后实时。
  updateInboxBadge();
  const map = { home: renderHome, overview: renderOverview, transactions: renderTransactions, review: renderReview, insights: renderInsights, categories: renderCategories, accounts: renderAccounts, organizations: renderOrganizations, together: renderTogether, group: renderGroup, wallet: renderWallet, settings: renderSettings, detail: renderDetail, inbox: renderInbox };
  (map[view] || (() => {}))();
}
function render() {
  ensureAccounts();
  const pending = state.transactions.filter(t => !t.confirmed).length;
  const navReviewCount = $('#navReviewCount');
  if (navReviewCount) navReviewCount.textContent = pending;
  const reviewPageCount = $('#reviewPageCount');
  if (reviewPageCount) reviewPageCount.textContent = pending ? t('review.pendingcount', {n: pending}) : t('review.nocount');
  const todayLabel = $('#todayLabel');
  if (todayLabel) todayLabel.textContent = new Date().toLocaleDateString(localeOf(), { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  renderCurrent();
  if (serverLedgerMode() && view === 'transactions' && highlightedEntryId) focusHighlightedEntry();
}
function focusHighlightedEntry() {
  const id = highlightedEntryId;
  requestAnimationFrame(() => {
    const target = document.querySelector(`[data-entry-id="${CSS.escape(id)}"]`);
    if (target) {
      target.scrollIntoView({ block:'center', behavior: motionReduced() ? 'auto' : 'smooth' });
      target.classList.add('is-selected');
    }
    highlightedEntryId = '';
  });
}
function configureLocalDevShell() {
  if (!serverLedgerMode()) {
    document.body.classList.remove('qz-coffer-local');
    $$('.qz-coffer-local-only').forEach(el => setHidden(el, true));
    $$('.qz-coffer-local-hidden').forEach(el => setHidden(el, false));
    const add = $('#addBtn'); if (add) add.innerHTML = `<span class="hz-i hz-i--plus" aria-hidden="true"></span>${t('top.add')}`;
    const sideAdd = $('#sideAddBtn'); if (sideAdd) sideAdd.innerHTML = `<span class="hz-i hz-i--plus" aria-hidden="true"></span>${t('side.new')}`;
    const title = $('#categoriesTitle'); if (title) { title.textContent = t('cat.title'); title.className = 'title'; }
    const subtitle = $('#categoriesSubtitle'); if (subtitle) subtitle.textContent = t('cat.subtitle');
    const label = $('#newCategoryLabel'); if (label) label.textContent = t('cat.new');
    return;
  }
  document.body.classList.add('qz-coffer-local');
  document.title = `${t('mm.title')} · 清账${localDevMode ? ' localdev' : ''}`;
  const title = $('#transactionsTitle'); if (title) { title.textContent = t('mm.title'); title.className = 'headline'; }
  const subtitle = $('#transactionsSubtitle'); if (subtitle) subtitle.textContent = t('mm.subtitle');
  // Categories and rules 归入 Settings：localdev 页头显示 Settings（分类切换由 Settings tabs 承担）。
  const categoriesTitle = $('#categoriesTitle'); if (categoriesTitle) { categoriesTitle.textContent = t('settings.title'); categoriesTitle.className = 'headline'; }
  const categoriesSubtitle = $('#categoriesSubtitle'); if (categoriesSubtitle) categoriesSubtitle.textContent = t('mm.subtitle');
  const categoryLabel = $('#newCategoryLabel'); if (categoryLabel) categoryLabel.textContent = t('cat.newrule');
  $$('.qz-coffer-local-only').forEach(el => setHidden(el, false));
  $$('.qz-coffer-local-hidden').forEach(el => setHidden(el, true));
  const add = $('#addBtn'); if (add) add.innerHTML = `<span class="hz-i hz-i--plus" aria-hidden="true"></span>${t('top.add')}`;
  const sideAdd = $('#sideAddBtn'); if (sideAdd) sideAdd.innerHTML = `<span class="hz-i hz-i--plus" aria-hidden="true"></span>${t('side.new')}`;
  refreshShellIdentity();
}
function refreshShellIdentity() {
  const activeUser = sessionAuth()?.currentUser?.();
  const topAvatar = $('#topUserAvatar');
  if (topAvatar) topAvatar.textContent = (activeUser?.email || activeUser?.name || '我').slice(0, 2).toUpperCase();
  const sideUserBtn = $('#sideUserBtn');
  if (sideUserBtn) {
    if (activeUser) {
      setHidden(sideUserBtn, false);
      const nameEl = $('#sideUserName'), avatarEl = $('#sideUserAvatar');
      if (nameEl) nameEl.textContent = activeUser.name || activeUser.email || t('common.demo.user');
      if (avatarEl) avatarEl.textContent = (activeUser.name || activeUser.email || 'AL').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || 'AL';
    } else setHidden(sideUserBtn, true);
  }
}
function refreshClassifier() {
  // 「退款」是可见可选的独立单层收入分类：旧账本尚未注册时补注册，
  // 不改任何既有交易的分类；分类器识别口径不变，落类由导入/导出路径统一。
  if (!state.categories.some(c => c.flow==='income' && c.label==='退款')) {
    state.categories.push({label:'退款',flow:'income',color:'#c39872',keywords:['退款','退货'],description:'消费退款单独统计，计入 Money in，不计为普通收入。'});
  }
  // 原始账本只读；新分类和待核对状态由共享映射生成（单层，无父级分组）。
  viewCategories = window.QingZhangClassifierRuntime.compatibleCategories(config, state.categories);
  // 置信度阈值与规则启停来自账本（classifierSettings/disabledRules）；
  // 缺席 = 旧账本默认 .82 / 全部启用（classifier.create 内部同口径回落）。
  classifier = window.QingZhangClassifier.create({ ...config, fallbackByFlow: { ...config.fallbackByFlow, ...state.fallbackByFlow }, ledgerCategories: state.categories, classifierSettings: state.classifierSettings, disabledRules: state.disabledRules }, defaultOverrides);
}
const categoryView = (label, flow) => window.QingZhangCategoryMigration.resolve({label,flow}, config, state.categories);
const transactionCategory = t => categoryView(t.category, L.flowOf(t));
const categoryHint = view => view.status === 'mapped' ? t('cat.hint.mapped', {source: view.sourceCategory}) : view.status === 'deferred' ? t('cat.hint.deferred') : '';

const canAutoConfirm = prediction => window.QingZhangClassifierRuntime.automaticConfirmation(prediction, classifier.threshold);

// =========================================================
// 公共渲染片段
// =========================================================

// hz-txn 单条交易（总览「最近交易」、移动端列表等通用）。
function renderHzTxn(t, { href = '#', sub = null } = {}) {
  const flow = L.flowOf(t);
  const amount = flow === 'transfer' ? Math.abs(t.amount) : t.amount;
  const amountCls = flow === 'income' ? ' hz-amount--in' : '';
  const sign = flow === 'income' ? '+' : flow === 'transfer' ? '' : amount < 0 ? MINUS : '+';
  const categoryView = transactionCategory(t);
  const categoryLabel = categoryView.effectiveCategory || T.t('common.unclassified');
  // 分类图标：用户自定义优先（effectiveCategory 命中，其次交易原始 category）。
  const icon = categoryIconSpan(categoryLabel, flow, categoryIconValue(categoryLabel, flow, t.category), categoryIcon(categoryLabel, flow));
  const subText = sub ?? `${t.currency} · ${t.account}${flow === 'transfer' && t.targetAccount ? ` → ${t.targetAccount}` : ''}`;
  const metaBits = [`${esc(categoryView.effectiveParent)} · ${esc(t.account)}`];
  if (!t.confirmed) metaBits.push(`<span class="hz-status hz-status--pending"><span class="hz-i hz-i--circle-help" aria-hidden="true"></span>${T.t('status.pending')}</span>`);
  return `<button class="hz-txn" type="button" data-edit="${esc(t.id)}"><span class="hz-cat ${categoryClass(t)}">${icon}</span><span class="hz-txn__main"><span class="hz-txn__title">${esc(t.merchant)}</span><span class="hz-txn__meta">${metaBits.join('')}</span></span><span class="hz-txn__end"><span class="hz-amount${amountCls}">${sign}${money(Math.abs(amount), t.currency)}</span><span class="hz-txn__sub">${esc(subText)}</span></span></button>`;
}

// hz-kpi 单卡。
function renderKpi({ icon, label, value, valueCls = '', foot = '', footCls = '' }) {
  return `<div class="hz-kpi"><span class="hz-kpi__label"><span class="hz-i hz-i--${icon}" aria-hidden="true"></span>${esc(label)}</span><span class="hz-kpi__value${valueCls?' '+valueCls:''}">${value}</span>${foot?`<span class="hz-kpi__foot${footCls?' '+footCls:''}">${foot}</span>`:''}</div>`;
}

// hz-hbar 构成条（支出构成/多维度 group）。
function renderHbars(groups, total, currency, { action = '' } = {}) {
  if (!groups.length) return `<div class="qz-empty">${t('chart.empty.range')}</div>`;
  const max = Math.max(...groups.map(g => g.amount), 1);
  return groups.map(g => {
    const width = Math.max(2, Math.min(100, g.amount/(total||1)*100));
    const pct = total ? (g.amount/total*100).toFixed(1) : '0.0';
    return `<div class="hz-hbar"><button class="hz-textbtn" type="button" style="justify-content:flex-start;font-weight:600" ${action?`${action}="${esc(g.name)}"`:''}>${esc(g.name)}</button><span class="figure" style="font-size:14px">${money(g.amount, currency)}<span class="small hz-muted"> · ${pct}%</span></span><div class="hz-hbar__track"><span style="width:${width}%;background:var(--chart-2)"></span></div></div>`;
  }).join('');
}

// SVG 折线（收支两线；原版 Home.dc.html: Money in 线与面积用 --chart-1，Money out 用 --chart-2）。
// --inflow 仅用于金额文字（收入绿），图例色块同步 --chart-1 保持「图例=线色」一致。unit 决定 x 轴 aria-label 的「天/周/月」措辞。
// homeFlow 默认关闭：总览与收支分析仍使用原共享 Y 轴和非交互 SVG。
// homeFlow + view：'both'（默认，双轴）/'money-in'/'money-out'/'balance' 单序列视图；
// balance 用独立渐变 id（qz-home-balance-area）与 --chart-1 色，余额序列由 homeBalanceSeries 从范围第一桶累计。
const HOME_VIEW_META = {
  'money-in': { key:'income', label:'Money in', color:'var(--chart-1)', gradient:'qz-home-in-area', marker:'income' },
  'money-out': { key:'expense', label:'Money out', color:'var(--chart-2)', gradient:'qz-home-out-area', marker:'expense' },
  'balance': { key:'net', label:'Balance', color:'var(--chart-1)', gradient:'qz-home-balance-area', marker:'balance' },
};
function renderTrendSvg(points, { height = 200, metric = 'net', showExpense = true, unit = 'month', homeFlow = false, currency = 'CNY', view = '' } = {}) {
  if ((!points || points.length < 2) && !homeFlow) {
    return points && points.length === 1
      ? `<p class="small hz-muted">${t('home.flow.onlyone', {unit: homeUnitText(unit), date: esc(points[0].date)})}</p>`
      : `<p class="small hz-muted">${t('insights.trend.empty')}</p>`;
  }
  if (homeFlow && (!Array.isArray(points) || !points.length)) return `<p class="small hz-muted">${t('chart.empty.range')}</p>`;
  const W = 600, H = 160;
  const C = window.QingZhangCofferLocal;
  const singleView = homeFlow && HOME_VIEW_META[view] ? view : '';
  // balance 视图：屏幕上的折线/面积/轴刻度统一用累计净额（与悬停 marker 同一口径）。
  // L.trend 每桶自带 net=该桶 income-expense（ledger-core summary），不是累计值，
  // 这里先经 homeBalanceSeries 从范围第一桶起累加；对已累计的输入幂等（累计一次后再累计会变，
  // 但 renderHome/bindHomeFlowChart 只会传原始 trend 桶，bindHomeFlowChart 内部同样转换保持一致）。
  const seriesPoints = singleView === 'balance' ? C.homeBalanceSeries(points) : points;
  const points_ = seriesPoints;
  const values = points_.flatMap(p => showExpense ? [p.income, p.expense] : [p.income]);
  const lo = 0, hi = Math.max(1, ...values);
  const x = i => (i/(points_.length-1))*W;
  const y = v => H - (v/hi)*(H-8) - 4;
  const geometry = C.homeTrendGeometry(points_, { independent:homeFlow, showExpense, width:W, height:H, series:singleView });
  const yKey = singleView ? 'seriesY' : null;
  const pts = key => points_.map((p, i) => ({ x:geometry.x(i), y: singleView ? geometry.seriesY[i] : geometry[`${key}Y`][i] }));
  // 平滑曲线：Catmull-Rom 转 cubic Bezier（张力 .8，与 d3.curveCatmullRom 对齐），
  // 端点保留原始数据点（marker/十字线仍锚在桶上），拐点视觉圆滑但不过冲数据。
  const smoothPath = key => {
    const nodes = pts(key), commands = [`M${nodes[0].x.toFixed(1)},${nodes[0].y.toFixed(1)}`];
    for (let i = 0; i < nodes.length - 1; i++) {
      const p0 = nodes[i - 1] || nodes[i], p1 = nodes[i], p2 = nodes[i + 1], p3 = nodes[i + 2] || nodes[i + 1];
      const c1x = p1.x + (p2.x - p0.x) / 6 * .8, c1y = p1.y + (p2.y - p0.y) / 6 * .8;
      const c2x = p2.x - (p3.x - p1.x) / 6 * .8, c2y = p2.y - (p3.y - p1.y) / 6 * .8;
      commands.push(`C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`);
    }
    return commands.join(' ');
  };
  const pathOf = key => smoothPath(key);
  const expensePath = pathOf('expense');
  // 平滑面积填充：d 沿曲线到末端，再下到零线回起点闭合；polygon 无法表达贝塞尔，改用 path。
  // 单序列视图：面积沿曲线闭合到该视图自己的零线（balance 零线在带中央）。
  const seriesMeta = singleView ? HOME_VIEW_META[singleView] : null;
  const areaBaseline = singleView ? geometry.zeroY : geometry.zeroY;
  const seriesAreaPath = singleView
    ? `${pathOf(seriesMeta.key)} L${geometry.x(points_.length-1).toFixed(1)},${areaBaseline} L0,${areaBaseline} Z`
    : null;
  const incomeAreaPath = homeFlow
    ? `${pathOf('income')} L${geometry.x(points.length-1).toFixed(1)},${geometry.zeroY} L0,${geometry.zeroY} Z`
    : `${pathOf('income')} L${W},${H} L0,${H} Z`;
  const gridLines = [0, .25, .5, .75, 1].map(f => `M0 ${(H - f*(H-8) - 4).toFixed(1)}H${W}`).join('');
  const compact = v => v >= 10000 ? (v/10000).toFixed(1)+(T.lang() === 'en' ? 'w' : '万') : v >= 1000 ? (v/1000).toFixed(1)+'k' : String(Math.round(v));
  // 单序列轴刻度：与 homeTrendGeometry 的 seriesY 同一映射。
  // balance：带符号（顶=+bound、中=0、底=-bound）；money-in/out：非负序列仍可能含 0 值桶，
  // 刻度取 [max, mid(max/2), 0]，其中 0 与序列零桶同高（映射后为带中央），不显示无意义的负刻度。
  // 全零序列（seriesMax=0）半刻度 0.5 会四舍五入成与顶刻度相同的 '1'：此时只画顶/零两档，避免重复文字。
  const seriesAxis = singleView ? (() => {
    const bound = geometry.seriesBound;
    const yOf = v => geometry.zeroY - v / (2 * bound) * (H - 8);
    // seriesMax=0（全零序列）时 top 退化为 bound：此时不画半刻度（0.5 四舍五入会与顶刻度同文案），只画顶/零两档。
    const hasData = geometry.seriesMax > 0;
    const top = hasData ? geometry.seriesMax : bound;
    let ticks;
    if (singleView === 'balance') ticks = [[bound, yOf(bound)], [0, yOf(0)], [-bound, yOf(-bound)]];
    else if (hasData) ticks = [[top, yOf(top)], [top / 2, yOf(top / 2)], [0, yOf(0)]];
    else ticks = [[top, yOf(top)], [0, yOf(0)]];
    return `<g aria-hidden="true">${ticks.map(([v, yy]) => `<text x="0" y="${(yy + 4).toFixed(1)}" class="qz-chartaxis" fill="${seriesMeta.color}">${esc(compact(v))}</text>`).join('')}<text x="${W}" y="${H}" text-anchor="end" class="qz-chartaxis" fill="${seriesMeta.color}">${esc(seriesMeta.label)}</text></g>`;
  })() : null;
  const axis = homeFlow
    ? (singleView ? seriesAxis : `<g aria-hidden="true">${[1,.5].map(f => `<text x="0" y="${(H-f*(H-8)-4+(f===1?4:-4)).toFixed(1)}" class="qz-chartaxis${f===.5?' qz-home-axis-mid':''}" fill="var(--inflow)">In ${esc(compact(geometry.incomeMax*f))} · left</text>`).join('')}${[1,.5].map(f => `<text x="${W}" y="${(H-f*(H-8)-4+(f===1?4:-4)).toFixed(1)}" text-anchor="end" class="qz-chartaxis${f===.5?' qz-home-axis-mid':''}" fill="var(--chart-2)">Out ${esc(compact(geometry.expenseMax*f))} · right</text>`).join('')}<text x="0" y="${H}" class="qz-chartaxis">0</text></g>`)
    : [hi, hi/2, 0].map(v => `<text x="0" y="${(y(v)+4).toFixed(1)}" class="qz-chartaxis">${esc(compact(v))}</text>`).join('');
  const labelIndices = points.length <= 8 ? points.map((_,i)=>i) : [0, Math.floor((points.length-1)/2), points.length-1];
  const labels = homeFlow
    ? labelIndices.map(i => `<text x="${geometry.x(i).toFixed(1)}" y="${H+22}" text-anchor="${i===0?'start':i===points.length-1?'end':'middle'}" class="qz-chartaxis">${esc(points[i].date.slice(2).replace('-','/'))}</text>`).join('')
    : points.length <= 8 ? points.map((p, i) => `<text x="${x(i).toFixed(1)}" y="${H+14}" text-anchor="${i===0?'start':i===points.length-1?'end':'middle'}" class="qz-chartaxis">${esc(p.date.slice(2).replace('-','/'))}</text>`).join('')
      : [0, Math.floor((points.length-1)/2), points.length-1].map(i => `<text x="${x(i).toFixed(1)}" y="${H+14}" text-anchor="${i===0?'start':i===points.length-1?'end':'middle'}" class="qz-chartaxis">${esc(points[i].date.slice(2).replace('-','/'))}</text>`).join('');
  const expenseLine = showExpense && !singleView ? `<path ${homeFlow?'data-home-expense ':''}d="${expensePath}" style="fill:none;stroke:var(--chart-2);stroke-width:2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path>` : '';
  const incomeLine = !singleView ? `<path ${homeFlow?'data-home-income ':''}d="${pathOf('income')}" style="fill:none;stroke:var(--chart-1);stroke-width:2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path>` : '';
  // 单序列视图输出：单线 + 单渐变面积 + 单 marker + 单 tooltip 字段 + 单 legend + 单轴。
  if (!homeFlow) return `<div class="qz-chart" style="min-height:${height+40}px"><svg class="qz-chartsvg" viewBox="0 0 ${W} ${H+18}" preserveAspectRatio="none" role="img" aria-label="${esc(t('insights.trend.note', {n: points.length, unit: homeUnitText(unit)}))}"><path d="${gridLines}" style="stroke:var(--line);fill:none" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"></path><defs><linearGradient id="qz-in-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--chart-1);stop-opacity:.24"></stop><stop offset="1" style="stop-color:var(--chart-1);stop-opacity:0"></stop></linearGradient></defs><path d="${incomeAreaPath}" fill="url(#qz-in-area)"></path>${incomeLine}${expenseLine}${axis}${labels}</svg><div class="hz-legend" style="margin-top:8px"><span><i style="background:var(--chart-1)"></i>${t('home.flow.legend.in')}</span>${showExpense?`<span><i style="background:var(--chart-2)"></i>${t('home.flow.legend.out')}</span>`:''}</div></div>`;
  if (singleView) {
    const seriesLine = `<path ${homeFlow?`data-home-series `:''}d="${pathOf(seriesMeta.key)}" style="fill:none;stroke:${seriesMeta.color};stroke-width:2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path>`;
    const seriesArea = `<path d="${seriesAreaPath}" fill="url(#${seriesMeta.gradient})"></path>`;
    const seriesDefs = `<defs><linearGradient id="${seriesMeta.gradient}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${seriesMeta.color};stop-opacity:.24"></stop><stop offset="1" style="stop-color:${seriesMeta.color};stop-opacity:0"></stop></linearGradient></defs>`;
    const interaction = `<g data-home-selection hidden><line data-home-crosshair x1="0" x2="0" y1="0" y2="${H}" class="qz-home-crosshair" vector-effect="non-scaling-stroke"></line><circle data-home-series-marker cx="0" cy="0" r="5" class="qz-home-marker qz-home-marker--${seriesMeta.marker}"></circle></g>`;
    const ariaIntro = {
      'money-in': t('home.flow.moneyin.aria'),
      'money-out': t('home.flow.moneyout.aria'),
      'balance': t('home.flow.balance.aria'),
    }[singleView];
    const noteText = {
      'money-in': 'Single Money in series. Move over the chart, or Tab then use ←/→, for the exact amount.',
      'money-out': 'Single Money out series. Move over the chart, or Tab then use ←/→, for the exact amount.',
      'balance': 'Balance adds up net (money in minus money out) bucket by bucket from the start of the range. Move over the chart, or Tab then use ←/→, for the exact amount.',
    }[singleView];
    return `<div class="qz-chart qz-home-flow" style="min-height:${height+58}px"><svg class="qz-chartsvg qz-home-flow-chart" viewBox="0 0 ${W} ${H+26}" preserveAspectRatio="none" role="slider" tabindex="0" aria-label="${esc(ariaIntro)}" aria-valuemin="1" aria-valuemax="${points.length}" aria-valuenow="${points.length}" aria-describedby="homeFlowChartHelp"><path d="${gridLines}" style="stroke:var(--line);fill:none" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"></path><path data-home-zero d="M0 ${geometry.zeroY.toFixed(1)}H${W}" class="qz-home-zero" vector-effect="non-scaling-stroke"></path>${seriesDefs}${seriesArea}${seriesLine}${points.length===1?`<circle data-home-series-point cx="0" cy="${geometry.seriesY[0].toFixed(1)}" r="4" fill="${seriesMeta.color}"></circle>`:''}${axis}${labels}${interaction}</svg><div class="qz-home-tooltip" data-home-tooltip role="status" aria-live="polite" aria-atomic="true" aria-hidden="true" hidden><strong data-home-tooltip-date></strong><span data-home-tooltip-series></span></div><span class="hz-visually-hidden" data-home-readout role="status" aria-live="polite" aria-atomic="true"></span><p class="small hz-muted qz-home-chart-note" id="homeFlowChartHelp">${noteText}</p><div class="hz-legend qz-home-legend"><span><i style="background:${seriesMeta.color}"></i>${esc(seriesMeta.label)}</span></div></div>`;
  }
  const interaction = `<g data-home-selection hidden><line data-home-crosshair x1="0" x2="0" y1="0" y2="${H}" class="qz-home-crosshair" vector-effect="non-scaling-stroke"></line><circle data-home-income-marker cx="0" cy="0" r="5" class="qz-home-marker qz-home-marker--income"></circle><circle data-home-expense-marker cx="0" cy="0" r="5" class="qz-home-marker qz-home-marker--expense"></circle></g>`;
  return `<div class="qz-chart qz-home-flow" style="min-height:${height+58}px"><svg class="qz-chartsvg qz-home-flow-chart" viewBox="0 0 ${W} ${H+26}" preserveAspectRatio="none" role="slider" tabindex="0" aria-label="${esc(t('home.flow.dual.aria'))}" aria-valuemin="1" aria-valuemax="${points.length}" aria-valuenow="${points.length}" aria-describedby="homeFlowChartHelp"><path d="${gridLines}" style="stroke:var(--line);fill:none" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"></path><path data-home-zero d="M0 ${geometry.zeroY}H${W}" class="qz-home-zero" vector-effect="non-scaling-stroke"></path><defs><linearGradient id="qz-home-in-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--chart-1);stop-opacity:.24"></stop><stop offset="1" style="stop-color:var(--chart-1);stop-opacity:0"></stop></linearGradient></defs><path d="${incomeAreaPath}" fill="url(#qz-home-in-area)"></path>${incomeLine}${expenseLine}${points.length===1?`<circle data-home-income-point cx="0" cy="${geometry.incomeY[0]}" r="4" fill="var(--chart-1)"></circle><circle data-home-expense-point cx="0" cy="${geometry.expenseY[0]}" r="4" fill="var(--chart-2)"></circle>`:''}${axis}${labels}${interaction}</svg><div class="qz-home-tooltip" data-home-tooltip role="status" aria-live="polite" aria-atomic="true" aria-hidden="true" hidden><strong data-home-tooltip-date></strong><span data-home-tooltip-income></span><span data-home-tooltip-expense></span></div><span class="hz-visually-hidden" data-home-readout role="status" aria-live="polite" aria-atomic="true"></span><p class="small hz-muted qz-home-chart-note" id="homeFlowChartHelp">Each series uses its own Y axis. Move over the chart, or Tab then use ←/→, for exact amounts.</p><div class="hz-legend qz-home-legend"><span><i style="background:var(--chart-1)"></i>${t('home.flow.legend.in')} (left)</span><span><i style="background:var(--chart-2)"></i>${t('home.flow.legend.out')} (right)</span></div></div>`;
}

// 每次 Home 重绘后在真实新 SVG 上绑定；无 SVG 查询能力的轻量冒烟 DOM 安全跳过。
// view：'' / 'both'（双轴，默认）或 'money-in'/'money-out'/'balance'（单序列）。
// 单序列节点（data-home-series-marker、data-home-tooltip-series）为可选：旧 mock/双轴 DOM 缺失时退回双轴绑定。
function bindHomeFlowChart(host, points, currency, view = '') {
  const C = window.QingZhangCofferLocal;
  const svg = host?.querySelector?.('.qz-home-flow-chart');
  if (!svg || !points.length) return;
  const singleView = ['money-in', 'money-out', 'balance'].includes(view) ? view : '';
  const chartPoints = singleView === 'balance' ? C.homeBalanceSeries(points) : points;
  const tooltip = host.querySelector('[data-home-tooltip]');
  const readoutNode = host.querySelector('[data-home-readout]');
  const tooltipDate = host.querySelector('[data-home-tooltip-date]');
  const tooltipIncome = host.querySelector('[data-home-tooltip-income]'), tooltipExpense = host.querySelector('[data-home-tooltip-expense]');
  const tooltipSeries = host.querySelector('[data-home-tooltip-series]');
  const selection = svg.querySelector('[data-home-selection]');
  const incomeMarker = svg.querySelector('[data-home-income-marker]'), expenseMarker = svg.querySelector('[data-home-expense-marker]');
  const seriesMarker = svg.querySelector('[data-home-series-marker]');
  const crosshair = svg.querySelector('[data-home-crosshair]');
  if (!tooltip || !readoutNode || !tooltipDate || !selection || !crosshair) return;
  const seriesLabel = singleView ? HOME_VIEW_META[singleView].label : '';
  if (singleView) {
    if (!tooltipSeries || !seriesMarker) return;
    bindSeries();
    return;
  }
  if (!tooltipIncome || !tooltipExpense || !incomeMarker || !expenseMarker) return;
  function bindSeries() {
    const geometry = C.homeTrendGeometry(chartPoints, { independent:true, series:singleView });
    let index = chartPoints.length - 1;
    function select(next, pointer = null) {
      if (!Number.isInteger(next) || next < 0 || next >= chartPoints.length) return;
      const readout = C.homeTrendReadout(chartPoints[next], currency, singleView);
      if (!readout) { clear(); return; }
      index = next;
      const x = geometry.x(index).toFixed(1);
      seriesMarker.setAttribute('cx', x); seriesMarker.setAttribute('cy', geometry.seriesY[index].toFixed(1));
      crosshair.setAttribute('x1', x); crosshair.setAttribute('x2', x);
      // SVGElement 不像 HTMLElement 一样反射 hidden：必须用属性切换选点标记。
      selection.removeAttribute('hidden'); seriesMarker.removeAttribute('hidden'); crosshair.removeAttribute('hidden');
      svg.setAttribute('aria-valuenow', String(index + 1));
      svg.setAttribute('aria-valuetext', `${readout.date}, ${seriesLabel} ${readout.seriesValue}`);
      readoutNode.textContent = `${readout.date} · ${seriesLabel} ${readout.seriesValue}`;
      tooltipDate.textContent = readout.date;
      tooltipSeries.textContent = `${seriesLabel} ${readout.seriesValue}`;
      tooltipSeries.style.color = HOME_VIEW_META[singleView].color;
      tooltip.hidden = false; tooltip.setAttribute('aria-hidden', 'false');
      // 内容写入后再量测：否则量到的是空浮层，会把末尾金额裁出容器。
      const hostRect = host.getBoundingClientRect(), svgRect = svg.getBoundingClientRect(), tipRect = tooltip.getBoundingClientRect();
      const anchorX = pointer ? pointer.clientX - hostRect.left : svgRect.left - hostRect.left + geometry.x(index) / 600 * svgRect.width;
      const anchorY = pointer ? pointer.clientY - hostRect.top : svgRect.top - hostRect.top + geometry.seriesY[index] / 186 * svgRect.height;
      const position = C.homeTrendTooltipPosition(anchorX, hostRect.width, tipRect.width, hostRect.height, anchorY, tipRect.height);
      tooltip.style.left = `${position.left}px`; tooltip.style.top = `${position.top}px`;
    }
    function clear() {
      readoutNode.textContent = '';
      tooltip.hidden = true; tooltip.setAttribute('aria-hidden', 'true');
      tooltipDate.textContent = ''; tooltipSeries.textContent = '';
      selection.setAttribute('hidden', ''); seriesMarker.setAttribute('hidden', ''); crosshair.setAttribute('hidden', '');
    }
    const selectPointer = event => {
      const rect = svg.getBoundingClientRect();
      // 指针可能恰落在 SVG 右/下边界：仍属于最后一个时间桶，不能误当 pointerleave 清空。
      const withinX = event.clientX >= rect.left && event.clientX <= rect.left + rect.width;
      const withinY = event.clientY >= rect.top && event.clientY <= rect.top + rect.height;
      if (!withinX || !withinY) { clear(); return; }
      const next = C.homeTrendBucketIndex(event.clientX, rect, chartPoints.length);
      if (next < 0) { clear(); return; }
      select(next, event);
    };
    svg.addEventListener('pointermove', selectPointer);
    svg.addEventListener('pointerdown', event => {
      selectPointer(event);
      if (event.pointerType === 'touch') { try { svg.setPointerCapture(event.pointerId); } catch { /* Capture is optional on older touch browsers. */ } }
    });
    svg.addEventListener('pointerleave', clear);
    svg.addEventListener('pointercancel', clear);
    svg.addEventListener('lostpointercapture', clear);
    svg.addEventListener('blur', clear);
    svg.addEventListener('focus', () => select(index));
    svg.addEventListener('keydown', event => {
      const next = C.homeTrendKeyIndex(event.key, index, chartPoints.length);
      if (next < 0) return;
      event.preventDefault(); select(next);
    });
    select(index);
    clear();
  }
  const geometry = C.homeTrendGeometry(points, { independent:true });
  let index = points.length - 1;
  function select(next, pointer = null) {
    if (!Number.isInteger(next) || next < 0 || next >= points.length) return;
    const readout = C.homeTrendReadout(points[next], currency);
    if (!readout) { clear(); return; }
    index = next;
    const x = geometry.x(index).toFixed(1);
    incomeMarker.setAttribute('cx', x); incomeMarker.setAttribute('cy', geometry.incomeY[index].toFixed(1));
    expenseMarker.setAttribute('cx', x); expenseMarker.setAttribute('cy', geometry.expenseY[index].toFixed(1));
    crosshair.setAttribute('x1', x); crosshair.setAttribute('x2', x);
    // SVGElement 不像 HTMLElement 一样反射 hidden：必须用属性切换选点标记。
    selection.removeAttribute('hidden'); incomeMarker.removeAttribute('hidden'); expenseMarker.removeAttribute('hidden'); crosshair.removeAttribute('hidden');
    svg.setAttribute('aria-valuenow', String(index + 1));
    svg.setAttribute('aria-valuetext', `${readout.date}, Money in ${readout.income}, Money out ${readout.expense}`);
    readoutNode.textContent = `${readout.date} · Money in ${readout.income} · Money out ${readout.expense}`;
    tooltipDate.textContent = readout.date;
    tooltipIncome.textContent = `Money in ${readout.income}`; tooltipIncome.style.color = 'var(--chart-1)';
    tooltipExpense.textContent = `Money out ${readout.expense}`;
    tooltip.hidden = false; tooltip.setAttribute('aria-hidden', 'false');
    // 内容写入后再量测：否则量到的是空浮层，会把末尾金额裁出容器。
    const hostRect = host.getBoundingClientRect(), svgRect = svg.getBoundingClientRect(), tipRect = tooltip.getBoundingClientRect();
    const anchorX = pointer ? pointer.clientX - hostRect.left : svgRect.left - hostRect.left + geometry.x(index) / 600 * svgRect.width;
    const anchorY = pointer ? pointer.clientY - hostRect.top : svgRect.top - hostRect.top + Math.min(geometry.incomeY[index], geometry.expenseY[index]) / 186 * svgRect.height;
    const position = C.homeTrendTooltipPosition(anchorX, hostRect.width, tipRect.width, hostRect.height, anchorY, tipRect.height);
    tooltip.style.left = `${position.left}px`; tooltip.style.top = `${position.top}px`;
  }
  function clear() {
    readoutNode.textContent = '';
    tooltip.hidden = true; tooltip.setAttribute('aria-hidden', 'true');
    tooltipDate.textContent = ''; tooltipIncome.textContent = ''; tooltipExpense.textContent = '';
    selection.setAttribute('hidden', ''); incomeMarker.setAttribute('hidden', ''); expenseMarker.setAttribute('hidden', ''); crosshair.setAttribute('hidden', '');
  }
  const selectPointer = event => {
    const rect = svg.getBoundingClientRect();
    // 指针可能恰落在 SVG 右/下边界：仍属于最后一个时间桶，不能误当 pointerleave 清空。
    const withinX = event.clientX >= rect.left && event.clientX <= rect.left + rect.width;
    const withinY = event.clientY >= rect.top && event.clientY <= rect.top + rect.height;
    if (!withinX || !withinY) { clear(); return; }
    const next = C.homeTrendBucketIndex(event.clientX, rect, points.length);
    if (next < 0) { clear(); return; }
    select(next, event);
  };
  svg.addEventListener('pointermove', selectPointer);
  svg.addEventListener('pointerdown', event => {
    selectPointer(event);
    if (event.pointerType === 'touch') { try { svg.setPointerCapture(event.pointerId); } catch { /* Capture is optional on older touch browsers. */ } }
  });
  svg.addEventListener('pointerleave', clear);
  svg.addEventListener('pointercancel', clear);
  svg.addEventListener('lostpointercapture', clear);
  svg.addEventListener('blur', clear);
  svg.addEventListener('focus', () => select(index));
  svg.addEventListener('keydown', event => {
    const next = C.homeTrendKeyIndex(event.key, index, points.length);
    if (next < 0) return;
    event.preventDefault(); select(next);
  });
  select(index);
  clear();
}

// =========================================================
// 0. Home（Coffer 原版首页：真实数据的 KPI/收支趋势/最近交易；无后端的板块置灰占位）
// =========================================================
let homeFlowPeriod = 'month';
let homeFlowUnit = 'auto'; // 'auto' 跟随范围自动；'day'/'week'/'month' 为锁定档。
let homeCustomFrom = '', homeCustomTo = '';
let homeFlowView = 'money-in'; // 视图切换三档（用户指定去掉双轴默认档）：'money-in'（默认）/'money-out'/'balance'。
let walletUnit = 'usd'; // Wallet Activity 金额单位：'usd' 原币种、'cny' 按 7.144 参考汇率折算。
// ---------- Settings（Coffer Display and language：qzcoffer-settings） ----------
// 全局显示设置：读写集中在 loadSettings / applySettings / saveSettingsPatch 三个模块级函数。
// theme 默认 auto（跟随系统）：与 app/store.js DEFAULT_SETTINGS 同步；无保存
// 偏好/坏值时经下方 resolveTheme + matchMedia 监听实时跟随系统深浅色。
let settings = { theme:'auto', reduceMotion:false, hideAmounts:false, textSize:'normal', dateFormat:'d', weekStart:1, language:'zh' };
let settingsApplied = false; // 防止 init() 早期重复绑定 matchMedia 监听。
const SETTINGS_KEY = 'qzcoffer-settings';
const THEME_CHOICES = [['light','Light'],['dark','Dark'],['contrast','High contrast'],['auto','Like my device']];
function loadSettings() {
  // 读取 localStorage 并做字段白名单校验，坏值回落默认（不抛错，首屏不因坏设置失败）。
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      if (['light','dark','contrast','auto'].includes(data.theme)) settings.theme = data.theme;
      if (typeof data.reduceMotion === 'boolean') settings.reduceMotion = data.reduceMotion;
      if (typeof data.hideAmounts === 'boolean') settings.hideAmounts = data.hideAmounts;
      if (['normal','large','xl'].includes(data.textSize)) settings.textSize = data.textSize;
      if (['d','i','m'].includes(data.dateFormat)) settings.dateFormat = data.dateFormat;
      if ([0,1,6].includes(data.weekStart)) settings.weekStart = data.weekStart;
      if (['zh','en'].includes(data.language)) settings.language = data.language;
    }
  } catch { /* 坏 JSON 直接用默认值 */ }
  return settings;
}
function resolveTheme(choice = settings.theme) {
  // auto：跟随系统 prefers-color-scheme；其余三档直接透传。
  if (choice !== 'auto') return choice;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
function applySettings() {
  // 把解析结果写到 <html data-theme> / class，<body> class；auto 档监听系统变化实时切换。
  // 语言：同步给 I18n（含 <html lang>），切换后由调用方触发全量重渲染。
  const html = document.documentElement;
  window.QingZhangI18n?.setLang?.(settings.language);
  if (html) html.setAttribute('data-theme', resolveTheme());
  if (settings.reduceMotion) html?.classList.add('qz-reduce-motion'); else html?.classList.remove('qz-reduce-motion');
  html?.classList.toggle('qz-text-large', settings.textSize === 'large');
  html?.classList.toggle('qz-text-xl', settings.textSize === 'xl');
  document.body?.classList.toggle('qz-amounts-hidden', settings.hideAmounts);
  syncAmountsEye();
  if (!settingsApplied) {
    settingsApplied = true;
    // Like my device：系统深浅色切换时重算 data-theme（仅 auto 档生效）。
    window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener?.('change', () => {
      if (settings.theme === 'auto') document.documentElement?.setAttribute('data-theme', resolveTheme());
    });
  }
}
function saveSettingsPatch(patch) {
  // 合并补丁 → 持久化 → 立即应用到 DOM。与账本 KEY 无关，全局共享。
  settings = { ...settings, ...patch };
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* 存储失败保持内存态 */ }
  applySettings();
  return settings;
}
function motionReduced() {
  // 减动效设置或系统 prefers-reduced-motion 任一满足即视为减少。
  return settings.reduceMotion === true || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
function syncAmountsEye() {
  // 顶栏眼睛按钮图标与 aria-label 跟随 body class（隐藏中显示 eye-off，反之 eye）。
  const eye = $('#amountsEye');
  if (!eye) return;
  const hidden = document.body.classList.contains('qz-amounts-hidden');
  eye.innerHTML = `<span class="hz-i hz-i--${hidden?'eye-off':'eye'}" aria-hidden="true"></span>`;
  eye.setAttribute('aria-label', hidden ? 'Show amounts' : 'Hide amounts');
  eye.setAttribute('aria-pressed', String(hidden));
}
function toggleAmountsHidden() {
  // 本次会话内临时切换（不动 settings.hideAmounts 存储值）；无 class 时等同显示金额。
  document.body.classList.toggle('qz-amounts-hidden');
  syncAmountsEye();
  if (view === 'settings') renderSettings();
}
// Home 期间预设与粒度解析：纯函数来自 coffer-local-core（vm 测试直接覆盖）。
const homePeriodRange = (period, custom) => window.QingZhangCofferLocal.homePeriodRange(period, today(), custom);
const resolveHomeUnit = (unit, from, to) => window.QingZhangCofferLocal.resolveHomeUnit(unit, from, to);
  const homeUnitText = unit => unit === 'day' ? t('home.flow.unit.day') : unit === 'week' ? t('home.flow.unit.week') : t('home.flow.unit.month');
// Home Recent activity 日期组标签（原版 hz-dayhead 左列）：Today/Yesterday 之外按 dateFormat 设置格式化（与 cofferDate 同三档）。
function homeDayLabel(date) {
  if (date === today()) return T.lang() === 'en' ? 'Today' : '今天';
  if (date === L.dayOffset(today(), -1)) return T.lang() === 'en' ? 'Yesterday' : '昨天';
  const d = new Date(date + 'T12:00:00');
  if (settings.dateFormat === 'i') return date;
  if (settings.dateFormat === 'm') return d.toLocaleDateString(T.lang() === 'en' ? 'en-US' : 'zh-CN', { day: 'numeric', month: 'short', year: 'numeric' });
  return d.toLocaleDateString(localeOf(), { day: 'numeric', month: 'short', year: 'numeric' });
}
function renderHome() {
  const currency = state.transactions.find(t => t.currency)?.currency || 'CNY';
  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 5 ? t('home.greeting.latenight') : hour < 12 ? t('home.greeting.morning') : hour < 18 ? t('home.greeting.afternoon') : t('home.greeting.evening');
  const userName = sessionAuth()?.currentUser?.()?.name?.split('（')[0] || 'you';
  const dateEl = $('#homeDateLabel'); if (dateEl) dateEl.textContent = now.toLocaleDateString(localeOf(), { weekday:'long', day:'numeric', month:'long' });
  const titleEl = $('#homeTitle'); if (titleEl) titleEl.textContent = `${greeting}, ${userName}`;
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
    // 服务器账本使用已登录用户的分账净额。
    const homeOwedKpi = () => {
      if (!serverLedgerMode()) return { value: '—', foot: T.lang()==='en' ? 'Group splitting requires a connected account' : '分账需要连接账号', title: T.lang()==='en' ? 'Group splitting requires a connected account' : '分账需要连接账号' };
      const list = groupMode.groupCount;
      if (!Array.isArray(list)) return { value: money(0, currency), foot: t('home.kpi.owed.loading'), title: t('home.kpi.owed.title') };
      if (!list.length) return { value: money(0, currency), foot: t('home.kpi.owed.empty'), title: t('home.kpi.owed.title') };
      const groupCurrencies = new Set(list.map(g => g.currency || 'CNY'));
      if (groupCurrencies.size > 1) return { value: '—', foot: t('home.kpi.owed.multi', {n: list.length}), title: t('home.kpi.owed.multititle') };
      const owed = list.reduce((sum, g) => sum + (Number(g.myNet) > 0 ? Number(g.myNet) : 0), 0);
      return { value: money(owed, [...groupCurrencies][0]), foot: t('home.kpi.owed.multi', {n: list.length}), title: t('home.kpi.owed.title') };
    };
    kpiWrap.innerHTML = `
      <a class="hz-kpi" href="#" data-view="accounts" title="${esc(t('home.kpi.mymoney.title'))}" style="text-decoration:none;color:inherit"><span class="hz-kpi__label"><span class="hz-i hz-i--lock"></span>${t('home.kpi.mymoney')}</span><span class="hz-kpi__value"${valueTitle ? ` title="${esc(valueTitle)}"` : ''}>${hasMoney ? money(balanceNow, mainCurrency) : '—'}</span><span class="hz-kpi__foot"${deltaColor}${hasMoney ? '' : ` title="${esc(t('home.kpi.mymoney.nochg'))}"`}>${deltaFoot}</span></a>
      <a class="hz-kpi" href="#" data-view="transactions" title="${esc(t('home.kpi.spent.title'))}" style="text-decoration:none;color:inherit"><span class="hz-kpi__label"><span class="hz-i hz-i--receipt"></span>${esc(t('home.kpi.spent', {month: now.toLocaleDateString(localeOf(), {month:'long'})}))}</span><span class="hz-kpi__value">${money(s.expense, currency)}</span><span class="hz-kpi__foot">${esc(t('home.kpi.spent.entries', {n: s.expenseCount}))}${pending ? esc(t('home.kpi.spent.pending', {n: pending})) : ''}</span></a>
      <a class="hz-kpi" href="#" data-view="together" title="${esc(homeOwedKpi().title)}" style="text-decoration:none;color:inherit"><span class="hz-kpi__label"><span class="hz-i hz-i--users"></span>${t('home.kpi.owed')}</span><span class="hz-kpi__value" style="color:var(--inflow)">${homeOwedKpi().value}</span><span class="hz-kpi__foot">${esc(homeOwedKpi().foot)}</span></a>
      <span class="hz-kpi" style="background:var(--agent-soft);border-color:transparent;cursor:not-allowed" title="${esc(t('home.kpi.scout.title'))}" aria-disabled="true"><span class="hz-kpi__label" style="color:var(--agent)"><span class="hz-i hz-i--compass"></span>${t('home.kpi.scout')}</span><span class="hz-kpi__value" style="color:var(--agent)">—</span><span class="hz-progress hz-progress--sm" aria-hidden="true"><span style="width:0%;background:var(--agent)"></span></span><span class="hz-kpi__foot">${t('home.kpi.notconnected')}</span></span>`;
  }
  const periodWrap = $('#homeFlowPeriod');
  if (periodWrap) {
    const opts = [['15d', t('home.period.15d')],['month', t('home.period.month')],['3m', t('home.period.3m')],['all', t('home.period.all')],['custom', t('home.period.custom')]];
    periodWrap.innerHTML = opts.map(([k,label]) => `<button class="hz-seg__item ${homeFlowPeriod===k?'is-active':''}" role="radio" aria-checked="${homeFlowPeriod===k}" style="min-height:32px;font-size:13px" data-home-period="${k}" data-home-period-value="${k}">${label}</button>`).join('');
  }
  // 视图切换段控（用户指定只保留三档，无双轴默认档）：Money in（默认）/ Money out / Balance（累计净额）。
  const viewWrap = $('#homeFlowView');
  if (viewWrap) {
    const viewOpts = [['money-in', t('home.view.moneyin')],['money-out', t('home.view.moneyout')],['balance', t('home.view.balance')]];
    viewWrap.innerHTML = viewOpts.map(([k,label]) => `<button class="hz-seg__item ${homeFlowView===k?'is-active':''}" role="radio" aria-checked="${homeFlowView===k}" style="min-height:32px;font-size:13px" data-home-view="${k}" data-home-view-value="${k}">${label}</button>`).join('');
  }
  // 粒度选择 + Custom 自选范围行（元素在 app.html，custom 档才显示日期输入）。
  const unitSelect = $('#homeUnitSelect');
  if (unitSelect) unitSelect.value = homeFlowUnit;
  const customWrap = $('#homeCustomRange');
  if (customWrap) {
    setHidden(customWrap, homeFlowPeriod !== 'custom');
    const fromInput = $('#homeCustomFrom'), toInput = $('#homeCustomTo');
    if (fromInput && fromInput.value !== homeCustomFrom) fromInput.value = homeCustomFrom;
    if (toInput && toInput.value !== homeCustomTo) toInput.value = homeCustomTo;
  }
  const statsWrap = $('#homeFlowStats');
  const chartWrap = $('#homeFlowChart');
  if (statsWrap && chartWrap) {
    // 15d=L.dayOffset(today,-14)~today；3m=当月 1 日前推 2 个月（ledger-core 无 quarter 预设）。
    const range = homePeriodRange(homeFlowPeriod, { from: homeCustomFrom, to: homeCustomTo });
    const customBad = homeFlowPeriod === 'custom' && (!range.from || !range.to || range.from > range.to);
    const rows = customBad ? [] : L.filter(state.transactions, { ...range, currency }, state.categories);
    const s = L.summary(rows);
    const totalNet = s.income - s.expense;
    statsWrap.innerHTML = `
      <span style="display:flex;flex-direction:column;gap:2px"><span class="small hz-muted" style="display:flex;align-items:center;gap:6px"><i style="width:10px;height:10px;border-radius:3px;background:var(--chart-1)"></i>${t('home.stats.in')}</span><span class="figure-lg">${money(s.income, currency)}</span></span>
      <span style="display:flex;flex-direction:column;gap:2px"><span class="small hz-muted" style="display:flex;align-items:center;gap:6px"><i style="width:10px;height:10px;border-radius:3px;background:var(--chart-2)"></i>${t('home.stats.out')}</span><span class="figure-lg">${money(s.expense, currency)}</span></span>
      <span style="display:flex;flex-direction:column;gap:2px"><span class="small hz-muted">${t('home.stats.left')}</span><span class="figure-lg" style="color:var(--inflow)">${(totalNet>=0?'+':MINUS)+money(Math.abs(totalNet), currency)}</span></span>`;
    // 粒度：auto 按跨度（≤45 天 day、≤180 天 week、更长 month），锁定档直接用。
    const unit = resolveHomeUnit(homeFlowUnit, range.from, range.to);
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
        : fallback.slice(homeFlowPeriod === 'month' ? -12 : undefined);
      if (homeFlowPeriod === 'month') trend = trend.filter(p => unit === 'day' ? p.date >= L.range('month').from : p.date >= L.range('month').from.slice(0, 7));
      // 3m 档不再 slice(-3)：auto 粒度按周聚合（约 10 桶），截断会把趋势压成最近 3 周。
      const chartPoints = trend.length ? trend : fallback;
      chartWrap.innerHTML = renderTrendSvg(chartPoints, { unit, homeFlow:true, currency, view:homeFlowView });
      bindHomeFlowChart(chartWrap.querySelector('.qz-home-flow'), chartPoints, currency, homeFlowView);
    }
  }
  // Needs you（右侧卡，恢复）：与 Inbox 的 Entries to check 同口径——未确认交易最近 5 笔，Review 跳 review 视图。
  const needsWrap = $('#homeNeedsList');
  if (needsWrap) {
    const pending = L.sort(state.transactions.filter(L.isInboxPending));
    const count = $('#homeNeedsCount'); if (count) count.textContent = String(pending.length);
      needsWrap.innerHTML = pending.length ? pending.slice(0, 5).map(txn => {
      // 分类图标：显示文案保持原始分类（不改文案），图标优先按映射后标签查用户图标。
      const flow = L.flowOf(txn);
      const mappedLabel = transactionCategory(txn).effectiveCategory || txn.category;
      const icon = categoryIconSpan(mappedLabel, flow, categoryIconValue(mappedLabel, flow, txn.category), categoryIcon(txn.category, flow));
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
        return `<div class="hz-dayhead"><span>${esc(homeDayLabel(g.date))}</span><span${mixed ? ` title="${esc(t('tx.daysummary.mixed', {currency}))}"` : ''}>${subtotal}</span></div><div class="hz-txns">${g.items.map(txn => renderHzTxn(txn)).join('')}</div>`;
      }).join('');
    }
  }
  const groupsWrap = $('#homeGroups');
  if (groupsWrap) {
    // Together 已接通分账群组（Group）与组织（Community）：显示两者实际数量并指向 together 视图。
    const groupCount = Array.isArray(groupMode.groupCount) ? groupMode.groupCount.length : null;
    const orgCount = Array.isArray(orgMode.orgCount) ? orgMode.orgCount.length : null;
    if (serverLedgerMode()) {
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
        : `<div class="qz-empty" style="opacity:.75">${T.lang()==='en' ? `Communities ${orgCount} · group splitting requires a connected account` : `社区 ${orgCount} 个 · 分账需要连接账号`}<button class="hz-textbtn" type="button" data-view="together" style="margin-left:6px">${t('home.groups.view')}</button></div>`;
    }
  }
  const monthWrap = $('#homeMonthCard');
  if (monthWrap) {
    // 上月结算卡（原版 "October is closed" :98-104）：上月汇总 + 支出构成条（renderHbars 同构）+ 报告入口。
    // 无预算后端：「与计划的差额」「超支分类」按规范用「—」占位并 title 注明，不硬编码演示数据。
    const lmRows = L.filter(state.transactions, { ...lastMonth, currency }, state.categories);
    const lmS = L.summary(lmRows);
    const planNote = `<span title="${esc(t('home.month.planmissing'))}">—</span>`;
    const overNote = `<span title="${esc(t('home.month.overmissing'))}">—</span>`;
    const byParent = new Map();
    for (const txn of lmRows.filter(row => L.flowOf(row) === 'expense')) {
      const label = transactionCategory(txn).effectiveParent || txn.category || T.t('common.unclassified');
      byParent.set(label, (byParent.get(label) || 0) + (-txn.amount));
    }
    const bars = [...byParent.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount).slice(0, 3);
    const barsHtml = bars.map((g, i) => {
      const width = Math.max(2, Math.min(100, g.amount / (lmS.expense || 1) * 100));
      return `<div class="hz-hbar"><span class="small">${esc(g.name)}</span><span class="figure" style="font-size:14px">${money(g.amount, currency)}</span><div class="hz-hbar__track"><span style="width:${width}%;${i ? 'background:var(--chart-2)' : ''}"></span></div></div>`;
    }).join('');
    monthWrap.innerHTML = `
      <section class="hz-card hz-card--tint" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="homeMonthCardH">
        <h2 class="heading" id="homeMonthCardH">${esc(t('home.month.closed', {month: lastMonthName}))}</h2>
        <p class="small" style="color:var(--ink)">${lmS.count > 0 ? t('home.month.spent', {amount: money(lmS.expense, currency), month: esc(lastMonthName), plan: planNote, over: overNote}) : esc(t('home.month.empty', {month: lastMonthName}))}</p>
        ${barsHtml}
        <button class="hz-textbtn" type="button" data-view="insights">${esc(t('home.month.report', {month: lastMonthName}))}<span class="hz-i hz-i--chevron-right hz-i--sm" aria-hidden="true"></span></button>
      </section>`;
  }
}

// =========================================================
// Wallet（Coffer 原版 Wallet.dc.html 结构，localdev 真实数据）
// =========================================================
function renderWallet() {
  const body = $('#walletBody');
  if (!body) return;
  // 单位切换：Dollars 原样展示；In yuan 按 7.144 参考汇率折算（对齐原版演示口径，非实时牌价）。
  const unit = walletUnit;
  const rate = 7.144;
  const fmt = v => (v > 0 ? '+' : v < 0 ? MINUS : '') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const inCny = v => (v > 0 ? '+' : v < 0 ? MINUS : '') + '¥' + Math.abs(v * rate).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const accounts = L.balances(state.accounts, state.transactions, today());
  const visible = accounts.filter(a => !a.hidden);
  // My wallet：全部可见账户余额，按币种分 token 展示（对齐原版多 token 钱包卡）。
  const byCurrency = new Map();
  for (const a of visible) {
    if (!byCurrency.has(a.currency)) byCurrency.set(a.currency, []);
    byCurrency.get(a.currency).push(a);
  }
  const mainBalance = byCurrency.size === 1 ? [...byCurrency.keys()][0] : 'CNY';
  const mainTotal = L.sum(visible.filter(a => a.currency === mainBalance).map(a => a.balance));
  const tokens = [...byCurrency.entries()].map(([c, list]) => ({ c, total: L.sum(list.map(a => a.balance)), n: list.length }));
  const showCny = unit === 'cny';
  const mainDisplay = showCny ? '¥' + Math.abs(mainTotal * rate).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : money(mainTotal, mainBalance);
  const mainAlt = showCny ? money(mainTotal, mainBalance) + ' in your ledger' : '≈ ¥' + Math.abs(mainTotal * rate).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // 钱包近 14 天流水：全部交易按日期倒序（对齐原版 Activity 行）。
  const from = L.dayOffset(today(), -13);
  const rows = L.sort(state.transactions.filter(t => t.date >= from && t.date <= today())).slice(0, 6);
  const walletRows = rows.map(txn => {
    const flow = L.flowOf(txn), catView = transactionCategory(txn), label = catView.effectiveCategory || t('common.unclassified');
    const amount = (flow === 'income' ? txn.amount : Math.abs(txn.amount)) * (flow === 'expense' ? -1 : 1);
    return {
      when: cofferDate(txn), icon: categoryIconSpan(label, flow, categoryIconValue(label, flow, txn.category), categoryIcon(label, flow)), cat: categoryClass(txn), what: txn.merchant,
      sub: `${txn.account}${catView.status === 'deferred' ? ` · ${t('wallet.deferred')}` : ''}`,
      link: txn.account, amount: showCny ? inCny(amount) : fmt(amount) + ' ' + txn.currency,
      amtCls: flow === 'income' ? 'hz-amount--in' : '', id: txn.id,
    };
  });
  const units = [['usd', t('wallet.unit.usd')], ['cny', t('wallet.unit.cny')]].map(([id, label]) => `<button class="hz-seg__item${unit === id ? ' is-active' : ''}" role="radio" aria-checked="${unit === id}" style="min-height:32px;font-size:13px" data-wallet-unit="${id}">${label}</button>`).join('');
  body.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:16px">
      <button class="hz-wallet" type="button" data-wallet-detail="mine" style="border:0;font:inherit;text-align:left;cursor:pointer">
        <span class="hz-wallet__top"><span class="hz-wallet__label"><span class="hz-i hz-i--wallet" aria-hidden="true"></span>${t('wallet.mine')}</span><span class="hz-wallet__muted">${esc(t('wallet.mine.accounts', {n: visible.length}))}</span></span>
        <span><span class="hz-wallet__balance" style="display:block">${esc(mainDisplay)}</span><span class="hz-wallet__muted qz-amount">${esc(mainAlt)}</span></span>
        <span class="hz-wallet__tokens">${tokens.length ? tokens.map(tk => `<span class="hz-token"><span class="hz-token__dot">${esc(tk.c.slice(0, 1))}</span>${esc(money(tk.total, tk.c))} · ${tk.n}</span>`).join('') : `<span class="hz-wallet__muted">${t('wallet.mine.empty')}</span>`}</span>
      </button>
      <button class="hz-wallet hz-wallet--agent" type="button" disabled title="${esc(t('wallet.scout.title'))}" style="border:0;font:inherit;text-align:left;cursor:not-allowed;opacity:.6">
        <span class="hz-wallet__top"><span class="hz-wallet__label"><span class="hz-i hz-i--compass" aria-hidden="true"></span>${t('wallet.scout')}</span><span class="hz-wallet__muted">${t('wallet.scout.note')}</span></span>
        <span><span class="hz-wallet__balance" style="display:block">—</span><span class="hz-wallet__muted">${t('wallet.notconnected')}</span></span>
        <span class="hz-wallet__tokens"></span>
      </button>
      <button class="hz-wallet hz-wallet--community" type="button" disabled title="${esc(t('wallet.community.title'))}" style="border:0;font:inherit;text-align:left;cursor:not-allowed;opacity:.6">
        <span class="hz-wallet__top"><span class="hz-wallet__label"><span class="hz-i hz-i--heart-handshake" aria-hidden="true"></span>${t('wallet.community')}</span><span class="hz-wallet__muted">${t('wallet.community.note')}</span></span>
        <span><span class="hz-wallet__balance" style="display:block">—</span><span class="hz-wallet__muted">${t('wallet.notconnected')}</span></span>
        <span class="hz-wallet__tokens"></span>
      </button>
    </div>
    <div class="hz-pair">
      <section style="display:flex;flex-direction:column;gap:12px" aria-labelledby="walletActH">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <h2 class="title-sm" id="walletActH">${t('wallet.activity')}</h2>
          <div class="hz-seg" role="radiogroup" aria-label="${esc(t('wallet.activity.aria'))}" style="padding:3px">${units}</div>
        </div>
        <div class="hz-rows hz-hide-phone" role="table" aria-label="${esc(t('wallet.activity.table'))}" style="--cols:76px minmax(0,2fr) minmax(0,1fr) 140px;--cols-phone:minmax(0,1fr) auto">
          <div class="hz-rows__head" role="row"><span role="columnheader" class="hz-hide-phone">${t('wallet.activity.col.when')}</span><span role="columnheader">${t('wallet.activity.col.what')}</span><span role="columnheader" class="hz-hide-phone">${t('wallet.activity.col.link')}</span><span role="columnheader" class="is-num">${t('wallet.activity.col.amount')}</span></div>
          ${walletRows.length ? walletRows.map(r => `
          <button class="hz-rows__row" role="row" type="button" data-coffer-detail="${esc(r.id)}" style="border:0;font:inherit;background:inherit;color:inherit;text-align:left;width:100%">
            <span role="cell" class="hz-muted hz-hide-phone">${esc(r.when)}</span>
            <span role="cell" class="hz-rows__cell" style="display:flex;align-items:center;gap:10px"><span class="hz-cat hz-cat--sm ${r.cat}">${r.icon}</span><span style="display:flex;flex-direction:column;min-width:0"><span style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.what)}</span><span class="small hz-muted">${esc(r.sub)}</span></span></span>
            <span role="cell" class="hz-hide-phone"><span class="hz-scope hz-scope--private">${esc(r.link)}</span></span>
            <span role="cell" class="is-num"><span class="hz-amount ${r.amtCls}">${esc(r.amount)}</span></span>
          </button>`).join('') : `<div class="hz-empty" style="grid-column:1/-1">${t('wallet.activity.empty')}</div>`}
        </div>
        <div class="hz-card hz-card--flush hz-only-phone" style="padding:2px 16px"><div class="hz-txns">${walletRows.map(r => `<button class="hz-txn" type="button" data-coffer-detail="${esc(r.id)}"><span class="hz-cat ${r.cat}">${r.icon}</span><span class="hz-txn__main"><span class="hz-txn__title">${esc(r.what)}</span><span class="hz-txn__meta">${esc(r.when)}, ${esc(r.sub)}</span></span><span class="hz-txn__end"><span class="hz-amount ${r.amtCls}">${esc(r.amount)}</span></span></button>`).join('')}</div></div>
      </section>
      <div style="display:flex;flex-direction:column;gap:16px">
        <section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="walletSafeH">
          <div style="display:flex;justify-content:space-between;align-items:center"><h2 class="heading" id="walletSafeH">${t('wallet.safety')}</h2><button class="hz-textbtn" type="button" disabled title="${esc(t('nav.privacy.disabled'))}">${t('common.close') === '关闭' ? '更改' : 'Change'}</button></div>
          <span style="display:flex;justify-content:space-between;font:400 15px/22px var(--font-sans)"><span class="hz-muted">${T.lang() === 'en' ? 'Entries this month' : '本月账目'}</span><strong>${L.filter(state.transactions, { ...L.range('month') }, state.categories).length}</strong></span>
          <span style="display:flex;justify-content:space-between;font:400 15px/22px var(--font-sans)"><span class="hz-muted">${t('acct.title')}</span><strong>${visible.length}</strong></span>
          <span style="display:flex;justify-content:space-between;font:400 15px/22px var(--font-sans)"><span class="hz-muted">${T.lang() === 'en' ? 'Currencies' : '币种'}</span><strong>${[...byCurrency.keys()].join(', ') || '—'}</strong></span>
          <span style="display:flex;justify-content:space-between;font:400 15px/22px var(--font-sans)"><span class="hz-muted">${T.lang() === 'en' ? 'Last entry' : '最近一笔'}</span><strong>${state.transactions.length ? esc(L.sort(state.transactions)[0].date) : '—'}</strong></span>
        </section>
        <section class="hz-card hz-card--tint" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="walletHeldH">
          <h2 class="heading" id="walletHeldH">${T.lang() === 'en' ? 'How your money is held' : '资金如何保管'}</h2>
          <p class="small" style="color:var(--ink)">${t('wallet.safety.note')}</p>
          <span style="display:flex;gap:16px;flex-wrap:wrap"><button class="hz-textbtn" type="button" id="walletBackup">${T.lang() === 'en' ? 'Download full backup' : '下载完整备份'}</button></span>
        </section>
      </div>
    </div>`;
  const detail = body.querySelector('[data-wallet-detail]');
  if (detail) detail.addEventListener('click', () => switchView('accounts'));
  const backup = $('#walletBackup');
  if (backup) backup.addEventListener('click', downloadBackup);
}

// =========================================================
// Settings（Coffer 原版 Settings.dc.html 结构：Display and language 六项已接通）
// =========================================================
function renderSettings() {
  const body = $('#settingsBody');
  if (!body) return;
  // 原版 7 个 tab + Categories and rules（从侧栏迁入）：Display and language 当前激活；
  // Categories and rules 跳 categories 视图（本地已实现）；其余未接通置灰。
  const tabs = [
    [t('settings.tab.profile'), false], [t('settings.tab.display'), true], [t('settings.tab.notifications'), false],
    [t('settings.tab.security'), false], [t('settings.tab.family'), false], [t('settings.tab.plan'), false], [t('settings.tab.yourdata'), false],
  ].map(([label, active]) => active
    ? `<span class="hz-tab is-active" aria-current="page">${label}</span>`
    : `<span class="hz-tab" title="${esc(t('settings.tab.disabled', {label}))}" style="opacity:.45;cursor:not-allowed">${label}</span>`
  ).join('') + `<button class="hz-tab" type="button" data-view="categories">${t('settings.categoriesrules')}</button>`;
  const user = sessionAuth()?.currentUser?.();
  const userName = user?.name || user?.email || t('common.demo.user');
  // 日期三档与周起始三档的选项（value 与 settings 存储值一一对应）。
  const dateOptions = [['d','1 Nov 2026'],['i','2026-11-01'],['m','Nov 1, 2026']];
  const weekOptions = [['1', t('settings.weekstart.mon')],['0', t('settings.weekstart.sun')],['6', t('settings.weekstart.sat')]];
  const themeCard = ([value, label]) => `<button class="hz-choice hz-choice--compact${settings.theme===value?' is-selected':''}" type="button" role="radio" aria-checked="${settings.theme===value}" data-settings-theme="${value}" style="flex-direction:column;align-items:flex-start;gap:10px;padding:12px"><span style="display:flex;gap:4px;width:100%;height:40px;padding:6px;border-radius:10px;background:var(--ground);border:1px solid var(--line)"><span style="flex:1;border-radius:6px;background:var(--surface)"></span><span style="width:30%;border-radius:6px;background:var(--brand)"></span></span><span class="label">${label}</span></button>`;
  const textSizeSeg = ([value, label, size]) => `<button class="hz-seg__item${settings.textSize===value?' is-active':''}" type="button" role="radio" aria-checked="${settings.textSize===value}" style="font-size:${size}" data-settings-text-size="${value}">${label}</button>`;
  const textSizeChoices = [[['normal', t('settings.textsize.normal')], '14px'], [['large', t('settings.textsize.large')], '16px'], [['xl', t('settings.textsize.xl')], '18px']];
  const eyeOn = document.body?.classList.contains('qz-amounts-hidden');
  body.innerHTML = `
    <nav class="hz-tabs" aria-label="Settings">${tabs}</nav>
    <div class="hz-pair">
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
        <section class="hz-card" style="display:flex;flex-direction:column;gap:22px" aria-labelledby="settingsLookH">
          <h2 class="heading" id="settingsLookH">${t('settings.look')}</h2>
          <div class="hz-field" style="gap:10px"><span class="hz-label">How much to show</span>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:10px" role="radiogroup" aria-label="How much to show">
              <button class="hz-choice hz-choice--compact is-selected" type="button" disabled title="功能未实现"><span class="hz-choice__icon"><span class="hz-i hz-i--layout-grid" aria-hidden="true"></span></span><span class="hz-choice__body"><span class="hz-choice__title">Standard</span><span class="hz-choice__text">Books, groups, wallet and agent in one place.</span></span><span class="hz-choice__mark"></span></button>
              <button class="hz-choice hz-choice--compact" type="button" disabled title="功能未实现"><span class="hz-choice__icon"><span class="hz-i hz-i--a-large-small" aria-hidden="true"></span></span><span class="hz-choice__body"><span class="hz-choice__title">Simple view</span><span class="hz-choice__text">Bigger text and only what you use most.</span></span><span class="hz-choice__mark"></span></button>
            </div>
          </div>
          <div class="hz-field" style="gap:10px"><span class="hz-label">Text size</span>
            <div class="hz-seg hz-seg--block" role="radiogroup" aria-label="${t('settings.textsize')}">
              ${textSizeChoices.map(([[value, label], size]) => `<button class="hz-seg__item${settings.textSize===value?' is-active':''}" type="button" role="radio" aria-checked="${settings.textSize===value}" style="font-size:${size}" data-settings-text-size="${value}">${label}</button>`).join('')}
            </div>
          </div>
          <div class="hz-field" style="gap:10px"><span class="hz-label">${t('settings.colours')}</span>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px" role="radiogroup" aria-label="${t('settings.colours')}">
              ${THEME_CHOICES.map(([value, label]) => [value, T.lang() === 'en' ? label : ({light:'浅色',dark:'深色',contrast:'高对比',auto:'跟随设备'})[value]]).map(themeCard).join('')}
            </div>
          </div>
          <label class="hz-switchrow" style="border-top:1px solid var(--line)"><span class="hz-switchrow__text"><span class="label">${t('settings.motion')}</span><span class="small hz-muted">${t('settings.motion.note')}</span></span><input class="hz-switch" type="checkbox" data-settings-motion aria-checked="${settings.reduceMotion}"></label>
          <label class="hz-switchrow" style="border-top:1px solid var(--line)"><span class="hz-switchrow__text"><span class="label">${t('settings.amounts')}</span><span class="small hz-muted">${t('settings.amounts.note')}</span></span><input class="hz-switch" type="checkbox" data-settings-amounts aria-checked="${settings.hideAmounts}"></label>
        </section>
        <section class="hz-card" style="display:flex;flex-direction:column;gap:18px" aria-labelledby="settingsLangH">
          <h2 class="heading" id="settingsLangH">${t('settings.langmoney')}</h2>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:16px">
            <label class="hz-field"><span class="hz-label">${t('settings.language')}</span><select class="hz-select" id="settingsLanguageSelect" aria-label="${t('settings.language')}">${[['zh', t('settings.language.zh')],['en', t('settings.language.en')]].map(([v,n]) => `<option value="${v}"${settings.language===v?' selected':''}>${n}</option>`).join('')}</select><span class="hz-hint">${t('settings.language.hint')}</span></label>
            <label class="hz-field"><span class="hz-label">${t('settings.homecurrency')}</span><select class="hz-select" disabled title="${t('common.notconnected')}"><option selected>${T.lang() === 'en' ? 'Chinese yuan, ¥' : '人民币，¥'}</option><option>${T.lang() === 'en' ? 'Indonesian rupiah, IDR' : '印尼盾，IDR'}</option><option>${T.lang() === 'en' ? 'Japanese yen, JPY' : '日元，JPY'}</option><option>${T.lang() === 'en' ? 'Singapore dollar, SGD' : '新加坡元，SGD'}</option><option>${T.lang() === 'en' ? 'US dollar, $' : '美元，$'}</option></select><span class="hz-hint">${t('settings.homecurrency.hint')}</span></label>
            <label class="hz-field"><span class="hz-label">${t('settings.dates')}</span><select class="hz-select" id="settingsDateSelect" aria-label="${t('settings.dates')}">${dateOptions.map(([v,n]) => `<option value="${v}"${settings.dateFormat===v?' selected':''}>${n}</option>`).join('')}</select></label>
            <label class="hz-field"><span class="hz-label">${t('settings.weekstart')}</span><select class="hz-select" id="settingsWeekStartSelect" aria-label="${t('settings.weekstart')}">${weekOptions.map(([v,n]) => `<option value="${v}"${String(settings.weekStart)===v?' selected':''}>${n}</option>`).join('')}</select><span class="hz-hint">${t('settings.weekstart.hint')}</span></label>
          </div>
          <label class="hz-switchrow" style="border-top:1px solid var(--line)"><span class="hz-switchrow__text"><span class="label">${t('settings.foreigncur')}</span><span class="small hz-muted">${t('settings.foreigncur.note')}</span></span><input class="hz-switch" type="checkbox" disabled title="${t('common.notconnected')}"></label>
        </section>
      </div>
      <div style="position:sticky;top:24px;display:flex;flex-direction:column;gap:10px;align-self:start">
        <span class="small hz-muted">${t('settings.preview')}</span>
        <div class="hz-root" style="border-radius:var(--radius-xl);border:1px solid var(--line);background:var(--ground);padding:20px;box-shadow:var(--shadow-float);overflow:hidden">
          <div style="display:flex;flex-direction:column;gap:14px">
            <div style="display:flex;justify-content:space-between;align-items:center"><span class="title-sm">${esc(t('settings.preview.greeting', {name: userName}))}</span><span class="hz-avatar">${esc((userName.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2) || 'AL').toUpperCase())}</span></div>
            <div class="hz-card" style="display:flex;flex-direction:column;gap:6px"><span class="small hz-muted">${t('home.kpi.mymoney')}</span>${(() => {
              // 预览余额按币种分组合计（组内 L.sum；组间绝不加总/折算——与
              // pages/settings 外观预览同款约定，不虚构汇率）。
              const byCurrency = new Map();
              for (const account of L.balances(state.accounts, state.transactions, today())) {
                const cur = account.currency || 'CNY';
                if (!byCurrency.has(cur)) byCurrency.set(cur, []);
                byCurrency.get(cur).push(account.balance);
              }
              const rows = [...byCurrency.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([cur, values]) => `<span class="qz-amount" style="display:block;font:700 34px/40px var(--font-sans);font-variant-numeric:tabular-nums">${esc(money(L.sum(values), cur))}</span>`);
              return rows.length ? rows.join('') : '<span class="small hz-muted">—</span>';
            })()}</div>
            <div class="hz-card hz-card--flush" style="padding:2px 16px"><div class="hz-txns">
              <span class="hz-txn" style="min-height:58px;padding:10px 0"><span class="hz-cat hz-cat--sm"><span class="hz-i hz-i--utensils"></span></span><span class="hz-txn__main"><span class="hz-txn__title">${t('settings.preview.txn1')}</span><span class="hz-txn__meta">1 Nov 2026</span></span><span class="hz-txn__end"><span class="hz-amount">−JPY 1,200</span></span></span>
              <span class="hz-txn" style="min-height:58px;padding:10px 0"><span class="hz-cat hz-cat--sm hz-cat--agent"><span class="hz-i hz-i--zap"></span></span><span class="hz-txn__main"><span class="hz-txn__title">${t('settings.preview.txn2')}</span><span class="hz-txn__meta">1 Nov 2026</span></span><span class="hz-txn__end"><span class="hz-amount">−¥186.40</span></span></span>
            </div></div>
          </div>
        </div>
        <span class="small hz-muted">${t('settings.preview.note', {hidden: eyeOn ? t('settings.preview.note.hidden') : ''})}</span>
      </div>
    </div>`;
  // switch 控件：checked 由 settings 驱动，change 即保存并局部重渲染。
  const motionSwitch = body.querySelector('[data-settings-motion]');
  if (motionSwitch) motionSwitch.checked = settings.reduceMotion;
  const amountsSwitch = body.querySelector('[data-settings-amounts]');
  if (amountsSwitch) amountsSwitch.checked = settings.hideAmounts;
  const dateSelect = $('#settingsDateSelect');
  if (dateSelect) dateSelect.addEventListener('change', () => { saveSettingsPatch({ dateFormat: dateSelect.value }); renderSettings(); });
  const weekSelect = $('#settingsWeekStartSelect');
  if (weekSelect) weekSelect.addEventListener('change', () => { saveSettingsPatch({ weekStart: Number(weekSelect.value) }); renderSettings(); });
  const langSelect = $('#settingsLanguageSelect');
  if (langSelect) langSelect.addEventListener('change', () => {
    saveSettingsPatch({ language: langSelect.value });
    // 切语言：静态壳（data-i18n）+ 全部视图 + 顶栏标题一次性刷新。
    window.QingZhangI18n?.applyStaticText?.();
    configureLocalDevShell();
    render();
    renderSettings();
  });
}

// =========================================================
// 1. 总览
// =========================================================
function renderOverview() {
  const currency = $('#overviewCurrency')?.value || 'CNY';
  const r = L.range('month');
  const rows = L.filter(state.transactions, { ...r, currency }, state.categories);
  const s = L.summary(rows);
  const totalNet = L.sum(rows.filter(t => L.flowOf(t)==='income').map(t=>t.amount)) - L.sum(rows.filter(t=>L.flowOf(t)==='expense').map(t=>-t.amount));
  const groups = L.group(rows, 'category', 'expense', state.categories).slice(0, 6);
  const recent = L.sort(state.transactions).slice(0, 6);
  const trend = L.trend(L.filter(state.transactions, { currency }, state.categories), '', '', 'month').slice(-6);

  const body = $('#overviewBody');
  if (!body) return;
  body.innerHTML = `
    <div class="hz-kpis">
      ${renderKpi({ icon:'arrow-up-right', label:t('overview.kpi.expense'), value:money(s.expense, currency), foot:`${s.expenseCount} ${T.lang()==='en'?'entries':'笔'} · ${T.lang()==='en'?'incl. to check':'含待核对交易'}` })}
      ${renderKpi({ icon:'arrow-down-left', label:t('overview.kpi.income'), value:money(s.income, currency), valueCls:'hz-amount--in', foot:`${s.incomeCount} ${T.lang()==='en'?'entries of income':'笔收入'}`, footCls:'hz-amount--in' })}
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
        ${recent.length ? recent.map(txn => renderHzTxn(txn)).join('') : `<div class="qz-empty">${t('overview.recent.empty')}</div>`}
      </div>
    </section>
  `;
  if (state.demo && !$('#hzDemoNotice')) {
    body.insertAdjacentHTML('afterbegin', `<div class="hz-notice" id="hzDemoNotice" role="status"><span class="hz-i hz-i--info" aria-hidden="true"></span><span><strong>${t('overview.demo.notice')}</strong>${t('overview.demo.note')}</span><button class="hz-textbtn" type="button" id="clearDemoBtn" style="align-self:center">${t('overview.demo.clear')}</button></div>`);
  } else if (!state.demo) {
    $('#hzDemoNotice')?.remove();
  }
}

// =========================================================
// 2. 全部交易
// =========================================================
const filterFields = { search:'searchFilter', from:'fromFilter', to:'toFilter', flow:'flowFilter', status:'statusFilter', category:'categoryFilter', account:'accountFilter', tag:'tagFilter', min:'minFilter', max:'maxFilter', source:'sourceFilter', currency:'currencyFilter' };
function readFilters() {
  const f = {};
  for (const [k, id] of Object.entries(filterFields)) f[k] = $('#'+id)?.value ?? '';
  f.clauses = clone(clauses);
  f.logic = $('#filterLogic')?.value || 'and';
  return f;
}
function setFilters(f = {}) {
  buildAdvancedFilters();
  filters = clone(f);
  for (const [k, id] of Object.entries(filterFields)) { const el = $('#'+id); if (el) el.value = f[k] ?? (['search','from','to','min','max'].includes(k) ? '' : 'all'); }
  clauses = clone(f.clauses || []);
  const logic = $('#filterLogic'); if (logic) logic.value = f.logic || 'and';
  refreshFilterOptions();
  if (f.category) { const el = $('#categoryFilter'); if (el) el.value = f.category; }
  renderClauses();
  page = 1;
  selected.clear();
}
function filterProblem(f) {
  if (f.from && f.to && f.from > f.to) return t('filter.error.daterange');
  if ((f.min!=='' && Number(f.min)<0) || (f.max!=='' && Number(f.max)<0)) return t('filter.error.nonnegative');
  if (f.min!=='' && f.max!=='' && Number(f.min)>Number(f.max)) return t('filter.error.minmax');
  return '';
}
function filteredRows() {
  filters = readFilters();
  return filterProblem(filters) ? [] : L.sort(L.filter(state.transactions, filters, state.categories), $('#sortFilter')?.value || 'date-desc');
}
function refreshFilterOptions() {
  const cats = [...state.categories, ...state.transactions.filter(t => !state.categories.some(c => L.keyOf(c)===`${t.flow}|${t.category}`)).map(t => ({label:t.category, flow:t.flow}))];
  options($('#categoryFilter'), [...new Map(cats.map(c => [L.keyOf(c), {value:L.keyOf(c), label:`${flowNames[c.flow]} · ${c.label}`}])).values()], t('filter.allcategories'));
  options($('#sourceFilter'), [...new Set(state.transactions.map(t => t.source))], t('filter.allsources'));
  options($('#accountFilter'), [...new Set(state.accounts.map(a => a.name))], t('filter.allaccounts'));
  options($('#tagFilter'), [{value:'__untagged__', label:t('common.untagged')}, ...[...new Set([...state.tags, ...state.transactions.flatMap(t=>t.tags)])].map(t => ({value:t, label:t}))], t('filter.alltags'));
  options($('#currencyFilter'), allCurrencies(), t('filter.allcurrencies'));
  ['overviewCurrency'].forEach(id => options($('#'+id), allCurrencies()));
  ['analysisCurrency'].forEach(id => { const el = $('#'+id); if (el) options(el, allCurrencies()); });
}
// 高级筛选（details 折叠，内部 hz-field 网格惰性生成：首次打开才构建）。
function buildAdvancedFilters() {
  if (advancedFiltersBuilt) return;
  const details = $('#advancedFilters');
  if (!details) return;
  advancedFiltersBuilt = true;
  details.innerHTML = `
    <summary class="hz-textbtn" style="font-weight:600"><span class="hz-i hz-i--sliders-horizontal hz-i--sm" aria-hidden="true"></span>${esc(t('filter.advanced'))}<span class="small hz-muted">${esc(t('filter.advanced.note'))}</span></summary>
    <div class="qz-formgrid" style="margin-top:14px">
      <label class="qz-field"><span class="qz-label">${t('filter.from')}</span><input class="hz-input" type="date" id="fromFilter"></label>
      <label class="qz-field"><span class="qz-label">${t('filter.to')}</span><input class="hz-input" type="date" id="toFilter"></label>
      <label class="qz-field"><span class="qz-label">${t('filter.category')}</span><select class="hz-select" id="categoryFilter"></select></label>
      <label class="qz-field"><span class="qz-label">${t('filter.account')}</span><select class="hz-select" id="accountFilter"></select></label>
      <label class="qz-field"><span class="qz-label">${t('filter.tags')}</span><select class="hz-select" id="tagFilter"></select></label>
      <label class="qz-field"><span class="qz-label">${t('filter.source')}</span><select class="hz-select" id="sourceFilter"></select></label>
      <label class="qz-field"><span class="qz-label">${t('filter.currency')}</span><select class="hz-select" id="currencyFilter"></select></label>
      <label class="qz-field"><span class="qz-label">${t('filter.status')}</span><select class="hz-select" id="statusFilter"><option value="all">${t('filter.status.all')}</option><option value="confirmed">${t('filter.status.confirmed')}</option><option value="pending">${t('filter.status.pending')}</option></select></label>
      <label class="qz-field"><span class="qz-label">${t('filter.min')}</span><input class="hz-input" type="number" min="0" step="0.01" id="minFilter" placeholder="${T.lang()==='en'?'No limit':'不限'}"></label>
      <label class="qz-field"><span class="qz-label">${t('filter.max')}</span><input class="hz-input" type="number" min="0" step="0.01" id="maxFilter" placeholder="${T.lang()==='en'?'No limit':'不限'}"></label>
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
  for (const [k, id] of Object.entries(filterFields)) {
    const el = $('#'+id);
    if (!el) continue;
    el.addEventListener(['search','min','max','from','to'].includes(k)?'input':'change', () => {
      page = 1; selected.clear(); renderTransactions();
    });
  }
  $('#addClause')?.addEventListener('click', () => { clauses.push({field:'merchant', op:'contains', value:''}); renderClauses(); });
  $('#clauseList')?.addEventListener('change', e => {
    const d = e.target.dataset;
    if ('clauseField' in d) { const c = clauses[Number(d.clauseField)]; if (c) { c.field = e.target.value; c.op = c.field==='amount'?'gte':'contains'; renderClauses(); } }
    if ('clauseOp' in d) { const c = clauses[Number(d.clauseOp)]; if (c) c.op = e.target.value; }
    if ('clauseValue' in d) { const c = clauses[Number(d.clauseValue)]; if (c) c.value = e.target.value; }
    page = 1; renderTransactions();
  });
  $('#filterLogic')?.addEventListener('change', () => { page = 1; renderTransactions(); });
  $('#resetFilters')?.addEventListener('click', () => { setFilters({}); renderTransactions(); });
  $('#analyzeFiltered')?.addEventListener('click', () => {
    const f = readFilters();
    const problem = filterProblem(f);
    if (problem) { toast(problem); return; }
    analysisBase = { ...f };
    delete analysisBase.from; delete analysisBase.to; delete analysisBase.currency;
    const from = $('#insightsFrom'), to = $('#insightsTo');
    if (from) from.value = f.from;
    if (to) to.value = f.to;
    const cur = $('#insightsCurrency');
    if (cur && f.currency !== 'all') cur.value = f.currency;
    switchView('insights');
  });
  $('#exportFiltered')?.addEventListener('click', exportFilteredCsv);
  $('#backupBtn')?.addEventListener('click', () => askConfirm(t('tx.batchbackup.title'), t('tx.batchbackup.message', {txns: state.transactions.length, accounts: state.accounts.length}), downloadBackup));
}
function renderClauses() {
  const list = $('#clauseList');
  if (!list) return;
  list.innerHTML = clauses.map((c, i) => `<div class="qz-formgrid" style="grid-template-columns:minmax(140px,1fr) minmax(120px,auto) minmax(0,1.4fr) 44px;gap:8px;align-items:end">
    <label class="qz-field"><span class="qz-label">${t('filter.field')}</span><select class="hz-select" data-clause-field="${i}" aria-label="${esc(t('filter.clause.field.aria', {n: i+1}))}">${[['merchant',t('filter.field.merchant')],['note',t('filter.field.note')],['amount',t('filter.field.amount')],['category',t('filter.category')],['account',t('filter.field.account')],['tags',t('filter.field.tag')],['source',t('filter.source')]].map(([v,n]) => option(v,n,c.field)).join('')}</select></label>
    <label class="qz-field"><span class="qz-label">${t('filter.op')}</span><select class="hz-select" data-clause-op="${i}" aria-label="${esc(t('filter.clause.op.aria', {n: i+1}))}">${(c.field==='amount'?[['eq',t('filter.op.amount.eq')],['gte',t('filter.op.amount.gte')],['lte',t('filter.op.amount.lte')]]:[['contains',t('filter.op.contains')],['eq',t('filter.op.eq')],['not',t('filter.op.excludes')]]).map(([v,n]) => option(v,n,c.op)).join('')}</select></label>
    <label class="qz-field"><span class="qz-label">${t('filter.value')}</span><input class="hz-input" data-clause-value="${i}" aria-label="${esc(t('filter.clause.value.aria', {n: i+1}))}" value="${esc(c.value)}" ${c.field==='amount'?'type="number" min="0"':'type="text"'} placeholder="${esc(t('filter.value.placeholder'))}"></label>
    <button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-clause-remove="${i}" aria-label="${esc(t('filter.clause.remove.aria', {n: i+1}))}"><span class="hz-i hz-i--x" aria-hidden="true"></span></button>
  </div>`).join('');
}
function currencySummaryHtml(rows) {
  const currencies = [...new Set(rows.map(t => t.currency))];
  return currencies.map(c => {
    const s = L.summary(rows.filter(t => t.currency===c));
    return `<div class="hz-kpi"><span class="hz-kpi__label"><span class="hz-i hz-i--coins" aria-hidden="true"></span>${esc(c)} · ${s.count} ${T.lang()==='en'?'entries':'笔'}</span><span class="hz-kpi__value">${T.lang()==='en'?'Out':'支出'} ${money(s.expense, c)} · ${T.lang()==='en'?'In':'收入'} <span style="color:var(--inflow)">${money(s.income, c)}</span></span><span class="hz-kpi__foot">${t('overview.flow.net')} ${(s.net>=0?'+':MINUS)+money(Math.abs(s.net), c)}</span></div>`;
  }).join('') || `<div class="hz-kpi"><span class="hz-kpi__label">${t('filter.result')}</span><span class="hz-kpi__value">${t('filter.result.empty')}</span></div>`;
}
function transactionRowHtml(t) {
  const flow = L.flowOf(t);
  const amountCls = flow==='income' ? ' hz-amount--in' : '';
  const sign = flow==='income' ? '+' : flow==='transfer' ? '' : t.amount<0 ? MINUS : '+';
  const amountShown = flow==='transfer' ? Math.abs(t.amount) : Math.abs(t.amount);
  return `<tr>
    <td><input class="hz-check" type="checkbox" data-select="${esc(t.id)}" aria-label="${esc(T.t('filter.selectmerchant', {merchant: t.merchant}))}" ${selected.has(t.id)?'checked':''}></td>
    <td><button class="hz-textbtn" type="button" data-edit="${esc(t.id)}" style="font-weight:600">${esc(t.merchant)}</button><span class="small hz-muted" style="display:block">${esc(t.category)}${!t.confirmed?' · <span class="hz-status hz-status--pending"><span class="hz-i hz-i--circle-help" aria-hidden="true"></span>待核对</span>':''}</span></td>
    <td>${esc(t.date)}<span class="small hz-muted" style="display:block">${esc(clockOfFull(t.time))}</span></td>
    <td>${esc(t.account)}${flow==='transfer'?` → ${esc(t.targetAccountId&&t.targetAccountId===t.accountId?T.t('tx.transfer.internal'):t.targetAccount||T.t('common.unspecified'))}`:''}<span class="small hz-muted" style="display:block">${esc(t.source)}</span></td>
    <td>${t.tags.map(tag => `<span class="hz-chip" style="cursor:default;min-height:26px;font:500 13px/18px var(--font-sans)">${esc(tag)}</span>`).join(' ')||'—'}</td>
    <td class="is-num"><span class="hz-amount${amountCls}">${sign}${money(amountShown, t.currency)}</span><span class="small hz-muted" style="display:block">${flowNames[flow]} · ${esc(t.currency)}</span></td>
    <td><div style="display:flex;gap:4px;justify-content:flex-end">
      <button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-edit="${esc(t.id)}" aria-label="${esc(T.t('filter.selectmerchant.edit', {merchant: t.merchant}))}"><span class="hz-i hz-i--pencil" aria-hidden="true"></span></button>
      <button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-duplicate="${esc(t.id)}" aria-label="${esc(T.t('filter.selectmerchant.copy', {merchant: t.merchant}))}"><span class="hz-i hz-i--copy" aria-hidden="true"></span></button>
      <button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-delete="${esc(t.id)}" aria-label="${esc(T.t('filter.selectmerchant.delete', {merchant: t.merchant}))}"><span class="hz-i hz-i--trash-2" aria-hidden="true"></span></button>
    </div></td>
  </tr>`;
}
function cofferRows() {
  const q = activityFilters.search.trim().toLowerCase();
  const range = activityFilters.period === 'month' ? L.range('month') : activityFilters.period === '14days' ? L.range('30days') : {from:'',to:''};
  return L.sort(state.transactions.filter(t => {
    const flow = L.flowOf(t), view = transactionCategory(t);
    if (activityFilters.flow === 'income' && flow !== 'income') return false;
    if (activityFilters.flow === 'expense' && flow !== 'expense') return false;
    if (range.from && t.date < range.from) return false;
    if (range.to && t.date > range.to) return false;
    if (!q) return true;
    return [t.merchant,t.note,t.category,view.effectiveCategory,view.effectiveParent,t.account,String(Math.abs(t.amount))].join(' ').toLowerCase().includes(q);
  }));
}
function cofferSummary(rows) {
  const currencies = [...new Set(rows.filter(t => ['income','expense'].includes(L.flowOf(t))).map(t=>t.currency))];
  const byCurrency = currencies.map(c => {
    const own = rows.filter(t=>t.currency===c);
    return { c, income:L.sum(own.filter(t=>L.flowOf(t)==='income').map(t=>t.amount)), out:L.sum(own.filter(t=>L.flowOf(t)==='expense').map(t=>-t.amount)) };
  });
  const totals = key => byCurrency.map(x => (key==='out'?MINUS:'')+money(x[key],x.c)).join(' · ');
  // In/Out 合计金额加 qz-amount（金额隐藏时模糊；复用既有类，不新增样式）。
  return `<span class="small hz-muted">${esc(T.t('mm.entries', {n: rows.length}))}</span><span class="small">${T.t('mm.summary.in')} <strong class="qz-amount" style="color:var(--inflow)">${totals('income')||money(0,'CNY')}</strong></span><span class="small">${t('mm.summary.out')} <strong class="qz-amount">${totals('out')||money(0,'CNY')}</strong></span>`;
}
function cofferDate(t) {
  // 'Today' 逻辑保留（三档格式均显示 Today）；其余按 dateFormat 设置格式化：
  // d = 1 Nov 2026 / i = 2026-11-01 / m = Nov 1, 2026。
  if (t.date === today()) return T.lang() === 'en' ? 'Today' : '今天';
  const date = new Date(t.date+'T12:00:00');
  if (settings.dateFormat === 'i') return t.date;
  if (settings.dateFormat === 'm') return date.toLocaleDateString(localeOf(),{day:'numeric',month:'short',year:'numeric'});
  return date.toLocaleDateString(localeOf(),{day:'numeric',month:'short',year:'numeric'});
}
function cofferEntryHtml(t, phone=false) {
  const flow = L.flowOf(t), sign = flow==='income'?'+':flow==='transfer'?'':t.amount<0?MINUS:'';
  const view = transactionCategory(t), label = view.effectiveCategory;
  const hint = categoryHint(view);
  const amount = `${sign}${money(Math.abs(t.amount),t.currency)}`;
  const selected = activitySelected.has(t.id);
  const common = `data-entry-id="${esc(t.id)}" ${selected||highlightedEntryId===t.id?'data-highlighted="true"':''}`;
  // 分类图标：用户自定义优先（effectiveCategory 命中，其次交易原始 label）。
  const icon = categoryIconSpan(label, flow, categoryIconValue(label, flow, t.category), categoryIcon(label, flow));
  if (phone) return `<button class="hz-txn" type="button" data-coffer-detail="${esc(t.id)}" ${common}><span class="hz-cat ${categoryClass(t)}">${icon}</span><span class="hz-txn__main"><span class="hz-txn__title">${esc(t.merchant)}</span><span class="hz-txn__meta">${esc(cofferDate(t))}, ${esc(label)}${view.status === 'deferred' ? ` · ${T.t('mm.entry.deferred')}` : ''}</span></span><span class="hz-txn__end"><span class="hz-amount ${flow==='income'?'hz-amount--in':''}">${amount}</span></span></button>`;
  return `<div class="hz-rows__row${selected||highlightedEntryId===t.id?' is-selected':''}" role="row" ${common}>
    <span role="cell"><input class="hz-check" type="checkbox" data-coffer-select="${esc(t.id)}" aria-label="${esc(T.t('mm.selectmerchant', {merchant: t.merchant}))}" ${selected?'checked':''}></span>
    <span role="cell" class="hz-muted" style="white-space:nowrap">${esc(cofferDate(t))}</span>
    <button role="cell" type="button" data-coffer-detail="${esc(t.id)}" class="hz-rows__cell qz-coffer-entry"><span class="hz-cat hz-cat--sm ${categoryClass(t)}">${icon}</span><span class="qz-coffer-entry-text"><strong>${esc(t.merchant)}</strong><span class="small hz-muted">${esc(t.note||t.source)}</span></span></button>
    <span role="cell" class="hz-rows__cell" title="${esc(hint || view.reason)}">${esc(label)}${hint?`<span class="small hz-muted" style="display:block">${esc(hint)}</span>`:''}</span><span role="cell" class="hz-rows__cell hz-muted">${esc(t.account)}</span>
    <span role="cell"><span class="hz-scope hz-scope--private"><span class="hz-i hz-i--lock hz-i--sm" aria-hidden="true"></span>${T.t('mm.onlyyou')}</span></span>
    <span role="cell" class="is-num"><span class="hz-amount ${flow==='income'?'hz-amount--in':''}">${amount}</span></span></div>`;
}
function renderCofferActivity() {
  const body = $('#transactionsBody'); if (!body) return;
  const rows = cofferRows();
  body.innerHTML = `
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      <label class="hz-search" style="flex:1;min-width:min(260px,100%);max-width:420px"><span class="hz-i hz-i--search" aria-hidden="true"></span><input id="cofferSearch" placeholder="${esc(t('mm.search'))}" value="${esc(activityFilters.search)}" aria-label="${esc(t('mm.search.aria'))}"></label>
      <div style="display:flex;gap:6px;flex-wrap:wrap" role="radiogroup" aria-label="${esc(t('mm.show.aria'))}">${[['all', t('common.all2')],['income', t('mm.chip.in')],['expense', t('mm.chip.out')]].map(([v,n])=>`<button class="hz-chip${activityFilters.flow===v?' is-active':''}" type="button" role="radio" aria-checked="${activityFilters.flow===v}" data-coffer-flow="${v}">${n}</button>`).join('')}</div>
      <select class="hz-select" id="cofferPeriod" style="width:auto;min-height:40px;margin-left:auto" aria-label="${esc(t('mm.period'))}"><option value="all">${t('mm.period.all')}</option><option value="14days">${t('mm.period.14days')}</option><option value="month">${t('mm.period.month')}</option></select>
    </div>
    <div style="display:flex;gap:24px;flex-wrap:wrap;align-items:baseline" aria-live="polite">${cofferSummary(rows)}</div>
    ${activitySelected.size?`<div class="hz-pop-in" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px 10px 18px;border-radius:var(--radius-md);background:var(--brand);color:var(--on-brand)" role="region" aria-label="${esc(t('mm.selected.aria'))}"><span class="label" style="margin-right:auto">${esc(t('mm.selected', {n: activitySelected.size}))}</span><button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" id="cofferDelete">${t('common.delete')}</button><button class="hz-btn hz-btn--sm hz-btn--ghost" type="button" id="cofferClearSelection" style="color:var(--on-brand)">${t('tx.batch.clear')}</button></div>`:''}
    <div class="hz-rows hz-hide-phone" role="table" aria-label="${esc(t('mm.entries', {n: rows.length}))}" style="--cols:28px 64px minmax(0,2.4fr) minmax(0,1.1fr) minmax(0,1.1fr) minmax(0,1.1fr) 132px"><div class="hz-rows__head" role="row"><span role="columnheader"><span class="hz-visually-hidden">${t('mm.col.select')}</span></span><span role="columnheader">${t('mm.col.date')}</span><span role="columnheader">${t('mm.col.entry')}</span><span role="columnheader">${t('mm.col.category')}</span><span role="columnheader">${t('mm.col.account')}</span><span role="columnheader">${t('mm.col.who')}</span><span role="columnheader" class="is-num">${t('mm.col.amount')}</span></div>${rows.map(row=>cofferEntryHtml(row)).join('')}</div>
    <div class="hz-card hz-card--flush hz-only-phone" style="padding:2px 16px"><div class="hz-txns">${rows.map(row=>cofferEntryHtml(row,true)).join('')}</div></div>
    ${!rows.length?`<div class="hz-empty"><span class="hz-i hz-i--search hz-i--xl" aria-hidden="true" style="color:var(--tide)"></span><span class="hz-empty__title">${esc(t('mm.empty.title', {query: activityFilters.search}))}</span><span class="hz-empty__text">${t('mm.empty.text')}</span><button class="hz-btn hz-btn--secondary" type="button" id="cofferReset">${t('mm.empty.reset')}</button></div>`:''}`;
  $('#cofferPeriod').value = activityFilters.period;
}
// 新增流水默认币种（Settings 外观 tab 的 settings.currency）：只有用户显式
// 保存过白名单内的币种偏好才跟随（qzcoffer-settings 里真实存在 currency 键；
// store.saveSettingsPatch 对「自动/跟随首账户」态不写该键，主题/语言等无关
// patch 不会伪造显式偏好）；无显式偏好的旧用户保持旧行为（首个未归档账户
// 的币种），不报错。白名单含设计稿 Settings.dc.html 的 SGD。
function preferredEntryCurrency() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (raw && ['CNY','USD','EUR','HKD','JPY','IDR','GBP','SGD'].includes(raw.currency)) return raw.currency;
  } catch { /* 坏 JSON / 存储不可用：按无显式偏好处理 */ }
  return null;
}
function openCofferEntry(id=null) {
  if (!serverLedgerMode() || cofferSaving) return;
  cofferReturnFocus = document.activeElement;
  const t = id ? state.transactions.find(x=>x.id===id) : null;
  cofferSavedId = '';
  // 新建草稿：显式币种偏好 → 默认该币种，并优先匹配该币种的未归档账户
  // （无同币种账户则不预选账户，币种保持偏好）；无显式偏好 → 旧行为
  // （首个未归档账户及其币种）。手动选择账户时账户币种优先（既有
  // cofferAccount change 逻辑，不在此覆盖）。
  const visibleAccounts = state.accounts.filter(a=>!a.hidden);
  const preferredCurrency = t ? null : preferredEntryCurrency();
  const defaultAccount = preferredCurrency ? (visibleAccounts.find(a=>a.currency===preferredCurrency) || null) : (visibleAccounts[0] || null);
  // transfer/balance 编辑：保留原始 flow 装入草稿（金额卡显示绝对值），分类与类型在保存时原样保留。
  cofferDraft = t ? { flow:['transfer','balance'].includes(t.flow)?t.flow:(t.flow==='income'?'income':'expense'), raw:String(Math.abs(t.amount)), currency:t.currency, category:t.category, accountId:L.originalEntryAccount(t,state.accounts)?.id||t.accountId, targetAccountId:L.originalEntryAccount(t,state.accounts,true)?.id||t.targetAccountId, date:t.date, clock:clockOfFull(t.time), merchant:t.merchant===T.t('mm.unnamed')?'':t.merchant, tags:t.tags.join(', '), note:t.note, id:t.id }
    : { flow:'expense', raw:'', currency:preferredCurrency||defaultAccount?.currency||'CNY', category:'', accountId:defaultAccount?.id||'', date:today(), clock:new Date().toTimeString().slice(0,8), merchant:'', tags:'', note:'', id:null };
  cofferFlow = true;
  errorAt('#cofferError', '');
  setHidden($('#cofferEntryFlow'), false);
  setHidden($('#ledgerApp'), true);
  document.body.style.overflow = '';
  renderCofferEntry();
}
function closeCofferEntry() {
  if (cofferSaving) return;
  cofferFlow = false; cofferSavedId = '';
  setHidden($('#cofferEntryFlow'), true);
  setHidden($('#ledgerApp'), false);
  cofferReturnFocus?.focus?.();
}
function cofferCurrencies() { return [...new Set([...allCurrencies(),'USD','EUR','HKD','JPY','IDR','GBP','SGD'])].sort(); }
function renderCofferEntry({ revealCategory = true } = {}) {
  const d = cofferDraft, C = window.QingZhangCofferLocal;
  const currencies = cofferCurrencies();
  // transfer/balance 编辑：类型只读、分类只展示，其余字段照常可编辑；金额与类型在保存时原样保留。
  const locked = !['income','expense'].includes(d.flow);
  const previous=d.id ? state.transactions.find(row=>row.id===d.id) : null;
  const sources=L.editableEntryAccounts(previous,state.accounts);
  const targets=d.flow==='transfer'?L.editableEntryAccounts(previous,state.accounts,true):[];
  const amountSign = d.flow==='income'?'+':d.flow==='expense'?MINUS:'';
  $('#cofferFlowFields').innerHTML = `
    <button class="hz-textbtn" type="button" id="fullEntry" ${cofferSaving||cofferSavedId?'disabled':''}>转账、余额调整、确认状态与模板</button>
    ${locked?`<div class="hz-seg hz-seg--block" role="group" aria-label="${t('entry.kind')}"><button class="hz-seg__item is-active" type="button" disabled aria-disabled="true">${esc(t('mm.kind.transfer.readonly', {flow: flowNames[d.flow]||d.flow}))}</button></div>`
      :`<div class="hz-seg hz-seg--block" role="radiogroup" aria-label="${t('entry.kind')}">${[['expense', t('mm.chip.out'), 'arrow-up-right'],['income', t('mm.chip.in'), 'arrow-down-left']].map(([v,n,i])=>`<button class="hz-seg__item${d.flow===v?' is-active':''}" type="button" role="radio" aria-checked="${d.flow===v}" data-coffer-kind="${v}"><span class="hz-i hz-i--${i} hz-i--sm" aria-hidden="true"></span>${n}</button>`).join('')}</div>`}
    <div class="hz-card" style="display:flex;flex-direction:column;align-items:center;gap:6px;padding:22px" aria-live="polite"><span class="small hz-muted">${esc(d.flow==='income'?t('mm.amount.received'):d.flow==='expense'?t('mm.amount.spent'):t('mm.amount.transfer', {flow: flowNames[d.flow]||d.flow}))}</span><div class="hz-amountfield"><span class="hz-amountfield__cur">${esc(d.currency)}</span><span class="hz-amountfield__value" style="color:${d.flow==='income'?'var(--inflow)':'var(--ink)'}">${amountSign}${esc(C.displayAmount(d.raw))}</span></div><span class="small hz-muted" id="cofferAmountHint">${d.raw?t('mm.amount.hasvalue'):t('mm.amount.empty')}</span></div>
    <input class="hz-visually-hidden" id="cofferAmountInput" aria-label="${t('detail.amount')}" inputmode="decimal" value="${esc(d.raw)}">
    ${locked?`<div class="hz-field" style="gap:10px"><span class="hz-label">${t('entry.categorylabel')}</span><div style="display:flex;gap:8px;flex-wrap:wrap" aria-label="${t('entry.categorylabel')}"><span class="hz-chip is-active" style="min-height:42px">${esc(d.category||t('entry.nocat'))}</span></div></div>`
      :`<div class="hz-field" style="gap:10px"><span class="hz-label">${t('entry.categorylabel')}</span><div style="display:flex;gap:8px;flex-wrap:wrap" role="radiogroup" aria-label="${t('entry.categorylabel')}">${categoriesFor(d.flow).map(c=>`<button class="hz-chip${d.category===c.label?' is-active':''}" type="button" role="radio" aria-checked="${d.category===c.label}" data-coffer-category="${esc(c.label)}" style="min-height:42px">${categoryIconSpan(c.label, c.flow, typeof c.icon === 'string' && c.icon ? c.icon : categoryIconValue(c.label, c.flow), categoryIcon(c.label, c.flow))}${esc(c.label)}</button>`).join('')}</div></div>`}
    <div class="qz-coffer-pair"><label class="hz-field"><span class="hz-label">${d.flow==='transfer'?t('mm.form.from'):t('entry.accountlabel')}</span><select class="hz-select" id="cofferAccount"><option value="">${t('mm.form.unspecified')}</option>${sources.map(a=>option(a.id,`${a.name} · ${a.currency}`,d.accountId)).join('')}</select></label>${d.flow==='transfer'?`<label class="hz-field"><span class="hz-label">${t('entry.targetaccount')}</span><select class="hz-select" id="cofferTargetAccount">${option('','—',d.targetAccountId)}${targets.map(a=>option(a.id,`${a.name} · ${a.currency}`,d.targetAccountId)).join('')}</select></label>`:''}<label class="hz-field"><span class="hz-label">${t('mm.form.currency')}</span><select class="hz-select" id="cofferCurrency">${currencies.map(c=>option(c,c,d.currency)).join('')}</select></label><label class="hz-field"><span class="hz-label">${t('entry.datelabel')}</span><input class="hz-input" id="cofferDate" type="date" value="${esc(d.date)}" required></label><label class="hz-field"><span class="hz-label">${t('entry.clocklabel')}</span><input class="hz-input" id="cofferClock" type="time" step="1" value="${esc(d.clock)}" required></label></div>
    <label class="hz-field"><span class="hz-label">${t('mm.merchant')}</span><input class="hz-input" id="cofferMerchant" maxlength="100" placeholder="${esc(t('mm.merchant.placeholder'))}" value="${esc(d.merchant)}"></label>
    <label class="hz-field"><span class="hz-label">${t('mm.tags.label')}</span><input class="hz-input" id="cofferTags" maxlength="200" placeholder="${esc(t('mm.tags.placeholder'))}" value="${esc(d.tags)}"></label>
    <label class="hz-field"><span class="hz-label">${t('mm.form.note')}</span><textarea class="hz-input hz-textarea" id="cofferNote" rows="2" maxlength="2000">${esc(d.note)}</textarea></label>
    ${d.id ? `<button class="hz-btn hz-btn--danger" type="button" id="cofferDeleteEntry" ${cofferSavedId?'hidden':''} ${cofferSaving?'disabled':''}>${t('msg.deletetxns')}</button>` : ''}`;
  $('#cofferKeypad').innerHTML = ['1','2','3','4','5','6','7','8','9','.','0','del'].map(k=>`<button class="hz-key" type="button" data-coffer-key="${k}" aria-label="${k==='del'?esc(t('mm.keypad.del')):k==='.'?esc(t('mm.keypad.dot')):k}" ${k==='.'&&C.amountDigits(d.currency)===0?'disabled':''}>${k==='del'?'⌫':k}</button>`).join('');
  updateCofferSaveButton();
  setHidden($('#cofferSaved'), !cofferSavedId);
  if (cofferSavedId) $('#cofferSavedText').textContent = t('mm.form.savedas', {sign: amountSign, amount: money(Number(d.raw),d.currency), category: d.category});
  const selected = $('#cofferFlowFields [data-coffer-category][aria-checked="true"]');
  if (revealCategory && selected && categoriesFor(d.flow).some(c => c.label===d.category)) selected.scrollIntoView({ block:'nearest', inline:'nearest' });
}
function updateCofferAmount(raw) {
  if (cofferSaving) return;
  cofferDraft.raw = raw;
  const input = $('#cofferAmountInput');
  if (input.value !== raw) input.value = raw;
  const sign = cofferDraft.flow === 'income' ? '+' : cofferDraft.flow === 'expense' ? MINUS : '';
  const C = window.QingZhangCofferLocal;
  $('#cofferFlowFields .hz-amountfield__value').textContent = sign + C.displayAmount(raw);
  $('#cofferAmountHint').textContent = t(raw ? 'mm.amount.hasvalue' : 'mm.amount.empty');
  $('#cofferSave').disabled = Boolean(C.validateAmount(raw, cofferDraft.currency));
  markCofferChanged();
}
function updateCofferSaveButton() {
  const save = $('#cofferSave');
  save.setAttribute('aria-busy', String(cofferSaving));
  save.disabled = cofferSaving || Boolean(cofferSavedId) || Boolean(window.QingZhangCofferLocal.validateAmount(cofferDraft.raw, cofferDraft.currency));
  save.textContent = t(cofferSaving ? 'mm.form.saving' : cofferSavedId ? 'entry.saved' : cofferDraft.id ? 'mm.form.savechanges' : 'entry.save');
}
function markCofferChanged() {
  if (!cofferSavedId) return;
  cofferSavedId = '';
  setHidden($('#cofferSaved'), true);
  setHidden($('#cofferDeleteEntry'), false);
  $('#fullEntry').disabled = false;
  updateCofferSaveButton();
}
function onCofferFieldInput() {
  readCofferFields();
  markCofferChanged();
}
function onCofferFieldChange(target) {
  if (target.id !== 'cofferAccount' && target.id !== 'cofferCurrency') return;
  onCofferFieldInput();
  if (target.id === 'cofferAccount') {
    const account = state.accounts.find(a => a.id === cofferDraft.accountId);
    if (account) cofferDraft.currency = account.currency;
  }
  renderCofferEntry();
}
function readCofferFields() {
  const d = cofferDraft;
  for (const [id,key] of [['cofferAccount','accountId'],['cofferTargetAccount','targetAccountId'],['cofferCurrency','currency'],['cofferDate','date'],['cofferClock','clock'],['cofferMerchant','merchant'],['cofferTags','tags'],['cofferNote','note']]) if ($('#'+id)) d[key] = $('#'+id).value;
}
function showCofferError(message) {
  errorAt('#cofferError', message);
  $('#cofferError').scrollIntoView({ block: 'nearest' });
}
async function saveCofferEntry() {
  if (!serverLedgerMode() || cofferSaving || cofferSavedId) return;
  readCofferFields();
  const d = cofferDraft, C = window.QingZhangCofferLocal;
  const previous = d.id ? state.transactions.find(t=>t.id===d.id) : null;
  const locked = Boolean(previous) && !['income','expense'].includes(previous.flow);
  let problem = C.validateAmount(d.raw,d.currency);
  if (!validDate(d.date)) problem ||= t('entry.validation.date');
  if (!/^\d{2}:\d{2}(?::\d{2})?$/.test(d.clock)) problem ||= t('entry.validation.clock');
  // transfer/balance 编辑跳过分类必选校验：类型与分类原样保留，不做选择。
  if (!['transfer','balance'].includes(d.flow) && !categoriesFor(d.flow,true).some(c=>c.label===d.category) && !(previous?.flow===d.flow&&previous.category===d.category)) problem ||= t('entry.validation.category');
  const account = state.accounts.find(a=>a.id===d.accountId);
  const target=state.accounts.find(a=>a.id===d.targetAccountId);
  const role=previous?.statementLine?.role;
  if (previous && ['purchase','refund','creditAdjustment','installmentPrincipal','repayment'].includes(role) &&
      (previous.flow!==d.flow || previous.currency!==d.currency || cents(Math.abs(previous.amount))!==cents(Number(d.raw)) || previous.accountId!==d.accountId || (previous.flow==='transfer' && previous.targetAccountId!==d.targetAccountId))) problem ||= '请保留原始信用卡账单的金额和账户。';
  if (previous && d.accountId && !L.editableEntryAccounts(previous,state.accounts).includes(account)) problem ||= t('entry.validation.currency');
  if (previous?.flow==='transfer' && !L.editableEntryAccounts(previous,state.accounts,true).includes(target)) problem ||= t('entry.validation.transfer');
  if (previous?.flow==='transfer' && account && account.id===target?.id && !previous.holdingProduct && role!=='installmentPrincipal' && previous.accountId!==previous.targetAccountId) problem ||= t('entry.validation.transfer');
  if (role==='installmentPrincipal' && account?.id!==target?.id) problem ||= t('entry.validation.transfer');
  if (account && account.currency!==d.currency) problem ||= t('entry.validation.currency');
  // locked 转账对齐 saveEntry 的 (!account || !target) 校验：源/转入账户必须都存在，否则会写出单边转账（源侧扣款丢失、目标侧虚增）。
  if (locked && previous.flow==='transfer' && (!account || !target)) problem ||= t('entry.validation.transfer');
  if (problem) { showCofferError(problem); return; }
  errorAt('#cofferError','');
  cofferSaving = true; renderCofferEntry({ revealCategory: false });
  const before = clone(state), beforeRevision = serverRevision;
  try {
    // transfer/balance 编辑：金额按原交易符号语义写回（探针确认 L.normalize 符号透传），flow/target*/category 完整保留。
    const n = Number(d.raw), t = L.normalize({ ...previous, id:d.id||uid(), date:d.date, time:`${d.date} ${d.clock.length===5?d.clock+':00':d.clock}`, merchant:d.merchant.trim(), amount: locked || previous?.flow===d.flow ? (previous.amount<0?-n:n) : (d.flow==='income'?n:-n), flow: locked ? previous.flow : d.flow, currency:d.currency, category: locked ? previous.category : d.category, ...(locked && previous.flow==='transfer'?{targetAccountId:target.id,targetAccount:target.name,targetCurrency:target.currency}:{}), accountId:account?.id||'', account:account?.name||'未指定', tags:d.tags.split(/[,，]/).map(x=>x.trim()).filter(Boolean), note:d.note, source:previous ? previous.source ?? '' : '手动', confidence:previous?.confidence??1, confirmed:previous?.confirmed??true, reason:previous?.reason||'手动记录 / 编辑' });
    // 第六轮（状态所有权）：变换在 pending 深拷贝上执行，成功才换闭包 state
    // ——闭包不再原地改权威（旧写法 state.transactions.push/替换直接污染与
    // store 共享的别名；失败回滚 state=before 只换闭包引用，撤不回已污染的
    // store 面）。
    const pending = clone(state);
    if (pending.demo) prepareRealDataOn(pending);
    if (previous) { const at = pending.transactions.findIndex(item => item === previous || item.id === previous.id); if (at >= 0) pending.transactions[at] = t; else pending.transactions.push(t); }
    else pending.transactions.push(t);
    pending.tags = [...new Set([...pending.tags, ...t.tags])]; ensureAccountsOn(pending);
    pending.savedAt = Math.max(Date.now(), Number(pending.savedAt || 0) + 1);
    // 预算提醒写钩子（与 actions-legacy commitLedgerAction 同一语义）：本闭包
    // 保存漏斗自带 pending 快照——提醒开启时在 POST 前用 pending 上的最新交
    // 易重算提醒快照并入（changed 才动 payload，no-op 保持 no-op）；失败不
    // 阻断保存。见 window.QingZhangHzAppLegacyActionsSyncBudgetAlerts 定义。
    if (typeof window.QingZhangHzAppLegacyActionsSyncBudgetAlerts === 'function') {
      try { window.QingZhangHzAppLegacyActionsSyncBudgetAlerts(pending); } catch (e) { /* 提醒同步失败不阻断保存 */ }
    }
    if (window.QingZhangHzAppPages?.saveLedgerChange) {
      try { await saveSnapshot(pending, { inlineError: true }); }
      catch (error) {
        cofferSaving = false;
        renderCofferEntry({ revealCategory: false });
        showCofferError(error.message);
        return;
      }
      d.id = t.id;
      hideStorageWarning(); cofferSavedId = t.id; cofferSaving = false;
      refreshClassifier(); renderCofferEntry({ revealCategory: false });
      $('#cofferSaved').scrollIntoView({ block: 'nearest' });
      return;
    }
    localStorage.setItem(`${KEY}:unsynced`, JSON.stringify({ format: 'qingzhang-backup', ...pending }));
    const revision = await C.saveWithRevision({ snapshot: pending, revision: serverRevision, authHeaders });
    // 成功：闭包 state 与 store 镜像同步换到**同一份新快照**（经
    // prepareCommittedClone 保证与 store 侧同一引用——见下方定义）。
    const committed = prepareCommittedClone(pending);
    state = committed;
    serverRevision = revision;
    // 服务端已确认该版本：清除未同步草稿；云端模式不再写整本明文镜像
    // （localdev 的本地镜像保留，供离线/开发路径读取）。
    if (syncMode === 'cloud' && !localDevMode) { try { localStorage.removeItem(KEY); } catch (e) { /* 清除失败不阻断 */ } }
    else localStorage.setItem(KEY, JSON.stringify(committed));
    localStorage.removeItem(`${KEY}:unsynced`);
    d.id = t.id;
    hideStorageWarning(); cofferSavedId = t.id; cofferSaving = false;
    refreshClassifier(); renderCofferEntry({ revealCategory: false });
    $('#cofferSaved').scrollIntoView({ block: 'nearest' });
    // 模块壳（浏览器）保存后同步回调：闭包 state/revision 回写 store 并
    // 重渲染当前页（评审第 2 轮 R1/R2）。第六轮：BridgeAfterSave 经共同
    // 提交门（迟到/同 revision 防护 + store 侧深拷贝隔离）。
    if (typeof window !== 'undefined' && typeof window.QingZhangHzAppLegacyActionsBridgeAfterSave === 'function') {
      try { window.QingZhangHzAppLegacyActionsBridgeAfterSave(committed, revision); } catch (e) { /* 回写失败不回滚已保存数据 */ }
    }
  } catch (error) {
    state = before; serverRevision = beforeRevision; cofferSaving = false;
    renderCofferEntry({ revealCategory: false });
    showCofferError(t('mm.savefailed', {message: error.message || t('mm.savefailed.fallback')}));
  }
}
async function seeCofferEntry() {
  if (!cofferSavedId) return;
  highlightedEntryId = cofferSavedId;
  closeCofferEntry();
  activityFilters = {search:'',flow:'all',period:'all'}; activitySelected.clear();
  const controller = window.QingZhangHzAppRouter?.controller;
  if (controller) {
    const local = controller.pageFor('transactions')?.local;
    if (local) {
      local.activityFilters = { ...activityFilters };
      local.activitySelected.clear();
    }
    controller.switchView('transactions');
    focusHighlightedEntry();
    return;
  }
  switchView('transactions');
}
async function deleteCofferSelection() {
  if (!activitySelected.size) return;
  const before = clone(state), beforeRevision = serverRevision;
  try {
    // 第六轮（状态所有权）：变换在 pending 深拷贝上执行，成功才换闭包 state。
    const pending = clone(state);
    pending.transactions = pending.transactions.filter(t=>!activitySelected.has(t.id));
    pending.savedAt = Math.max(Date.now(),Number(pending.savedAt||0)+1);
    // 预算提醒写钩子（同 saveCofferEntry：POST 前重算提醒快照，changed 才动
    // payload；失败不阻断删除保存）。
    if (typeof window.QingZhangHzAppLegacyActionsSyncBudgetAlerts === 'function') {
      try { window.QingZhangHzAppLegacyActionsSyncBudgetAlerts(pending); } catch (e) { /* 提醒同步失败不阻断保存 */ }
    }
    if (window.QingZhangHzAppPages?.saveLedgerChange) {
      try { await saveSnapshot(pending); }
      catch (error) { showStorageWarning(error.message); return; }
      activitySelected.clear();
      window.QingZhangHzAppRouter.controller.pageFor('transactions')?.local?.activitySelected?.clear();
      window.QingZhangHzAppRouter.controller.renderCurrent();
      toast('Selected entries deleted');
      return;
    }
    const revision = await window.QingZhangCofferLocal.saveWithRevision({snapshot:pending,revision:serverRevision,authHeaders});
    const committed = prepareCommittedClone(pending);
    state = committed;
    serverRevision = revision;
    // 云端模式：服务端已确认，不再写整本明文镜像（旧镜像一并清除）。
    if (syncMode === 'cloud' && !localDevMode) { try { localStorage.removeItem(KEY); } catch (e) { /* 清除失败不阻断 */ } }
    else localStorage.setItem(KEY,JSON.stringify(committed));
    activitySelected.clear(); renderCofferActivity(); toast('Selected entries deleted');
    // 模块壳（浏览器）删除后同步回调（评审第 2 轮 R2/R3 + 第六轮共同门）。
    if (typeof window !== 'undefined' && typeof window.QingZhangHzAppLegacyActionsBridgeAfterDelete === 'function') {
      try { window.QingZhangHzAppLegacyActionsBridgeAfterDelete(committed, revision); } catch (e) { /* 回写失败不回滚已删除数据 */ }
    }
  } catch (error) { state=before; serverRevision=beforeRevision; showStorageWarning(error.message); }
}
// ---------- 交易详情层（原版 TxnDetail.dc.html，只读） ----------
// 行点击入口：Activity/Wallet 的 data-coffer-detail 与 Home Recent activity 的 data-edit（localdev 下经 handleAction 改道）。
// 只读约束：详情层不渲染任何可编辑控件（select/textarea/未禁用 input），不直接改 state；编辑统一走 data-detail-edit → openCofferEntry。
function openCofferDetail(id = null) {
  const t = id ? state.transactions.find(x => x.id === id) : null;
  if (!t) return;
  if (view !== 'detail') detailReturnView = view;
  detailEntryId = t.id;
  switchView('detail');
}
function detailBack() {
  detailEntryId = '';
  // 返回记住真实来处视图：详情层可从任意视图的行进入（Home/Wallet/总览/收支分析等），
  // 未知或非法来处才回落 transactions。
  const known = ['home','overview','transactions','review','insights','categories','accounts','organizations','wallet','settings','inbox'];
  switchView(known.includes(detailReturnView) ? detailReturnView : 'transactions');
}
// 详情 hz-li 行（原版 :37-40：hz-li__sub 为字段名、hz-li__title 为值；首行 border-top:0）。
function detailRow(sub, titleHtml, { right = '', first = false, title = '' } = {}) {
  return `<div class="hz-li"${first ? ' style="border-top:0"' : ''}><span class="hz-li__main"${title ? ` title="${esc(title)}"` : ''}><span class="hz-li__sub">${esc(sub)}</span><span class="hz-li__title">${titleHtml}</span></span>${right}</div>`;
}
// 本地无数据支撑的原版字段（Split/Receipt/共享/History）：保留结构用「—」占位并 title 注明，不硬编码演示数据。
const DETAIL_NOT_CONNECTED = () => t('common.notconnected.detail');
function renderDetail() {
  const body = $('#detailBody'); if (!body) return;
  const entry = state.transactions.find(x => x.id === detailEntryId);
  if (!entry) {
    body.innerHTML = `<button class="hz-back" type="button" data-detail-back="1"><span class="hz-i hz-i--arrow-left" aria-hidden="true"></span>${esc(t('detail.back'))}</button><div class="hz-empty"><span class="hz-i hz-i--search hz-i--xl" aria-hidden="true" style="color:var(--tide)"></span><span class="hz-empty__title">${T.lang()==='en'?'Entry not found':'记录不存在'}</span><span class="hz-empty__text">${t('mm.entry.notfound')}</span></div>`;
    return;
  }
  const flow = L.flowOf(entry), catView = transactionCategory(entry), label = catView.effectiveCategory || t('common.unclassified');
  const hint = categoryHint(catView);
  // 分类图标：用户自定义优先（effectiveCategory 命中，其次交易原始 label）。
  const icon = categoryIconSpan(label, flow, categoryIconValue(label, flow, entry.category), categoryIcon(label, flow));
  const sign = flow === 'income' ? '+' : flow === 'transfer' ? '' : entry.amount < 0 ? MINUS : '';
  const amount = `${sign}${money(Math.abs(entry.amount), entry.currency)}`;
  const clockText = clockOf(entry.time);
  const isTransfer = flow === 'transfer';
  // 还款语义：导入暂存行有 role='repayment'，本地保存的还款以分类「信用卡还款」为准；付款银行 = 转出账户。
  const isRepayment = isTransfer && (entry.role === 'repayment' || entry.statementLine?.role === 'repayment' || entry.businessType === 'repayment');
  const account = state.accounts.find(a => a.id === entry.accountId);
  const cardMask = account?.cardNumber ? ` ••${L.maskedCardNumber(account.cardNumber).slice(-4)}` : '';
  const imported = entry.source && entry.source !== '手动';
  const targetName = entry.targetAccount || '';
  const targetAmountText = money(entry.targetAmount ?? Math.abs(entry.amount), entry.targetCurrency || entry.currency);
  // 返回按钮文案随真实来处视图（与 detailBack 的回落口径一致：未知来处显示 Activity）。
  const BACK_LABELS = { home: t('home.title'), wallet: t('wallet.title'), overview: t('nav.overview'), insights: t('nav.insights'), review: t('home.needsyou'), transactions: t('mm.tabs.activity') };
  const backLabel = BACK_LABELS[detailReturnView] || t('mm.tabs.activity');
  // 原版头右列是汇率注（JPY 8,400 at 20.70 to the yuan）；本地不存汇率，用真实来源/原因替代，缺失时「—」。
  const sourceReason = [entry.source, entry.reason].filter(Boolean).join(' · ') || '—';
  const rows = [];
  rows.push(detailRow(t('entry.categorylabel'), `${esc(label)}${hint ? `<span class="small hz-muted" style="display:block">${esc(hint)}</span>` : ''}`,
    { first: true, right: !entry.confirmed ? `<span class="hz-status hz-status--pending"><span class="hz-i hz-i--circle-help" aria-hidden="true"></span>${t('status.pending')}</span>` : '' }));
  rows.push(detailRow(T.lang()==='en'?'Paid with':'支付账户', `${esc(entry.account)}${esc(cardMask)}`, {
    right: isRepayment
      ? `<span class="hz-status hz-status--ok"><span class="hz-i hz-i--link" aria-hidden="true"></span>${esc(t('detail.repayment', {account: entry.account}))}</span>`
      : imported ? `<span class="hz-status hz-status--ok"><span class="hz-i hz-i--link" aria-hidden="true"></span>${T.lang()==='en'?'From your bank':'来自账单导入'}</span>`
      : `<span class="small hz-muted">${t('detail.manual')}</span>`,
  }));
  if (isTransfer) {
    // 转账双方（Paid with=转出账户 → To 转入账户 + Amount in 转入金额）；无 target 数据时按规则「—」+title，不硬编码。
    if (targetName) {
      rows.push(detailRow(t('detail.to'), esc(targetName), { right: `<span class="figure" title="${esc(t('detail.amountin.of', {currency: entry.targetCurrency || entry.currency}))}">${esc(targetAmountText)}</span>` }));
      rows.push(detailRow(t('detail.amountin'), esc(targetAmountText)));
    } else {
      rows.push(detailRow(t('detail.to'), '—', { title: t('detail.to.missing') }));
      rows.push(detailRow(t('detail.amountin'), '—', { title: t('detail.amountin.missing') }));
    }
  }
  rows.push(detailRow(T.lang()==='en'?'Shop':'商户', esc(entry.merchant), { right: `<span class="small hz-muted">${imported ? t('mm.entry.source.imported') : t('detail.shop.manual')}</span>` }));
  rows.push(detailRow(t('detail.note'), entry.note ? esc(entry.note) : '—', { title: entry.note ? '' : t('detail.note.empty') }));
  rows.push(detailRow(t('detail.tags'), entry.tags?.length ? entry.tags.map(tag => `<span class="hz-chip" style="min-height:32px">${esc(tag)}</span>`).join(' ') : '—', { title: entry.tags?.length ? '' : t('common.untagged') }));
  rows.push(detailRow(T.lang()==='en'?'Source':'来源', entry.source ? esc(entry.source) : '—', { right: `<span class="small hz-muted">${entry.reason ? esc(entry.reason) : '—'}</span>`, title: entry.source ? '' : (T.lang()==='en'?'Source not recorded':'来源未记录') }));
  body.innerHTML = `
    <button class="hz-back" type="button" data-detail-back="1"><span class="hz-i hz-i--arrow-left" aria-hidden="true"></span>${esc(backLabel)}</button>
    <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap">
      <span class="hz-cat hz-cat--lg ${categoryClass(entry)}">${icon}</span>
      <div style="flex:1;min-width:220px;display:flex;flex-direction:column;gap:4px">
        <h1 class="headline">${esc(entry.merchant)}</h1>
        <span class="hz-muted" title="${esc(t('detail.when.title'))}">${esc(clockText ? t('detail.when', {date: cofferDate(entry), time: clockText, account: entry.account}) : `${cofferDate(entry)}, ${entry.account}`)}</span>
      </div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">
        <span class="hz-amount" style="font-family:var(--font-display);font-size:44px;line-height:48px;font-weight:400">${esc(amount)}</span>
        <span class="small hz-muted">${esc(sourceReason)}</span>
      </div>
    </div>
    <div class="hz-pair">
      <div style="display:flex;flex-direction:column;gap:16px">
        <section class="hz-list" aria-label="${T.lang()==='en'?'Details':'详情'}">${rows.join('')}</section>
        <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="detailSplitH">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap"><h2 class="heading" id="detailSplitH">${t('detail.split')}</h2><button class="hz-textbtn" type="button" disabled title="${esc(t('detail.yourshare.notconnected', {reason: DETAIL_NOT_CONNECTED()}))}">${T.lang()==='en'?'Change the split':'调整拆分'}</button></div>
          <div class="hz-split"><div class="small hz-muted" style="padding:12px 0" title="${esc(t('detail.split.notconnected', {reason: DETAIL_NOT_CONNECTED()}))}">—</div></div>
          <div class="hz-split__total"><span>${t('detail.yourshare')}</span><span title="${esc(t('detail.yourshare.notconnected', {reason: DETAIL_NOT_CONNECTED()}))}">—</span></div>
        </section>
        <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="detailReceiptH">
          <h2 class="heading" id="detailReceiptH">${T.lang()==='en'?'Receipt':'票据'}</h2>
          <div style="display:grid;grid-template-columns:120px minmax(0,1fr);gap:16px;align-items:start">
            <div style="aspect-ratio:3/4;border-radius:var(--radius-md);background:repeating-linear-gradient(180deg,var(--surface) 0 14px,var(--surface-sunken) 14px 16px);border:1px solid var(--line);display:grid;place-items:center"><span class="hz-i hz-i--receipt-text hz-i--xl" aria-hidden="true" style="color:var(--ink-muted)"></span></div>
            <div style="display:flex;flex-direction:column;gap:8px">
              <span class="label" title="${esc(t('detail.receipt.store', {reason: DETAIL_NOT_CONNECTED()}))}">—</span>
              <span class="small hz-muted" title="${esc(t('detail.receipt.confidence', {reason: DETAIL_NOT_CONNECTED()}))}">${t('detail.receipt.ocr')}</span>
              <span class="hz-conf" title="${esc(t('detail.receipt.confidence', {reason: DETAIL_NOT_CONNECTED()}))}"><span class="hz-conf__bars"><i></i><i></i><i></i></span>—</span>
            </div>
          </div>
        </section>
      </div>
      <div style="display:flex;flex-direction:column;gap:16px">
        <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="detailSeeH">
          <h2 class="heading" id="detailSeeH">${T.lang()==='en'?'Who can see this':'谁可以看到'}</h2>
          <span class="hz-scope hz-scope--shared" style="align-self:flex-start" title="${esc(t('detail.notconnected.groupshare', {reason: DETAIL_NOT_CONNECTED()}))}">—</span>
          <p class="small hz-muted">${t('detail.privacy')}</p>
          <label class="hz-switchrow" style="min-height:44px" title="${esc(t('detail.sharereceipt.notconnected', {reason: DETAIL_NOT_CONNECTED()}))}"><span class="small" style="color:var(--ink)">${T.lang()==='en'?'Share the receipt photo too':'同时共享票据照片'}</span><input class="hz-switch" type="checkbox" disabled title="${esc(t('detail.notconnected.groupshare', {reason: DETAIL_NOT_CONNECTED()}))}"></label>
        </section>
        <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="detailHistH">
          <h2 class="heading" id="detailHistH">${T.lang()==='en'?'History':'操作历史'}</h2>
          <div class="hz-timeline">
            <div class="hz-timeline__item"><span class="hz-timeline__dot"><span class="hz-i hz-i--eye" aria-hidden="true"></span></span><span><span class="label" style="display:block" title="${esc(t('detail.notconnected.audit', {reason: DETAIL_NOT_CONNECTED()}))}">—</span><span class="small hz-muted" title="${esc(t('detail.notconnected.audit', {reason: DETAIL_NOT_CONNECTED()}))}">${t('detail.history.empty')}</span></span></div>
          </div>
        </section>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="hz-btn" type="button" data-detail-edit="${esc(entry.id)}"><span class="hz-i hz-i--pencil" aria-hidden="true"></span>${t('common.edit')}</button>
          <button class="hz-btn hz-btn--secondary" type="button" disabled title="${esc(t('detail.hide.disabled'))}"><span class="hz-i hz-i--eye-off" aria-hidden="true"></span>${t('detail.hide')}</button>
          <button class="hz-btn hz-btn--danger" type="button" disabled title="${esc(t('detail.delete.disabled'))}"><span class="hz-i hz-i--trash-2" aria-hidden="true"></span>${t('common.delete')}</button>
        </div>
      </div>
    </div>`;
}
function renderTransactions() {
  if (serverLedgerMode()) { renderCofferActivity(); return; }
  renderLegacyTransactions();
}
function renderLegacyTransactions() {
  buildAdvancedFilters();
  const searchInput = $('#searchFilter');
  const rows = filteredRows();
  const problem = filterProblem(filters);
  errorAt('#filterError', problem);
  selected = new Set([...selected].filter(id => rows.some(t => t.id===id)));
  const pages = Math.max(1, Math.ceil(rows.length/40));
  page = Math.min(page, pages);
  const visible = rows.slice((page-1)*40, page*40);
  const body = $('#transactionsBody');
  if (!body) return;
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

  body.innerHTML = `
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      <label class="hz-search" style="flex:1;min-width:min(260px,100%);max-width:420px"><span class="hz-i hz-i--search" aria-hidden="true"></span><input placeholder="${esc(t('tx.search'))}" id="searchFilter" value="${esc(filters.search||'')}" aria-label="${esc(t('tx.search.aria'))}"></label>
      <div style="display:flex;gap:6px;flex-wrap:wrap" role="radiogroup" aria-label="${t('flow.mixed')}">
        ${[['all',t('tx.chips.all')],['expense',t('tx.chips.expense')],['income',t('tx.chips.income')],['transfer',t('tx.chips.transfer')],['balance',t('tx.chips.balance')]].map(([v,n]) => `<button class="hz-chip${(filters.flow||'all')===v?' is-active':''}" type="button" role="radio" aria-checked="${(filters.flow||'all')===v}" data-flow-chip="${v}">${n}</button>`).join('')}
      </div>
      <div class="hz-seg" role="radiogroup" aria-label="${t('tx.mode.aria')}" style="margin-left:auto">
        <button class="hz-seg__item${ledgerMode==='list'?' is-active':''}" type="button" role="radio" aria-checked="${ledgerMode==='list'}" data-ledger-mode="list"><span class="hz-i hz-i--list hz-i--sm" aria-hidden="true"></span>${t('tx.mode.list')}</button>
        <button class="hz-seg__item${ledgerMode==='calendar'?' is-active':''}" type="button" role="radio" aria-checked="${ledgerMode==='calendar'}" data-ledger-mode="calendar"><span class="hz-i hz-i--calendar hz-i--sm" aria-hidden="true"></span>${t('tx.mode.calendar')}</button>
      </div>
    </div>
    <details class="hz-card" id="advancedFilters" style="padding:14px 18px"></details>
    <p class="qz-formerror" id="filterError" role="alert" hidden></p>
    <div class="hz-kpis">${currencySummaryHtml(rows)}</div>
    ${selected.size ? `<div class="hz-pop-in" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px 10px 18px;border-radius:var(--radius-md);background:var(--brand);color:var(--on-brand)" role="region" aria-label="${t('tx.selected.aria')}">
      <span class="label" style="margin-right:auto">${esc(t('tx.selected', {n: selected.size}))}</span>
      <button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" id="batchConfirm"><span class="hz-i hz-i--check hz-i--sm" aria-hidden="true"></span>${t('tx.batch.confirm')}</button>
      <button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" id="batchCategory">${t('tx.batch.category')}</button>
      <button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" id="batchTags">${t('tx.batch.tags')}</button>
      <button class="hz-btn hz-btn--sm hz-btn--on-deep" type="button" id="batchDelete"><span class="hz-i hz-i--trash-2 hz-i--sm" aria-hidden="true"></span>${t('tx.batch.delete')}</button>
      <button class="hz-btn hz-btn--sm hz-btn--ghost" type="button" id="batchClear" style="color:var(--on-brand)">${t('tx.batch.clear')}</button>
    </div>` : ''}
    ${ledgerMode==='list' ? `
    <div class="hz-tablewrap">
      <table class="hz-table" style="--cols">
        <thead><tr><th><span class="hz-visually-hidden">${t('tx.col.select')}</span></th><th>${t('tx.col.txncat')}</th><th>${t('tx.col.date')}</th><th>${t('tx.col.account')}</th><th>${t('tx.col.tags')}</th><th class="is-num">${t('tx.col.amount')}</th><th><span class="hz-visually-hidden">${t('tx.col.actions')}</span></th></tr></thead>
        <tbody>${visible.map(transactionRowHtml).join('') || `<tr><td colspan="7" style="text-align:center;padding:32px 16px;color:var(--ink-muted)">${t('tx.empty')}</td></tr>`}</tbody>
      </table>
    </div>
    <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:space-between">
      <span class="small hz-muted" id="pageInfo">${esc(t('tx.pageinfo', {total: rows.length, page, pages}))}</span>
      <div style="display:flex;gap:8px;align-items:center">
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="prevPage" ${page<=1?'disabled':''}><span class="hz-i hz-i--chevron-left hz-i--sm" aria-hidden="true"></span>${t('tx.prev')}</button>
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="nextPage" ${page>=pages?'disabled':''}>${t('tx.next')}<span class="hz-i hz-i--chevron-right hz-i--sm" aria-hidden="true"></span></button>
      </div>
    </div>` : renderCalendarHtml(rows)}
    <section class="hz-card hz-card--flush" style="padding:2px 20px" aria-labelledby="txBatches">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 2px 4px"><h2 class="heading" id="txBatches">${t('tx.batches')}</h2><span class="small hz-muted">${t('tx.batches.note')}</span></div>
      ${batchesHtml}
    </section>
  `;
  // 重新绑定搜索与类型 chips（每次渲染重建 DOM）。
  const search = $('#searchFilter');
  if (search && searchInput !== search) {
    search.addEventListener('input', () => { page = 1; selected.clear(); renderTransactions(); });
  } else if (search) {
    // 已存在的输入框：仅更新值，不重复绑定。
    if (document.activeElement !== search) search.value = filters.search || '';
    if (!search.dataset.bound) { search.dataset.bound = '1'; search.addEventListener('input', () => { page = 1; selected.clear(); renderTransactions(); }); }
  }
}
// 日历视图（动态构建 7 列 hz-card 网格，语义对齐原 renderCalendar）。
function renderCalendarHtml(rows) {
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
      ${items.length?`<small>${items.length} ${T.lang()==='en'?'entries':'笔'}</small>`:''}
    </button>`;
  }).join('');
  return `<section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="calH">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
      <h2 class="heading" id="calH">${T.lang()==='en'?`${y} / ${m}`:`${y} 年 ${m} 月`}</h2>
      <div style="display:flex;gap:8px;align-items:center">
        <button class="hz-btn hz-btn--secondary hz-btn--icon hz-btn--sm" type="button" id="prevCalendar" aria-label="${t('review.month.prev')}"><span class="hz-i hz-i--chevron-left" aria-hidden="true"></span></button>
        <input class="hz-input" type="month" id="calendarMonth" value="${esc(key)}" aria-label="${t('review.month.select')}" style="min-height:36px;width:auto">
        <button class="hz-btn hz-btn--secondary hz-btn--icon hz-btn--sm" type="button" id="nextCalendar" aria-label="${t('review.month.next')}"><span class="hz-i hz-i--chevron-right" aria-hidden="true"></span></button>
      </div>
    </div>
    <div class="qz-cal-grid">
      ${(T.lang()==='en'?['Mon','Tue','Wed','Thu','Fri','Sat','Sun']:['一','二','三','四','五','六','日']).map(d => `<span class="qz-cal-head">${d}</span>`).join('')}
      ${'<span class="qz-cal-cell qz-cal-cell--empty"></span>'.repeat(offset)}
      ${cells}
    </div>
  </section>`;
}

// =========================================================
// 2.5 Inbox 待办中心（原版 Inbox.dc.html）：三源真实待办聚合
// =========================================================
// 三源口径（全部读本地真实状态，不造假数据）：
// ① 新登记且仍待核对的交易。
// ② 导入批次仅汇总本批次写入的待办。
//    这些条目已全部包含在 ① 里，徽标总数不重复计 ②（批次行只是 ① 的按批次分组视图）。
// ③ 还款待核对：只有导入会话进行中才有值（importDraft.preview.creditPlan），口径与 renderImportPreview 的
//    unresolvedRepayments 一致：未链接的跨来源还款候选 + missingRepaymentSources（缺付款银行账户）。
//    没有进行中的导入时如实为 0；批次确认/撤销会清空会话，这里不会残留。
// 徽标/leadText 总数 N = ①条数 + ③条数（②的条目与 ① 重叠，不重复计）。
function inboxSources() {
  const pending = L.sort(state.transactions.filter(L.isInboxPending));
  const pendingBatchById = new Map(pending.map(t => [t.id, t.importBatchId]));
  const batches = (Array.isArray(state.importBatches) ? state.importBatches : [])
    .filter(b => b && typeof b.id === 'string' && b.id && !b.undoneAt && Array.isArray(b.transactionIds))
    .map(b => ({ batch: b, count: b.transactionIds.filter(id => pendingBatchById.get(id) === b.id).length }))
    .filter(row => row.count > 0);
  const credit = importDraft.preview?.creditPlan || {};
  const repayments = (credit.candidates || []).filter(c => !importDraft.repaymentLinks.has(c.entry.id));
  const missingSources = (credit.missingRepaymentSources || []).map(id => ({ id, entry: importDraft.items.find(t => t.id === id) }));
  const total = pending.length + repayments.length + missingSources.length;
  return { pending, batches, repayments, missingSources, total };
}
function updateInboxBadge() {
  const el = $('#navInboxCount');
  if (el) el.textContent = String(inboxSources().total + (groupMode.inviteCount || 0) + orgInviteCount());
}
// 组织邀请数：Inbox 的 club chip 与徽标把组织待处理邀请计入（拉取失败时为 0）。
function orgInviteCount() { return Array.isArray(orgMode.orgCount) ? 0 : (orgMode.inviteCount || 0); }
function renderInbox() {
  const body = $('#inboxBody');
  if (!body) return;
  const { pending, batches, repayments, missingSources, total } = inboxSources();
  // leadText（原版 :94）：有未办项时 N things need you，否则 You are all caught up.
  const lead = $('#inboxLead');
  if (lead) lead.textContent = total ? (total === 1 ? t('inbox.lead.one') : t('inbox.lead.n', {n: total})) : t('inbox.lead.done');
  // 筛选 chips（原版 :25/:90）：计数>0 才渲染 hz-chip__count；Scout 无本地数据源置灰；
  // people=组邀请数、club=组织邀请数，有数据时接通（点击跳 Together / 组织视图处理）。
  const chipDefs = [['all', t('inbox.chip.all')], ['needs', t('inbox.chip.needs')], ['scout', t('inbox.chip.scout')], ['people', t('inbox.chip.people')], ['club', t('inbox.chip.club')], ['coffer', t('inbox.chip.coffer')]];
  const chipLive = { people: groupMode.inviteCount || 0, club: orgInviteCount() };
  const chipDisabled = { scout: t('chart.notconnected.scout') };
  const chipsHtml = chipDefs.map(([id, label]) => {
    const disabledTitle = chipDisabled[id];
    const live = chipLive[id] || 0;
    const active = !disabledTitle && inboxFilter === id;
    // Needs you / Coffer 的计数：本地全部待办都是 Coffer（账本）域的 needs 项，两个档同为 total。
    const n = disabledTitle ? 0 : live || (id === 'people' || id === 'club' ? 0 : total);
    return `<button class="hz-chip${active ? ' is-active' : ''}" type="button" role="radio" aria-checked="${active ? 'true' : 'false'}"${disabledTitle ? ` disabled title="${disabledTitle}"` : ` data-inbox-filter="${id}"`}>${label}${n > 0 ? `<span class="hz-chip__count">${n}</span>` : ''}</button>`;
  }).join('');
  const timePart = s => { const m = /(\d{1,2}:\d{2})/.exec(String(s || '')); return m ? ` ${m[1]}` : ''; };
  const whenOf = t => `${esc(t.date)}${timePart(t.time)}`;
  // Needs you 区行结构（原版 :32-39）：hz-avatar + hz-li__main(title/sub/when) + 右侧动作；行内容按来源注入。
  // icon 参数可以是完整装饰性标记（分类图标，含用户自选）或既有固定图标 slug。
  const rowShell = (icon, title, sub, whenText, action) => {
    const iconHtml = typeof icon === 'string' && icon.startsWith('<') ? icon : `<span class="hz-i hz-i--${icon}" aria-hidden="true" style="width:55%;height:55%"></span>`;
    return `
    <div class="hz-li" style="align-items:flex-start;flex-wrap:wrap">
      <span class="hz-avatar">${iconHtml}</span>
      <span class="hz-li__main" style="min-width:220px"><span class="hz-li__title">${title}</span><span class="hz-li__sub">${sub}</span><span class="small hz-muted">${whenText}</span></span>
      <span style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-left:auto">${action}</span>
    </div>`;
  };
  const emptyCard = text => `<div class="hz-card hz-card--flush" style="overflow:hidden"><p class="small hz-muted" style="margin:0;padding:14px 20px">${text}</p></div>`;
  const sectionHtml = (hid, label, count, inner) => `
    <section style="display:flex;flex-direction:column;gap:10px" aria-labelledby="${hid}">
      <div style="display:flex;align-items:center;gap:10px"><h2 class="title-sm" id="${hid}">${label}</h2><span class="hz-count hz-count--quiet">${count}</span></div>
      ${inner}
    </section>`;
  // ① 待核对交易：动作跳既有 review 视图（确认分类只在 review 逐条做，不在这里批量确认）。
  const pendingSlice = pending.slice(0, 5);
  const pendingInner = pending.length
    ? `<div class="hz-card hz-card--flush" style="overflow:hidden">${pendingSlice.map(txn => rowShell(
        categoryIconSpan(txn.category, L.flowOf(txn), categoryIconValue(txn.category, L.flowOf(txn)), categoryIcon(txn.category, L.flowOf(txn))),
        esc(txn.merchant),
        `${esc(txn.category)} · ${esc(txn.account)} · ${L.flowOf(txn) === 'income' ? '+' : MINUS}${money(Math.abs(txn.amount), txn.currency)}`,
        whenOf(txn),
        `<button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-inbox-review="1">${t('inbox.action.review')}</button>`
      )).join('')}</div>${pending.length > 5 ? `<p class="small hz-muted" style="margin:0">${esc(t('review.confirmcount', {n: pending.length}))}</p>` : ''}`
    : emptyCard(t('review.empty'));
  // ② 导入批次未核对：新批次在前（与 renderTransactions 的批次列表同序）；动作同样跳 review 视图核对条目。
  const batchRows = batches.slice().reverse();
  const batchesInner = batchRows.length
    ? `<div class="hz-card hz-card--flush" style="overflow:hidden">${batchRows.slice(0, 5).map(({ batch, count }) => {
        const ts = Date.parse(batch.importedAt);
        return rowShell(
          'file-spreadsheet',
          esc(batch.label || t('inbox.batch.label')),
          esc(t('inbox.batch.sub', {total: batch.transactionIds?.length || 0, count})),
          Number.isFinite(ts) ? esc(new Date(ts).toLocaleString(localeOf())) : t('inbox.batch.date.unknown'),
          `<button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-inbox-review="1">${t('inbox.action.review')}</button>`
        );
      }).join('')}</div>${batchRows.length > 5 ? `<p class="small hz-muted" style="margin:0">${esc(t('review.batch.pendingcount', {n: batchRows.length}))}</p>` : ''}`
    : emptyCard(t('review.batch.empty'));
  // ③ 还款待核对：动作回到进行中的导入核对（openModal 不 reset，会话草稿原样保留）；无会话时显示空态说明。
  const repaymentRows = [...repayments.map(c => ({ kind: 'link', entry: c.entry })), ...missingSources.map(m => ({ kind: 'source', entry: m.entry, id: m.id }))];
  const repayInner = repaymentRows.length
    ? `<div class="hz-card hz-card--flush" style="overflow:hidden">${repaymentRows.slice(0, 5).map(row => row.kind === 'link'
        ? rowShell('credit-card', esc(row.entry.merchant), esc(t('inbox.repay.link', {amount: money(Math.abs(row.entry.amount), row.entry.currency)})), whenOf(row.entry), `<button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-inbox-import="1">${t('inbox.action.backimport')}</button>`)
        : rowShell('credit-card', esc(row.entry?.merchant || row.id), t('inbox.repay.source'), row.entry ? whenOf(row.entry) : '—', `<button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-inbox-import="1">${t('inbox.action.backimport')}</button>`)
      ).join('')}</div>${repaymentRows.length > 5 ? `<p class="small hz-muted" style="margin:0">${esc(t('review.repayment.pendingcount', {n: repaymentRows.length}))}</p>` : ''}`
    : emptyCard(t('review.repayment.empty'));
  // 空态（原版 :59-61）：三源全空时只渲染 Nothing here，不再渲染各分区。
  body.innerHTML = `
    <div style="display:flex;gap:6px;flex-wrap:wrap" role="radiogroup" aria-label="${esc(t('inbox.chip.show.aria'))}">${chipsHtml}</div>
    ${total ? `${sectionHtml('inboxPendingH', t('inbox.section.pending'), pending.length, pendingInner)}
    ${sectionHtml('inboxBatchesH', t('inbox.section.batches'), batches.length, batchesInner)}
    ${sectionHtml('inboxRepayH', t('inbox.section.repay'), repayments.length + missingSources.length, repayInner)}`
      : `<div class="hz-empty hz-pop-in"><span class="hz-cat hz-cat--lg hz-cat--in"><span class="hz-i hz-i--check-check" aria-hidden="true"></span></span><span class="hz-empty__title">${t('inbox.empty.title')}</span><span class="hz-empty__text">${t('inbox.empty.text')}</span></div>`}`;
}

// =========================================================
// 3. 待核对分类
// =========================================================
function renderReview() {
  const rows = L.sort(state.transactions.filter(reviewFromInbox ? L.isInboxPending : t => !t.confirmed));
  const count = $('#reviewPageCount');
  if (count) count.textContent = rows.length ? t('review.pendingcount', {n: rows.length}) : t('review.nocount');
  const body = $('#reviewBody');
  if (!body) return;
  if (!rows.length) {
    body.innerHTML = `<div class="hz-empty"><span class="hz-i hz-i--circle-check hz-i--xl" aria-hidden="true" style="color:var(--inflow)"></span><span class="hz-empty__title">${t('review.done')}</span><span class="hz-empty__text">${t('review.done.note')}</span></div>`;
    return;
  }
  body.innerHTML = rows.map(txn => {
    const canLearn = ['expense','income'].includes(L.flowOf(txn));
    const confidence = Math.round((txn.confidence||0)*100);
    const confCls = confidence >= 90 ? 'hz-conf--high' : confidence >= 60 ? 'hz-conf--mid' : 'hz-conf--low';
    const confWord = confidence >= 90 ? t('review.confidence.high') : confidence >= 60 ? t('review.confidence.mid') : t('review.confidence.low');
    const rawRows = txn.raw ? Object.entries(txn.raw).slice(0, 8).map(([k, v]) => `<div style="display:grid;grid-template-columns:minmax(90px,auto) 1fr;gap:12px;padding:4px 0"><span class="small hz-muted">${esc(k)}</span><span class="small" style="word-break:break-all">${esc(v)}</span></div>`).join('') : '';
    return `<article class="hz-card" style="display:flex;flex-direction:column;gap:14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div style="display:flex;gap:14px;align-items:center;min-width:0">
          <span class="hz-cat ${categoryClass(txn)}">${categoryIconSpan(txn.category, L.flowOf(txn), categoryIconValue(txn.category, L.flowOf(txn)), categoryIcon(txn.category, L.flowOf(txn)))}</span>
          <div style="display:flex;flex-direction:column;gap:2px;min-width:0">
            <strong style="font:600 17px/24px var(--font-sans)">${esc(txn.merchant)}</strong>
            <span class="small hz-muted">${esc(txn.date)} · ${esc(txn.account)} · ${esc(txn.currency)}</span>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px">
          <span class="hz-amount">${L.flowOf(txn)==='income'?'+':MINUS}${money(Math.abs(txn.amount), txn.currency)}</span>
          <span class="hz-conf ${confCls}"><span class="hz-conf__bars"><i></i><i></i><i></i></span>${confWord} · ${confidence}%</span>
        </div>
      </div>
      <p class="small" style="color:var(--ink);margin:0">${T.lang()==='en'?'Why: ':''}${esc(txn.reason||t('review.checkimport'))}</p>
      ${rawRows ? `<details><summary class="hz-textbtn" style="font-weight:600">${t('review.raw')}</summary><div style="padding:8px 0 0">${rawRows}</div></details>` : ''}
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px;align-items:end">
        <label class="qz-field"><span class="qz-label">${t('entry.categorylabel')}</span><select class="hz-select" data-review-category="${esc(txn.id)}" aria-label="${esc(t('review.choosecat', {merchant: txn.merchant}))}">${categoryOptions(L.flowOf(txn), txn.category)}</select></label>
        ${canLearn ? `<label class="qz-field"><span class="qz-label">${t('review.future')}</span><select class="hz-select" data-review-rule="${esc(txn.id)}" aria-label="${esc(t('review.setrule', {merchant: txn.merchant}))}"><option value="none">${t('review.future.once')}</option><option value="merchant">${t('review.future.merchant')}</option><option value="keyword">${t('review.future.keyword')}</option></select></label>
        <label class="qz-field qz-hidden" data-review-keyword-field="${esc(txn.id)}"><span class="qz-label">${t('review.future.keyword')}</span><input class="hz-input" type="text" data-review-keyword="${esc(txn.id)}" maxlength="100" placeholder="${esc(t('review.keyword.placeholder'))}"></label>` : ''}
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end">
        <button class="hz-btn hz-btn--ghost" type="button" data-edit-edit="${esc(txn.id)}"><span class="hz-i hz-i--pencil" aria-hidden="true"></span>${t('review.editdetail')}</button>
        <button class="hz-btn hz-btn--primary" type="button" data-confirm="${esc(txn.id)}"><span class="hz-i hz-i--check" aria-hidden="true"></span>${t('tx.batch.confirm')}</button>
      </div>
    </article>`;
  }).join('');
  if (!reviewBound) {
    reviewBound = true;
    body.addEventListener('change', event => {
      const select = event.target.closest('[data-review-rule]');
      if (!select) return;
      const field = body.querySelector(`[data-review-keyword-field="${CSS.escape(select.dataset.reviewRule)}"]`);
      if (field) {
        setHidden(field, select.value !== 'keyword');
        const input = field.querySelector('input');
        if (input) input.required = select.value === 'keyword';
      }
    });
  }
}
// 复用 app.js 的 confirmReviewedCategory 逻辑（照搬，语义不变）。
function confirmReviewedCategory(txn, category, ruleMode='none', rawKeyword='', ledger=state) {
  const storedCategory = categoriesFor(txn.flow, true).some(c => c.label===category);
  if (!storedCategory && !(txn.flow==='balance' && category==='余额调整')) throw Error(t('review.checkimport'));
  if (!['none','merchant','keyword'].includes(ruleMode)) throw Error(t('review.rule.scope'));
  if (!['income','expense'].includes(txn.flow)&&ruleMode!=='none') throw Error(t('review.rule.onlyone'));
  if (ruleMode!=='none'&&!storedCategory) throw Error(t('review.rule.createfirst'));
  const merchant = classifier.norm(txn.merchant), keyword = classifier.norm(rawKeyword), record = classifier.recordText(txn);
  if (ruleMode==='merchant'&&!merchant) throw Error(t('review.rule.nomatch'));
  if (ruleMode==='keyword'&&(!keyword||!record.includes(keyword))) throw Error(t('review.rule.nokeyword'));
  txn.category = category; delete txn.parent; txn.confirmed = true; txn.confidence = 1; txn.reason = t('review.youconfirmed'); delete txn.inboxPending; delete txn.needsReview; delete txn.reviewType; if(txn.refundStatus==='unmatched')txn.refundStatus='acknowledged';
  if (ruleMode==='merchant') { ledger.exactRules ||= {}; ledger.exactRules[merchant] = category; }
  if (ruleMode==='keyword') { ledger.rules ||= {}; ledger.rules[keyword] = category; }
  if (ruleMode==='none') return t('review.confirmed');
  let updated = 0;
  for (const other of ledger.transactions) {
    if (other===txn||other.confirmed||other.flow!==txn.flow) continue;
    const name = classifier.norm(other.merchant);
    if (ruleMode==='merchant'?name!==merchant:!classifier.recordText(other).includes(keyword)) continue;
    const prediction = classifier.classify({...other, description:other.note, direction:other.flow, importedCategory:other.category}, ledger.rules, ledger.exactRules||{});
    if (!prediction.userRule||prediction.category===other.category) continue;
    other.category = prediction.category; delete other.parent; other.reason = `${prediction.reason}（请核对）`;
    updated++;
  }
  return updated ? T.lang()==='en' ? `Category confirmed; ${updated} other pending entries got updated suggestions` : `分类已确认，另有 ${updated} 笔待确认交易更新了分类建议` : t('review.confirmed.rule');
}

// =========================================================
// 4. 收支分析
// =========================================================
function analysisFilters() {
  const f = { ...analysisBase, from: $('#insightsFrom')?.value||'', to: $('#insightsTo')?.value||'', currency: $('#insightsCurrency')?.value||'CNY' };
  return f;
}
function buildInsightsControls() {
  if (insightsControlsBuilt) return;
  insightsControlsBuilt = true;
  const flowOptions = [['expense', t('insights.expense.mix')],['income', t('insights.income.mix')]];
  const dimensionOptions = [['category', t('filter.category')],['account', t('filter.account')],['tags', t('filter.tags')],['merchant', t('filter.field.merchant')],['source', t('filter.source')]];
  const unitOptions = [['month', t('insights.unit.month')],['week', t('insights.unit.week')],['day', t('insights.unit.day')],['year', t('insights.unit.year')]];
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
      ${field(t('insights.filter.granularity'), `<select class="hz-select" id="insightsUnit">${unitOptions.map(([v,n]) => option(v,n,'month')).join('')}</select>`)}
    </div>`;
  const body = $('#insightsBody');
  if (!body) return;
  body.innerHTML = `${controls}
    <p class="qz-formerror" id="analysisError" role="alert" hidden></p>
    <div class="qz-viewbody" id="insightsContent"></div>`;
  $('#insightsPeriod').addEventListener('change', () => {
    if ($('#insightsPeriod').value !== 'custom') resetAnalysisPeriod();
    renderInsights();
  });
  ['insightsFrom','insightsTo','insightsCurrency','insightsDimension','insightsFlow','insightsUnit'].forEach(id => $('#'+id).addEventListener('change', () => {
    if (id==='insightsFrom'||id==='insightsTo') { const p = $('#insightsPeriod'); if (p) p.value = 'custom'; }
    renderInsights();
  }));
  resetAnalysisPeriod();
}
function resetAnalysisPeriod() {
  const r = L.range($('#insightsPeriod')?.value || 'month');
  const from = $('#insightsFrom'), to = $('#insightsTo');
  if (from) from.value = r.from;
  if (to) to.value = r.to;
}
function renderInsights() {
  buildInsightsControls();
  refreshFilterOptions();
  const content = $('#insightsContent');
  if (!content) return;
  const f = analysisFilters();
  const currency = f.currency;
  const { from, to } = f;
  const problem = from && to && from > to ? t('filter.error.daterange') : '';
  errorAt('#analysisError', problem);
  const analysisTransactions = orgAnalysis ? orgAnalysis.rows : state.transactions;
  const rows = problem ? [] : L.filter(analysisTransactions, f, state.categories);
  const s = L.summary(rows);
  const dimension = $('#insightsDimension')?.value || 'category';
  const flow = $('#insightsFlow')?.value || 'expense';
  const unit = $('#insightsUnit')?.value || 'month';
  const groups = L.group(rows, dimension, flow, state.categories);
  const total = flow==='expense' ? s.expense : s.income;
  const trend = problem ? [] : L.trend(rows, from, to, unit);
  // 环比：用 analytics-core 的 groupComparison 语义（月/周粒度）。
  const A = window.QingZhangAnalyticsCore;
  const anchor = (to && validDate(to)) ? to : today();
  const comparisonUnit = unit === 'week' ? 'week' : 'month';
  const periods = A.comparisonPeriods(anchor, comparisonUnit);
  const comparisonGroups = A.groupComparison(analysisTransactions, f, state.categories, periods, dimension, flow);
  analysisResult = { rows, s, groups, trend, currency, flow, dimension, comparisonPeriods: { groups: comparisonGroups, periods } };
  const scopeText = Object.keys(analysisBase).length
    ? `<span class="hz-scope hz-scope--shared"><span class="hz-i hz-i--filter" aria-hidden="true"></span>${t('insights.filtered.analysis')}</span> <button class="hz-textbtn" type="button" id="clearAnalysisScope">${t('insights.org.cancelfilter')}</button>`
    : orgAnalysis
      ? `<span class="hz-scope hz-scope--shared"><span class="hz-i hz-i--users" aria-hidden="true"></span>${esc(t('insights.org.analysis', {name: orgAnalysis.name}))}</span> <button class="hz-textbtn" type="button" id="clearOrgAnalysis">${t('insights.org.back')}</button>`
      : `<span class="small hz-muted">${t('insights.note.all')}</span>`;


  content.innerHTML = `
    <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">${scopeText}</div>
    <div class="hz-kpis">
      ${renderKpi({ icon:'arrow-up-right', label:t('overview.flow.out'), value:money(s.expense, currency), foot:`${s.expenseCount} ${T.lang()==='en'?'entries':'笔'} · ${T.lang()==='en'?'avg':'平均每笔'} ${money(s.average, currency)}` })}
      ${renderKpi({ icon:'arrow-down-left', label:t('overview.flow.in'), value:money(s.income, currency), valueCls:'hz-amount--in', foot:`${s.incomeCount} ${T.lang()==='en'?'entries of income':'笔收入'}`, footCls:'hz-amount--in' })}
      ${renderKpi({ icon:'trending-up', label:t('overview.flow.net'), value:(s.net>=0?'+':MINUS)+money(Math.abs(s.net), currency), valueCls:s.net>=0?'hz-amount--in':'', foot:s.savingsRate===null?t('insights.noincome'):esc(t('overview.net.saved.pct', {p: s.savingsRate.toFixed(1)})) })}
      ${renderKpi({ icon:'chart-pie', label:esc(t('insights.flow.mix', {flow: flowNames[flow]})), value: groups.length ? esc(t('insights.groups.items', {n: groups.length})) : (T.lang()==='en'?'None':'暂无'), foot:esc(t('insights.groups.foot', {n: rows.length, tagmode: dimension==='tags'?t('insights.tagmode.multi'):''})) })}
    </div>
    <div class="hz-pair">
      <section class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-labelledby="insTrend">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <h2 class="heading" id="insTrend">${t('overview.flow.aria')}</h2>
          <span class="small hz-muted">${trend.length ? `${esc(trend[0].date)} — ${esc(trend[trend.length-1].date)} · ${esc(t(({day:t('insights.unit.day'),week:t('insights.unit.week'),month:t('insights.unit.month'),year:t('insights.unit.year')})[unit]))}${T.lang()==='en'?'':''}` : ''}</span>
        </div>
        ${renderTrendSvg(trend)}
      </section>
      <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="insComp">
        <h2 class="heading" id="insComp">${esc(t('insights.flow.mix', {flow: flowNames[flow]}))} · ${esc(t(({parent:t('filter.parent'),category:t('filter.category'),account:t('filter.account'),tags:t('filter.tags'),merchant:t('filter.field.merchant'),source:t('filter.source')})[dimension]))}</h2>
        ${renderHbars(groups, total, currency, { action:'data-analysis-group' })}
      </section>
    </div>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="insTable">
      <h2 class="heading" id="insTable">${comparisonUnit==='week'?t('insights.compare.week'):t('insights.compare.month')}</h2>
      ${periods ? `<p class="small hz-muted" style="margin:0">${T.lang()==='en'?'Current':'本期'} ${periods.current.from} — ${periods.current.to} ｜ ${T.lang()==='en'?'Previous':'上期'} ${periods.previous.from} — ${periods.previous.to}${periods.partial?esc(t('insights.compare.progress')):''}</p>` : ''}
      <div class="hz-tablewrap">
        <table class="hz-table">
          <thead><tr><th>${t('insights.compare.col.item')}</th><th class="is-num">${t('insights.compare.col.current')}</th><th class="is-num">${t('insights.compare.col.previous')}</th><th class="is-num">${t('insights.compare.col.change')}</th></tr></thead>
          <tbody>
            ${comparisonGroups.length ? comparisonGroups.map((g, i) => `<tr>
              <td><button class="hz-textbtn" type="button" data-comparison-row="${i}" style="font-weight:600">${esc(g.name)}</button><span class="small hz-muted" style="display:block">${T.lang()==='en'?'Current':'本期'} ${g.count} · ${T.lang()==='en'?'prev':'上期'} ${g.previousCount}</span></td>
              <td class="is-num">${money(g.current, currency)}</td>
              <td class="is-num">${money(g.previous, currency)}</td>
              <td class="is-num"><span class="hz-amount${g.delta>0?'':g.delta<0?' hz-amount--in':''}">${signedAmount(g.delta, currency)}</span><span class="small hz-muted" style="display:block">${g.percent===null?(g.current?t('insights.compare.prevzero'):t('insights.compare.flat')):percentText(g.percent)}</span></td>
            </tr>`).join('') : `<tr><td colspan="4" style="text-align:center;padding:24px;color:var(--ink-muted)">${t('insights.compare.empty')}</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="insWeekday">
      <h2 class="heading" id="insWeekday">${t('insights.weekday')}</h2>
      <div class="hz-viewbody" style="gap:10px" id="insWeekdayBars"></div>
    </section>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="insTop">
      <h2 class="heading" id="insTop">${t('insights.top')}</h2>
      ${(() => {
        const top = rows.filter(txn => L.flowOf(txn)==='expense').sort((a,b)=>a.amount-b.amount).slice(0,7);
        return top.length ? top.map(txn => renderHzTxn(txn)).join('<div class="hz-sep"></div>') : `<p class="small hz-muted" style="margin:0">${t('insights.noexp')}</p>`;
      })()}
    </section>
  `;
  // 星期条形图（按 weekStart 设置排列：0 周日 / 1 周一 / 6 周六）。
  const dayNames = [t('insights.weekday.sun'),t('insights.weekday.mon'),t('insights.weekday.tue'),t('insights.weekday.wed'),t('insights.weekday.thu'),t('insights.weekday.fri'),t('insights.weekday.sat')];
  const weekdayOrder = Array.from({length:7}, (_, i) => (settings.weekStart + i) % 7);
  const weekday = weekdayOrder.map(day => ({ name:dayNames[day], amount: L.summary(rows.filter(t => new Date(t.date+'T12:00:00').getDay()===day)).expense }));
  const max = Math.max(1, ...weekday.map(x => x.amount));
  $('#insWeekdayBars')?.replaceChildren(...weekday.map(g => {
    const row = document.createElement('div');
    row.className = 'hz-hbar';
    row.innerHTML = `<span class="small">${g.name}</span><span class="figure" style="font-size:14px">${money(g.amount, currency)}</span><div class="hz-hbar__track"><span style="width:${Math.max(0,g.amount/max*100)}%;background:var(--chart-2)"></span></div>`;
    return row;
  }));
}
function drillGroup(index) {
  const g = (analysisResult?.groups||[])[index];
  if (!g) return;
  if (orgAnalysis) { toast(t('org.orgmodejump')); return; }
  const { dimension, flow } = analysisResult;
  const f = { ...analysisFilters(), flow };
  if (dimension==='parent'||dimension==='category') f.category = `${flow}|${g.name}`;
  else if (dimension==='tags') f.tag = g.name==='无标签'?'__untagged__':g.name;
  else if (dimension==='merchant') f.clauses = [...(f.clauses||[]), {field:'merchant', op:'eq', value:g.name}];
  else f[dimension] = g.name;
  setFilters(f);
  switchView('transactions');
}
function drillComparisonRow(index, previous=false) {
  const periods = analysisResult?.comparisonPeriods;
  if (!periods) return;
  const group = periods.groups?.[index];
  if (!group) return;
  const { dimension, flow } = analysisResult;
  const f = { ...analysisFilters(), ...periods.periods[previous?'previous':'current'], flow };
  if (dimension==='parent'||dimension==='category') f.category = `${flow}|${group.name}`;
  else if (dimension==='tags') f.tag = group.name==='无标签'?'__untagged__':group.name;
  else if (dimension==='merchant') f.clauses = [...(f.clauses||[]), {field:'merchant', op:'eq', value:group.name}];
  else f[dimension] = group.name;
  setFilters(f);
  switchView('transactions');
}

// =========================================================
// 5. 分类与标签
// =========================================================
function renderCofferCategories() {
  const body = $('#categoriesBody');
  if (!body) return;
  const newRuleButton = $('#newCategory');
  if (newRuleButton) newRuleButton.disabled = categorySaving;
  const categories = categoriesFor(null, true).filter(c => ['expense','income'].includes(c.flow));
  const exact = Object.entries(state.exactRules || {}).map(([match, category]) => {
    const flow = [...state.categories, ...(config.categories||[])].find(c => c.label === category)?.flow || 'expense';
    return { match, category, flow, view:categoryView(category, flow), kind:'Exact shop', ruleKind:'merchant' };
  });
  const learned = Object.entries(state.rules || {}).map(([match, category]) => {
    const flow = [...state.categories, ...(config.categories||[])].find(c => c.label === category)?.flow || 'expense';
    return { match, category, flow, view:categoryView(category, flow), kind:'Keyword', ruleKind:'keyword' };
  });
  const rules = [...exact, ...learned];
  const C = window.QingZhangCofferLocal;

  const rd = cofferRuleDraft;
  const d = categoryDraft;
  body.innerHTML = `
    ${rd ? `<section class="hz-card hz-pop-in" id="cofferRuleForm" style="display:flex;flex-direction:column;gap:14px;border-color:var(--brand)" aria-label="${rd.originalKey?esc(t('cat.editrule')):esc(t('cat.newrule2'))}">
      <span class="heading">${rd.originalKey?t('cat.editrule'):t('cat.newrule2')}</span>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:12px;align-items:end">
        <label class="hz-field"><span class="hz-label">${T.lang()==='en'?'Match type':'匹配方式'}</span><select class="hz-select" id="cofferRuleKind" ${categorySaving?'disabled':''}>${option('merchant',T.lang()==='en'?'Exact shop name':'完整商户名称',rd.kind)}${option('keyword',T.lang()==='en'?'Keyword in entry details':'记录内容包含关键词',rd.kind)}</select></label>
        <label class="hz-field"><span class="hz-label">${T.lang()==='en'?'When the shop name has':'完整商户名称或记录关键词'}</span><input class="hz-input" id="cofferRuleMatch" maxlength="100" value="${esc(rd.match)}" placeholder="${T.lang()==='en'?'For example: MEITUAN':'例如：美团'}" ${categorySaving?'disabled':''}></label>
        <label class="hz-field"><span class="hz-label">${T.lang()==='en'?'Sort it as':'分类为'}</span><select class="hz-select" id="cofferRuleCategory" ${categorySaving?'disabled':''}>${categoryOptions(null, rd.category, false)}</select></label>
        <label class="hz-field"><span class="hz-label">${T.lang()==='en'?'And':'以及'}</span><select class="hz-select" id="cofferRuleScope" disabled><option>${T.lang()==='en'?'Keep it private':'仅自己可见'}</option></select></label>
      </div>
      <span class="small hz-muted">${T.lang()==='en'?'Exact shop names match the whole merchant. Keywords match text anywhere in the entry. Saving never reclassifies existing entries.':'完整商户名称要求整条匹配；关键词匹配记录中任意位置的文本。保存不会改动已有交易的分类。'}</span>
      <p class="qz-formerror" id="cofferRuleError" role="alert" hidden>${esc(rd.error||'')}</p>
      <div style="display:flex;gap:10px"><button class="hz-btn hz-btn--primary" id="cofferRuleSave" type="button" ${categorySaving||!rd.match.trim()?'disabled':''}>${categorySaving?t('mm.form.saving'):(T.lang()==='en'?'Save rule':'保存规则')}</button><button class="hz-btn hz-btn--ghost" id="cofferRuleCancel" type="button" ${categorySaving?'disabled':''}>${t('common.cancel')}</button></div>
    </section>` : ''}
    <div class="hz-pair">
      <section class="hz-card hz-card--flush" aria-labelledby="cofferRulesHeading">
        <div style="display:flex;justify-content:space-between;align-items:center;padding:18px 22px 8px;gap:12px;flex-wrap:wrap"><h2 class="heading" id="cofferRulesHeading">${T.lang()==='en'?'Your sorting rules':'我的分类规则'}</h2><span class="small hz-muted">${T.lang()==='en'?"Rules run before Coffer's own sorting":'我的规则优先于内置分类'}</span></div>
        <div class="hz-rows" role="table" aria-label="${T.lang()==='en'?'Sorting rules':'分类规则'}" style="--cols:minmax(0,1.2fr) minmax(0,1.4fr) 52px auto;--cols-phone:minmax(0,1fr) minmax(0,1fr) auto;border:0;border-radius:0">
          <div class="hz-rows__head" role="row"><span role="columnheader">${T.lang()==='en'?'When the shop name has':'完整商户名称或记录关键词'}</span><span role="columnheader">${T.lang()==='en'?'Sort it as':'分类为'}</span><span role="columnheader">${T.lang()==='en'?'On':'启用'}</span><span role="columnheader">${T.lang()==='en'?'Actions':'操作'}</span></div>
          ${rules.length ? rules.map(rule => `<div class="hz-rows__row" role="row" data-rule-row="${esc(rule.ruleKind)}|${esc(rule.match)}"><span role="cell" class="hz-rows__cell"><code style="font:600 14px/20px var(--font-sans);padding:3px 8px;border-radius:6px;background:var(--surface-sunken)">${esc(rule.match)}</code><span class="small hz-muted" style="display:block">${rule.kind}</span></span><span role="cell" class="hz-rows__cell"><span class="qz-ruleicon">${categoryIconSpan(rule.category, rule.flow, categoryIconValue(rule.category, rule.flow), categoryIcon(rule.category, rule.flow))}</span>${esc(rule.category)}${rule.view.effectiveCategory !== rule.category ? `<span class="small hz-muted"> → ${esc(rule.view.effectiveCategory)}</span>` : ''}</span><span role="cell"><input class="hz-switch" type="checkbox" checked disabled aria-label="${esc(T.lang()==='en'?`Rule for ${rule.match} is on`:`${rule.match} 的规则已启用`)}"></span><span role="cell" style="display:flex;gap:4px;white-space:nowrap"><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-rule-edit="${esc(rule.match)}" data-rule-kind="${rule.ruleKind}" ${categorySaving?'disabled':''}>${t('common.edit')}</button><button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-rule-delete="${esc(rule.match)}" data-rule-kind="${rule.ruleKind}" ${categorySaving?'disabled':''}>${t('common.delete')}</button></span></div>`).join('') : `<div class="hz-empty" style="border:0">${T.lang()==='en'?'No personal sorting rules yet.':'还没有自己的分类规则。'}</div>`}
        </div>
      </section>
      <div style="display:flex;flex-direction:column;gap:16px">
        <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="cofferModelHeading">
          <h2 class="heading" id="cofferModelHeading">${T.lang()==='en'?'How Coffer sorts the rest':'其余交易如何分类'}</h2>
          <p class="small" style="color:var(--ink)">${T.lang()==='en'?"Coffer's own sorting model reads the shop name, amount and time, and learns from every correction you make. Your corrections tune your own sorting only; they are never used to train it for anyone else.":'内置分类模型读取商户名称、金额与时间，并从你的每次纠正中学习。你的纠正只调整你自己的分类，不会被用来训练给其他任何人。'}</p>
          <label class="hz-field" style="gap:8px"><span style="display:flex;justify-content:space-between"><span class="label">${T.lang()==='en'?"Ask me when it's less sure than":'把握低于此值时询问我'}</span><strong id="cofferConfidenceValue">${categoryConfidence}%</strong></span><input class="hz-range" id="cofferConfidence" type="range" min="50" max="95" step="1" value="${categoryConfidence}" style="--fill:${Math.round((categoryConfidence-50)/45*100)}%" aria-label="${T.lang()==='en'?'Confidence threshold':'把握阈值'}"><span class="hz-hint">${T.lang()==='en'?`Saved. New imports at ${Math.round(classifier.threshold*100)}% confidence or above are auto-confirmed; refunds and fund/mortgage entries always need review.`:`已保存。新导入的记录把握达到 ${Math.round(classifier.threshold*100)}% 及以上会自动确认；退款与基金/房贷记录始终需要人工核对。`}</span></label>
        </section>
        <section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="cofferCategoriesHeading">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="heading" id="cofferCategoriesHeading">${t('cat.manage')}</h2><button class="hz-textbtn" id="cofferAddCategory" type="button" ${categorySaving?'disabled':''}>${T.lang()==='en'?'Add a category':'新建分类'}</button></div>
          ${d ? `<form class="hz-pop-in" id="cofferCategoryForm" style="display:flex;flex-direction:column;gap:12px;padding:12px 0;border-top:1px solid var(--line)" novalidate>
            <span class="heading">${d.key?t('cat.editcat'):t('cat.new')}</span>
            <label class="hz-field"><span class="hz-label">${t('cat.flowtype')}</span><select class="hz-select" name="flow" ${d.key?'disabled':''}>${option('expense',t('flow.expense'),d.flow)}${option('income',t('flow.income'),d.flow)}</select></label>
            <label class="hz-field"><span class="hz-label">${T.lang()==='en'?'Category name':'分类名称'}</span><input class="hz-input" name="label" maxlength="40" required value="${esc(d.label)}" placeholder="${T.lang()==='en'?'For example: Cycling':'例如：骑行'}"></label>
            <label class="hz-field"><span class="hz-label">${T.lang()==='en'?'Sorting keywords (comma separated, optional)':'自动分类关键词（逗号分隔，选填）'}</span><input class="hz-input" name="keywords" value="${esc(d.keywords)}"></label>
            <input type="hidden" name="color" value="${esc(d.color)}"><input type="hidden" name="description" value="${esc(d.description)}">
            <p class="small hz-muted" style="margin:0">${T.lang()==='en'?'Renaming updates matching entries, personal rules and templates. Hidden categories leave the entry picker and automatic suggestions, but your personal rules can still use them.':'重命名会同步更新匹配的交易、个人规则与模板。隐藏的分类不再出现在选择器与自动建议里，但个人规则仍可使用。'}</p>
            <p class="qz-formerror" id="cofferCategoryError" role="alert" hidden>${esc(d.error||'')}</p>
            <div style="display:flex;gap:10px"><button class="hz-btn hz-btn--primary" type="submit" ${categorySaving||!d.label.trim()?'disabled':''}>${categorySaving?t('mm.form.saving'):(T.lang()==='en'?'Save category':'保存分类')}</button><button class="hz-btn hz-btn--ghost" id="cofferCategoryCancel" type="button" ${categorySaving?'disabled':''}>${t('common.cancel')}</button></div>
          </form>` : ''}
          <div style="display:flex;flex-wrap:wrap;gap:8px" id="cofferCategoryChips">
            ${categories.map(c => `<span class="hz-chip${c.hidden?' hz-muted':''}" style="cursor:default${c.hidden?';opacity:.65':''}" data-category-key="${esc(L.keyOf(c))}">${categoryIconSpan(c.label, c.flow, categoryIconValue(c.label, c.flow), categoryIcon(c.label, c.flow))}${esc(c.label)}${c.hidden?` · ${t('status.hidden')}`:''}<button class="hz-textbtn" type="button" data-category-edit="${esc(L.keyOf(c))}" aria-label="${esc(t('filter.selectmerchant.edit', {merchant: c.label}))}" ${categorySaving?'disabled':''}><span class="hz-i hz-i--pencil hz-i--sm" aria-hidden="true"></span></button><button class="hz-textbtn" type="button" data-category-hide="${esc(L.keyOf(c))}" aria-label="${c.hidden?t('common.show'):t('common.hide')} ${esc(c.label)}" ${categorySaving?'disabled':''}><span class="hz-i hz-i--${c.hidden?'eye':'eye-off'} hz-i--sm" aria-hidden="true"></span></button></span>`).join('')}
          </div>
          <span class="small hz-muted">${T.lang()==='en'?'Communities keep their own categories, so your choices here never change a shared ledger.':'社区（组织）使用各自独立的分类，这里的改动不会影响共享账本。'}</span>
          <p class="qz-formerror" id="cofferCategorySaveError" role="alert" hidden></p>
        </section>
      </div>
    </div>`;
}
// 在指定分类集合（含待保存的 pending 副本）里解析视图 key。
function resolveCategoryEntryIn(categories, key) {
  const direct = categories.find(item => L.keyOf(item)===key);
  if (direct) return direct;
  const standard = config.categories.find(item => L.keyOf(item)===key);
  if (!standard) return null;
  const entry = {...standard};
  categories.push(entry);
  return entry;
}
function resolveCategoryEntry(key) {
  return [...state.categories,...config.categories].find(item => L.keyOf(item)===key && ['expense','income'].includes(item.flow));
}
function beginCategoryEdit(key='') {
  if (categorySaving) return;
  const c = key ? resolveCategoryEntry(key) : null;
  if (key && !c) return;
  categoryDraft = c ? { key: L.keyOf(c), flow:c.flow, label:c.label, keywords:(c.keywords||[]).join(', '), color:c.color||'#719778', description:c.description||'', error:'' }
    : { key:'', flow:'expense', label:'', keywords:'', color:'#719778', description:'', error:'' };
  renderCofferCategories();
  $('#cofferCategoryForm [name="label"]')?.focus();
}
function readCategoryDraft() {
  const form = $('#cofferCategoryForm');
  if (!form || !categoryDraft) return;
  for (const name of ['flow','label','keywords']) if (form.elements[name]) categoryDraft[name] = form.elements[name].value;
}
async function commitCategory(mutator, message) {
  if (window.QingZhangHzAppPages?.saveLedgerChange) return (await window.QingZhangHzAppPages.saveLedgerChange(mutator, message)).revision;
  if (categorySaving) throw Error('另一项分类保存尚未完成，请稍候。');
  categorySaving = true;
  // 提交前从 store 权威同步闭包镜像（module 壳下其他通道可能已推进
  // revision；不同步会带着过期 expectedRevision 提交，或成功后覆盖新权威）。
  if (typeof window.QingZhangHzAppLegacyActionsSyncBeforeCommit === 'function') {
    try { window.QingZhangHzAppLegacyActionsSyncBeforeCommit(); } catch (e) { /* 同步失败按现有镜像继续（服务端 409 兜底） */ }
  }
  const before = clone(state), beforeRevision = serverRevision;
  let pending;
  try {
    pending = clone(state);
    mutator(pending);
    pending.savedAt = Math.max(Date.now(), Number(pending.savedAt || 0) + 1);
    // 预算提醒写钩子（同 saveCofferEntry：分类保存改写交易分类，POST 前重算
    // 提醒快照，changed 才动 payload；失败不阻断分类保存）。
    if (typeof window.QingZhangHzAppLegacyActionsSyncBudgetAlerts === 'function') {
      try { window.QingZhangHzAppLegacyActionsSyncBudgetAlerts(pending); } catch (e) { /* 提醒同步失败不阻断保存 */ }
    }
    const revision = await window.QingZhangCofferLocal.saveWithRevision({ snapshot:pending, revision:beforeRevision, authHeaders });
    state = pending;
    serverRevision = revision;
    // 云端模式：服务端已确认，不再写整本明文镜像（旧镜像一并清除）。
    if (syncMode === 'cloud' && !localDevMode) { try { localStorage.removeItem(KEY); } catch (e) { /* 清除失败不阻断 */ } }
    else localStorage.setItem(KEY, JSON.stringify(state));
    localStorage.removeItem(`${KEY}:unsynced`);
    hideStorageWarning();
    refreshClassifier();
    // 模块壳：经共同提交门回写 store（迟到/同 revision 防护 + 深拷贝隔离），
    // 不再让闭包与 store 各持一份不同步的权威。
    if (typeof window !== 'undefined' && typeof window.QingZhangHzAppLegacyActionsBridgeAfterSave === 'function') {
      try { window.QingZhangHzAppLegacyActionsBridgeAfterSave(state, revision); } catch (e) { /* 回写失败不回滚已保存数据 */ }
    }
    render();
    if (message) toast(message);
    return revision;
  } catch (error) {
    // 失败只还原闭包自己的镜像（POST 未成功，权威从未被本动作改动）；
    // 绝不写 store——那会覆盖期间另一通道成功提交的新数据（第四轮教训）。
    state = before;
    serverRevision = beforeRevision;
    if (error.code === 'REVISION_CONFLICT') showStorageWarning('账本已在其他页面更新，请刷新核对后再保存；本次输入仍保留。');
    throw error;
  } finally {
    categorySaving = false;
  }
}
async function saveCofferCategory(event) {
  event.preventDefault();
  if (!categoryDraft || categorySaving) return;
  readCategoryDraft();
  const d = categoryDraft;
  d.label = d.label.trim();
  const form = event.currentTarget;
  const save = form.querySelector('[type="submit"]');
  if (save) { save.disabled = true; save.textContent = 'Saving…'; }
  const key = d.key;
  try {
    if (!d.label) throw Error('Please enter a category name.');
    if (!['expense','income'].includes(d.flow)) throw Error('Choose Money out or Money in.');
    if (['转账','余额调整'].includes(d.label) || [...state.categories,...config.categories].some(c => L.keyOf(c)!==key && c.label===d.label)) throw Error('A category with this name already exists.');
    await commitCategory(next => {
      const c = key ? resolveCategoryEntryIn(next.categories, key) : null;
      if (key && (!c || !['expense','income'].includes(c.flow))) throw Error('This category is no longer available. Refresh and try again.');
      if (c) {
        const old = c.label, oldFlow = c.flow;
        next.transactions.filter(t => t.category===old && t.flow===oldFlow).forEach(t => { t.category=d.label; delete t.parent; });
        Object.keys(next.rules).forEach(k => { if (next.rules[k]===old) next.rules[k]=d.label; });
        Object.keys(next.exactRules || {}).forEach(k => { if (next.exactRules[k]===old) next.exactRules[k]=d.label; });
        next.templates.forEach(t => { if (t.entry.category===old && t.entry.flow===oldFlow) t.entry.category=d.label; });
        for (const [flow, fallback] of Object.entries({...config.fallbackByFlow, ...next.fallbackByFlow})) if (fallback===old) next.fallbackByFlow[flow]=d.label;
        if (old !== d.label) c.custom = true;
        Object.assign(c, { label:d.label, color:d.color, keywords:d.keywords.split(/[,，]/).map(x=>x.trim()).filter(Boolean), description:d.description });
        delete c.parent;
      } else {
        // 编辑合成视图分类（账本只有旧体系，key 里的新名如 餐饮 无条目）：
        // 按新名称创建真实单层条目后应用编辑，账本由此落一份新分类。
        const created = { custom:true, label:d.label, flow:d.flow, color:d.color, keywords:d.keywords.split(/[,，]/).map(x=>x.trim()).filter(Boolean), description:d.description, hidden:false };
        next.categories.push(created);
        Object.assign(created, { label:d.label, color:d.color, description:d.description });
      }
    }, key ? 'Category saved' : 'Category added');
    categoryDraft = null;
    renderCofferCategories();
  } catch (error) {
    categoryDraft = { ...d, key, error:`${error.message || 'Save failed'} Your input is still here.` };
    renderCofferCategories();
    errorAt('#cofferCategoryError', categoryDraft.error);
    $('#cofferCategoryForm [name="label"]')?.focus();
  }
}
async function toggleCofferCategory(key) {
  if (categorySaving) return;
  const c = resolveCategoryEntry(key);
  if (!c) return;
  const restoring = c.hidden;
  const button = document.querySelector(`[data-category-hide="${CSS.escape(key)}"]`);
  if (button) { button.disabled = true; button.textContent = 'Saving…'; }
  try {
    await commitCategory(next => {
      const entry = resolveCategoryEntryIn(next.categories,key);
      if (!entry) throw Error('未找到该分类，请刷新后重试。');
      entry.hidden = !restoring;
    }, restoring ? 'Category restored' : 'Category hidden; entries are unchanged');
    categoryDraft = null;
    renderCofferCategories();
  } catch (error) {
    errorAt('#cofferCategorySaveError', `${error.message || 'Save failed'} No change was saved.`);
    showStorageWarning(`${error.message || '分类保存失败'} 本次操作未保存。`);
  }
}
function readCofferRuleDraft() {
  if (!cofferRuleDraft) return;
  cofferRuleDraft.match = $('#cofferRuleMatch')?.value ?? cofferRuleDraft.match;
  cofferRuleDraft.category = $('#cofferRuleCategory')?.value ?? cofferRuleDraft.category;
  cofferRuleDraft.kind = $('#cofferRuleKind')?.value || cofferRuleDraft.kind;
}
function beginCofferRuleEdit(kind='merchant', originalKey='') {
  if (categorySaving) return;
  const dictionary = kind==='merchant' ? state.exactRules || {} : state.rules || {};
  if (originalKey && !Object.prototype.hasOwnProperty.call(dictionary,originalKey)) return;
  cofferRuleDraft = { originalKind:originalKey?kind:'', originalKey, kind, match:originalKey, category:dictionary[originalKey] || categoriesFor(null,true).find(c=>['expense','income'].includes(c.flow))?.label || '', error:'' };
  renderCofferCategories();
  $('#cofferRuleMatch')?.focus();
}
async function saveCofferRule() {
  if (!cofferRuleDraft || categorySaving) return;
  readCofferRuleDraft();
  const draft = {...cofferRuleDraft}, match = window.QingZhangCofferLocal.normalizeRuleMatch(draft.match);
  cofferRuleDraft.match = match;
  if (!match) { cofferRuleDraft.error='Enter a shop name or keyword first.'; renderCofferCategories(); errorAt('#cofferRuleError',cofferRuleDraft.error); return; }
  const selected = categoriesFor(null,true).find(c=>c.label===draft.category&&['expense','income'].includes(c.flow));
  if (!selected) {
    cofferRuleDraft.error='Choose a valid personal category.'; renderCofferCategories(); errorAt('#cofferRuleError',cofferRuleDraft.error); return;
  }
  try {
    await commitCategory(next => {
      const updated = window.QingZhangCofferLocal.updateSortingRule(next,{...draft,match,category:selected.label});
      next.exactRules = updated.exactRules; next.rules = updated.rules;
    }, 'Sorting rule saved; existing entries are unchanged');
    cofferRuleDraft = null;
    renderCofferCategories();
  } catch (error) {
    cofferRuleDraft = {...draft,match,error:`${error.message || 'Save failed'} Your input is still here.`};
    renderCofferCategories();
    errorAt('#cofferRuleError',cofferRuleDraft.error);
    $('#cofferRuleMatch')?.focus();
  }
}

async function deleteCofferRule(kind, match) {
  if (categorySaving) return;
  categoryDeletePending = true;
  $$('#editorForm button, #editorModal [data-close]').forEach(button=>button.disabled=true);
  try {
    await commitCategory(next => {
      const updated = window.QingZhangCofferLocal.deleteSortingRule(next,{kind,match});
      next.exactRules=updated.exactRules; next.rules=updated.rules;
    }, 'Sorting rule deleted; existing entries are unchanged');
    closeModals();
  } finally { categoryDeletePending = false; }
}
function renderCategories() {
  if (serverLedgerMode()) { renderCofferCategories(); return; }
  const body = $('#categoriesBody');
  if (!body) return;
  const tabs = [['categories', t('cat.twolevel')],['tags', t('cat.tags')],['templates', t('cat.templates')],['rules', t('cat.rules')]];
  body.innerHTML = `
    <div class=”hz-seg” role=”radiogroup” aria-label=”${t('cat.manage')}”>
      ${tabs.map(([v,n]) => `<button class=”hz-seg__item${manageTab===v?' is-active':''}” type=”button” role=”radio” aria-checked=”${manageTab===v}” data-manage=”${v}”>${n}</button>`).join('')}
    </div>
    ${manageTab==='categories' ? `<label class=”qz-field” style=”max-width:260px”><span class=”qz-label”>${t('cat.flowtype')}</span><select class=”hz-select” id=”categoryFlow”><option value=”expense”>${t('cat.flowtype.expense')}</option><option value=”income”>${t('cat.flowtype.income')}</option><option value=”transfer”>${t('cat.flowtype.transfer')}</option></select></label>` : ''}
    <div class=”qz-viewbody” id=”manageContent”></div>`;
  const flow = $('#categoryFlow')?.value || 'expense';
  $('#categoryFlow')?.addEventListener('change', renderCategories);
  const content = $('#manageContent');
  if (!content) return;
  if (manageTab === 'categories') {
    // 单层分类：平铺具体分类，不再按旧一级父级分组/合并。
    const cs = categoriesFor(flow, true);
    content.innerHTML = cs.length ? `
      <section class=”hz-card” style=”padding:18px 20px 8px” aria-label=”${t('cat.manage')}”>
        ${cs.map(c => `<div style=”display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--line)”>
          <div style=”flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px”>
            <strong style=”font:600 15px/20px var(--font-sans)”><i style=”display:inline-block;width:10px;height:10px;border-radius:3px;background:${categoryColor(c)};margin-right:6px”></i>${esc(c.label)}${c.hidden?` <span class=”hz-status hz-status--neutral”>${t('status.hidden')}</span>`:''}</strong>
            <span class=”small hz-muted”>${state.transactions.filter(txn=>txn.category===c.label&&txn.flow===c.flow).length} ${T.lang()==='en'?'entries':'笔'}${c.hidden?` · ${t('status.hidden')}`:''}${(c.keywords||[]).length?` · ${esc(t('cat.keywords', {words: c.keywords.join('、')}))}`:''}</span>
          </div>
          <div style=”display:flex;gap:6px;flex-wrap:wrap”>
            <button class=”hz-btn hz-btn--secondary hz-btn--sm” type=”button” data-category-edit=”${esc(L.keyOf(c))}”>${t('common.edit')}</button>
            <button class=”hz-btn hz-btn--secondary hz-btn--sm” type=”button” data-category-hide=”${esc(L.keyOf(c))}”>${c.hidden?t('common.show'):t('common.hide')}</button>
            <button class=”hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm” type=”button” data-category-delete=”${esc(L.keyOf(c))}”>${t('common.delete')}</button>
          </div>
        </div>`).join('')}
      </section>` : `<div class=”qz-empty”>${t('cat.empty')}</div>`;
  } else if (manageTab === 'tags') {
    const tags = [...new Set([...state.tags, ...state.transactions.flatMap(txn => txn.tags)])];
    content.innerHTML = `<p class=”small hz-muted” style=”margin:0”>${t('cat.tags.note')}</p>
      ${tags.length ? `<section class=”hz-card hz-card--flush” style=”padding:2px 20px”>${tags.map(tag => `<div style=”display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--line)”>
        <div style=”flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px”>
          <strong style=”font:600 15px/20px var(--font-sans)”>${esc(tag)}</strong>
          <span class=”small hz-muted”>${esc(t('common.transactions', {n: state.transactions.filter(txn=>txn.tags.includes(tag)).length}))}</span>
        </div>
        <div style=”display:flex;gap:6px”>
          <button class=”hz-btn hz-btn--secondary hz-btn--sm” type=”button” data-tag-edit=”${esc(tag)}”>${t('common.rename')}</button>
          <button class=”hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm” type=”button” data-tag-delete=”${esc(tag)}”>${t('cat.removedtag')}</button>
        </div>
      </div>`).join('')}</section>` : `<div class=”qz-empty”>${t('cat.tags.empty')}</div>`}`;
  } else if (manageTab === 'templates') {
    content.innerHTML = `<p class=”small hz-muted” style=”margin:0”>${t('cat.templates.note')}</p>
      ${state.templates.length ? `<section class=”hz-card hz-card--flush” style=”padding:2px 20px”>${state.templates.map(tpl => `<div style=”display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--line)”>
        <div style=”flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px”>
          <strong style=”font:600 15px/20px var(--font-sans)”>${esc(tpl.name)}</strong>
          <span class=”small hz-muted”>${esc(flowNames[tpl.entry.flow]||'')} · ${esc(tpl.entry.category)} · ${money(Math.abs(tpl.entry.amount), tpl.entry.currency)}</span>
        </div>
        <div style=”display:flex;gap:6px;flex-wrap:wrap”>
          <button class=”hz-btn hz-btn--primary hz-btn--sm” type=”button” data-template-use=”${esc(tpl.id)}”>${t('side.new')}</button>
          <button class=”hz-btn hz-btn--secondary hz-btn--sm” type=”button” data-template-edit=”${esc(tpl.id)}”>${T.lang()==='en'?'Edit template':'编辑模板'}</button>
          <button class=”hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm” type=”button” data-template-delete=”${esc(tpl.id)}”>${t('common.delete')}</button>
        </div>
      </div>`).join('')}</section>` : `<div class=”qz-empty”>${t('cat.templates.empty')}</div>`}`;
  } else {
    const exact = Object.entries(state.exactRules||{}).map(([name, category]) => ({kind:'merchant', name, category}));
    const keywords = Object.entries(state.rules||{}).map(([name, category]) => ({kind:'keyword', name, category}));
    content.innerHTML = `<p class=”small hz-muted” style=”margin:0”>${t('cat.rules.note')}</p>
      ${(exact.length+keywords.length) ? `<section class=”hz-card hz-card--flush” style=”padding:2px 20px”>${[...exact, ...keywords].map(rule => `<div style=”display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--line)”>
        <div style=”flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px”>
          <strong style=”font:600 15px/20px var(--font-sans);font-family:var(--font-sans)”>${esc(rule.name)}</strong>
          <span class=”small hz-muted”>${rule.kind==='merchant'?t('cat.matchtype.merchant'):t('cat.matchtype.keyword')} → ${esc(rule.category)}</span>
        </div>
        <div style=”display:flex;gap:6px”>
          <button class=”hz-btn hz-btn--secondary hz-btn--sm” type=”button” data-rule-edit=”${esc(rule.name)}” data-rule-kind=”${rule.kind}”>${t('common.edit')}</button>
          <button class=”hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm” type=”button” data-rule-delete=”${esc(rule.name)}” data-rule-kind=”${rule.kind}”>${t('common.delete')}</button>
        </div>
      </div>`).join('')}</section>` : `<div class=”qz-empty”>${t('cat.rules.empty')}</div>`}`;
  }
}
function chooseManageNew() {
  if (serverLedgerMode()) {
    if (categorySaving) return;
    categoryMappingDrafts = {};
    beginCofferRuleEdit();
    return;
  }
  if (manageTab==='categories') editCategory();
  else if (manageTab==='tags') editTag();
  else if (manageTab==='rules') editRule();
  else { openEntry(); const check = $('#addForm')?.elements.saveTemplate; if (check) check.checked = true; toast(t('cat.templates.usehint')); }
}

// =========================================================
// 6. 账户
// =========================================================
function renderAccounts() {
  const body = $('#accountsBody');
  if (!body) return;
  const date = $('#balanceDate')?.value || today();
  const accounts = L.balances(state.accounts, state.transactions, date);
  const currencies = [...new Set(accounts.map(a => a.currency))];
  const assetHtml = currencies.map(c => renderKpi({
    icon: 'coins', label: `${c} · ${T.lang()==='en'?'accounts total':'账户合计'}`,
    value: money(L.sum(accounts.filter(a => a.currency===c).map(a => a.balance)), c),
    foot: `${accounts.filter(a=>a.currency===c).length} ${T.lang()==='en'?'accounts':'个账户'} · ${T.lang()==='en'?'as of':'截至'} ${esc(date)}`,
  })).join('') || renderKpi({ icon:'coins', label:t('acct.title'), value:T.lang()==='en'?'No accounts':'暂无账户', foot:t('acct.new2') });

  const kindIcon = { '现金':'coins', '银行':'landmark', '微信':'wallet', '支付宝':'wallet', '电子钱包':'wallet', '信用卡':'credit-card', '投资':'trending-up', '其他':'ellipsis' };
  body.innerHTML = `
    <div class="hz-kpis">${assetHtml}</div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      <label class="qz-field" style="max-width:220px"><span class="qz-label">${t('acct.openingdate')}</span><input class="hz-input" type="date" id="balanceDate" value="${esc(date)}"></label>
    </div>
    <div class="qz-viewbody" id="accountCards">
      ${accounts.length ? accounts.map(a => renderAccountCard(a, date)).join('') : `<div class="hz-empty">${t('acct.empty')}</div>`}
    </div>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="secH">
      <h2 class="heading" id="secH">${t('acct.security')}</h2>
      ${(() => {
        const user = authMode.required ? (localDevMode ? window.QingZhangLocalDevAuth?.currentUser() : window.QingZhangAuth?.currentUser()) : null;
        if (!user) return `<p class="small hz-muted" style="margin:0">${t('acct.security.local')}</p>`;
        if (localDevMode) return `<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
          <span class="hz-avatar hz-avatar--lg">${esc((user.name||user.email||'用').slice(0,1))}</span>
          <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px">
            <strong style="font:600 16px/22px var(--font-sans)">${esc(user.name||t('common.demo.user'))}</strong>
            <span class="small hz-muted">${esc(user.email)} · ${T.lang()==='en'?'Local dev identity, data lives in project files':'本地开发身份，数据保存在项目文件中'}</span>
          </div>
          <button class="hz-btn hz-btn--secondary" type="button" id="accountSwitchUser"><span class="hz-i hz-i--users" aria-hidden="true"></span>${t('top.switchuser')}</button>
        </div>
        <p class="small hz-muted" style="margin:0">${t('acct.security.localdev')}</p>`;
        return `<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
          <span class="hz-avatar hz-avatar--lg">${esc((user.email||'用').slice(0,1).toUpperCase())}</span>
          <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px">
            <strong style="font:600 16px/22px var(--font-sans)">${esc(user.email)}</strong>
            <span class="small hz-muted">${syncMode==='cloud'?t('top.storage.cloud'):t('top.storage')}</span>
          </div>
          <button class="hz-btn hz-btn--secondary" type="button" id="accountSignOut"><span class="hz-i hz-i--log-out" aria-hidden="true"></span>${t('top.logout')}</button>
        </div>`;
      })()}
      <div class="hz-sep"></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between">
        <span class="small hz-muted">${T.lang()==='en'?`Clears the ${syncMode==='cloud'?'cached book in this browser':'book in this browser'}; ${syncMode==='cloud'?t('acct.clouddelete'):t('acct.unrecoverable')}.`:esc(t('acct.wipe.note', {what: syncMode==='cloud'?t('acct.wipe.what.cloud'):t('acct.wipe.what.local'), warn: syncMode==='cloud'?t('acct.clouddelete'):t('acct.unrecoverable')}))}</span>
        <button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" id="wipeData"><span class="hz-i hz-i--trash-2" aria-hidden="true"></span>${t('acct.wipe')}</button>
      </div>
    </section>`;
  $('#balanceDate')?.addEventListener('change', renderAccounts);
  $('#accountSignOut')?.addEventListener('click', async () => {
    if (!window.QingZhangAuth?.currentUser()) return;
    askConfirm(t('top.logout'), t('acct.signout.note', {email: window.QingZhangAuth.currentUser().email||t('acct.you')}), async () => {
      hideLedger();
      setHidden($('#authLoading'), false);
      await projectSaveQueue;
      await window.QingZhangAuth.signOut();
      projectLedgerEnabled = false; authMode.active = false;
      state = emptyState();
      delete window.QingZhangApp;
      location.assign('/');
    });
  });
  $('#accountSwitchUser')?.addEventListener('click', async () => {
    askConfirm(t('top.switchuser'), t('acct.switchuser.note', {email: window.QingZhangLocalDevAuth?.currentUser()?.email||''}), async () => {
      hideLedger();
      setHidden($('#authLoading'), false);
      await projectSaveQueue;
      await window.QingZhangLocalDevAuth.signOut();
      projectLedgerEnabled = false; authMode.active = false;
      state = emptyState();
      delete window.QingZhangApp;
      KEY = `${BASE_KEY}:signed-out`;
      location.reload();
    });
  });
  $('#wipeData')?.addEventListener('click', () => {
    if (state.demo) { prepareRealData(); saveAndRender(t('acct.demo')); return; }
    if (!state.transactions.length && !state.accounts.length) { toast(t('acct.emptyledger')); return; }
    askConfirm(t('acct.wipeconfirm'), t('acct.wipeconfirm.note', {scope: syncMode==='cloud'?t('acct.wipeconfirm.scope.cloud'):t('acct.wipeconfirm.scope.local'), txns: state.transactions.length, accounts: state.accounts.length}), () => {
      state = { ...emptyState(), categories: L.singleTierLedger({categories: clone(config.categories)}).categories };
      saveAndRender(t('acct.wiped'), 'replace');
      setFilters({});
      switchView('overview');
    });
  });
}
function renderAccountCard(a, date) {
  const rows = state.transactions.filter(t => t.accountId===a.id || t.targetAccountId===a.id);
  const own = rows.filter(t => t.date<=date && t.accountId===a.id);
  const s = L.summary(own);
  const inflow = rows.filter(t => t.date<=date && t.flow==='transfer' && t.targetAccountId===a.id && t.accountId!==a.id).reduce((n,t)=>n+Math.abs(t.targetAmount??t.amount),0);
  const outflow = own.filter(t => t.flow==='transfer' && t.targetAccountId!==a.id).reduce((n,t)=>n+Math.abs(t.amount),0);
  const adjust = own.filter(t => t.flow==='balance').reduce((n,t)=>n+t.amount,0);
  const expect = cents(a.openingBalance)+cents(s.income)-cents(s.expense)+cents(inflow)-cents(outflow)+cents(adjust);
  const diff = cents(a.balance)-expect;
  const kindIcon = { '现金':'coins','银行':'landmark','微信':'wallet','支付宝':'wallet','电子钱包':'wallet','信用卡':'credit-card','投资':'trending-up','其他':'ellipsis' }[a.kind||'其他'] || 'ellipsis';
  const reconcile = diff
    ? `<p class="small" style="margin:0;color:var(--warning)">${esc(t('acct.netassets.note', {adjust: (inflow||outflow)?t('acct.internalmove.full'):'', early: ''}))} = ${money(expect, a.currency)}${a.openingDate&&a.openingDate>date?esc(t('acct.early')):''}</p>`
    : `<p class="small hz-muted" style="margin:0"><span class="hz-status hz-status--ok"><span class="hz-i hz-i--check" aria-hidden="true"></span>${t('acct.confirmmatch')}</span></p>`;
  return `<article class="hz-card ${a.hidden?'hz-card--sunken':''}" style="display:flex;flex-direction:column;gap:12px">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
      <div style="display:flex;gap:14px;align-items:center;min-width:0">
        <span class="hz-cat ${a.kind==='信用卡'?'hz-cat--tide':''}"><span class="hz-i hz-i--${kindIcon}" aria-hidden="true"></span></span>
        <div style="display:flex;flex-direction:column;gap:2px;min-width:0">
          <span class="hz-scope hz-scope--private">${esc(a.currency)} · ${esc(a.kind||t('acct.other'))}${a.hidden?` · ${t('acct.archived')}`:''}</span>
          <strong style="font:600 17px/24px var(--font-sans)">${esc(a.name)}</strong>
          ${a.cardNumber?`<span class="small hz-muted">${a.kind==='信用卡'?t('acct.kind.credit'):t('acct.kind.bank')} ${esc(L.maskedCardNumber(a.cardNumber))}</span>`:''}
        </div>
      </div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:2px">
        <span class="hz-amount figure-lg" style="font-size:26px;line-height:32px">${money(a.balance, a.currency)}</span>
      </div>
    </div>
    <p class="small hz-muted" style="margin:0">${T.lang()==='en'?`Opening ${money(a.openingBalance, a.currency)} · ${rows.length} entries`:`期初 ${money(a.openingBalance, a.currency)} · ${rows.length} 笔流水`}<br>${T.lang()==='en'?`Income ${money(s.income, a.currency)} / spending ${money(s.expense, a.currency)}`:`累计收入 ${money(s.income, a.currency)} / 支出 ${money(s.expense, a.currency)}`}${inflow||outflow?`<br>${T.lang()==='en'?`Transfers in ${money(inflow, a.currency)} / out ${money(outflow, a.currency)} (not counted)`:`转账转入 ${money(inflow, a.currency)} / 转出 ${money(outflow, a.currency)}（不计入收支）`}`:''}${adjust?`<br>${t('acct.recharge')} ${(adjust>0?'+':MINUS)+money(Math.abs(adjust), a.currency)}`:''}</p>
    ${reconcile}
    <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-account-filter="${esc(a.name)}">${t('acct.viewtxns')}</button>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-account-edit="${esc(a.id)}">${t('common.edit')}</button>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-account-hide="${esc(a.id)}">${a.hidden?t('common.restore'):t('common.archive')}</button>
      <button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-account-delete="${esc(a.id)}">${t('common.delete')}</button>
    </div>
  </article>`;
}
function editAccount(id, defaults) {
  const a = state.accounts.find(a => a.id===id);
  // 新建时可用 defaults 预选账户类型（如账户页「添加现金」{kind:'现金'}）；
  // 编辑既有账户时忽略 defaults，仍回显账户当前类型。
  const kindDefault = (!a && defaults && typeof defaults.kind === 'string' && defaults.kind) ? defaults.kind : (a?.kind||'其他');
  openEditor(a?'编辑账户':'新建账户', `    <label class="qz-field"><span class="qz-label">账户名称</span><input class="hz-input" name="name" required maxlength="60" value="${esc(a?.name||'')}"></label>
    <div class="qz-formgrid">
      <label class="qz-field"><span class="qz-label">币种</span><input class="hz-input" name="currency" pattern="[A-Z]{3}" maxlength="3" required value="${esc(a?.currency||'CNY')}" ${a?'readonly':''}></label>
      <label class="qz-field"><span class="qz-label">账户类型</span><select class="hz-select" name="kind">${['现金','银行','微信','支付宝','电子钱包','信用卡','投资','其他'].map(k => option(k,k,kindDefault)).join('')}</select></label>
    </div>
    <label class="qz-field qz-hidden" id="bankCardField"><span class="qz-label">银行卡号（选填）</span><input class="hz-input" name="cardNumber" type="text" inputmode="numeric" autocomplete="off" maxlength="32" placeholder="输入完整银行卡号" value="${esc(a?.cardNumber||'')}"><span class="small hz-muted">只用于本地账户匹配；账户列表仅显示后四位。</span></label>
    <label class="qz-field"><span class="qz-label">期初余额（负债填负数）</span><input class="hz-input" name="openingBalance" type="number" step="0.01" required value="${a?.openingBalance||0}"></label>
    <p class="small hz-muted" style="margin:0">期初余额是账本首笔交易之前的余额。已导入的流水会在此基础上加减。</p>
    <div class="qz-hidden" id="repaymentPolicyFields"><div class="hz-sep"></div>
      <h3 class="heading">信用卡还款偏好</h3>
      <p class="small hz-muted" style="margin:0">默认忽略还款转账，只保留消费、退款和奖励；此模式下信用卡余额不等于银行实际余额。</p>
      <label class="qz-field"><span class="qz-label">导入还款时</span><select class="hz-select" name="repaymentMode">${option('ignore','忽略还款转账', (a?.repaymentPolicy?.mode!=='record')?'ignore':'')}${option('record','记录银行 → 信用卡转账', a?.repaymentPolicy?.mode==='record'?'record':'')}</select></label>
      <label class="qz-field" id="defaultRepaymentAccountField"><span class="qz-label">默认付款银行账户</span><select class="hz-select" name="repaymentAccountId">${option('','请选择付款银行账户', a?.repaymentPolicy?.accountId||'')}${state.accounts.filter(bank => !bank.hidden&&bank.kind==='银行'&&bank.currency===(a?.currency||'CNY')).map(bank => option(bank.id, `${bank.name} · ${bank.currency}`, a?.repaymentPolicy?.accountId||'')).join('')}</select><span class="small hz-muted">账户被归档或删除后，导入时必须重新选择，不会自动换账户。</span></label>
    </div>`, fd => {
    const name = String(fd.get('name')).trim(), currency = String(fd.get('currency')).toUpperCase(), kind = String(fd.get('kind')), opening = Number(fd.get('openingBalance'));
    if (!name || !/^[A-Z]{3}$/.test(currency) || !Number.isFinite(opening)) throw Error('请检查账户名称、币种和余额');
    if (state.accounts.some(x => x!==a && x.name===name && x.currency===currency)) throw Error('已有同名同币种账户');
    const card = ['银行','信用卡'].includes(kind) ? L.cardNumber(fd.get('cardNumber')) : '';
    let repaymentPolicy;
    if (kind === '信用卡') {
      const mode = String(fd.get('repaymentMode')||'ignore'), accountId = String(fd.get('repaymentAccountId')||'');
      if (mode==='record') {
        const bank = state.accounts.find(bank => bank.id===accountId);
        if (!validRepaymentBank(bank, currency)) throw Error('记录信用卡还款需要选择同币种、未归档的默认付款银行账户。');
      }
      repaymentPolicy = { mode, ...(accountId?{accountId}:{}) };
    }
    if (card && state.accounts.some(x => x!==a && x.kind===kind && x.currency===currency && x.cardNumber && L.cardNumber(x.cardNumber)===card)) throw Error('同币种的另一个同类型账户已使用该卡号');
    // R1 收口（第三轮）：提交回调不再走 saveAndRender 的同步路径（localdev
    // 抛「必须使用带 expectedRevision 的异步闭环」+ 原地改 state → 假成功）。
    // 改经 BridgeCommitAccount（actions-legacy 装配的异步 commit）：
    // 校验逐字保留（throw → editor 内联错误，弹窗不关）；mutator 在深拷贝
    // pending 上执行同款变换；成功才提交权威 + toast「账户已保存」。
    const commit = window.QingZhangHzAppLegacyActionsBridgeCommitAccount;
    if (typeof commit === 'function') {
      return commit({
        id,
        fd,
        message: '账户已保存',
      });
    }
    // vm/冒烟宿主未装桥时退回旧同步路径（行为面不变）。
    if (a) {
      state.transactions.forEach(t => { if (t.accountId===a.id) t.account=name; if (t.targetAccountId===a.id) t.targetAccount=name; });
      Object.assign(a, { name, kind, openingBalance: opening });
      if (['银行','信用卡'].includes(kind)) a.cardNumber = card; else delete a.cardNumber;
      if (repaymentPolicy) a.repaymentPolicy = repaymentPolicy; else delete a.repaymentPolicy;
    } else {
      prepareRealData();
      state.accounts.push({ id: uid(), name, currency, kind, ...(kind==='银行'||kind==='信用卡'?{cardNumber:card}:{}), ...(repaymentPolicy?{repaymentPolicy}:{}), openingBalance: opening, hidden: false });
    }
    saveAndRender('账户已保存');
  });
  const kindInput = $('#editorFields select[name="kind"]');
  const currencyInput = $('#editorFields input[name="currency"]'), bankInput = $('#editorFields select[name="repaymentAccountId"]');
  if (kindInput && currencyInput && bankInput) {
    const syncFields = () => {
      const kind = kindInput.value;
      setHidden($('#bankCardField'), !['银行','信用卡'].includes(kind));
      setHidden($('#repaymentPolicyFields'), kind !== '信用卡');
    };
    currencyInput.addEventListener('input', () => {
      const selected = bankInput.value, currency = currencyInput.value.toUpperCase();
      bankInput.innerHTML = option('','请选择付款银行账户')+state.accounts.filter(bank => validRepaymentBank(bank, currency)).map(bank => option(bank.id, `${bank.name} · ${bank.currency}`, selected)).join('');
    });
    kindInput.addEventListener('change', syncFields);
    syncFields();
  }
}

// =========================================================
// 7. 账户共享（组织）
// =========================================================
async function orgFetch(path, options = {}) {
  const response = await fetch(path, {...options, headers: {'Content-Type': 'application/json', ...(await authHeaders()), ...(options.headers || {})}});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.message || `组织请求失败（${response.status}）`);
  return data;
}
function orgUserId() {
  return localDevMode ? (window.QingZhangLocalDevAuth?.currentUser()?.id || null) : (window.QingZhangAuth?.currentUser()?.id || null);
}
function orgError(message) { errorAt('#orgError', message || ''); }
async function renderOrganizations() {
  const controller = window.QingZhangHzAppRouter?.controller;
  if (controller) {
    if (controller.view === 'organizations') await controller.pageFor('organizations').renderOrganizations();
    return;
  }
  const body = $('#organizationsBody');
  if (!body) return;
  if (!orgMode.enabled) {
    body.innerHTML = `<div class="qz-empty">${t('org.notenabled')}</div>`;
    return;
  }
  body.innerHTML = `<p class="qz-formerror" id="orgError" role="alert" hidden></p><div class="qz-viewbody" id="orgContent"><div class="qz-empty">${t('org.loading')}</div></div>`;
  let list;
  try { list = await orgFetch('/api/organizations'); }
  catch (e) { orgError(e.message); return; }
  orgError('');
  const invitations = list.invitations || [];
  const organizations = list.organizations || [];
  // Home「Your groups」卡片读取这里的结果：组织数随刷新更新。
  orgMode.orgCount = organizations;
  if (!orgMode.current && organizations.length) orgMode.current = organizations[0].id;

  body.innerHTML = `
    <p class="qz-formerror" id="orgError" role="alert" hidden></p>
    ${invitations.length ? `<section class="hz-card" aria-label="${t('org.invites')}">
      ${invitations.map(inv => `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)">
        <div style="flex:1;min-width:200px"><strong style="font:600 15px/20px var(--font-sans)">${esc(inv.name)}</strong><span class="small hz-muted" style="display:block">${T.lang()==='en'?`invites you to join as ${inv.role==='admin'?'admin':'member'}`:`邀请你以${inv.role==='admin'?t('role.admin'):t('role.member')}身份加入`}</span></div>
        <div style="display:flex;gap:8px">
          <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-org-accept="${esc(inv.orgId)}">${t('common.join')}</button>
          <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-org-decline="${esc(inv.orgId)}">${t('org.reject')}</button>
        </div>
      </div>`).join('')}
    </section>` : ''}
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      ${organizations.length ? `<div class="hz-seg" role="radiogroup" aria-label="${t('org.pickorg')}">${organizations.map(o => `<button class="hz-seg__item${orgMode.current===o.id?' is-active':''}" type="button" role="radio" aria-checked="${orgMode.current===o.id}" data-org-select="${esc(o.id)}">${esc(o.name)}${o.role==='admin'?` · ${t('role.admin')}`:''}</button>`).join('')}</div>` : `<p class="small hz-muted" style="margin:0">${t('org.empty')}</p>`}
      <div style="margin-left:auto;display:flex;gap:8px">
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="orgRefresh"><span class="hz-i hz-i--refresh-cw hz-i--sm" aria-hidden="true"></span>${t('common.refresh')}</button>
        <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" id="orgCreate"><span class="hz-i hz-i--plus hz-i--sm" aria-hidden="true"></span>${t('org.create')}</button>
      </div>
    </div>
    <div class="qz-viewbody" id="orgMain"></div>`;
  if (!orgMode.current) { $('#orgMain').innerHTML = ''; return; }
  let detail, visible;
  try {
    [detail, visible] = await Promise.all([
      orgFetch(`/api/organizations/${orgMode.current}`),
      orgFetch(`/api/organizations/${orgMode.current}/visible`),
    ]);
    orgMode.detail = detail; orgMode.visible = visible;
  } catch (e) { orgError(e.message); return; }
  const rows = visible.rows || [];
  const byCurrency = {};
  for (const t of rows) {
    const c = t.currency || 'CNY';
    byCurrency[c] = byCurrency[c] || {expense:0, income:0, count:0};
    const s = byCurrency[c];
    if (t.flow==='expense') { s.expense += -t.amount; s.count++; }
    else if (t.flow==='income') { s.income += t.amount; s.count++; }
  }
  const visibleBalances = (visible.accounts||[]).filter(a => a.balance !== null);
  const summaryKpis = [
    ...Object.entries(byCurrency).map(([c, s]) => renderKpi({ icon:'arrow-up-right', label:`${c} · ${T.lang()==='en'?'visible spending':'可见交易支出'}`, value:money(s.expense, c), foot:`${s.count} ${T.lang()==='en'?'visible':'笔可见'} · ${T.lang()==='en'?'income':'收入'} ${money(s.income, c)}` })),
    ...(visibleBalances.length ? Object.entries(visibleBalances.reduce((acc, a) => { acc[a.account.currency||'CNY'] = (acc[a.account.currency||'CNY']||0)+a.balance; return acc; }, {})).map(([c, total]) => renderKpi({ icon:'wallet', label:esc(t('org.overview.kpi', {c})), value:money(total, c), foot:esc(t('org.overview.kpifoot', {n: visibleBalances.length, hidden: (visible.accounts||[]).length>visibleBalances.length?esc(t('org.overview.kpifoothidden', {n: (visible.accounts||[]).length-visibleBalances.length})):''})) })) : []),
  ];
  const tabs = [['overview', t('org.tab.overview')],['transactions', t('org.tab.visible')],['members', t('org.tab.members')]];
  $('#orgMain').innerHTML = `
    <div class="hz-tabs" role="tablist" aria-label="${t('org.orginfo')}">
      ${tabs.map(([v, n]) => `<button class="hz-tab${orgMode.tab===v?' is-active':''}" type="button" role="tab" aria-selected="${orgMode.tab===v}" data-org-tab="${v}">${n}</button>`).join('')}
    </div>
    <span class="small hz-muted">${(visible.accounts||[]).length} ${T.lang()==='en'?'shared accounts':'个共享账户'} · ${rows.length} ${T.lang()==='en'?'visible entries':'笔可见交易'}</span>
    <div class="hz-kpis">${summaryKpis.join('') || renderKpi({ icon:'users', label:t('org.org'), value:t('org.visible.empty'), foot:t('org.visible.empty2') })}</div>
    <div class="qz-viewbody" id="orgTabContent"></div>`;
  renderOrgTab();
}
function orgDetailLabel(visibility) { return visibility==='all'?t('org.visibility.all'):visibility==='filtered'?t('org.visibility.filtered'):t('org.visibility.none'); }
function renderOrgTab() {
  const content = $('#orgTabContent');
  if (!content) return;
  const { detail, visible, tab } = orgMode;
  if (!detail) { content.innerHTML = ''; return; }
  const me = orgUserId();
  const isAdmin = (detail.members||[]).some(m => m.userId===me && m.role==='admin');
  if (tab === 'overview') {
    const groups = (detail.sharings||[]).map(s => ({ s, item: (visible.accounts||[]).find(a => a.ownerId===s.ownerId && a.account && a.account.id===s.accountId) }));
    content.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr));gap:16px">
        ${groups.length ? groups.map(({ s, item }) => `
          <article class="hz-card" style="display:flex;flex-direction:column;gap:10px">
            <span class="hz-scope hz-scope--shared"><span class="hz-i hz-i--users" aria-hidden="true"></span>${esc(s.currency)} · ${esc(s.ownerEmail||t('role.member'))} ${T.lang()==='en'?'shares':'共享'}</span>
            <strong style="font:600 17px/24px var(--font-sans)">${esc(s.accountName)}</strong>
            <span class="hz-amount figure-lg" style="font-size:24px;line-height:30px">${s.balanceVisibility==='visible'&&item?money(item.balance, s.currency):t('org.balhidden')}</span>
            <p class="small hz-muted" style="margin:0">${T.lang()==='en'?'Details: ':''}${orgDetailLabel(s.detailVisibility)}${s.detailVisibility==='filtered'?'（' + (s.filterMode==='existing'?t('org.onlyexisting'):t('org.share.future'))+'）':''}${item?` · ${esc(T.lang()==='en'?`${item.rows.length} visible`:`可见 ${item.rows.length} 笔`)}`:''}</p>
            ${s.ownerId===me?`<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:auto">
              <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-org-edit-share="${esc(s.accountId)}">${t('org.members.adjust')}</button>
              <button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-org-unshare="${esc(s.accountId)}">${t('org.members.stop')}</button>
            </div>`:''}
          </article>`).join('') : `<div class="qz-empty" style="grid-column:1/-1">${t('org.members.empty')}</div>`}
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="hz-btn hz-btn--secondary" type="button" id="orgShareNew"><span class="hz-i hz-i--share-2" aria-hidden="true"></span>${t('org.share.new')}</button>
        ${isAdmin?`<button class="hz-btn hz-btn--secondary" type="button" id="orgInvite"><span class="hz-i hz-i--user-plus" aria-hidden="true"></span>${t('org.members.invite')}</button>`:''}
        <button class="hz-btn hz-btn--ghost" type="button" id="orgAnalyze"><span class="hz-i hz-i--chart-pie" aria-hidden="true"></span>${T.lang()==='en'?'Analyze visible entries':'分析可见交易'}</button>
      </div>`;
  } else if (tab === 'transactions') {
    const rows = (visible.rows||[]).slice().sort((a,b) => (b.time||'').localeCompare(a.time||''));
    content.innerHTML = rows.length ? `
      <div class="hz-tablewrap">
        <table class="hz-table">
          <thead><tr><th>${t('tx.col.txncat')}</th><th>${t('tx.col.date')}</th><th>${T.lang()==='en'?'Account / sharer':'账户 / 共享者'}</th><th class="is-num">${t('tx.col.amount')}</th></tr></thead>
          <tbody>
            ${rows.slice(0, 200).map(row => {
              const flow = row.flow || (row.amount>0?'income':'expense');
              const amountCls = flow==='income'?' hz-amount--in':'';
              const sign = flow==='income'?'+':row.amount<0?MINUS:'+';
              return `<tr>
                <td><strong style="font-weight:600">${esc(row.merchant)}</strong><span class="small hz-muted" style="display:block">${esc(row.category||t('common.unclassified'))}</span></td>
                <td>${esc(row.date)}<span class="small hz-muted" style="display:block">${esc(clockOfFull(row.time))}</span></td>
                <td>${esc(row.account||'')}${row.sharedBy?`<span class="small hz-muted" style="display:block">${esc(row.sharedBy)}</span>`:''}</td>
                <td class="is-num"><span class="hz-amount${amountCls}">${sign}${money(Math.abs(row.amount), row.currency||'CNY')}</span></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
      ${rows.length>200?`<p class="small hz-muted" style="margin:0">${esc(t('org.visible.recent', {n: rows.length}))}</p>`:''}` : `<div class="qz-empty">${t('org.visible.none')}</div>`;
  } else {
    const mySharings = (detail.sharings||[]).filter(s => s.ownerId===me);
    content.innerHTML = `
      <section class="hz-card hz-card--flush" style="padding:2px 20px" aria-labelledby="orgMembersH">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 2px 4px"><h2 class="heading" id="orgMembersH">${T.lang()==='en'?'Members':'成员'}</h2><span class="small hz-muted">${(detail.members||[]).length} ${T.lang()==='en'?'people':'人'}</span></div>
        ${(detail.members||[]).map(m => `<div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--line)">
          <span class="hz-avatar hz-avatar--sm">${esc((m.email||'U').slice(0,1).toUpperCase())}</span>
          <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px">
            <strong style="font:600 15px/20px var(--font-sans)">${esc(m.email)}</strong>
            <span class="small hz-muted">${m.role==='admin'?t('role.admin'):t('role.member')} · ${m.status==='active'?t('status.active'):t('status.waiting')}${m.joinedAt?` · ${esc(new Date(m.joinedAt).toLocaleDateString(localeOf()))}`:''}</span>
          </div>
          ${isAdmin&&m.userId!==me?`<button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-org-remove="${esc(m.userId)}">${t('common.remove')}</button>`:m.userId===me?`<button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" id="orgLeave">${t('org.leave')}</button>`:''}
        </div>`).join('')}
      </section>
      <section class="hz-card hz-card--flush" style="padding:2px 20px" aria-labelledby="orgShareH">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 2px 4px"><h2 class="heading" id="orgShareH">${t('org.members.mine')}</h2><span class="small hz-muted">${mySharings.length} ${T.lang()==='en'?'accounts':'个'}</span></div>
        ${mySharings.length ? mySharings.map(s => `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--line)">
          <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px">
            <strong style="font:600 15px/20px var(--font-sans)">${esc(s.accountName)}</strong>
            <span class="small hz-muted">${T.lang()==='en'?'Details':'明细'} ${orgDetailLabel(s.detailVisibility)} · ${T.lang()==='en'?'balance':'余额'} ${s.balanceVisibility==='visible'?t('org.visibility.visible.short'):t('org.visibility.none.short')} · ${s.filterMode==='existing'?t('org.onlyexisting'):t('org.share.future2')}</span>
          </div>
          <div style="display:flex;gap:6px">
            <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-org-edit-share="${esc(s.accountId)}">${t('common.adjust')}</button>
            <button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-org-unshare="${esc(s.accountId)}">${t('common.stop')}</button>
          </div>
        </div>`).join('') : `<p class="small hz-muted" style="padding:12px 0;margin:0">${t('org.share.mine.empty')}</p>`}
        <div style="padding:12px 0"><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="orgShareNew"><span class="hz-i hz-i--plus hz-i--sm" aria-hidden="true"></span>${t('org.share.new')}</button></div>
      </section>
      ${detail.inviteCode?`<section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="orgInviteH">
        <h2 class="heading" id="orgInviteH">${t('org.invitecode')}</h2>
        <span class="hz-address"><span>${esc(detail.inviteCode)}</span></span>
        <p class="small hz-muted" style="margin:0">${t('org.create.codehint')}</p>
      </section>`:''}`;
  }
}
async function orgCreate() {
  const accounts = state.accounts.filter(a => !a.hidden);
  const ownerId = orgUserId(), originHash = location.hash;
  const completed = new Set();
  let expectedOrg = orgMode.current, membership = null, closed = false;

  function current() {
    return !closed && editorSubmit === submit && orgUserId() === ownerId
      && orgMode.current === expectedOrg && location.hash === originHash;
  }
  function requireCurrent() {
    if (!ownerId || !current()) throw Error(t('org.share.refresh'));
  }
  async function submit(fd) {
    requireCurrent();
    if (!membership) {
      const name = String(fd.get('name')||'').trim(), code = String(fd.get('code')||'').trim();
      if (!code && !name) throw Error(t('org.create.entername'));
      const result = code
        ? await orgFetch('/api/organizations/join-with-code', { method:'POST', body:JSON.stringify({code}) })
        : await orgFetch('/api/organizations', { method:'POST', body:JSON.stringify({name}) });
      requireCurrent();
      membership = { id:code ? result.orgId : result.id, name:result.name, joined:Boolean(code), inviteCode:result.inviteCode };
      expectedOrg = orgMode.current = membership.id;
      $('#editorForm [name="name"]').readOnly = true;
      $('#editorForm [name="code"]').readOnly = true;
    }
    const { failed } = await orgSubmitSharing(fd, membership.id, accounts, {completed, requireCurrent});
    requireCurrent();
    if (failed.length) {
      // 已保存的账户保留原设置，重试时只提交失败的选择。
      const selected = new Set(orgSharingTargets(fd));
      for (const input of $$('#editorForm [name="accountIds"]')) {
        if (completed.has(input.value) || !selected.has(input.value)) input.disabled = true;
      }
      const button = $('#editorForm button[type="submit"]');
      button.textContent = t('org.share.retry');
      throw Error(t('org.share.retryfailed', {name:membership.name, saved:completed.size})+'\n'+failed.join('\n'));
    }
    const extra = completed.size ? t('org.share.countdone', {n:completed.size}) : '';
    toast(t(membership.joined ? 'org.join.done' : 'org.create.done', {name:membership.name, code:membership.inviteCode, extra}));
  }
  openEditor(t('org.create'), `
    <label class="qz-field"><span class="qz-label">${t('org.create.name')}</span><input class="hz-input" name="name" maxlength="60" placeholder="${esc(t('org.create.name.placeholder'))}"></label>
    <label class="qz-field"><span class="qz-label">${t('org.create.code')}</span><input class="hz-input" name="code" maxlength="6" placeholder="${esc(t('org.create.code.placeholder'))}"></label>
    ${orgShareFieldsHtml(accounts, [])}`, submit);
  editorModalCloseHook = () => {
    const showSaved = membership && current();
    closed = true;
    if (showSaved) {
      const router = window.QingZhangHzAppRouter?.router;
      if (!router?.navigate({view:'organizations', params:{orgId:membership.id}})) void renderOrganizations();
    }
  };
  bindOrgSharePreview(accounts);
}
// 共享字段（多选账户 + 统一权限设置），markup 换成 hz 风格，语义与 app.js 相同。
function orgShareFieldsHtml(accounts, sharings, current = {}, accountLabel = null) {
  const sharingsOf = id => sharings.filter(s => s.accountId===id);
  if (!accounts.length) return `<p class="small hz-muted" style="margin:0">${t('org.share.emptyaccounts')}</p>`;
  return `<div id="orgSharingFields" class="qz-viewbody" style="gap:14px">
    <div class="qz-field">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="qz-label">${esc(accountLabel || t('org.share.account'))}</span>
        <span style="display:flex;gap:6px">
          <button type="button" class="hz-textbtn" id="orgCheckAll">${t('common.selectall')}</button>
          <button type="button" class="hz-textbtn" id="orgCheckNone">${t('common.selectnone')}</button>
        </span>
      </div>
      <div class="qz-viewbody" style="gap:8px">
        ${accounts.map(a => `<label class="qz-checkrow" style="align-items:center"><input class="hz-check" type="checkbox" name="accountIds" value="${esc(a.id)}"${sharingsOf(a.id).length?' checked':''}><span class="small" style="display:flex;flex-direction:column"><strong style="font:600 15px/20px var(--font-sans)">${esc(a.name)}</strong><span class="small hz-muted">${esc(a.currency)} · ${esc(a.kind||t('acct.title'))}${sharingsOf(a.id).length?` · ${t('org.share.tagged', {n: 1}).replace(' 1','')}已共享`:''}</span></span></label>`).join('')}
      </div>
    </div>
    ${orgSharePermissionFields(current)}
  </div>`;
}
function orgSharePermissionFields(current = {}) {
  const tagOptions = [...new Set(state.transactions.flatMap(txn => txn.tags||[]))];
  return `<div class="qz-field"><span class="qz-label">${T.lang()==='en'?'Entry details':'交易明细'}</span>
    <div class="hz-seg" role="radiogroup" aria-label="${t('org.share.detailvis')}">
      <label><input type="radio" name="detail" value="none" ${current.detail_visibility==='none'?'checked':''}><span class="hz-seg__item">${t('org.share.detail.none')}</span></label>
      <label><input type="radio" name="detail" value="all" ${!current.detail_visibility||current.detail_visibility==='all'?'checked':''}><span class="hz-seg__item">${t('org.share.detail.all')}</span></label>
      <label><input type="radio" name="detail" value="filtered" ${current.detail_visibility==='filtered'?'checked':''}><span class="hz-seg__item">${T.lang()==='en'?'By filter':'按条件'}</span></label>
    </div></div>
  <div class="qz-field qz-hidden" id="orgFilterSection"><span class="qz-label">${t('org.share.conditions')}</span>
    <div class="qz-formgrid">
      <label class="qz-field"><span class="qz-label">${t('filter.tags')}</span><select class="hz-select" name="tag"><option value="all">${t('filter.alltags')}</option>${tagOptions.map(tag => option(tag,tag,current.filter_json?.tag||'all')).join('')}</select></label>
      <label class="qz-field"><span class="qz-label">${t('flow.mixed')}</span><select class="hz-select" name="flow"><option value="all">${t('org.share.alltypes')}</option>${['expense','income','transfer','balance'].map(f => option(f,flowNames[f],current.filter_json?.flow||'all')).join('')}</select></label>
      <label class="qz-field"><span class="qz-label">${t('filter.min')}</span><input class="hz-input" type="number" name="min" min="0" step="0.01" placeholder="${T.lang()==='en'?'No limit':'不限'}" value="${esc(current.filter_json?.min??'')}"></label>
      <label class="qz-field"><span class="qz-label">${t('filter.max')}</span><input class="hz-input" type="number" name="max" min="0" step="0.01" placeholder="${T.lang()==='en'?'No limit':'不限'}" value="${esc(current.filter_json?.max??'')}"></label>
      <label class="qz-field"><span class="qz-label">${t('org.share.merchantkw')}</span><input class="hz-input" name="merchant" placeholder="${esc(t('org.share.merchantkw.note'))}" value="${esc(current.filter_json?.search??'')}"></label>
    </div></div>
  <div class="qz-field"><span class="qz-label">${t('org.share.timerange')}</span>
    <div class="hz-seg" role="radiogroup" aria-label="${t('org.share.timerange')}">
      <label><input type="radio" name="mode" value="rolling" ${current.filter_mode!=='existing'?'checked':''}><span class="hz-seg__item">${t('org.share.future2')}</span></label>
      <label><input type="radio" name="mode" value="existing" ${current.filter_mode==='existing'?'checked':''}><span class="hz-seg__item">${t('org.onlyexisting')}</span></label>
    </div></div>
  <div class="qz-field"><span class="qz-label">${t('org.share.balance')}</span>
    ${window.QingZhangProductUI.balanceChoice(current.balance_visibility||'none')}</div>
  <p class="small hz-muted" id="orgSharePreview" style="margin:0">${t('org.share.preview')}</p>`;
}
function orgSharingTargets(fd) {
  const single = fd.get('accountId');
  return [...new Set(single ? [String(single), ...fd.getAll('extraIds')] : fd.getAll('accountIds'))];
}
function orgSharingSettings(fd) {
  const detail = String(fd.get('detail')||'none');
  return {
    detail_visibility: detail,
    balance_visibility: String(fd.get('balance')||'none'),
    filter_mode: String(fd.get('mode')||'rolling'),
    filter_json: detail==='filtered' ? {
      tag: String(fd.get('tag')||'all'), flow: String(fd.get('flow')||'all'),
      min: String(fd.get('min')||''), max: String(fd.get('max')||''), search: String(fd.get('merchant')||''),
    } : null,
  };
}
async function orgSubmitSharing(fd, orgId, accounts, {completed, requireCurrent} = {}) {
  const settings = orgSharingSettings(fd), me = orgUserId();
  let saved = 0;
  const failed = [];
  for (const accountId of orgSharingTargets(fd)) {
    if (completed?.has(accountId)) continue;
    requireCurrent?.();
    const body = { org_id: orgId, owner_id: me, account_id: accountId, ...settings };
    try {
      await orgFetch('/api/organizations/'+orgId+'/sharings', { method:'POST', body:JSON.stringify(body) });
      completed?.add(accountId);
      saved++;
    }
    catch (e) { failed.push((accounts.find(a => a.id===accountId)?.name||accountId)+'：'+e.message); }
  }
  return { saved, failed };
}
async function orgApplyShareFields(fd, orgId, accounts) {
  if (!orgSharingTargets(fd).length) return '，尚未共享账户';
  const { saved, failed } = await orgSubmitSharing(fd, orgId, accounts);
  if (failed.length) throw Error('组织已保存，但共享失败：\n'+failed.join('；'));
  return '，已共享 '+saved+' 个账户';
}
function bindOrgSharePreview(accounts) {
  const fields = $('#orgSharingFields');
  if (!fields) return;
  const sync = () => {
    const fd = new FormData($('#editorForm'));
    const settings = orgSharingSettings(fd);
    const filterSection = fields.querySelector('#orgFilterSection');
    if (filterSection) setHidden(filterSection, settings.detail_visibility !== 'filtered');
    const chosen = orgSharingTargets(fd).map(id => accounts.find(a => a.id===id)).filter(Boolean);
    const rows = state.transactions.filter(txn => chosen.some(a => txn.accountId===a.id || txn.targetAccountId===a.id));
    const count = settings.detail_visibility==='all' ? rows.length : settings.detail_visibility==='filtered' ? L.filter(rows, settings.filter_json, state.categories).length : 0;
    const visible = settings.balance_visibility==='visible';
    const balances = visible ? L.balances(state.accounts, state.transactions) : [];
    const balanceText = visible ? (chosen.length===1 ? money(balances.find(a => a.id===chosen[0].id)?.balance, chosen[0].currency) : t('org.share.currentbal')) : t('org.share.balance.none');
    const preview = fields.querySelector('#orgSharePreview');
    if (preview) preview.textContent = chosen.length ? t('org.share.willsee', {detail: `${chosen.length} ${T.lang()==='en'?'accounts':'个账户'} · ${T.lang()==='en'?'members will see':'成员将看到'}：${count} ${T.lang()==='en'?'entries':'笔交易'} · ${balanceText}`}) : t('org.share.preview');
  };
  fields.querySelector('#orgCheckAll')?.addEventListener('click', () => { fields.querySelectorAll('input[name="accountIds"]').forEach(i => { i.checked = true; }); sync(); });
  fields.querySelector('#orgCheckNone')?.addEventListener('click', () => { fields.querySelectorAll('input[name="accountIds"]').forEach(i => { i.checked = false; }); sync(); });
  fields.addEventListener('change', sync);
  fields.addEventListener('input', sync);
  sync();
}
async function orgSaveSharing(accountId) {
  const orgId = orgMode.current, me = orgUserId();
  const mine = (orgMode.detail?.sharings||[]).filter(s => s.ownerId===me);
  const accounts = state.accounts.filter(a => !a.hidden);
  const existing = accountId && mine.find(s => s.accountId===accountId);
  const account = existing && accounts.find(a => a.id===accountId);
  const unshared = accounts.filter(a => !mine.some(s => s.accountId===a.id));
  if (!orgId || !me || (accountId && !account)) throw Error(t('org.share.refresh'));
  if (!existing && !unshared.length) throw Error(t('org.share.noshareable'));
  const current = existing ? { detail_visibility:existing.detailVisibility, balance_visibility:existing.balanceVisibility, filter_json:existing.filter, filter_mode:existing.filterMode } : {};
  const fields = existing ? `<div id="orgSharingFields" class="qz-viewbody" style="gap:14px">
    <div class="qz-field"><span class="qz-label">${t('filter.account')}</span><strong>${esc(account.name)} · ${esc(account.currency)}</strong><input type="hidden" name="accountId" value="${esc(account.id)}"></div>
    ${unshared.length?`<div class="qz-field"><span class="qz-label">${t('org.share.applysame')}</span>
      <div class="qz-viewbody" style="gap:8px">
        ${unshared.map(a => `<label class="qz-checkrow"><input class="hz-check" type="checkbox" name="extraIds" value="${esc(a.id)}"><span class="small" style="display:flex;flex-direction:column"><strong style="font:600 15px/20px var(--font-sans)">${esc(a.name)}</strong><span class="small hz-muted">${esc(a.currency)} · ${esc(a.kind||t('acct.title'))}</span></span></label>`).join('')}
      </div></div>`:''}
    ${orgSharePermissionFields(current)}
  </div>` : orgShareFieldsHtml(unshared, [], {}, t('org.share.account2'));
  openEditor(t(existing ? 'org.share.adjust' : 'org.share.new'), fields, async fd => {
    if (orgUserId()!==me || orgMode.current!==orgId) throw Error(t('org.share.refresh'));
    if (!orgSharingTargets(fd).length) throw Error(t('org.share.pickone'));
    const { saved, failed } = await orgSubmitSharing(fd, orgId, accounts);
    if (failed.length) throw Error(t('org.share.partialfailed', {saved})+'\n'+failed.join('；'));
    toast(t(existing ? 'org.share.saved' : 'org.share.saved.simple', {n:saved}));
    await renderOrganizations();
  });
  bindOrgSharePreview(accounts);
}
function orgUnshare(accountId) {
  const orgId = orgMode.current, me = orgUserId();
  const sharing = orgMode.detail?.sharings?.find(s => s.ownerId===me && s.accountId===accountId);
  if (!sharing || !orgId || !me) throw Error(t('org.share.refresh'));
  const name = sharing.accountName;
  askConfirm(t('org.share.stop'), T.lang()==='en'?`Members will no longer see anything from “${name}”.`:`成员将不再看到「${name}」的任何数据。`, async () => {
    if (orgUserId()!==me || orgMode.current!==orgId) throw Error(t('org.share.refresh'));
    await orgFetch(`/api/organizations/${orgId}/unshare`, {method:'POST', body:JSON.stringify({accountId})});
    await renderOrganizations();
  });
}
function orgShareNewPrompt() {
  const accounts = state.accounts.filter(a => !a.hidden);
  if (!accounts.length) return;
  openEditor(t('org.share.new'), orgShareFieldsHtml(accounts, []), async fd => {
    const shareResult = await orgApplyShareFields(fd, orgMode.current, accounts);
    toast(t('org.share.saved2', {extra: shareResult}));
    await renderOrganizations();
  }, t('org.share.save'));
  bindOrgSharePreview(accounts, []);
}
function orgRemoveMember(userId) {
  const member = orgMode.detail?.members?.find(m => m.userId===userId);
  askConfirm(t('org.share.remove'), t('org.share.removenote2', {who: member?.email||(T.lang()==='en'?'this member':'该成员')}), async () => {
    await orgFetch(`/api/organizations/${orgMode.current}/remove-member`, { method:'POST', body: JSON.stringify({userId}) });
    await renderOrganizations();
  });
}

// =========================================================
// 7b. Together · Group 分账（群组）
// =========================================================
// groups 接口复用组织同款带 auth 头的 JSON fetch（orgFetch 的语义与错误处理完全一致，
// 组接口用它即可；groupFetch 作为同名导出钩子便于测试）。
const groupFetch = orgFetch;
const G = window.QingZhangGroupSettle;
const GROUP_KIND_LABELS = { trip:'Trip', home:'Home', event:'Event', gift:'Gift', other:'Other' };
const initialsOf = text => String(text || 'U').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || 'U';
async function renderTogether() {
  const body = $('#togetherBody');
  if (!body) return;
  body.innerHTML = `<div class="qz-empty">${t('together.loading')}</div>`;
  for (const id of ['togetherJoinBtn', 'togetherNewBtn']) {
    const button = $('#' + id);
    if (button) { button.hidden = !serverLedgerMode(); button.classList.toggle('qz-hidden', !serverLedgerMode()); }
  }
  if (!serverLedgerMode()) {
    let orgsCloud;
    try { orgsCloud = await orgFetch('/api/organizations'); }
    catch (e) { body.innerHTML = `<p class="qz-formerror" role="alert">${esc(e.message)}</p>`; return; }
    const orgListCloud = orgsCloud.organizations || [];
    groupMode.groupCount = [];       // cloud 无分账后端：明确为 0，不用「未加载」占位
    groupMode.inviteCount = 0;
    const orgCardsCloud = orgListCloud.map(o => `
      <button class="hz-card hz-card--link" type="button" data-view="organizations" style="border:1px solid var(--line);padding:16px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px;text-align:left;font:inherit;color:inherit;cursor:pointer">
        <span style="display:flex;flex-direction:column;gap:4px"><strong style="font:600 15px/20px var(--font-sans)">${esc(o.name)}</strong><span class="small hz-muted">Community · ${o.role === 'admin' ? t('role.admin') : t('role.member')}</span></span>
        <span class="small hz-muted" style="display:flex;align-items:center;gap:6px">${t('org.title')}<span class="hz-i hz-i--chevron-right hz-i--sm" aria-hidden="true"></span></span>
      </button>`).join('');
    body.innerHTML = `
      <section class="hz-card" aria-label="${T.lang()==='en'?'Group splitting availability':'分账可用性'}" style="padding:16px 20px;display:flex;gap:12px;align-items:flex-start">
        <span class="hz-i hz-i--info" aria-hidden="true" style="margin-top:2px"></span>
        <div style="display:flex;flex-direction:column;gap:4px">
          <strong style="font:600 15px/20px var(--font-sans)">${T.lang()==='en'?'Group splitting requires a connected account':'分账需要连接账号'}</strong>
          <span class="small hz-muted">${T.lang()==='en'?'This deployment has no group backend. Communities below remain fully usable.':'登录支持分账的账号后，可查看群组与邀请。'}</span>
        </div>
      </section>
      <section style="display:flex;flex-direction:column;gap:14px" aria-labelledby="togetherCommsH">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="title-sm" id="togetherCommsH">${T.lang()==='en'?'Communities':'社区'}</h2><span class="hz-count hz-count--quiet">${orgListCloud.length}</span></div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:14px">
          ${orgCardsCloud || `<div class="qz-empty" style="grid-column:1/-1">${t('together.orgs.empty')}</div>`}
        </div>
      </section>`;
    updateInboxBadge();
    return;
  }
  let groups, orgs;
  try { [groups, orgs] = await Promise.all([groupFetch('/api/groups'), orgFetch('/api/organizations')]); }
  catch (e) { body.innerHTML = `<p class="qz-formerror" role="alert">${esc(e.message)}</p>`; return; }
  const groupList = groups.groups || [];
  const invitations = groups.invitations || [];
  const orgList = orgs.organizations || [];
  // Home「Your groups」与 Inbox people chip 读这里的结果。
  groupMode.groupCount = groupList;
  groupMode.inviteCount = invitations.length;
  // KPI：跨组正/负净额合计（元）+ 活跃组数 + 组织数。多币种正负不能直接相加时按主币种（单一币种才相加）。
  const currencies = new Set(groupList.map(g => g.currency || 'CNY'));
  const sameCurrency = currencies.size <= 1;
  const mainCurrency = sameCurrency ? (currencies[Symbol.iterator] ? [...currencies][0] || 'CNY' : 'CNY') : 'CNY';
  const owed = sameCurrency ? groupList.reduce((sum, g) => sum + (Number(g.myNet) > 0 ? Number(g.myNet) : 0), 0) : null;
  const owe = sameCurrency ? groupList.reduce((sum, g) => sum + (Number(g.myNet) < 0 ? -Number(g.myNet) : 0), 0) : null;
  const netTitle = sameCurrency ? '' : t('together.nosum');
  const kpis = `
    <div class="hz-kpis">
      ${renderKpi({ icon:'arrow-down-left', label:t('together.owed'), value: owed === null ? '—' : money(owed, mainCurrency), foot: groupList.length ? esc(t('together.owedfoot', {n: groupList.length})) : t('home.kpi.owed.empty'), footCls: owed > 0 ? 'qz-amount' : '' })}
      ${renderKpi({ icon:'arrow-up-right', label:T.lang()==='en'?'You owe':'你欠的', value: owe === null ? '—' : money(owe, mainCurrency), foot: owe > 0 ? t('together.settleoffline') : t('together.owednone'), footCls: owe > 0 ? 'qz-amount' : '' })}
      ${renderKpi({ icon:'users', label:T.lang()==='en'?'Groups':'群组', value: String(groupList.length), foot: t('together.groups') })}
      ${renderKpi({ icon:'landmark', label:T.lang()==='en'?'Communities':'社区', value: String(orgList.length), foot: t('together.orgs') })}
    </div>`;
  // Groups 卡片区：每组一张 hz-card--link（组名 + kind + 币种 + 成员头像堆 + Trip so far / You are owed|You owe）。
  const groupCards = groupList.map(g => {
    const net = Number(g.myNet) || 0;
    const netText = net > 0 ? `You are owed ${money(net, g.currency)}` : net < 0 ? `You owe ${money(-net, g.currency)}` : 'All settled';
    const avatars = (g.members || []).slice(0, 4).map(m => `<span class="hz-avatar hz-avatar--sm" title="${esc(m.email || '')}">${esc(initialsOf(m.email))}</span>`).join('');
    return `<button class="hz-card hz-card--link" type="button" data-group-open="${esc(g.id)}" style="border:1px solid var(--line);padding:18px 20px;display:flex;flex-direction:column;gap:10px;text-align:left;font:inherit;color:inherit;cursor:pointer">
      <span style="display:flex;justify-content:space-between;align-items:center;gap:12px"><strong style="font:600 17px/24px var(--font-sans)">${esc(g.name)}</strong><span class="hz-scope hz-scope--shared">${esc(GROUP_KIND_LABELS[g.kind] || g.kind || 'Other')} · ${esc(g.currency)}</span></span>
      <span style="display:flex;gap:2px">${avatars}<span class="small hz-muted" style="margin-left:8px;align-self:center">${g.memberCount} ${T.lang()==='en'?'people':'人'}</span></span>
      <span style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><span class="small hz-muted">${g.myRole === 'admin' ? t('org.members.youadmin') : t('role.member')}</span><span class="small" style="color:${net > 0 ? 'var(--inflow)' : 'var(--ink)'};font-weight:600">${netText}</span></span>
    </button>`;
  }).join('');
  // Communities 卡片区：每组织一张（名称 + 成员数 + 查看入口），点卡片跳 organizations 详情。
  const orgCards = orgList.map(o => `
    <button class="hz-card hz-card--link" type="button" data-view="organizations" style="border:1px solid var(--line);padding:16px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px;text-align:left;font:inherit;color:inherit;cursor:pointer">
      <span style="display:flex;flex-direction:column;gap:4px"><strong style="font:600 15px/20px var(--font-sans)">${esc(o.name)}</strong><span class="small hz-muted">Community · ${o.role === 'admin' ? t('role.admin') : t('role.member')}</span></span>
      <span class="small hz-muted" style="display:flex;align-items:center;gap:6px">${t('org.title')}<span class="hz-i hz-i--chevron-right hz-i--sm" aria-hidden="true"></span></span>
    </button>`).join('');
  body.innerHTML = `
    ${kpis}
    ${invitations.length ? `<section class="hz-card" aria-label="${t('together.invites')}">
      ${invitations.map(inv => `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)">
        <div style="flex:1;min-width:200px"><strong style="font:600 15px/20px var(--font-sans)">${esc(inv.name)}</strong><span class="small hz-muted" style="display:block">${t('together.orginvite')}</span></div>
        <div style="display:flex;gap:8px">
          <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-group-accept="${esc(inv.groupId)}">加入</button>
          <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-group-decline="${esc(inv.groupId)}">${T.lang()==='en'?'Not now':'暂不'}</button>
        </div>
      </div>`).join('')}
    </section>` : ''}
    <section style="display:flex;flex-direction:column;gap:14px" aria-labelledby="togetherGroupsH">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="title-sm" id="togetherGroupsH">${T.lang()==='en'?'Groups':'群组'}</h2><span class="hz-count hz-count--quiet">${groupList.length}</span></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:14px">
        ${groupCards || `<div class="qz-empty" style="grid-column:1/-1">${t('together.groups.empty')}</div>`}
        <button class="hz-card" type="button" data-group-new style="border:1.5px dashed var(--line-strong);padding:18px 20px;display:flex;flex-direction:column;gap:6px;align-items:center;justify-content:center;color:var(--ink-muted);background:none;font:inherit;cursor:pointer;min-height:120px">
          <span class="hz-i hz-i--plus" aria-hidden="true"></span><strong style="font:600 15px/20px var(--font-sans)">${t('together.group.new')}</strong><span class="small hz-muted">${t('together.demo.title')}</span>
        </button>
      </div>
    </section>
    <section style="display:flex;flex-direction:column;gap:14px" aria-labelledby="togetherCommsH">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="title-sm" id="togetherCommsH">${T.lang()==='en'?'Communities':'社区'}</h2><span class="hz-count hz-count--quiet">${orgList.length}</span></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:14px">
        ${orgCards || `<div class="qz-empty" style="grid-column:1/-1">${t('together.orgs.empty')}</div>`}
      </div>
    </section>`;
}
let groupDetailCache = null;
async function renderGroup() {
  const body = $('#groupBody');
  if (!body) return;
  const id = groupMode.current;
  if (!id) { body.innerHTML = `<div class="qz-empty">${t('together.group.empty')}</div>`; return; }
  body.innerHTML = `<div class="qz-empty">${t('together.group.loading')}</div>`;
  let detail;
  try { detail = await groupFetch(`/api/groups/${id}`); }
  catch (e) { body.innerHTML = `<p class="qz-formerror" role="alert">${esc(e.message)}</p>`; return; }
  groupDetailCache = detail;
  const title = $('#groupTitle');
  if (title) title.textContent = detail.name || t('together.group');
  const me = orgUserId();
  const currency = detail.currency || 'CNY';
  const memberRow = m => {
    const net = Number(detail.net?.[m.userId]) || 0;
    const state = m.status !== 'active' ? (m.status === 'pending' ? t('status.waiting') : t('status.rejected'))
      : net > 0 ? `is owed ${money(net, currency)}` : net < 0 ? `owes ${money(-net, currency)}` : 'settled';
    return `<div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--line)">
      <span class="hz-avatar hz-avatar--sm">${esc(initialsOf(m.email))}</span>
      <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px">
        <strong style="font:600 15px/20px var(--font-sans)">${esc(m.email)}</strong>
        <span class="small hz-muted">${m.role === 'admin' ? t('role.admin') : t('role.member')}${m.joinedAt ? ` · ${esc(new Date(m.joinedAt).toLocaleDateString(localeOf()))}` : ''}</span>
      </div>
      <span class="small" style="color:${net > 0 ? 'var(--inflow)' : 'var(--ink)'};font-weight:600">${state}</span>
      ${detail.myRole === 'admin' && m.userId !== me && m.status === 'active' ? `<button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-group-remove="${esc(m.userId)}">${t('common.remove')}</button>` : ''}
    </div>`;
  };
  const expenseRow = e => {
    const payer = (detail.members || []).find(m => m.userId === e.paid_by);
    const canDelete = e.created_by === me || detail.myRole === 'admin';
    return `<div class="hz-li" style="align-items:flex-start;flex-wrap:wrap">
      <span class="hz-avatar">${esc(initialsOf(payer?.email || e.paid_by))}</span>
      <span class="hz-li__main" style="min-width:200px"><span class="hz-li__title">${esc(e.description)}</span><span class="hz-li__sub">${esc(payer?.email || e.paid_by)} ${T.lang()==='en'?'paid':'代付'} · ${esc(e.splitSummary)} · ${esc(e.date)}</span></span>
      <span style="display:flex;gap:10px;align-items:center;margin-left:auto">
        <span class="hz-amount qz-amount">${money(e.amount, currency)}</span>
        ${canDelete ? `<button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-group-del-expense="${esc(e.id)}">${t('common.delete')}</button>` : ''}
      </span>
    </div>`;
  };
  // The simplest way to settle：服务端 settlementPath 建议，逐条 Mark as settled。
  const settleRows = (detail.settlePath || []).map((t, index) => {
    const from = (detail.members || []).find(m => m.userId === t.from);
    const to = (detail.members || []).find(m => m.userId === t.to);
    return `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)">
      <span style="flex:1;min-width:220px" class="small">${esc(from?.email || t.from)} pays ${esc(to?.email || t.to)}</span>
      <span class="hz-amount qz-amount" style="font-weight:600">${money(t.amount, currency)}</span>
      <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-group-settle-index="${index}">${T.lang()==='en'?'Mark as settled':'标记已结清'}</button>
    </div>`;
  }).join('');
  // Who paid what：代付人合计条形（renderHbars 复用）。
  const paidBy = new Map();
  for (const e of (detail.expenses || [])) paidBy.set(e.paid_by, (paidBy.get(e.paid_by) || 0) + Number(e.amount) || Number(e.amount));
  const paidGroups = [...paidBy.entries()].map(([uid, amount]) => ({ name: ((detail.members || []).find(m => m.userId === uid)?.email) || uid, amount })).sort((a, b) => b.amount - a.amount);
  const totalPaid = (detail.expenses || []).reduce((sum, e) => sum + Number(e.amount), 0);
  const settlementsHtml = (detail.settlements || []).map(s => {
    const from = (detail.members || []).find(m => m.userId === s.from);
    const to = (detail.members || []).find(m => m.userId === s.to);
    return `<div style="display:flex;align-items:center;gap:12px;padding:8px 0;border-top:1px solid var(--line);flex-wrap:wrap">
      <span class="hz-i hz-i--check-check" aria-hidden="true" style="color:var(--inflow)"></span>
      <span class="small" style="flex:1;min-width:200px">${esc(from?.email || s.from)} → ${esc(to?.email || s.to)} · ${t('together.settleoffline2')}${s.settledAt ? ` · ${esc(new Date(s.settledAt).toLocaleString(localeOf()))}` : ''}</span>
      <span class="hz-amount qz-amount">${money(s.amount, currency)}</span>
    </div>`;
  }).join('');
  body.innerHTML = `
    <div class="hz-kpis">
      ${renderKpi({ icon:'wallet', label:t('together.group.total'), value: money(totalPaid, currency), foot: `${(detail.expenses || []).length} ${T.lang()==='en'?'entries':'笔'}` })}
      ${renderKpi({ icon:'users', label:T.lang()==='en'?'Members':'成员', value: String((detail.members || []).filter(m => m.status === 'active').length), foot: detail.myRole === 'admin' ? t('org.members.youadmin') : t('role.member') })}
    </div>
    <section class="hz-card hz-card--flush" style="padding:2px 20px" aria-labelledby="groupMembersH">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 2px 4px"><h2 class="heading" id="groupMembersH">${T.lang()==='en'?'Members':'成员'}</h2><span class="small hz-muted">${(detail.members || []).length} ${T.lang()==='en'?'people':'人'}</span></div>
      ${(detail.members || []).map(memberRow).join('')}
    </section>
    <section style="display:flex;flex-direction:column;gap:10px" aria-labelledby="groupExpensesH">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px">
        <h2 class="title-sm" id="groupExpensesH">Expenses</h2>
        <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" id="groupAddBtn"><span class="hz-i hz-i--plus hz-i--sm" aria-hidden="true"></span>${t('together.group.expense')}</button>
      </div>
      ${(detail.expenses || []).length ? `<div class="hz-card hz-card--flush" style="overflow:hidden">${(detail.expenses || []).map(expenseRow).join('')}</div>` : `<div class="qz-empty">${t('together.group.expense.empty')}</div>`}
    </section>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:8px" aria-labelledby="groupSettleH">
      <h2 class="heading" id="groupSettleH">The simplest way to settle</h2>
      ${settleRows || `<p class="small hz-muted" style="margin:0">${t('together.group.settle.empty')}</p>`}
    </section>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:8px" aria-labelledby="groupWhoH">
      <h2 class="heading" id="groupWhoH">Who paid what</h2>
      ${renderHbars(paidGroups, totalPaid, currency)}
    </section>
    ${settlementsHtml ? `<section class="hz-card hz-card--flush" style="padding:2px 20px" aria-labelledby="groupHistoryH">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 2px 4px"><h2 class="heading" id="groupHistoryH">Settlements</h2><span class="small hz-muted">${(detail.settlements || []).length} ${T.lang()==='en'?'entries':'笔'}</span></div>
      ${settlementsHtml}
    </section>` : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      ${detail.myRole === 'admin' ? `<button class="hz-btn hz-btn--secondary" type="button" id="groupInviteBtn"><span class="hz-i hz-i--user-plus" aria-hidden="true"></span>${t('together.group.invite')}</button>` : ''}
      <button class="hz-btn hz-btn--ghost hz-btn--danger" type="button" id="groupLeaveBtn">${t('together.group.leave')}</button>
    </div>
    ${detail.inviteCode ? `<p class="small hz-muted" style="margin:0">${t('together.group.invitecode')}:<span class="hz-address"><span>${esc(detail.inviteCode)}</span></span>${t('together.group.invitehint2')}</p>` : ''}`;
}
// Start a group 弹层：name / kind 下拉 / currency 下拉。
function groupNewPrompt() {
  openEditor(t('together.group.new'), `
    <label class="qz-field"><span class="qz-label">${t('together.group.name')}</span><input class="hz-input" name="name" maxlength="40" required placeholder="${esc(t('together.group.name.placeholder'))}"></label>
    <label class="qz-field"><span class="qz-label">${T.lang()==='en'?'Type':'类型'}</span><select class="hz-select" name="kind">${Object.entries(GROUP_KIND_LABELS).map(([k, label]) => option(k, label, 'trip')).join('')}</select></label>
    <label class="qz-field"><span class="qz-label">${t('entry.currency')}</span><select class="hz-select" name="currency">${['CNY','USD','EUR','HKD','JPY','GBP'].map(c => option(c, c, 'CNY')).join('')}</select></label>`, async fd => {
    const body = { name: String(fd.get('name') || '').trim(), kind: String(fd.get('kind') || ''), currency: String(fd.get('currency') || '') };
    const result = await groupFetch('/api/groups', { method: 'POST', body: JSON.stringify(body) });
    groupMode.current = result.id;
    toast(t('together.group.created', {name: result.name, code: result.inviteCode}));
    switchView('group');
    await renderGroup();
  });
}
// Join with a code 弹层：6 位码。
function groupJoinPrompt() {
  openEditor(t('together.join'), `
    <label class="qz-field"><span class="qz-label">${t('together.group.invitecode')}</span><input class="hz-input" name="code" maxlength="6" required inputmode="numeric" placeholder="${esc(t('together.group.invitecode.placeholder'))}"></label>`, async fd => {
    const result = await groupFetch('/api/groups/join-with-code', { method: 'POST', body: JSON.stringify({ code: String(fd.get('code') || '').trim() }) });
    groupMode.current = result.groupId;
    toast(t('together.group.joined', {name: result.name}));
    switchView('group');
    await renderGroup();
  });
}
// Add expense 弹层：金额 / 描述 / paid_by 下拉 / split 模式三选（hz-seg）/ even 勾选 / shares 正整数 / exact 每人金额。
function groupAddExpensePrompt() {
  const detail = groupDetailCache;
  if (!detail) return;
  const members = (detail.members || []).filter(m => m.status === 'active');
  const me = orgUserId();
  const memberOptions = members.map(m => option(m.userId, m.email, m.userId === me ? m.userId : (members[0]?.userId || ''))).join('');
  const memberRows = mode => members.map(m => `
    <label class="qz-checkrow" data-group-split-row="${esc(m.userId)}">
      ${mode === 'even' ? `<input class="hz-check" type="checkbox" name="evenMembers" value="${esc(m.userId)}" checked>` : ''}
      ${mode === 'shares' ? `<input class="hz-input" name="share_${esc(m.userId)}" type="number" min="1" step="1" style="max-width:90px" placeholder="份额">` : ''}
      ${mode === 'exact' ? `<input class="hz-input" name="amount_${esc(m.userId)}" type="number" min="0.01" step="0.01" style="max-width:120px" placeholder="0.00">` : ''}
      <span class="small">${esc(m.email)}</span>
    </label>`).join('');
  openEditor(t('together.group.expense'), `
    <label class="qz-field"><span class="qz-label">${esc(t('together.group.amount', {currency: detail.currency || 'CNY'}))}</span><input class="hz-input" name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00"></label>
    <label class="qz-field"><span class="qz-label">${t('together.group.description')}</span><input class="hz-input" name="description" maxlength="80" required placeholder="${esc(t('together.group.description.placeholder'))}"></label>
    <div class="qz-formgrid">
      <label class="qz-field"><span class="qz-label">${t('together.group.payer')}</span><select class="hz-select" name="paid_by">${memberOptions}</select></label>
      <label class="qz-field"><span class="qz-label">${t('entry.date')}</span><input class="hz-input" name="date" type="date" required value="${esc(today())}"></label>
    </div>
    <div class="hz-field"><span class="hz-label">${T.lang()==='en'?'Split mode':'分摊方式'}</span>
      <div class="hz-seg" role="radiogroup" aria-label="${T.lang()==='en'?'Split mode':'分摊方式'}">
        <label><input type="radio" name="splitMode" value="even" checked><span class="hz-seg__item">${t('together.group.split.equal')}</span></label>
        <label><input type="radio" name="splitMode" value="shares"><span class="hz-seg__item">${t('together.group.split.share')}</span></label>
        <label><input type="radio" name="splitMode" value="exact"><span class="hz-seg__item">${t('together.group.split.amount')}</span></label>
      </div></div>
    <div class="qz-field" id="groupEvenSection"><span class="hz-label">${t('together.group.participants')}</span>
      <div class="qz-viewbody" style="gap:8px">${memberRows('even')}</div></div>
    <div class="qz-field qz-hidden" id="groupSharesSection"><span class="hz-label">${t('together.group.shareint')}</span>
      <div class="qz-viewbody" style="gap:8px">${memberRows('shares')}</div></div>
    <div class="qz-field qz-hidden" id="groupExactSection"><span class="hz-label">${t('together.group.amounteach')}</span>
      <div class="qz-viewbody" style="gap:8px">${memberRows('exact')}</div></div>`, async fd => {
    const mode = String(fd.get('splitMode') || 'even');
    const amount = String(fd.get('amount') || '').trim();
    const amountCents = G.toCents(amount);
    if (amountCents === null || amountCents <= 0) throw Error(t('together.group.invalidamount'));
    let split;
    if (mode === 'even') {
      const chosen = fd.getAll('evenMembers').map(String);
      if (!chosen.length) throw Error(t('together.group.keeppayer'));
      split = { members: chosen };
    } else if (mode === 'shares') {
      const shares = {};
      for (const m of members) {
        const raw = String(fd.get(`share_${m.userId}`) || '').trim();
        if (raw) shares[m.userId] = Number(raw);
      }
      if (!Object.keys(shares).length) throw Error(t('together.group.needshare'));
      split = { shares };
    } else {
      const amounts = {};
      for (const m of members) {
        const raw = String(fd.get(`amount_${m.userId}`) || '').trim();
        if (raw) amounts[m.userId] = raw;
      }
      split = { amounts };
    }
    await groupFetch(`/api/groups/${groupMode.current}/expenses`, { method: 'POST', body: JSON.stringify({
      paid_by: String(fd.get('paid_by') || ''), description: String(fd.get('description') || '').trim(),
      amount, date: String(fd.get('date') || ''), split_mode: mode, split,
    }) });
    toast(t('together.group.expensesaved'));
    await renderGroup();
  });
  // 分摊模式切换：三段输入区互斥显示（弹层内事件，渲染后绑定）。
  const fields = $('#editorFields');
  const syncSections = () => {
    const mode = fields.querySelector('input[name="splitMode"]:checked')?.value || 'even';
    const even = fields.querySelector('#groupEvenSection'), shares = fields.querySelector('#groupSharesSection'), exact = fields.querySelector('#groupExactSection');
    if (even) setHidden(even, mode !== 'even');
    if (shares) setHidden(shares, mode !== 'shares');
    if (exact) setHidden(exact, mode !== 'exact');
  };
  fields?.querySelectorAll('input[name="splitMode"]').forEach(radio => radio.addEventListener('change', syncSections));
  syncSections();
}

// =========================================================
// 记一笔 / 编辑交易（saveEntry 语义照搬 app.js）
// =========================================================
function renderCategoryOptions() {
  const form = $('#addForm');
  if (!form) return;
  const flow = form.elements.entryType.value, current = form.elements.category.value;
  const addCategory = $('#addCategory');
  if (addCategory) addCategory.innerHTML = flow==='balance' ? option('余额调整','余额调整') : categoryOptions(flow, categoriesFor(flow,true).some(c=>c.label===current)?current:'');
  const transferFields = $('#transferFields');
  if (transferFields) setHidden(transferFields, flow !== 'transfer');
  form.elements.targetAccountId.required = flow==='transfer';
  form.elements.targetAmount.required = flow==='transfer';
  form.elements.targetAccountId.disabled = flow!=='transfer';
  form.elements.targetAmount.disabled = flow!=='transfer';
  form.elements.amount.min = flow==='balance' ? '' : '.01';
}
function entryAccountOptions(t, accounts = state.accounts) {
  const form = $('#addForm');
  if (!form) return;
  for (const [name, id] of [['accountId','entryAccount'],['targetAccountId','entryTarget']]) {
    const current = L.originalEntryAccount(t,accounts,name==='targetAccountId')?.id || t?.[name] || form.elements[name].value;
    const el = $('#'+id);
    if (el) el.innerHTML = option('', name==='accountId'?'未指定（可稍后设置）':'请选择转入账户')+L.editableEntryAccounts(t,accounts,name==='targetAccountId').map(a => option(a.id, `${a.name} · ${a.currency}`, current)).join('');
  }
  if (t?.accountId) form.elements.accountId.value = t.accountId;
}
function populateEntry(t, accounts = state.accounts) {
  const form = $('#addForm');
  if (!form) return;
  for (const key of ['amount','merchant','date','currency','note','accountId','targetAccountId','targetAmount']) {
    if (t[key] != null) form.elements[key].value = key==='amount'&&t.flow!=='balance' ? Math.abs(t[key]) : t[key];
  }
  form.elements.entryType.value = t.flow || 'expense';
  form.elements.clock.value = clockOfFull(t.time) || new Date().toTimeString().slice(0,8);
  form.elements.tags.value = (t.tags||[]).join(', ');
  form.elements.status.value = t.confirmed===false ? 'pending' : 'confirmed';
  renderCategoryOptions();
  if (t.category && !Array.from(form.elements.category.options).some(item=>item.value===t.category)) {
    form.elements.category.add(new Option(t.category,t.category));
  }
  form.elements.category.value = t.category || form.elements.category.options[0]?.value || '';
  entryAccountOptions(t, accounts);
  form.elements.targetAccountId.value = L.originalEntryAccount(t,accounts,true)?.id || t.targetAccountId || '';
}
function openEntry(id=null, duplicate=false, template=null) {
  const remove = $('[data-import-remove]');
  if (remove) remove.hidden = true;

  editingId = duplicate ? null : id;
  setHidden($('#entryDeleteSaved'), !editingId || !state.transactions.some(row=>row.id===editingId));
  const form = $('#addForm');
  if (!form) return;
  form.reset();
  $$('[data-entry-template]').forEach(label => setHidden(label, false));
  const picker = $('#entryTemplate');
  if (picker) picker.innerHTML = option('', '选择模板') + state.templates.map(item => option(item.id,item.name)).join('');
  const title = $('#addTitle');
  if (title) title.textContent = id && !duplicate ? t('editor.edittransaction') : duplicate ? t('editor.copytransaction') : t('entry.title');
  errorAt('#addError', '');
  const currencies = [...new Set([...allCurrencies(),'USD','EUR','HKD','JPY','GBP'])];
  form.elements.currency.innerHTML = currencies.map(c => option(c,c)).join('');
  form.elements.date.value = today();
  form.elements.clock.value = new Date().toTimeString().slice(0,8);
  entryAccountOptions();
  renderCategoryOptions();
  const entry = template || state.transactions.find(t => t.id===id);
  if (entry) {
    populateEntry(entry);
    if (duplicate || template) {
      form.elements.date.value = today();
      form.elements.clock.value = new Date().toTimeString().slice(0,8);
    }
  }
  openModal('#addModal');
}
function openImportEntry(id) {
  setHidden($('#entryDeleteSaved'), true);
  if (importDraft.backup || importDraft.committing) return;
  const remove = $('[data-import-remove]');
  if (remove) { remove.hidden = false; remove.textContent = T.lang()==='en' ? 'Remove from this import' : '从本次导入移除'; }
  const index = importDraft.items.findIndex(t => t.id===id);
  if (index < 0) return;
  const current = importDraft.items[index];
  const original = importDraft.preview?.creditItems?.find(t=>t.id===id) || importDraft.preview?.items?.find(t=>t.id===id) || current;
  stagedEntryOriginal = clone(original);
  stagedEntryBaseline = clone(current);
  stagedEntryEditId = id;
  editingId = id;
  const form = $('#addForm');
  form.reset();
  $$('[data-entry-template]').forEach(label => setHidden(label, true));
  const title = $('#addTitle');
  if (title) title.textContent = t('editor.fiximport');
  errorAt('#addError', '');
  const back = $('#importEntryBack');
  if (back) setHidden(back, false);
  const currencies = [...new Set([...allCurrencies(),'USD','EUR','HKD','JPY','GBP'])];
  form.elements.currency.innerHTML = currencies.map(c => option(c,c)).join('');
  populateEntry(current, importEntryAccounts());
  if (importDraft.preview.creditItems?.some(entry => entry.id===id)) {
    const plan = importDraft.preview.creditPlan;
    const accountOptions = plan.accounts.filter(a => !a.hidden && ((current.role==='repayment'&&a.kind==='银行')||(current.role!=='repayment'&&a.kind==='信用卡')) && a.currency===current.currency);
    for (const [name, id2] of [['accountId','entryAccount'],['targetAccountId','entryTarget']]) {
      const target = current.role==='repayment'&&name==='accountId' ? accountOptions : plan.accounts.filter(a => a.kind==='信用卡'&&a.currency===current.currency);
      const el = $('#'+id2);
      if (el) { el.innerHTML = target.map(a => option(a.id, `${a.name} · ${a.currency}`, current[name])).join(''); form.elements[name].value = current[name]||''; }
    }
  }
  openModal('#addModal');
}
function removeEditedImportRow() {
  if (!stagedEntryOriginal || !importSession.removeImportRow(stagedEntryOriginal.id)) return;
  stagedEntryOriginal = null;
  stagedEntryBaseline = null;
  stagedEntryEditId = '';
  closeImportEntry();
}
function closeImportEntry() {
  stagedEntryOriginal = null;
  stagedEntryBaseline = null;
  stagedEntryEditId = '';
  closeModals();
  openModal('#importModal');
}
function resetImportEntry(id) {
  const original = importDraft.preview?.creditItems?.find(t=>t.id===id) || importDraft.preview?.items?.find(t=>t.id===id);
  if (!original) return;
  importSession.restoreImportEntry(id);
  if (stagedEntryOriginal?.id===id) { stagedEntryOriginal = null; stagedEntryBaseline = null; }
  stagedEntryEditId = '';
  const back = $('#importEntryBack');
  if (back) setHidden(back, true);
  renderImportPreview();
}
function importEntryAccounts() {
  const accounts = importDraft.preview?.accountPlan?.accounts || state.accounts;
  const list = new Map(accounts.map(a => [a.id,a]));
  const group = paymentMethodCandidates().find(g => g.key === stagedEntryOriginal?.paymentMethodGroupKey);
  if (group?.account) list.set(group.incomingId, {...group.account, name:'跟随本组归属'});
  return [...list.values()];
}
async function saveEntry(event) {
  event.preventDefault();
  const isImportEdit = Boolean(stagedEntryOriginal), accounts = isImportEdit ? importEntryAccounts() : state.accounts;
  const form = event.currentTarget, fd = new FormData(form), flow = String(fd.get('entryType')), n = Number(fd.get('amount')), date = String(fd.get('date')), merchant = String(fd.get('merchant')||'').trim(), account = accounts.find(a => a.id===fd.get('accountId')), target = accounts.find(a => a.id===fd.get('targetAccountId')), currency = String(fd.get('currency')), targetAmount = Number(fd.get('targetAmount'));
  const previous = stagedEntryOriginal || state.transactions.find(t => t.id===editingId), role = previous?.statementLine?.role;
  if (previous && !isImportEdit && ((fd.get('accountId') && !L.editableEntryAccounts(previous,accounts).includes(account)) ||
      (flow==='transfer' && fd.get('targetAccountId') && !L.editableEntryAccounts(previous,accounts,true).includes(target)))) {
    errorAt('#addError','请选择原账户或同币种的可用账户。');return;
  }
  const sameFinancialShape = Boolean(previous && flow===previous.flow && (account?.id||'')===(previous.accountId||'') && (target?.id||'')===(previous.targetAccountId||'') && currency===previous.currency && cents(n)===cents(Math.abs(previous.amount)) && (flow!=='transfer'||cents(targetAmount)===cents(previous.targetAmount)));
  if (!String(fd.get('amount')||'').trim() || !Number.isFinite(n) || (flow!=='balance'&&n<=0) || Math.abs(n)>1e12 || !validDate(date)) { errorAt('#addError','请填写有效的金额和日期。'); return; }
  if (account && account.currency!==currency) { errorAt('#addError', t('entry.validation.currency')); return; }
  if (previous && ['purchase','refund','creditAdjustment','installmentPrincipal','repayment'].includes(role) && !isImportEdit && !sameFinancialShape) { errorAt('#addError','该账单记录包含特殊记账口径。请保留金额和账户不变，或先撤回对应导入批次后手动重建。'); return; }
  const neutralInstallment = role==='installmentPrincipal' && (isImportEdit || sameFinancialShape);
  if (flow==='transfer' && (!account || !target || (account.id===target.id && !(previous?.holdingProduct && cents(n)===cents(targetAmount)) && !neutralInstallment) || targetAmount<=0 || !Number.isFinite(targetAmount))) { errorAt('#addError','转账需要两个不同的账户和有效的转入金额。'); return; }
  if (flow==='transfer' && role==='repayment' && sameFinancialShape && !window.QingZhangStatementLinks.isCompleteRepayment({...previous, accountId:account?.id, targetAccountId:target?.id, amount:-Math.abs(n), targetAmount, targetCurrency:target?.currency}, state.accounts)) { errorAt('#addError','信用卡还款必须保留从付款银行账户到信用卡账户的完整转账。'); return; }
  if (flow!=='balance' && ![...categoriesFor(flow,true), ...state.categories].some(c => c.flow===flow && c.label===fd.get('category')) && !(previous?.flow===flow && previous.category===fd.get('category'))) { errorAt('#addError','请选择与收支类型对应的分类。'); return; }
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(fd.get('clock') || '')) { errorAt('#addError',t('entry.validation.clock')); return; }
  const amount = flow==='balance' ? n : !isImportEdit && previous?.flow===flow ? (previous.amount<0?-n:n) : flow==='income'?n:-n;
  const entry = L.normalize({...previous, id: editingId||uid(), date, time:`${date} ${fd.get('clock')}${String(fd.get('clock')).length===5?':00':''}`, merchant, amount, flow, currency, category:String(fd.get('category')), accountId:account?.id||'', account:account?.name||'未指定', targetAccountId:flow==='transfer'?target.id:'', targetAccount:flow==='transfer'?target.name:'', targetAmount:flow==='transfer'?targetAmount:0, targetCurrency:flow==='transfer'?target.currency:currency, tags:String(fd.get('tags')||'').split(/[,，]/).map(x=>x.trim()).filter(Boolean), note:String(fd.get('note')||''), source:previous ? previous.source ?? '' : '手动', confidence:1, confirmed:fd.get('status')==='confirmed', reason:isImportEdit?'导入前手动修正':previous?.reason||'手动记录 / 编辑'});
  if (isImportEdit) {
    const sourceEntry = importDraft.preview.creditItems?.find(entry => entry.id===previous.id);
    if (sourceEntry) {
      const role2 = sourceEntry.role;
      if (role2==='repayment') {
        if (flow!=='transfer' || !window.QingZhangStatementLinks.isCompleteRepayment(entry, importDraft.preview.creditPlan.accounts)) { errorAt('#addError','信用卡还款必须是付款银行账户到信用卡账户的完整转账。'); return; }
        const sourceAccount = importDraft.preview.creditPlan.accounts.find(a => a.id===entry.accountId);
        importDraft.repaymentSources.set(previous.id, sourceAccount.id);
        importDraft.repaymentDrafts.set(previous.id, {...repaymentDraftFor(previous), mode:'record', accountId:sourceAccount.id});
        importDraft.repaymentOverrides.add(previous.id);
      } else {
        const originalCardId = importDraft.preview.creditPlan.accountIds[sourceEntry.accountId];
        if ((role2!=='repayment'&&entry.accountId!==originalCardId) || (role2==='installmentPrincipal'&&entry.targetAccountId!==originalCardId)) { errorAt('#addError','请先在账单预览中改选信用卡归属账户，或在编辑中选择同一个信用卡账户。'); return; }
        if (role2==='purchase' && (flow!=='expense'||amount>=0)) { errorAt('#addError', t('editor.exppositive')); return; }
        if (role2==='refund' && (flow!=='income'||amount<=0)) { errorAt('#addError', t('editor.refundpositive')); return; }
        if (role2==='creditAdjustment' && (flow!=='expense'||amount<=0)) { errorAt('#addError', t('editor.fxratesubsidy')); return; }
        if (role2==='installmentPrincipal' && (flow!=='transfer'||entry.accountId!==entry.targetAccountId||cents(entry.amount)+cents(entry.targetAmount)!==0)) { errorAt('#addError','分期本金必须是同一信用卡账户的中性内部结转，不改变总负债。'); return; }
      }
    }
    if (entry.accountId !== stagedEntryBaseline?.accountId) {
      const inherited = importDraft.accountChoices.get(previous.accountId);
      setImportEntryAccountOverride(previous.id, entry.accountId === inherited ? '' : entry.accountId);
    }

    importDraft.items[importDraft.items.findIndex(entry => entry.id===previous.id)] = {...entry, id:previous.id, role:previous.role, statementLine:previous.statementLine, paymentMethodGroupKey:previous.paymentMethodGroupKey};
    stagedEntryOriginal = null; stagedEntryBaseline = null; stagedEntryEditId = '';
    const back = $('#importEntryBack');
    if (back) setHidden(back, true);
    recalculateImportPlan({preserveDecisions:false});
    closeImportEntry();
    renderImportPreview();
    toast(t('editor.previewfixed'));
    return;
  }
  const submit = form.querySelector('[type="submit"]');
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    await window.QingZhangHzAppPages.saveLedgerChange(pending => {
      if (pending.demo) prepareRealDataOn(pending);
      const index = pending.transactions.findIndex(item => item.id === entry.id);
      if (previous && index < 0) throw Error('交易已变更，请刷新核对。');
      if (entry.confirmed) delete entry.inboxPending;
      else if (index < 0) entry.inboxPending = true;
      if (index >= 0) pending.transactions[index] = entry;
      else pending.transactions.push(entry);
      pending.tags = [...new Set([...pending.tags, ...entry.tags])];
      if (fd.get('saveTemplate')) pending.templates.push({ id:uid(), name:entry.merchant, entry:{...entry, id:undefined, externalId:undefined} });
      ensureAccountsOn(pending);
    }, t('editor.saved'));
    closeModals();
  } catch (error) { errorAt('#addError', error.message); }
  finally { submit.disabled = false; }
}

// =========================================================
// 编辑器（分类/标签/模板/规则）
// =========================================================
function editCategory(key) {
  const c = state.categories.find(c => L.keyOf(c)===key), flow = c?.flow || ($('#categoryFlow')?.value || 'expense');
  openEditor(c?t('cat.editcat'):t('cat.newchild'), `
    <label class="qz-field"><span class="qz-label">${t('cat.flowtype')}</span><select class="hz-select" name="flow" ${c?'disabled':''}>${['expense','income'].map(f => option(f,flowNames[f],flow)).join('')}</select></label>
    <label class="qz-field"><span class="qz-label">${t('cat.childname')}</span><input class="hz-input" name="label" maxlength="40" required value="${esc(c?.label||'')}"></label>
    <label class="qz-field"><span class="qz-label">${t('cat.color')}</span><input class="hz-input" type="color" name="color" value="${(c?.color && /^#[0-9a-f]{6}$/i.test(c.color))?c.color:'#719778'}" style="padding:4px;height:48px"></label>
    <label class="qz-field"><span class="qz-label">${t('cat.keywordshint')}</span><input class="hz-input" name="keywords" value="${esc((c?.keywords||[]).join(', '))}"></label>
    <label class="qz-field"><span class="qz-label">${t('cat.description')}</span><textarea class="hz-input hz-textarea" name="description">${esc(c?.description||'')}</textarea></label>`, fd => {
    const label = String(fd.get('label')).trim(), nextFlow = c?.flow||fd.get('flow');
    if (!label) throw Error(t('cat.savecat'));
    if (!['expense','income'].includes(nextFlow) || ['转账','余额调整'].includes(label) || categoriesFor(null,true).some(x => x.label===label && x.label!==c?.label)) throw Error(t('cat.duplicate'));
    if (c) {
      const old = c.label;
      state.transactions.filter(t => t.category===old && t.flow===c.flow).forEach(t => { t.category=label; delete t.parent; });
      Object.keys(state.rules).forEach(k => { if (state.rules[k]===old) state.rules[k]=label; });
      Object.keys(state.exactRules||{}).forEach(k => { if (state.exactRules[k]===old) state.exactRules[k]=label; });
      state.templates.forEach(t => { if (t.entry.category===old && t.entry.flow===c.flow) t.entry.category=label; });
      for (const [flow2, fallback] of Object.entries({...config.fallbackByFlow, ...state.fallbackByFlow})) { if (fallback===old) state.fallbackByFlow[flow2]=label; }
    }
    const next = {...c, ...(c && c.label!==label ? {custom:true} : {}), label, flow:nextFlow, color:fd.get('color'), keywords:String(fd.get('keywords')||'').split(/[,，]/).map(x=>x.trim()).filter(Boolean), description:String(fd.get('description')||'')};
    delete next.parent;
    if (c) Object.assign(c, next); else state.categories.push({...next,custom:true});
    return saveAndRender(t('cat.saved'));
  });
}
function editTag(tag='') {
  openEditor(tag?t('cat.renametag'):t('cat.newtag'), `<label class="qz-field"><span class="qz-label">${t('cat.tagname')}</span><input class="hz-input" name="name" required maxlength="40" value="${esc(tag)}"></label>`, fd => {
    const name = String(fd.get('name')).trim();
    if (!name || /[,，]/.test(name)) throw Error(t('cat.taginvalid'));
    state.tags = [...new Set([...state.tags.filter(t=>t!==tag), name])];
    if (tag) {
      state.transactions.forEach(t => t.tags=[...new Set(t.tags.map(x=>x===tag?name:x))]);
      state.templates.forEach(t => t.entry.tags=(t.entry.tags||[]).map(x=>x===tag?name:x));
    }
    return saveAndRender(t('cat.tagsaved'));
  });
}
function editRule(kind='', oldName='') {
  const existing = kind==='merchant' ? (state.exactRules||{}) : (state.rules||{}), oldCategory = existing[oldName]||'';
  openEditor(oldName?t('cat.editrule'):t('cat.newrule2'), `
    <label class="qz-field"><span class="qz-label">${t('cat.match')}</span><select class="hz-select" name="kind">${option('merchant','完整商户名称',kind||'merchant')}${option('keyword','记录内容包含关键词',kind)}</select></label>
    <label class="qz-field"><span class="qz-label">${t('cat.matchvalue')}</span><input class="hz-input" name="keyword" required maxlength="100" value="${esc(oldName)}"></label>
    <label class="qz-field"><span class="qz-label">分类</span><select class="hz-select" name="category">${categoryOptions(null, oldCategory)}</select></label>`, fd => {
    const name = classifier.norm(fd.get('keyword')), nextKind = String(fd.get('kind')), category = String(fd.get('category'));
    if (!name) throw Error(t('cat.rulemerchant'));
    if (!['merchant','keyword'].includes(nextKind)) throw Error(t('cat.rulematch'));
    if (!categoriesFor(null,true).some(c => c.label===category)) throw Error('请选择有效的分类。');
    if (oldName) { if (kind==='merchant') delete state.exactRules[oldName]; else delete state.rules[oldName]; }
    if (nextKind==='merchant') { state.exactRules ||= {}; state.exactRules[name]=category; }
    else { state.rules ||= {}; state.rules[name]=category; }
    return saveAndRender(t('cat.rulesaved'));
  });
}
function batchEditCategory() {
  const rows = state.transactions.filter(t => selected.has(t.id)), flows = [...new Set(rows.map(t => t.flow))];
  if (flows.length!==1 || flows[0]==='balance') { toast(t('msg.batchcategory')); return; }
  openEditor(`修改 ${rows.length} 笔交易的分类`, `<label class="qz-field"><span class="qz-label">分类</span><select class="hz-select" name="category">${categoryOptions(flows[0])}</select></label>`, fd => {
    rows.forEach(t => { t.category=fd.get('category'); delete t.parent; });
    return saveAndRender(t('msg.batchcategorydone'));
  });
}
function batchEditTags() {
  openEditor(`为 ${selected.size} 笔交易添加标签`, `<label class="qz-field"><span class="qz-label">标签（逗号分隔）</span><input class="hz-input" name="tags" required></label>`, fd => {
    const tags = String(fd.get('tags')).split(/[,，]/).map(x=>x.trim()).filter(Boolean);
    state.transactions.filter(t => selected.has(t.id)).forEach(t => t.tags=[...new Set([...t.tags,...tags])]);
    state.tags = [...new Set([...state.tags,...tags])];
    return saveAndRender(t('msg.batchtagdone'));
  });
}
function deleteEditedEntry(coffer = false) {
  if (stagedEntryEditId || cofferSaving) return;
  const id = coffer ? cofferDraft?.id : editingId;
  if (!id || !state.transactions.some(row=>row.id===id)) return;
  const done = () => {
    delete $('#editorModal').dataset.entryDelete;
    if (cofferFlow) closeCofferEntry();
    const controller = window.QingZhangHzAppRouter?.controller;
    if (controller?.view === 'detail') controller.pageFor('detail')?.detailBack();
    else if (!controller && view === 'detail') detailBack();
  };
  if (window.QingZhangHzAppPages?.deleteTransactions) window.QingZhangHzAppPages.deleteTransactions(new Set([id]),done);
  else deleteTransactions(new Set([id]),done);
  $('#editorModal').dataset.entryDelete='true';
}
function deleteTransactions(ids, done) {
  const rows = state.transactions.filter(t => ids.has(t.id));
  if (!rows.length) return;
  askConfirm(t('msg.deletetxns'), T.lang()==='en'?`Delete ${rows.length} entries? Balances and stats update with them.`:`确认删除 ${rows.length} 笔交易？账户余额和统计会一起更新。`, () => {
    const mutate = pending => { pending.transactions = pending.transactions.filter(t => !ids.has(t.id)); };
    if (serverLedgerMode()) return commitCategory(mutate,t('msg.txnsdeleted')).then(() => { selected.clear(); done?.(); });
    const previous = state;
    state = clone(previous);
    mutate(state);
    if (!saveAndRender(t('msg.txnsdeleted'))) { state = previous; throw Error('保存失败，请重试。'); }
    selected.clear();
    done?.();
  });
}
function undoImport(id) {
  const batch = (state.importBatches||[]).find(b => b.id===id && !b.undoneAt);
  if (!batch) { toast(t('msg.undoimportmissing')); return; }
  const preview = window.QingZhangImportBatches.undo(state, id);
  const parts = [`将删除这批目前仍在账本中的 ${preview.removedTransactions} 笔交易`];
  if (preview.removedAccounts) parts.push(`移除 ${preview.removedAccounts} 个未被其他记录使用的账户`);
  if (preview.revertedOpenings) parts.push(`恢复 ${preview.revertedOpenings} 个期初余额`);
  askConfirm(t('msg.undoimport'), `${parts.join('，')}。${T.lang()==='en'?'Other batches and manual entries are kept. Take a full backup first to be safe.':'其他批次和手动记录会保留。建议先「完整备份」以防误撤。'}`, () => {
    const result = window.QingZhangImportBatches.undo(state, id);
    const previous = state;
    state = result.state;
    selected.clear();
    if (!saveAndRender(`已撤回 ${result.removedTransactions} 笔交易`)) { state = previous; throw Error(t('msg.undofailed')); }
  });
}
function csvCell(v) { let s = String(v??''); if (typeof v!=='number' && /^[=+@\-\t\r]/.test(s)) s = "'"+s; return '"'+s.replace(/"/g,'""')+'"'; }
function downloadCSV(filename, lines) { download(filename, '\uFEFF'+lines.map(r => r.map(csvCell).join(',')).join('\r\n'), 'text/csv;charset=utf-8'); }
function exportCSV(rows = state.transactions, filename = null, preserveOrder = false) {
  filename = filename || t('msg.exportname.all');
  // 新导出只有单一「分类」列（具体分类名）；旧「一级分类,二级分类」两列 CSV 仍可导入。
  const headers = ['清账ID','日期','时间','商户','金额','币种','分类','收支类型','账户','目标账户','转入金额','目标币种','标签','来源','状态','备注','原始交易号'];
  downloadCSV(`${filename}-${today()}.csv`, [headers, ...(preserveOrder ? rows : L.sort(rows)).map(t => [t.id,t.date,t.time,t.merchant,t.amount,t.currency,t.category,t.flow,t.account,t.targetAccount,t.flow==='transfer'?t.targetAmount:'',t.flow==='transfer'?t.targetCurrency:'',t.tags.join(','),t.source,t.confirmed?'已确认':'待确认',t.note,t.externalId||''])]);
  toast(T.lang()==='en'?`Exported ${rows.length} entries`:`已导出 ${rows.length} 笔交易`);
}
function exportFilteredCsv() {
  const rows = filteredRows();
  askConfirm(t('filter.export'), T.lang()==='en'?`Exports the ${rows.length} entries matching the current filters as a CSV file. Export now?`:`将导出当前筛选条件下的 ${rows.length} 笔交易为 CSV 文件。现在导出？`, () => exportCSV(rows, t('msg.exportname.filtered')));
}

// =========================================================
// 导入弹窗（复用 import-session 全部决策逻辑，仅换 markup）
// =========================================================
function resetImport() {
  importRestoreMode = 'merge';
  importSession.reset();
  importDraft.sourceOverride = '';
  stagedEntryOriginal = null; stagedEntryBaseline = null; stagedEntryEditId = '';
  setImportBusy(false);
  const fileInput = $('#fileInput');
  if (fileInput) fileInput.value = '';
  const body = $('#importBody');
  if (body) body.innerHTML = `<div class="qz-empty">${t('import.empty')}</div>`;
  const status = $('#importStatus');
  if (status) { status.textContent = ''; setHidden(status, true); }
  errorAt('#importError', '');
}
let importRestoreMode = 'merge';
function renderImportPreview() {
  const result = importDraft.preview;
  const body = $('#importBody');
  if (!body || !result) return;
  const candidates = importDraft.candidates;
  const walletReview = window.QingZhangWalletStatementUI.reviewCounts(selectedImportItems(), paymentMethodCandidates(), state.demo ? [] : state.accounts, result.accountPlan?.unresolved || []);
  const credit = result.creditPlan || {}, repaymentCandidates = credit.candidates||[], creditConflicts = credit.conflicts||[];
  const unresolvedRepayments = repaymentCandidates.filter(candidate => !importDraft.repaymentLinks.has(candidate.entry.id)).length + (credit.missingRepaymentSources||[]).length;
  let repaymentPolicyError = '';
  try { validateRepaymentDrafts(); } catch (error) { repaymentPolicyError = error.message; }
  const unresolved = candidates.filter(c => !importDraft.duplicateDecisions.has(c.id)).length + unresolvedRepayments + creditConflicts.length + (credit.unresolved||[]).length + (repaymentPolicyError?1:0);
  const skipped = candidates.filter(c => isSkipDecision(importDraft.duplicateDecisions.get(c.id))).length;
  const creditNotice = [...repaymentCandidates.filter(candidate => !importDraft.repaymentLinks.has(candidate.entry.id)).map(candidate => T.lang()==='en'?`Check the cross-source repayment candidate for ${candidate.entry.merchant}.`:`请核对 ${candidate.entry.merchant} 的跨来源还款候选。`), ...(credit.missingRepaymentSources||[]).map(id => T.lang()==='en'?`Pick a paying bank account for repayment ${id} first.`:`请先为还款 ${id} 选择付款银行账户。`), ...creditConflicts.map(item => typeof item==='string'?item:item.message||JSON.stringify(item)), ...(credit.unresolved||[]).map(id => t('import.pickcredit', {id}))].join(' ');
  const crossNotice = result.crossSourceDetails?.length ? (T.lang()==='en' ? 'Matched bank and wallet statements. The bank entry is kept for a joint upload, or the existing ledger entry for a later upload.' : '匹配到银行卡与支付平台的同一笔交易。同批保留银行记录，分批保留账本已有记录。') : '';
  const overlapText = [crossNotice, repaymentPolicyError || creditNotice || (candidates.length ? (T.lang()==='en'?`Found ${candidates.length} possible duplicates matching time, amount, account and currency in the current book. Choose per entry; confirming requires all checked.`:`发现 ${candidates.length} 笔与现有账本时间、金额、账户和币种相同的疑似重复记录。请逐条选择是否导入；未核对完不能确认。`) : '')].filter(Boolean).join(' ');
  const checks = result.creditItems?.length ? [] : result.bankItems?.length ? reconcileBankBalances(result.bankItems, result.accountPlan, selectedImportItems(), state.demo?[]:state.transactions) : (result.bankReconciliations||[]);
  const openingAccounts = (importDraft.metadata?.accounts||[]).filter(a => a.bankOpening && result.accountPlan?.appliedOpeningIds?.includes(a.id));
  const ignoredMethodCount = importDraft.items.filter(t => importDraft.ignoredMethodGroups.has(t.paymentMethodGroupKey)).length;
  const ignoredMethodWarning = ignoredMethodCount===importDraft.items.length && ignoredMethodCount>0 ? t('import.paymethods.ignoreall') : '';
  const hasImportWork = Boolean(result.crossSourceMatches?.some(match => match.savedFingerprint) || selectedImportItems().length || result.accountPlan?.added || result.accountPlan?.openings || credit.added || Object.keys(credit.reused||{}).length);

  body.innerHTML = `
    <div class="hz-kpis">
      ${renderKpi({ icon:'file-check', label:t('common.read'), value:String(importDraft.items.length), foot:importDraft.fileNames.join('、')||'' })}
      ${renderKpi({ icon:'circle-help', label:t('review.pendingcat'), value:String(importDraft.items.filter(t => !t.confirmed && !ignoredRepaymentIds().has(t.id)).length), foot:[T.lang()==='en' ? `${result.duplicates||0} duplicates · ${result.skipped||0} invalid rows` : `自动跳过重复 ${result.duplicates||0} 笔 · 无效行 ${result.skipped||0}`, result.neutralSkipped && (T.lang()==='en' ? `${result.neutralSkipped} non-income/expense entries skipped` : `已跳过不计收支 ${result.neutralSkipped} 笔`)].filter(Boolean).join(' · ') })}
      ${candidates.length ? renderKpi({ icon:'copy', label:t('review.duplicate'), value:String(candidates.length), foot:`${T.lang()==='en'?`${unresolved} unchecked`:`未核对 ${unresolved} 笔`} · ${T.lang()==='en'?`${skipped} to skip`:`选择跳过 ${skipped} 笔`}` }) : ''}
      ${result.accountPlan ? renderKpi({ icon:'landmark', label:t('acct.title'), value:`${T.lang()==='en'?'new':'新建'} ${result.accountPlan.added||0} · 期初 ${result.accountPlan.openings}`, foot:`归入已有 ${walletReview.mapped} 个${result.accountPlan.matchedByCard?` · 按卡号匹配 ${result.accountPlan.matchedByCard} 个`:''}` }) : ''}
    </div>
    ${(overlapText || ignoredMethodWarning) ? `<div class="hz-notice hz-notice--warn" role="status"><span class="hz-i hz-i--triangle-alert" aria-hidden="true"></span><span>${esc(ignoredMethodWarning || overlapText)}</span></div>` : ''}
    ${checks.length ? `<section aria-label="${t('import.balance.aria')}"><h3 class="heading">${t('import.balance.title')}</h3>${checks.map(check => `<div class="hz-notice ${check.difference?'hz-notice--warn':'hz-notice--ok'}" style="margin-bottom:8px"><span class="hz-i ${check.difference?'hz-i--triangle-alert':'hz-i--check'}" aria-hidden="true"></span><span><strong>${esc(check.accountName)} · ${check.difference?'余额有偏差':'余额一致'}</strong><br>截至 ${esc(check.time)}：账单余额 ${money(check.statementBalance, check.currency)}，按当前选择预计账本余额 ${money(check.projectedBalance, check.currency)}${check.difference?`，相差 ${money(Math.abs(check.difference), check.currency)}（账本${check.difference>0?'多':'少'}）`:''}${unresolved?'；待核对项暂按导入计算':''}</span></div>`).join('')}</section>` : ''}
    ${window.QingZhangWalletStatementUI.crossSourceDetails(result.crossSourceDetails, esc, T.lang()==='en', body.querySelector('[data-cross-source-details]')?.open)}
    ${candidates.length ? `<section aria-label="${t('review.duplicate.title')}"><h3 class="heading">${t('review.duplicate.title')}</h3><div class="qz-viewbody" style="gap:10px">${candidates.map(candidate => {
      const txn = candidate.transaction, decision = importDraft.duplicateDecisions.get(candidate.id);
      const similar = candidate.similar.map(old => `<li class="small hz-muted">${T.lang()==='en'?'Already in book':'账本已有'}：${esc(old.merchant)} · ${esc(old.source)} · ${esc(old.category||t('common.unclassified'))}</li>`).join('');
      return `<div class="hz-card ${decision?'hz-card--tint':''}" style="padding:14px 16px;display:flex;flex-direction:column;gap:8px">
        <strong style="font:600 15px/20px var(--font-sans)">${esc(txn.time)} · ${esc(txn.account)} · ${signedAmount(txn.amount, txn.currency)}</strong>
        <span class="small">${T.lang()==='en'?'This import':'本次记录'}：${esc(txn.merchant)} · ${esc(txn.source)} · ${esc(txn.category||t('common.unclassified'))}</span>
        <ul class="small hz-muted" style="margin:0;padding-left:18px">${similar}</ul>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="hz-btn hz-btn--sm ${decision==='skip'||decision?.choice==='skip'?'hz-btn--primary':'hz-btn--secondary'}" type="button" data-duplicate-id="${esc(candidate.id)}" data-duplicate-choice="skip">同一笔，跳过本次</button>
          <button class="hz-btn hz-btn--sm ${decision==='import'?'hz-btn--primary':'hz-btn--secondary'}" type="button" data-duplicate-id="${esc(candidate.id)}" data-duplicate-choice="import">不同笔，仍要导入</button>
        </div>
      </div>`;
    }).join('')}</div></section>` : ''}
    ${window.QingZhangWalletStatementUI.removedRowsList(importDraft.removedRows, esc, T.lang()==='en')}
    ${renderImportAccountReview()}
    ${renderPaymentMethodReview()}
    ${renderRepaymentReview()}
    ${renderHoldingReview()}
    ${importDraft.items.some(t => t.source==='待指定') ? `<label class="qz-field"><span class="qz-label">${t('import.sourcepick')}</span><select class="hz-select" id="importSourceOverride"><option value="">请选择</option><option>微信</option><option>支付宝</option><option>银行</option></select></label>` : ''}
    ${importDraft.backup ? `<label class="qz-field"><span class="qz-label">${t('import.mode')}</span><select class="hz-select" id="restoreMode"><option value="merge">${t('import.mode.merge')}</option><option value="replace">用备份替换当前账本（会先下载当前账本备份）</option></select></label>` : ''}
    <section aria-label="${t('import.preview')}">
      <h3 class="heading">${t('import.preview')} <span class="small hz-muted">${esc(t('import.preview.note'))}</span></h3>
      <div class="hz-tablewrap">
        <table class="hz-table">
          <thead><tr><th>${t('import.day')}</th><th>${t('import.merchant')}</th><th>${t('entry.categorylabel')}</th><th class="is-num">${t('tx.col.amount')}</th><th>${t('filter.status')}</th><th>${t('tx.col.actions')}</th></tr></thead>
          <tbody>
            ${importDraft.items.map(item => {
              const t = item;
              const decision = importDraft.duplicateDecisions.get(item.id);
              const candidateIds = new Set(candidates.map(c => c.id));
              const ignoredRepayments = new Set((credit.ignoredRepayments||[]).map(x => x.id));
              const ignoredMethod = importDraft.ignoredMethodGroups.has(t.paymentMethodGroupKey);
              const isCandidate = candidateIds.has(t.id);
              const status = ignoredMethod?T.t('import.ignoregroup'):ignoredRepayments.has(t.id)?T.t('import.repayment.ignoreone'):credit.reused?.[t.id]?T.t('import.linked'):isCandidate?(decision==='skip'||decision?.choice==='skip'?'将跳过':decision==='import'?'保留导入':'待核对'):(t.confirmed?'已确认':'待确认');
              return `<tr style="${ignoredMethod||decision==='skip'||decision?.choice==='skip'?'opacity:.55':''}">
                <td>${esc(t.date)}${t.transactionDate?`<span class="small hz-muted" style="display:block">${T.lang()==='en'?'Booked':'交易日'}：${esc(t.transactionDate)}</span>`:''}</td>
                <td>${esc(t.merchant)}${!t.role||t.targetAccount?`<span class="small hz-muted" style="display:block">${esc(t.account)}${t.targetAccount?` → ${esc(t.targetAccount)}`:''}</span>`:''}</td>
                <td>${esc(t.category)}</td>
                <td class="is-num"><span class="hz-amount${t.amount>0?' hz-amount--in':''}">${signedAmount(t.amount, t.currency)}</span></td>
                <td>${status}</td>
                <td><div style="display:flex;gap:4px">
                  ${ignoredRepayments.has(t.id)?`<button class="hz-textbtn" type="button" data-repayment-include="${esc(t.id)}">${esc(T.t('import.restore'))}</button>`:`<button class="hz-textbtn" type="button" data-import-edit="${esc(t.id)}" aria-label="${esc(T.t('filter.selectmerchant.edit', {merchant: t.merchant}))}">编辑</button>`}
                  <button class="hz-textbtn" type="button" data-import-reset="${esc(t.id)}" ${stagedEntryEditId===t.id?'':'hidden'}>${esc(T.t('common.reduced'))}</button>
                </div></td>
              </tr>`;
            }).join('')}
            ${openingAccounts.map(a => {
              const matched = result.accountPlan.accounts.find(x => x.id===result.accountPlan.accountIds[a.id]) || a;
              return `<tr><td>${esc(a.openingDate)}</td><td>${esc(matched.name)}</td><td>${t('import.restore2')}</td><td class="is-num">${money(a.openingBalance, a.currency)}</td><td>不计入收支</td><td></td></tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </section>
    <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:space-between;align-items:center">
      <button class="hz-btn hz-btn--secondary" type="button" id="chooseAgain">${t('import.pickagain')}</button>
      <button class="hz-btn hz-btn--primary" type="button" id="confirmImport" ${importDraft.committing||(!importDraft.items.length&&importDraft.removedRows.size>0)||holdingUnresolved||walletReview.unresolved||Boolean(unresolved)||(!importDraft.backup&&!hasImportWork)?'disabled':''}>${importDraft.metadata?.accounts.length?'导入交易与账户':'导入这些交易'}</button>
    </div>`;
  const source = $('#importSourceOverride');
  if (source) source.value = importDraft.sourceOverride || '';
  source?.addEventListener('change', () => { importDraft.sourceOverride = source.value; errorAt('#importError',''); });
  const restore = $('#restoreMode');
  if (restore) restore.value = importRestoreMode;
  restore?.addEventListener('change', () => {
    importRestoreMode = restore.value;
    if (!importDraft.backup) return;
    importSession.preview({ items: importDraft.backup.transactions, duplicates: restore.value==='replace' ? 0 : deduplicate(importDraft.backup.transactions, state.demo?[]:state.transactions).duplicates });
    renderImportPreview();
  });
}
function renderImportAccountReview() {
  const existing = state.demo?[]:state.accounts.filter(a => !a.hidden);
  const candidates = importAccountCandidates();
  const hasCredit = (importDraft.metadata?.accounts||[]).some(a => a.kind==='信用卡'&&a.statementKey);
  if (!importDraft.preview || importDraft.backup || (!candidates.length && !hasCredit)) return '';
  let html = `<section aria-label="${t('import.accounts.aria')}"><h3 class="heading">${t('import.accounts.title')}</h3><p class="small hz-muted" style="margin:0 0 10px">${esc(t('import.accounts.note'))}</p><div class="qz-viewbody" style="gap:10px">`;
  if (hasCredit) {
    html += (importDraft.metadata.accounts.filter(a => a.kind==='信用卡'&&a.statementKey).map(a => {
      const plan = importDraft.preview.creditPlan||{}, selected = importDraft.accountChoices.get(a.id)||plan.accountIds?.[a.id]||'';
      const target = plan.accounts?.find(x => x.id===selected), isNew = target?.id===a.id && !state.accounts.some(x => x.id===a.id);
      const existingCards = state.accounts.filter(x => !x.hidden&&x.kind==='信用卡'&&x.currency===a.currency);
      const optionsHtml = option('', t('import.accounts.creditpick'))+existingCards.map(x => option(x.id, `${x.name} · ${x.currency}`, target&&!isNew?target.id:'')).join('')+option(`new:${a.id}`, t('import.accounts.newcredit', {name: a.name}), isNew?`new:${a.id}`:'');
      return `<div class="hz-card" style="padding:12px 16px;display:flex;gap:12px;flex-wrap:wrap;align-items:center">
        <div style="flex:1;min-width:200px"><strong style="font:600 15px/20px var(--font-sans)">${esc(a.name)}</strong><span class="small hz-muted" style="display:block">${esc(a.currency)} · ${T.lang()==='en'?'raw statement account':'原始账单账户'}${a.cardLast4s?.length?` · ${T.lang()==='en'?`card ending ${esc(a.cardLast4s.join('、'))}`:`卡末位 ${esc(a.cardLast4s.join('、'))}`}`:''} · ${T.lang()==='en'?'no opening inferred':'不推算期初'}</span></div>
        <label class="qz-field" style="max-width:280px"><span class="qz-label">${t('import.accounts.credit')}</span><select class="hz-select" data-credit-account="${esc(a.id)}">${optionsHtml}</select></label>
      </div>`;
    }).join(''));
  }
  html += candidates.map(a => {
    const choice = importDraft.accountChoices.get(a.id);
    // Verified bank statements only offer same-currency bank accounts; the
    // default stays "create a new account", so no extra choice is required.
    const options = a.offerAccountChoice?existing.filter(x => x.currency===a.currency&&x.kind==='银行'):existing;
    const optionsHtml = option('', t('import.accounts.new', {name: a.name+(a.currency?' '+a.currency:'')}))+options.map(x => option(x.id, `${x.name} · ${x.currency}`, choice||'')).join('');
    const note = a.offerAccountChoice?(T.lang()==='en'?'Creates a new “bank” account by default; you may pick an existing bank account in the same currency.':'默认新建为「银行」类型账户，也可归入同币种的已有银行账户'):(T.lang()==='en'?`will be created as a “${esc(a.kind||t('kind.other'))}” account`:`将新建为「${esc(a.kind||t('kind.other'))}」类型账户`);
    return `<div class="hz-card" style="padding:12px 16px;display:flex;gap:12px;flex-wrap:wrap;align-items:center">
      <div style="flex:1;min-width:200px"><strong style="font:600 15px/20px var(--font-sans)">${esc(a.name)}</strong><span class="small hz-muted" style="display:block">${esc(a.currency)} · ${note}</span></div>
      <label class="qz-field" style="max-width:280px"><span class="qz-label">${t('import.accounts.existing')}</span><select class="hz-select" data-import-account="${esc(a.id)}">${optionsHtml}</select></label>
    </div>`;
  }).join('');
  return html + '</div></section>';
}
function renderPaymentMethodReview() {
  const wallets = walletCandidates();
  if (!wallets.length || importDraft.backup) return '';
  const view = window.QingZhangWalletStatementUI;
  return view.render(wallets, paymentMethodCandidates(), view.openDetails($('#importBody')), {esc, option, english:T.lang()==='en'});
}
function renderRepaymentReview() {
  const credit = importDraft.preview?.creditPlan;
  const entries = importDraft.items.filter(t => t.role==='repayment');
  if (!entries.length) return '';
  const candidates = new Map((credit?.candidates||[]).map(c => [c.entry.id, c.transactions]));
  const ignored = ignoredRepaymentIds(), ignoredCount = entries.filter(t => ignored.has(t.id)).length;
  let html = `<section aria-label="${t('import.repayment.title')}"><h3 class="heading">${t('import.repayment.title')}</h3><div class="hz-notice ${ignoredCount?'hz-notice--info':'hz-notice--ok'}" style="margin:0 0 10px"><span class="hz-i ${ignoredCount?'hz-i--info':'hz-i--check'}" aria-hidden="true"></span><span><strong>${ignoredCount?`本次忽略 ${ignoredCount} 笔还款转账`:'本次按所选付款账户记录还款转账'}</strong> 消费、退款和奖励不受影响${ignoredCount?'；忽略后信用卡流水余额不等于银行实际余额。':''}</span></div><div class="qz-viewbody" style="gap:10px">`;
  html += entries.map(entry => {
    const draft = repaymentDraftFor(entry), overridden = importDraft.repaymentOverrides.has(entry.id), record = draft.mode==='record'||overridden;
    const source = importDraft.repaymentSources.get(entry.id)||draft.accountId||'', selectedLink = importDraft.repaymentLinks.get(entry.id)||'';
    const accounts = state.accounts.filter(a => !a.hidden&&a.kind==='银行'&&a.currency===entry.currency);
    const invalid = record && !validRepaymentBank(state.accounts.find(a => a.id===source), entry.currency);
    const candidatesHtml = (candidates.get(entry.id)||[]).map(old => `<label class="qz-checkrow"><input type="radio" name="repayment-${esc(entry.id)}" value="${esc(old.id)}" data-repayment-link="${esc(entry.id)}" ${selectedLink===old.id?'checked':''}> <span class="small">复用已有还款：${esc(old.account)} → ${esc(old.targetAccount)} · ${esc(old.date)} · ${money(Math.abs(old.amount), old.currency)}</span></label>`).join('');
    return `<div class="hz-card" style="padding:14px 16px;display:flex;flex-direction:column;gap:10px">
      <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
        <div style="flex:1;min-width:180px"><strong style="font:600 15px/20px var(--font-sans)">${esc(entry.merchant)}</strong><span class="small hz-muted" style="display:block">${esc(entry.date)} · ${money(Math.abs(entry.amount), entry.currency)} · ${esc(entry.targetAccount||entry.account)}</span></div>
        <label class="qz-field" style="max-width:240px"><span class="qz-label">${t('import.repayment.current')}</span><select class="hz-select" data-repayment-mode="${esc(entry.id)}">${option('ignore','忽略这笔还款转账', record?'':'ignore')}${option('record','记录银行 → 信用卡转账', record?'record':'')}</select></label>
      </div>
      ${invalid?`<p class="small" style="margin:0;color:var(--danger)">${t('import.repayment.sourceinvalid')}</p>`:''}
      <label class="qz-field ${record?'':'qz-hidden'}"><span class="qz-label">${t('import.repayment.source')}</span><select class="hz-select" data-repayment-source="${esc(entry.id)}" ${record?'':'disabled'}>${option('','请选择付款银行账户', source)+accounts.map(a => option(a.id, `${a.name} · ${a.currency}`, source)).join('')}</select></label>
      <label class="qz-checkrow ${overridden?'qz-hidden':''}"><input class="hz-check" type="checkbox" data-repayment-remember="${esc(entry.id)}" ${draft.remember?'checked':''}> <span class="small">记住以后使用（仅导入成功后保存）</span></label>
      ${record&&candidatesHtml?`<div style="display:flex;flex-direction:column;gap:8px"><strong class="small">${t('import.repayment.cross')}</strong>${candidatesHtml}<label class="qz-checkrow"><input type="radio" name="repayment-${esc(entry.id)}" value="new" data-repayment-link="${esc(entry.id)}" ${selectedLink==='new'?'checked':''}> <span class="small">不是上述还款，新增完整转账</span></label></div>`:''}
    </div>`;
  }).join('');
  return html + '</div></section>';
}
function renderHoldingReview() {
  holdingUnresolved = false;
  if (importDraft.backup) return '';
  const {accounts,items} = window.QingZhangWalletStatementUI.holdingPreview(selectedImportItems(), importDraft.preview?.accountPlan, state.accounts);
  return renderHoldingGroups(accounts, items.filter(t => !t.role));
}
function renderHoldingGroups(accounts, items) {
  const groups = L.holdingCandidates(accounts, items);
  if (!groups.length) return '';
  let unresolved = false;
  const html = groups.map(g => {
    const mode = importDraft.holdingChoices[g.key]||g.account.holdingPolicies?.[g.product]?.mode||'';
    if (!['combined','separate'].includes(mode)) unresolved = true;
    return `<div class="hz-card" style="padding:12px 16px;display:flex;flex-direction:column;gap:8px">
      <strong style="font:600 15px/20px var(--font-sans)">${esc(g.account.name)} → ${esc(g.product)}（${g.transactions.length} ${T.lang()==='en'?'entries':'笔'}）</strong>
      <label class="qz-field"><span class="qz-label">${t('import.holding.pick')}</span><select class="hz-select" data-holding-choice="${esc(g.key)}">${option('', t('import.holding.pick'), mode)}${option('combined','合并统计：内部划转不减少账户余额', mode)}${option('separate','单独记账：转入独立理财账户', mode)}</select></label>
    </div>`;
  }).join('');
  holdingUnresolved = unresolved;
  return `<section aria-label="${t('import.holding.aria')}"><h3 class="heading">${t('import.holding.title')}</h3><p class="small hz-muted" style="margin:0 0 10px">合并统计保留原始划转，不影响钱包合计余额；单独记账会创建或使用独立理财账户。</p><div class="qz-viewbody" style="gap:10px">${html}</div></section>`;
}
let holdingUnresolved = false;
function setImportBusy(busy) {
  importDraft.busy = busy;
  const fileInput = $('#fileInput');
  if (fileInput) fileInput.disabled = busy;
  const status = $('#importStatus');
  if (status) { status.textContent = busy?t('import.parsing'):''; setHidden(status, Boolean(!busy)); }
}
function withImportTimeout(work) {
  let timer;
  return Promise.race([work, new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error(t('import.timeout'))), 60000);
  })]).finally(() => clearTimeout(timer));
}

// ---------- 导入解析（readStatements，照搬 app.js 语义） ----------
function normalizeHeader(x) { return String(x||'').replace(/^\uFEFF/,'').replace(/[\s　（）()【】\[\]：:]/g,'').toLowerCase(); }
function getField(row, headers, names) { for (const name of names) { const i = headers.findIndex(h => normalizeHeader(h)===normalizeHeader(name)); if (i>=0 && row[i]!==undefined) { const value = String(row[i]??'').trim(); if (value) return value; } } return ''; }
function parseCSV(text, delimiter) {
  const out=[], row=[]; let cell='', quoted=false;
  for (let i=0;i<text.length;i++) {
    const c=text[i];
    if (c==='"') { if (quoted&&text[i+1]==='"') { cell+='"'; i++; } else quoted=!quoted; }
    else if (c===delimiter&&!quoted) { row.push(cell); cell=''; }
    else if ((c==='\n'||c==='\r')&&!quoted) { if (c==='\r'&&text[i+1]==='\n') i++; row.push(cell); if (row.some(x=>x.trim())) out.push([...row]); row.length=0; cell=''; }
    else cell+=c;
  }
  row.push(cell);
  if (row.some(x=>x.trim())) out.push([...row]);
  return out;
}
function detectDelimiter(text) { const lines=text.split(/\r?\n/); const line=lines.find(x=>/交易时间|交易日期|记账日期|transactiondate|date/i.test(x)&&/金额|amount/i.test(x)&&/[,\t;]/.test(x))||lines.find(x=>/[,\t;]/.test(x))||''; return ['\t',',',';'].sort((a,b)=>line.split(b).length-line.split(a).length)[0]; }
function decodeFile(buffer) {
  let text=new TextDecoder('utf-8',{fatal:false}).decode(buffer);
  const replacementChar='\uFFFD';
  const replacements=(text.split(replacementChar).length-1);
  if (replacements>Math.max(2,text.length*.005)) {
    try { const gb=new TextDecoder('gb18030').decode(buffer); if ((gb.split(replacementChar).length-1)<replacements) text=gb; } catch {}
  }
  return text.replace(/^\uFEFF/,'');
}
function parseAmount(value) { const raw=String(value||'').trim(); const wrapped=/^\(.*\)$/.test(raw); const n=Number(raw.replace(/[¥￥,，\s]/g,'').replace(/[()]/g,'')); return Number.isFinite(n)?(wrapped?-Math.abs(n):n):NaN; }
function parseDate(value) {
  const v=String(value||'').trim();
  let m=v.match(/(20\d{2})[年\-/.](\d{1,2})[月\-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;
  m=v.match(/^(20\d{2})(\d{2})(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return '';
}
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), n=>n.toString(16).padStart(2,'0')).join('');
  async function assignTableStatementLines(files) {
  const occurrences = new Map();
  for (const t of files) {
    const line = t.statementLine;
    if (!line) continue;
    const occurrence = (occurrences.get(line.signature)||0)+1;
    occurrences.set(line.signature, occurrence);
    const lineKey = await digest(`${line.documentKey}|${line.signature}|${occurrence}`);
    Object.assign(line, { lineKey:`row:${lineKey.slice(0,32)}`, occurrence });
    if (!t.id.startsWith('credit-pdf:') && !L.exportedReviewStatus(t.raw)) { t.id=`table:${await digest(`${line.documentKey}|${lineKey}`)}`; t.generatedStatementId=true; }
  }
  return files;
}
let workbookReaderPromise;
function loadWorkbookReader() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!workbookReaderPromise) {
    workbookReaderPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('./vendor/xlsx.full.min.js', document.baseURI).href;
      script.onload = () => window.XLSX ? resolve(window.XLSX) : reject(new Error(t('import.reader.failed')));
      script.onerror = () => reject(new Error(t('import.reader.failed')));
      document.head.append(script);
    }).catch(error => {
      workbookReaderPromise = undefined;
      throw error;
    });
  }
  return workbookReaderPromise;
}
function isCreditPdfFile(file) { return /\.pdf$/i.test(file.name)||file.type==='application/pdf'; }
async function hasPdfSignature(file) { const buffer=await file.slice(0,5).arrayBuffer(); return new TextDecoder().decode(buffer)==='%PDF-'; }
function inferSource(name, headers) { const n=name.toLowerCase(), h=headers.join(' '); if (/微信|wechat/.test(n+h)) return '微信'; if (/支付宝|alipay/.test(n+h)) return '支付宝'; if (headers.includes('二级分类')||headers.includes('分类')&&headers.includes('清账id')) return '待指定'; return '银行'; }
function rowToTransaction(row, headers, source) {
  const field = names => getField(row, headers, names), rawTime = field(['交易时间','交易创建时间','付款时间','交易日期','记账日期','日期','入账日期','transactiondate','date']), date = parseDate(rawTime);
  if (!validDate(date)) return null;
  const rawClock = field(['时间'])||rawTime, timeMatch = rawClock.match(/(?:\s|T|^)(\d{1,2}):(\d{2})(?::(\d{2}))?/), time = `${date} ${timeMatch?`${timeMatch[1].padStart(2,'0')}:${timeMatch[2]}:${timeMatch[3]||'00'}`:'00:00:00'}`;
  const status = field(['当前状态','交易状态','状态']);
  if (/失败|关闭|撤销|取消|未支付|处理中/.test(status)) return null;
  const merchant = field(['交易对方','收款方','对方户名','对方名称','商户名称','商户','merchant','payee','交易摘要','摘要','用途','商品名称','商品','交易说明','备注','描述'])||'未命名交易';
  const rawCategory = field(['交易分类','分类','交易类型','类型']), product = field(['交易说明','商品说明','商品名称','商品','客户摘要','交易摘要','摘要','用途']), remark = field(['备注','附言','说明','描述']), description = [product, remark].filter((x,i,a)=>x&&a.indexOf(x)===i).join(' / ')||rawCategory;
  const direction = field(['收/支','收支','收支类型','交易方向','借贷标志','方向']);
  const importedCategory = field(['二级分类'])||(headers.includes('状态')||headers.includes('清账id')?field(['分类']):'');
  const incomeValue = parseAmount(field(['收入金额','收入','贷方金额','存入金额'])), expenseValue = parseAmount(field(['支出金额','支出','借方金额','取出金额'])), rawValue = field(['金额元','交易金额','金额','发生额','amount','transactionamount']);
  const raw={}; headers.forEach((h,i)=>{if(h) raw[h]=String(row[i]??'').trim();});
  const posting=window.QingZhangClassifierRuntime.statementAmount({direction,type:field(['交易类型']),income:incomeValue,expense:expenseValue,value:parseAmount(rawValue),signed:/^[+-]/.test(rawValue),source,targetAccount:field(['目标账户','转入账户']),holding:L.holdingProduct({raw})});
  if (!posting) return null;
  let {amount}=posting;
  const location = field(['交易地点','交易场所','地点','场所','门店','商户地址','address','location']), actualSource = field(['来源'])||source;
  const predicted = classifier.classify({merchant, description, rawCategory, type:rawCategory, product, remark, status, amount, direction:posting.flow||direction, importedCategory, needsReview:field(['是否需要人工确认']), account:field(['对方账号','交易对方账号']), raw, location, source:actualSource, date, time}, state.rules, state.exactRules||{});
  const flow=posting.flow||predicted.flow;
  if (!posting.flow) amount=flow==='income'?Math.abs(amount):-Math.abs(amount);
  // 退款识别保持分类器口径（role/业务类型/退款文本 → reviewType:'refund'），
  // 这里只把识别出的退款落到独立单层分类「退款」；普通其他收入不受影响。
  const category = flow==='balance'?'余额调整':flow==='transfer'?'转账':(flow==='income'&&predicted.reviewType==='refund')?'退款':predicted.category;
  const incompleteTransfer = flow==='transfer'&&!field(['目标账户','转入账户'])&&!L.holdingProduct({raw});
  const currency = window.QingZhangClassifierRuntime.statementCurrency(field(['币种','货币','currency']));
  if (!currency) return null;
  const externalId = field(['原始交易号','交易单号','交易订单号','交易号','订单号','流水号','凭证号','transactionid']);
  const confirmed = !posting.uncertainDirection && !incompleteTransfer && status !== '待确认' &&
    Boolean((status === '已确认' && predicted.userRule) || canAutoConfirm(predicted));
  const transaction = L.normalize({id:field(['清账ID'])||uid(), date, time, merchant:merchant.slice(0,100), amount:Math.round(amount*100)/100, flow, category, currency, source:actualSource, account:field(['账户','源账户'])||actualSource, targetAccount:field(['目标账户','转入账户']), targetAmount:parseAmount(field(['转入金额']))||Math.abs(amount), targetCurrency:field(['目标币种'])||currency, tags:field(['标签']).split(/[,，]/).map(t=>t.trim()).filter(Boolean), confidence:predicted.confidence, confirmed, needsReview:posting.uncertainDirection||incompleteTransfer||predicted.needsReview, reviewType:predicted.reviewType, refundStatus:predicted.refundStatus, note:description, reason:posting.uncertainDirection?'原账单没有明确收支方向，请核对':incompleteTransfer?'请核对转入、转出账户':predicted.reason, externalId, raw, location});
  const archivedStatus = L.exportedReviewStatus(raw);
  return archivedStatus ? L.restoreExportedReview(transaction, archivedStatus, categoriesFor(flow,true)) : transaction;
}
const deduplicate = window.QingZhangImportSession.deduplicate;
function alignImportedAccounts(items, plan) { for (const t of items) { const id = plan.accountIds[t.accountId]; if (!id) continue; const account = plan.accounts.find(a => a.id===id); if (account) { t.accountId=account.id; t.account=account.name; } } }
function potentialDuplicates(incoming, existing) {
  const byTimeAndAmount = new Map(), key = t => JSON.stringify([t.time||`${t.date} 00:00:00`, t.currency, L.cents(t.amount)]);
  for (const transaction of existing) { const k=key(transaction); if (!byTimeAndAmount.has(k)) byTimeAndAmount.set(k,[]); byTimeAndAmount.get(k).push(transaction); }
  const matches = [];
  for (const t of incoming) {
    const similar = (byTimeAndAmount.get(key(t))||[]).filter(old => t.accountId&&old.accountId?t.accountId===old.accountId:t.account===old.account);
    if (similar.length) matches.push({id:t.id, transaction:t, similar});
  }
  return matches;
}
function accountKindForSource(source) { if (source==='微信') return '微信'; if (source==='支付宝') return '支付宝'; if (source==='银行') return '银行'; return '其他'; }
function reconcileBankBalances(pdfItems, plan, unique, existing) {
  const latest = new Map();
  for (const t of pdfItems) {
    const balance = Number(t.raw?.['银行余额']);
    if (!Number.isFinite(balance)||!t.accountId) continue;
    const key = `${t.accountId}|${t.currency}`, previous = latest.get(key);
    if (!previous||t.time>previous.time) latest.set(key, {accountId:t.accountId, currency:t.currency, time:t.time, statementBalance:L.cents(balance)/100});
  }
  return [...latest.values()].flatMap(entry => {
    // A verified bank statement may be mapped onto an existing account, so the
    // reconciliation must follow the plan's incoming→ledger account mapping.
    const accountId = plan?.accountIds?.[entry.accountId]||entry.accountId;
    const account = plan.accounts.find(a => a.id===accountId);
    if (!account) return [];
    const transactions = [...existing, ...unique].filter(t => (t.time||`${t.date} 00:00:00`)<=entry.time);
    const projectedBalance = L.balances([account], transactions, entry.time.slice(0,10))[0].balance;
    return {...entry, accountId, accountName:account.name, projectedBalance, difference:(L.cents(projectedBalance)-L.cents(entry.statementBalance))/100};
  });
}
async function readStatements(files) {
  const all=[], pdfItems=[], accounts=[], categories=[], checks=[], statements=[], creditDocuments=[], methodGroups=new Map(), walletStatements=new Map(), externalStatementIds=new Set();
  let skipped=0, unreadable=0, neutralSkipped=0;
  for (const file of files) {
    const isPdf = isCreditPdfFile(file)||(!/\.(csv|txt|tsv|xlsx|json)$/i.test(file.name)&&await hasPdfSignature(file));
    if ((!/\.(csv|txt|tsv|xlsx)$/i.test(file.name)&&!isPdf)||file.size>15*1024*1024) { unreadable++; continue; }
    const buffer = await file.arrayBuffer(); let rows;
    if (isPdf) {
      const pdfjs = window.QingZhangPdfjs||await import(new URL('./vendor/pdf.min.js', document.baseURI).href);
      if (!window.QingZhangPdfjs) pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.js', document.baseURI).href;
      const parsed = await window.QingZhangBankPdf.read(buffer, pdfjs);
      if (parsed.kind==='credit-card') {
        if (!Array.isArray(parsed.entries)||!parsed.entries.length) throw Error(`${file.name} 没有可导入的信用卡交易。`);
        accounts.push(...parsed.accounts); checks.push(...(parsed.checks||[])); statements.push(parsed.statement); creditDocuments.push({statement:parsed.statement, accounts:parsed.accounts, entries:parsed.entries});
        all.push(...parsed.entries.map(entry => {
          const stagedEntry = {...entry, category:entry.category||({purchase:'其他支出',refund:'退款',creditAdjustment:'其他支出',repayment:'转账',installmentPrincipal:'转账'}[entry.role]||'其他支出'), source:entry.source||parsed.provider, confidence:entry.confidence??(entry.role==='creditAdjustment'?.5:.95), confirmed:entry.role==='refund'?false:entry.confirmed??entry.role!=='creditAdjustment', reason:entry.reason||'信用卡账单原始分类', tags:entry.tags||[]};
          if (['purchase','refund'].includes(entry.role)&&!entry.confirmed) {
            const prediction = classifier.classify({...entry, merchant:entry.merchant, description:entry.raw?.description, direction:entry.flow, importedCategory:entry.category, raw:entry.raw, source:parsed.provider, date:entry.date, time:entry.time}, state.rules, state.exactRules||{});
            const givenCategory = state.categories.find(c => c.label===prediction.category&&c.flow===entry.flow);
            if (givenCategory||prediction.userRule||prediction.reviewType==='refund') {
              // 账单退款行落独立「退款」分类；分类器识别口径不变，普通收入不受影响。
              stagedEntry.category = entry.role==='refund'&&prediction.reviewType==='refund'?'退款':prediction.category;
              stagedEntry.confidence = prediction.confidence;
              stagedEntry.reason = prediction.reason||stagedEntry.reason;
              stagedEntry.confirmed = canAutoConfirm(prediction);
              stagedEntry.needsReview = prediction.needsReview;
              stagedEntry.reviewType = prediction.reviewType;
              stagedEntry.refundStatus = prediction.refundStatus;
            }
          }
          return stagedEntry;
        }));
        continue;
      }
      for (const row of parsed.rows) {
        const t = rowToTransaction(row, parsed.headers, parsed.provider);
        if (!t) throw Error(`${file.name} 有无法转换的交易行，尚未导入`);
        window.QingZhangBankPdf.verifyPosting(row,t);
        t.accountId = parsed.accounts.find(a => a.name===t.account&&a.currency===t.currency)?.id||'';
        all.push(t); pdfItems.push(t);
      }
      accounts.push(...parsed.accounts);
      continue;
    }
    if (/\.xlsx$/i.test(file.name)) {
      const XLSX = await loadWorkbookReader();
      try { const book=XLSX.read(buffer,{type:'array',cellDates:false}); rows=XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1,raw:false,defval:''}).map(r=>r.map(x=>String(x??''))); }
      catch { unreadable++; continue; }
    } else { const content=decodeFile(buffer); rows=parseCSV(content, detectDelimiter(content)); }
    const hi = rows.findIndex(r => { const h=r.map(normalizeHeader); return h.some(x=>['交易时间','交易创建时间','交易日期','记账日期','日期','transactiondate','date'].includes(x))&&h.some(x=>x.includes('金额')||x==='amount'); });
    if (hi<0) { unreadable++; continue; }
    const headers = rows[hi].map(normalizeHeader);
    const documentKey = await digest(Array.from(new Uint8Array(buffer), n => n.toString(16).padStart(2,'0')).join(''));
    const table = window.QingZhangWalletStatementUI.tableContext(file.name, headers, rows.slice(0,hi), inferSource(file.name,headers), documentKey, accounts, methodGroups, walletStatements);
    const tableRows = [];
    for (const row of rows.slice(hi+1)) {
      if (table.shouldSkipNeutral(row)) { neutralSkipped++; continue; }
      const t = rowToTransaction(row, headers, table.source);
      if (!t) { skipped++; continue; }
      await table.stage(t,row);
      if (/还款|信用卡|自动还款|智能还款/.test(t.merchant)) t.statementLine.role='bankRepayment';
      all.push(t); tableRows.push(t);
    }
    await assignTableStatementLines(tableRows);
    for (const t of tableRows) if (t.paymentMethodGroupKey) methodGroups.get(t.paymentMethodGroupKey).itemIds.push(t.id);
    for (const t of tableRows) if (t.externalId) externalStatementIds.add(`${t.source}|${t.externalId}`);
  }
  const genericAccounts = new Map();
  for (const t of all) {
    if (t.role||accounts.some(a=>a.id===t.accountId)||!t.account) continue;
    const key = JSON.stringify([t.account, t.currency||'CNY']);
    if (genericAccounts.has(key)) continue;
    genericAccounts.set(key, {id:uid(), name:t.account, currency:t.currency||'CNY', kind:accountKindForSource(t.source), openingBalance:0, hidden:false});
  }
  accounts.push(...genericAccounts.values());
  for (const t of all) { if (!t.accountId) t.accountId = accounts.find(a=>a.name===t.account&&a.currency===t.currency)?.id||''; }
  const basePlan = window.QingZhangImportAccounts.planAccounts(accounts, state.demo?[]:state.accounts, state.demo?[]:state.transactions);
  const creditChoices = new Map(), creditAccounts = accounts.filter(a=>a.kind==='信用卡'&&a.statementKey), creditEntries = all.filter(t=>t.role);
  for (const account of creditAccounts) {
    const exact = state.accounts.filter(a=>!a.hidden&&a.kind==='信用卡'&&a.currency===account.currency&&a.name===account.name);
    const tail = Array.isArray(account.cardLast4s)&&account.cardLast4s.length===1?state.accounts.filter(a=>!a.hidden&&a.kind==='信用卡'&&a.currency===account.currency&&a.cardNumber&&String(a.cardNumber).replace(/[\s-]/g,'').slice(-4)===account.cardLast4s[0]):[];
    if (exact.length===1) creditChoices.set(account.id, exact[0].id);
    else if (tail.length===1) creditChoices.set(account.id, tail[0].id);
  }
  const repaymentSources = {};
  for (const account of creditAccounts) {
    const cardId = creditChoices.get(account.id), policy = state.accounts.find(card=>card.id===cardId)?.repaymentPolicy;
    if (policy?.mode!=='record') continue;
    for (const entry of creditEntries.filter(entry=>entry.role==='repayment'&&entry.accountId===account.id)) {
      const bank = state.accounts.find(bank=>bank.id===policy.accountId);
      if (validRepaymentBank(bank, entry.currency)) repaymentSources[entry.id]=bank.id;
    }
  }
  const resolvedCredit = creditEntries.length?window.QingZhangCreditCardImport.buildPlan({entries:creditEntries, accounts:creditAccounts, existingAccounts:state.demo?[]:state.accounts, existingTransactions:state.demo?[]:state.transactions, choices:Object.fromEntries(creditChoices), newAccountIds:creditAccounts.filter(a=>!creditChoices.has(a.id)).map(a=>a.id), repaymentSources, repaymentLinks:{}, statementLinks:state.statementLinks||[], importBatches:state.importBatches||[], allowUnresolved:true}):null;
  const originalCreditEntries = clone(creditEntries);
  const accountIds = {...basePlan.accountIds, ...(resolvedCredit?.accountIds||{})};
  for (const t of all) {
    if (t.role) { const id=resolvedCredit?.accountIds?.[t.accountId]; if (id) { const account=resolvedCredit.accounts.find(a=>a.id===id); t.accountId=id; t.account=account.name; } }
    else { const id=accountIds[t.accountId]; const account=basePlan.accounts.find(a=>a.id===id); if (account) { t.accountId=id; t.account=account.name; } }
  }
  const exact = deduplicate(all, state.demo ? [] : state.transactions, {reviewUncertain:true});
  const cross = window.QingZhangStatementLinks.planCrossSource(exact.unique, state, basePlan.accounts);
  const unique = cross.unique, duplicates = exact.duplicates + cross.duplicates;
  const matchedOpeningAccounts = accounts.filter(a => a.bankOpening && cross.matchedBankAccounts.has(basePlan.accountIds[a.id] || a.id)).map(a => a.id);
  const usedAccounts = new Set(unique.map(t => t.accountId));
  const accountPlan = cross.duplicates && !resolvedCredit ? window.QingZhangImportAccounts.planAccounts(
    accounts.filter(a => usedAccounts.has(basePlan.accountIds[a.id] || a.id) || matchedOpeningAccounts.includes(a.id)),
    state.demo ? [] : state.accounts, state.demo ? [] : state.transactions) : basePlan;
  const importedIds = new Set(unique.map(t=>t.id));
  for (const group of methodGroups.values()) group.itemIds = group.itemIds.filter(id=>importedIds.has(id));
  const candidates = potentialDuplicates(unique, state.demo?[]:state.transactions);
  const bankReconciliations = reconcileBankBalances(pdfItems, accountPlan, unique, state.demo?[]:state.transactions);
  return {items:unique, duplicates, crossSourceMatches:cross.matches, crossSourceDetails:cross.details, skipped, unreadable, neutralSkipped, candidates, bankItems:pdfItems, bankReconciliations, metadata:{accounts, categories, checks, statements, creditDocuments, matchedOpeningAccounts, walletStatements:[...walletStatements.values()], paymentMethodGroups:[...methodGroups.values()]}, accountPlan, creditItems:originalCreditEntries, creditBase:resolvedCredit, creditChoices:Object.fromEntries(creditChoices)};
}
async function handleFiles(files) {
  if (importDraft.busy) return;
  // 解析前同步闭包镜像与分类器（module 壳下阈值/停用规则/分类可能已经
  // 其他通道写入 store；rowToTransaction 读闭包 state.rules/exactRules 与
  // classifier，不同步会按旧规则/旧阈值预测）。
  if (serverLedgerMode() && typeof window.QingZhangHzAppLegacyActionsSyncBeforeCommit === 'function') {
    try { window.QingZhangHzAppLegacyActionsSyncBeforeCommit(); } catch (e) { /* 同步失败按现有镜像继续 */ }
  }
  errorAt('#importError','');
  files = Array.from(files||[]);
  if (!files.length) { errorAt('#importError','没有收到可读取的文件。请先从微信保存到电脑，再点击选择文件。'); return; }
  const work = importSession.readFiles(files, {readStatements, withImportTimeout, deduplicate,config});
  setImportBusy(importDraft.busy);
  try { const result = await work; if (result) showImportPreview(result); }
  catch (error) { errorAt('#importError', error.message||'文件解析失败'); }
  finally { setImportBusy(importDraft.busy); if (!importDraft.busy) { const fileInput=$('#fileInput'); if (fileInput) fileInput.value=''; } }
}
function showImportPreview(result) {
  importSession.preview(result);
  stagedEntryOriginal = null; stagedEntryBaseline = null; stagedEntryEditId = '';
  renderImportPreview();
}
function mergeBackup(data, replace) {
  if (replace) {
    const defaults = emptyState();
    state = { ...data, categories: L.singleTierLedger({categories: data.categories.length ? data.categories : clone(config.categories)}).categories, demo: false };
    for (const [key, fallback] of Object.entries(defaults)) state[key] ??= fallback;
    return {added:data.transactions.length, duplicates:0};
  }
  prepareRealData();
  const incoming = clone(data.transactions), accountMap = new Map();
  for (const a of data.accounts) { const found = state.accounts.find(x=>x.id===a.id)||state.accounts.find(x=>x.name===a.name&&x.currency===a.currency); if (found) accountMap.set(a.id, found); else { state.accounts.push(a); accountMap.set(a.id, a); } }
  for (const t of incoming) { const a = accountMap.get(t.accountId), target = accountMap.get(t.targetAccountId); if (a) { t.accountId=a.id; t.account=a.name; } if (target) { t.targetAccountId=target.id; t.targetAccount=target.name; } }
  const {unique, duplicates} = deduplicate(incoming, state.transactions);
  const transactionMap = new Map(state.transactions.map(t=>[t.id,t]));
  for (const t of incoming) if (unique.some(item=>item.id===t.id)) transactionMap.set(t.id, t);
  state.transactions.push(...unique);
  for (const c of data.categories) { if (!state.categories.some(x=>L.keyOf(x)===L.keyOf(c))) state.categories.push(c); }
  state.tags = [...new Set([...state.tags, ...(data.tags||[]), ...incoming.flatMap(t=>t.tags)])];
  state.rules = {...(data.rules||{}), ...state.rules};
  state.exactRules = {...(data.exactRules||{}), ...(state.exactRules||{})};
  state.fallbackByFlow = {...(data.fallbackByFlow||{}), ...state.fallbackByFlow};
  for (const key of ['templates','queries']) for (const entry of data[key]||[]) { if (!state[key].some(x=>x.id===entry.id)) state[key].push(entry); }
  const acceptedLinks = [], linkedIdentities = new Set(state.statementLinks.map(old=>`${old.documentKey}|${old.lineKey}`));
  for (const original of data.statementLinks||[]) {
    const linked = transactionMap.get(original.transactionId);
    if (!linked) continue;
    const link = {...original, transactionId:linked.id, snapshot:{...original.snapshot, accountId:linked.accountId, targetAccountId:linked.targetAccountId}, fingerprint:window.QingZhangStatementLinks.fingerprint(linked)};
    const identity = `${link.documentKey}|${link.lineKey}`;
    if (linkedIdentities.has(identity)) continue;
    if (!window.QingZhangStatementLinks.validateLink(link, state).valid) continue;
    acceptedLinks.push(link); linkedIdentities.add(identity);
  }
  state.statementLinks.push(...acceptedLinks);
  for (const batch of data.importBatches||[]) {
    if (state.importBatches.some(old=>old.id===batch.id)) continue;
    const copy = clone(batch);
    copy.transactionIds = (copy.transactionIds||[]).filter(id=>transactionMap.has(id));
    copy.createdAccounts = (copy.createdAccounts||[]).map(a=>accountMap.get(a.id)).filter(Boolean);
    copy.openingChanges = (copy.openingChanges||[]).filter(change=>accountMap.has(change.id)).map(change=>({...change, id:accountMap.get(change.id).id}));
    const retainedLinks = new Map((copy.statementLinks||[]).filter(link=>acceptedLinks.some(link2=>link2.id===link.id)).map(link=>[link.id,link]));
    copy.statementLinks = (copy.statementLinks||[]).filter(link=>retainedLinks.has(link.id));
    state.importBatches.push(copy);
  }
  return {added:unique.length, duplicates};
}
async function confirmImport(approvedReplace = false) {
  if (importDraft.committing) return;
  importDraft.committing = true;
  const confirmButton = $('#confirmImport');
  if (confirmButton) confirmButton.disabled = true;
  // 提交前从 store 权威同步闭包镜像（module 壳下分类/规则/阈值等通道可能
  // 已推进 revision；不同步会带过期 expectedRevision，或成功后覆盖新权威）。
  if (serverLedgerMode() && typeof window.QingZhangHzAppLegacyActionsSyncBeforeCommit === 'function') {
    try { window.QingZhangHzAppLegacyActionsSyncBeforeCommit(); } catch (e) { /* 同步失败按现有镜像继续（服务端 409 兜底） */ }
  }
  const original = clone(state), beforeRevision = serverRevision;
  try {
    let result, before, recordBatch = false;
    if (importDraft.backup) {
      const replace = approvedReplace || importRestoreMode === 'replace';
      if (replace && !approvedReplace) {
        askConfirm('替换当前账本','将先下载当前账本的 JSON 完整备份，然后用所选文件替换全部交易和设置。', () => {
          if (serverRevision !== beforeRevision) throw Error(t('mm.imports.stale'));
          return confirmImport(true);
        });
        importDraft.committing = false; renderImportPreview(); return;
      }
      if (replace) downloadBackup(); else { before = clone(state); recordBatch = true; }
      result = mergeBackup(clone(importDraft.backup), replace);
    } else {
      const prepared = importSession.prepare($('#importSourceOverride')?.value || '', {deduplicate, alignImportedAccounts, accountKindForSource, uid});
      state = prepared.state; before = prepared.before; recordBatch = prepared.recordBatch; result = prepared.result;
    }
    ensureAccounts();
    if (recordBatch) {
      window.QingZhangImportSession.recordBatch(before, state, {id:uid(), label:importDraft.fileNames.join('、')||'账单导入', importedAt:new Date().toISOString()});
    }
    const message = `已导入 ${result.added} 笔，自动跳过 ${result.duplicates} 笔重复记录${result.skipped?`，按核对跳过 ${result.skipped} 笔`:''}${result.mappedAccounts?`；归入已有账户 ${result.mappedAccounts} 个`:''}${result.accounts||result.openings?`；新建 ${result.accounts} 个账户，设置 ${result.openings} 个期初余额`:''}`;
    // localdev：走带 expectedRevision 的异步闭环（对齐 saveCofferEntry 的保存口径）；
    // 非 localdev 保持原同步 persist() 路径。
    if (serverLedgerMode() && window.QingZhangHzAppPages?.saveLedgerChange) {
      const pending = state;
      state = original;
      try { await saveSnapshot(pending, { message, intent: approvedReplace ? 'replace' : undefined }); }
      catch (error) {
        errorAt('#importError', error.message);
        if (approvedReplace) return Promise.reject(error);
        return;
      }
      resetImport(); closeModals();
      window.QingZhangHzAppPages.setFilters?.({});
      window.QingZhangHzAppRouter.controller.switchView('transactions');
      return;
    }
    if (serverLedgerMode()) {
      state.savedAt = Math.max(Date.now(),Number(state.savedAt||0)+1);
      // 预算提醒写钩子（同 saveCofferEntry：导入保存 POST 前重算提醒快照，
      // changed 才动 payload；失败不阻断导入保存）。
      if (typeof window.QingZhangHzAppLegacyActionsSyncBudgetAlerts === 'function') {
        try { window.QingZhangHzAppLegacyActionsSyncBudgetAlerts(state); } catch (e) { /* 提醒同步失败不阻断保存 */ }
      }
      localStorage.setItem(`${KEY}:unsynced`,JSON.stringify({format:'qingzhang-backup',...state}));
      const revision = await window.QingZhangCofferLocal.saveWithRevision({snapshot:state, revision:serverRevision, authHeaders, intent: approvedReplace ? 'replace' : undefined});
      serverRevision = revision;
      // 云端模式：服务端已确认，不再写整本明文镜像（旧镜像一并清除）。
      if (syncMode === 'cloud' && !localDevMode) { try { localStorage.removeItem(KEY); } catch (e) { /* 清除失败不阻断 */ } }
      else localStorage.setItem(KEY,JSON.stringify(state));
      localStorage.removeItem(`${KEY}:unsynced`);
      hideStorageWarning(); refreshClassifier();
      // 模块壳：经共同提交门回写 store（迟到/同 revision 防护 + 深拷贝隔离），
      // 导入成功后 store 与闭包持同一份新权威（阈值/停用规则随之生效）。
      if (typeof window !== 'undefined' && typeof window.QingZhangHzAppLegacyActionsBridgeAfterSave === 'function') {
        try { window.QingZhangHzAppLegacyActionsBridgeAfterSave(state, revision); } catch (e) { /* 回写失败不回滚已保存数据 */ }
      }
      toast(message);
      resetImport(); closeModals(); setFilters({});
      switchView('transactions');
      return;
    }
    if (saveAndRender(message)) {
      resetImport(); closeModals(); setFilters({}); switchView('transactions'); return;
    }
    state = original;
    errorAt('#importError', t('import.unsaved'));
  } catch (e) { state = original; serverRevision = beforeRevision; errorAt('#importError', e.message); }
  finally { importDraft.committing = false; if (importDraft.preview) renderImportPreview(); }
}

// =========================================================
// 全局点击分发（对齐 app.js handleAction 语义）
// =========================================================
async function handleAction(event) {
  const button = event.target.closest('button, [data-view], a[data-view]');
  if (!button) return;
  const d = button.dataset;
  try {
    if ('importRemove' in d) return removeEditedImportRow();
    if (d.importRestoreRow) return importSession.restoreRemovedRow(d.importRestoreRow);
    if (d.importEdit) return openImportEntry(d.importEdit);
    if (d.repaymentInclude) return chooseRepaymentMode(d.repaymentInclude, 'record');
    if (d.importReset) return resetImportEntry(d.importReset);
    if (d.duplicateChoice) {
      chooseImportDuplicate(d.duplicateId, d.duplicateChoice);
      $$('[data-duplicate-choice]').find(item => item.dataset.duplicateId===d.duplicateId&&item.dataset.duplicateChoice===d.duplicateChoice)?.focus();
      return;
    }
    if (d.homePeriodValue) { homeFlowPeriod = d.homePeriodValue; renderHome(); return; } // 15d/month/3m/all/custom 五档，custom 档渲染日期输入
    if (d.homeViewValue) { homeFlowView = d.homeViewValue; renderHome(); return; } // both 双轴 / money-in / money-out / balance 视图切换
    if (d.walletUnit) { walletUnit = d.walletUnit; renderWallet(); return; } // Dollars / In yuan 金额单位切换
    if (d.inboxFilter) { inboxFilter = d.inboxFilter; renderInbox(); return; } // Inbox 筛选 chips（all/needs/coffer）
    if (d.inboxReview) return switchView('review', true);
    if (d.inboxImport) { openModal('#importModal'); return; } // 回到进行中的导入核对：不 reset，会话草稿原样保留（同 closeImportEntry 的 reopen 路径）
    if (d.settingsTheme) { saveSettingsPatch({ theme: d.settingsTheme }); renderSettings(); return; } // 配色四档：light/dark/contrast/auto（auto 跟随系统）
    if (d.settingsTextSize) { saveSettingsPatch({ textSize: d.settingsTextSize }); renderSettings(); return; } // 字号三档：normal/large/xl
    // 注意：amountsEye 不在 handleAction 里处理——bindUi 已直接绑定 click，
    // document 级委托会在冒泡阶段再次命中同一按钮，造成一次点击触发两次 toggle。
    if (d.view) return switchView(d.view);
    if (d.undoImport) return undoImport(d.undoImport);
    if (d.flowChip) {
      const f = readFilters();
      f.flow = d.flowChip;
      setFilters(f);
      renderTransactions();
      return;
    }
    if (d.ledgerMode) { ledgerMode = d.ledgerMode; renderTransactions(); return; }
    if (d.calendarDay) {
      const f = readFilters();
      setFilters({...f, from:d.calendarDay, to:d.calendarDay});
      ledgerMode = 'list';
      renderTransactions();
      return;
    }
    if (d.manage) { manageTab = d.manage; renderCategories(); return; }
    // localdev 下 data-edit（Home Recent activity 等行）改道只读详情层；legacy 模式保持 openEntry。
    // 例外：待核对视图的「编辑详情」按钮（data-edit-edit）直达编辑器，与按钮文案/用途一致。
    if (d.editEdit) return localDevMode ? openCofferEntry(d.editEdit) : openEntry(d.editEdit);
    if (d.edit) return localDevMode ? openCofferDetail(d.edit) : openEntry(d.edit);
    if (d.duplicate) return openEntry(d.duplicate, true);
    if (d.delete) return deleteTransactions(new Set([d.delete]));
    if (d.confirm) {
      const t = state.transactions.find(t => t.id===d.confirm);
      if (!t) return;
      const id = CSS.escape(t.id);
      const category = $(`[data-review-category="${id}"]`)?.value;
      const mode = $(`[data-review-rule="${id}"]`)?.value || 'none';
      const keyword = $(`[data-review-keyword="${id}"]`)?.value || '';
      try { const message = confirmReviewedCategory(t, category, mode, keyword); saveAndRender(message); }
      catch (error) { toast(error.message); if (mode==='keyword') $(`[data-review-keyword="${id}"]`)?.focus(); }
      return;
    }
    if (d.categoryEdit) return serverLedgerMode() ? beginCategoryEdit(d.categoryEdit) : editCategory(d.categoryEdit);
    if (d.categoryHide) {
      if (serverLedgerMode()) return await toggleCofferCategory(d.categoryHide);
      const c = state.categories.find(c => L.keyOf(c)===d.categoryHide); if (c) { c.hidden=!c.hidden; saveAndRender(c.hidden?t('cat.hidecat'):t('cat.showcat')); } return;
    }
    if (button.id === 'cofferAddCategory') return beginCategoryEdit();
    if (button.id === 'cofferRuleCancel') { if (!categorySaving) { cofferRuleDraft = null; renderCofferCategories(); } return; }
    if (button.id === 'cofferRuleSave') return await saveCofferRule();
    if (button.id === 'cofferCategoryCancel') { if (!categorySaving) { categoryDraft = null; renderCofferCategories(); } return; }
    if (d.categoryDelete) {
      const c = state.categories.find(c => L.keyOf(c)===d.categoryDelete);
      if (!c) return;
      if (state.transactions.some(t=>t.category===c.label&&t.flow===c.flow)||state.templates.some(t=>t.entry.category===c.label)||Object.values(config.fallbackByFlow).includes(c.label)) { toast('分类正在使用或是默认兜底分类，可以隐藏，或先转移相关交易'); return; }
      askConfirm(t('cat.deletecat'), T.lang()==='en'?`Delete “${c.label}”?`:`确认删除「${c.label}」？`, () => {
        state.categories = state.categories.filter(x=>x!==c);
        Object.keys(state.rules).forEach(k=>{ if (state.rules[k]===c.label) delete state.rules[k]; });
        Object.keys(state.exactRules||{}).forEach(k=>{ if (state.exactRules[k]===c.label) delete state.exactRules[k]; });
        saveAndRender(t('cat.deletedcat'));
      });
      return;
    }
    if (d.tagEdit) return editTag(d.tagEdit);
    if (d.tagDelete) { askConfirm(T.lang()==='en'?'Remove tag':t('cat.removedtag'), T.lang()==='en'?`Remove “${d.tagDelete}”? Entries themselves are kept.`:`移除「${d.tagDelete}」？交易本身会保留。`, () => { state.tags=state.tags.filter(t=>t!==d.tagDelete); state.transactions.forEach(t=>t.tags=t.tags.filter(x=>x!==d.tagDelete)); state.templates.forEach(t=>t.entry.tags=(t.entry.tags||[]).filter(x=>x!==d.tagDelete)); saveAndRender('标签已移除'); }); return; }
    if (d.ruleEdit) {
      if (serverLedgerMode()) return beginCofferRuleEdit(d.ruleKind,d.ruleEdit);
      return editRule(d.ruleKind, d.ruleEdit);
    }
    if (d.ruleDelete) {
      if (serverLedgerMode()) {
        if (categorySaving) return;
        const dictionary = d.ruleKind==='merchant' ? state.exactRules : state.rules;
        if (!Object.prototype.hasOwnProperty.call(dictionary||{},d.ruleDelete)) return;
        askConfirm('Delete sorting rule','Only this selected rule will be deleted. Existing entries stay unchanged.',()=>deleteCofferRule(d.ruleKind,d.ruleDelete));
        return;
      }
      askConfirm(t('cat.deleterule'), t('cat.deleterule.note'), () => { if (d.ruleKind==='merchant') delete state.exactRules[d.ruleDelete]; else delete state.rules[d.ruleDelete]; saveAndRender('规则已删除'); }); return;
    }
    if (d.templateUse) { const t = state.templates.find(t=>t.id===d.templateUse); if (t) openEntry(null, false, t.entry); return; }
    if (d.templateDelete) { askConfirm(t('cat.deletetemplate'), t('cat.deletetemplate.note'), () => { state.templates=state.templates.filter(t=>t.id!==d.templateDelete); saveAndRender(t('cat.deletedtemplate')); }); return; }
    if (d.templateEdit) {
      const t = state.templates.find(t=>t.id===d.templateEdit);
      if (t) openEditor(T.lang()==='en'?'Edit template':'编辑模板', `
        <label class="qz-field"><span class="qz-label">${t('cat.template.name')}</span><input class="hz-input" name="name" value="${esc(t.name)}" required maxlength="100"></label>
        <label class="qz-field"><span class="qz-label">${t('cat.template.defaultamount')}</span><input class="hz-input" name="amount" type="number" min="0.01" step="0.01" value="${Math.abs(t.entry.amount)}" required></label>
        <label class="qz-field"><span class="qz-label">${t('entry.categorylabel')}</span><select class="hz-select" name="category">${categoryOptions(t.entry.flow, t.entry.category)}</select></label>
        <label class="qz-field"><span class="qz-label">${t('editor.note')}</span><textarea class="hz-input hz-textarea" name="note">${esc(t.entry.note)}</textarea></label>`, fd => {
        const amount = Number(fd.get('amount'));
        if (!Number.isFinite(amount)||amount<=0) throw Error(t('cat.template.enteramount'));
        t.name = String(fd.get('name')).trim();
        t.entry.amount = t.entry.flow==='income'?amount:-amount;
        t.entry.category = fd.get('category');
        t.entry.note = fd.get('note');
        saveAndRender(t('cat.templateupdated'));
      });
      return;
    }
    if (d.accountEdit) return editAccount(d.accountEdit);
    if (d.accountHide) { const a = state.accounts.find(a=>a.id===d.accountHide); if (a) { a.hidden=!a.hidden; saveAndRender(a.hidden?t('acct.archived2'):t('acct.restored')); } return; }
    if (d.accountDelete) {
      const a = state.accounts.find(a=>a.id===d.accountDelete);
      if (!a) return;
      if (state.transactions.some(t=>t.accountId===a.id||t.targetAccountId===a.id)) { toast(t('acct.inuse')); return; }
      askConfirm(t('acct.delete'), T.lang()==='en'?`Delete “${a.name}”?`:`确认删除「${a.name}」？`, () => { state.accounts=state.accounts.filter(x=>x!==a); saveAndRender(t('acct.deleted')); });
      return;
    }
    if (d.accountFilter) { setFilters({account:d.accountFilter}); switchView('transactions'); return; }
    if (d.overviewCategory) { setFilters({...L.range('month'), currency:$('#overviewCurrency')?.value||'CNY', flow:'expense', category:'expense|'+d.overviewCategory}); switchView('transactions'); return; }
    if (d.analysisGroup) { const idx = (analysisResult?.groups||[]).findIndex(g=>g.name===d.analysisGroup); if (idx>=0) drillGroup(idx); return; }
    if (d.comparisonRow !== undefined) { drillComparisonRow(Number(d.comparisonRow), d.comparisonPrevious==='true'); return; }
    if ('clauseRemove' in d) { clauses.splice(Number(d.clauseRemove),1); renderClauses(); page=1; renderTransactions(); return; }
    if (d.orgSelect) { orgMode.current = d.orgSelect; await renderOrganizations(); return; }
    if (d.orgTab) { orgMode.tab = d.orgTab; await renderOrgTab(); return; }
    if (d.orgAccept) {
      await orgFetch(`/api/organizations/${d.orgAccept}/join`, {method:'POST', body: JSON.stringify({})});
      orgMode.current = d.orgAccept;
      await renderOrganizations();
      if (state.accounts.filter(a=>!a.hidden).length) orgShareNewPrompt();
      return;
    }
    if (d.orgDecline) { await orgFetch(`/api/organizations/${d.orgDecline}/decline`, {method:'POST'}); await renderOrganizations(); return; }
    if (d.orgEditShare) { await orgSaveSharing(d.orgEditShare); return; }
    if (d.orgUnshare) { orgUnshare(d.orgUnshare); return; }
    if (d.orgRemove) { orgRemoveMember(d.orgRemove); return; }
    // ---- Together · Group 分账交互 ----
    if (d.groupOpen) { groupMode.current = d.groupOpen; switchView('group'); await renderGroup(); return; }
    if (d.groupNew !== undefined && d.groupNew !== false) return groupNewPrompt();
    if (button.id === 'togetherNewBtn') return groupNewPrompt();
    if (d.groupAccept) {
      await groupFetch(`/api/groups/${d.groupAccept}/join`, { method: 'POST', body: JSON.stringify({}) });
      groupMode.current = d.groupAccept;
      await renderTogether();
      return;
    }
    if (d.groupDecline) { await groupFetch(`/api/groups/${d.groupDecline}/decline`, { method: 'POST' }); await renderTogether(); return; }
    if (d.groupSettleIndex !== undefined) {
      const transfer = groupDetailCache?.settlePath?.[Number(d.groupSettleIndex)];
      if (!transfer) return;
      await groupFetch(`/api/groups/${groupMode.current}/settle`, { method: 'POST', body: JSON.stringify({ from: transfer.from, to: transfer.to, amount: String(transfer.amount) }) });
      toast(t('together.settled'));
      await renderGroup();
      return;
    }
    if (d.groupDelExpense) {
      const expense = (groupDetailCache?.expenses || []).find(e => e.id === d.groupDelExpense);
      askConfirm(t('together.group.deleteexpense'), T.lang()==='en'?`Delete “${expense?.description || 'this expense'}”? Splits and balances update with it.`:`确认删除「${expense?.description || '这笔支出'}」？分摊与净额会随之更新。`, async () => {
        await groupFetch(`/api/groups/${groupMode.current}/expenses/${d.groupDelExpense}`, { method: 'DELETE' });
        toast(t('together.group.expensedeleted'));
        await renderGroup();
      });
      return;
    }
    if (d.groupRemove) {
      const member = (groupDetailCache?.members || []).find(m => m.userId === d.groupRemove);
      askConfirm(t('org.members.remove'), T.lang()==='en'?`Removes ${member?.email || 'this member'} from the group along with their expenses and settlements.`:`将把 ${member?.email || '该成员'} 移出群组，其名下支出与结款记录一并删除。`, async () => {
        await groupFetch(`/api/groups/${groupMode.current}/remove-member`, { method: 'POST', body: JSON.stringify({ userId: d.groupRemove }) });
        await renderGroup();
      });
      return;
    }
    if (button.id === 'togetherJoinBtn') return groupJoinPrompt();
    if (button.id === 'groupAddBtn') return groupAddExpensePrompt();
    if (button.id === 'groupInviteBtn') {
      openEditor(t('org.members.invite'), `<label class="qz-field"><span class="qz-label">${T.lang()==='en'?'Their email':'对方邮箱'}</span><input class="hz-input" name="email" type="email" required placeholder="member@example.com"></label>`, async fd => {
        await groupFetch(`/api/groups/${groupMode.current}/invite`, { method: 'POST', body: JSON.stringify({ email: String(fd.get('email')) }) });
        toast(t('org.members.invited.together') || (T.lang()==='en'?'Invitation sent; it shows on the Together page after they sign in':'邀请已发送，对方登录后会在 Together 页看到'));
        await renderGroup();
      });
      return;
    }
    if (button.id === 'groupLeaveBtn') {
      askConfirm(t('together.group.leave'), t('org.removewarning'), async () => {
        await groupFetch(`/api/groups/${groupMode.current}/leave`, { method: 'POST' });
        groupMode.current = null;
        switchView('together');
        await renderTogether();
      });
      return;
    }
    if (button.id === 'orgCreate') { await orgCreate(); return; }
    if (button.id === 'orgRefresh') { await renderOrganizations(); return; }
    if (button.id === 'orgLeave') { askConfirm(t('org.leave'), t('org.leavewarning'), async () => { await orgFetch(`/api/organizations/${orgMode.current}/leave`, {method:'POST'}); orgMode.current=null; await renderOrganizations(); }); return; }
    if (button.id === 'orgShareNew') { await orgSaveSharing(); return; }
    if (button.id === 'orgShareSkip') { closeModals(); return; }
    if (button.id === 'orgInvite') {
      openEditor(t('org.members.invite'), `<label class="qz-field"><span class="qz-label">${T.lang()==='en'?'Their email':'对方邮箱'}</span><input class="hz-input" name="email" type="email" required placeholder="member@example.com"></label>`, async fd => {
        await orgFetch(`/api/organizations/${orgMode.current}/invite`, {method:'POST', body: JSON.stringify({email:String(fd.get('email'))})});
        toast(t('org.members.invited'));
      });
      return;
    }
    if (button.id === 'orgAnalyze') {
      if (!orgMode.visible?.rows?.length) { toast(T.lang()==='en'?'No visible entries to analyze yet':'当前没有可见交易可分析'); return; }
      orgAnalysis = {rows:orgMode.visible.rows, name:orgMode.detail?.name||'组织'};
      analysisBase = {};
      const period = $('#insightsPeriod'); if (period) period.value='all';
      const from = $('#insightsFrom'), to = $('#insightsTo');
      if (from) from.value='';
      if (to) to.value='';
      switchView('insights');
      renderInsights();
      return;
    }
    if (button.id === 'clearAnalysisScope') { analysisBase={}; renderInsights(); return; }
    if (button.id === 'clearOrgAnalysis') { orgAnalysis=null; renderInsights(); return; }
    if (button.id === 'clearDemoBtn') { prepareRealData(); saveAndRender(t('acct.demo')); return; }
    if (button.id === 'batchConfirm') { state.transactions.filter(t=>selected.has(t.id)).forEach(t=>{t.confirmed=true;t.confidence=1;t.reason='批量确认';delete t.inboxPending;delete t.needsReview;delete t.reviewType;if(t.refundStatus==='unmatched')t.refundStatus='acknowledged';}); saveAndRender('选中交易已确认'); return; }
    if (button.id === 'batchCategory') return batchEditCategory();
    if (button.id === 'batchTags') return batchEditTags();
    if (button.id === 'batchDelete') return deleteTransactions(selected);
    if (button.id === 'batchClear') { selected.clear(); renderTransactions(); return; }
    if (button.id === 'prevPage') { page--; renderTransactions(); return; }
    if (button.id === 'nextPage') { page++; renderTransactions(); return; }
    if (button.id === 'prevCalendar' || button.id === 'nextCalendar') {
      const monthInput = $('#calendarMonth');
      if (monthInput) {
        const step = button.id==='prevCalendar'?-1:1;
        const [y, m] = monthInput.value.split('-').map(Number);
        monthInput.value = L.localDate(new Date(y, m-1+step, 1)).slice(0,7);
        renderTransactions();
      }
      return;
    }
    if (button.id === 'chooseAgain') { resetImport(); return; }
    if (button.id === 'confirmImport') { confirmImport(); return; }
    if (button.id === 'importEntryBack') { closeImportEntry(); return; }
  } catch (error) { toast(error.message||t('msg.operationfailed')); }
}

// ---------- 事件绑定 ----------
function handleImportChange(event) {
  if (importDraft.committing) return;
    if (event.target.dataset?.creditAccount) { try { chooseCreditAccount(event.target.dataset.creditAccount, event.target.value); } catch (error) { errorAt('#importError', error.message); } }
    if (event.target.dataset?.importAccount) { try { chooseImportAccount(event.target.dataset.importAccount, event.target.value); } catch (error) { errorAt('#importError', error.message); } }
    if (event.target.dataset?.walletTarget || event.target.dataset?.walletRemember) {
      try {
        if (event.target.dataset.walletTarget) chooseWalletAccount(event.target.dataset.walletTarget, event.target.value);
        else chooseWalletRemember(event.target.dataset.walletRemember, event.target.checked);
      } catch (error) { errorAt('#importError', error.message); }
    }
    if (event.target.dataset?.paymentMethod) { try { choosePaymentMethodAccount(event.target.dataset.paymentMethod, event.target.value); } catch (error) { errorAt('#importError', error.message); } }
    if (event.target.dataset?.holdingChoice) { importDraft.holdingChoices[event.target.dataset.holdingChoice] = event.target.value; renderImportPreview(); }
    if (event.target.dataset?.repaymentMode) { try { chooseRepaymentMode(event.target.dataset.repaymentMode, event.target.value); } catch (error) { errorAt('#importError', error.message); } }
    if (event.target.dataset?.repaymentSource) { try { chooseRepaymentSource(event.target.dataset.repaymentSource, event.target.value); } catch (error) { errorAt('#importError', error.message); } }
    if (event.target.dataset?.repaymentLink) { try { chooseRepaymentLink(event.target.dataset.repaymentLink, event.target.value); } catch (error) { errorAt('#importError', error.message); } }
    if (event.target.dataset?.repaymentRemember) { try { chooseRepaymentRemember(event.target.dataset.repaymentRemember, event.target.checked); } catch (error) { errorAt('#importError', error.message); } }
}
function bindUi() {
  configureLocalDevShell();
  $('#authRetry')?.addEventListener('click', () => location.reload());
  $$('.qz-viewnav').forEach(n => n.addEventListener('click', () => switchView(n.dataset.view)));
  $('#addBtn')?.addEventListener('click', () => localDevMode ? openCofferEntry() : openEntry());
  $('#homeAddBtn')?.addEventListener('click', () => localDevMode ? openCofferEntry() : openEntry());
  $('#sideAddBtn')?.addEventListener('click', () => localDevMode ? openCofferEntry() : openEntry());
  $('#fabAdd')?.addEventListener('click', event => { event.preventDefault(); localDevMode ? openCofferEntry() : openEntry(); });
  $('#entryDeleteSaved')?.addEventListener('click', () => deleteEditedEntry());
  $('#cofferClose')?.addEventListener('click', closeCofferEntry);
  $('#cofferSave')?.addEventListener('click', saveCofferEntry);
  $('#cofferSeeIt')?.addEventListener('click', seeCofferEntry);
  $('#cofferFlowFields')?.addEventListener('click', event => {
    const button = event.target.closest('button'); if (!button || cofferSaving) return;
    readCofferFields();
    if (button.id==='cofferDeleteEntry') return deleteEditedEntry(true);
    if (button.dataset.cofferKind && !['transfer','balance'].includes(cofferDraft.flow)) { cofferDraft.flow=button.dataset.cofferKind; cofferDraft.category=''; }
    if (button.dataset.cofferCategory) cofferDraft.category=button.dataset.cofferCategory;
    cofferSavedId=''; renderCofferEntry();
  });
  $('#cofferKeypad')?.addEventListener('click', event => {
    const button = event.target.closest('[data-coffer-key]'); if (!button || cofferSaving) return;
    updateCofferAmount(window.QingZhangCofferLocal.keypad(cofferDraft.raw,button.dataset.cofferKey,cofferDraft.currency));
  });
  document.addEventListener('input', event => { if (event.target.id==='cofferAmountInput') { updateCofferAmount(event.target.value); } });
  $('#cofferFlowFields')?.addEventListener('change', event => onCofferFieldChange(event.target));
  $('#cofferFlowFields')?.addEventListener('input', event => { if (event.target.id !== 'cofferAmountInput') onCofferFieldInput(); });
  $('#transactionsBody')?.addEventListener('input', event => { if (event.target.id==='cofferSearch') { activityFilters.search=event.target.value; renderCofferActivity(); $('#cofferSearch')?.focus(); } });
  $('#transactionsBody')?.addEventListener('change', event => {
    if (event.target.id==='cofferPeriod') { activityFilters.period=event.target.value; renderCofferActivity(); }
    if (event.target.dataset.cofferSelect) { event.target.checked?activitySelected.add(event.target.dataset.cofferSelect):activitySelected.delete(event.target.dataset.cofferSelect); renderCofferActivity(); }
  });
  $('#transactionsBody')?.addEventListener('click', event => {
    const button=event.target.closest('button'); if(!button) return;
    if (button.dataset.cofferFlow) { activityFilters.flow=button.dataset.cofferFlow; renderCofferActivity(); }
    if (button.dataset.cofferDetail) openCofferDetail(button.dataset.cofferDetail);
    if (button.id==='cofferReset') { activityFilters={search:'',flow:'all',period:'all'}; renderCofferActivity(); }
    if (button.id==='cofferClearSelection') { activitySelected.clear(); renderCofferActivity(); }
    if (button.id==='cofferDelete') deleteCofferSelection();
  });
  // Wallet 页与 Activity 共用 data-coffer-detail 只读详情入口；行由 renderWallet 动态重建，走事件委托。
  $('#walletBody')?.addEventListener('click', event => {
    const button = event.target.closest('button'); if (!button) return;
    if (button.dataset.cofferDetail) openCofferDetail(button.dataset.cofferDetail);
  });
  // 详情层（原版 TxnDetail）：只读渲染，唯一动线是 Edit → openCofferEntry（转账编辑器 locked 态），返回 → detailBack。
  $('#detailBody')?.addEventListener('click', event => {
    const button = event.target.closest('button'); if (!button) return;
    if (button.dataset.detailEdit) openCofferEntry(button.dataset.detailEdit);
    if ('detailBack' in button.dataset) detailBack();
  });
  $$('[data-import]').forEach(n => n.addEventListener('click', () => { resetImport(); openModal('#importModal'); }));
  $$('[data-close]').forEach(n => n.addEventListener('click', () => { if (stagedEntryOriginal) closeImportEntry(); else closeModals(); }));
  $$('.qz-scrim').forEach(n => n.addEventListener('click', e => { if (e.target === n) { if (stagedEntryOriginal) closeImportEntry(); else closeModals(); } }));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { if ($('#editorModal')?.dataset.entryDelete) closeModals(); else if (cofferFlow) closeCofferEntry(); else if (stagedEntryOriginal) closeImportEntry(); else closeModals(); }
    if (e.key === 'Tab') {
      const modal = $('#editorModal')?.dataset?.entryDelete ? $('#editorModal') : $$('.qz-scrim:not(.qz-hidden)')[0];
      if (!modal) return;
      const focusable = [...modal.querySelectorAll('button,input,select,textarea,a[href]')].filter(el => !el.disabled && el.getClientRects().length);
      const first = focusable[0], last = focusable.at(-1);
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    }
  });
  // 主点击分发（覆盖动态生成的按钮）。
  document.addEventListener('click', handleAction);
  // 交易表选择框。
  document.addEventListener('change', event => {
    if (event.target.dataset?.select) {
      event.target.checked ? selected.add(event.target.dataset.select) : selected.delete(event.target.dataset.select);
      renderTransactions();
    }
    handleImportChange(event);
    if (event.target.id === 'calendarMonth') renderTransactions();
    // Home 卡片：粒度 select 与 custom 日期输入。
    if (event.target.id === 'homeUnitSelect') { homeFlowUnit = event.target.value; renderHome(); }
    if (event.target.id === 'homeCustomFrom' || event.target.id === 'homeCustomTo') {
      if (homeFlowPeriod === 'custom') { homeCustomFrom = $('#homeCustomFrom')?.value || ''; homeCustomTo = $('#homeCustomTo')?.value || ''; renderHome(); }
    }
  });
  // 记一笔弹窗。
  const addForm = $('#addForm');
  addForm?.addEventListener('submit', saveEntry);
  addForm?.querySelectorAll('[name=entryType]').forEach(el => el.addEventListener('change', renderCategoryOptions));
  $('#entryAccount')?.addEventListener('change', () => {
    const accounts = stagedEntryOriginal ? importEntryAccounts() : state.accounts;
    const a = accounts.find(a => a.id === $('#entryAccount').value);
    if (a) $('#addForm').elements.currency.value = a.currency;
  });
  // 编辑器弹窗。
  const editorForm = $('#editorForm');
  editorForm?.addEventListener('submit', submitEditorForm);
  // 导入弹窗。
  $('#fileInput')?.addEventListener('change', e => { if (e.target.files?.length) handleFiles(e.target.files); });
  const importArea = $('#importFormArea');
  // 导入弹窗：dropzone 点击选文件、键盘可达、拖入高亮。
  const dropzone = $('#importDropzone');
  dropzone?.addEventListener('click', () => $('#fileInput')?.click());
  dropzone?.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#fileInput')?.click(); } });
  importArea?.addEventListener('dragover', e => { e.preventDefault(); dropzone?.classList.add('qz-dropzone--over'); });
  importArea?.addEventListener('dragleave', () => dropzone?.classList.remove('qz-dropzone--over'));
  importArea?.addEventListener('drop', e => { e.preventDefault(); dropzone?.classList.remove('qz-dropzone--over'); handleFiles(e.dataTransfer?.files); });
  // 新建分类 / 新建账户按钮。
  $('#newCategory')?.addEventListener('click', chooseManageNew);
  $('#categoriesBody')?.addEventListener('submit', event => { if (event.target.id==='cofferCategoryForm') saveCofferCategory(event); });
  $('#categoriesBody')?.addEventListener('input', event => {
    if (cofferRuleDraft && ['cofferRuleMatch','cofferRuleCategory','cofferRuleKind'].includes(event.target.id) && !categorySaving) {
      readCofferRuleDraft();
      const save=$('#cofferRuleSave'); if (save) save.disabled=!cofferRuleDraft.match.trim();
    }
    if (event.target.closest('#cofferCategoryForm') && !categorySaving) {
      readCategoryDraft();
      const save=event.target.form?.querySelector('[type="submit"]');
      if (save) save.disabled=!categoryDraft?.label.trim();
    }
    if (event.target.id==='cofferConfidence') {
      categoryConfidence=Number(event.target.value);
      event.target.style.setProperty('--fill', `${Math.round((categoryConfidence-50)/45*100)}%`);
      const value=$('#cofferConfidenceValue'); if (value) value.textContent=`${categoryConfidence}%`;
    }
  });
  $('#categoriesBody')?.addEventListener('change', event => {
    if (cofferRuleDraft && ['cofferRuleCategory','cofferRuleKind'].includes(event.target.id) && !categorySaving) readCofferRuleDraft();

  });
  $('#newAccount')?.addEventListener('click', () => editAccount());
  $('#overviewCurrency')?.addEventListener('change', renderOverview);
  // Settings 页 switch/select 委托（配色与字号走 handleAction 的 data-* 分支）。
  $('#settingsBody')?.addEventListener('change', event => {
    if (event.target.matches?.('[data-settings-motion]')) { saveSettingsPatch({ reduceMotion: event.target.checked }); renderSettings(); return; }
    if (event.target.matches?.('[data-settings-amounts]')) { saveSettingsPatch({ hideAmounts: event.target.checked }); renderSettings(); return; }
  });
  // 顶栏眼睛按钮：本次会话临时显示/隐藏金额。
  $('#amountsEye')?.addEventListener('click', toggleAmountsHidden);
  // 顶栏用户按钮：跳到账户页「账号与安全」。
  const focusTopSearch = () => {
    switchView('transactions');
    requestAnimationFrame(() => { const input = $('#cofferSearch') || $('#searchFilter'); input?.focus(); });
  };
  $$('[data-top-search]').forEach(button => button.addEventListener('click', focusTopSearch));
  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !$('#ledgerApp')?.hidden) {
      event.preventDefault(); focusTopSearch();
    }
  });
  $('#authUser')?.addEventListener('click', () => { switchView('accounts'); $('#secH')?.scrollIntoView({behavior: motionReduced() ? 'auto' : 'smooth', block:'center'}); });
  // 侧栏清空按钮（与账户页一致）。
  $('#wipeData')?.addEventListener('click', () => {
    if (state.demo) { prepareRealData(); saveAndRender(t('acct.demo')); return; }
    if (!state.transactions.length && !state.accounts.length) { toast(t('acct.emptyledger')); return; }
    askConfirm(t('acct.wipeconfirm'), t('acct.wipeconfirm.note', {scope: syncMode==='cloud'?t('acct.wipeconfirm.scope.cloud'):t('acct.wipeconfirm.scope.local'), txns: state.transactions.length, accounts: state.accounts.length}), () => {
      state = { ...emptyState(), categories: L.singleTierLedger({categories: clone(config.categories)}).categories };
      saveAndRender(t('acct.wiped'), 'replace');
      setFilters({});
      switchView('overview');
    });
  });
  // 登录门（Supabase 分支）提交。
  const authForm = $('#authForm');
  const authModal = $('#authModal');
  if (authForm && authModal) {
    const submit = $('#authSubmit'), modeControls = authModal.querySelectorAll('input[name="authMode"]');
    let submitting = false;
    const mode = () => authModal.querySelector('input[name="authMode"]:checked')?.value || 'login';
    const syncAuthMode = () => {
      const register = mode() === 'register';
      setHidden($('#confirmField'), !register);
      const forgot = $('#authForgotPassword');
      if (forgot) setHidden(forgot, register);
      $('#authTitle').textContent = register?t('auth.register'):t('auth.login');
      if (submit) submit.textContent = register?t('auth.register'):t('auth.login');
      authForm.password.autocomplete = register?'new-password':'current-password';
      errorAt('#authError','');
    };
    authModal.querySelectorAll('input[name="authMode"]').forEach(radio => radio.addEventListener('change', syncAuthMode));
    authForm.addEventListener('submit', async event => {
      event.preventDefault();
      if (!window.QingZhangAuth || submitting) return;
      const register = mode() === 'register';
      const fd = new FormData(authForm), email = String(fd.get('email')||''), password = String(fd.get('password')||''), confirm = String(fd.get('confirm')||'');
      submitting = true;
      if (submit) { submit.disabled = true; submit.textContent = register?t('auth.registering'):t('auth.loggingin'); }
      modeControls.forEach(radio => { radio.disabled = true; });
      errorAt('#authError','');
      try {
        if (register) {
          if (confirm !== password) throw Error(t('auth.password.mismatch'));
          const result = await window.QingZhangAuth.signUp(email, password);
          if (result.needsConfirmation) { errorAt('#authError', t('auth.register.sent')); return; }
          await afterAuthChange();
        } else {
          await window.QingZhangAuth.signIn(email, password);
          await afterAuthChange();
        }
      } catch (error) { errorAt('#authError', error.message||(register?t('auth.register.failed'):t('auth.login.failed'))); }
      finally {
        submitting = false;
        if (submit) { submit.disabled = false; submit.textContent = register?t('auth.register'):t('auth.login'); }
        modeControls.forEach(radio => { radio.disabled = false; });
      }
    });
  }
  $('#loginBtn')?.addEventListener('click', () => showAuthGate(''));
}
async function afterAuthChange() {
  authMode.active = await ensureAuthSession();
  if (authMode.active) location.reload();
  else await handleAuthExpiry();
}

// =========================================================
// 初始化（对齐 dist/app.js init）
// =========================================================
async function init() {
  try {
    // 首屏前应用显示设置（主题/减动效/字号/金额隐藏/语言），避免加载后才闪切。
    loadSettings();
    applySettings();
    // 静态壳文案（data-i18n 标注的侧栏/顶栏/视图标题/弹窗）按语言填充。
    window.QingZhangI18n?.applyStaticText?.();
    window.addEventListener('pageshow', event => { if (event.persisted) { hideLedger(); location.reload(); } });
    const responses = await Promise.all([fetch('./classifier-rules.json'), fetch('./merchant-overrides.json')]);
    if (!responses[0].ok) throw Error(t('cat.rulload'));
    config = await responses[0].json();
    defaultOverrides = responses[1].ok ? await responses[1].json() : {};
    {
      const response = await fetch('/api/auth/config', { cache:'no-store' });
      if (!response.ok) throw Error(t('auth.config.readfailed'));
      const authConfig = await response.json();
      if (typeof authConfig?.required !== 'boolean') throw Error(t('auth.config.invalid'));
      if (authConfig.localdev) {
        if (!window.QingZhangLocalDevAuth) throw Error(t('auth.localdev.loadfailed'));
        window.QingZhangLocalDevAuth.restore();
        authMode = { required:true, active:false };
        orgMode.enabled = authConfig.organizations === true;
        accountDeletionEnabled = false;
        localDevMode = true;
      } else if (authConfig.required) {
        if (!window.QingZhangAuth) throw Error(t('auth.loadfailed'));
        window.QingZhangAuth.configure({ url: authConfig.supabaseUrl, anonKey: authConfig.anonKey });
        authMode = { required:true, active:false };
        orgMode.enabled = authConfig.organizations === true;
        accountDeletionEnabled = authConfig.accountDeletion === true;
      }
      syncMode = (authConfig.cloud || authConfig.mode === 'cloud') ? 'cloud' : 'local';
    }
    window.addEventListener('storage', event => {
      if (authMode.required && !localDevMode && event.key === 'qingzhang-auth') location.reload();
      if (localDevMode && event.key === 'qingzhang-localdev-session') location.reload();
    });
    const signedIn = !authMode.required || await ensureAuthSession();
    if (authMode.required) {
      const activeUser = localDevMode ? window.QingZhangLocalDevAuth.currentUser() : window.QingZhangAuth.currentUser();
      KEY = signedIn && activeUser ? `${BASE_KEY}:user:${activeUser.id}` : `${BASE_KEY}:signed-out`;
      currentUserId = activeUser?.id || null;
    }
    if (!signedIn) { state = emptyState(); showAuthGate(''); return; }
    state = window.QingZhangClassifierRuntime.currentLedger(await loadProjectLedger(syncMode === 'cloud' ? emptyState() : load()),config);
    if (authMode.required && !authMode.active) return;
    // 存储位置提示。
    if (syncMode === 'cloud') {
      const pillText = $('#storagePillText'); if (pillText) pillText.textContent = t('top.storage.cloud');
      const p = $('#privacyNote'); if (p) p.textContent = t('acct.cloudnote');
    } else if (projectLedgerEnabled) {
      const pillText = $('#storagePillText'); if (pillText) pillText.textContent = t('top.storage.project');
      const p = $('#privacyNote'); if (p) p.textContent = t('acct.projectnote');
    }
    if (!state.categories.length) state.categories = L.singleTierLedger({categories: clone(config.categories)}).categories;
    refreshClassifier();
    refreshFilterOptions();
    setFilters({});
    bindUi();
    switchView(serverLedgerMode() ? 'home' : 'overview');
    window.QingZhangApp = { getState: () => clone(state), core: L };
    // Home「Your groups」显示实际组织数：登录初始化后静默拉一次（失败不阻塞页面）。
    if (orgMode.enabled && authMode.active) {
      orgFetch('/api/organizations').then(list => { orgMode.orgCount = list.organizations || []; updateInboxBadge(); }).catch(() => {});
    }
    // 分账群组（localdev /api/groups）同样静默拉一次：Home 卡片与 Inbox people chip 用。
    if (serverLedgerMode() && authMode.active) {
      groupFetch('/api/groups').then(list => { groupMode.groupCount = list.groups || []; groupMode.inviteCount = (list.invitations || []).length; updateInboxBadge(); }).catch(() => {});
    }
    // 冒烟测试钩子（仅暴露视图切换与状态读取，不新增业务行为）。
    window.QingZhangHzUI = { switchView, render, getSettings: () => clone(settings), getState: () => clone(state), getCategoryView: (label, flow) => clone(categoryView(label, flow)), getTransactionCategory: id => clone(transactionCategory(state.transactions.find(t => t.id === id) || {})), getMappingReport: () => clone(window.QingZhangCategoryMigration.audit(state, config)), openCofferEntry, openCofferDetail, saveCofferEntry, getCofferDraft: () => clone(cofferDraft), getRevision: () => serverRevision, beginCategoryEdit, saveCofferCategory, toggleCofferCategory, getCategoryDraft: () => clone(categoryDraft), isCategorySaving: () => categorySaving, renderTogether, renderGroup, groupFetch };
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
}

// =========================================================
// 浏览器壳动作表（评审第 3 条修复）：本文件在浏览器不加载；业务动作经
// window.QingZhangHzAppLegacyActions 暴露给适配层（app/actions-legacy.js
// 经宿主把本文件源码以经典脚本注入时可用；vm/冒烟路径不受影响——
// 该全局只在宿主显式读取时被消费）。
// =========================================================
if (typeof window !== 'undefined' && window) {
  window.QingZhangHzAppLegacyActions = {
    // 弹窗基础。
    openModal, closeModals, openEditor, askConfirm, submitEditorForm, editorSubmit: (...args) => editorSubmit ? editorSubmit(...args) : undefined,
    // 编辑器弹窗关闭回调装配位（待核对批量预览：取消/scrim/Escape/X 关闭时
    // 作废预览授权名单；一次消费即清空，见 closeModals）。
    setEditorModalCloseHook: fn => { editorModalCloseHook = typeof fn === 'function' ? fn : null; },
    isCofferFlowOpen: () => cofferFlow, closeCofferEntry,
    isStagedImportEntryOpen: () => Boolean(stagedEntryOriginal), closeImportEntry,
    isCategoryDeletePending: () => categoryDeletePending,
    // localdev 壳模式（module 壳下 bindUi 不跑；bootstrap 第 8.5 步经本表
    // 调用：body qz-coffer-local、qz-coffer-local-only/-hidden 显隐、标题）。
    configureLocalDevShell, refreshShellIdentity,
    // Coffer 记一笔（localdev）。
    openCofferEntry, saveCofferEntry, seeCofferEntry, renderCofferEntry, readCofferFields,
    onCofferFlowFieldClick: button => {
      if (cofferSaving) return;
      if (button.dataset.cofferKind && !['transfer','balance'].includes(cofferDraft.flow)) { cofferDraft.flow=button.dataset.cofferKind; cofferDraft.category=''; }
      if (button.dataset.cofferCategory) cofferDraft.category=button.dataset.cofferCategory;
      cofferSavedId=''; renderCofferEntry();
    },
    onCofferKeypadClick: button => {
      if (cofferSaving) return;
      updateCofferAmount(window.QingZhangCofferLocal.keypad(cofferDraft.raw,button.dataset.cofferKey,cofferDraft.currency));
    },
    onCofferAmountInput: input => updateCofferAmount(input.value),
    onCofferFlowFieldInput: onCofferFieldInput, onCofferFlowFieldChange: onCofferFieldChange,
    deleteEditedEntry, deleteCofferSelection, openCofferDetail, detailBack,
    // legacy 记一笔 / 编辑器动作。
    openEntry, saveEntry, renderCategoryOptions, toggleAmountsHidden, downloadCSV,
    useEntryTemplate: id => {
      const template = state.templates.find(item => item.id === id);
      if (template) { populateEntry(template.entry); $('#addForm').elements.date.value = today(); }
    },
    expandCofferEntry: () => {
      const draft = cofferDraft, original = state.transactions.find(item => item.id === draft.id);
      closeCofferEntry();
      openEntry(draft.id);
      populateEntry({...original, ...draft, amount:draft.flow==='balance' && original?.amount<0 ? -Number(draft.raw) : draft.raw,
        time:draft.date+' '+draft.clock, tags:draft.tags.split(/[,，]/).map(tag=>tag.trim()).filter(Boolean)});
      if (!draft.raw) $('#addForm').elements.amount.value = '';
    },
    // 导入闭环。
    resetImport, handleFiles, confirmImport,
    // 批量/删除/导出/备份/撤回/确认。
    deleteTransactions, batchEditCategory, batchEditTags, exportFilteredCsv, exportCSV, downloadBackup, undoImport, confirmReviewedCategory,
    batchConfirm: ids => {
      const idSet = ids instanceof Set ? ids : new Set(ids || []);
      const store = window.QingZhangHzAppRouter && window.QingZhangHzAppRouter.store;
      const state = store ? store.getState() : window.QingZhangHzAppLegacyActions._internal.state;
      const updated = JSON.parse(JSON.stringify(state));
      updated.transactions.filter(t=>idSet.has(t.id)).forEach(t=>{t.confirmed=true;t.confidence=1;t.reason='批量确认';delete t.inboxPending;delete t.needsReview;delete t.reviewType;if(t.refundStatus==='unmatched')t.refundStatus='acknowledged';});
      if (store) store.setState(updated); else window.QingZhangHzAppLegacyActions._internal.state = updated;
      return window.QingZhangHzAppLegacyActionsBridgePersist(updated, '选中交易已确认');
    },
    confirmReviewed: id => {
      const txn = state.transactions.find(item => item.id === id);
      if (!txn) return;
      const esc = CSS.escape(txn.id);
      const category = $(`[data-review-category="${esc}"]`)?.value;
      const mode = $(`[data-review-rule="${esc}"]`)?.value || 'none';
      const keyword = $(`[data-review-keyword="${esc}"]`)?.value || '';
      try { const message = confirmReviewedCategory(txn, category, mode, keyword); saveAndRender(message); }
      catch (error) { toast(error.message); if (mode==='keyword') $(`[data-review-keyword="${esc}"]`)?.focus(); }
    },
    // 分类与规则（readXxxDraft/saveCofferRule/beginCofferRuleEdit 带 local
    // 参数的包装：页面实例的草稿位在 local；DOM 读回 + 落 local）。
    beginCategoryEdit, readCategoryDraft, beginCofferRuleEdit, readCofferRuleDraft, saveCofferRule, deleteCofferRule, editCategory, editRule, toggleCofferCategory,
    readCofferRuleDraftLocal: local => {
      if (!local.cofferRuleDraft) return;
      local.cofferRuleDraft.match = $('#cofferRuleMatch')?.value ?? local.cofferRuleDraft.match;
      local.cofferRuleDraft.category = $('#cofferRuleCategory')?.value ?? local.cofferRuleDraft.category;
      local.cofferRuleDraft.kind = $('#cofferRuleKind')?.value || local.cofferRuleDraft.kind;
    },
    readCategoryDraftLocal: local => {
      const form = $('#cofferCategoryForm');
      if (!form || !local.categoryDraft) return;
      for (const name of ['flow','label','keywords']) if (form.elements[name]) local.categoryDraft[name] = form.elements[name].value;
    },
    saveCofferRuleLocal: local => window.QingZhangHzAppLegacyActionsBridgeSaveCofferRule(local),
    beginCofferRuleEditLocal: (kind, originalKey, local) => window.QingZhangHzAppLegacyActionsBridgeBeginCofferRuleEdit(kind, originalKey, local),
    deleteCofferRuleFlow: (kind, match, local) => {
      // module 壳：读 store 权威（闭包 state 可能滞后）；删除提交走统一
      // committer 通道（deleteRule），失败保持 before、确认弹窗内联报错。
      const store = window.QingZhangHzAppRouter && window.QingZhangHzAppRouter.store;
      const current = store ? store.getState() : state;
      const dictionary = kind==='merchant' ? current.exactRules : current.rules;
      if (!Object.prototype.hasOwnProperty.call(dictionary||{}, match)) return;
      const deleteAction = window.QingZhangHzAppPages && window.QingZhangHzAppPages.deleteRule;
      const run = typeof deleteAction === 'function' ? () => deleteAction(kind, match) : () => deleteCofferRule(kind, match);
      askConfirm(T.lang()==='en'?'Delete sorting rule':'删除分类规则', T.lang()==='en'?'Only this selected rule will be deleted. Existing entries stay unchanged.':'只删除这条规则，已有交易保持不变。', run);
    },
    // 账户。
    editAccount, toggleAccountHidden: id => { const a = state.accounts.find(a => a.id===id); if (a) { a.hidden=!a.hidden; saveAndRender(a.hidden?t('acct.archived2'):t('acct.restored')); } },
    deleteAccount: id => {
      const a = state.accounts.find(a => a.id===id);
      if (!a) return;
      if (state.transactions.some(t=>t.accountId===a.id||t.targetAccountId===a.id)) { toast(t('acct.inuse')); return; }
      askConfirm(t('acct.delete'), T.lang()==='en'?`Delete “${a.name}”?`:`确认删除「${a.name}」？`, () => { state.accounts=state.accounts.filter(x=>x!==a); saveAndRender(t('acct.deleted')); });
    },
    toggleCategoryHidden: key => { const c = state.categories.find(c => L.keyOf(c)===key); if (c) { c.hidden=!c.hidden; saveAndRender(c.hidden?t('cat.hidecat'):t('cat.showcat')); } },
    // 组织。
    orgCreate, orgSaveSharing, orgShareNewPrompt, orgRemoveMember, orgUnshare,
    orgLeaveFlow: () => askConfirm(t('org.leave'), t('org.leavewarning'), async () => { await orgFetch(`/api/organizations/${orgMode.current}/leave`, {method:'POST'}); orgMode.current=null; await renderOrganizations(); }),
    orgInviteFlow: () => {
      openEditor(t('org.members.invite'), `<label class="qz-field"><span class="qz-label">${T.lang()==='en'?'Their email':'对方邮箱'}</span><input class="hz-input" name="email" type="email" required placeholder="member@example.com"></label>`, async fd => {
        await orgFetch(`/api/organizations/${orgMode.current}/invite`, {method:'POST', body: JSON.stringify({email:String(fd.get('email'))})});
        toast(t('org.members.invited'));
      });
    },
    orgAnalyzeFlow: () => {
      if (!orgMode.visible?.rows?.length) { toast(T.lang()==='en'?'No visible entries to analyze yet':'当前没有可见交易可分析'); return; }
      orgAnalysis = {rows:orgMode.visible.rows, name:orgMode.detail?.name||'组织'};
      analysisBase = {};
      const period = $('#insightsPeriod'); if (period) period.value='all';
      const from = $('#insightsFrom'), to = $('#insightsTo');
      if (from) from.value='';
      if (to) to.value='';
      switchView('insights');
      renderInsights();
    },
    // 账号安全（renderAccounts :2832-2850 的内联绑定动作）。
    signOutFlow: () => {
      if (!window.QingZhangAuth?.currentUser()) return;
      askConfirm(t('top.logout'), t('acct.signout.note', {email: window.QingZhangAuth.currentUser().email||t('acct.you')}), async () => {
        hideLedger();
        setHidden($('#authLoading'), false);
        await projectSaveQueue;
        // 注销前清除设备加密缓存并广播其他标签（userId 取自当前会话）。
        try { await window.QingZhangHzLedgerCache?.handleSignOut?.(window.QingZhangAuth.currentUser()?.id || null); } catch (e) { /* 清理失败不阻断注销 */ }
        await window.QingZhangAuth.signOut();
        projectLedgerEnabled = false; authMode.active = false;
        state = emptyState();
        delete window.QingZhangApp;
        location.assign('/');
      });
    },
    switchUserFlow: () => {
      askConfirm(t('top.switchuser'), t('acct.switchuser.note', {email: window.QingZhangLocalDevAuth?.currentUser()?.email||''}), async () => {
        hideLedger();
        setHidden($('#authLoading'), false);
        await projectSaveQueue;
        try { await window.QingZhangHzLedgerCache?.handleSignOut?.(window.QingZhangLocalDevAuth?.currentUser()?.id || null); } catch (e) { /* 清理失败不阻断切换 */ }
        await window.QingZhangLocalDevAuth.signOut();
        projectLedgerEnabled = false; authMode.active = false;
        state = emptyState();
        delete window.QingZhangApp;
        KEY = `${BASE_KEY}:signed-out`;
        location.reload();
      });
    },
    wipeDataFlow: () => {
      if (state.demo) return window.QingZhangHzAppPages.saveLedgerChange(prepareRealDataOn, t('acct.demo'));
      if (!state.transactions.length && !state.accounts.length) { toast(t('acct.emptyledger')); return; }
      askConfirm(t('acct.wipeconfirm'), t('acct.wipeconfirm.note', {scope: syncMode==='cloud'?t('acct.wipeconfirm.scope.cloud'):t('acct.wipeconfirm.scope.local'), txns: state.transactions.length, accounts: state.accounts.length}), async () => {
        await saveSnapshot({ ...emptyState(), categories: L.singleTierLedger({categories: clone(config.categories)}).categories }, { message: t('acct.wiped'), intent: 'replace' });
        window.QingZhangHzAppPages.setFilters({});
        window.QingZhangHzAppRouter.controller.switchView('overview');
      });
    },
    clearDemoFlow: () => window.QingZhangHzAppPages.saveLedgerChange(prepareRealDataOn, t('acct.demo')),
    // 渲染刷新面（适配层/页面桥调用后重绘）。
    refreshClassifier, render, renderOrganizations, renderInsights, renderCofferCategories, renderSettings: () => renderSettings(),
    // 兼容闭包可见量。
    setFilters, readFilters, refreshFilterOptions,
    _internal: { get state() { return state; }, set state(next) { state = next; }, config: () => config, classifier: () => classifier, orgMode: () => orgMode, groupMode: () => groupMode, importDraft: () => importDraft, authMode: () => authMode, serverRevision: () => serverRevision, setServerRevision: v => { serverRevision = v; }, selected: () => selected, KEY: () => KEY, setKEY: v => { KEY = v; } },
    handleImportClick: handleAction, handleImportChange,
    setLegacySyncMode: value => { syncMode = value; },
    setLegacyLocalDevMode: value => { localDevMode = Boolean(value); },
    setLegacyActivitySelected: ids => { activitySelected = new Set(ids || []); },
    setLegacyConfig: next => { config = next; },
    // module 壳下 init() 不跑，classifier 停在 undefined；行分类（导入
    // 预览 rowToTransaction 的 classifier.classify 等）经适配层
    // syncLegacyFlags 触发一次重建（闭包 refreshClassifier 语义不变）。
    setLegacyClassifier: () => { refreshClassifier(); },
    setLegacyViewCategories: next => { viewCategories = next || []; },
    setLegacyOrgMode: next => Object.assign(orgMode, next),
    setLegacyAuthMode: next => { authMode = { ...authMode, ...(next || {}) }; },
    setLegacyServerRevision: v => { serverRevision = Number(v) || 0; },
    setLegacyKEY: v => { KEY = v || BASE_KEY; },
  };
}


// 带 local 的规则保存/编辑桥（pages/categories 的页面局部草稿 → 闭包
// commitCategory 保存闭环）。保存本体不重写（§4）。
window.QingZhangHzAppLegacyActionsBridgeSaveCofferRule = async local => {
  const draft = local && local.cofferRuleDraft;
  if (!draft || local.categorySaving) return;
  window.QingZhangHzAppLegacyActions.readCofferRuleDraftLocal(local);
  const store = window.QingZhangHzAppRouter && window.QingZhangHzAppRouter.store;
  // 统一写通道：与分类隐藏/规则启停同一条 committer 提交（expectedRevision
  // → 服务端真实 revision → 共同提交门；失败保持 before，绝不回写覆盖）。
  const commit = window.QingZhangHzAppPages && window.QingZhangHzAppPages.commitCategoryChange;
  if (typeof commit !== 'function') { if (local.cofferRuleDraft) local.cofferRuleDraft.error = '保存组件未初始化，请刷新后重试。'; return; }
  const match = window.QingZhangCofferLocal.normalizeRuleMatch(draft.match);
  local.cofferRuleDraft.match = match;
  local.categorySaving = true;
  // 立即重绘：规则表单进入「保存中」禁用态（与分类表单 saveCofferCategory
  // 同款）；否则提交期间按钮仍可点击。
  if (window.QingZhangHzAppRouter && window.QingZhangHzAppRouter.controller) window.QingZhangHzAppRouter.controller.renderCurrent();
  try {
    const result = await commit({
      mutate: pending => {
        const updated = window.QingZhangCofferLocal.updateSortingRule(pending, { kind: draft.kind, match, category: draft.category, originalKind: draft.originalKind, originalKey: draft.originalKey });
        pending.exactRules = updated.exactRules; pending.rules = updated.rules;
        if (updated.disabledRules !== undefined) pending.disabledRules = updated.disabledRules;
      },
      message: () => (window.QingZhangI18n ? window.QingZhangI18n.t('cat.rule.saved') : '规则已保存'),
    });
    if (!result || !result.ok) throw (result && result.error) || Error('保存失败，请重试');
    local.cofferRuleDraft = null;
  } catch (error) {
    // 失败：权威从未被改动（mutate 只动 pending 副本）——不回滚 store，
    // 草稿保留在 local（页面内联显示错误）。409 的服务端中文原文按当前
    // 语言走 cat.stale（与分类页 failureText 同款双语语义）。
    if (local.cofferRuleDraft) {
      const stale = error && error.code === 'REVISION_CONFLICT' && window.QingZhangI18n ? window.QingZhangI18n.t('cat.stale') : '';
      local.cofferRuleDraft.error = (stale && stale !== 'cat.stale' ? stale : error.message) || '保存失败，请重试';
    }
  } finally {
    local.categorySaving = false;
    if (window.QingZhangHzAppRouter && window.QingZhangHzAppRouter.controller) {
      if (window.QingZhangHzAppRouter.controller.pageLocal) {
        const pageLocalCategories = window.QingZhangHzAppRouter.controller.pageLocal('categories');
        if (pageLocalCategories) {
          pageLocalCategories.cofferRuleDraft = local.cofferRuleDraft;
          pageLocalCategories.categorySaving = local.categorySaving;
        }
      }
      // 成功与失败都重绘：成功时 onCommitted 的重绘发生在 categorySaving
      // 复位之前（按钮会停在禁用态），这里补一次终态渲染；失败时让
      // #cofferRuleError 内联显示。
      window.QingZhangHzAppRouter.controller.renderCurrent();
    }
  }
};
window.QingZhangHzAppLegacyActionsBridgeBeginCofferRuleEdit = (kind, originalKey, local) => {
  if (local.categorySaving) return;
  const store = window.QingZhangHzAppRouter && window.QingZhangHzAppRouter.store;
  const state = store ? store.getState() : window.QingZhangHzAppLegacyActions._internal.state;
  const b = window.QingZhangHzAppPages || {};
  const categoriesFor = (flow, includeHidden) => b.categoriesFor ? b.categoriesFor(flow, includeHidden) : [];
  const dictionary = kind==='merchant' ? state.exactRules || {} : state.rules || {};
  if (originalKey && !Object.prototype.hasOwnProperty.call(dictionary, originalKey)) return;
  local.cofferRuleDraft = { originalKind: originalKey?kind:'', originalKey, kind, match: originalKey, category: dictionary[originalKey] || categoriesFor(null,true).find(c=>['expense','income'].includes(c.flow))?.label || '', error:'' };
  if (window.QingZhangHzAppRouter && window.QingZhangHzAppRouter.controller && window.QingZhangHzAppRouter.controller.pageFor) {
    const instance = window.QingZhangHzAppRouter.controller.pageFor('categories');
    if (instance && typeof instance.renderCofferCategories === 'function') instance.renderCofferCategories();
  }
  const input = document.querySelector('#cofferRuleMatch');
  if (input) input.focus();
};


// 共享 commitCategory 桥（闭包 commitCategory 的 store/localdev 适配）。
// 统一走 committer 写通道（与规则保存/启停/阈值同一 expectedRevision 闭环）：
// 成功经共同提交门提交权威；失败保持 before，绝不把 (before,beforeRevision)
// 回写 store——那会覆盖期间另一通道成功提交的新数据（第四轮教训）。
window.QingZhangHzAppLegacyActionsBridgeCommitCategory = async (mutator, message) => {
  const commit = window.QingZhangHzAppPages && window.QingZhangHzAppPages.commitCategoryChange;
  if (typeof commit !== 'function') throw Error('保存组件未初始化，请刷新后重试。');
  const result = await commit({ mutate: mutator, message });
  if (!result || !result.ok) throw (result && result.error) || Error('保存失败，请稍候重试。');
  return result.revision;
};
// 认证头桥（bootstrap 的 makeAuthHeaders 实例注入）。
window.QingZhangHzAppLegacyAuthHeaders = null;

// 预算提醒写钩子（共享纯函数）：闭包各保存漏斗（saveCofferEntry/
// deleteCofferSelection/confirmImport localdev 分支/commitCategory/
// BridgeSaveCofferRule/BridgeCommitCategory/BridgePersist localdev 分支）在
// POST 前用 pending 上的最新交易重算 budget-alerts 快照并原地并入 pending。
// 语义与 actions-legacy 的 commitLedgerAction 写钩子完全一致：
//  - 仅在 QingZhangBudgetAlerts 已加载且 enabled 时计算；
//  - changed 才动 payload（syncAlerts 幂等 → no-op 保存保持 no-op）；
//  - reads 单调（同 id 保留 readAt，不重复提醒）；
//  - try/catch 由调用方兜底：提醒失败绝不阻断用户真实保存。
window.QingZhangHzAppLegacyActionsSyncBudgetAlerts = pending => {
  const core = (typeof window !== 'undefined' ? window : globalThis).QingZhangBudgetAlerts;
  if (!core || typeof core.syncAlerts !== 'function' || typeof core.isEnabled !== 'function') return;
  if (!pending || !core.isEnabled(pending)) return;
  const result = core.syncAlerts(pending, pending.transactions, new Date());
  if (result && result.changed && result.state && result.state.budgetAlerts) {
    pending.budgetAlerts = result.state.budgetAlerts;
  }
};


// 闭包提供完整草稿时，仍由统一写通道确认并提交。
window.QingZhangHzAppLegacyActionsBridgePersist = (next, message) => saveSnapshot(next, { message });

// init() 守卫（评审第 3 条装配方式）：浏览器 module 壳下 bootstrap 已接管
// init 序列/渲染/门面，本闭包不重复跑 init（避免 bindUi 双绑定与双 render）；
// 动作表（window.QingZhangHzAppLegacyActions）始终挂出。非浏览器宿主
// （vm 沙箱/冒烟 shim）无 script 标签 DOM，探测恒 false，init 照旧执行。
(function () {
  // 浏览器 module 壳判定：经典脚本在 </body> 前执行时，其后的
  // <script type="module"> 标签尚未被 HTML parser 解析（querySelectorAll
  // 返回 0），不能靠「后面有没有 module 标签」。改判「真浏览器 DOM」：
  // 真 document 的 querySelectorAll('*') 命中大量已解析节点；vm/冒烟
  // shim 的 document.querySelectorAll 恒返回 []（smoke-test.cjs:190），
  // 走「非浏览器」分支由宿主驱动 init。
  var realBrowserDom = false;
  try {
    if (typeof document !== 'undefined' && document && typeof document.querySelectorAll === 'function') {
      realBrowserDom = document.querySelectorAll('*').length > 10;
    }
  } catch (e) { /* 探测失败按非浏览器处理 */ }
  if (realBrowserDom) return;
  init();
})();

})();
