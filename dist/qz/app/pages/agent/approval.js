import { formatDateTime, formatToken, hasKey, register, t } from '../../../shared/i18n.js';
import { decideAgentPayment } from '../../../lib/agent-rules.js';
import { flowTop } from '../../layout.js';
import { agentName, txnById } from '../../money.js';
import { store } from '../../store.js';
import { amount, emptyState, html, icon, on, raw, sandboxNotice, status, toast } from '../../ui.js';
import { agentAvatar, agentDate, entryHref, pausedNotice, saveAgent } from './_agent-shared.js';
import { appendPaymentEntry } from './payment-record.js';
import strings from './approval.i18n.js';

register(strings);

export default {
  live: false,
  title: () => t('agentApproval.title', { name: agentName() }),
  render(ctx) {
    const { agent } = store.qz;
    const request = agent.approvals.find(row => row.id === ctx.params.id && row.kind === 'payment');
    const waiting = request?.status === 'waiting';
    const approved = request?.status === 'approved';
    const reasons = (request?.reasons || []).map(reason => `agentUi.reason.${reason}`).filter(hasKey);
    const title = html`<span style="display:flex;align-items:center;gap:8px;overflow-wrap:anywhere">${agentAvatar('sm')}${t('agentApproval.title', { name: agentName() })}</span>`;
    return html`${flowTop({ title, closeHref: '/app/agent' })}
      <main class="hz-flow__body" style="background:var(--agent-soft)">
        <div class="hz-flow__col" style="max-width:600px;gap:18px">
          ${sandboxNotice()}
          ${request ? html`
            <section class="hz-card" style="display:flex;flex-direction:column;gap:18px;box-shadow:var(--shadow-float)" aria-labelledby="approval-payee">
              <div style="display:flex;flex-direction:column;gap:6px;align-items:center;text-align:center;overflow-wrap:anywhere">
                <h1 id="approval-payee" class="heading">${t('agentApproval.payment', { payee: request.payee })}</h1>
                <div class="figure-xl">${amount(request.paidAmount ?? request.amount, request.currency, { flow: 'transfer', sign: false })}</div>
                ${status(waiting ? 'pending' : approved ? 'ok' : 'neutral', t(waiting ? 'status.waiting' : approved ? 'status.approved' : 'status.declined'))}
              </div>
              <div class="hz-list">
                <div class="hz-li" style="border-top:0">${icon('history')}<span class="hz-li__main"><span class="hz-li__title">${t('agentApproval.requested', { when: formatDateTime(request.at) })}</span></span></div>
                ${reasons.length || request.reason ? html`<div class="hz-li">${icon('message-circle')}<span class="hz-li__main"><span class="hz-li__title">${t('agentApproval.reason')}</span><span class="hz-li__sub">${reasons.length ? reasons.map(reason => html`<span style="display:block">${t(reason)}</span>`) : request.reason}</span></span></div>` : ''}
                <div class="hz-li">${icon('wallet')}<span class="hz-li__main"><span class="hz-li__title">${t('agentApproval.wallet')}</span><span class="hz-li__sub qz-amount" data-amount>${t('agentApproval.balance', { balance: formatToken(agent.wallet.balance, agent.wallet.token) })}</span></span></div>
              </div>
              ${waiting ? html`
                ${agent.enabled ? '' : pausedNotice()}
                <form data-agent-decision style="display:flex;flex-direction:column;gap:10px">
                  <label class="hz-field"><span class="hz-label">${t('agentApproval.changeAmount', { currency: request.currency })}</span><input class="hz-input" name="amount" value="${request.amount}" inputmode="decimal" maxlength="14" required ${agent.enabled ? '' : raw('disabled')}></label>
                  <p class="hz-error" data-agent-error role="alert" style="margin:0"></p>
                  <button class="hz-btn hz-btn--agent hz-btn--xl hz-btn--block" type="submit" value="approved" ${agent.enabled ? '' : raw('disabled')}>${icon('check')}${t('agentApproval.approve')}</button>
                  <button class="hz-btn hz-btn--ghost hz-btn--block" type="submit" value="declined" formnovalidate>${t('agentApproval.decline')}</button>
                </form>` : html`
                <div style="display:flex;gap:10px;flex-wrap:wrap">
                  <a class="hz-btn hz-btn--secondary" href="/app/agent/activity">${t('agentApproval.activity')}</a>
                  ${request.txnId && txnById(request.txnId) ? html`<a class="hz-btn hz-btn--secondary" href="${entryHref(request.txnId)}">${t('agentUi.receipt')}</a>` : ''}
                </div>`}
            </section>
            <p class="small hz-muted" style="text-align:center">${t('agentApproval.owner')}</p>`
            : html`<section class="hz-card"><h1 class="hz-visually-hidden">${t('agentApproval.missing')}</h1>${emptyState({
              title: t('agentApproval.missing'), text: t('agentApproval.missingHint'),
              actionLabel: t('agentUi.ask', { name: agentName() }), href: '/app/agent', iconName: 'compass',
            })}</section>`}
        </div>
      </main>`;
  },
  mount(root, ctx) {
    return on(root, 'submit', '[data-agent-decision]', async (event, form) => {
      event.preventDefault();
      const control = event.submitter || form.querySelector('[value="approved"]');
      const decision = control.value;
      const input = { id: ctx.params.id, decision, amount: form.elements.amount.value, ...agentDate() };
      const ok = await saveAgent(control, draft => {
        const outcome = decideAgentPayment(draft, input);
        appendPaymentEntry(draft, outcome);
      }, { errorTarget: form.querySelector('[data-agent-error]') });
      if (ok && form.isConnected) {
        toast(t(decision === 'approved' ? 'agentApproval.approved' : 'agentApproval.declined'));
        ctx.rerender();
      }
    });
  },
};
