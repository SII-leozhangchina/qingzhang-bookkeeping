import { formatDateTime, formatMoney, formatToken, register, t } from '../../../shared/i18n.js';
import { agentSpending, answerLedger, requestAgentPayment } from '../../../lib/agent-rules.js';
import { newId } from '../../model.js';
import { agentName, homeCurrency, today, txnById } from '../../money.js';
import { store } from '../../store.js';
import { amount, emptyState, formValues, html, icon, on, raw, sandboxNotice, toast } from '../../ui.js';
import {
  activityTitle, agentAvatar, agentDate, agentHead, agentTabs, approvalHref, entryHref, pausedNotice, saveAgent, setAgentEnabled, spendingBar,
} from './_agent-shared.js';
import { appendPaymentEntry } from './payment-record.js';
import strings from './ask.i18n.js';

register(strings);
const PROMPTS = ['spending', 'income', 'largest', 'recent'];

function message(row) {
  if (row.role === 'user') return html`<div class="hz-msg hz-msg--me"><div class="hz-msg__bubble" style="overflow-wrap:anywhere">${row.text}</div></div>`;
  const answer = row.answer;
  const entries = (answer?.ids || []).map(txnById).filter(Boolean);
  return html`<div class="hz-msg">${agentAvatar()}<div class="hz-msg__bubble" style="overflow-wrap:anywhere">
    ${answer ? html`<span class="${['spending', 'income'].includes(answer.kind) ? 'qz-amount' : ''}">${t(`agentAsk.answer.${answer.kind}`, {
      count: answer.count, total: formatMoney(answer.total || 0, answer.currency),
    })}</span>` : row.text}
    ${entries.length ? html`<div class="hz-agentcard">${entries.map(entry => html`<a class="hz-textbtn" style="display:flex;justify-content:space-between;gap:8px;min-height:44px;text-decoration:underline" href="${entryHref(entry.id)}"><span>${entry.merchant}</span>${amount(entry.amount, entry.currency)}</a>`)}</div>` : ''}
    ${answer?.converted ? html`<p class="small hz-muted">${t('agentAsk.answer.converted')}</p>` : ''}
    ${answer?.missingRates ? html`<p class="small hz-muted">${t('agentAsk.answer.missing', { count: answer.missingRates })}</p>` : ''}
  </div></div>`;
}

function approvalCards(approvals) {
  const pending = approvals.filter(row => row.status === 'waiting' && row.kind === 'payment').toReversed().slice(0, 5);
  return pending.length ? html`<div class="hz-agentcard" style="margin:0">
    <h2 class="heading">${t('agentAsk.approvals')}</h2>
    ${pending.map(row => html`<div style="display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap">
      <span style="overflow-wrap:anywhere">${row.payee}</span>${amount(row.amount, row.currency, { flow: 'transfer', sign: false })}
      <a class="hz-btn hz-btn--agent" href="${approvalHref(row.id)}">${t('agentAsk.details')}</a>
    </div>`)}
    ${approvals.filter(row => row.status === 'waiting').length > pending.length ? html`<a class="hz-textbtn" style="min-height:44px" href="/app/inbox">${t('action.seeAll')}</a>` : ''}
  </div>` : '';
}

function paymentForm(agent) {
  const allowed = [agent.mayDo.payKnownBills && 'bill', agent.mayDo.payDues && 'dues'].filter(Boolean);
  if (!agent.enabled || !allowed.length) return '';
  return html`<details class="hz-card">
    <summary class="heading" style="cursor:pointer;min-height:44px;padding-top:8px">${t('agentAsk.paymentForm')}</summary>
    <form data-agent-payment style="display:flex;flex-direction:column;gap:12px;margin-top:12px">
      <p class="small hz-muted">${t('agentAsk.paymentHelp')}</p>
      <label class="hz-field"><span class="hz-label">${t('agentAsk.payee')}</span><input class="hz-input" name="payee" list="agent-trusted-payees" required maxlength="100"></label>
      <datalist id="agent-trusted-payees">${agent.payees.map(row => html`<option value="${row.name}"></option>`)}</datalist>
      <label class="hz-field"><span class="hz-label">${t('agentAsk.paymentType')}</span><select class="hz-input" name="kind">${allowed.map(kind => html`<option value="${kind}">${t(`agentAsk.${kind}`)}</option>`)}</select></label>
      <label class="hz-field"><span class="hz-label">${t('agentAsk.paymentAmount', { currency: agent.limits.currency })}</span><input class="hz-input" name="amount" inputmode="decimal" required maxlength="14"></label>
      <p class="hz-error" data-agent-error role="alert" style="margin:0"></p>
      <button class="hz-btn hz-btn--agent" type="submit">${icon('compass')}${t('agentAsk.submitPayment')}</button>
    </form>
  </details>`;
}

// As in the design: when, what, and what it cost, on one line.
function recentRow(row) {
  const token = ['USDT', 'USDC'].includes(row.currency);
  const cost = Number.isFinite(row.amount) && row.currency ? html`<strong class="qz-amount" data-amount style="white-space:nowrap">${token ? formatToken(row.amount, row.currency) : formatMoney(row.amount, row.currency)}</strong>` : '';
  return html`<span class="small" style="display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:4px 12px;align-items:baseline"><span class="hz-muted" style="white-space:nowrap">${formatDateTime(row.at)}</span><span style="overflow-wrap:anywhere">${activityTitle(row)}</span>${cost}</span>`;
}

function summary(agent) {
  const spending = agentSpending(agent, today());
  return html`<div style="display:flex;flex-direction:column;gap:16px;min-width:0">
    <section class="hz-card hz-card--agent" style="display:flex;flex-direction:column;gap:12px">
      <h2 class="heading">${t('agentUi.today')}</h2>
      ${spendingBar(t('agentAsk.spent'), spending.day, agent.limits.perDay, agent.limits.currency)}
      <span style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><span>${t('agentAsk.walletBalance')}</span>${amount(agent.wallet.balance, 'USD', { flow: 'transfer', sign: false })}</span>
      <a class="hz-textbtn" href="/app/agent/wallet" style="color:var(--agent);min-height:44px">${t('agentAsk.walletLink')}</a>
    </section>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2 class="heading" style="overflow-wrap:anywhere">${t('agentAsk.permissions', { name: agentName() })}</h2><a class="hz-textbtn" style="min-height:44px" href="/app/agent/rules">${t('agentUi.change')}</a></div>
      ${agent.mayDo.payKnownBills ? html`<span class="small" style="display:flex;gap:10px">${icon('check')}${t('agentAsk.mayPay')}</span>` : ''}
      ${agent.mayDo.payDues ? html`<span class="small" style="display:flex;gap:10px">${icon('check')}${t('agentAsk.mayDues')}</span>` : ''}
      ${!agent.mayDo.payKnownBills && !agent.mayDo.payDues ? html`<span class="small hz-muted">${t('agentAsk.noActions')}</span>` : ''}
      <span class="small" style="display:flex;gap:10px">${icon('message-circle')}${t('agentAsk.asksFirst')}</span>
    </section>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:10px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2 class="heading">${t('agentAsk.recent')}</h2><a class="hz-textbtn" style="min-height:44px" href="/app/agent/activity">${t('action.seeAll')}</a></div>
      ${agent.activity.length ? agent.activity.slice(-3).reverse().map(recentRow) : html`<p class="small hz-muted">${t('agentAsk.noRecent')}</p>`}
    </section>
    ${paymentForm(agent)}
  </div>`;
}

export default {
  live: false,
  title: () => t('agentUi.ask', { name: agentName() }),
  render(ctx) {
    const { agent } = store.qz;
    const toggle = html`<label class="hz-switchrow" style="min-height:44px;gap:12px;padding:0 14px;border-radius:var(--radius-pill);background:var(--surface);border:1px solid var(--line)"><span class="label">${t(agent.enabled ? 'agentAsk.isOn' : 'agentAsk.isPaused', { name: agentName() })}</span><input type="checkbox" class="hz-switch" name="agent-enabled" role="switch" ${agent.enabled ? raw('checked') : ''} aria-label="${t('agentAsk.enabled', { name: agentName() })}"></label>`;
    return html`
      ${agentHead(t('agentAsk.subtitle'), toggle)}
      ${agentTabs('ask')}
      ${sandboxNotice()}
      ${agent.enabled ? '' : pausedNotice()}
      <div class="hz-pair">
        <section class="hz-card" style="display:flex;flex-direction:column;gap:18px;min-height:560px;min-width:0" aria-label="${t('agentAsk.conversation')}">
          <div class="hz-chat" aria-live="polite">${agent.chat.length ? agent.chat.map(message) : emptyState({
            title: t('agentAsk.start'), text: t('agentAsk.startHint'), iconName: 'compass',
          })}</div>
          ${approvalCards(agent.approvals)}
          <div style="margin-top:auto;display:flex;flex-direction:column;gap:10px">
            <div class="hz-suggest">${PROMPTS.map(key => html`<button type="button" class="hz-chip" style="min-height:44px" data-agent-prompt="${key}">${t(`agentAsk.prompt.${key}`)}</button>`)}</div>
            <form data-agent-chat>
              <label class="hz-visually-hidden" for="agent-message">${t('agentAsk.question', { name: agentName() })}</label>
              <div class="hz-agentbar">
                <input id="agent-message" name="question" value="${ctx.state?.question ?? (ctx.query.get('q') || '').slice(0, 300)}" maxlength="300" placeholder="${t('agentAsk.placeholder')}" autocomplete="off" required>
                <button class="hz-btn hz-btn--agent hz-btn--icon" type="submit" aria-label="${t('agentAsk.send')}">${icon('send')}</button>
              </div>
              <p class="hz-error" data-agent-error role="alert" style="margin:0"></p>
            </form>
          </div>
        </section>
        ${summary(agent)}
      </div>`;
  },
  mount(root, ctx) {
    const offSwitch = on(root, 'change', '[name="agent-enabled"]', async (_event, control) => {
      const form = root.querySelector('[data-agent-chat]');
      const question = form.elements.question.value;
      if (await setAgentEnabled(control, control.checked)) {
        ctx.rerender();
        root.querySelector('[name=question]').value = question;
      } else control.checked = store.qz.agent.enabled;
    });
    const offPrompt = on(root, 'click', '[data-agent-prompt]', (_event, button) => {
      const form = root.querySelector('[data-agent-chat]');
      form.elements.question.value = t(`agentAsk.prompt.${button.dataset.agentPrompt}`);
      form.requestSubmit();
    });
    const offChat = on(root, 'submit', '[data-agent-chat]', async (event, form) => {
      event.preventDefault();
      const question = form.elements.question.value.trim();
      if (!question) { form.elements.question.focus(); return; }
      const options = agentDate();
      const ok = await saveAgent(form.querySelector('button[type=submit]'), draft => {
        const result = answerLedger({ rows: draft.transactions, query: question, day: options.day, currency: homeCurrency(), rates: draft.qz.fx.rates });
        const { rows, ...answer } = result;
        answer.ids = rows.map(row => row.id);
        draft.qz.agent.chat = [...draft.qz.agent.chat,
          { id: newId('agent-chat'), role: 'user', text: question, at: options.at },
          { id: newId('agent-chat'), role: 'agent', answer, at: options.at },
        ].slice(-50);
      }, { errorTarget: form.querySelector('[data-agent-error]') });
      if (ok && form.isConnected) {
        ctx.rerender();
        const input = root.querySelector('#agent-message');
        input.value = '';
        input.focus();
      }
    });
    const offPayment = on(root, 'submit', '[data-agent-payment]', async (event, form) => {
      event.preventDefault();
      const input = { ...formValues(form), ...agentDate(), id: newId('agent-request') };
      let outcome;
      const ok = await saveAgent(form.querySelector('button[type=submit]'), draft => {
        outcome = requestAgentPayment(draft, input);
        appendPaymentEntry(draft, outcome);
      }, { errorTarget: form.querySelector('[data-agent-error]') });
      if (ok && form.isConnected) {
        toast(t(outcome.status === 'waiting' ? 'agentAsk.requested' : 'agentUi.paymentRecorded'));
        if (outcome.status === 'waiting') ctx.navigate(approvalHref(outcome.id));
        else ctx.rerender();
      }
    });
    return () => { offSwitch(); offPrompt(); offChat(); offPayment(); };
  },
};
