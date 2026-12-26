// Receive.dc.html — uses explicitly non-routable test codes and posts local receipts.
import { formatToken, register, t } from '../../../shared/i18n.js';
import { currentUser } from '../../../shared/session.js';
import { avatar, formValues, html, icon, notice, on, segmented, toast } from '../../ui.js';
import { preferredName } from '../../money.js';
import { ADDRESS_PREFIX } from '../../../lib/sandbox-wallet.js';
import { amountCard, networkField, paymentFooter, paymentPage, quoteShown, tokenField, walletState } from './shared.js';
import strings from './receive.i18n.js';

register(strings);

function testAddress(network) {
  const user = currentUser();
  let hash = 2166136261;
  for (const char of String(user?.id || 'wallet')) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return `SANDBOX-${ADDRESS_PREFIX[network]}-${(hash >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

const code = html`<span class="hz-address" style="width:100%"><span data-wallet-receive-address></span><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-wallet-copy="address" style="min-height:44px">${icon('copy')}<span data-wallet-copy-label></span></button></span>`;

export default paymentPage({
  titleKey: 'walletReceive.title', kind: 'receive',
  renderForm(wallet) {
    const name = currentUser()?.name?.trim() || preferredName(currentUser()) || t('walletReceive.you');
    const froms = ['person', 'chain'].map(value => ({ value, label: t(`walletReceive.${value}`) }));
    return html`<form data-wallet-form style="display:flex;flex-direction:column;gap:20px">
      ${segmented('from', 'person', froms, { block: true, label: t('walletReceive.from') })}
      <div class="hz-card hz-panel-in" style="display:flex;flex-direction:column;align-items:center;gap:14px;padding:24px;text-align:center">
        <div data-wallet-person>${avatar(name, { size: 'xl', self: true })}<span class="title-sm" style="display:block;margin-top:10px;overflow-wrap:anywhere">${name}</span></div>
        <div class="hz-qr" data-wallet-chain hidden style="width:110px;height:110px;display:none;place-items:center;color:#03151a">${icon('wallet', { size: 'xl' })}</div>
        ${code}
        <p class="small hz-muted" data-wallet-person style="margin:0">${t('walletReceive.private')}</p>
        <div data-wallet-chain hidden>${notice('warn', t('walletReceive.chainWarning'), html`<span data-wallet-chain-text></span>`)}</div>
        <div style="width:100%;display:flex;flex-direction:column;gap:12px;text-align:start">${tokenField()}${networkField()}</div>
      </div>
      ${amountCard({ title: t('walletFlow.amount'), unit: 'USDT' })}
      <label class="hz-field"><span class="hz-label">${t('walletReceive.sender')}</span><input class="hz-input" name="counterparty" maxlength="120"></label>
      <label class="hz-field"><span class="hz-label">${t('walletFlow.note')}</span><input class="hz-input" name="note" maxlength="280"></label>
      <div style="display:flex;flex-direction:column;gap:8px">
        <button class="hz-btn hz-btn--secondary" type="button" data-wallet-copy="request">${icon('link')}${t('walletReceive.copyRequest')}</button>
        <p class="small hz-muted" tabindex="-1" data-wallet-request hidden style="overflow-wrap:anywhere;margin:0"></p>
      </div>
      ${paymentFooter(wallet, t('walletReceive.action'), { approval: false, iconName: 'arrow-down-left' })}
    </form>`;
  },
  preview(_wallet, values) { return { unit: values.token, button: t('walletReceive.action') }; },
  mount(root, form) {
    const request = form.querySelector('[data-wallet-request]');
    function update() {
      const { token, network, from } = formValues(form);
      form.querySelector('[data-wallet-receive-address]').textContent = testAddress(network);
      form.querySelector('[data-wallet-chain-text]').textContent = t('walletReceive.chainWarningBody', { coin: token, network });
      form.querySelector('[data-wallet-copy-label]').textContent = t('action.copy');
      for (const block of form.querySelectorAll('[data-wallet-chain]')) {
        block.hidden = from !== 'chain';
        if (block.classList.contains('hz-qr')) block.style.display = from === 'chain' ? 'grid' : 'none';
      }
      for (const block of form.querySelectorAll('[data-wallet-person]')) block.hidden = from !== 'person';
      request.hidden = true;
    }
    const offs = [
      on(root, 'input', '[data-wallet-form] input', update),
      on(root, 'click', '[data-wallet-copy]', async (_event, button) => {
        const { token, network, amount } = formValues(form);
        const address = testAddress(network);
        let value = address;
        if (button.dataset.walletCopy === 'request') {
          const quote = quoteShown(walletState(), { kind: 'receive', token, amount });
          if (!quote) {
            form.elements.amount.setCustomValidity(t('wallet.error.amount'));
            form.elements.amount.reportValidity();
            form.elements.amount.setCustomValidity('');
            return;
          }
          value = t('walletReceive.request', { amount: formatToken(quote.amount, token), network, address });
        }
        try { await navigator.clipboard.writeText(value); toast(t('walletReceive.copyDone')); }
        catch {
          request.textContent = value;
          request.hidden = false;
          request.focus();
          toast(t('walletReceive.copyError'), { kind: 'danger' });
        }
      }),
    ];
    update();
    return () => offs.forEach(off => off());
  },
});
