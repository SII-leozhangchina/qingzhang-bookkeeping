// CashOut.dc.html — works against available sandbox holdings and a mock destination.
import { formatMoney, formatToken, register, t } from '../../../shared/i18n.js';
import { formValues, html, icon, on, setFieldError } from '../../ui.js';
import { CASH_OUT_LIMIT, CASH_OUT_MINIMUM, walletAvailable } from '../../../lib/sandbox-wallet.js';
import { amountCard, fiatField, fiatPreview, fiatQuoteRows, holdingsField, noHoldings, paymentFooter, paymentPage, paymentRail, quotePanel, quoteShown, walletState } from './shared.js';
import strings from './cash-out.i18n.js';

register(strings);

const funded = wallet => wallet.holdings.filter(holding => walletAvailable(wallet, holding.id) >= CASH_OUT_MINIMUM);

export default paymentPage({
  titleKey: 'walletCash.title', kind: 'cashout',
  end: wallet => paymentRail(wallet, funded(wallet)[0]),
  renderForm(wallet) {
    const holdings = funded(wallet);
    if (!holdings.length) return noHoldings();
    const { token, id } = holdings[0];
    return html`<form data-wallet-form style="display:flex;flex-direction:column;gap:20px">
      ${holdingsField(holdings, wallet)}
      ${amountCard({ title: t('walletCash.amount'), unit: token, initial: CASH_OUT_MINIMUM, extra: html`
        <label class="hz-field" style="width:min(360px,100%);text-align:center"><span class="hz-visually-hidden">${t('walletCash.range')}</span><input class="hz-range" type="range" min="${CASH_OUT_MINIMUM}" max="${walletAvailable(wallet, id)}" step="0.01" value="${CASH_OUT_MINIMUM}" data-wallet-range style="--fill:0%;height:44px"></label>
        <span class="small hz-muted" data-wallet-cash-range></span>` })}
      <div class="hz-field" style="gap:10px"><span class="hz-label">${t('walletCash.to')}</span>
        <div class="hz-choice hz-choice--compact is-selected"><span class="hz-choice__icon">${icon('landmark')}</span><span class="hz-choice__body"><span class="hz-choice__title">${t('walletFlow.bank')}</span><span class="hz-choice__text">${t('walletFlow.bankNote')}</span></span><span class="hz-choice__mark" aria-hidden="true"></span></div>
      </div>
      ${fiatField(wallet, [...new Set(holdings.map(holding => holding.token))])}
      ${quotePanel(fiatQuoteRows)}
      ${paymentFooter(wallet, t('walletCash.title'))}
      <p class="small hz-muted" style="margin:0">${t('walletCash.monthly', { limit: formatMoney(CASH_OUT_LIMIT, 'USD', { decimals: 0 }) })}</p>
    </form>`;
  },
  preview(wallet, values) {
    const holding = wallet.holdings.find(row => row.id === values.holdingId);
    if (!holding) return {};
    const { token } = holding;
    const quote = quoteShown(wallet, { ...values, kind: 'cashout', token });
    return { unit: token, quote: fiatPreview(quote, token),
      summary: t('walletFlow.available', { amount: formatToken(walletAvailable(wallet, holding.id), token) }),
      button: quote ? t('walletCash.action', { amount: formatToken(quote.amount, token) }) : t('walletCash.title') };
  },
  mount(root, form, draw) {
    const slider = form.querySelector('[data-wallet-range]');
    function sliderBounds() {
      const wallet = walletState();
      const holding = wallet.holdings.find(row => row.id === formValues(form).holdingId);
      if (!holding) return;
      const max = Math.min(CASH_OUT_LIMIT, walletAvailable(wallet, holding.id));
      slider.max = max;
      slider.value = Math.min(max, Math.max(CASH_OUT_MINIMUM, Number(form.elements.amount.value) || CASH_OUT_MINIMUM));
      slider.style.setProperty('--fill', `${max === CASH_OUT_MINIMUM ? 0 : (Number(slider.value) - CASH_OUT_MINIMUM) / (max - CASH_OUT_MINIMUM) * 100}%`);
      form.querySelector('[data-wallet-cash-range]').textContent = t('walletCash.minMax', { min: formatToken(CASH_OUT_MINIMUM, holding.token), max: formatToken(max, holding.token) });
    }
    const offs = [
      on(root, 'input', '[data-wallet-range]', () => {
        form.elements.amount.value = slider.value;
        setFieldError(form, 'amount', '');
        draw();
        sliderBounds();
      }),
      on(root, 'input', '[name="amount"]', sliderBounds),
      on(root, 'change', '[name="holdingId"]', sliderBounds),
    ];
    sliderBounds();
    return () => offs.forEach(off => off());
  },
});
