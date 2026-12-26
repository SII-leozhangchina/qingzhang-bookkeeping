// My money › Accounts — design: canvas/Accounts.dc.html.
// Account rules are the classic ones (hz-ui/app/ledger-actions.js and the
// account editor commit in actions-legacy.js): same validation, archive =
// `hidden` flag, delete only when no entry references the account.

import { t, register, formatDate, formatToken, formatMoney, formatPercent } from '../../../shared/i18n.js';
import { FEATURES } from '../../../shared/features.js';
import { html, raw, icon, emptyState, status, scope, notice, skeleton, on, openDialog, confirmDialog, toast, setFieldError, formValues } from '../../ui.js';
import { store } from '../../store.js';
import { api } from '../../api.js';
import { currentUser } from '../../../shared/session.js';
import { newId } from '../../model.js';
import { L, today, transactions, accountBalances, totalBalance, convert, homeCurrency, kindLabel, agentName, monthRange, previousMonth } from '../../money.js';
import { moneyTools } from './tabs.js';
import { money, runCommit, showFormError, useStyles } from './_money-b-shared.js';
import strings from './accounts.i18n.js';

register(strings);

const KINDS = ['现金', '银行', '信用卡', '微信', '支付宝', '其他'];
const KIND_ICON = { 现金: 'coins', 银行: 'landmark', 微信: 'wallet', 支付宝: 'wallet', 电子钱包: 'wallet', 信用卡: 'credit-card', 投资: 'trending-up', 其他: 'ellipsis' };
const CARD_KINDS = ['银行', '信用卡'];
const STALE_DAYS = 40;

let showHidden = false;
let sharing = { status: 'idle', byAccount: new Map(), rows: [] };

// ---------------------------------------------------------------- rules (classic)

/** Same test as ledger-actions.js: any entry that points at this account by id, or by name+currency without an id. */
const referenced = (ledger, account) => ledger.transactions.some(txn =>
  txn.accountId === account.id || txn.targetAccountId === account.id ||
  (!txn.accountId && txn.account === account.name && txn.currency === account.currency) ||
  (!txn.targetAccountId && txn.targetAccount === account.name && (txn.targetCurrency || txn.currency) === account.currency));

const belongs = (txn, account) => txn.accountId === account.id || txn.targetAccountId === account.id ||
  (!txn.accountId && txn.account === account.name && txn.currency === account.currency);

const validRepaymentBank = (account, currency) => Boolean(account && !account.hidden && account.kind === '银行' && account.currency === currency);

function cardDigits(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (!/^[\d\s-]+$/.test(text)) throw new Error(t('accounts.errCardChars'));
  const digits = text.replace(/[\s-]/g, '');
  if (!/^\d{8,24}$/.test(digits)) throw new Error(t('accounts.errCardLength'));
  return L().cardNumber(digits);
}

/** Validate the editor values against the books; returns the clean values or throws a translated Error. */
function readAccount(values, ledger, editing) {
  const name = String(values.name || '').trim();
  const currency = String(values.currency || (editing?.currency ?? '')).toUpperCase();
  const kind = String(values.kind || '其他');
  const openingText = String(values.openingBalance ?? '').trim();
  const opening = openingText === '' ? 0 : Number(openingText);
  const openingDate = String(values.openingDate || '').trim();
  if (!name) throw Object.assign(new Error(t('accounts.errName')), { field: 'name' });
  if (!/^[A-Z]{3}$/.test(currency)) throw Object.assign(new Error(t('accounts.errCurrency')), { field: 'currency' });
  if (!Number.isFinite(opening)) throw Object.assign(new Error(t('accounts.errOpening')), { field: 'openingBalance' });
  if (openingDate && !L().validDate(openingDate)) throw Object.assign(new Error(t('accounts.errDate')), { field: 'openingDate' });
  if (ledger.accounts.some(other => other.id !== editing?.id && other.name === name && other.currency === currency)) throw Object.assign(new Error(t('accounts.errDuplicate')), { field: 'name' });
  let card = '';
  if (CARD_KINDS.includes(kind)) {
    try { card = cardDigits(values.cardNumber); } catch (error) { throw Object.assign(error, { field: 'cardNumber' }); }
  }
  let repaymentPolicy;
  if (kind === '信用卡') {
    const mode = values.repaymentMode === 'record' ? 'record' : 'ignore';
    const accountId = String(values.repaymentAccountId || '');
    if (mode === 'record' && !validRepaymentBank(ledger.accounts.find(bank => bank.id === accountId), currency)) throw Object.assign(new Error(t('accounts.errRepayBank')), { field: 'repaymentAccountId' });
    repaymentPolicy = { mode, ...(accountId ? { accountId } : {}) };
  }
  if (card && ledger.accounts.some(other => other.id !== editing?.id && other.kind === kind && other.currency === currency && other.cardNumber && L().cardNumber(other.cardNumber) === card)) {
    throw Object.assign(new Error(t('accounts.errCardTaken')), { field: 'cardNumber' });
  }
  return { name, currency, kind, opening, openingDate, card, repaymentPolicy };
}

function applyAccount(draft, id, clean) {
  if (id) {
    const target = draft.accounts.find(item => item.id === id);
    if (!target || target.qzSandbox) throw new Error(t('moneyB.error.accountGone'));
    Object.assign(target, { name: clean.name, kind: clean.kind, openingBalance: clean.opening });
    if (CARD_KINDS.includes(clean.kind)) target.cardNumber = clean.card; else delete target.cardNumber;
    if (clean.repaymentPolicy) target.repaymentPolicy = clean.repaymentPolicy; else delete target.repaymentPolicy;
    if (clean.openingDate) target.openingDate = clean.openingDate; else delete target.openingDate;
    L().syncAccountNames(draft.accounts, draft.transactions);
  } else {
    draft.accounts.push({
      id: newId('acc'), name: clean.name, currency: clean.currency, kind: clean.kind,
      ...(CARD_KINDS.includes(clean.kind) ? { cardNumber: clean.card } : {}),
      ...(clean.repaymentPolicy ? { repaymentPolicy: clean.repaymentPolicy } : {}),
      openingBalance: clean.opening, ...(clean.openingDate ? { openingDate: clean.openingDate } : {}), hidden: false,
    });
  }
}

// ---------------------------------------------------------------- data

function accountStats(account) {
  const rows = transactions().filter(txn => belongs(txn, account));
  const pending = rows.filter(txn => txn.confirmed === false).length;
  const imported = rows.filter(txn => txn.source && txn.source !== '手动').map(txn => txn.date).sort();
  return { count: rows.length, pending, lastImport: imported.at(-1) || '' };
}

async function loadSharing(ctx) {
  const orgs = store.remote.orgs;
  if (orgs.status === 'unavailable') { sharing = { status: 'unavailable', byAccount: new Map(), rows: [] }; ctx.rerender(); return; }
  if (orgs.status === 'error') { sharing = { status: 'error', byAccount: new Map(), rows: [] }; ctx.rerender(); return; }
  if (orgs.status !== 'ready' && orgs.status !== 'refreshing') return;
  sharing = { status: 'loading', byAccount: new Map(), rows: [] };
  const me = currentUser()?.id;
  const list = orgs.data?.organizations || [];
  const results = await Promise.allSettled(list.map(org => api.orgs.detail(org.id)));
  const byAccount = new Map();
  const rows = [];
  results.forEach((result, index) => {
    if (result.status !== 'fulfilled') return;
    for (const item of result.value?.sharings || []) {
      if (item.ownerId !== me) continue;
      const entry = { orgId: list[index].id, orgName: result.value.name || list[index].name, accountId: item.accountId, accountName: item.accountName };
      if (!byAccount.has(item.accountId)) byAccount.set(item.accountId, []);
      byAccount.get(item.accountId).push(entry);
      rows.push(entry);
    }
  });
  const failed = results.length && results.every(result => result.status === 'rejected');
  sharing = { status: failed ? 'error' : 'ready', byAccount, rows };
  ctx.rerender();
}

// ---------------------------------------------------------------- render

/** The design's composition bar: one row, then a legend. A single-hue ramp (validated palette rule:
 *  no multi-colour categorical set), read left to right in the same order as the legend. */
const SHARE_TINTS = [100, 76, 56, 42, 32, 24];
const shareTint = index => `color-mix(in srgb, var(--chart-1) ${SHARE_TINTS[index] ?? 24}%, var(--surface-sunken))`;
function shareBar(shares, sum) {
  const items = shares.map((item, index) => ({ ...item, percent: Math.round(item.value / sum * 100), color: shareTint(index) }));
  return html`<div style="display:flex;flex-direction:column;gap:16px" role="group" aria-label="${t('accounts.shareLabel')}">
    <div style="display:flex;height:14px;border-radius:999px;overflow:hidden;gap:2px" aria-hidden="true">${items.map(item => html`<span style="width:${(item.value / sum * 100).toFixed(1)}%;background:${item.color}"></span>`)}</div>
    <div class="hz-legend">${items.map(item => html`<span><i style="background:${item.color}"></i>${t('accounts.shareItem', { name: item.label, percent: formatPercent(item.percent / 100) })}</span>`)}</div>
  </div>`;
}

function totalCard(list) {
  const balance = totalBalance();
  const end = monthRange(previousMonth(today())).to;
  const before = totalBalance({ asOf: end });
  const delta = Math.round((balance.total - before.total) * 100) / 100;
  const positive = list.map(account => ({ account, value: convert(account.balance, account.currency) })).filter(item => item.value !== null && item.value > 0).sort((a, b) => b.value - a.value);
  const sum = positive.reduce((total, item) => total + item.value, 0);
  const top = positive.slice(0, 5);
  const rest = positive.slice(5).reduce((total, item) => total + item.value, 0);
  const shares = [...top.map(item => ({ label: item.account.name, value: item.value })), ...(rest > 0 ? [{ label: t('moneyB.otherAccounts'), value: rest }] : [])];
  const missing = [...new Set(list.filter(account => convert(account.balance, account.currency) === null).map(account => account.currency))];
  const figure = balance.approximate ? t('accounts.about', { amount: money(balance.total) }) : money(balance.total);
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-labelledby="acc-total-h">
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap">
      <div style="display:flex;flex-direction:column;gap:4px"><h2 class="small hz-muted" id="acc-total-h" style="font-weight:600;display:flex;align-items:center;gap:6px">${icon('lock', { size: 'sm' })}${t('accounts.totalLabel', { currency: homeCurrency() })}</h2><span class="figure-xl qz-amount" data-amount>${figure}</span></div>
      ${delta ? html`<span class="hz-delta${delta > 0 ? ' hz-delta--up' : ''}">${icon(delta > 0 ? 'trending-up' : 'trending-down')}${t('accounts.deltaSince', { amount: money(delta, { sign: true }), date: formatDate(end, 'day') })}</span>` : ''}
    </div>
    ${shares.length > 1 ? shareBar(shares, sum) : ''}
    ${missing.length ? html`<p class="small hz-muted">${t('moneyB.missingRates', { currencies: missing.join(', ') })}</p>` : ''}
  </section>`;
}

function statusCell(account, stats) {
  if (account.hidden) return status('neutral', t('accounts.statusArchived'), 'archive');
  if (stats.pending) return html`<a href="/app/money/review" style="text-decoration:none">${status('pending', t('accounts.statusCheck', { count: stats.pending }), 'file-spreadsheet')}</a>`;
  if (stats.lastImport && L().dayOffset(today(), -STALE_DAYS) > stats.lastImport) return html`<a href="/app/import" style="text-decoration:none">${status('info', t('accounts.statusOld', { date: formatDate(stats.lastImport, 'short') }), 'file-up')}</a>`;
  return status('ok', t('accounts.statusOk'), 'check');
}

const actionButtons = account => html`${account.hidden
  ? html`<button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="restore" data-id="${account.id}">${t('accounts.restore')}</button>`
  : html`<button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="reconcile" data-id="${account.id}" aria-label="${t('accounts.reconcileAria', { name: account.name })}">${icon('scale', { size: 'sm' })}${t('accounts.reconcile')}</button>`
}<button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-action="edit" data-id="${account.id}" aria-label="${t('accounts.edit', { name: account.name })}">${icon('pencil')}</button>`;

function accountRow(account) {
  const stats = accountStats(account);
  const home = account.currency === homeCurrency();
  const converted = home ? null : convert(account.balance, account.currency);
  const shared = sharing.byAccount.get(account.id) || [];
  const updates = stats.lastImport ? t('accounts.updImported', { date: formatDate(stats.lastImport, 'short') }) : stats.count ? t('accounts.updManual') : t('accounts.updNone');
  return html`<tr${account.hidden ? raw(' style="opacity:.72"') : ''}>
    <td><span style="display:flex;align-items:center;gap:12px;min-width:0">
      <span class="hz-cat hz-cat--sm${account.kind === '信用卡' ? ' hz-cat--tide' : ''}">${icon(KIND_ICON[account.kind] || 'ellipsis')}</span>
      <span style="display:flex;flex-direction:column;min-width:0;gap:2px">
        <a href="/app/money?account=${encodeURIComponent(account.name)}" style="color:inherit;font-weight:600;text-decoration:none" aria-label="${t('accounts.viewEntries', { name: account.name })}">${account.name}${account.cardNumber ? ` ${L().maskedCardNumber(account.cardNumber)}` : ''}</a>
        <span class="small hz-muted">${t('accounts.kindCurrency', { kind: kindLabel(account.kind), currency: account.currency })}</span>
        ${shared.length ? html`<span style="display:flex;gap:6px;flex-wrap:wrap">${shared.map(item => scope('community', t('accounts.sharedWith', { name: item.orgName })))}</span>` : ''}
        <span class="hz-only-phone" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">${statusCell(account, stats)}${actionButtons(account)}</span>
      </span>
    </span></td>
    <td class="hz-hide-phone">${updates}</td>
    <td class="hz-hide-phone">${statusCell(account, stats)}</td>
    <td class="is-num"><strong class="qz-amount" data-amount>${formatMoney(account.balance, account.currency)}</strong>${converted !== null && !home ? html`<span class="small hz-muted qz-amount" style="display:block" data-amount>${t('accounts.converted', { amount: money(converted) })}</span>` : ''}</td>
    <td class="hz-hide-phone"><span style="display:flex;gap:4px;justify-content:flex-end">${actionButtons(account)}</span></td>
  </tr>`;
}

/** One flat list, as in the design: largest balance first (in the home currency), hidden accounts last. */
function accountsTable(list) {
  const value = account => convert(account.balance, account.currency) ?? 0;
  const ordered = [...list].sort((a, b) => Boolean(a.hidden) - Boolean(b.hidden) || value(b) - value(a) || a.name.localeCompare(b.name));
  return html`<div class="hz-tablewrap qz-mb-tablewrap qz-account-table">
    <table class="hz-table" style="min-width:0">
      <thead><tr><th scope="col">${t('accounts.colAccount')}</th><th scope="col" class="hz-hide-phone">${t('accounts.colUpdates')}</th><th scope="col" class="hz-hide-phone">${t('accounts.colStatus')}</th><th scope="col" class="is-num">${t('accounts.colBalance')}</th><th scope="col" class="hz-hide-phone"><span class="hz-visually-hidden">${t('accounts.colActions')}</span></th></tr></thead>
      <tbody>${ordered.map(accountRow)}</tbody>
    </table>
  </div>`;
}

function sharingCard(list) {
  let body;
  const orgs = store.remote.orgs;
  if (sharing.status === 'unavailable' || orgs.status === 'unavailable') body = html`<p class="small hz-muted">${t('accounts.sharingUnavailable')}</p>`;
  else if (sharing.status === 'error' || orgs.status === 'error') body = html`<p class="small hz-muted">${t('state.errorBody')} <button class="hz-textbtn" type="button" data-action="retry-sharing">${t('action.retry')}</button></p>`;
  else if (sharing.status !== 'ready') body = skeleton(1);
  else if (!sharing.rows.length) body = html`<p class="small hz-muted">${t('accounts.sharingNone')}</p>`;
  else {
    const names = new Map(list.map(account => [account.id, account.name]));
    body = html`<ul style="list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px">${sharing.rows.map(row => html`<li style="display:flex;align-items:center;gap:8px">${icon('heart-handshake', { size: 'sm' })}<span class="small">${t('accounts.sharingRow', { account: names.get(row.accountId) || row.accountName, community: row.orgName })}</span></li>`)}</ul>`;
  }
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="acc-share-h">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap"><h2 class="heading" id="acc-share-h">${t('accounts.sharingTitle')}</h2><a class="hz-textbtn" href="/app/privacy">${t('accounts.sharingManage')}${icon('chevron-right', { size: 'sm' })}</a></div>
    ${body}
  </section>`;
}

function sideCards(all) {
  const hidden = all.filter(account => account.hidden);
  const wallet = store.qz.agent?.wallet || { balance: 0, token: 'USDT' };
  const hiddenCard = html`<section class="hz-card" style="display:flex;flex-direction:column;gap:8px" aria-labelledby="acc-hidden-h">
    <h2 class="heading" id="acc-hidden-h">${t('accounts.hiddenTitle')}</h2>
    <p class="small hz-muted">${hidden.length ? t('accounts.hiddenText') : t('accounts.hiddenNone')}</p>
    ${hidden.length ? html`<button class="hz-textbtn" type="button" style="align-self:flex-start" data-action="toggle-hidden" aria-expanded="${showHidden ? 'true' : 'false'}">${showHidden ? t('accounts.hiddenHide') : t('accounts.hiddenShow', { count: hidden.length })}</button>` : ''}
  </section>`;
  if (!FEATURES.agent) {
    return html`<div class="hz-pair">${sharingCard(all)}${hiddenCard}</div>`;
  }
  return html`<div class="hz-pair">
    <section class="hz-card hz-card--agent" style="display:flex;align-items:center;gap:16px;flex-wrap:wrap" aria-labelledby="acc-agent-h">
      <span class="hz-avatar hz-avatar--agent hz-avatar--lg">${icon('compass')}</span>
      <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px"><h2 class="heading" id="acc-agent-h">${t('accounts.walletTitle', { name: agentName(), amount: formatToken(wallet.balance, wallet.token) })}</h2><span class="small" style="color:var(--ink)">${t('accounts.walletText', { name: agentName() })}</span></div>
      <a class="hz-btn hz-btn--agent" href="/app/agent/wallet">${t('accounts.walletOpen')}</a>
    </section>
    <div style="display:flex;flex-direction:column;gap:16px">
      ${hiddenCard}
      ${sharingCard(all)}
    </div>
  </div>`;
}

function importHint(list) {
  const stale = list.filter(account => {
    const stats = accountStats(account);
    return !account.hidden && stats.lastImport && L().dayOffset(today(), -STALE_DAYS) > stats.lastImport;
  });
  if (!stale.length) return '';
  return html`<div class="hz-notice hz-notice--info">${icon('file-up')}<span>${t('accounts.importHint', { count: stale.length })} <a class="hz-textbtn" href="/app/import">${t('accounts.importHintAction')}</a></span></div>`;
}

// ---------------------------------------------------------------- dialog

function currencyChoices(selected) {
  const set = new Set([homeCurrency(), 'CNY', ...Object.keys(store.qz?.fx?.rates || {}), ...(store.ledger?.accounts || []).map(account => account.currency)]);
  if (selected) set.add(selected);
  return [...set].filter(code => /^[A-Z]{3}$/.test(code)).sort();
}

function bankOptions(currency, selected) {
  const banks = (store.ledger?.accounts || []).filter(bank => validRepaymentBank(bank, currency));
  return html`<option value="">${t('accounts.repayBankNone')}</option>${banks.map(bank => html`<option value="${bank.id}" ${bank.id === selected ? raw('selected') : ''}>${bank.name} · ${bank.currency}</option>`)}`;
}

function accountForm(account) {
  const kind = account?.kind || '银行';
  const kinds = KINDS.includes(kind) ? KINDS : [...KINDS, kind];
  const currency = account?.currency || homeCurrency();
  const mode = account?.repaymentPolicy?.mode === 'record' ? 'record' : 'ignore';
  return html`<form class="qz-form" novalidate data-account-form>
    <label class="hz-field"><span class="hz-label">${t('accounts.fieldName')}</span><input class="hz-input" name="name" maxlength="60" required autocomplete="off" value="${account?.name || ''}" placeholder="${t('accounts.fieldNamePlaceholder')}"></label>
    <div class="qz-mb-grid2">
      <label class="hz-field"><span class="hz-label">${t('accounts.fieldKind')}</span><select class="hz-select" name="kind">${kinds.map(item => html`<option value="${item}" ${item === kind ? raw('selected') : ''}>${kindLabel(item)}</option>`)}</select></label>
      <label class="hz-field"><span class="hz-label">${t('accounts.fieldCurrency')}</span><select class="hz-select" name="currency" ${account ? raw('disabled') : ''}>${currencyChoices(currency).map(code => html`<option value="${code}" ${code === currency ? raw('selected') : ''}>${code}</option>`)}</select>${account ? html`<span class="hz-hint">${t('accounts.fieldCurrencyFixed')}</span>` : ''}</label>
    </div>
    <div class="qz-mb-grid2">
      <label class="hz-field"><span class="hz-label">${t('accounts.fieldOpening')}</span><input class="hz-input" name="openingBalance" type="number" step="0.01" inputmode="decimal" value="${account ? String(account.openingBalance ?? 0) : '0'}"><span class="hz-hint">${t('accounts.fieldOpeningHelp')}</span></label>
      <label class="hz-field"><span class="hz-label">${t('accounts.fieldOpeningDate')}</span><input class="hz-input" name="openingDate" type="date" value="${account?.openingDate || ''}"><span class="hz-hint">${t('accounts.fieldOpeningDateHelp')}</span></label>
    </div>
    <label class="hz-field" data-card-field ${CARD_KINDS.includes(kind) ? '' : raw('hidden')}><span class="hz-label">${t('accounts.fieldCard')}</span><input class="hz-input" name="cardNumber" inputmode="numeric" autocomplete="off" maxlength="32" value="${account?.cardNumber || ''}"><span class="hz-hint">${t('accounts.fieldCardHelp')}</span></label>
    <fieldset data-repay-fields ${kind === '信用卡' ? '' : raw('hidden')} style="border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:12px">
      <legend class="heading" style="padding:0 0 4px">${t('accounts.repayTitle')}</legend>
      <p class="small hz-muted">${t('accounts.repayHelp')}</p>
      <label class="hz-field"><span class="hz-label">${t('accounts.repayMode')}</span><select class="hz-select" name="repaymentMode"><option value="ignore" ${mode === 'ignore' ? raw('selected') : ''}>${t('accounts.repayIgnore')}</option><option value="record" ${mode === 'record' ? raw('selected') : ''}>${t('accounts.repayRecord')}</option></select></label>
      <label class="hz-field"><span class="hz-label">${t('accounts.repayBank')}</span><select class="hz-select" name="repaymentAccountId">${bankOptions(currency, account?.repaymentPolicy?.accountId || '')}</select><span class="hz-hint">${t('accounts.repayBankHelp')}</span></label>
    </fieldset>
    <p class="hz-error" data-form-error role="alert" hidden></p>
  </form>`;
}

function openAccountDialog(ctx, id = '') {
  const account = id ? (store.ledger.accounts || []).find(item => item.id === id) : null;
  if (id && (!account || account.qzSandbox)) { toast(t('moneyB.error.accountGone'), { kind: 'warn' }); return; }
  openDialog({
    title: account ? t('accounts.dialogEdit') : t('accounts.dialogNew'),
    content: accountForm(account),
    foot: html`${account ? html`<button class="hz-btn hz-btn--ghost hz-btn--danger" type="button" data-delete style="margin-right:auto">${icon('trash-2')}${t('accounts.delete')}</button><button class="hz-btn hz-btn--secondary" type="button" data-archive>${account.hidden ? t('accounts.restore') : t('accounts.archive')}</button>` : ''}<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn hz-btn--primary" type="button" data-save>${t('accounts.save')}</button>`,
    onMount: (root, close) => {
      const form = root.querySelector('form');
      const sync = () => {
        const kind = form.elements.kind.value;
        form.querySelector('[data-card-field]').hidden = !CARD_KINDS.includes(kind);
        form.querySelector('[data-repay-fields]').hidden = kind !== '信用卡';
      };
      form.elements.kind.addEventListener('change', sync);
      form.elements.currency.addEventListener('change', () => {
        const select = form.elements.repaymentAccountId;
        select.innerHTML = String(bankOptions(form.elements.currency.value, select.value));
      });
      const save = async event => {
        event?.preventDefault();
        for (const name of ['name', 'currency', 'openingBalance', 'openingDate', 'cardNumber', 'repaymentAccountId']) setFieldError(form, name, '');
        showFormError(form, '');
        const values = { ...formValues(form), currency: account ? account.currency : form.elements.currency.value };
        try { readAccount(values, store.ledger, account); } catch (error) {
          if (error.field) setFieldError(form, error.field, error.message); else showFormError(form, error.message);
          form.querySelector('[aria-invalid="true"]')?.focus();
          return;
        }
        const result = await runCommit(root.querySelector('[data-save]'), draft => applyAccount(draft, id, readAccount(values, draft, account ? draft.accounts.find(item => item.id === id) : null)), account ? t('accounts.saved') : t('accounts.added'), { inline: message => showFormError(form, message) });
        if (result.ok) close();
      };
      form.addEventListener('submit', save);
      root.querySelector('[data-save]').addEventListener('click', save);
      root.querySelector('[data-archive]')?.addEventListener('click', async event => {
        const result = await toggleHidden(event.currentTarget, id);
        if (result.ok) close();
      });
      root.querySelector('[data-delete]')?.addEventListener('click', async () => {
        close();
        await deleteAccount(id);
      });
    },
  });
}

function toggleHidden(button, id) {
  const wasHidden = Boolean((store.ledger.accounts || []).find(item => item.id === id)?.hidden);
  return runCommit(button, draft => {
    const account = draft.accounts.find(item => item.id === id);
    if (!account || account.qzSandbox) throw new Error(t('moneyB.error.accountGone'));
    account.hidden = !account.hidden;
  }, wasHidden ? t('accounts.restored') : t('accounts.archived'));
}

async function deleteAccount(id) {
  const account = (store.ledger.accounts || []).find(item => item.id === id);
  if (!account || account.qzSandbox) return;
  if (referenced(store.ledger, account)) { toast(t('accounts.inUse'), { kind: 'warn' }); return; }
  const yes = await confirmDialog({ title: t('accounts.deleteTitle', { name: account.name }), body: t('accounts.deleteBody'), confirmLabel: t('accounts.delete'), danger: true });
  if (!yes) return;
  await runCommit(null, draft => {
    const current = draft.accounts.find(item => item.id === id);
    if (current?.qzSandbox) throw new Error(t('moneyB.error.accountGone'));
    if (current && referenced(draft, current)) throw new Error(t('accounts.inUse'));
    draft.accounts = draft.accounts.filter(item => item.id !== id);
  }, t('accounts.deleted'));
}

// ---------------------------------------------------------------- page

export default {
  title: () => t('accounts.title'),
  load() {
    store.ensureRemote();
    sharing = { status: 'idle', byAccount: new Map(), rows: [] };
  },
  render() {
    const all = accountBalances({ includeHidden: true }).filter(account => !account.qzSandbox);
    const visible = all.filter(account => showHidden || !account.hidden);
    return html`<div class="qz-mb-page">
      ${moneyTools('accounts', html`<a class="hz-btn hz-btn--secondary" href="/app/money/assets">${icon('trending-up')}${t('moneyTabs.assets')}</a><a class="hz-btn hz-btn--secondary" href="/app/import">${icon('file-up')}${t('accounts.import')}</a><button class="hz-btn hz-btn--primary" type="button" data-action="add">${icon('plus')}${t('accounts.add')}</button>`)}
      ${all.length ? html`${totalCard(all.filter(account => !account.hidden))}${importHint(all)}${accountsTable(visible)}` : emptyState({ title: t('accounts.emptyTitle'), text: t('accounts.emptyText'), actionLabel: t('accounts.add'), action: 'add', iconName: 'landmark' })}
      ${sideCards(all)}
    </div>`;
  },
  mount(root, ctx) {
    useStyles();
    if (sharing.status === 'idle') loadSharing(ctx);
    const offs = [
      on(root, 'click', '[data-action="add"]', () => openAccountDialog(ctx)),
      on(root, 'click', '[data-action="edit"]', (event, button) => openAccountDialog(ctx, button.dataset.id)),
      on(root, 'click', '[data-action="reconcile"]', (event, button) => ctx.navigate('/app/money/reconcile?account=' + encodeURIComponent(button.dataset.id))),
      on(root, 'click', '[data-action="restore"]', (event, button) => toggleHidden(button, button.dataset.id)),
      on(root, 'click', '[data-action="toggle-hidden"]', () => { showHidden = !showHidden; ctx.rerender(); }),
      on(root, 'click', '[data-action="retry-sharing"]', async () => { sharing = { status: 'idle', byAccount: new Map(), rows: [] }; await store.refreshOrgs(); }),
    ];
    return () => offs.forEach(off => off());
  },
};
