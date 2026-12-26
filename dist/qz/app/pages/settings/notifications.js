// Settings › Notifications — design: canvas/SettingsNotifications.dc.html.
// Qingzhang does not send notifications yet: the choices are saved in
// qz.notifications for when it does, and the page says so once. The browser
// permission is shown (and can be requested) as permission state only.

import { t, register } from '../../../shared/i18n.js';
import { FEATURES } from '../../../shared/features.js';
import { html, raw, pageHead, toggle, segmented, notice, status, icon, on, toast, ensureStylesheet } from '../../ui.js';
import { store } from '../../store.js';
import { currentUser } from '../../../shared/session.js';
import { agentName } from '../../money.js';
import { settingsTabs } from './tabs.js';
import { saveSection, busy, SETTINGS_CSS } from './_settings-shared.js';
import strings from './notifications.i18n.js';

register(strings);

// Explicit key map (keys are never built from data).
const EVENT_TEXT = {
  approvals: ['notify.event.approvals', 'notify.eventText.approvals'],
  payments: ['notify.event.payments', 'notify.eventText.payments'],
  agent: ['notify.eventAgent', 'notify.eventText.agent'],
  groups: ['notify.event.groups', 'notify.eventText.groups'],
  community: ['notify.event.community', 'notify.eventText.community'],
  security: ['notify.event.security', 'notify.eventText.security'],
  reports: ['notify.event.reports', 'notify.eventText.reports'],
  product: ['notify.event.product', 'notify.eventText.product'],
};
const EVENTS = Object.keys(EVENT_TEXT).filter(key => key !== 'agent' || FEATURES.agent);
const CHANNELS = ['push', 'email'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const permission = () => (typeof window.Notification === 'undefined' ? 'unsupported' : window.Notification.permission);
const eventTitle = key => t(EVENT_TEXT[key][0], { name: agentName() });

function matrix(settings) {
  const channelLabel = channel => t(channel === 'push' ? 'notify.colApp' : 'notify.colEmail');
  return html`<div class="hz-rows" role="table" aria-label="${t('notify.matrixLabel')}" style="--cols:minmax(0,1fr) 84px 84px;--cols-phone:minmax(0,1fr) 56px 56px">
    <div class="hz-rows__head" role="row"><span role="columnheader">${t('notify.colWhen')}</span>${CHANNELS.map(channel => html`<span role="columnheader" style="text-align:center">${channelLabel(channel)}</span>`)}</div>
    ${EVENTS.map(key => html`<div class="hz-rows__row" role="row">
      <span role="cell" style="display:flex;flex-direction:column;min-width:0"><span class="label">${eventTitle(key)}</span><span class="small hz-muted">${t(EVENT_TEXT[key][1])}</span></span>
      ${CHANNELS.map(channel => {
    const off = !settings.channels[channel];
    return html`<span role="cell" class="qz-set-cell"><input class="hz-check" type="checkbox" id="ev-${key}-${channel}" name="ev-${key}-${channel}" data-event="${key}" data-channel="${channel}" ${settings.events[key]?.[channel] ? raw('checked') : ''} ${off ? raw('disabled') : ''} aria-label="${t('notify.cellLabel', { event: eventTitle(key), channel: channelLabel(channel) })}"></span>`;
  })}
    </div>`)}
  </div>`;
}

function permissionCard() {
  const state = permission();
  const chip = {
    granted: status('ok', t('notify.permGranted')),
    denied: status('neutral', t('notify.permDenied'), 'bell-off'),
    default: status('neutral', t('notify.permDefault'), 'bell'),
    unsupported: status('neutral', t('notify.permUnsupported'), 'bell-off'),
  }[state] || status('neutral', t('notify.permDefault'));
  const help = { granted: 'notify.permGrantedText', denied: 'notify.permDeniedText', default: 'notify.permDefaultText', unsupported: 'notify.permUnsupportedText' }[state] || 'notify.permDefaultText';
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="perm-h">
    <h2 class="heading" id="perm-h">${t('notify.permTitle')}</h2>
    <span style="align-self:flex-start">${chip}</span>
    <span class="small hz-muted">${t(help)}</span>
    ${state === 'default' ? html`<button class="hz-btn hz-btn--secondary" type="button" data-action="permission" style="align-self:flex-start">${icon('bell-ring')}${t('notify.permButton')}</button>` : ''}
  </section>`;
}

export default {
  title: () => t('notify.title'),
  render() {
    const settings = store.qz.notifications;
    const quiet = settings.quietHours;
    const email = currentUser()?.email || '';
    return html`
      ${pageHead({ title: t('settingsTabs.title'), subtitle: t('notify.subtitle') })}
      ${settingsTabs('notifications')}
      ${notice('info', t('notify.notYetLead'), t('notify.notYetText'), 'bell-off')}
      <div class="hz-pair" data-notify>
        <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
          <section class="hz-card" style="display:flex;flex-direction:column;gap:4px" aria-labelledby="ch-h">
            <h2 class="heading" id="ch-h" style="padding-bottom:6px">${t('notify.channelsTitle')}</h2>
            ${toggle('channel-push', settings.channels.push, t('notify.channelPush'), t('notify.channelPushHelp'), { first: true })}
            ${toggle('channel-email', settings.channels.email, t('notify.channelEmail'), email ? t('notify.channelEmailHelp', { email }) : t('notify.channelEmailNone'))}
          </section>
          ${matrix(settings)}
          <span class="small hz-muted" style="display:flex;gap:8px;align-items:flex-start">${icon('info', { size: 'sm' })}${t('notify.matrixNote')}</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
          <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="qh-h">
            <h2 class="heading" id="qh-h">${t('notify.quietTitle')}</h2>
            ${toggle('quiet-enabled', quiet.enabled, t('notify.quietLabel'), '', { first: true })}
            ${quiet.enabled ? html`<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
                <label class="hz-field"><span class="hz-label">${t('notify.quietFrom')}</span><input class="hz-input" type="time" name="quiet-from" id="quiet-from" value="${quiet.from}" required></label>
                <label class="hz-field"><span class="hz-label">${t('notify.quietTo')}</span><input class="hz-input" type="time" name="quiet-to" id="quiet-to" value="${quiet.to}" required></label>
              </div>
              ${toggle('quiet-urgent', quiet.urgent, t('notify.urgentLabel'), t('notify.urgentHelp'))}` : ''}
          </section>
          <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="dg-h">
            <h2 class="heading" id="dg-h">${t('notify.digestTitle')}</h2>
            ${segmented('digest', settings.digest, [{ value: 'off', label: t('notify.digestOff') }, { value: 'weekly', label: t('notify.digestWeekly') }, { value: 'monthly', label: t('notify.digestMonthly') }], { label: t('notify.digestTitle'), block: true })}
            <span class="small hz-muted">${FEATURES.agent ? t('notify.digestText', { name: agentName() }) : t('notify.digestTextMvp')}</span>
          </section>
          ${permissionCard()}
          <section class="hz-card hz-card--sunken" style="display:flex;flex-direction:column;gap:8px" aria-labelledby="where-h">
            <h2 class="heading" id="where-h">${t('notify.whereTitle')}</h2>
            <span class="small" style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><span class="hz-muted">${t('notify.colEmail')}</span><span style="overflow-wrap:anywhere">${email || t('notify.noEmail')}</span></span>
            <a class="hz-textbtn" href="/app/settings/profile">${t('notify.whereLink')}</a>
          </section>
        </div>
      </div>`;
  },
  mount(root, ctx) {
    ensureStylesheet(SETTINGS_CSS);
    const save = async (patch, control) => {
      busy(control);
      const result = await saveSection('notifications', patch);
      if (!result.ok) ctx.rerender();
      else if (result.unchanged) busy(control, false);
    };
    const offChange = on(root, 'change', '[data-notify] input', (event, input) => {
      const settings = store.qz.notifications;
      if (input.dataset.event) {
        const { event: key, channel } = input.dataset;
        return save({ events: { ...settings.events, [key]: { ...settings.events[key], [channel]: input.checked } } }, input);
      }
      if (input.name.startsWith('channel-')) return save({ channels: { ...settings.channels, [input.name.slice(8)]: input.checked } }, input);
      if (input.name === 'quiet-enabled') return save({ quietHours: { ...settings.quietHours, enabled: input.checked } }, input);
      if (input.name === 'quiet-urgent') return save({ quietHours: { ...settings.quietHours, urgent: input.checked } }, input);
      if (input.name === 'quiet-from' || input.name === 'quiet-to') {
        if (!TIME.test(input.value)) { toast(t('notify.timeInvalid'), { kind: 'warn' }); ctx.rerender(); return undefined; }
        return save({ quietHours: { ...settings.quietHours, [input.name === 'quiet-from' ? 'from' : 'to']: input.value } }, input);
      }
      if (input.name === 'digest') return save({ digest: input.value }, null);
      return undefined;
    });
    const offPermission = on(root, 'click', '[data-action="permission"]', async (event, button) => {
      button.disabled = true;
      try { await window.Notification.requestPermission(); } catch { /* the browser refused to ask */ }
      ctx.rerender();
    });
    return () => { offChange(); offPermission(); };
  },
};
