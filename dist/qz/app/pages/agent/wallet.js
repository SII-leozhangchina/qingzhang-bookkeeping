import { formatDateTime, formatMoney, formatToken, register, t } from '../../../shared/i18n.js';
import { agentAmount, agentSpending } from '../../../lib/agent-rules.js';
import { transferAgentFunds, usableWallet, walletAvailable } from '../../../lib/sandbox-wallet.js';
import { agentName, homeCurrency, today, txnById } from '../../money.js';
import { store } from '../../store.js';
import { amount, confirmDialog, emptyState, html, icon, on, sandboxNotice, segmented, toast } from '../../ui.js';
import { activityTitle, agentHead, agentTabs, entryHref, pausedNotice, ruleMessage, saveAgent, spendingBar } from './_agent-shared.js';
import strings from './wallet.i18n.js';

register(strings);
const directions = ['topUp', 'takeBack'];

const matchingHolding = ({ wallet, agent }) => wallet.holdings.find(row => row.token === agent.wallet.token && row.network === agent.wallet.network);

function balanceCard(qz) {
  const { token, network, balance } = qz.agent.wallet;
  const currency = homeCurrency();
  const rate = qz.wallet.rates?.[token]?.[currency];
  return html`<section class="hz-wallet hz-wallet--agent" style="min-height:200px">
    <span class="hz-wallet__top" style="flex-wrap:wrap"><span class="hz-wallet__label" style="overflow-wrap:anywhere">${icon('compass')}${t('agentUi.wallet', { name: agentName() })}</span><span class="hz-wallet__muted">${t('agentWallet.network', { token, network })}</span></span>
    <span><span class="hz-wallet__balance qz-amount" data-amount style="display:block">${formatMoney(balance, 'USD')}</span>
      ${Number.isFinite(rate) && rate > 0 ? html`<span class="hz-wallet__muted qz-amount" data-amount>${t('agentWallet.equivalent', { amount: formatMoney(balance * rate, currency) })}</span>` : ''}</span>
    <span class="hz-wallet__tokens"><span class="hz-token"><span class="hz-token__dot" aria-hidden="true">${token === 'USDC' ? 'C' : 'T'}</span><span class="qz-amount" data-amount>${formatToken(balance, token)}</span></span><span class="hz-token">${t('agentWallet.fromYouOnly')}</span></span>
  </section>`;
}

function transferSide(label, name, value, token) {
  return html`<span class="hz-card hz-card--sunken" style="min-width:0;padding:12px;display:flex;flex-direction:column;gap:2px;overflow-wrap:anywhere">
    <span class="small hz-muted">${label}</span><span class="label">${name}</span><span class="small hz-muted">${amount(value, token, { token: true, flow: 'transfer', sign: false })}</span>
  </span>`;
}

function transferForm(qz, direction) {
  const { wallet, agent } = qz;
  const { token, network, balance } = agent.wallet;
  const holding = matchingHolding(qz);
  if (!agent.enabled) return pausedNotice();
  if (!usableWallet(wallet) || !holding) return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="agent-move">
    <h2 class="heading" id="agent-move">${t('agentWallet.move')}</h2>
    <p>${t(usableWallet(wallet) ? 'agentWallet.addHolding' : 'agentWallet.startPersonal', { token, network })}</p>
    <a class="hz-btn hz-btn--secondary" style="align-self:flex-start" href="/app/wallet">${t('agentWallet.openPersonal')}</a>
  </section>`;
  const topUp = direction === 'topUp';
  const mine = walletAvailable(wallet, holding.id);
  const names = [t('agentWallet.yourWallet'), t('agentUi.wallet', { name: agentName() })];
  const sides = topUp ? [[names[0], mine], [names[1], balance]] : [[names[1], balance], [names[0], mine]];
  return html`<form data-agent-transfer class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-labelledby="agent-move">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
      <h2 class="heading" id="agent-move">${t('agentWallet.move')}</h2>
      <div class="hz-seg--lg">${segmented('direction', direction, directions.map(value => ({ value, label: t(`agentWallet.${value}`) })), { label: t('agentWallet.direction') })}</div>
    </div>
    <div style="display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:12px">
      ${transferSide(t('agentWallet.from'), ...sides[0], token)}${icon('arrow-right')}${transferSide(t('agentWallet.to'), ...sides[1], token)}
    </div>
    <div class="hz-suggest">${(topUp ? ['20', '50', '100'] : ['20', '50', 'all']).map(value => html`<button type="button" class="hz-chip" style="min-height:44px" data-agent-amount="${value === 'all' ? balance : value}">${value === 'all' ? t('agentWallet.all') : formatToken(Number(value), token)}</button>`)}</div>
    <label class="hz-field"><span class="hz-label">${t('agentWallet.transferAmount', { token })}</span><input class="hz-input" name="amount" inputmode="decimal" maxlength="14" required></label>
    <p class="hz-error" data-agent-error role="alert" style="margin:0"></p>
    <button type="submit" class="hz-btn hz-btn--agent hz-btn--lg" style="align-self:flex-start">${icon('arrow-left-right')}${t(topUp ? 'agentWallet.submitTopUp' : 'agentWallet.submitTakeBack')}</button>
  </form>`;
}

function walletHistory(wallet) {
  return html`<section style="display:flex;flex-direction:column;gap:12px" aria-labelledby="agent-wallet-history">
    <h2 class="title-sm" id="agent-wallet-history">${t('agentWallet.history')}</h2>
    ${wallet.history.length ? html`<div class="hz-rows" role="table" aria-label="${t('agentWallet.history')}" style="--cols:110px minmax(0,1fr) auto;--cols-phone:minmax(0,1fr) auto">
      <div class="hz-rows__head" role="row"><span role="columnheader" class="hz-hide-phone">${t('agentUi.when')}</span><span role="columnheader">${t('agentUi.what')}</span><span role="columnheader" class="is-num">${t('agentUi.amount')}</span></div>
      ${wallet.history.toReversed().map(row => {
        const title = activityTitle(row);
        const href = row.txnId && txnById(row.txnId) ? entryHref(row.txnId) : '';
        return html`<div class="hz-rows__row" role="row">
          <span role="cell" class="hz-muted hz-hide-phone">${formatDateTime(row.at)}</span>
          <span role="cell" class="hz-rows__cell" style="display:flex;align-items:center;gap:10px;overflow-wrap:anywhere"><span class="hz-cat hz-cat--sm hz-cat--agent">${icon(row.kind === 'topUp' ? 'arrow-down-left' : 'arrow-up-right')}</span>
            <span style="display:flex;flex-direction:column;min-width:0">${href ? html`<a href="${href}" class="hz-textbtn" style="min-height:44px;text-decoration:underline">${title}</a>` : html`<strong>${title}</strong>`}
              <span class="small hz-muted hz-only-phone">${formatDateTime(row.at)}</span></span></span>
          <span role="cell" class="is-num">${amount(row.kind === 'topUp' ? row.amount : -row.amount, row.token || wallet.token, { token: true })}</span>
        </div>`;
      })}
    </div>` : emptyState({ title: t('agentWallet.noActivity'), text: t('agentWallet.noActivityHint'), iconName: 'wallet' })}
  </section>`;
}

function limitsSummary(agent) {
  const { currency, perDay, perMonth, perPayment } = agent.limits;
  const spending = agentSpending(agent, today());
  return html`<div style="display:flex;flex-direction:column;gap:16px;min-width:0">
    <section class="hz-card" style="display:flex;flex-direction:column;gap:14px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2 class="heading">${t('agentWallet.spent')}</h2><a class="hz-textbtn" style="min-height:44px" href="/app/agent/rules">${t('agentUi.change')}</a></div>
      ${spendingBar(t('agentUi.today'), spending.day, perDay, currency)}
      ${spendingBar(t('agentUi.thisMonth'), spending.month, perMonth, currency)}
      <span class="small hz-muted qz-amount" data-amount>${t('agentWallet.eachPayment', { amount: formatMoney(perPayment, currency) })}</span>
    </section>
    <section class="hz-card hz-card--agent" style="display:flex;flex-direction:column;gap:10px">
      <h2 class="heading">${t('agentWallet.separate')}</h2>
      <span class="small" style="display:flex;gap:10px">${icon('lock')}${t('agentWallet.owner')}</span>
      <span class="small" style="display:flex;gap:10px">${icon('wallet')}${t('agentWallet.source')}</span>
      <a class="hz-textbtn" href="/app/agent/rules" style="color:var(--agent);min-height:44px">${t('agentWallet.pause')}</a>
    </section>
  </div>`;
}

export default {
  live: false,
  title: () => t('agentUi.wallet', { name: agentName() }),
  render(ctx) {
    const qz = store.qz;
    return html`${agentHead(t('agentWallet.subtitle', { name: agentName() }))}
      ${agentTabs('wallet')}
      ${sandboxNotice()}
      <div class="hz-pair">
        <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
          ${balanceCard(qz)}
          ${transferForm(qz, ctx.walletDirection || 'topUp')}
          ${walletHistory(qz.agent.wallet)}
        </div>
        ${limitsSummary(qz.agent)}
      </div>`;
  },
  mount(root, ctx) {
    const offDirection = on(root, 'change', '[name="direction"]', (_event, radio) => {
      if (!directions.includes(radio.value)) return;
      ctx.walletDirection = radio.value;
      ctx.rerender();
      root.querySelector(`[name="direction"][value="${radio.value}"]`)?.focus({ preventScroll: true });
    });
    const offAmount = on(root, 'click', '[data-agent-amount]', (_event, control) => {
      const field = control.form.elements.amount;
      field.value = control.dataset.agentAmount;
      field.focus();
    });
    const offTransfer = on(root, 'submit', '[data-agent-transfer]', async (event, form) => {
      event.preventDefault();
      const control = form.querySelector('button[type=submit]');
      const errorTarget = form.querySelector('[data-agent-error]');
      const direction = form.elements.direction.value;
      let value;
      try { value = agentAmount(form.elements.amount.value); } catch (error) {
        errorTarget.textContent = ruleMessage(error);
        return;
      }
      const key = direction === 'topUp' ? 'agentWallet.confirmTopUp' : 'agentWallet.confirmTakeBack';
      const formatted = formatToken(value, store.qz.agent.wallet.token);
      if (!(await confirmDialog({ title: t(key, { amount: formatted }) }))) return;
      const ok = await saveAgent(control, draft => {
        transferAgentFunds(draft, { direction, amount: value, at: new Date().toISOString() });
      }, { errorTarget });
      if (ok && form.isConnected) { toast(t('agentWallet.moved')); ctx.rerender(); }
    });
    return () => { offDirection(); offAmount(); offTransfer(); };
  },
};
