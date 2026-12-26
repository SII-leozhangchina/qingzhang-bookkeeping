// dist/qz/shared/prefs.js — apply display preferences to <html> for both the
// public pages and the app. The same values are mirrored in localStorage so the
// inline <head> snippet (see docs/qz-frontend-guide.md) can paint the right
// theme and language before any module loads.

const KEYS = { theme: 'qz.theme', textSize: 'qz.textSize', reduceMotion: 'qz.reduceMotion', hideAmounts: 'qz.hideAmounts' };
const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
let themeChoice = 'system';

function read(key) { try { return window.localStorage.getItem(key); } catch { return null; } }
function write(key, value) { try { value === null ? window.localStorage.removeItem(key) : window.localStorage.setItem(key, String(value)); } catch { /* blocked storage */ } }

/** system → follows the device (light/dark); contrast and dark/light are explicit. */
export function resolveTheme(choice = themeChoice) {
  if (choice === 'dark' || choice === 'light' || choice === 'contrast') return choice;
  return media?.matches ? 'dark' : 'light';
}

function paintTheme() {
  const root = document.documentElement;
  const theme = resolveTheme();
  root.dataset.theme = theme;
  // Use the actual page surface for the browser chrome, including high contrast.
  const color = getComputedStyle(root).getPropertyValue('--ground').trim();
  if (color) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
}
media?.addEventListener?.('change', () => { if (themeChoice === 'system') paintTheme(); });

/** Apply any subset of { theme, textSize, reduceMotion, hideAmounts }; persist mirrors them. */
export function applyPrefs(prefs = {}, { persist = true } = {}) {
  const root = document.documentElement;
  if ('theme' in prefs) {
    themeChoice = prefs.theme || 'system';
    paintTheme();
    if (persist) write(KEYS.theme, themeChoice);
  }
  if ('textSize' in prefs) {
    root.classList.toggle('qz-text-large', prefs.textSize === 'large');
    root.classList.toggle('qz-text-xl', prefs.textSize === 'xl');
    if (persist) write(KEYS.textSize, prefs.textSize || 'default');
  }
  if ('reduceMotion' in prefs) {
    root.classList.toggle('qz-reduce-motion', Boolean(prefs.reduceMotion));
    if (persist) write(KEYS.reduceMotion, prefs.reduceMotion ? '1' : null);
  }
  if ('hideAmounts' in prefs) {
    root.classList.toggle('qz-amounts-hidden', Boolean(prefs.hideAmounts));
    if (persist) write(KEYS.hideAmounts, prefs.hideAmounts ? '1' : null);
  }
}

/** Current mirrored values (used before the ledger loads). */
export function storedPrefs() {
  return {
    theme: read(KEYS.theme) || 'system',
    textSize: read(KEYS.textSize) || 'default',
    reduceMotion: read(KEYS.reduceMotion) === '1',
    hideAmounts: read(KEYS.hideAmounts) === '1',
  };
}

export const amountsHidden = () => globalThis.document?.documentElement?.classList?.contains('qz-amounts-hidden') ?? false;
export function toggleAmounts() {
  const next = !amountsHidden();
  applyPrefs({ hideAmounts: next });
  return next;
}
