/* dist/sw.js — 清账 / Qingzhang service worker (scope "/").
 *
 * What it caches: code, styles, fonts, images and page shells, so the site loads
 * fast and the installed app opens offline.
 * What it NEVER caches: /api/* (private, revision-locked ledger data and auth),
 * any non-GET request, and anything from another origin.
 *
 * Pages: network first; offline → the cached copy, the app shell for /app/*, or
 * /offline.html. Assets: stale-while-revalidate (network first on localhost so
 * development never serves stale code). Bump VERSION when the precache list changes.
 */
const VERSION = 'mac-bookkeeping-1';
const SHELL_CACHE = `${VERSION}-shell`;
const RUNTIME_CACHE = `${VERSION}-runtime`;
const DEV = ['localhost', '127.0.0.1', '[::1]'].includes(self.location.hostname);

const PRECACHE = [
  '/app/', '/offline.html', '/manifest.webmanifest',
  '/hz/tokens.css', '/hz/bundle.css', '/qz/qz.css', '/qz/interface.css', '/qz/local.css', '/qz/tasks.css', '/qz/forecast.css', '/qz/reconcile.css', '/qz/assets.css', '/qz/subscriptions.css', '/qz/fonts-sc.css', '/qz/site/site.css', '/qz/app/pages/onboarding/onboarding.css',
  '/hz/assets/coffer-mark.svg', '/qz/icons/icon-192.png', '/qz/icons/icon-512.png',
  '/qz/shared/features.js', '/qz/shared/i18n.js', '/qz/shared/common.i18n.js', '/qz/shared/categories.i18n.js', '/qz/shared/prefs.js', '/qz/shared/session.js', '/qz/shared/pwa.js',
  '/qz/app/main.js', '/qz/app/router.js', '/qz/app/routes.js', '/qz/app/store.js', '/qz/app/model.js', '/qz/app/api.js',
  '/qz/app/ui.js', '/qz/app/layout.js', '/qz/app/money.js', '/qz/app/inbox-items.js', '/qz/app/inbox-items.i18n.js', '/qz/app/server-messages.i18n.js',
  '/qz/app/pages/money/_budget-totals.js', '/qz/app/pages/money/_insights-assist.js', '/qz/app/pages/money/_money-b-shared.js', '/qz/app/pages/money/_money-b-shared.i18n.js',
  '/qz/app/pages/money/tabs.js', '/qz/app/pages/money/tabs.i18n.js', '/qz/app/pages/home/home.i18n.js',
  '/qz/app/lib/cross-source.js', '/qz/app/pages/money/_rule-preview.js',
  '/hz-ui/app/ledger-commit.js',
  '/shared/ledger-rules.cjs?v=2', '/shared/group-settle.cjs', '/classifier-runtime.js', '/classifier.js', '/category-migration.js',
  '/import-accounts.js', '/import-batches.js', '/statement-links.js', '/credit-card-import.js',
  '/bank-pdf-import.js', '/import-session.js', '/analytics-core.js', '/hz-ui/coffer-local-core.js',
  '/classifier-rules.json', '/merchant-overrides.json',
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // One missing file must not block installation: add individually.
    await Promise.all(PRECACHE.map(url => cache.add(new Request(url, { cache: 'reload' })).catch(() => {})));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, RUNTIME_CACHE]);
    for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

const cacheable = response => response && response.ok && response.type === 'basic';

async function putRuntime(request, response) {
  if (!cacheable(response)) return;
  const cache = await caches.open(RUNTIME_CACHE);
  await cache.put(request, response.clone());
}

async function networkFirst(request, fallbacks = []) {
  try {
    const response = await fetch(request);
    if (cacheable(response)) await putRuntime(request, response);
    return response;
  } catch {
    const cached = await caches.match(request, { ignoreSearch: request.mode === 'navigate' });
    if (cached) return cached;
    for (const url of fallbacks) {
      const fallback = await caches.match(url);
      if (fallback) return fallback;
    }
    return new Response('', { status: 503, statusText: 'Offline' });
  }
}

async function staleWhileRevalidate(request) {
  const cached = await caches.match(request);
  const network = fetch(request).then(async response => { await putRuntime(request, response); return response; }).catch(() => null);
  if (cached) return cached;
  const response = await network;
  return response || new Response('', { status: 503, statusText: 'Offline' });
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return;

  if (request.mode === 'navigate') {
    const isApp = url.pathname === '/app' || url.pathname.startsWith('/app/');
    event.respondWith(networkFirst(request, isApp ? ['/app/', '/offline.html'] : ['/offline.html']));
    return;
  }
  if (DEV || url.pathname.endsWith('.json')) {
    event.respondWith(networkFirst(request));
    return;
  }
  event.respondWith(staleWhileRevalidate(request));
});
