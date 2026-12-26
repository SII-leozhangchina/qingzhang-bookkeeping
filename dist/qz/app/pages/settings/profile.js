// Settings › Profile — design: canvas/SettingsProfile.dc.html.
// A form saved on submit (store.commit into qz.profile) with inline errors.
// The email comes from the sign-in account and is read-only here.

import { t, register, formatDate } from '../../../shared/i18n.js';
import { FEATURES } from '../../../shared/features.js';
import { html, raw, icon, pageHead, on, formValues, setFieldError, toast, notice, status, initials, ensureStylesheet } from '../../ui.js';
import { store } from '../../store.js';
import { currentUser, sessionMode, signOut } from '../../../shared/session.js';
import { settingsTabs } from './tabs.js';
import { failMessage, countryOptions, countryName, knownCurrencies, currencyName, SETTINGS_CSS } from './_settings-shared.js';
import strings from './profile.i18n.js';

register(strings);

const LIMITS = { displayName: 60, preferredName: 40, city: 60 };
let justSaved = false;

const accountName = () => currentUser()?.name || currentUser()?.email || '';
const shownName = profile => profile.displayName || accountName();

function placeLine(profile) {
  const country = countryName(profile.country);
  const place = [profile.city, country].filter(Boolean).join(', ');
  return place ? t('profile.seenSub', { place, currency: profile.homeCurrency }) : t('profile.seenSubNoPlace', { currency: profile.homeCurrency });
}

function identityCard() {
  if (!FEATURES.wallet || !FEATURES.identityCheck) return '';
  const identity = store.qz.wallet?.identity || {};
  const chip = identity.status === 'verified'
    ? status('ok', identity.verifiedAt ? t('profile.identityDone', { date: formatDate(String(identity.verifiedAt).slice(0, 10), 'full') }) : t('profile.identityDoneNoDate'), 'badge-check')
    : identity.status === 'pending' ? status('pending', t('profile.identityPending')) : status('neutral', t('profile.identityNone'));
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="idc-h">
    <h2 class="heading" id="idc-h">${t('profile.identityTitle')}</h2>
    <span style="align-self:flex-start">${chip}</span>
    <span class="small hz-muted">${t('profile.identityText')}</span>
    <a class="hz-textbtn" href="/app/wallet/identity">${identity.status === 'verified' ? t('profile.identitySee') : t('profile.identityStart')}</a>
  </section>`;
}

export default {
  title: () => t('profile.title'),
  live: false,
  load() { justSaved = false; },
  render() {
    const profile = store.qz.profile;
    const user = currentUser();
    const shown = shownName(profile);
    const countries = countryOptions();
    const known = countries.some(country => country.code === profile.country);
    return html`
      ${pageHead({ title: t('settingsTabs.title'), subtitle: t('profile.subtitle') })}
      ${settingsTabs('profile')}
      <div class="hz-pair">
        <section class="hz-card" style="display:flex;flex-direction:column;gap:20px;padding:28px;min-width:0" aria-labelledby="me-h">
          <h2 class="hz-visually-hidden" id="me-h">${t('profile.detailsTitle')}</h2>
          <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap">
            <span class="hz-avatar hz-avatar--xl" data-avatar aria-hidden="true">${initials(shown)}</span>
            <span style="display:flex;flex-direction:column;gap:4px;min-width:0"><span class="title-sm" data-shown style="overflow-wrap:anywhere">${shown}</span><span class="small hz-muted">${t('profile.avatarNote')}</span></span>
          </div>
          <form id="profile-form" class="qz-form" novalidate>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:16px">
              <label class="hz-field"><span class="hz-label">${t('profile.nameLabel')}</span><input class="hz-input" name="displayName" id="profile-displayName" value="${profile.displayName}" maxlength="${LIMITS.displayName}" autocomplete="name" placeholder="${accountName()}"><span class="hz-hint">${t('profile.nameHint')}</span></label>
              <label class="hz-field"><span class="hz-label">${t('profile.preferredLabel')}</span><input class="hz-input" name="preferredName" id="profile-preferredName" value="${profile.preferredName}" maxlength="${LIMITS.preferredName}" autocomplete="nickname"><span class="hz-hint">${t('profile.preferredHint')}</span></label>
              <label class="hz-field"><span class="hz-label">${t('profile.emailLabel')}</span><input class="hz-input" type="email" id="profile-email" value="${user?.email || ''}" readonly aria-describedby="profile-email-hint"><span class="hz-hint" id="profile-email-hint">${sessionMode() === 'cloud' ? t('profile.emailCloud') : t('profile.emailLocal')}</span></label>
              <label class="hz-field"><span class="hz-label">${t('profile.currencyLabel')}</span><input class="hz-input" name="homeCurrency" id="profile-homeCurrency" value="${profile.homeCurrency}" maxlength="3" autocomplete="off" autocapitalize="characters" list="profile-currencies" style="text-transform:uppercase"><datalist id="profile-currencies">${knownCurrencies().map(code => html`<option value="${code}">${currencyName(code)}</option>`)}</datalist><span class="hz-hint">${t('profile.currencyHint')}</span></label>
              <label class="hz-field"><span class="hz-label">${t('profile.countryLabel')}</span><select class="hz-select" name="country" id="profile-country">
                <option value="" ${profile.country ? '' : raw('selected')}>${t('profile.countryNone')}</option>
                ${countries.map(country => html`<option value="${country.code}" ${country.code === profile.country ? raw('selected') : ''}>${country.label}</option>`)}
                <option value="other" ${profile.country && !known ? raw('selected') : ''}>${t('profile.countryOther')}</option>
              </select><span class="hz-hint">${t('profile.countryHint')}</span></label>
              <label class="hz-field"><span class="hz-label">${t('profile.cityLabel')}</span><input class="hz-input" name="city" id="profile-city" value="${profile.city}" maxlength="${LIMITS.city}" autocomplete="address-level2"></label>
            </div>
            <div data-form-error></div>
            ${justSaved ? html`<div class="hz-notice hz-notice--ok" role="status">${icon('circle-check')}<span>${t('profile.saved')}</span></div>` : ''}
            <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="hz-btn hz-btn--primary" type="submit">${t('action.saveChanges')}</button><button class="hz-btn hz-btn--ghost" type="button" data-action="reset">${t('action.cancel')}</button></div>
          </form>
        </section>
        <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
          <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="seen-h">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="heading" id="seen-h">${t('profile.seenTitle')}</h2><a class="hz-textbtn" href="/app/privacy">${t('profile.privacyLink')}</a></div>
            <div class="hz-person hz-card hz-card--sunken" style="padding:14px 16px"><span class="hz-avatar" aria-hidden="true">${initials(shown)}</span><span style="display:flex;flex-direction:column;min-width:0"><span class="hz-person__name">${shown}</span><span class="hz-person__sub">${placeLine(profile)}</span></span></div>
            <span class="small hz-muted">${t('profile.seenText')}</span>
          </section>
          ${identityCard()}
          <section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="out-h">
            <h2 class="heading" id="out-h">${t('profile.leaveTitle')}</h2>
            <span class="small hz-muted">${t('profile.leaveText')}</span>
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center"><button class="hz-btn hz-btn--secondary" type="button" data-action="sign-out">${icon('log-out')}${t('profile.signOut')}</button><a class="hz-textbtn" href="/app/settings/data" style="color:var(--danger)">${t('profile.closeLink')}</a></div>
          </section>
        </div>
      </div>`;
  },
  mount(root, ctx) {
    ensureStylesheet(SETTINGS_CSS);
    const form = root.querySelector('#profile-form');
    const offInput = on(root, 'input', '#profile-form input', (event, input) => {
      setFieldError(form, input.name, '');
      if (input.name === 'displayName') {
        const name = input.value.trim() || accountName();
        root.querySelector('[data-avatar]').textContent = initials(name);
        root.querySelector('[data-shown]').textContent = name;
      }
    });
    const offReset = on(root, 'click', '[data-action="reset"]', () => { justSaved = false; ctx.rerender(); });
    const offOut = on(root, 'click', '[data-action="sign-out"]', (event, button) => { button.disabled = true; signOut(); });
    const offSubmit = on(root, 'submit', '#profile-form', async event => {
      event.preventDefault();
      const values = formValues(form);
      const clean = text => String(text || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
      const next = {
        displayName: clean(values.displayName), preferredName: clean(values.preferredName),
        homeCurrency: clean(values.homeCurrency).toUpperCase(), country: values.country || '', city: clean(values.city),
      };
      const errors = {};
      for (const [field, limit] of Object.entries(LIMITS)) if (next[field].length > limit) errors[field] = t('profile.tooLong', { count: limit });
      if (!/^[A-Z]{3}$/.test(next.homeCurrency)) errors.homeCurrency = t('profile.currencyInvalid');
      else if (!store.qz.fx.rates[next.homeCurrency]) errors.homeCurrency = t('profile.currencyNoRate', { code: next.homeCurrency });
      for (const field of ['displayName', 'preferredName', 'homeCurrency', 'city']) setFieldError(form, field, errors[field] || '');
      const first = Object.keys(errors)[0];
      if (first) { form.elements[first]?.focus(); return; }
      if (next.country === 'other' && store.qz.profile.country && !countryOptions().some(country => country.code === store.qz.profile.country)) next.country = store.qz.profile.country;
      const button = form.querySelector('button[type="submit"]');
      const errorBox = form.querySelector('[data-form-error]');
      errorBox.innerHTML = '';
      button.disabled = true;
      const result = await store.commit(draft => { draft.qz.profile = { ...draft.qz.profile, ...next }; });
      if (!result.ok) {
        button.disabled = false;
        errorBox.innerHTML = String(notice('danger', t('profile.saveFailed'), failMessage(result.error)));
        return;
      }
      justSaved = true;
      toast(t('toast.saved'));
      ctx.rerender();
    });
    return () => { offInput(); offReset(); offOut(); offSubmit(); };
  },
};
