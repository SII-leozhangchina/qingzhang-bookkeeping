// Send.dc.html — same-network test recipients, held until the user explicitly completes.
import { formatToken, register, t } from '../../../shared/i18n.js';
import { avatar, formValues, html, icon, notice, on, raw, setFieldError } from '../../ui.js';
import { ADDRESS_PREFIX, SEND_FEE, walletAvailable } from '../../../lib/sandbox-wallet.js';
import { amountCard, holdingsField, noHoldings, paymentFooter, paymentPage, paymentRail, quotePanel, quoteShown, walletState } from './shared.js';
import strings from './send.i18n.js';

register(strings);

const firstHolding = wallet => wallet.holdings.find(holding => walletAvailable(wallet, holding.id) > 0);
const rows = [['network', 'walletFlow.network'], ['fee', 'walletFlow.fee'], ['gets', 'walletSend.theyGet'], ['arrives', 'walletFlow.arrives'], ['left', 'walletSend.left']];

export default paymentPage({
  titleKey: 'walletSend.title', kind: 'send', width: 600, again: 'walletSend.again',
  end: wallet => paymentRail(wallet, firstHolding(wallet)),
  renderForm(wallet) {
    const holdings = wallet.holdings.filter(holding => walletAvailable(wallet, holding.id) > 0);
    if (!holdings.length) return noHoldings();
    // As in the design, start with the first trusted person on this network; a new address is one tap away.
    const preset = wallet.addresses.find(row => row.trusted && row.network === holdings[0].network);
    return html`<form data-wallet-form style="display:flex;flex-direction:column;gap:22px">
      ${holdingsField(holdings, wallet)}
      <div class="hz-field" style="gap:10px"><span class="hz-label" id="wallet-send-recipients">${t('walletSend.to')}</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap" role="group" aria-labelledby="wallet-send-recipients">
          ${wallet.addresses.map(row => html`<button type="button" class="hz-chip" data-wallet-recipient="${row.id}" data-recipient-network="${row.network}" aria-pressed="false" style="min-height:48px;padding:0 16px 0 6px" ${row.network !== holdings[0].network ? raw('hidden') : ''}>${avatar(row.label || row.address, { size: 'sm' })}${row.label || row.address}</button>`)}
          <button type="button" class="hz-chip is-active" data-wallet-recipient="" aria-pressed="true" style="min-height:48px;padding:0 16px 0 6px"><span class="hz-avatar hz-avatar--sm">${icon('plus')}</span>${t('walletSend.addressChoice')}</button>
        </div>
      </div>
      <div data-wallet-new-address ${preset ? raw('hidden') : ''}><div class="hz-panel-in" style="display:flex;flex-direction:column;gap:12px">
        <label class="hz-field"><span class="hz-label">${t('walletSend.address')}</span><input class="hz-input" name="address" maxlength="77" autocomplete="off" spellcheck="false" required aria-describedby="wallet-address-hint" value="${preset?.address || ''}"><span class="hz-hint" id="wallet-address-hint" data-wallet-address-hint></span></label>
        <label class="hz-field"><span class="hz-label">${t('walletSend.addressName')}</span><input class="hz-input" name="addressLabel" maxlength="120" autocomplete="off" value="${preset?.label || ''}"></label>
        ${notice('info', '', t('walletSend.sameNetwork'))}
        ${wallet.safety.holdNewAddresses ? notice('warn', t('walletSend.newAddress'), t('walletSend.hold'), 'hourglass') : ''}
      </div></div>
      ${amountCard({ title: t('walletFlow.amount'), unit: holdings[0].token, quick: [10, 50, 100, 200] })}
      <label class="hz-field"><span class="hz-label">${t('walletFlow.note')}</span><input class="hz-input" name="note" maxlength="280"></label>
      ${quotePanel(rows)}
      ${paymentFooter(wallet, t('walletSend.title'))}
    </form>`;
  },
  preview(wallet, values) {
    const holding = wallet.holdings.find(row => row.id === values.holdingId);
    if (!holding) return {};
    const { token, network } = holding;
    const recipient = wallet.addresses.find(row => row.address.toUpperCase() === values.address?.trim().toUpperCase());
    const held = wallet.safety.holdNewAddresses && !recipient?.trusted && (!recipient || Date.parse(recipient.availableAt) > Date.now());
    const quote = quoteShown(wallet, { kind: 'send', token, amount: values.amount });
    const available = walletAvailable(wallet, holding.id);
    return {
      unit: token, summary: t('walletFlow.available', { amount: formatToken(available, token) }),
      quote: {
        network, fee: formatToken(SEND_FEE, token),
        arrives: t(held ? 'walletFlow.held' : 'walletFlow.immediate'), gets: quote ? formatToken(quote.amount, token) : '—',
        left: quote ? formatToken(available - quote.amount - quote.fee, token) : '—',
      },
      button: quote ? t('walletSend.action', { amount: formatToken(quote.amount, token) }) : t('walletSend.title'),
    };
  },
  mount(root, form, draw) {
    function updateRecipients() {
      const wallet = walletState();
      const values = formValues(form);
      const network = wallet.holdings.find(row => row.id === values.holdingId)?.network;
      form.querySelector('[data-wallet-address-hint]').textContent = t('walletSend.addressHint', { example: `SANDBOX-${ADDRESS_PREFIX[network]}-TEST` });
      const address = values.address?.trim().toUpperCase();
      const known = wallet.addresses.find(row => row.network === network && row.address?.toUpperCase() === address);
      form.elements.addressLabel.disabled = Boolean(known);
      // Hide the address fields only after a person's chip is picked, never while the user is typing.
      form.querySelector('[data-wallet-new-address]').hidden = form.dataset.recipient === 'known' && Boolean(known);
      for (const chip of form.querySelectorAll('[data-wallet-recipient]')) {
        const row = wallet.addresses.find(item => item.id === chip.dataset.walletRecipient);
        const active = row ? row.id === known?.id : !known;
        chip.hidden = Boolean(row && row.network !== network);
        chip.classList.toggle('is-active', active);
        chip.setAttribute('aria-pressed', String(active));
      }
    }
    const offs = [
      on(root, 'click', '[data-wallet-recipient]', (_event, chip) => {
        const recipient = walletState().addresses.find(row => row.id === chip.dataset.walletRecipient);
        form.elements.address.value = recipient?.address || '';
        form.elements.addressLabel.value = recipient?.label || '';
        form.dataset.recipient = recipient ? 'known' : 'new';
        setFieldError(form, 'address', '');
        if (!recipient) form.elements.address.focus();
        updateRecipients();
        draw();
      }),
      on(root, 'input', '[name="address"]', updateRecipients),
      on(root, 'change', '[name="holdingId"]', () => {
        if (form.dataset.recipient === 'known') {
          const wallet = walletState();
          const network = wallet.holdings.find(row => row.id === form.elements.holdingId.value)?.network;
          const preset = wallet.addresses.find(row => row.trusted && row.network === network);
          form.elements.address.value = preset?.address || '';
          form.elements.addressLabel.value = preset?.label || '';
          if (!preset) form.dataset.recipient = 'new';
        }
        updateRecipients();
        draw();
      }),
    ];
    form.dataset.recipient = form.elements.address.value ? 'known' : 'new';
    updateRecipients();
    return () => offs.forEach(off => off());
  },
});
