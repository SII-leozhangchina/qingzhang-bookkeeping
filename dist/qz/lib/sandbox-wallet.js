import { FEATURES } from '../shared/features.js';
import { newId } from '../app/model.js';
import { currencyDigits, register, t } from '../shared/i18n.js';
import commonStrings from '../shared/common.i18n.js';
import strings from '../app/pages/wallet/shared.i18n.js';

register(commonStrings);
register(strings);

export const TOKENS = ['USDT', 'USDC'];
export const NETWORKS = ['Tron', 'Polygon', 'Ethereum'];
export const ADDRESS_NETWORK = { TRON: 'Tron', POLY: 'Polygon', ETH: 'Ethereum' };
export const ADDRESS_PREFIX = { Tron: 'TRON', Polygon: 'POLY', Ethereum: 'ETH' };
export const CASH_OUT_LIMIT = 5000;
export const CASH_OUT_MINIMUM = 50;
export const SEND_FEE = 1.1;
const MAX_AMOUNT = 1e11;
const HISTORY_LIMIT = 500;
const HOLD_MS = 24 * 60 * 60 * 1000;
export const DOCUMENT_TYPES = ['passport', 'card', 'permit'];
export const IDENTITY_REGIONS = ['CN', 'ID', 'SG', 'JP', 'other'];
const ADD_RATES = { card: 0.012, bank: 0.004 };

export class WalletError extends Error {
  constructor(code) {
    super(t(`wallet.error.${code}`));
    this.name = 'WalletError';
    this.code = code;
  }
}

const fail = code => { throw new WalletError(code); };
const asCents = value => Math.round(value * 100);
const usd = cents => cents / 100;
const cleanText = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';

function units(value, decimals = 2, allowZero = false) {
  const text = ['string', 'number'].includes(typeof value) ? String(value).trim() : '';
  const match = /^(\d+)(?:\.(\d+))?$|^\.(\d+)$/.exec(text);
  const numeric = Number(text);
  if (!match || (match[2] || match[3] || '').length > decimals || !Number.isFinite(numeric) || numeric > MAX_AMOUNT || (!allowZero && !numeric)) fail('amount');
  return Math.round(numeric * 10 ** decimals);
}

function timestamp(value) {
  const date = new Date(value ?? Date.now());
  if (!Number.isFinite(date.getTime())) fail('invalid');
  return date.toISOString();
}

function checkTokenNetwork(token, network) {
  if (!TOKENS.includes(token) || !NETWORKS.includes(network)) fail('holding');
}

function safeRate(wallet, token, fiatCurrency) {
  if (!/^[A-Z]{3}$/.test(fiatCurrency) || !Object.hasOwn(wallet.rates[token] ?? {}, fiatCurrency)) fail('quote');
  const value = wallet.rates[token][fiatCurrency];
  if (!Number.isFinite(value) || value <= 0) fail('quote');
  return value;
}

// A new sandbox wallet starts at 'none'. Skipping the simulation never changes saved identity data.
export function walletBlockReason(wallet) {
  if (wallet?.status !== 'none' && wallet?.status !== 'active') return 'unavailable';
  if (FEATURES.identityCheck && (wallet.status !== 'active' || wallet.identity?.status !== 'verified' || wallet.identity?.method !== 'sandbox')) return 'identity';
  return '';
}

export const usableWallet = wallet => !walletBlockReason(wallet);

function checkWallet(wallet) {
  const reason = walletBlockReason(wallet);
  if (reason) fail(reason);
}

export function saveWalletSafety(draft, { dailyLimit, holdNewAddresses, passkeyEveryPayment }) {
  const { wallet } = draft.qz;
  checkWallet(wallet);
  const limit = usd(units(dailyLimit, 2, true));
  if (typeof holdNewAddresses !== 'boolean' || typeof passkeyEveryPayment !== 'boolean') fail('invalid');
  Object.assign(wallet.safety, { dailyLimit: limit, holdNewAddresses, passkeyEveryPayment });
}

export function verifySandboxIdentity(draft, { country, documentType, photo, selfie, agreed, at }) {
  const { wallet } = draft.qz;
  if (wallet.status === 'unavailable') fail('unavailable');
  if (!IDENTITY_REGIONS.includes(country) || !DOCUMENT_TYPES.includes(documentType) || photo !== true || selfie !== true || agreed !== true) fail('identitySteps');
  wallet.identity = { status: 'verified', country, method: 'sandbox', documentType, verifiedAt: timestamp(at) };
  wallet.status = 'active';
}

function reservedCents(wallet, holdingId, exceptId = '') {
  return wallet.payments.reduce((total, payment) => payment.status === 'held' && payment.holdingId === holdingId && payment.id !== exceptId
    ? total + asCents(payment.amount) + asCents(payment.fee) : total, 0);
}

export function walletAvailable(wallet, holdingId, exceptId = '') {
  const holding = wallet.holdings.find(row => row.id === holdingId);
  if (!holding) return 0;
  try { return usd(Math.max(0, units(holding.amount, 2, true) - reservedCents(wallet, holdingId, exceptId))); }
  catch { return 0; }
}

export function quoteWalletPayment(wallet, { kind, token, amount, fiatCurrency = 'USD', method }) {
  if (!TOKENS.includes(token)) fail('holding');
  const digits = currencyDigits(fiatCurrency);
  const scale = 10 ** digits;
  const rate = safeRate(wallet, token, fiatCurrency);
  if (kind === 'add') {
    if (!Object.hasOwn(ADD_RATES, method)) fail('quote');
    const fiatUnits = units(amount, digits);
    const fee = Math.round(fiatUnits * ADD_RATES[method]);
    const tokenCents = Math.floor((fiatUnits - fee) * 100 / scale / rate);
    return { amount: usd(units(usd(tokenCents))), fee: fee / scale, feeCurrency: fiatCurrency, fiatAmount: fiatUnits / scale, fiatCurrency, rate };
  }
  const tokenCents = units(amount);
  if (kind === 'cashout' && tokenCents < asCents(CASH_OUT_MINIMUM)) fail('amount');
  const feeCents = kind === 'cashout' ? Math.max(200, Math.round(tokenCents * 0.005)) : kind === 'send' ? asCents(SEND_FEE) : 0;
  const fiatUnits = Math.round(usd(kind === 'cashout' ? tokenCents - feeCents : tokenCents) * rate * scale);
  if (!Number.isSafeInteger(fiatUnits) || fiatUnits / scale > MAX_AMOUNT) fail('quote');
  return { amount: usd(tokenCents), fee: usd(feeCents), feeCurrency: token, fiatAmount: fiatUnits / scale, fiatCurrency, rate };
}

const debitCents = payment => asCents(payment.amount) + (payment.kind === 'send' ? asCents(payment.fee || 0) : 0);

function inPeriod(value, period) {
  const at = Date.parse(value);
  return Number.isFinite(at) && new Date(at).toISOString().startsWith(period);
}

function settledSpend(wallet, kind, period, history = wallet.payments) {
  return wallet.spending?.[kind]?.[period] ?? history.reduce((total, row) =>
    row.kind === kind && row.status === 'done' && inPeriod(row.completedAt || row.createdAt, period) ? total + debitCents(row) : total, 0);
}

function checkSpend(wallet, payment, at) {
  const { kind } = payment;
  if (kind !== 'send' && kind !== 'cashout') return null;
  const send = kind === 'send';
  const period = at.slice(0, send ? 10 : 7);
  const maximum = send ? units(wallet.safety.dailyLimit, 2, true) : asCents(CASH_OUT_LIMIT);
  const settled = settledSpend(wallet, kind, period);
  const held = send ? wallet.payments.reduce((total, row) =>
    row.kind === kind && row.id !== payment.id && row.status === 'held' && inPeriod(row.createdAt, period) ? total + debitCents(row) : total, 0) : 0;
  const next = settled + debitCents(payment);
  if (!Number.isSafeInteger(next) || next < 0 || next + held > maximum) fail(send ? 'dailyLimit' : 'monthlyLimit');
  return { kind, period, next };
}

function recordSpend(wallet, update) {
  if (!update) return;
  const { kind, period, next } = update;
  wallet.spending ||= {};
  const periods = { ...wallet.spending[kind], [period]: next };
  wallet.spending[kind] = Object.fromEntries(Object.entries(periods).sort(([left], [right]) => left.localeCompare(right)).slice(-35));
}

function checkFunds(wallet, holding, cents, exceptId) {
  if (asCents(walletAvailable(wallet, holding.id, exceptId)) < cents) fail('balance');
}

function checkApproval(wallet, approved) {
  if (wallet.safety.passkeyEveryPayment && approved !== true) fail('approve');
}

function pendingAddress(wallet, address, network, at, label) {
  const match = /^SANDBOX-(TRON|POLY|ETH)-[A-Z0-9-]{3,64}$/.exec(address.toUpperCase());
  if (!match) fail('address');
  if (ADDRESS_NETWORK[match[1]] !== network) fail('addressNetwork');
  const stored = wallet.addresses.find(row => row.address?.toUpperCase() === address.toUpperCase());
  if (stored) {
    if (stored.network !== network) fail('addressNetwork');
    if (!stored.trusted && !Number.isFinite(Date.parse(stored.availableAt))) fail('address');
    return stored;
  }
  return {
    id: newId('sandbox-address'), label, network, address: address.toUpperCase(), trusted: false,
    addedAt: at, availableAt: new Date(Date.parse(at) + HOLD_MS).toISOString(),
  };
}

function roomInHistory(wallet) {
  if (wallet.payments.length >= HISTORY_LIMIT && wallet.payments.every(row => row.status === 'held')) fail('capacity');
}

function appendPayment(wallet, payment) {
  const history = [...wallet.payments, payment];
  while (history.length > HISTORY_LIMIT) {
    const index = history.findIndex(row => row.status !== 'held');
    const expired = history[index];
    // Failures and reservations do not enter the completed-payment totals.
    if (expired.status === 'done' && ['send', 'cashout'].includes(expired.kind)) {
      const stamp = Date.parse(expired.completedAt || expired.createdAt);
      if (Number.isFinite(stamp)) {
        const kind = expired.kind;
        const period = new Date(stamp).toISOString().slice(0, kind === 'send' ? 10 : 7);
        if (wallet.spending?.[kind]?.[period] === undefined) {
          recordSpend(wallet, { kind, period, next: settledSpend(wallet, kind, period, history) });
        }
      }
    }
    history.splice(index, 1);
  }
  wallet.payments = history;
}

// Dedicated USD-cent accounts mirror the sandbox's stablecoins at a simulated $1 each.
// They are hidden from the real-money balance overview and never touch a user's bank account.
export function sandboxLedgerAccount(draft, { owner, token, network, openingBalance }) {
  checkTokenNetwork(token, network);
  if (!['agent', 'wallet'].includes(owner)) fail('invalid');
  const id = `qz-sandbox-${owner}-${token.toLowerCase()}-${network.toLowerCase()}`;
  const existing = draft.accounts.find(row => row.id === id);
  if (existing) return existing;
  const account = {
    id, name: t(`wallet.account.${owner}`, { token, network }), kind: '其他', currency: 'USD',
    openingBalance: usd(units(openingBalance, 2, true)), hidden: true, qzSandbox: true,
  };
  draft.accounts.push(account);
  return account;
}

function journal(draft, { payment, at, account, amount, flow, target }) {
  const id = newId('txn');
  const { kind, token, network, fee, feeCurrency, fiatAmount, fiatCurrency } = payment;
  const agent = draft.qz.agent.name || t('agent.defaultName');
  draft.transactions.push({
    id, date: at.slice(0, 10), time: at.slice(0, 19).replace('T', ' '), amount, flow,
    merchant: `${t('sandbox.badge')} · ${t(`wallet.kind.${kind}`, { agent })}`,
    category: { income: '其他收入', expense: '其他支出', transfer: '其他转账', balance: '余额调整' }[flow],
    currency: 'USD', accountId: account.id, account: account.name,
    targetAccountId: target?.id ?? '', targetAccount: target?.name ?? '',
    ...(target && { targetCurrency: 'USD', targetAmount: -amount }),
    tags: ['sandbox'], note: payment.note, source: '手动', confirmed: true,
    qzSandbox: { paymentId: payment.id, kind, token, network, amount: payment.amount, fee, feeCurrency, fiatAmount, fiatCurrency, at },
  });
  return id;
}

function settlePersonal(draft, holding, payment, at) {
  const debit = payment.kind === 'send' || payment.kind === 'cashout';
  const principal = asCents(payment.amount);
  const movement = debit ? -principal - (payment.kind === 'send' ? asCents(payment.fee) : 0) : principal;
  const nextAmount = units(holding.amount, 2, true) + movement;
  if (nextAmount < 0) fail('balance');
  units(usd(nextAmount), 2, true);
  const { token, network } = holding;
  const account = sandboxLedgerAccount(draft, { owner: 'wallet', token, network, openingBalance: holding.amount });
  const flow = payment.kind === 'send' ? 'expense' : payment.kind === 'receive' ? 'income' : 'balance';
  payment.ledgerTxnId = journal(draft, { payment, at, account, amount: usd(movement), flow });
  payment.completedAt = at;
  payment.status = 'done';
  holding.amount = usd(nextAmount);
}

export function recordWalletPayment(draft, input) {
  const { wallet } = draft.qz;
  checkWallet(wallet);
  roomInHistory(wallet);
  const { kind, holdingId, approved, method } = input;
  if (!['add', 'receive', 'send', 'cashout'].includes(kind)) fail('invalid');
  if (kind !== 'receive') checkApproval(wallet, approved);

  const debit = kind === 'send' || kind === 'cashout';
  const existing = debit
    ? wallet.holdings.find(row => row.id === holdingId)
    : wallet.holdings.find(row => row.token === input.token && row.network === input.network);
  if (debit && !existing) fail('holding');
  const { token, network } = existing || input;
  checkTokenNetwork(token, network);
  const holding = existing || { id: newId('holding'), token, network, amount: 0 };
  const at = timestamp(input.at);
  const quote = quoteWalletPayment(wallet, { kind, token, amount: input.amount, fiatCurrency: input.fiatCurrency, method });
  const payment = {
    id: newId('pay'), holdingId: holding.id, kind, token, network, ...quote,
    counterparty: cleanText(input.counterparty, 120), note: cleanText(input.note, 280),
    status: 'done', createdAt: at, ledgerTxnId: '',
  };
  if (kind === 'add') payment.method = method;

  let address;
  if (kind === 'send') {
    address = pendingAddress(wallet, cleanText(input.address, 100), network, at, cleanText(input.addressLabel, 120));
    payment.address = address.address;
    payment.addressId = address.id;
    payment.counterparty = address.label || address.address;
  }
  if (debit) checkFunds(wallet, holding, asCents(quote.amount) + (kind === 'send' ? asCents(quote.fee) : 0));
  const spending = checkSpend(wallet, payment, at);

  if (address && wallet.safety.holdNewAddresses && !address.trusted && Date.parse(address.availableAt) > Date.parse(at)) {
    payment.status = 'held';
    payment.availableAt = address.availableAt;
  } else {
    settlePersonal(draft, holding, payment, at);
    recordSpend(wallet, spending);
  }
  if (!existing) wallet.holdings.push(holding);
  if (address && !wallet.addresses.includes(address)) wallet.addresses = [...wallet.addresses, address].slice(-HISTORY_LIMIT);
  appendPayment(wallet, payment);
  return payment;
}

export function resolveHeldSend(draft, { id, decision, approved, at: stamp }) {
  const { wallet } = draft.qz;
  const payment = wallet.payments.find(row => row.id === id);
  if (payment?.kind !== 'send' || payment.status !== 'held') fail('record');
  const at = timestamp(stamp);
  if (decision === 'cancel') {
    payment.status = 'cancelled';
    payment.cancelledAt = at;
    return payment;
  }
  if (decision !== 'complete') fail('invalid');
  checkWallet(wallet);
  checkApproval(wallet, approved);
  if (!(Date.parse(at) >= Date.parse(payment.availableAt))) fail('hold');
  const holding = wallet.holdings.find(row => row.id === payment.holdingId && row.network === payment.network && row.token === payment.token);
  if (!holding) fail('holding');
  checkFunds(wallet, holding, asCents(payment.amount) + asCents(payment.fee), id);
  const spending = checkSpend(wallet, payment, at);
  settlePersonal(draft, holding, payment, at);
  recordSpend(wallet, spending);
  const address = wallet.addresses.find(row => row.id === payment.addressId);
  if (address) address.trusted = true;
  return payment;
}

export function transferAgentFunds(draft, { amount, direction, at: stamp }) {
  const { wallet, agent } = draft.qz;
  checkWallet(wallet);
  if (agent.enabled !== true) fail('agentPaused');
  if (!['topUp', 'takeBack'].includes(direction)) fail('invalid');
  roomInHistory(wallet);
  const move = units(amount);
  const at = timestamp(stamp);
  const { token, network, balance } = agent.wallet;
  checkTokenNetwork(token, network);
  const holding = wallet.holdings.find(row => row.token === token && row.network === network);
  if (!holding) fail('holding');
  const principal = units(holding.amount, 2, true);
  const agentCents = units(balance, 2, true);
  const topUp = direction === 'topUp';
  if (topUp) checkFunds(wallet, holding, move);
  else if (agentCents < move) fail('balance');
  const walletAmount = usd(principal + (topUp ? -move : move));
  const agentAmount = usd(agentCents + (topUp ? move : -move));
  units(walletAmount, 2, true);
  units(agentAmount, 2, true);

  const agentName = agent.name || t('agent.defaultName');
  const kind = topUp ? 'agentTopUp' : 'agentTakeBack';
  const payment = {
    id: newId('pay'), holdingId: holding.id, kind, token, network, amount: usd(move),
    fiatAmount: usd(move), fiatCurrency: 'USD', fee: 0, feeCurrency: token, rate: 1,
    counterparty: agentName, status: 'done', createdAt: at, completedAt: at, note: '',
  };
  const personalAccount = sandboxLedgerAccount(draft, { owner: 'wallet', token, network, openingBalance: holding.amount });
  const agentAccount = sandboxLedgerAccount(draft, { owner: 'agent', token, network, openingBalance: balance });
  payment.ledgerTxnId = journal(draft, {
    payment, at, flow: 'transfer', amount: -usd(move),
    account: topUp ? personalAccount : agentAccount, target: topUp ? agentAccount : personalAccount,
  });
  holding.amount = walletAmount;
  agent.wallet.balance = agentAmount;
  appendPayment(wallet, payment);
  const link = { at, kind: direction, amount: usd(move), paymentId: payment.id, txnId: payment.ledgerTxnId };
  agent.wallet.history = [...agent.wallet.history, { ...link, id: newId('agent-wallet'), note: '' }].slice(-HISTORY_LIMIT);
  agent.activity = [...agent.activity, {
    ...link, id: newId('agent-activity'), currency: 'USD', status: 'done',
    title: t(`wallet.kind.${kind}`, { agent: agentName }), detail: t('wallet.agent.transfer'),
  }].slice(-HISTORY_LIMIT);
  return payment;
}

const GROUP_TAG = /^group:(.+)$/;
const sameCents = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.round(Math.abs(a) * 100) === Math.round(Math.abs(b) * 100);

/** The ledger entry a wallet payment wrote: by its saved id, by the entry's own payment link, or, for
 * records saved before ids were kept, the USD entry at the same local second for the same amount. */
export function paymentLedgerEntry(payment, transactions = []) {
  if (!payment || !Array.isArray(transactions)) return null;
  const byId = payment.ledgerTxnId ? transactions.find(txn => txn?.id === payment.ledgerTxnId) : null;
  if (byId) return byId;
  const linked = transactions.find(txn => txn?.qzSandbox?.paymentId === payment.id);
  if (linked) return linked;
  const stamp = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d+)?[+-]\d{2}:\d{2}$/.exec(String(payment.createdAt || ''));
  if (!stamp) return null;
  const time = `${stamp[1]} ${stamp[2]}`;
  return transactions.find(txn => txn?.time === time && txn.currency === 'USD' && sameCents(txn.amount, payment.amount)) || null;
}

/** What a payment is linked to, for the "Linked to" column: a group (the entry's group: tag), the agent
 * (money moved to or from its wallet) or nobody else (private). */
export function paymentLink(payment, transactions = []) {
  const entry = paymentLedgerEntry(payment, transactions);
  const group = (entry?.tags || []).map(tag => GROUP_TAG.exec(String(tag))?.[1]?.trim()).find(Boolean);
  if (group) return { kind: 'group', name: group, entry };
  if (['agentTopUp', 'agentTakeBack'].includes(payment?.kind)) return { kind: 'agent', name: '', entry };
  return { kind: 'private', name: '', entry };
}
