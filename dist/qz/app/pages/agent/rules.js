import { formatDate, formatMoney, register, t } from '../../../shared/i18n.js';
import { agentAmount, agentSpending, ASK_FIRST, LIMIT_KEYS, saveAgentPayee } from '../../../lib/agent-rules.js';
import { newId } from '../../model.js';
import { agentName, today } from '../../money.js';
import { store } from '../../store.js';
import { confirmDialog, formValues, html, icon, on, sandboxNotice, toast, toggle } from '../../ui.js';
import { agentHead, agentTabs, pausedNotice, saveAgent, setAgentEnabled } from './_agent-shared.js';
import strings from './rules.i18n.js';

register(strings);
const PERMISSIONS = ['payKnownBills', 'payDues'];
const UNAVAILABLE = ['tidyEntries', 'remindPeople'];
const RANGE_MAX = { perPayment: 1000, perDay: 3000, perMonth: 10000 };

function limitsForm(agent) {
  const spending = agentSpending(agent, today());
  const used = { perDay: spending.day, perMonth: spending.month };
  return html`<form data-agent-rules style="display:flex;flex-direction:column;gap:16px;min-width:0">
    <section class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-labelledby="agent-limits">
      <h2 class="heading" id="agent-limits">${t('agentRules.limits')}</h2>
      ${LIMIT_KEYS.map(key => {
        const value = Number(agent.limits[key]) || 0;
        const max = Math.max(RANGE_MAX[key], value);
        const label = t(`agentRules.${key}`);
        return html`<div class="hz-field" style="gap:8px;min-width:0">
          <label for="agent-limit-${key}" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap"><span class="label">${label} · ${agent.limits.currency}</span><output class="qz-amount" data-amount data-limit-output="${key}">${formatMoney(value, agent.limits.currency)}</output></label>
          <input class="hz-range" style="--fill:${value / max * 100}%;height:44px" type="range" min="0" max="${max}" step="0.01" value="${value}" data-limit-range="${key}" aria-label="${label}">
          <input class="hz-input" id="agent-limit-${key}" name="${key}" inputmode="decimal" value="${value}" data-limit-number="${key}" required maxlength="14">
          <span class="hz-hint">${t(`agentRules.${key}Hint`)}${used[key] === undefined ? '' : html` <span data-amount>${t(`agentRules.${key}Used`, { amount: formatMoney(used[key], agent.limits.currency), month: formatDate(today(), 'month') })}</span>`}</span>
        </div>`;
      })}
    </section>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:4px" aria-labelledby="agent-permissions">
      <h2 class="heading" id="agent-permissions">${t('agentRules.permitted', { name: agentName() })}</h2>
      ${PERMISSIONS.map(key => toggle(key, agent.mayDo[key], t(`agentRules.${key}`), t(`agentRules.${key}Hint`)))}
      ${UNAVAILABLE.map(key => html`<div class="hz-switchrow" style="border-top:1px solid var(--line)"><span class="hz-switchrow__text"><span class="label">${t(`agentRules.${key}`)}</span><span class="small hz-muted">${t('agentRules.unavailable')}</span></span></div>`)}
      <label class="hz-field" style="border-top:1px solid var(--line);padding-top:14px;margin-top:4px"><span class="hz-label">${t('agentRules.name')}</span><input class="hz-input" name="name" value="${agent.name}" maxlength="40"><span class="hz-hint">${t('agentRules.nameHint')}</span></label>
      <p class="hz-error" data-agent-error role="alert" style="margin:0"></p>
      <button type="submit" class="hz-btn hz-btn--primary" style="align-self:flex-start">${t('action.saveChanges')}</button>
    </section>
  </form>`;
}

function trustedPayees(agent) {
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="trusted-payees">
    <h2 class="heading" id="trusted-payees">${t('agentRules.payees')}</h2>
    ${agent.payees.length ? agent.payees.map(payee => html`<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;border-top:1px solid var(--line)">
      <span style="display:flex;flex-direction:column;min-width:0;overflow-wrap:anywhere"><span class="label">${payee.name}</span><span class="small hz-muted">${payee.alwaysAsk ? t('agentRules.alwaysAsk') : html`<span class="qz-amount" data-amount>${t('agentRules.upTo', { limit: formatMoney(payee.limit, agent.limits.currency) })}</span>`}</span></span>
      <div style="display:flex;gap:8px"><button type="button" class="hz-textbtn" style="min-height:44px" data-payee-edit="${payee.id}">${t('action.edit')}</button><button type="button" class="hz-textbtn" style="min-height:44px;color:var(--danger)" data-payee-remove="${payee.id}">${t('action.remove')}</button></div>
    </div>`) : html`<p class="small hz-muted">${t('agentRules.noPayees')}</p>`}
    <details data-payee-details>
      <summary class="label" style="cursor:pointer;min-height:44px;padding-top:8px">${t('agentRules.addPayee')}</summary>
      <form data-agent-payee style="display:flex;flex-direction:column;gap:10px;margin-top:8px">
        <input type="hidden" name="id">
        <label class="hz-field"><span class="hz-label">${t('agentRules.nameOfPayee')}</span><input class="hz-input" name="payee" maxlength="100" required></label>
        <label class="hz-field"><span class="hz-label">${t('agentRules.payeeLimit', { currency: agent.limits.currency })}</span><input class="hz-input" name="limit" inputmode="decimal" value="${agent.limits.perPayment}" maxlength="14" required></label>
        ${toggle('alwaysAsk', false, t('agentRules.alwaysAsk'), '', { first: true })}
        <p class="hz-error" data-agent-error role="alert" style="margin:0"></p>
        <button type="submit" class="hz-btn hz-btn--secondary" style="align-self:flex-start">${t('agentRules.savePayee')}</button>
      </form>
    </details>
  </section>`;
}

export default {
  live: false,
  title: () => t('agentUi.rules'),
  render() {
    const { agent } = store.qz;
    return html`
      ${agentHead(t('agentRules.subtitle', { name: agentName() }))}
      ${agentTabs('rules')}
      ${sandboxNotice()}
      <div class="hz-pair">
        ${limitsForm(agent)}
        <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
          <section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="agent-ask-first">
            <h2 class="heading" id="agent-ask-first">${t('agentRules.askBefore', { name: agentName() })}</h2>
            ${ASK_FIRST.map(key => html`<span class="small" style="display:flex;gap:10px">${icon('lock')}${t(`agentRules.ask.${key}`)}</span>`)}
            <p class="small hz-muted">${t('agentRules.required')}</p>
          </section>
          ${trustedPayees(agent)}
          <section class="hz-card" style="display:flex;flex-direction:column;gap:12px;border-color:var(--danger-soft)" aria-labelledby="agent-stop">
            <h2 class="heading" id="agent-stop">${t('agentRules.stop')}</h2>
            ${agent.enabled ? html`<p class="small">${t('agentRules.stopHint')}</p>` : pausedNotice()}
            <button type="button" class="hz-btn ${agent.enabled ? 'hz-btn--danger' : 'hz-btn--secondary'}" data-agent-toggle>${icon('power')}${t(agent.enabled ? 'agentRules.pause' : 'agentRules.resume', { name: agentName() })}</button>
          </section>
        </div>
      </div>`;
  },
  mount(root, ctx) {
    const offRange = on(root, 'input', '[data-limit-range]', (_event, control) => {
      const key = control.dataset.limitRange;
      root.querySelector(`[data-limit-number="${key}"]`).value = control.value;
      root.querySelector(`[data-limit-output="${key}"]`).textContent = formatMoney(Number(control.value), store.qz.agent.limits.currency);
      control.style.setProperty('--fill', `${Number(control.value) / Number(control.max) * 100}%`);
    });
    const offNumber = on(root, 'input', '[data-limit-number]', (_event, control) => {
      const key = control.dataset.limitNumber;
      let value;
      try { value = agentAmount(control.value, { allowZero: true }); } catch { return; }
      const range = root.querySelector(`[data-limit-range="${key}"]`);
      range.max = Math.max(RANGE_MAX[key], value);
      range.value = value;
      range.style.setProperty('--fill', `${value / Number(range.max) * 100}%`);
      root.querySelector(`[data-limit-output="${key}"]`).textContent = formatMoney(value, store.qz.agent.limits.currency);
    });
    const offRules = on(root, 'submit', '[data-agent-rules]', async (event, form) => {
      event.preventDefault();
      const values = formValues(form);
      const ok = await saveAgent(form.querySelector('button[type=submit]'), draft => {
        if (values.name.trim().length > 40) throw new Error(t('agentUi.error.invalidName'));
        const { agent } = draft.qz;
        agent.name = values.name.trim();
        for (const key of LIMIT_KEYS) agent.limits[key] = agentAmount(values[key], { allowZero: true });
        for (const key of PERMISSIONS) agent.mayDo[key] = values[key];
        for (const key of ASK_FIRST) agent.askFirst[key] = true;
      }, { errorTarget: form.querySelector('[data-agent-error]') });
      if (ok && form.isConnected) { toast(t('agentRules.saved')); ctx.rerender(); }
    });
    const offPayee = on(root, 'submit', '[data-agent-payee]', async (event, form) => {
      event.preventDefault();
      const values = formValues(form);
      const ok = await saveAgent(form.querySelector('button[type=submit]'), draft => {
        saveAgentPayee(draft.qz.agent, { id: values.id || newId('agent-payee'), name: values.payee, limit: values.limit, alwaysAsk: values.alwaysAsk });
      }, { errorTarget: form.querySelector('[data-agent-error]') });
      if (ok && form.isConnected) { toast(t('agentRules.payeeSaved')); ctx.rerender(); }
    });
    const offEdit = on(root, 'click', '[data-payee-edit]', (_event, control) => {
      const payee = store.qz.agent.payees.find(row => row.id === control.dataset.payeeEdit);
      if (!payee) return;
      root.querySelector('[data-payee-details]').open = true;
      const { elements } = root.querySelector('[data-agent-payee]');
      elements.id.value = payee.id;
      elements.payee.value = payee.name;
      elements.limit.value = payee.limit;
      elements.alwaysAsk.checked = payee.alwaysAsk;
      elements.payee.focus();
    });
    const offRemove = on(root, 'click', '[data-payee-remove]', async (_event, control) => {
      const id = control.dataset.payeeRemove;
      const payee = store.qz.agent.payees.find(row => row.id === id);
      if (!payee || !(await confirmDialog({ title: t('agentRules.removing', { payee: payee.name }), body: t('agentRules.removingHint'), confirmLabel: t('action.remove'), danger: true }))) return;
      const ok = await saveAgent(control, draft => { draft.qz.agent.payees = draft.qz.agent.payees.filter(row => row.id !== id); });
      if (ok && control.isConnected) { toast(t('agentRules.payeeRemoved')); ctx.rerender(); }
    });
    const offToggle = on(root, 'click', '[data-agent-toggle]', async (_event, control) => {
      if (await setAgentEnabled(control, !store.qz.agent.enabled) && control.isConnected) ctx.rerender();
    });
    return () => { offRange(); offNumber(); offRules(); offPayee(); offEdit(); offRemove(); offToggle(); };
  },
};
