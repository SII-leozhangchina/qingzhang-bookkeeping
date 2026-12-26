// Explicit import of the same pure rules served to the browser.
import ledgerRules from './dist/shared/ledger-rules.cjs';

export function filterTransactions(transactions, filters, categories = []) {
  return ledgerRules.filter(transactions || [], filters || {}, categories);
}

export function accountBalance(account, transactions, asOf = '9999-12-31') {
  return ledgerRules.balances([account], transactions || [], asOf)[0].balance;
}

// Apply one sharing's rules to the owner's ledger: which transactions a member
// may see and whether the balance is exposed. existing mode freezes the
// snapshot to transactions dated on/before shared_at.
export function visibleForSharing(sharing, ledger) {
  const account = (ledger?.accounts || []).find(a => sharing.account_id ? a.id === sharing.account_id : a.name === sharing.account_name);
  if (!account) return { account: null, rows: [], balance: null };
  // Step 1: restrict to THIS shared account first. Without this, an 'all'
  // sharing would expose the owner's whole ledger, and 'filtered' could match
  // transactions on accounts that were never shared.
  const belongsToAccount = t => (t.accountId ? t.accountId === account.id : t.account === account.name && t.currency === account.currency)
    || (t.flow === 'transfer' && (t.targetAccountId ? t.targetAccountId === account.id : t.targetAccount === account.name && (t.targetCurrency || t.currency) === account.currency));
  const accountTransactions = (ledger?.transactions || []).filter(belongsToAccount)
    .filter(t => {const snapshot = sharing.snapshot_date || sharing.filter_json?._snapshotDate; return !(sharing.filter_mode === 'existing' && snapshot && t.date > snapshot);});

  // Step 2: detail visibility and (optional) member filter.
  let rows = [];
  if (sharing.detail_visibility === 'all') rows = accountTransactions;
  else if (sharing.detail_visibility === 'filtered') rows = filterTransactions(accountTransactions, sharing.filter_json || {}, ledger?.categories || []);

  // Step 3: field whitelist. Transfers reveal the counterparty account; when
  // the other side is NOT shared, blank it out rather than leaking its name.
  rows = rows.map(t => {
    const transferIn = t.flow === 'transfer' && (t.targetAccountId ? t.targetAccountId === account.id : t.targetAccount === account.name);
    const counterpart = transferIn ? t.account : t.targetAccount;
    const counterpartShared = counterpart != null && (ledger?.accounts || []).some(a => a.id === counterpart || a.name === counterpart)
      && isSharedAccount(counterpart, account, ledger);
    return {
      id: t.id, date: t.date, time: t.time, merchant: t.merchant, amount: t.amount,
      flow: t.flow, category: t.category, parent: t.parent, currency: t.currency,
      account: transferIn ? (counterpartShared ? t.account : '') : t.account,
      targetAccount: t.flow === 'transfer' && !transferIn ? (counterpartShared ? t.targetAccount : '') : '',
      tags: t.tags || [], confirmed: t.confirmed === true,
    };
  });
  function isSharedAccount(name, self, fullLedger) {
    if (name === self.name || name === self.id) return true;
    // Only the account being shared here counts; multi-account sharing returns
    // per-sharing results that the API layer combines.
    return false;
  }

  // Step 4: balance. When hidden, nothing derived from the account's money
  // leaves the server — no balance, no openingBalance in any output shape.
  const balanceVisible = sharing.balance_visibility === 'visible';
  return {
    account: { id: account.id, name: account.name, currency: account.currency },
    rows,
    balance: balanceVisible ? accountBalance(account, ledger?.transactions || []) : null,
  };
}

export function generateInviteCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}
