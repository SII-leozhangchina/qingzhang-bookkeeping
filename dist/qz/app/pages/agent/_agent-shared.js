import { formatMoney, register, t } from '../../../shared/i18n.js';
import { AgentError } from '../../../lib/agent-rules.js';
import { agentName, today } from '../../money.js';
import { commitErrorMessage, store } from '../../store.js';
import { html, icon, notice, tabs, toast } from '../../ui.js';
import strings from './_agent-shared.i18n.js';

register(strings);

export const agentAvatar = (size = '') => html`<span class="hz-avatar hz-avatar--agent ${size ? `hz-avatar--${size}` : ''}">${icon('compass')}</span>`;

export function agentHead(subtitle, actions = '') {
  return html`<div class="hz-pagehead">
    <div class="hz-pagehead__text" style="flex-direction:row;align-items:center;gap:14px">
      ${agentAvatar('lg')}
      <div style="min-width:0;overflow-wrap:anywhere"><h1 class="headline" id="qz-page-title">${agentName()}</h1><span class="hz-muted">${subtitle}</span></div>
    </div>
    ${actions ? html`<div class="hz-pagehead__actions">${actions}</div>` : ''}
  </div>`;
}

export function agentTabs(active) {
  return tabs(t('nav.agent'), [
    ['ask', '/app/agent'], ['rules', '/app/agent/rules'], ['activity', '/app/agent/activity'], ['wallet', '/app/agent/wallet'],
  ].map(([key, href]) => ({ href, active: active === key, label: t(`agentUi.${key}`, { name: agentName() }) })));
}

export const agentDate = () => ({ at: new Date().toISOString(), day: today() });
export const approvalHref = id => `/app/agent/approval/${encodeURIComponent(id)}`;
export const entryHref = id => `/app/money/entry/${encodeURIComponent(id)}`;
export const pausedNotice = () => notice('warn', t('agentUi.pauseTitle', { name: agentName() }), t('agentUi.pauseText'), 'circle-pause');

export function spendingBar(label, used, limit, currency) {
  return html`<div style="display:flex;flex-direction:column;gap:6px">
    <span style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:4px 8px"><span>${label}</span><strong class="qz-amount" data-amount>${t('agentUi.ofLimit', { used: formatMoney(used, currency), limit: formatMoney(limit, currency) })}</strong></span>
    <span class="hz-progress hz-progress--sm" aria-hidden="true"><span style="width:${limit > 0 ? Math.min(100, used / limit * 100) : 0}%;background:var(--agent)"></span></span>
  </div>`;
}

export function activityTitle(row) {
  if (row.kind === 'payment' && row.payee) return t('agentUi.payment', { payee: row.payee });
  if (['topUp', 'takeBack'].includes(row.kind)) return t(`agentUi.${row.kind}`);
  return row.title || '';
}

export function activityWhy(row) {
  if (row.kind === 'payment' && row.payee) return t(row.approved ? 'agentUi.whyApproved' : 'agentUi.whyAllowed');
  if (['topUp', 'takeBack'].includes(row.kind)) return t('agentUi.whyTransfer');
  return row.detail || '';
}

export function ruleMessage(error) {
  return error instanceof AgentError ? t(`agentUi.error.${error.code}`) : commitErrorMessage(error);
}

export async function saveAgent(control, mutate, { errorTarget } = {}) {
  if (control.disabled) return false;
  if (store.busy) {
    if (errorTarget) errorTarget.textContent = t('error.busy');
    else toast(t('error.busy'), { kind: 'danger' });
    return false;
  }
  control.disabled = true;
  if (errorTarget) errorTarget.textContent = '';
  const result = await store.commit(mutate);
  control.disabled = false;
  if (!result.ok) {
    const message = ruleMessage(result.error) || t('state.errorBody');
    if (errorTarget) errorTarget.textContent = message;
    else toast(message, { kind: 'danger' });
  }
  return result.ok;
}

export async function setAgentEnabled(control, enabled) {
  if (await saveAgent(control, draft => { draft.qz.agent.enabled = enabled; })) {
    toast(t(enabled ? 'agentUi.enabledSaved' : 'agentUi.pausedSaved', { name: agentName() }));
    return true;
  }
  return false;
}
