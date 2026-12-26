// dist/qz/shared/pwa.js — service worker registration, "update ready" prompt and
// the install prompt, shared by the public pages and the app.

let deferredInstall = null;
const installListeners = new Set();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredInstall = event;
    for (const listener of installListeners) listener(true);
  });
  window.addEventListener('appinstalled', () => {
    deferredInstall = null;
    for (const listener of installListeners) listener(false);
  });
}

/** True when the browser offered installation and it has not happened yet. */
export const canInstall = () => Boolean(deferredInstall);
export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
export function onInstallAvailability(listener) { installListeners.add(listener); return () => installListeners.delete(listener); }

/** Show the browser's install dialog. Resolves 'accepted' | 'dismissed' | 'unavailable'. */
export async function promptInstall() {
  if (!deferredInstall) return 'unavailable';
  const event = deferredInstall;
  deferredInstall = null;
  event.prompt();
  const choice = await event.userChoice.catch(() => ({ outcome: 'dismissed' }));
  return choice.outcome;
}

/**
 * Register /sw.js (scope "/"). onUpdate(apply) is called when a new version is
 * waiting; calling apply() activates it and reloads once.
 */
export async function registerServiceWorker({ onUpdate } = {}) {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return null;
  try {
    let hadController = Boolean(navigator.serviceWorker.controller);
    let updateRequested = false;
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    if (!registration) return null;
    const announce = worker => {
      if (!worker || !navigator.serviceWorker.controller) return;
      const apply = () => {
        updateRequested = true;
        worker.postMessage({ type: 'SKIP_WAITING' });
      };
      if (onUpdate) onUpdate(apply);
      else defaultUpdatePrompt(apply);
    };
    if (registration.waiting) announce(registration.waiting);
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => { if (worker.state === 'installed') announce(worker); });
    });
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // First-time install runs clients.claim() when no prior worker controlled the page.
      // Ignore that initial claim so active forms (e.g. onboarding step 1 or login) do not reset,
      // then allow reloads on subsequent updates.
      if (!hadController && !updateRequested) {
        hadController = true;
        return;
      }
      if (reloading) return;
      reloading = true;
      window.location.reload();
    });
    return registration;
  } catch (error) {
    console.warn('[pwa] service worker not registered', error);
    return null;
  }
}

async function defaultUpdatePrompt(apply) {
  // Lazy: only the app has the toast helper; public pages reload on next visit.
  try {
    const [{ toast }, { t }] = await Promise.all([import('../app/ui.js'), import('./i18n.js')]);
    toast(t('pwa.updateReady'), { kind: 'info', actionLabel: t('pwa.update'), onAction: apply, duration: 20000 });
  } catch { /* the new version applies on the next visit */ }
}
