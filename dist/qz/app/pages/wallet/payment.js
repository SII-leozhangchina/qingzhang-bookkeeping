// WalletTx.dc.html — local sandbox receipt, linked entry, and lifecycle of held payments.
import { formatDateTime, formatMoney, formatToken, register, t } from '../../../shared/i18n.js';
import { confirmDialog, copyText, download, emptyState, html, icon, on, pageHead, raw, sandboxNotice, toast } from '../../ui.js';
import { commitErrorMessage, store } from '../../store.js';
import { transactions } from '../../money.js';
import { paymentLink, resolveHeldSend, usableWallet } from '../../../lib/sandbox-wallet.js';
import { agentPayment, linkScope, paymentAmount, paymentAmountText, paymentIcon, paymentStatus, paymentStatusKey, paymentText, walletHref, walletState } from './shared.js';
import strings from './payment.i18n.js';

register(strings);

const fiat = payment => payment.fiatCurrency && Number.isFinite(payment.fiatAmount) ? formatMoney(payment.fiatAmount, payment.fiatCurrency) : '—';
const fee = payment => payment.feeCurrency && payment.feeCurrency !== payment.token ? formatMoney(payment.fee || 0, payment.feeCurrency) : formatToken(payment.fee || 0, payment.token);
const findPayment = ctx => walletState()?.payments.find(payment => payment.id === ctx.params.id);
const title = payment => paymentText(payment).what;

function detailRow(key, value, aside = '') {
  return html`<div class="hz-li"><span class="hz-li__main" style="min-width:0"><span class="hz-li__sub">${t(key)}</span><span class="hz-li__title" style="white-space:normal;overflow-wrap:anywhere">${value}</span></span>${aside}</div>`;
}

function details(payment) {
  const link = paymentLink(payment, transactions());
  const linked = link.entry;
  return html`<section class="hz-list" aria-label="${t('walletPayment.details')}">
    ${payment.counterparty ? detailRow(payment.kind === 'receive' ? 'walletPayment.sender' : 'walletPayment.recipient', payment.counterparty) : ''}
    ${payment.kind === 'cashout' ? detailRow('walletPayment.recipient', t('walletFlow.bank')) : ''}
    ${detailRow('walletPayment.inYourMoney', html`<span data-amount>${fiat(payment)}</span>`)}
    ${detailRow('walletFlow.network', payment.network, html`<span class="small hz-muted" data-amount>${t('walletPayment.receiptFee', { amount: fee(payment) })}</span>`)}
    ${detailRow('walletPayment.reference', payment.id, html`<button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-wallet-copy-record style="min-height:44px">${icon('copy')}${t('action.copy')}</button>`)}
    ${payment.note && payment.note !== title(payment) ? detailRow('walletFlow.note', payment.note) : ''}
    ${linked ? detailRow('walletPayment.linked', link.kind === 'group' ? link.name : linked.merchant, html`<a class="hz-textbtn" style="min-height:44px" href="/app/money/entry/${encodeURIComponent(linked.id)}">${t('walletPayment.openLedger')}</a>`) : ''}
  </section>`;
}

function timelineItem(iconName, label, description, state = '') {
  return html`<div class="hz-timeline__item ${state}"><span class="hz-timeline__dot">${icon(iconName)}</span><span><span class="label" style="display:block">${label}</span><span class="small hz-muted">${description}</span></span></div>`;
}

function timeline(payment) {
  const held = payment.status === 'held';
  const canComplete = usableWallet(walletState()) && Date.parse(payment.availableAt) <= Date.now();
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="wallet-timeline-h">
    <h2 class="heading" id="wallet-timeline-h">${t('walletPayment.history')}</h2>
    <div class="hz-timeline">
      ${timelineItem('receipt-text', t('walletPayment.recorded'), formatDateTime(payment.createdAt), 'is-done')}
      ${payment.availableAt ? timelineItem('hourglass', t('walletPayment.holdUntil', { time: formatDateTime(payment.availableAt) }), '', held ? '' : 'is-done') : ''}
      ${payment.status === 'done' ? timelineItem('circle-check', t('walletPayment.settled'), formatDateTime(payment.completedAt || payment.createdAt), 'is-done') : ''}
      ${payment.status === 'cancelled' ? timelineItem('x', t('walletPayment.cancelled'), formatDateTime(payment.cancelledAt), 'is-done') : ''}
    </div>
    ${held ? html`<div style="display:flex;gap:10px;flex-wrap:wrap">
      <button type="button" class="hz-btn hz-btn--primary" data-held-decision="complete" ${canComplete ? '' : raw('disabled')}>${icon('fingerprint')}${t('walletPayment.confirm')}</button>
      <button type="button" class="hz-btn hz-btn--secondary" data-held-decision="cancel">${t('walletPayment.cancel')}</button>
    </div><p class="hz-error" role="alert" data-held-error hidden style="margin:0"></p>` : ''}
    <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="hz-btn hz-btn--secondary" type="button" data-wallet-download>${icon('download')}${t('walletPayment.download')}</button><a class="hz-btn hz-btn--ghost" href="/help">${t('walletPayment.help')}</a></div>
  </section>`;
}

export default {
  title: () => t('walletPayment.title'),
  live: false,
  render(ctx) {
    const payment = findPayment(ctx);
    const back = html`<a class="hz-back" href="${walletHref}" style="min-height:44px;align-self:flex-start">${icon('arrow-left')}${t('nav.wallet')}</a>`;
    if (!payment) return html`${back}${pageHead({ title: t('walletPayment.title') })}${sandboxNotice()}${emptyState({ title: t('walletPayment.missing'), text: t('walletPayment.missingBody'), actionLabel: t('walletFlow.back'), href: walletHref, iconName: 'receipt-text' })}`;
    return html`${back}
      <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap">
        <span class="hz-cat hz-cat--lg${agentPayment(payment) ? ' hz-cat--agent' : ''}">${icon(paymentIcon(payment))}</span>
        <div style="flex:1;min-width:min(220px,100%);display:flex;flex-direction:column;gap:4px"><h1 class="headline" id="qz-page-title" style="overflow-wrap:anywhere">${title(payment)}</h1><span class="hz-muted">${formatDateTime(payment.createdAt)}</span>
          <span>${linkScope(paymentLink(payment, transactions())).chip}</span></div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;font-family:var(--font-display);font-size:clamp(27px,6vw,44px)">${paymentAmountText(payment)}${paymentStatus(payment)}</div>
      </div>
      ${sandboxNotice()}<div class="hz-pair">${details(payment)}${timeline(payment)}</div>`;
  },
  mount(root, ctx) {
    const payment = findPayment(ctx);
    if (!payment) return;
    let alive = true;
    let busy = false;
    const complete = root.querySelector('[data-held-decision="complete"]');
    const until = Date.parse(payment.availableAt) - Date.now();
    const timer = complete?.disabled && usableWallet(walletState()) && until > 0 ? setTimeout(() => { complete.disabled = false; }, until) : null;
    const offs = [
      on(root, 'click', '[data-wallet-copy-record]', () => copyText(payment.id)),
      on(root, 'click', '[data-wallet-download]', () => {
        const receipt = t('walletPayment.receiptFile', {
          brand: t('brand.name'), reference: t('walletPayment.receiptRef', { id: payment.id }), description: title(payment),
          amount: formatToken(paymentAmount(payment), payment.token, { sign: true }), network: payment.network,
          fee: t('walletPayment.receiptFee', { amount: fee(payment) }), state: t(paymentStatusKey(payment)), created: formatDateTime(payment.createdAt), note: payment.note || '',
        });
        download('wallet-sandbox-receipt.txt', receipt, 'text/plain;charset=utf-8');
      }),
      on(root, 'click', '[data-held-decision]', async (_event, button) => {
        if (busy) return;
        busy = true;
        const decision = button.dataset.heldDecision;
        const cancelled = decision === 'cancel';
        const summary = cancelled
          ? t('walletPayment.cancelBody', { amount: formatToken(Math.round((payment.amount + payment.fee) * 100) / 100, payment.token) })
          : t('walletPayment.confirmBody', { amount: formatToken(payment.amount, payment.token), recipient: title(payment), fee: fee(payment) });
        const approved = await confirmDialog({ title: t(`walletPayment.${decision === 'complete' ? 'confirm' : 'cancel'}`), body: summary,
          confirmLabel: t(cancelled ? 'walletPayment.cancel' : walletState().safety.passkeyEveryPayment ? 'walletPayment.confirmPasskey' : 'action.confirm'), danger: cancelled });
        if (!alive) return;
        if (!approved) { busy = false; return; }
        const buttons = [...root.querySelectorAll('[data-held-decision]')].filter(item => !item.disabled);
        buttons.forEach(item => { item.disabled = true; });
        const result = await store.commit(draft => resolveHeldSend(draft, { id: payment.id, decision, approved }));
        if (!alive) return;
        if (result.ok) {
          ctx.rerender();
          root.querySelector('#qz-page-title')?.focus();
          toast(t(cancelled ? 'walletPayment.cancelled' : 'walletPayment.settled'));
        } else {
          busy = false;
          buttons.forEach(item => { item.disabled = false; });
          const error = root.querySelector('[data-held-error]');
          error.textContent = commitErrorMessage(result.error);
          error.hidden = false;
        }
      }),
    ];
    return () => { alive = false; clearTimeout(timer); offs.forEach(off => off()); };
  },
};
