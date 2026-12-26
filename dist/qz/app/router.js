// dist/qz/app/router.js — History API router for /app/*.
//
// Page module contract (see docs/qz-frontend-guide.md):
//   export default {
//     title: ctx => string,                      // document title (brand is appended)
//     load?: async ctx => data,                  // remote data; errors show errorState with retry
//     render: (ctx, data) => html`…`,            // pure: returns markup only
//     mount?: (root, ctx, data) => cleanup?,     // events, focus, timers; return a cleanup fn
//     live?: boolean,                            // default true: re-render on store changes
//   }
// ctx: { path, params, query, route, navigate, rerender, reload, setTitle }

import { matchRoute, REDIRECTS } from './routes.js';
import { t } from '../shared/i18n.js';
import { isRouteEnabled } from '../shared/features.js';
import { html, icon, emptyState, errorState, skeleton } from './ui.js';
import { store } from './store.js';

const moduleCache = new Map();
const scrollPositions = new Map();
let current = null;        // { key, route, ctx, page, data, cleanup, root }
let renderShell = null;    // (route) → { root } supplied by main.js
let sequence = 0;

export function navigate(path, { replace = false, state = null } = {}) {
  const url = new URL(path, window.location.origin);
  if (url.origin !== window.location.origin) { window.location.assign(path); return; }
  if (!/^\/app(\/|$)/.test(url.pathname)) { window.location.assign(url.href); return; }
  if (!replace && canPresent(url)) {
    present(url, state);
    return;
  }
  if (panel) {
    // A link out of the overlay should go Back to the page underneath it.
    closeSurface();
    replace = true;
  } else saveScroll();
  const key = String(Date.now());
  const data = { key, ...(state ? { state } : {}) };
  if (replace) window.history.replaceState(data, '', url.pathname + url.search + url.hash);
  else window.history.pushState(data, '', url.pathname + url.search + url.hash);
  route({ restoreScroll: false });
}

function saveScroll() {
  const key = window.history.state?.key;
  if (key) scrollPositions.set(key, window.scrollY);
}

const WARM_ROUTES = ['/app/money/entry/preview','/app/home', '/app/money', '/app/together', '/app/import', '/app/settings/profile', '/app/new'];

async function importPageModule(path) {
  try {
    const mod = await import(`./pages/${path}`);
    return mod.default;
  } catch {
    const mod = await import(`./pages/${path}?retry=${Date.now()}`);
    return mod.default;
  }
}

async function loadModule(path) {
  if (!moduleCache.has(path)) {
    moduleCache.set(path, importPageModule(path).catch(error => {
      moduleCache.delete(path);
      console.warn(`[router] page module ${path} unavailable`, error);
      return null;
    }));
  }
  return moduleCache.get(path);
}

/** Kick off loading the target route's JS module early (during boot). */
export function preloadRoute(pathname = window.location.pathname) {
  const resolved = REDIRECTS[pathname] || pathname;
  if (!isRouteEnabled(resolved)) return;
  const match = matchRoute(resolved);
  if (match?.route?.module) loadModule(match.route.module);
}

/** Pre-warm main navigation routes during browser idle time for instant tab transitions. */
export function warmCommonRoutes() {
  const schedule = window.requestIdleCallback || (fn => setTimeout(fn, 600));
  schedule(() => {
    for (const path of WARM_ROUTES) preloadRoute(path);
  });
}

const missingPage = {
  title: () => t('state.comingSoon'),
  render: () => emptyState({ title: t('state.comingSoon'), text: '', actionLabel: t('nav.home'), href: '/app/home', iconName: 'hourglass' }),
};
const notFoundPage = {
  title: () => t('state.notFoundTitle'),
  render: () => emptyState({ title: t('state.notFoundTitle'), text: t('state.notFoundBody'), actionLabel: t('nav.home'), href: '/app/home', iconName: 'map-pin' }),
};
const mvpPausedPage = {
  title: () => t('state.mvpPausedTitle'),
  render: () => html`<div class="hz-empty" style="max-width:520px;margin:24px auto">
    <h1 class="headline" id="qz-page-title" tabindex="-1" style="margin:0">${t('state.mvpPausedTitle')}</h1>
    <p class="hz-empty__text">${t('state.mvpPausedBody')}</p>
    <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center">
      <a class="hz-btn hz-btn--primary" href="/app/together">${t('state.mvpGoTogether')}</a>
      <a class="hz-btn hz-btn--secondary" href="/app/home">${t('nav.home')}</a>
    </div>
  </div>`,
};

function setTitle(text) {
  document.title = text ? `${text} · ${t('brand.name')}` : t('brand.name');
}

// A single history entry covers a transient task. The underlying route stays
// mounted, so search, selection, form values and scroll survive dismissal.
// Opening the same URL in a new tab still uses the ordinary standalone page.
const surfaces = new Map([
  ['money/entry.js', 'detail'], ['money/add-entry.js', 'entry'], ['search/search.js', 'palette'],
]);
let panel = null;
export const panelRoot = () => panel?.body;
export const panelKind = () => panel?.kind;
export const refreshPanel = () => panel?.ctx?.rerender();

function canPresent(url) {
  const module = matchRoute(url.pathname)?.route.module;
  return current?.route.layout === 'app' && surfaces.has(module)
    && current.route.module !== module && !(module === 'search/search.js' && panel)
    && !document.querySelector('.qz-scrim');
}

function closeSurface({ animate = false } = {}) {
  const old = panel;
  if (!old) return;
  panel = null;
  old.cleanup?.();
  const toasts = old.dialog.querySelector('.qz-toastwrap');
  if (toasts) document.body.append(toasts);
  for (const overlay of old.dialog.querySelectorAll('.qz-scrim')) overlay.querySelector('[data-dialog-close]')?.click();
  // Release native modal focus immediately. When a browser can keep a
  // closing dialog in the top layer, let its short exit transition finish.
  const dialog = old.dialog;
  dialog.close();
  dialog.inert = true;
  const exit = animate ? dialog.getAnimations?.() : null;
  if (exit?.length) Promise.allSettled(exit.map(animation => animation.finished)).then(() => dialog.remove());
  else dialog.remove();
  document.documentElement.classList.remove('qz-surface-open');
  setTitle(safeTitle(current.page, current.ctx, current.data));
}

function dismiss() {
  if (!panel || panel.page?.busy?.()) return;
  if (panel.parent) present(panel.parent.url, panel.parent.state, { returning: true });
  else window.history.back();
}

async function present(url, state, { returning = false, forward = false } = {}) {
  const match = matchRoute(url.pathname);
  const kind = surfaces.get(match.route.module);
  const previous = panel;
  const dialog = previous?.dialog || document.createElement('dialog');
  const body = document.createElement('div');
  const view = {
    url, state, kind, dialog, body, origin: previous?.origin || current.key,
    opener: previous?.opener || document.activeElement, dirty: previous?.dirty || false,
    parent: !returning && kind === 'entry' && previous?.kind === 'detail'
      ? { url: previous.url, state: previous.state } : null,
  };
  if (!previous) {
    document.querySelector('dialog.qz-surface:not([open])')?.remove();
    saveScroll();
  }
  previous?.cleanup?.();
  panel = view;
  if (!forward) {
    const data = { key: String(Date.now()), panelOrigin: view.origin, state };
    window.history[previous ? 'replaceState' : 'pushState'](data, '', url);
  }
  dialog.className = `hz-root qz-surface qz-surface--${kind}`;
  dialog.setAttribute('aria-label', t('brand.name'));
  body.className = 'qz-surface-body';
  body.innerHTML = String(skeleton(2));
  dialog.querySelector('.qz-surface-body')?.remove();
  dialog.prepend(body);
  if (!previous) {
    document.body.append(dialog);
    document.documentElement.classList.add('qz-surface-open');
    dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
    dialog.addEventListener('click', event => {
      if (event.target.closest('[data-panel-close]')) dismiss();
      else if (event.target === dialog) {
        const box = dialog.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dismiss();
      }
    });
    dialog.showModal();
  }
  const page = await loadModule(match.route.module);
  if (panel !== view) return;
  if (!page) { dismiss(); return; }
  const ctx = {
    path: url.pathname, params: match.params, query: url.searchParams, state, route: match.route,
    panel: true, navigate, dismiss: () => { if (panel === view) dismiss(); }, setTitle,
    rerender() {
      if (panel !== view) return;
      const active = document.activeElement;
      const focusId = body.contains(active) && active.id;
      const scroll = body.querySelector('[data-panel-scroll]')?.scrollTop || 0;
      view.cleanup?.();
      const title = safeTitle(page, ctx);
      dialog.setAttribute('aria-label', title);
      setTitle(title);
      body.innerHTML = String(page.render(ctx));
      view.cleanup = page.mount?.(body, ctx);
      const content = body.querySelector('[data-panel-scroll]');
      if (content) content.scrollTop = scroll;
      if (focusId) body.querySelector(`#${CSS.escape(focusId)}`)?.focus({ preventScroll: true });
    },
  };
  Object.assign(view, { page, ctx });
  try {
    await page.load?.(ctx);
    if (panel !== view) return;
    ctx.rerender();
    (body.querySelector('#entry-amount, #command-q') || body.querySelector('[data-panel-close]'))?.focus({ preventScroll: true });
  } catch (error) {
    if (panel !== view) return;
    console.error(error);
    body.innerHTML = String(html`<button class="hz-btn" data-panel-close>${icon('x')}${t('action.close')}</button>${errorState(error, { retry: '' })}`);
  }
}

function restoreHistory() {
  const state = history.state;
  if (state?.panelOrigin === current?.key && state?.panelOrigin && canPresent(location)) {
    present(new URL(location.href), state.state, { forward: true });
    return;
  }
  if (panel) {
    const old = panel;
    closeSurface({ animate: old.origin === state?.key });
    if (old.origin === state?.key) {
      if (old.dirty) refreshCurrent();
      const href = old.opener?.getAttribute?.('href');
      const focus = old.opener?.isConnected ? old.opener : href && document.querySelector(`a[href="${CSS.escape(href)}"]`);
      (focus || current.root).focus({ preventScroll: true });
      window.scrollTo(0, scrollPositions.get(old.origin) || 0);
      return;
    }
  }
  route({ restoreScroll: true });
}

/** Resolve the current URL and render its page. */
export async function route({ restoreScroll = true } = {}) {
  const pathname = window.location.pathname;
  const redirect = REDIRECTS[pathname];
  if (redirect) { window.history.replaceState({ key: String(Date.now()) }, '', redirect + window.location.search); return route(); }
  const run = ++sequence;
  const match = matchRoute(pathname);
  const paused = Boolean(match && !isRouteEnabled(pathname));
  const routeInfo = paused
    ? { ...match.route, layout: 'app', nav: '' }
    : (match?.route || { path: '*', module: '', layout: 'app', nav: '' });

  let preShell = null;
  const pendingPage = paused
    ? Promise.resolve(mvpPausedPage)
    : (match ? loadModule(routeInfo.module) : Promise.resolve(notFoundPage));
  const slowModuleTimer = setTimeout(() => {
    if (run !== sequence || !renderShell) return;
    teardown();
    preShell = renderShell(routeInfo);
    setTitle('');
    preShell.root.innerHTML = String(html`<h1 class="hz-visually-hidden" id="qz-page-title" tabindex="-1">${t('brand.name')}</h1>${skeleton(4)}`);
  }, 60);
  const resolvedPage = await pendingPage;
  clearTimeout(slowModuleTimer);
  const page = resolvedPage || missingPage;
  if (run !== sequence) return;

  if (!preShell) teardown();
  const shell = preShell || renderShell(routeInfo);
  const ctx = {
    path: pathname,
    params: match?.params || {},
    query: new URLSearchParams(window.location.search),
    state: window.history.state?.state || null,
    route: routeInfo,
    navigate,
    setTitle,
    isCurrent: () => run === sequence && !panel,
    rerender: () => paint(run),
    reload: () => load(run),
  };
  current = { key: window.history.state?.key, route: routeInfo, ctx, page, data: undefined, cleanup: null, root: shell.root };
  setTitle(safeTitle(page, ctx));
  await load(run, { first: true });
  if (run !== sequence) return;
  const saved = restoreScroll ? scrollPositions.get(window.history.state?.key) : undefined;
  window.scrollTo(0, saved || 0);
  if (!restoreScroll || saved === undefined) {
    const heading = document.getElementById('qz-page-title') || shell.root.querySelector('h1');
    if (heading) { if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }); }
  }
}

function safeTitle(page, ctx, data) {
  try { return page.title ? page.title(ctx, data) : ''; } catch { return ''; }
}

async function load(run, { first = false } = {}) {
  const page = current?.page;
  if (!page) return;
  if (page.load) {
    let slow = setTimeout(() => {
      if (run === sequence && current) current.root.innerHTML = String(html`<h1 class="hz-visually-hidden" id="qz-page-title" tabindex="-1">${safeTitle(page, current.ctx)}</h1>${skeleton(4)}`);
    }, first ? 150 : 0);
    try {
      current.data = await page.load(current.ctx);
    } catch (error) {
      clearTimeout(slow);
      if (run !== sequence) return;
      current.root.innerHTML = String(html`<h1 class="headline" id="qz-page-title" tabindex="-1">${safeTitle(page, current.ctx)}</h1>${errorState(error)}`);
      current.root.querySelector('[data-action="retry"]')?.addEventListener('click', () => load(run));
      return;
    }
    clearTimeout(slow);
    slow = null;
    if (run !== sequence) return;
  }
  paint(run);
}

// Horizontal tab lists keep the current section in view without scrolling
// the document or changing keyboard focus. Only the mounted page is observed.
const tabWidths = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
  for (const { target } of entries) {
    const active = target.querySelector('[aria-current="page"]');
    if (!active || !target.clientWidth || target.scrollWidth <= target.clientWidth) continue;
    const start = active.offsetLeft - target.offsetLeft;
    if (start < target.scrollLeft || start + active.offsetWidth > target.scrollLeft + target.clientWidth) {
      target.scrollLeft = start - (target.clientWidth - active.offsetWidth) / 2;
    }
  }
});

function paint(run) {
  if (!current || run !== sequence) return;
  const { page, ctx, root } = current;
  current.cleanup?.();
  current.cleanup = null;
  const focusId = document.activeElement && root.contains(document.activeElement) ? document.activeElement.id || document.activeElement.getAttribute('name') : null;
  try {
    root.innerHTML = String(page.render(ctx, current.data));
    setTitle(safeTitle(page, ctx, current.data));
    const cleanup = page.mount?.(root, ctx, current.data);
    tabWidths?.disconnect();
    for (const bar of root.querySelectorAll('nav.hz-tabs')) tabWidths?.observe(bar);
    current.cleanup = typeof cleanup === 'function' ? cleanup : null;
  } catch (error) {
    console.error(error);
    root.innerHTML = String(errorState(error, { retry: '' }));
    return;
  }
  if (focusId) (root.querySelector(`#${CSS.escape(focusId)}`) || root.querySelector(`[name="${CSS.escape(focusId)}"]`))?.focus?.({ preventScroll: true });
}

function teardown() {
  tabWidths?.disconnect();
  if (!current) return;
  try { current.cleanup?.(); } catch (error) { console.error(error); }
  current = null;
}

/** Re-render the current page (store change, language change). */
export function refreshCurrent({ force = false } = {}) {
  if (!current) return;
  if (panel) {
    panel.dirty = true;
    if (!force) return;
  }
  if (!force && current.page.live === false) return;
  paint(sequence);
}

export function startRouter({ shell }) {
  renderShell = shell;
  if (!window.history.state?.key) window.history.replaceState({ key: String(Date.now()) }, '', window.location.href);
  window.history.scrollRestoration = 'manual';
  window.addEventListener('popstate', restoreHistory);
  // Same-origin /app links become client-side navigations.
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!link || link.target || link.hasAttribute('download') || link.dataset.reload !== undefined) return;
    const url = new URL(link.getAttribute('href'), window.location.href);
    if (url.origin !== window.location.origin || !/^\/app(\/|$)/.test(url.pathname)) return;
    event.preventDefault();
    if (url.pathname === window.location.pathname && url.search === window.location.search) { refreshCurrent({ force: true }); return; }
    const target = url.pathname + url.search + url.hash;
    if (link.hasAttribute('data-entry-back') && panel) {
      window.history.back();
      return;
    }
    navigate(target);
  });
  store.subscribe(reason => {
    if (reason !== 'commit' && reason !== 'load' && !reason.startsWith('remote:')) return;
    refreshCurrent();
    if (panel?.kind === 'detail' && reason === 'commit') refreshPanel();
  });
  return route();
}

export const currentRoute = () => current?.route || null;
