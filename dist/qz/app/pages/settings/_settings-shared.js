// Helpers shared by the settings pages (display, profile, notifications, security,
// data). Writes go through store.commit / store.updateQz only; the settings
// slice owns qz.profile, qz.prefs, qz.notifications, qz.security and qz.fx.
// Strings live in _settings-shared.i18n.js.

import { t, register, intlLocale } from '../../../shared/i18n.js';
import { toast } from '../../ui.js';
import { store, commitErrorMessage } from '../../store.js';
import strings from './_settings-shared.i18n.js';

register(strings);

/** Stylesheet for the few rules bundle.css lacks (theme swatches, matrix cells). */
export const SETTINGS_CSS = '/qz/app/pages/settings/settings.css';

/**
 * Merge a patch into one settings section. Shows the quiet "Saved" toast on success
 * and the reason on failure (nothing changed then). Resolves { ok, error }.
 */
export async function saveSection(section, patch, { quiet = false, message = '' } = {}) {
  const result = await store.updateQz(section, patch);
  if (result.ok) { if (!quiet && !result.unchanged) toast(message || t('toast.saved')); }
  else toast(failMessage(result.error), { kind: 'warn' });
  return result;
}

export const failMessage = error => commitErrorMessage(error) || t('error.saveFailed');

/** Disable a control while its change saves; re-render replaces it afterwards. */
export function busy(control, on = true) {
  if (control) control.disabled = on;
}

// ---------------------------------------------------------------- this device

const BROWSERS = [
  [/Edg\//, 'Edge'], [/OPR\/|Opera/, 'Opera'], [/SamsungBrowser/, 'Samsung Internet'], [/Firefox\/|FxiOS/, 'Firefox'],
  [/CriOS|Chrome\//, 'Chrome'], [/Safari\//, 'Safari'],
];
const SYSTEMS = [
  [/iPhone/, 'iOS'], [/iPad/, 'iPadOS'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/CrOS/, 'ChromeOS'],
  [/Mac OS X|Macintosh/, 'macOS'], [/Linux/, 'Linux'],
];

/** { kind: phone|tablet|laptop|desktop, icon, browser, system } from the user agent (product names stay as-is). */
export function deviceInfo(ua = globalThis.navigator?.userAgent || '') {
  const browser = BROWSERS.find(([pattern]) => pattern.test(ua))?.[1] || '';
  const system = SYSTEMS.find(([pattern]) => pattern.test(ua))?.[1] || '';
  let kind = 'desktop';
  if (/iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))) kind = 'tablet';
  else if (/Mobi|iPhone|Android/.test(ua)) kind = 'phone';
  else if (/Macintosh|Windows|CrOS|Linux/.test(ua)) kind = 'laptop';
  return { kind, icon: deviceIcon(kind), browser, system };
}

export const deviceIcon = kind => ({ phone: 'smartphone', tablet: 'smartphone', laptop: 'laptop', desktop: 'monitor' }[String(kind || '').toLowerCase()] || 'monitor');

/** "Chrome on macOS" / "macOS 上的 Chrome", or a plain fallback. */
export function deviceName(info = deviceInfo()) {
  if (info.browser && info.system) return t('settingsShared.deviceOn', { browser: info.browser, system: info.system });
  if (info.browser || info.system) return info.browser || info.system;
  return t('settingsShared.deviceUnknown');
}

// ---------------------------------------------------------------- places and money

// Common countries and regions, with the language used for their own name (endonym).
const COUNTRIES = [
  ['CN', 'zh-Hans'], ['HK', 'zh-Hant-HK'], ['TW', 'zh-Hant'], ['MO', 'zh-Hant-MO'], ['SG', 'en'], ['MY', 'ms'], ['ID', 'id'],
  ['TH', 'th'], ['VN', 'vi'], ['PH', 'en'], ['JP', 'ja'], ['KR', 'ko'], ['IN', 'en-IN'], ['AU', 'en'], ['NZ', 'en'],
  ['US', 'en'], ['CA', 'en'], ['GB', 'en'], ['IE', 'en'], ['DE', 'de'], ['FR', 'fr'], ['NL', 'nl'], ['ES', 'es'],
  ['IT', 'it'], ['CH', 'de-CH'], ['SE', 'sv'], ['AE', 'ar'],
];

function regionName(code, locales) {
  try { return new Intl.DisplayNames(locales, { type: 'region' }).of(code) || code; } catch { return code; }
}

/** [{ code, label }] sorted by the reader's language; label includes the endonym when it differs. */
export function countryOptions() {
  const here = intlLocale();
  const list = COUNTRIES.map(([code, own]) => {
    const name = regionName(code, [here]);
    const endonym = regionName(code, [own]);
    return { code, name, label: endonym && endonym !== name ? t('settingsShared.countryOption', { name, endonym }) : name };
  });
  const collator = new Intl.Collator(here);
  return list.sort((a, b) => collator.compare(a.name, b.name));
}

export const countryName = code => (code && code !== 'other' ? regionName(code, [intlLocale()]) : '');

/** Localised currency name ("Japanese yen" / "日元"), or the code itself. */
export function currencyName(code) {
  try { return new Intl.DisplayNames([intlLocale()], { type: 'currency' }).of(code) || code; } catch { return code; }
}

/** Currencies the books can total: those with an approximate rate, plus account currencies. */
export function knownCurrencies() {
  const codes = [...Object.keys(store.qz?.fx?.rates || {}), ...(store.ledger?.accounts || []).map(account => account.currency)];
  return [...new Set(codes.filter(code => /^[A-Z]{3}$/.test(String(code))))].sort();
}

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
