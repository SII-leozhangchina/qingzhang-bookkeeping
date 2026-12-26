// dist/qz/app/main.js — boot the signed-in app (SPA) at /app/*.
//   1. paint stored prefs + language (already done by the inline head snippet)
//   2. session: signed out → /login?next=…
//   3. load the books (revision-locked) and apply the user's saved preferences
//   4. start the router; keep the chrome (sidebar/top bar/tab bar) in sync

import { HIDDEN_AMOUNT, detectLang, setLang, onLangChange, t, register } from '../shared/i18n.js';
import { applyPrefs, storedPrefs, toggleAmounts } from '../shared/prefs.js';
import { initSession, isSignedIn } from '../shared/session.js';
import { registerServiceWorker } from '../shared/pwa.js';
import common from '../shared/common.i18n.js';
import serverMessages from './server-messages.i18n.js';
import { registerServerMessages } from './api.js';
import { store } from './store.js';
import { startRouter, refreshCurrent, panelRoot, panelKind, refreshPanel, navigate, currentRoute, preloadRoute, warmCommonRoutes } from './router.js';
import { inboxCount } from './inbox-items.js';
import { sidebar, topbar, tabbar, syncNewEntryLinks } from './layout.js';
import { html, errorState } from './ui.js';

register(common);
register(serverMessages.strings);
registerServerMessages(serverMessages.map);

const $ = selector => document.querySelector(selector);
const els = {
  boot: $('#qz-boot'), app: $('#qz-app'), side: $('#qz-side'), top: $('#qz-top'),
  page: $('#qz-page'), tabs: $('#qz-tabbar'), flow: $('#qz-flow'),
  skip: $('.qz-skip'),
};

function applyLanguagePreference() {
  const choice = store.qz?.prefs?.language || 'auto';
  setLang(choice === 'auto' ? detectLang() : choice, { persist: choice !== 'auto' });
}

function applyUserPrefs() {
  const prefs = store.qz?.prefs;
  if (!prefs) return;
  applyPrefs({ theme: prefs.theme, textSize: prefs.textSize, reduceMotion: prefs.reduceMotion });
}

let activeLayout = null;
let folded = false;
let booksOpen = false;
try { folded = localStorage.getItem('qz.folded') === '1'; } catch { /* optional preference */ }
function renderChrome(routeInfo = currentRoute()) {
  if (!routeInfo || routeInfo.layout !== 'app') return;
  els.app.dataset.page = routeInfo.path;
  els.app.classList.toggle('qz-folded', folded);
  const count = inboxCount();
  els.side.innerHTML = String(sidebar(routeInfo, folded, booksOpen, count));
  els.top.innerHTML = String(topbar(routeInfo.path, count));
  els.tabs.innerHTML = String(tabbar(routeInfo.nav));
  if (routeInfo.path === '/app/money') {
    const source = panelRoot() ? els.page.dataset.activityUrl : location.pathname + location.search;
    syncNewEntryLinks(source || '/app/money');
  }
}

/** Switch between the three layouts and return the element the page renders into. */
function shell(routeInfo) {
  booksOpen = routeInfo.nav === 'money';
  activeLayout = routeInfo.layout;
  const isApp = routeInfo.layout === 'app';
  els.boot.hidden = true;
  if (isApp) {
    if (!els.app.isConnected) els.flow.before(els.app);
    els.app.hidden = false;
  } else {
    els.app.hidden = true;
    if (els.app.isConnected) els.app.remove();
  }
  els.flow.hidden = isApp;
  els.skip?.setAttribute('href', isApp ? '#qz-page' : '#qz-flow');
  els.flow.className = routeInfo.layout === 'flow' ? 'hz-root hz-flow' : 'hz-root qz-bare';
  els.flow.innerHTML = '';
  els.page.innerHTML = '';
  if (isApp) renderChrome(routeInfo);
  return { root: isApp ? els.page : els.flow };
}

function bootError(error, retry) {
  els.boot.hidden = true;
  if (els.app.isConnected) els.app.remove();
  els.flow.hidden = false;
  els.flow.className = 'hz-root qz-bare qz-center';
  els.flow.innerHTML = String(html`<main>${errorState(error)}</main>`);
  els.flow.querySelector('[data-action="retry"]')?.addEventListener('click', retry);
}

async function boot() {
  applyPrefs(storedPrefs(), { persist: false });
  setLang(detectLang(), { persist: false });
  preloadRoute(window.location.pathname);
  try {
    await initSession({ verifyRemote: false });
  } catch (error) {
    bootError(error, () => window.location.reload());
    return;
  }
  if (!isSignedIn()) {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.replace(`/login?next=${next}`);
    return;
  }
  try {
    await store.load();
  } catch (error) {
    if (error?.code === 'expired') return;
    bootError(error, () => window.location.reload());
    return;
  }
  applyUserPrefs();
  applyLanguagePreference();
  if (store.qz.prefs.hideAmounts) applyPrefs({ hideAmounts: true }, { persist: false });

  // A brand-new account starts with onboarding (design Onboard1–6).
  if (store.revision === 0 && !store.qz.onboarding.done && /^\/app\/?(home)?$/.test(window.location.pathname)) {
    window.history.replaceState({ key: String(Date.now()) }, '', '/app/welcome/1');
    preloadRoute('/app/welcome/1');
  }

  await startRouter({ shell });
  els.boot.hidden = true;
  store.ensureRemote();
  warmCommonRoutes();

  store.subscribe(reason => {
    if (reason === 'commit') { applyUserPrefs(); }
    if (activeLayout === 'app' && (reason === 'commit' || reason.startsWith('remote:'))) renderChrome();
  });
  onLangChange(() => { renderChrome(); refreshCurrent({ force: true }); });

  els.side.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-fold')) {
      folded = !folded;
      try { localStorage.setItem('qz.folded', folded ? '1' : '0'); } catch { /* optional */ }
    } else if (button.hasAttribute('data-books')) booksOpen = !booksOpen;
    else return;
    renderChrome();
    els.side.querySelector(button.hasAttribute('data-fold') ? '[data-fold]' : '[data-books]')?.focus({ preventScroll: true });
  });

  document.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('[data-qz-amounts]')) {
      // Reformat captions, accessible tables and tooltips as well as visible figures.
      // Preserve in-progress form edits across the repaint.
      // Privacy changes apply to both the visible panel and the page behind it.
      const roots = [activeLayout === 'app' ? els.page : els.flow, panelRoot()].filter(Boolean);
      const fields = 'input:not([type="file"]):not([type="hidden"]), textarea, select';
      const edits = roots.map(root => Array.from(root.querySelectorAll(fields), field => ({
        key: field.id || field.name, value: field.value, checked: field.checked,
      })));
      const hidden = toggleAmounts();
      if (hidden) {
        for (const message of document.querySelectorAll('.hz-toast > span:last-of-type, #qz-announcer')) {
          if (/[¥$€£]|\b[A-Z]{3,5} \d|\d USD[TC]/.test(message.textContent)) message.textContent = HIDDEN_AMOUNT;
        }
      }
      renderChrome();
      refreshCurrent({ force: true });
      refreshPanel();
      roots.forEach((root, i) => root.querySelectorAll(fields).forEach((field, index) => {
        const edit = edits[i][index];
        if (!edit?.key || edit.key !== (field.id || field.name)) return;
        if (field.type === 'radio' || field.type === 'checkbox') field.checked = edit.checked;
        else if (edit.value !== field.value) field.value = edit.value;
      }));
      if (panelRoot()) panelRoot().querySelector('[data-qz-amounts]')?.focus({ preventScroll: true });
      else if (activeLayout === 'app' && !els.page.contains(document.activeElement)) els.top.querySelector('[data-qz-amounts]')?.focus({ preventScroll: true });
    }
  });
  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !event.isComposing) {
      event.preventDefault();
      if (event.repeat || document.querySelector('.qz-scrim') || activeLayout !== 'app') return;
      if (panelKind() === 'palette') panelRoot().querySelector('#command-q')?.focus();
      else if (!panelRoot() && currentRoute()?.path === '/app/search') els.page.querySelector('#search-q')?.focus();
      else if (!panelRoot()) navigate('/app/search');
    }
  });
  registerServiceWorker();
}

boot();
