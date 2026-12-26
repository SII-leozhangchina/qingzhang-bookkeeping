// Settings › Security — design: canvas/Security.dc.html.
// Real sign-in belongs to the server (localdev test users, or cloud email + password).
// Passkeys, recovery contacts and two-step are SANDBOX records in qz.security: they
// never sign anyone in, and no secret (password, key, code) is ever stored here.

import { t, register, formatDate, formatDateTime } from '../../../shared/i18n.js';
import { FEATURES } from '../../../shared/features.js';
import { html, icon, avatar, pageHead, toggle, on, sandboxNotice, status, toast, confirmDialog, promptDialog, setFieldError, formValues, ensureStylesheet } from '../../ui.js';
import { store } from '../../store.js';
import { newId } from '../../model.js';
import { currentUser, sessionMode, signOut } from '../../../shared/session.js';
import { today } from '../../money.js';
import { settingsTabs } from './tabs.js';
import { saveSection, busy, deviceInfo, deviceIcon, deviceName, EMAIL_PATTERN, SETTINGS_CSS } from './_settings-shared.js';
import strings from './security.i18n.js';

register(strings);

const MAX_PASSKEYS = 10;
const MAX_CONTACTS = 3;

function signInCard() {
  const cloud = sessionMode() === 'cloud';
  const email = currentUser()?.email || '';
  return html`<section class="hz-card hz-card--tint" style="display:flex;align-items:center;gap:20px;flex-wrap:wrap;padding:22px 24px" aria-labelledby="signin-h">
    <span class="hz-cat hz-cat--lg hz-cat--in">${icon(cloud ? 'key-round' : 'user-check')}</span>
    <span style="display:flex;flex-direction:column;gap:4px;flex:1;min-width:min(240px,100%)">
      <h2 class="title-sm" id="signin-h">${cloud ? t('security.methodCloud') : t('security.methodLocal')}</h2>
      <span class="small">${cloud ? t('security.methodCloudText', { email }) : t('security.methodLocalText', { email })}</span>
    </span>
    <span style="display:flex;gap:10px;flex-wrap:wrap">
      ${cloud ? html`<a class="hz-btn hz-btn--secondary" href="/recover">${icon('key')}${t('security.changePassword')}</a>` : ''}
      <button class="hz-btn hz-btn--secondary" type="button" data-action="sign-out">${icon('log-out')}${t('security.signOut')}</button>
    </span>
  </section>`;
}

function deviceCard() {
  const info = deviceInfo();
  return html`<section class="hz-card hz-card--flush" style="overflow:hidden" aria-labelledby="dev-h">
    <div style="padding:18px 20px 10px"><h2 class="heading" id="dev-h">${t('security.devicesTitle')}</h2></div>
    <div class="hz-li"><span class="hz-cat hz-cat--sm">${icon(info.icon)}</span>
      <span class="hz-li__main"><span class="hz-li__title">${deviceName(info)}</span><span class="hz-li__sub">${t('security.deviceNow', { time: formatDateTime(new Date().toISOString()) })}</span></span>
      ${status('info', t('security.deviceHere'), 'map-pin')}
    </div>
    <p class="small hz-muted" style="padding:12px 20px 18px;border-top:1px solid var(--line)">${t('security.devicesNote')}</p>
  </section>`;
}

function passkeysCard(passkeys) {
  return html`<section class="hz-card hz-card--flush" style="overflow:hidden" aria-labelledby="pk-h">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:18px 20px 10px;flex-wrap:wrap"><h2 class="heading" id="pk-h">${t('security.passkeysTitle')}</h2>
      ${passkeys.length < MAX_PASSKEYS ? html`<button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="add-passkey">${icon('plus')}${t('security.passkeyAdd')}</button>` : ''}</div>
    ${passkeys.length ? passkeys.map(key => html`<div class="hz-li"><span class="hz-cat hz-cat--sm">${icon(deviceIcon(key.device))}</span>
      <span class="hz-li__main"><span class="hz-li__title">${key.name}</span><span class="hz-li__sub">${key.lastUsed ? t('security.passkeySubUsed', { date: formatDate(key.createdAt, 'medium'), when: formatDateTime(key.lastUsed) }) : t('security.passkeySub', { date: formatDate(key.createdAt, 'medium') })}</span></span>
      <button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-remove-passkey="${key.id}" aria-label="${t('security.passkeyRemoveAria', { name: key.name })}">${t('action.remove')}</button>
    </div>`) : html`<p class="small hz-muted" style="padding:6px 20px 14px">${t('security.passkeysEmpty')}</p>`}
    <p class="small hz-muted" style="padding:12px 20px 18px;border-top:1px solid var(--line)">${t('security.passkeysNote')}</p>
  </section>`;
}

function contactsCard(contacts) {
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="rc-h">
    <h2 class="heading" id="rc-h">${t('security.contactsTitle')}</h2>
    ${contacts.length ? contacts.map(contact => html`<div style="display:flex;align-items:center;gap:12px;justify-content:space-between">
      <span class="hz-person" style="min-width:0">${avatar(contact.name, { id: contact.id })}<span style="display:flex;flex-direction:column;min-width:0"><span class="hz-person__name">${contact.name}</span><span class="hz-person__sub" style="overflow-wrap:anywhere">${contact.email}</span></span></span>
      <button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-remove-contact="${contact.id}" aria-label="${t('security.contactRemoveAria', { name: contact.name })}">${t('action.remove')}</button>
    </div>`) : html`<span class="small hz-muted">${t('security.contactsEmpty')}</span>`}
    ${contacts.length < MAX_CONTACTS ? html`<form id="contact-form" class="qz-form" novalidate style="gap:12px;border-top:1px solid var(--line);padding-top:14px">
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:12px">
        <label class="hz-field"><span class="hz-label">${t('security.contactName')}</span><input class="hz-input" name="name" id="contact-name" maxlength="60" autocomplete="off"></label>
        <label class="hz-field"><span class="hz-label">${t('security.contactEmail')}</span><input class="hz-input" type="email" name="email" id="contact-email" maxlength="254" autocomplete="off"></label>
      </div>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="submit" style="align-self:flex-start">${icon('user-plus')}${t('security.contactAdd')}</button>
    </form>` : html`<span class="small hz-muted">${t('security.contactsFull', { count: MAX_CONTACTS })}</span>`}
    <span class="small hz-muted">${t('security.contactsNote')}</span>
  </section>`;
}

export default {
  title: () => t('security.title'),
  render() {
    const security = store.qz.security;
    const showSandbox = FEATURES.sandboxCredentials;
    return html`
      ${pageHead({ title: t('settingsTabs.title'), subtitle: t('security.subtitle') })}
      ${settingsTabs('security')}
      ${signInCard()}
      ${showSandbox ? sandboxNotice() : ''}
      <div class="hz-pair">
        <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
          ${showSandbox ? passkeysCard(security.passkeys || []) : ''}
          ${deviceCard()}
        </div>
        <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
          ${showSandbox ? contactsCard(security.recoveryContacts || []) : ''}
          <section class="hz-card" style="display:flex;flex-direction:column;gap:4px" aria-labelledby="al-h" data-security-toggles>
            <h2 class="heading" id="al-h" style="padding-bottom:6px">${t('security.alertsTitle')}</h2>
            ${toggle('loginAlerts', security.loginAlerts, t('security.loginAlerts'), t('security.loginAlertsHelp'), { first: true })}
            ${showSandbox ? toggle('twoStep', security.twoStep, t('security.twoStep'), t('security.twoStepHelp')) : ''}
          </section>
        </div>
      </div>`;
  },
  mount(root, ctx) {
    ensureStylesheet(SETTINGS_CSS);
    const offOut = on(root, 'click', '[data-action="sign-out"]', (event, button) => { button.disabled = true; signOut(); });
    const offToggle = on(root, 'change', '[data-security-toggles] input', async (event, input) => {
      busy(input);
      const result = await saveSection('security', { [input.name === 'twoStep' ? 'twoStep' : 'loginAlerts']: input.checked });
      if (!result.ok) ctx.rerender();
      else if (result.unchanged) busy(input, false);
    });
    const offAddKey = on(root, 'click', '[data-action="add-passkey"]', async () => {
      const info = deviceInfo();
      const name = await promptDialog({
        title: t('security.passkeyAddTitle'), label: t('security.passkeyNameLabel'), value: deviceName(info),
        help: t('security.passkeyAddHelp'), confirmLabel: t('security.passkeyAddConfirm'),
        validate: text => (!text ? t('error.required') : text.length > 40 ? t('security.nameTooLong', { count: 40 }) : ''),
      });
      if (!name) return;
      const record = { id: newId('pk'), name, device: info.kind, createdAt: today(), lastUsed: '' };
      await saveSection('security', { passkeys: [...(store.qz.security.passkeys || []), record].slice(-MAX_PASSKEYS) }, { message: t('security.passkeyAdded', { name }) });
    });
    const offRemoveKey = on(root, 'click', '[data-remove-passkey]', async (event, button) => {
      const key = (store.qz.security.passkeys || []).find(item => item.id === button.dataset.removePasskey);
      if (!key) return;
      const yes = await confirmDialog({ title: t('security.passkeyRemoveTitle', { name: key.name }), body: t('security.passkeyRemoveBody'), confirmLabel: t('action.remove'), danger: true });
      if (!yes) return;
      await saveSection('security', { passkeys: (store.qz.security.passkeys || []).filter(item => item.id !== key.id) }, { message: t('security.passkeyRemoved', { name: key.name }) });
    });
    const offAddContact = on(root, 'submit', '#contact-form', async (event, form) => {
      event.preventDefault();
      const values = formValues(form);
      const name = String(values.name || '').replace(/\s+/g, ' ').trim();
      const email = String(values.email || '').trim().toLowerCase();
      const contacts = store.qz.security.recoveryContacts || [];
      const nameError = name ? '' : t('error.required');
      let emailError = '';
      if (!EMAIL_PATTERN.test(email)) emailError = t('security.contactEmailInvalid');
      else if (email === String(currentUser()?.email || '').toLowerCase()) emailError = t('security.contactEmailSelf');
      else if (contacts.some(contact => String(contact.email).toLowerCase() === email)) emailError = t('security.contactEmailDuplicate');
      setFieldError(form, 'name', nameError);
      setFieldError(form, 'email', emailError);
      if (nameError || emailError) { form.elements[nameError ? 'name' : 'email'].focus(); return; }
      if (contacts.length >= MAX_CONTACTS) return;
      const button = form.querySelector('button[type="submit"]');
      busy(button);
      const result = await saveSection('security', { recoveryContacts: [...contacts, { id: newId('rc'), name, email, addedAt: today() }] }, { message: t('security.contactAdded', { name }) });
      if (!result.ok) busy(button, false);
    });
    const offRemoveContact = on(root, 'click', '[data-remove-contact]', async (event, button) => {
      const contacts = store.qz.security.recoveryContacts || [];
      const contact = contacts.find(item => item.id === button.dataset.removeContact);
      if (!contact) return;
      busy(button);
      const result = await saveSection('security', { recoveryContacts: contacts.filter(item => item.id !== contact.id) }, { quiet: true });
      if (!result.ok) { busy(button, false); return; }
      toast(t('security.contactRemoved', { name: contact.name }), {
        actionLabel: t('action.undo'),
        onAction: () => {
          const now = store.qz.security.recoveryContacts || [];
          if (now.length < MAX_CONTACTS && !now.some(item => item.id === contact.id)) saveSection('security', { recoveryContacts: [...now, contact] });
        },
      });
    });
    return () => { offOut(); offToggle(); offAddKey(); offRemoveKey(); offAddContact(); offRemoveContact(); };
  },
};
