// =========================================================
// Hash router for the modular Hz-UI shell.
//
// 模块化迁移（hz-ui-app.js 闭包 → ES modules）的路由器：
// - 纯函数核心 parse/format 可脱离浏览器测试（tests/router.test.mjs 直接 import）。
// - createRouter 接收注入的 environment（location/history/window/document），
//   默认绑定真实宿主，测试/沙箱可注入桩。
// - 本文件不 import 任何兄弟模块（迁移手册 §7 的零相对依赖规则）；
//   依赖一律来自 createRouter 参数与全局 window.*。
//
// 路由格式（迁移手册 §2）：
//   #/<view>                 无参数视图
//   #/<view>?id=<encoded>    带一个 id 参数（detail/group 的路由参数）
//   #/<view>/<encoded>       同一语义的 path 风格别名；parse 接受，
//                            format 统一产出 query 风格（parse→format 幂等归一）。
// 编码用 encodeURIComponent；decode 失败（URIError 或空 id）视为格式错误路由。
// =========================================================

export const PARAM_VIEWS = Object.freeze(['detail', 'group']);
// accountId 是账户范围筛选参数，仅 transactions/review 两视图接受（路由是
// 账户范围的唯一权威：清除筛选=导航到无参路由，刷新/前进后退天然还原）。
export const ACCOUNT_PARAM_VIEWS = Object.freeze(['transactions', 'review']);
// orgId 是账户共享（organizations）的目标社区参数：可选；Together 社区卡
// 点击经 #/organizations?orgId=<encoded> 直达对应社区（同 id 规则解码/去重）。
export const ORG_PARAM_VIEWS = Object.freeze(['organizations']);
export const RESERVED_PARAM_KEYS = Object.freeze(['id', 'accountId', 'tab', 'month', 'inbox', 'orgId']);

function acceptsParam(view, key) {
  return RESERVED_PARAM_KEYS.includes(key) && (key !== 'tab' || view === 'settings') && (key !== 'month' || view === 'reports' || view === 'insights') && (key !== 'inbox' || view === 'review') && (key !== 'orgId' || ORG_PARAM_VIEWS.includes(view));
}

function decodeParam(value) {
  if (value === undefined || value === null) return { ok: true, value: '' };
  const raw = String(value);
  if (raw === '') return { ok: false };
  try {
    const decoded = decodeURIComponent(raw);
    if (decoded === '') return { ok: false };
    return { ok: true, value: decoded };
  } catch (error) {
    if (error instanceof URIError) return { ok: false };
    throw error;
  }
}

function encodeParam(value) {
  const raw = value === undefined || value === null ? '' : String(value);
  return encodeURIComponent(raw);
}

// parse(hash) → { ok, route }；ok=false 表示格式错误（未知视图/registry 缺 key/
// id 解码失败/必需 id 缺失）。不做回退决策（那是 createRouter 的职责）。
export function parse(hash, registry) {
  const raw = hash === undefined || hash === null ? '' : String(hash);
  const hashPart = raw.startsWith('#') ? raw.slice(1) : raw;
  if (!hashPart.startsWith('/')) return { ok: false, reason: 'missing-slash', route: null };
  const withoutSlash = hashPart.slice(1);
  const queryAt = withoutSlash.indexOf('?');
  const pathPart = queryAt >= 0 ? withoutSlash.slice(0, queryAt) : withoutSlash;
  const queryPart = queryAt >= 0 ? withoutSlash.slice(queryAt + 1) : undefined;
  // path 风格别名：#/<view>/<encodedId>；仅允许一个附加段（多段=嵌套路径，格式错误）。
  const segments = pathPart.split('/');
  if (segments.length > 2) return { ok: false, reason: 'nested-path', route: null };
  const view = segments[0];
  const pathId = segments.length === 2 ? segments[1] : null;
  if (view === '') return { ok: false, reason: 'empty-view', route: null };
  if (!Object.prototype.hasOwnProperty.call(registry, view)) return { ok: false, reason: 'unknown-view', route: null };

  let params = {};
  const putParam = (key, encoded) => {
    if (!acceptsParam(view, key)) return 'unknown-param';
    if (key in params) return 'duplicate-param';
    const decoded = decodeParam(encoded);
    if (!decoded.ok) return 'id-decode';
    if (key === 'inbox' && decoded.value !== '1') return 'invalid-inbox';
    if (key === 'month' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(decoded.value)) return 'invalid-month';
    params[key] = decoded.value;
    return null;
  };
  if (pathId !== null) {
    if (queryPart !== undefined) return { ok: false, reason: 'mixed-param-styles', route: null };
    const problem = putParam('id', pathId);
    if (problem) return { ok: false, reason: problem, route: null };
  }
  const segmentsQ = queryPart === undefined ? [] : queryPart.split('&').filter(Boolean);
  for (const segment of segmentsQ) {
    const eq = segment.indexOf('=');
    if (eq < 0) return { ok: false, reason: 'param-missing-value', route: null };
    const problem = putParam(segment.slice(0, eq), segment.slice(eq + 1));
    if (problem) return { ok: false, reason: problem, route: null };
  }

  if (PARAM_VIEWS.includes(view)) {
    if (!('id' in params)) return { ok: false, reason: 'missing-id', route: null };
    if (params.id === '') return { ok: false, reason: 'empty-id', route: null };
  } else if ('id' in params) {
    return { ok: false, reason: 'id-not-allowed', route: null };
  }
  if ('accountId' in params && !ACCOUNT_PARAM_VIEWS.includes(view)) {
    return { ok: false, reason: 'param-not-allowed', route: null };
  }
  if ('orgId' in params && !ORG_PARAM_VIEWS.includes(view)) {
    return { ok: false, reason: 'param-not-allowed', route: null };
  }
  return { ok: true, route: { view, params: { ...params } } };
}

export function format(route) {
  if (!route || typeof route !== 'object') return '';
  const view = String(route.view || '');
  if (view === '') return '';
  if (!/^[A-Za-z0-9_-]+$/.test(view)) return '';
  const params = route.params || {};
  const query = Object.keys(params)
    .filter(key => acceptsParam(view, key))
    .sort()
    .map(key => `${key}=${encodeParam(params[key])}`)
    .join('&');
  return query ? `#/${view}?${query}` : `#/${view}`;
}

// 默认页按运行模式（迁移手册 §2 规则 1）：localdev/cloud → home，其他 → overview。
export function createDefaultRouteFactory() {
  return function getDefaultRoute(runtime) {
    const serverMode = runtime?.localDevMode || runtime?.syncMode === 'cloud';
    return { view: serverMode ? 'home' : 'overview', params: {} };
  };
}

export function isRouteSupported(route) {
  if (!route || typeof route !== 'object') return false;
  if (!PARAM_VIEWS.includes(route.view)) return true;
  const params = route.params || {};
  return typeof params.id === 'string' && params.id !== '';
}

function defaultEnvironment() {
  if (typeof window === 'undefined' || !window) return null;
  return {
    location: window.location,
    history: window.history,
    addHashChangeListener(listener) {
      window.addEventListener('hashchange', listener);
      return () => window.removeEventListener('hashchange', listener);
    },
  };
}

// createRouter({ registry, getDefaultRoute, isAuthed, isRouteSupported, getRuntime, onNavigate, environment })
// → { start, navigate, replace, current, parse, format, stop }
export function createRouter(options) {
  const registry = options.registry;

  const getDefaultRoute = options.getDefaultRoute || createDefaultRouteFactory();
  const isAuthed = options.isAuthed || (() => true);
  const routeSupported = typeof options.isRouteSupported === 'function' ? options.isRouteSupported : isRouteSupported;
  const onNavigate = typeof options.onNavigate === 'function' ? options.onNavigate : () => {};
  const env = options.environment || defaultEnvironment();

  let active = false;
  let removeHashChangeListener = null;
  let currentRoute = null;

  function runtimeSnapshot() {
    const source = typeof options.getRuntime === 'function' ? options.getRuntime() : null;
    return source || {};
  }

  function fallbackRoute(reason) {
    const fallback = getDefaultRoute(runtimeSnapshot());
    return { route: fallback, reason };
  }

  function handleHash(hash) {
    const parsed = parse(hash, registry);
    if (!parsed.ok) {
      const { route, reason } = fallbackRoute(`parse:${parsed.reason}`);
      replace(route);
      return { applied: false, route, reason: `parse:${parsed.reason}` };
    }
    const route = parsed.route;
    if (!routeSupported(route, runtimeSnapshot())) {
      const { route: fallback, reason } = fallbackRoute('unsupported');
      replace(fallback);
      return { applied: false, route: fallback, reason };
    }
    currentRoute = route;
    onNavigate(route);
    return { applied: true, route };
  }

  function onHashChange() {
    if (!active) return;
    handleHash(env ? env.location.hash : '');
  }

  function start() {
    if (active) return;
    active = true;
    if (!env) return;
    if (!isAuthed()) return; // 登录门未开（迁移手册 §2 规则 4）：不解析路由，由壳渲染登录门。
    removeHashChangeListener = env.addHashChangeListener(onHashChange);
    const hash = env.location.hash;
    if (!hash || hash === '' || hash === '#') {
      const route = getDefaultRoute(runtimeSnapshot());
      replace(route);
      return;
    }
    handleHash(hash);
  }

  function navigate(route, opts) {
    if (!active) return false;
    const target = format(route);
    if (!target) return false;
    if (env && env.location.hash === target) {
      // 同 hash 重复导航：直接驱动一次 onNavigate（保持幂等渲染语义）。
      return handleHash(target).applied;
    }
    if (env) {
      const previous = env.location.hash;
      env.location.hash = target;
      if (env.location.hash === previous && previous !== target) {
        return false;
      }
    } else {
      currentRoute = route;
      onNavigate(route);
    }
    return true;
  }

  function replace(route) {
    if (!active) return false;
    const target = format(route);
    if (!target) return false;
    currentRoute = route;
    if (env && env.history && typeof env.history.replaceState === 'function') {
      env.history.replaceState(null, '', target);
    }
    onNavigate(route);
    return true;
  }

  function stop() {
    active = false;
    if (removeHashChangeListener) {
      removeHashChangeListener();
      removeHashChangeListener = null;
    }
    currentRoute = null;
  }

  function current() {
    return currentRoute ? { view: currentRoute.view, params: { ...currentRoute.params } } : null;
  }

  const api = {
    start,
    navigate,
    replace,
    current,
    parse: hash => parse(hash, registry),
    format,
    stop,
  };
  // controller 注入点（bootstrap 先建 controller 后建 router；router 就绪
  // 后回填引用，controller.switchView 才能经 navigate 写 hash）。
  if (typeof options.setRouter === 'function') { try { options.setRouter(api); } catch (e) { /* 注入失败不阻断 */ } }
  return api;
}
