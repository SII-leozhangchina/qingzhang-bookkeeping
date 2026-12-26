// Wallet.dc.html and M-Wallet.dc.html — private balances, live activity and controls.
import { FEATURES } from '../../../shared/features.js';
import { formatDate, formatMoney, formatNumber, formatTime, formatToken, intlLocale, register, t } from '../../../shared/i18n.js';
import { amount, emptyState, formValues, html, icon, on, openDialog, pageHead, sandboxNotice, scope, segmented, setFieldError, toast, toggle } from '../../ui.js';
import { commitErrorMessage, store } from '../../store.js';
import { communities } from '../../api-communities.js';
import { agentName, homeCurrency, today, transactions } from '../../money.js';
import { paymentLink, saveWalletSafety, usableWallet } from '../../../lib/sandbox-wallet.js';
import { agentSpending } from '../../../lib/agent-rules.js';
import { agentPayment, identityHref, linkScope, paymentAmount, paymentHref, paymentIcon, paymentStatus, paymentText, requiresWallet, walletHref, walletState } from './shared.js';
import strings from './wallet.i18n.js';

register(strings);

const displayBalances = holdings => holdings.reduce((sum, holding) => sum + Math.round(holding.amount * 100), 0) / 100;
const walletLink = (route, key, symbol, variant = 'secondary') => html`<a class="hz-btn hz-btn--${variant}" href="${walletHref}/${route}">${icon(symbol)}${t(key)}</a>`;
const field = (key, value) => html`<span style="display:flex;justify-content:space-between;gap:12px;font:400 15px/22px var(--font-sans)"><span class="hz-muted">${t(key)}</span><strong style="text-align:end">${value}</strong></span>`;

function tokenPill(holding) {
  return html`<span class="hz-token"><span class="hz-token__dot" aria-hidden="true">${holding.token === 'USDC' ? 'C' : 'T'}</span><span class="qz-amount" data-amount>${formatToken(holding.amount, holding.token)}</span></span>`;
}

function walletCard({ variant, symbol, title, side, balance, alt, tokens, href }) {
  const className = `hz-wallet${variant ? ` hz-wallet--${variant}` : ''}`;
  const body = html`<span class="hz-wallet__top" style="flex-wrap:wrap;gap:6px"><span class="hz-wallet__label" style="overflow-wrap:anywhere">${icon(symbol)}${title}</span><span class="hz-wallet__muted">${side}</span></span>
    <span><span class="hz-wallet__balance qz-amount" data-amount style="display:block;font-size:clamp(32px,8vw,44px);overflow-wrap:anywhere">${balance}</span><span class="hz-wallet__muted" data-amount>${alt}</span></span>
    ${tokens?.length ? html`<span class="hz-wallet__tokens">${tokens.map(tokenPill)}</span>` : html`<span class="hz-wallet__tokens" aria-hidden="true" style="min-height:32px"></span>`}`;
  return href ? html`<a class="${className}" href="${href}">${body}</a>` : html`<section class="${className}" aria-label="${title}">${body}</section>`;
}

function treasuryRule(treasury, currency) {
  const limit = Number(treasury.settings?.rules?.anyOneUpTo);
  return Number.isFinite(limit) && limit >= 0 ? t('walletHome.treasuryRule', { amount: formatMoney(limit, currency) }) : '';
}

function cards(wallet, treasury, units, recent) {
  const home = homeCurrency();
  const dollar = displayBalances(wallet.holdings);
  const rates = wallet.holdings.map(holding => wallet.rates[holding.token]?.[home]);
  const canValue = rates.every(rate => Number.isFinite(rate) && rate > 0);
  const local = canValue ? wallet.holdings.reduce((sum, holding, index) => sum + holding.amount * rates[index], 0) : null;
  const usdBalance = formatMoney(dollar, 'USD');
  const localBalance = local === null ? '' : formatMoney(local, home);
  const networks = [...new Set(wallet.holdings.map(holding => holding.network))];
  const agent = store.qz.agent;
  const showLocal = units === 'local' && local !== null;
  const summary = treasury?.summary;
  return html`<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:16px">
    ${walletCard({ symbol: 'wallet', title: t('walletHome.mine'), side: networks.length ? new Intl.ListFormat(intlLocale()).format(networks) : t('walletHome.noHoldings'),
      balance: showLocal ? localBalance : usdBalance, alt: home === 'USD' ? '' : showLocal ? usdBalance : localBalance ? t('walletHome.approximate', { amount: localBalance }) : '',
      tokens: wallet.holdings, href: recent ? paymentHref(recent.id) : '' })}
    ${FEATURES.agent ? walletCard({ variant: 'agent', symbol: 'compass', title: t('walletHome.agent', { agent: agentName() }), side: t('walletHome.agentBalance'),
      balance: formatMoney(agent.wallet.balance, 'USD'), alt: t('walletHome.agentUsed', { used: formatMoney(agentSpending(agent, today()).day, agent.limits.currency), limit: formatMoney(agent.limits.perDay, agent.limits.currency) }),
      tokens: [{ token: agent.wallet.token, amount: agent.wallet.balance }], href: '/app/agent/wallet' }) : ''}
    ${summary ? walletCard({ variant: 'community', symbol: 'heart-handshake', title: t('walletHome.community', { name: treasury.name }), side: t('walletHome.treasurer'),
      balance: formatMoney(summary.treasury, summary.currency), alt: treasuryRule(treasury, summary.currency), href: `/app/community/${encodeURIComponent(treasury.id)}` }) : ''}
  </div>`;
}

function activityRow(payment, local, wallet, rows, day) {
  const incoming = paymentAmount(payment) > 0;
  const created = new Date(payment.createdAt);
  const sameDay = Number.isFinite(created.getTime()) && localDay(created) === day;
  const when = sameDay ? formatTime(created.toTimeString()) : formatDate(payment.createdAt, 'short');
  const converted = payment.fiatCurrency === homeCurrency() ? payment.fiatAmount : payment.amount * wallet.rates[payment.token]?.[homeCurrency()];
  const signed = local && Number.isFinite(converted)
    ? amount(incoming ? converted : -converted, homeCurrency()) : amount(paymentAmount(payment), payment.token, { token: true });
  const { what, sub } = paymentText(payment);
  const { chip, text } = linkScope(paymentLink(payment, rows));
  const cat = agentPayment(payment) ? ' hz-cat--agent' : incoming ? ' hz-cat--in' : '';
  return html`<a class="hz-rows__row" role="row" href="${paymentHref(payment.id)}" style="color:inherit;text-decoration:none">
    <span role="cell" class="hz-muted hz-hide-phone">${when}</span>
    <span role="cell" class="hz-rows__cell" style="display:flex;align-items:center;gap:10px"><span class="hz-cat hz-cat--sm${cat}">${icon(paymentIcon(payment))}</span><span style="display:flex;flex-direction:column;min-width:0"><span style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${what}</span><span class="small hz-muted" style="overflow-wrap:anywhere">${sub}</span>${payment.status !== 'done' ? html`<span style="margin-top:4px">${paymentStatus(payment)}</span>` : ''}<span class="small hz-muted hz-only-phone">${t('walletHome.whenLink', { when, link: text })}</span></span></span>
    <span role="cell" class="hz-hide-phone">${chip}</span>
    <span role="cell" class="is-num">${signed}</span>
  </a>`;
}

const localDay = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

function activity(wallet, payments, units) {
  const options = [{ value: 'token', label: t('walletHome.tokens') }, { value: 'local', label: t('walletHome.local', { currency: homeCurrency() }) }];
  const activityTitle = t('walletHome.activity');
  const rows = transactions();
  const day = today();
  return html`<section style="display:flex;flex-direction:column;gap:12px;min-width:0" aria-labelledby="wallet-activity-title">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap"><h2 class="title-sm" id="wallet-activity-title">${activityTitle}</h2>${segmented('walletUnits', units, options, { label: t('walletHome.units') })}</div>
    ${payments.length ? html`<div class="hz-rows" role="table" aria-label="${activityTitle}" style="--cols:76px minmax(0,2fr) minmax(0,1fr) 140px;--cols-phone:minmax(0,1fr) auto">
      <div class="hz-rows__head" role="row"><span role="columnheader" class="hz-hide-phone">${t('walletHome.when')}</span><span role="columnheader">${t('walletHome.what')}</span><span role="columnheader" class="hz-hide-phone">${t('walletHome.linked')}</span><span role="columnheader" class="is-num">${t('walletFlow.amount')}</span></div>
      ${payments.map(payment => activityRow(payment, units === 'local', wallet, rows, day))}
    </div>` : emptyState({ title: t('walletHome.empty'), text: t('walletHome.emptyBody'), actionLabel: t('walletFlow.add'), href: `${walletHref}/add`, iconName: 'receipt-text' })}
  </section>`;
}

function safety(wallet) {
  const safety = wallet.safety;
  return html`<div style="display:flex;flex-direction:column;gap:16px;min-width:0">
    <section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="wallet-safety-h">
      <div style="display:flex;justify-content:space-between;align-items:center"><h2 class="heading" id="wallet-safety-h">${t('walletHome.safety')}</h2><button type="button" class="hz-textbtn" style="min-height:44px" data-wallet-safety>${t('walletHome.change')}</button></div>
      ${field('walletHome.sendLimit', t('walletHome.perDay', { amount: formatMoney(safety.dailyLimit, 'USD', { decimals: Number.isInteger(safety.dailyLimit) ? 0 : 2 }) }))}
      ${field('walletHome.trusted', formatNumber(wallet.addresses.filter(address => address.trusted).length))}
      ${field('walletHome.hold', t(safety.holdNewAddresses ? 'walletHome.holdPeriod' : 'walletHome.off'))}
      ${field('walletHome.approval', t(safety.passkeyEveryPayment ? 'walletHome.passkey' : 'walletHome.off'))}
    </section>
    <section class="hz-card hz-card--tint" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="wallet-held-h">
      <h2 class="heading" id="wallet-held-h">${t('walletHome.heldTitle')}</h2>
      <p class="small" style="margin:0">${t('walletHome.heldBody')}</p>
      <span style="display:flex;gap:0 16px;flex-wrap:wrap"><a style="min-height:44px" class="hz-textbtn" href="${walletHref}/cash-out">${t('walletHome.cashOut')}</a><a style="min-height:44px" class="hz-textbtn" href="/legal">${t('walletHome.terms')}</a>
        ${FEATURES.identityCheck ? html`<a style="min-height:44px" class="hz-textbtn" href="${identityHref}">${t('walletHome.viewIdentity')}</a>` : ''}</span>
    </section>
  </div>`;
}

function safetyDialog() {
  const settings = walletState().safety;
  let saving = false;
  openDialog({
    title: t('walletHome.safety'), locked: () => saving,
    content: html`<form id="qz-wallet-safety-form" class="qz-form" style="display:flex;flex-direction:column;gap:10px">
      <label class="hz-field"><span class="hz-label">${t('walletHome.sendLimit')}</span><input class="hz-input" name="dailyLimit" type="text" inputmode="decimal" value="${settings.dailyLimit}" required><span class="hz-hint">${t('walletHome.limitHelp')}</span></label>
      ${toggle('holdNewAddresses', settings.holdNewAddresses, t('walletHome.hold'), t('walletHome.holdHelp'), { first: true })}
      ${toggle('passkeyEveryPayment', settings.passkeyEveryPayment, t('walletHome.approval'), t('walletHome.approvalHelp'))}
      <p class="hz-error" role="alert" data-safety-error hidden style="margin:0"></p>
    </form>`,
    foot: html`<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn hz-btn--primary" type="submit" form="qz-wallet-safety-form">${t('action.save')}</button>`,
    onMount(dialog, close) {
      const form = dialog.querySelector('form');
      const submit = dialog.querySelector('[type="submit"]');
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (saving) return;
        saving = true;
        submit.disabled = true;
        const error = form.querySelector('[data-safety-error]');
        error.hidden = true;
        setFieldError(form, 'dailyLimit', '');
        const fields = formValues(form);
        const result = await store.commit(draft => saveWalletSafety(draft, fields));
        saving = false;
        if (result.ok) { close(); toast(t('walletHome.safetySaved')); }
        else {
          submit.disabled = false;
          const message = commitErrorMessage(result.error);
          if (result.error?.code === 'amount') setFieldError(form, 'dailyLimit', message);
          else { error.textContent = message; error.hidden = false; }
        }
      });
    },
  });
}

export default {
  title: () => t('nav.wallet'),
  load: () => ({ units: 'token', treasury: null, loadingTreasury: false }),
  render(_ctx, data) {
    const wallet = walletState();
    const actions = usableWallet(wallet) ? html`${walletLink('receive', 'walletHome.receive', 'arrow-down-left')}${walletLink('send', 'walletHome.send', 'send')}${walletLink('add', 'walletFlow.add', 'plus', 'primary')}` : '';
    const head = pageHead({ title: t('nav.wallet'), subtitle: t('walletHome.subtitle'), actions });
    if (!usableWallet(wallet)) return html`${head}${sandboxNotice()}${requiresWallet(wallet)}`;
    const payments = [...wallet.payments].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return html`${head}${sandboxNotice()}${cards(wallet, data.treasury, data.units, payments[0])}<div class="hz-pair">${activity(wallet, payments, data.units)}${safety(wallet)}</div>`;
  },
  mount(root, ctx, data) {
    const organizations = store.remote.orgs.data?.organizations || [];
    if (!data.loadingTreasury && organizations.length && usableWallet(walletState())) {
      data.loadingTreasury = true;
      Promise.allSettled(organizations.map(org => communities.detail(org.id))).then(results => {
        data.treasury = results.find(result => result.status === 'fulfilled' && result.value?.myRole === 'treasurer')?.value;
        if (data.treasury) ctx.rerender();
      });
    }
    const offs = [
      on(root, 'change', '[name="walletUnits"]', (_event, input) => { data.units = input.value; ctx.rerender(); }),
      on(root, 'click', '[data-wallet-safety]', safetyDialog),
    ];
    return () => offs.forEach(off => off());
  },
};
