// AddMoney.dc.html — quoted simulated funding, never collects card or bank details.
import { formatMoney, formatPercent, register, t } from '../../../shared/i18n.js';
import { html } from '../../ui.js';
import { amountCard, choice, fiatField, fiatPreview, fiatQuoteRows, networkField, paymentFooter, paymentPage, preferredFiat, quotePanel, quoteShown, tokenField, walletHref } from './shared.js';
import strings from './add-money.i18n.js';

register(strings);

export default paymentPage({
  titleKey: 'walletAdd.title', kind: 'add',
  renderForm(wallet) {
    const { preferred } = preferredFiat(wallet);
    return html`<form data-wallet-form style="display:flex;flex-direction:column;gap:22px">
      ${amountCard({ title: t('walletAdd.youPay'), unit: preferred, quick: [500, 1000, 2000, 5000], fiat: true })}
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:12px">${tokenField()}${fiatField(wallet)}</div>
      ${networkField()}
      <div class="hz-field" style="gap:10px"><span class="hz-label" id="wallet-add-method">${t('walletAdd.method')}</span>
        <div style="display:flex;flex-direction:column;gap:8px" role="radiogroup" aria-labelledby="wallet-add-method">
          ${choice({ name: 'method', value: 'card', iconName: 'credit-card', title: t('walletAdd.card'), text: t('walletAdd.cardDesc', { fee: formatPercent(0.012, { decimals: 1 }) }), checked: true })}
          ${choice({ name: 'method', value: 'bank', iconName: 'landmark', title: t('walletAdd.bank'), text: t('walletAdd.bankDesc', { fee: formatPercent(0.004, { decimals: 1 }) }) })}
        </div>
      </div>
      ${quotePanel(fiatQuoteRows)}
      <p class="small hz-muted" style="margin:0">${t('walletAdd.receivePrompt')} <a href="${walletHref}/receive">${t('walletAdd.receiveLink')}</a></p>
      ${paymentFooter(wallet, t('walletAdd.title'))}
    </form>`;
  },
  preview(wallet, values) {
    const quote = quoteShown(wallet, { ...values, kind: 'add' });
    return { unit: values.fiatCurrency, fiat: true, quote: fiatPreview(quote, values.token, true),
      button: quote ? t('walletAdd.approve', { amount: formatMoney(quote.fiatAmount, quote.fiatCurrency) }) : t('walletAdd.title') };
  },
});
