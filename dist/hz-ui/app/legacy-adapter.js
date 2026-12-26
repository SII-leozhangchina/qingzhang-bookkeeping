// =========================================================
// app/legacy-adapter.js — 依赖适配层（迁移手册 §1.1，最先落地）
//
// 经典脚本（shared/ledger-rules.cjs、coffer-local-core.js、group-settle.js、
// category-migration.js、shared/classifier-runtime.cjs、import-session.js、i18n.js）
// 仍然以 <script> 经典加载并在本模块之前执行；这里只做一行转发，不重写业务。
//
// §7 零相对依赖规则：本文件不 import 兄弟模块；依赖一律来自 window.QingZhang*。
// window.QingZhangHzAppModules 在经典脚本装载阶段（app/registry.js）挂上，
// 运行时从这里取值——测试 vm 沙箱与浏览器同一取法。
// =========================================================

export function moduleHost() {
  if (typeof window !== 'undefined' && window.QingZhangHzAppModules) return window.QingZhangHzAppModules;
  if (typeof globalThis !== 'undefined' && globalThis.QingZhangHzAppModules) return globalThis.QingZhangHzAppModules;
  return {};
}

// window 缺省（vm 沙箱测试）：优先注入宿主（sandbox 里 window 就是全局），
// 其次 globalThis。都拿不到时转发函数抛错、常量转发返回 undefined-safe 包装。
function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}

export const L = host().QingZhangLedger;
export const T = host().QingZhangI18n;
export const t = (key, params) => host().QingZhangI18n.t(key, params);
export const lang = () => (host().QingZhangI18n ? host().QingZhangI18n.lang() : 'zh');
export const localeOf = () => (host().QingZhangI18n ? host().QingZhangI18n.localeOf() : 'zh-CN');
export const setLang = code => (host().QingZhangI18n ? host().QingZhangI18n.setLang(code) : undefined);
export const applyStaticText = () => (host().QingZhangI18n ? host().QingZhangI18n.applyStaticText() : undefined);
export const clone = value => JSON.parse(JSON.stringify(value));
export function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
export function uid() {
  return `e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
export const $$ = (selector, scope) => Array.from((scope || (typeof document === 'undefined' ? null : document)).querySelectorAll(selector));
export const $ = (selector, scope) => (scope || (typeof document === 'undefined' ? null : document)).querySelector(selector);
export function setHidden(el, hidden) {
  if (!el) return;
  el.hidden = Boolean(hidden);
  el.classList.toggle('qz-hidden', Boolean(hidden));
}

// ---------- CofferLocal（coffer-local-core.js :266 导出面）转发 ----------
const CofferLocal = () => host().QingZhangCofferLocal;
export const money = (...args) => CofferLocal().money(...args);
export const amountDigits = (...args) => CofferLocal().amountDigits(...args);
export const keypad = (...args) => CofferLocal().keypad(...args);
export const displayAmount = (...args) => CofferLocal().displayAmount(...args);
export const validateAmount = (...args) => CofferLocal().validateAmount(...args);
export const saveWithRevision = (...args) => CofferLocal().saveWithRevision(...args);
export const homePeriodRange = (...args) => CofferLocal().homePeriodRange(...args);
export const resolveHomeUnit = (...args) => CofferLocal().resolveHomeUnit(...args);
export const dayOffsetByDays = (...args) => CofferLocal().dayOffsetByDays(...args);
export const homeBalanceSeries = (...args) => CofferLocal().homeBalanceSeries(...args);
export const homeTrendGeometry = (...args) => CofferLocal().homeTrendGeometry(...args);
export const homeTrendReadout = (...args) => CofferLocal().homeTrendReadout(...args);
export const homeTrendTooltipPosition = (...args) => CofferLocal().homeTrendTooltipPosition(...args);
export const homeTrendBucketIndex = (...args) => CofferLocal().homeTrendBucketIndex(...args);
export const homeTrendKeyIndex = (...args) => CofferLocal().homeTrendKeyIndex(...args);
export const updateSortingRule = (...args) => CofferLocal().updateSortingRule(...args);
export const deleteSortingRule = (...args) => CofferLocal().deleteSortingRule(...args);

// ---------- GroupSettle（group-settle.js :156 导出面）转发 ----------
const GroupSettle = () => host().QingZhangGroupSettle;
export const sharesOf = (...args) => GroupSettle().sharesOf(...args);
export const netBalances = (...args) => GroupSettle().netBalances(...args);
export const settlementPath = (...args) => GroupSettle().settlementPath(...args);
export const validateSplit = (...args) => GroupSettle().validateSplit(...args);
export const toCents = (...args) => GroupSettle().toCents(...args);
export const fromCents = (...args) => GroupSettle().fromCents(...args);

// ---------- CategoryMigration / ClassifierRuntime 转发 ----------
export const categoryMigration = {
  resolve: (...args) => host().QingZhangCategoryMigration.resolve(...args),
  audit: (...args) => host().QingZhangCategoryMigration.audit(...args),
};
export const classifierRuntime = {
  compatibleCategories: (...args) => host().QingZhangClassifierRuntime.compatibleCategories(...args),
  automaticConfirmation: (...args) => host().QingZhangClassifierRuntime.automaticConfirmation(...args),
};

// ---------- ImportSession 工厂转发（hz-ui-app.js:115-120 用法照搬） ----------
export function createImportSession({ getLedger, potentialDuplicates, reconcileBankBalances, onChange }) {
  return host().QingZhangImportSession.create({ getLedger, potentialDuplicates, reconcileBankBalances, onChange });
}

// ---------- 认证请求头（hz-ui-app.js:164-169 原样迁出） ----------
// authMode.required 由 store 在创建时回填（makeAuthHeaders(requiredGetter)）；
// legacy-adapter 自身不持有 authMode 状态（共享状态唯一权威来源是 store）。
export function makeAuthHeaders(requiredGetter) {
  return async function authHeaders() {
    const localToken = window.QingZhangLocalDevAuth ? await window.QingZhangLocalDevAuth.accessToken() : null;
    if (localToken) return { Authorization: `Bearer ${localToken}` };
    const token = window.QingZhangAuth && requiredGetter() ? await window.QingZhangAuth.accessToken() : null;
    return token ? { Authorization: `Bearer ${token}` } : {};
  };
}

// orgFetch（hz-ui-app.js:2951-2957 原样迁出；签名 (path, options) => Promise<data>，
// 抛错文案「组织请求失败（status）」保持不变，authHeaders 由工厂注入）。
// 错误对象附结构化 status（数字 HTTP 状态码）：消费方（账户共享快照的
// 401/403/404 失效分支等）按 status 判定，不靠匹配文案字符串。
export function makeOrgFetch(authHeadersFn) {
  return async function orgFetch(path, options = {}) {
    const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...(await authHeadersFn()), ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = Error(data.message || `组织请求失败（${response.status}）`);
      error.status = response.status;
      if (typeof data.code === 'string') error.code = data.code;
      throw error;
    }
    return data;
  };
}

// groupFetch（hz-ui-app.js:3299 语义）：组接口复用 orgFetch（同一实例、同一错误处理）。
export function makeGroupFetch(orgFetchFn) {
  return function groupFetch(path, options) {
    return orgFetchFn(path, options);
  };
}
