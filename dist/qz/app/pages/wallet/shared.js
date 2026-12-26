import { formatDateTime, formatMoney, formatToken, register, t } from '../../../shared/i18n.js';
import { amount, emptyState, formValues, html, icon, on, raw, sandboxNotice, scope, segmented, setFieldError, status, toast } from '../../ui.js';
import { flowTop } from '../../layout.js';
import { commitErrorMessage, store } from '../../store.js';
import { agentName, homeCurrency } from '../../money.js';
import { NETWORKS, TOKENS, quoteWalletPayment, recordWalletPayment, usableWallet, walletAvailable, walletBlockReason } from '../../../lib/sandbox-wallet.js';
import strings from './flows.i18n.js';

register(strings);

export const walletHref = '/app/wallet';
export const identityHref = `${walletHref}/identity`;
export const paymentHref = id => `${walletHref}/payment/${encodeURIComponent(id)}`;
export const tokenOptions = TOKENS.map(value => ({ value, label: value }));
export const networkOptions = NETWORKS.map(value => ({ value, label: value }));
export const walletState = () => store.qz?.wallet;

export function requiresWallet(wallet) {
  const reason = walletBlockReason(wallet);
  if (!reason) return '';
  const unavailable = reason === 'unavailable';
  return emptyState({
    title: t(unavailable ? 'walletFlow.unavailableTitle' : 'walletFlow.identityTitle'),
    text: t(unavailable ? 'walletFlow.unavailableBody' : 'walletFlow.identityBody'),
    actionLabel: t(unavailable ? 'nav.home' : 'walletFlow.verify'),
    href: unavailable ? '/app/home' : identityHref,
    iconName: 'wallet',
  });
}

export const noHoldings = () => emptyState({
  title: t('walletFlow.noFunds'), text: t('walletFlow.noFundsBody'),
  actionLabel: t('walletFlow.add'), href: `${walletHref}/add`, iconName: 'wallet',
});

export const paymentLabel = payment => t(`wallet.kind.${payment.kind}`, { agent: agentName() });
export const paymentAmount = payment => ['send', 'cashout', 'agentTopUp'].includes(payment.kind) ? -payment.amount : payment.amount;
export const paymentAmountText = payment => amount(paymentAmount(payment), payment.token, { token: true });
export const paymentIcon = payment => ({ add: 'credit-card', send: 'send', receive: 'arrow-down-left', cashout: 'landmark', agentTopUp: 'arrow-left-right', agentTakeBack: 'arrow-left-right' })[payment.kind] || 'wallet';
export const paymentStatusKey = payment => `walletFlow.status.${['done', 'held', 'cancelled', 'pending'].includes(payment.status) ? payment.status : 'unknown'}`;
export const paymentStatus = payment => status(payment.status === 'done' ? 'ok' : ['held', 'pending'].includes(payment.status) ? 'pending' : 'neutral', t(paymentStatusKey(payment)), payment.status === 'held' ? 'hourglass' : undefined);
export const agentPayment = payment => ['agentTopUp', 'agentTakeBack'].includes(payment.kind);

/** Wallet rows and receipts, as in the design, say what the money was for first, then how it moved. */
export function paymentText(payment) {
  const agent = agentName();
  const name = payment.counterparty;
  const fallback = payment.network;
  switch (payment.kind) {
    case 'receive': return { what: name ? t('walletFlow.row.from', { name }) : paymentLabel(payment), sub: payment.note || fallback };
    case 'send': return payment.note
      ? { what: payment.note, sub: name ? t('walletFlow.row.to', { name }) : fallback }
      : { what: name ? t('walletFlow.row.to', { name }) : paymentLabel(payment), sub: fallback };
    case 'add': return { what: t(payment.method === 'bank' ? 'walletFlow.row.addBank' : 'walletFlow.row.addCard'), sub: payment.note || fallback };
    case 'cashout': return { what: t('walletFlow.row.cashOut'), sub: payment.note || fallback };
    case 'agentTopUp': return { what: t('walletFlow.row.toAgent', { agent }), sub: payment.note || fallback };
    case 'agentTakeBack': return { what: t('walletFlow.row.fromAgent', { agent }), sub: payment.note || fallback };
    default: return { what: name || paymentLabel(payment), sub: payment.note || fallback };
  }
}

export function linkScope(link) {
  if (link.kind === 'group') return { chip: scope('shared', link.name), text: link.name };
  if (link.kind === 'agent') return { chip: scope('agent', agentName()), text: agentName() };
  return { chip: scope('private', t('scope.private')), text: t('scope.private') };
}

export function preferredFiat(wallet, tokens = TOKENS) {
  const allowed = Object.keys(wallet.rates[tokens[0]] || {}).filter(currency => /^[A-Z]{3}$/.test(currency) && tokens.every(token => wallet.rates[token][currency] > 0));
  return { allowed, preferred: [homeCurrency(), 'CNY', 'USD'].find(currency => allowed.includes(currency)) || allowed[0] || 'USD' };
}

export function paymentRail(wallet, holding) {
  return html`<span class="small hz-muted" data-wallet-summary>${holding ? t('walletFlow.available', { amount: formatToken(walletAvailable(wallet, holding.id), holding.token) }) : ''}</span>`;
}

export function holdingsField(holdings, wallet) {
  return html`<label class="hz-field"><span class="hz-label">${t('walletFlow.holding')}</span><select class="hz-select" name="holdingId" required>
    ${holdings.map(holding => html`<option value="${holding.id}">${formatToken(walletAvailable(wallet, holding.id), holding.token)} · ${holding.network}</option>`)}
  </select></label>`;
}

export function tokenField(defaultToken = 'USDT') {
  const title = t('walletFlow.coin');
  return html`<div class="hz-field" style="gap:10px"><span class="hz-label">${title}</span>${segmented('token', defaultToken, tokenOptions, { block: true, label: title })}</div>`;
}

export function networkField(defaultNetwork = 'Polygon') {
  const title = t('walletFlow.network');
  return html`<div class="hz-field" style="gap:10px"><span class="hz-label">${title}</span>${segmented('network', defaultNetwork, networkOptions, { block: true, label: title })}</div>`;
}

export function fiatField(wallet, tokens) {
  const { allowed, preferred } = preferredFiat(wallet, tokens);
  return html`<label class="hz-field"><span class="hz-label">${t('walletFlow.currency')}</span><select class="hz-select" name="fiatCurrency" required>
    ${allowed.map(currency => html`<option value="${currency}" ${currency === preferred ? raw('selected') : ''}>${currency}</option>`)}
  </select></label>`;
}

export function amountCard({ title, unit, initial = '', quick = [], fiat = false, extra = '' }) {
  return html`<div class="hz-card" style="display:flex;flex-direction:column;align-items:center;gap:8px;padding:24px">
    <label class="hz-field" style="width:100%;text-align:center;align-items:center"><span class="small hz-muted">${title}</span>
      <span class="hz-amountfield" style="flex-wrap:nowrap;width:100%"><input name="amount" class="hz-amountfield__value" type="text" inputmode="decimal" autocomplete="off" required value="${initial}" placeholder="0" style="width:min(5.5ch,62%);min-width:0;border:0;padding:0;background:transparent;border-radius:var(--radius-xs);text-align:right;font-size:clamp(40px,11vw,64px);line-height:1.1"><span class="hz-amountfield__cur" data-wallet-unit>${unit}</span></span>
    </label>
    ${extra}
    ${quick.length ? html`<div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center">${quick.map(value => html`<button class="hz-chip${Number(initial) === value ? ' is-active' : ''}" type="button" data-quick-amount="${value}" aria-pressed="${Number(initial) === value}" style="min-height:44px">${fiat ? formatMoney(value, unit, { decimals: 0 }) : formatToken(value, unit)}</button>`)}</div>` : ''}
  </div>`;
}

export function choice({ name, value, iconName, title, text, checked = false }) {
  return html`<label class="hz-choice hz-choice--compact${checked ? ' is-selected' : ''}">
    <span class="hz-choice__icon">${icon(iconName)}</span><span class="hz-choice__body"><span class="hz-choice__title">${title}</span><span class="hz-choice__text">${text}</span></span>
    <span class="hz-choice__mark" aria-hidden="true"></span><input class="hz-visually-hidden" type="radio" name="${name}" value="${value}" ${checked ? raw('checked') : ''}>
  </label>`;
}

export function quotePanel(labels) {
  return html`<div class="hz-card hz-card--sunken" style="padding:16px 18px;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,auto);gap:8px 16px;font:400 15px/22px var(--font-sans)">
    ${labels.map(([name, key]) => html`<span class="hz-muted">${t(key)}</span><strong style="text-align:right" data-wallet-quote="${name}">—</strong>`)}
  </div>`;
}

export const fiatQuoteRows = [['rate', 'walletFlow.rate'], ['fee', 'walletFlow.fee'], ['gets', 'walletFlow.get'], ['arrives', 'walletFlow.arrives']];

export function quoteShown(wallet, input) {
  try { return quoteWalletPayment(wallet, input); } catch { return null; }
}

export function fiatPreview(quote, token, displayToken = false) {
  if (!quote) return { arrives: t('walletFlow.immediate') };
  const { amount: tokenAmount, fee, feeCurrency, fiatAmount, fiatCurrency, rate } = quote;
  return {
    rate: t('walletFlow.rateValue', { unit: formatToken(1, token), value: formatMoney(rate, fiatCurrency, { decimals: rate < 10 ? 3 : undefined }) }),
    fee: feeCurrency === token ? formatToken(fee, token) : formatMoney(fee, feeCurrency),
    gets: displayToken ? formatToken(tokenAmount, token) : formatMoney(fiatAmount, fiatCurrency),
    arrives: t('walletFlow.immediate'),
  };
}

export function paymentFooter(wallet, title, { approval = true, iconName = 'fingerprint' } = {}) {
  return html`${approval && wallet.safety.passkeyEveryPayment ? html`<label class="hz-field" style="display:flex;flex-direction:row;align-items:center;gap:10px;min-height:44px"><input class="hz-check" type="checkbox" name="approved" required><span>${t('walletFlow.approve')}</span></label>` : ''}
    <p class="hz-error" role="alert" data-wallet-error hidden style="margin:0"></p>
    <button class="hz-btn hz-btn--primary hz-btn--xl hz-btn--block" type="submit">${icon(iconName)}<span data-wallet-submit>${title}</span></button>`;
}

export function flowBody(title, content, { width = 560, end = '' } = {}) {
  return html`${flowTop({ title, closeHref: walletHref, end })}<main class="hz-flow__body"><div class="hz-flow__col" style="max-width:${width}px;gap:22px">
    <h1 class="hz-visually-hidden">${title}</h1>${sandboxNotice()}${content}
  </div></main>`;
}

function successCard(payment, again) {
  const held = payment.status === 'held';
  return html`<div class="hz-card hz-pop-in" style="display:flex;flex-direction:column;align-items:center;gap:14px;padding:28px;text-align:center" role="status" tabindex="-1" data-wallet-success>
    <span class="hz-cat hz-cat--lg${held ? '' : ' hz-cat--in'}">${icon(held ? 'hourglass' : 'circle-check')}</span>
    <h2 class="title-sm">${t(held ? 'walletFlow.heldDone' : 'walletFlow.done')}</h2>
    <p class="hz-muted">${held ? t('walletFlow.heldDetails', { date: formatDateTime(payment.availableAt) }) : payment.kind === 'cashout'
      ? t('walletFlow.savedFiatDetails', { amount: formatMoney(payment.fiatAmount, payment.fiatCurrency) })
      : t('walletFlow.savedDetails', { amount: formatToken(payment.amount, payment.token) })}</p>
    <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center"><a class="hz-btn hz-btn--primary" href="${paymentHref(payment.id)}">${t('walletFlow.record')}</a>
      <a class="hz-btn hz-btn--secondary" href="${walletHref}">${t('walletFlow.back')}</a>
      ${again ? html`<button class="hz-btn hz-btn--ghost" type="button" data-wallet-again>${t(again)}</button>` : ''}</div>
  </div>`;
}

const errorFields = { amount: 'amount', balance: 'amount', dailyLimit: 'amount', monthlyLimit: 'amount', holding: 'holdingId', approve: 'approved', address: 'address', addressNetwork: 'address' };

export function paymentPage({ titleKey, kind, renderForm, preview, transform = values => values, mount = () => {}, width, again, end }) {
  return {
    live: false,
    title: () => t(titleKey),
    load: () => ({ payment: null }),
    render(_ctx, data) {
      const wallet = walletState();
      const content = data.payment ? successCard(data.payment, again) : requiresWallet(wallet) || renderForm(wallet);
      return flowBody(t(titleKey), content, { width, end: !data.payment && usableWallet(wallet) && end ? end(wallet) : '' });
    },
    mount(root, ctx, data) {
      if (data.payment) {
        return on(root, 'click', '[data-wallet-again]', () => { data.payment = null; ctx.rerender(); });
      }
      let alive = true;
      let saving = false;
      const form = root.querySelector('[data-wallet-form]');
      if (!form) return;
      const error = form.querySelector('[data-wallet-error]');
      const button = form.querySelector('[type="submit"]');
      const submit = form.querySelector('[data-wallet-submit]');

      function draw() {
        const values = formValues(form);
        const current = walletState();
        const result = preview?.(current, values) || {};
        const unit = form.querySelector('[data-wallet-unit]');
        if (unit && result.unit) unit.textContent = result.unit;
        const summary = root.querySelector('[data-wallet-summary]');
        if (summary && result.summary !== undefined) summary.textContent = result.summary;
        if (result.button && !saving) submit.textContent = result.button;
        for (const item of form.querySelectorAll('[data-wallet-quote]')) item.textContent = result.quote?.[item.dataset.walletQuote] ?? '—';
        for (const chip of form.querySelectorAll('[data-quick-amount]')) {
          const value = Number(chip.dataset.quickAmount);
          const active = value === Number(values.amount);
          chip.classList.toggle('is-active', active);
          chip.setAttribute('aria-pressed', String(active));
          if (result.unit) chip.textContent = result.fiat ? formatMoney(value, result.unit, { decimals: 0 }) : formatToken(value, result.unit);
        }
        for (const choiceInput of form.querySelectorAll('.hz-choice input[type="radio"]')) choiceInput.closest('.hz-choice').classList.toggle('is-selected', choiceInput.checked);
      }

      const cleanup = mount(root, form, draw);
      const offs = [
        on(root, 'input', '[data-wallet-form] input', (_event, field) => {
          if (field.name) setFieldError(form, field.name, '');
          error.hidden = true;
          draw();
        }),
        on(root, 'change', '[data-wallet-form] select', draw),
        on(root, 'click', '[data-quick-amount]', (_event, chip) => {
          form.elements.amount.value = chip.dataset.quickAmount;
          setFieldError(form, 'amount', '');
          error.hidden = true;
          draw();
        }),
        on(root, 'submit', '[data-wallet-form]', async (event) => {
          event.preventDefault();
          if (saving) return;
          const fields = formValues(form);
          for (const field of Object.keys(fields)) setFieldError(form, field, '');
          const values = transform(fields, walletState());
          saving = true;
          button.disabled = true;
          submit.textContent = t('walletFlow.saving');
          error.hidden = true;

          let payment;
          const result = await store.commit(draft => { payment = recordWalletPayment(draft, { ...values, kind }); });
          if (!alive) return;
          if (result.ok) {
            data.payment = payment;
            ctx.rerender();
            root.querySelector('[data-wallet-success]')?.focus();
            toast(t(payment.status === 'held' ? 'walletFlow.heldDone' : 'walletFlow.done'));
          } else {
            saving = false;
            button.disabled = false;
            submit.textContent = t(titleKey);
            draw();
            const field = errorFields[result.error?.code];
            const message = commitErrorMessage(result.error);
            if (field && form.elements.namedItem(field)) {
              setFieldError(form, field, message);
              form.querySelector(`[name="${field}"]`)?.focus();
            } else {
              error.textContent = message;
              error.hidden = false;
            }
          }
        }),
      ];
      draw();
      return () => { alive = false; cleanup?.(); offs.forEach(off => off()); };
    },
  };
}
