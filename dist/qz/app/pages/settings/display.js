// Settings › Display and language — design: canvas/Settings.dc.html.
// Every control commits on change (store.updateQz('prefs' | 'fx')), shows a quiet
// "Saved" toast and applies at once; a failed save re-renders from the store, which
// puts the control back. The language choice "auto" follows the browser.

import { t, register, setLang, detectLang, LANG_KEY, formatMoney, formatDate } from '../../../shared/i18n.js';
import { applyPrefs, amountsHidden } from '../../../shared/prefs.js';
import { canInstall, promptInstall, isStandalone, onInstallAvailability } from '../../../shared/pwa.js';
import { html, raw, icon, avatar, pageHead, toggle, on, setFieldError, toast, status, ensureStylesheet } from '../../ui.js';
import { store } from '../../store.js';
import { currentUser } from '../../../shared/session.js';
import { today, homeCurrency, totalBalance, transactions, sorted, txnRow, convert, preferredName } from '../../money.js';
import { settingsTabs } from './tabs.js';
import { saveSection, busy, currencyName, SETTINGS_CSS } from './_settings-shared.js';
import strings from './display.i18n.js';

register(strings);

const VIEWS = [['full', 'layout-grid', 'display.viewFull', 'display.viewFullText'], ['simple', 'a-large-small', 'display.viewSimple', 'display.viewSimpleText']];
const SIZES = [['default', 'display.sizeDefault', '14px'], ['large', 'display.sizeLarge', '16px'], ['xl', 'display.sizeXl', '18px']];
const THEMES = [['light', 'display.themeLight'], ['dark', 'display.themeDark'], ['contrast', 'display.themeContrast'], ['system', 'display.themeSystem']];
const LANGS = [['auto', 'lang.auto'], ['en', 'lang.en'], ['zh', 'lang.zh']];
const WEEKS = [[1, 'display.weekMonday'], [0, 'display.weekSunday'], [6, 'display.weekSaturday']];
const PREF_KEYS = new Set(['homeView', 'textSize', 'theme', 'reduceMotion', 'hideAmounts', 'calmMode', 'language', 'weekStart']);
const MAX_RATES = 40;

const checked = on => (on ? raw('checked') : '');
const userName = () => store.qz.profile.displayName || currentUser()?.name || currentUser()?.email || '';

function viewChoice([value, iconName, title, text], current) {
  const on = value === current;
  return html`<label class="hz-choice hz-choice--compact${on ? ' is-selected' : ''}" style="cursor:pointer">
    <input class="hz-visually-hidden" type="radio" name="homeView" id="pref-homeView-${value}" value="${value}" ${checked(on)}>
    <span class="hz-choice__icon">${icon(iconName)}</span>
    <span class="hz-choice__body"><span class="hz-choice__title">${t(title)}</span><span class="hz-choice__text">${t(text)}</span></span>
    <span class="hz-choice__mark"></span>
  </label>`;
}

function swatch(theme) {
  return html`<span class="qz-swatch" data-theme="${theme}" aria-hidden="true">
    <span></span><span></span><span></span>
  </span>`;
}

function themeChoice([value, label], current) {
  return html`<label class="qz-theme-choice">
    <input class="hz-visually-hidden" type="radio" name="theme" id="pref-theme-${value}" value="${value}" ${checked(value === current)}>
    <span class="qz-theme-sample">${value === 'system' ? [swatch('light'), swatch('dark')] : swatch(value)}</span>
    <span class="qz-theme-label">${t(label)}${icon('check', { size: 'sm' })}</span>
  </label>`;
}

function lookCard(prefs) {
  return html`<section class="hz-card qz-look" aria-labelledby="look-h">
    <h2 class="heading" id="look-h">${t('display.lookTitle')}</h2>
    <div class="hz-field" style="gap:10px"><span class="hz-label" id="view-l">${t('display.viewLabel')}</span>
      <div class="qz-views" role="radiogroup" aria-labelledby="view-l">${VIEWS.map(view => viewChoice(view, prefs.homeView))}</div>
    </div>
    <div class="hz-field" style="gap:10px"><span class="hz-label" id="size-l">${t('display.sizeLabel')}</span>
      <div class="hz-seg hz-seg--block" role="radiogroup" aria-labelledby="size-l">${SIZES.map(([value, label, size]) => html`<label><input type="radio" name="textSize" id="pref-textSize-${value}" value="${value}" ${checked(prefs.textSize === value)}><span class="hz-seg__item" style="font-size:${size}">${t(label)}</span></label>`)}</div>
    </div>
    <div class="hz-field" style="gap:10px"><span class="hz-label" id="theme-l">${t('display.themeLabel')}</span>
      <div class="qz-themes" role="radiogroup" aria-labelledby="theme-l">${THEMES.map(theme => themeChoice(theme, prefs.theme))}</div>
    </div>
    <div style="display:flex;flex-direction:column">
      ${toggle('reduceMotion', prefs.reduceMotion, t('display.motionLabel'), t('display.motionHelp'))}
      ${toggle('hideAmounts', prefs.hideAmounts, t('display.hideLabel'), t('display.hideHelp'))}
      ${toggle('calmMode', prefs.calmMode, t('display.calmLabel'), t('display.calmHelp'))}
    </div>
  </section>`;
}

function languageCard(prefs) {
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:18px" aria-labelledby="lang-h">
    <h2 class="heading" id="lang-h">${t('display.langTitle')}</h2>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:16px">
      <label class="hz-field"><span class="hz-label">${t('lang.label')}</span><select class="hz-select" name="language" id="pref-language">${LANGS.map(([value, label]) => html`<option value="${value}" ${prefs.language === value ? raw('selected') : ''}>${t(label)}</option>`)}</select><span class="hz-hint">${t('display.langHint')}</span></label>
      <label class="hz-field"><span class="hz-label">${t('display.weekLabel')}</span><select class="hz-select" name="weekStart" id="pref-weekStart">${WEEKS.map(([value, label]) => html`<option value="${value}" ${Number(prefs.weekStart) === value ? raw('selected') : ''}>${t(label)}</option>`)}</select><span class="hz-hint">${t('display.weekHint')}</span></label>
    </div>
    <p class="small hz-muted">${t('display.currencyMoved', { currency: homeCurrency() })} <a class="hz-textbtn" href="/app/settings/profile">${t('display.currencyLink')}</a></p>
  </section>`;
}

function ratesCard() {
  const fx = store.qz.fx;
  const home = homeCurrency();
  const codes = Object.keys(fx.rates).sort((a, b) => (a === fx.base ? -1 : b === fx.base ? 1 : a.localeCompare(b)));
  const row = code => {
    const base = code === fx.base;
    const removable = !base && code !== home;
    const approx = convert(1, code, home);
    return html`<div class="hz-rows__row" role="row" style="min-height:64px">
      <span role="cell" style="display:flex;flex-direction:column;min-width:0"><span class="label">${code}</span><span class="small hz-muted" style="overflow:hidden;text-overflow:ellipsis">${currencyName(code)}</span></span>
      <span role="cell"><span class="hz-field" style="gap:4px"><input class="hz-input" name="rate-${code}" id="rate-${code}" data-rate="${code}" inputmode="decimal" autocomplete="off" value="${String(fx.rates[code])}" ${base ? raw('readonly') : ''} aria-label="${t('display.rateAria', { code, base: fx.base })}" style="min-height:44px"></span></span>
      <span role="cell" class="hz-hide-phone small hz-muted">${approx === null ? '' : t('display.rateApprox', { code, amount: formatMoney(approx, home, { decimals: approx < 1 ? 4 : 2 }) })}</span>
      <span role="cell">${removable ? html`<button class="hz-btn hz-btn--ghost hz-btn--icon" type="button" data-remove-rate="${code}" aria-label="${t('display.rateRemove', { code })}">${icon('trash-2')}</button>` : (base ? html`<span class="hz-visually-hidden">${t('display.rateBase')}</span>` : '')}</span>
    </div>`;
  };
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-labelledby="fx-h">
    <div style="display:flex;flex-direction:column;gap:4px"><h2 class="heading" id="fx-h">${t('display.ratesTitle')}</h2><span class="small hz-muted">${t('display.ratesLead', { base: fx.base })}</span></div>
    <form id="fx-form" novalidate>
      <div class="hz-rows" role="table" aria-labelledby="fx-h">
        <div class="hz-rows__head" role="row"><span role="columnheader">${t('display.rateCurrency')}</span><span role="columnheader">${t('display.ratePer', { base: fx.base })}</span><span role="columnheader" class="hz-hide-phone">${t('display.rateInHome', { currency: home })}</span><span role="columnheader"><span class="hz-visually-hidden">${t('action.remove')}</span></span></div>
        ${codes.map(row)}
      </div>
    </form>
    ${codes.length < MAX_RATES ? html`<form id="fx-add" novalidate style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:12px;align-items:end">
      <label class="hz-field"><span class="hz-label">${t('display.rateNewCode')}</span><input class="hz-input" name="code" id="fx-add-code" maxlength="3" autocomplete="off" autocapitalize="characters" placeholder="${t('display.rateNewCodePlaceholder')}"></label>
      <label class="hz-field"><span class="hz-label">${t('display.ratePer', { base: fx.base })}</span><input class="hz-input" name="rate" id="fx-add-rate" inputmode="decimal" autocomplete="off"></label>
      <span><button class="hz-btn hz-btn--secondary" type="submit">${icon('plus')}${t('display.rateAdd')}</button></span>
    </form>` : ''}
    <span class="small hz-muted">${t('display.ratesUpdated', { date: formatDate(fx.updatedAt, 'full') })}</span>
  </section>`;
}

function installCard() {
  let body;
  if (isStandalone()) body = html`${status('ok', t('display.installDone'))}`;
  else if (canInstall()) body = html`<span class="small hz-muted">${t('display.installLead')}</span><button class="hz-btn hz-btn--primary" type="button" data-action="install" style="align-self:flex-start">${icon('download')}${t('display.installButton')}</button>`;
  else body = html`<span class="small hz-muted">${t('display.installUnavailable')}</span><span class="small hz-muted">${t('display.installHow')}</span>`;
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="install-h">
    <h2 class="heading" id="install-h">${t('display.installTitle')}</h2>
    ${body}
  </section>`;
}

function preview(prefs) {
  const name = preferredName(currentUser());
  const recent = sorted(transactions()).slice(0, 2);
  const simple = prefs.homeView === 'simple';
  return html`<div class="qz-preview">
    <span class="small hz-muted" id="preview-l">${t('display.previewLabel')}</span>
    <div class="hz-root qz-preview-sheet" inert aria-hidden="true">
      <div style="display:flex;flex-direction:column;gap:14px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><span class="title-sm">${name ? t('display.previewHello', { name }) : t('display.previewHelloAnon')}</span>${avatar(userName(), { self: true })}</div>
        <div class="hz-card" style="display:flex;flex-direction:column;gap:6px"><span class="small hz-muted">${t('display.previewMoney')}</span><span class="qz-amount qz-preview-balance" data-amount>${formatMoney(totalBalance().total, homeCurrency())}</span></div>
        ${simple
    ? html`<span class="qz-preview-actions"><span class="hz-btn hz-btn--primary hz-btn--xl">${t('display.previewAdd')}</span><span class="hz-btn hz-btn--secondary hz-btn--xl">${t('display.previewPayBack')}</span></span>`
    : (recent.length ? html`<div class="hz-card hz-card--flush" style="padding:2px 16px"><div class="hz-txns">${recent.map(txn => txnRow(txn, { showDate: true }))}</div></div>` : html`<p class="small hz-muted">${t('display.previewEmpty')}</p>`)}
      </div>
    </div>
    <span class="small hz-muted">${t('display.previewNote')}</span>
  </div>`;
}

function parseRate(text) {
  const value = Number(String(text || '').trim().replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(value) && value > 0 && value < 1e7 ? value : 0;
}

/** Apply a saved preference to this page and device right away. */
function applyLive(key, value) {
  if (key === 'theme' || key === 'textSize' || key === 'reduceMotion') applyPrefs({ [key]: value });
  if (key === 'hideAmounts' && amountsHidden() !== value) {
    // The top bar's eye button owns the live state and redraws itself.
    const eye = document.querySelector('[data-qz-amounts]');
    if (eye) eye.click(); else applyPrefs({ hideAmounts: value });
  }
  if (key === 'language') {
    if (value === 'auto') {
      try { window.localStorage.removeItem(LANG_KEY); } catch { /* storage blocked */ }
      setLang(detectLang({ stored: null }), { persist: false });
    } else setLang(value);
  }
}

export default {
  title: () => t('display.title'),
  render() {
    const prefs = store.qz.prefs;
    return html`
      ${pageHead({ title: t('settingsTabs.title'), subtitle: t('settingsTabs.subtitle') })}
      ${settingsTabs('display')}
      <div class="qz-display-grid">
        <div style="display:flex;flex-direction:column;gap:16px;min-width:0" data-prefs>
          ${lookCard(prefs)}
          ${languageCard(prefs)}
          ${ratesCard()}
          ${installCard()}
        </div>
        ${preview(prefs)}
      </div>`;
  },
  mount(root, ctx) {
    ensureStylesheet(SETTINGS_CSS);
    const offPref = on(root, 'change', '[data-prefs] input, [data-prefs] select', async (event, control) => {
      const key = control.name;
      if (!PREF_KEYS.has(key)) return;
      const value = control.type === 'checkbox' ? control.checked : key === 'weekStart' ? Number(control.value) : control.value;
      if (store.qz.prefs[key] === value) return;
      // Disabling the focused radio drops keyboard focus before the page
      // repaints. Keep it focusable so successive arrow keys stay in the group.
      control.setAttribute('aria-busy', 'true');
      const result = await saveSection('prefs', { [key]: value }, { quiet: true });
      control.removeAttribute('aria-busy');
      if (!result.ok) { ctx.rerender(); return; }
      if (result.unchanged) return;
      applyLive(key, value);
      toast(t('toast.saved'));
    });
    const offRate = on(root, 'change', 'input[data-rate]', async (event, input) => {
      const code = input.dataset.rate;
      const rates = store.qz.fx.rates;
      if (code === store.qz.fx.base) return;
      const value = parseRate(input.value);
      setFieldError(input.form, input.name, value ? '' : t('display.rateInvalid'));
      if (!value || value === rates[code]) return;
      busy(input);
      const result = await saveSection('fx', { rates: { ...rates, [code]: value }, updatedAt: today() });
      if (!result.ok) ctx.rerender();
      else if (result.unchanged) busy(input, false);
    });
    const offAdd = on(root, 'submit', '#fx-add', async (event, form) => {
      event.preventDefault();
      const code = form.elements.code.value.trim().toUpperCase();
      const value = parseRate(form.elements.rate.value);
      const rates = store.qz.fx.rates;
      const codeError = !/^[A-Z]{3}$/.test(code) ? t('display.rateCodeInvalid') : (code in rates ? t('display.rateExists', { code }) : '');
      setFieldError(form, 'code', codeError);
      setFieldError(form, 'rate', value ? '' : t('display.rateInvalid'));
      if (codeError || !value) return;
      const button = form.querySelector('button[type="submit"]');
      busy(button);
      const result = await saveSection('fx', { rates: { ...rates, [code]: value }, updatedAt: today() }, { message: t('display.rateAdded', { code }) });
      if (!result.ok) busy(button, false);
    });
    const offRemove = on(root, 'click', '[data-remove-rate]', async (event, button) => {
      const code = button.dataset.removeRate;
      const rates = { ...store.qz.fx.rates };
      const old = rates[code];
      delete rates[code];
      busy(button);
      const result = await saveSection('fx', { rates }, { quiet: true });
      if (!result.ok) { busy(button, false); return; }
      toast(t('display.rateRemoved', { code }), {
        actionLabel: t('action.undo'),
        onAction: () => saveSection('fx', { rates: { ...store.qz.fx.rates, [code]: old } }),
      });
    });
    const offInstall = on(root, 'click', '[data-action="install"]', async () => {
      const outcome = await promptInstall();
      if (outcome === 'accepted') toast(t('pwa.installed'));
      ctx.rerender();
    });
    const offAvailability = onInstallAvailability(() => ctx.rerender());
    return () => { offPref(); offRate(); offAdd(); offRemove(); offInstall(); offAvailability(); };
  },
};
