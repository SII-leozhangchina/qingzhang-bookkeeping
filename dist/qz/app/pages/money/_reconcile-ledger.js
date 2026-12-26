// All comparisons use the same integer cents as ledger-rules. A statement
// observation is evidence, never an additional entry in the running balance.
import { matchSources, postingKind } from '../../lib/cross-source.js';
import { buildReconciliationEntry, computeReconciliation } from './_reconcile-split.js';

const cents = value => Math.round(Number(value || 0) * 100);
const number = value => value == null || String(value).trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value);
const clock = text => String(text || '').match(/(?:^|[ T])([0-2]\d:[0-5]\d:[0-5]\d)$/)?.[1] || '00:00:00';
const textOrder = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const compare = (a, b) => textOrder(a.time, b.time) || textOrder(a.id, b.id);
const asDate = text => /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(text)) && new Date(text).toISOString().slice(0, 10) === text;
const matches = (account, id, name, currency) => (id ? id === account.id : name === account.name) && currency === account.currency;

// Preserve the original, not the edited value, even when the wallet posting
// survives an import and the bank side exists only in the statement link.
export function statementEvidence(row, bankAccountId) {
  const raw = row.raw || {};
  const bankBalance = number(raw['银行余额']);
  const stamp = String(raw['交易时间'] || '');
  const date = bankBalance != null && asDate(stamp.slice(0, 10)) ? stamp.slice(0, 10) : row.date;
  const time = clock(bankBalance != null && stamp ? stamp : row.time);
  return {
    date, time, currency: row.currency, amount: (bankBalance == null ? null : number(raw['金额'])) ?? row.amount,
    merchant: String(raw['交易对方'] || row.merchant || '').slice(0, 100),
    ...(bankBalance == null ? {} : { bankBalance, bankAccountId: bankAccountId || row.accountId || '' }),
  };
}

// PDF exports may give a date without a clock, or post many entries within
// one second. Find a unique closing endpoint of the balance chain, irrespective
// of the order persisted in the ledger. Missing or conflicting evidence is
// never resolved by picking an arbitrary transaction.
function closingEvidence(items) {
  if (!items.length) return null;
  const dateOnly = items.some(e => !e.precise);
  const time = dateOnly ? '23:59:59' : items.reduce((last, e) => e.time > last ? e.time : last, '');
  const rows = dateOnly ? items : items.filter(e => e.time === time);
  if (rows.length === 1) return { ...rows[0], time };
  if (dateOnly && rows.some(e => e.precise)) return null;
  const net = new Map(), neighbors = new Map();
  for (const row of rows) {
    if (row.amount == null) return null;
    const before = row.balance - row.amount;
    net.set(before, (net.get(before) || 0) - 1);
    net.set(row.balance, (net.get(row.balance) || 0) + 1);
    if (!neighbors.has(before)) neighbors.set(before, []);
    if (!neighbors.has(row.balance)) neighbors.set(row.balance, []);
    neighbors.get(before).push(row.balance);
    neighbors.get(row.balance).push(before);
  }
  const ends = [...net].filter(([, n]) => n !== 0);
  if (ends.length !== 2 || ends.some(([, n]) => Math.abs(n) !== 1)) return null;
  const last = ends.find(([, n]) => n === 1)?.[0];
  const seen = new Set([last]);
  for (const value of seen) for (const neighbor of neighbors.get(value)) seen.add(neighbor);
  if (seen.size !== neighbors.size) return null;
  return { ...rows.find(e => e.balance === last), time };
}

// A closing balance can be correct even when two earlier differences offset
// each other. Walk the timestamp groups and the sorted books only once.
function checkIntraday(day) {
  if (day.evidence.length < 2 || day.evidence.some(e => !e.precise)) return;
  let cursor = 0, book = day.start;
  for (let i = 0; i < day.evidence.length;) {
    const start = i, time = day.evidence[i].time;
    while (day.evidence[i]?.time === time) i++;
    if (i === day.evidence.length) break;
    const checkpoint = closingEvidence(day.evidence.slice(start,i));
    if (!checkpoint) continue;
    while (cursor < day.events.length && day.events[cursor].time <= time) {
      book += day.events[cursor++].amount;
    }
    if (checkpoint.balance !== book) {
      day.issues.push({ kind:'intraday', rows:checkpoint.row ? [checkpoint.row] : [], time, expected:checkpoint.balance - book });
      break;
    }
  }
}

function evidenceFor(row, evidence, source, id) {
  const time = clock(evidence.time);
  const precise = !String(id).startsWith('cmb-debit-pdf:') && time !== '00:00:00';
  return { id, row, source, precise, time, date: evidence.date, merchant: evidence.merchant,
    amount: number(evidence.amount) == null ? null : cents(evidence.amount), balance: cents(evidence.bankBalance) };
}

function original(row, account) {
  const data = statementEvidence(row, account.id);
  // A legacy compact import may keep only the balance. Never infer the
  // original amount from an edited transaction.
  data.amount = number(row.raw?.['金额']);
  return evidenceFor(row, data, row.source, row.id);
}

// Small deterministic change marker used to invalidate a user's check when
// a row, an opening balance or its original statement evidence changes.
function marker(value) {
  const s = JSON.stringify(value);
  let a = 2166136261, b = 5381;
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 16777619);
    b = Math.imul(b, 33) ^ s.charCodeAt(i);
  }
  return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
}

function entryMarker(row) {
  return marker([row.id, row.date, row.time, row.accountId, row.currency, row.amount, row.flow, row.merchant, row.targetAccountId,
    row.targetAmount, row.targetCurrency, row.category, row.note, row.tags, row.source, row.reconciliationId,
    row.raw?.['银行余额'], row.raw?.['金额'], row.raw?.['交易时间'], row.bankStatementAccountId]);
}

function sameSourceCandidates(days) {
  for (const day of days) {
    const groups = new Map();
    for (const event of day.events) {
      const row = event.row;
      if (row.splitGroupId || !['income','expense'].includes(row.flow) || postingKind(row) !== 'posting') continue;
      const name = String(row.merchant || '').trim().normalize('NFKC').toLowerCase();
      if (!name || name === '未命名交易') continue;
      const key = JSON.stringify([event.time, event.amount, name, row.source]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    for (const rows of groups.values()) {
      if (rows.length < 2) continue;
      const byOrder = new Map();
      for (const row of rows) {
        const order = row.externalId || row.raw?.['商户订单号'] || row.raw?.['商户单号'] || '';
        if (!byOrder.has(order)) byOrder.set(order, []);
        byOrder.get(order).push(row);
      }
      // Independent order numbers outweigh a coincidentally identical time.
      const candidates = byOrder.has('') ? [rows] : [...byOrder.values()];
      for (const group of candidates) if (group.length > 1) day.issues.push({ kind:'duplicate', rows:group });
    }
  }
}

export function analyzeReconciliation(ledger, { accountId, month, today }, rules) {
  const account = ledger.accounts.find(a => a.id === accountId && !a.qzSandbox);
  const from = month + '-01';
  if (!account || !asDate(from) || !asDate(today) || from > today) return null;
  const monthEnd = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).toISOString().slice(0, 10);
  const to = monthEnd > today ? today : monthEnd;
  const calendar = new Map();
  for (let i = 1; i <= Number(to.slice(-2)); i++) {
    const date = month + '-' + String(i).padStart(2, '0');
    calendar.set(date, { date, events:[], evidence:[], issues:[], opening:0, net:0 });
  }
  const days = [...calendar.values()];
  const current = [], own = new Set(), byId = new Map();
  const links = new Map();
  // During the same pass, track only months which the user has reviewed.
  // A correction in January can change February's opening even if not a
  // single February entry was edited. Do not rescan the ledger per month.
  const allHistory = (Array.isArray(ledger.qz?.reconciliation?.history) ? ledger.qz.reconciliation.history : [])
    .filter(h => h?.accountId === accountId && h.date <= today);
  const verified = new Map();
  for (const h of allHistory) if (h.type === 'verify' && !h.undoneAt) verified.set(h.month,h);
  const tracked = new Map([[month,[]]]);
  for (const key of verified.keys()) tracked.set(key,[]);
  const monthly = new Map();
  const linked = new Map((ledger.statementLinks || []).filter(link => link?.transactionId).map(link => [link.transactionId,null]));
  if (!account.openingDate || account.openingDate <= today) {
    monthly.set(account.openingDate?.slice(0,7) || '', cents(account.openingBalance));
    if (calendar.has(account.openingDate)) calendar.get(account.openingDate).opening = cents(account.openingBalance);
  }
  for (const row of ledger.transactions) {
    if (row.qzSandbox) continue;
    const day = calendar.get(row.date);
    if (day) { current.push(row); byId.set(row.id, row); }
    const period = row.date.slice(0,7);
    const debit = matches(account, row.accountId, row.account, row.currency);
    const credit = rules.flowOf(row) === 'transfer' && matches(account, row.targetAccountId, row.targetAccount, row.targetCurrency || row.currency);
    if ((row.bankStatementAccountId ? row.bankStatementAccountId === account.id : debit) && number(row.raw?.['银行余额']) != null) {
      const evidence = original(row, account);
      const originalPeriod = evidence.date.slice(0,7);
      if (evidence.date <= today && (originalPeriod !== period || row.date > today || (!debit && !credit))) {
        tracked.get(originalPeriod)?.push(entryMarker(row));
      }
      const here = calendar.get(evidence.date);
      if (here) {
        here.evidence.push(evidence);
        if (!debit) here.issues.push({ kind:'elsewhere', rows:[row], expected:evidence.amount });
        if (evidence.date !== row.date) here.issues.push({ kind:'date', rows:[row] });
        if (evidence.amount != null && cents(row.amount) !== evidence.amount) here.issues.push({ kind:'amount', rows:[row], expected:evidence.amount });
      }
    }
    if (!debit && !credit) continue;
    if (row.date > today) continue;
    const amount = (debit ? cents(row.amount) : 0) + (credit ? cents(row.targetAmount ?? Math.abs(row.amount)) : 0);
    monthly.set(period, (monthly.get(period) || 0) + amount);
    tracked.get(period)?.push(entryMarker(row));
    if (linked.has(row.id)) linked.set(row.id,period);
    if (!day) continue;
    own.add(row.id);
    day.events.push({ id:row.id, time:clock(row.time), row, amount });
  }

  for (const link of ledger.statementLinks || []) {
    if (!link?.transactionId) continue;
    const e = link.crossSource;
    const row = byId.get(link.transactionId);
    const bank = e?.bankAccountId === account.id && e.currency === account.currency && number(e.bankBalance) != null;
    const period = linked.get(link.transactionId);
    const originalPeriod = bank && e.date <= today ? e.date.slice(0,7) : null;
    const signature = () => marker([link.id, link.transactionId, link.fingerprint, e]);
    tracked.get(period)?.push(signature());
    if (period !== originalPeriod) tracked.get(originalPeriod)?.push(signature());
    if (!row && !calendar.has(e?.date)) continue;
    if (!bank && !own.has(link.transactionId)) continue;
    if (bank && calendar.has(e.date)) {
      const day = calendar.get(e.date);
      const evidence = evidenceFor(row, e, e.source, e.rowId);
      day.evidence.push(evidence);
      if (!own.has(link.transactionId)) day.issues.push({ kind:'elsewhere', rows:row ? [row] : [], expected:evidence.amount });
    }
    if (!row) continue;
    if (!links.has(row.id)) links.set(row.id, []);
    links.get(row.id).push(link);
    const old = link.snapshot;
    if (old && (old.accountId !== (row.accountId || '') || old.date !== row.date || old.currency !== row.currency ||
        cents(old.amount) !== cents(row.amount) || old.flow !== row.flow || old.time !== row.time ||
        old.merchant !== row.merchant || old.targetAccountId !== (row.targetAccountId || '') ||
        cents(old.targetAmount) !== cents(row.targetAmount))) {
      calendar.get(row.date).issues.push({ kind:'linkChanged', rows:[row] });
    }
  }

  sameSourceCandidates(days);
  // Use the same rules as the import preview, including conflicting card
  // tails, refunds and already linked rows. Suggestions do not modify books.
  const cross = matchSources(current, { accounts: ledger.accounts, statementLinks:ledger.statementLinks });
  for (const group of cross.groups) {
    const peers = group.options.map(o => o.target).filter(row => own.has(row.id) || own.has(group.row.id));
    if (peers.length) calendar.get(group.row.date).issues.push({ kind:'cross', rows:[group.row, ...peers] });
  }

  const staleMonths = [];
  let prior = 0, opening = 0, fingerprint = '';
  for (const key of [...new Set([...monthly.keys(), ...tracked.keys()])].sort()) {
    if (tracked.has(key)) {
      const stamp = marker([account.id, account.currency, account.openingDate, account.openingBalance, prior, tracked.get(key).sort()]);
      if (key === month) { opening = prior; fingerprint = stamp; }
      if (verified.has(key) && verified.get(key).fingerprint !== stamp) staleMonths.push(key);
    }
    prior += monthly.get(key) || 0;
  }
  let balance = opening, lastDelta = 0;
  for (const day of days) {
    balance += day.opening;
    day.start = balance;
    day.events.sort(compare);
    day.evidence.sort(compare);
    checkIntraday(day);
    const observed = closingEvidence(day.evidence);
    day.observed = observed;
    day.atBank = balance;
    for (const event of day.events) {
      day.net += event.amount;
      balance += event.amount;
      event.balance = balance;
      if (observed && event.time <= observed.time) day.atBank = balance;
    }
    day.balance = balance;
    day.delta = observed ? observed.balance - day.atBank : null;
    if (day.evidence.length && !observed) day.issues.push({ kind:'ambiguous', rows:[] });
    if (observed) {
      const step = day.delta - lastDelta;
      if (step && day.delta) {
        const possible = day.events.filter(ev => ev.amount === -step && ev.time <= observed.time &&
          !ev.row.raw?.['银行余额'] && !ev.row.splitGroupId && ev.row.flow !== 'balance');
        day.issues.push({ kind:possible.length ? 'extra' : 'gap', rows:possible.map(ev => ev.row), expected:step });
      }
      lastDelta = day.delta;
    }
  }
  const history = allHistory.filter(h => h.month === month).reverse();
  const undoable = new Set(history.filter(h => canUndo(ledger, h, {byId,linked})).map(h => h.id));
  const verification = verified.get(month);
  const stale = staleMonths.includes(month);
  const checked = days.filter(d => d.observed);
  return { account, from, month, to, days, opening, balance, links, count:own.size, fingerprint,
    history, undoable, verification, stale, staleMonths, checked, mismatches:checked.filter(d => d.delta !== 0 || d.issues.some(i => i.kind === 'intraday')),
    issues:days.flatMap(d => d.issues.map(issue => ({ ...issue, date:d.date }))) };
}

function records(ledger) {
  ledger.qz ||= {};
  ledger.qz.reconciliation ||= {};
  ledger.qz.reconciliation.history ||= [];
  return ledger.qz.reconciliation.history;
}

export function recordCheck(ledger, report, { date, actual, note='', digits=2, newId, now, error, time='23:59:59' }, rules) {
  const live = analyzeReconciliation(ledger, { accountId:report.account.id, month:report.month, today:rules.today() }, rules);
  if (!live || live.account.hidden || live.fingerprint !== report.fingerprint || live.to !== report.to ||
      live.history[0]?.id !== report.history[0]?.id) throw Error(error);
  const day = live.days.find(d => d.date === date);
  if (!day || (time !== '23:59:59' && time !== day.observed?.time)) throw Error(error);
  const before = (time === '23:59:59' ? day.balance : day.atBank) / 100;
  const result = computeReconciliation({ currentBalance:before, actualRaw:actual, digits });
  if (!result.ok || result.currentBalance !== before || Math.abs(result.delta) >= 1e12) throw Error(error);
  const id = newId('reconcile');
  const record = { id, accountId:live.account.id, month:live.month, date, at:now, type:'verify', currency:live.account.currency,
    actual:result.actualBalance, before, fingerprint:live.fingerprint, note:note.trim().slice(0,200), entryId:'', undoneAt:'' };
  if (result.deltaMinor) {
    const entry = buildReconciliationEntry({ account:live.account, reconciliation:result, date, clock:time, note, newId, normalize:rules.normalize });
    entry.reconciliationId = id;
    ledger.transactions.push(entry);
    record.type = 'adjust';
    record.entryId = entry.id;
    record.fingerprint = entryMarker(entry);
  } else if (date !== live.to || time !== '23:59:59') {
    throw Error(error);
  }
  records(ledger).push(record);
  return record;
}

export function canUndo(ledger, record, index) {
  if (!record || record.undoneAt) return false;
  if (record.type === 'verify') return true;
  const entry = index ? index.byId.get(record.entryId) : ledger.transactions.find(row => row.id === record.entryId);
  return record.type === 'adjust' && Boolean(entry) && entry.flow === 'balance' && !entry.qzSandbox &&
    entry.accountId === record.accountId && entry.reconciliationId === record.id && entryMarker(entry) === record.fingerprint &&
    !(index ? index.linked.has(entry.id) : ledger.statementLinks?.some(link => link?.transactionId === entry.id));
}

export function undoCheck(ledger, id, now, error) {
  const history = records(ledger);
  const record = history.find(h => h.id === id);
  if (!canUndo(ledger, record) || !ledger.accounts.some(a => a.id === record.accountId && !a.hidden && !a.qzSandbox)) throw Error(error);
  if (record.type === 'adjust') {
    const index = ledger.transactions.findIndex(row => row.id === record.entryId);
    ledger.transactions.splice(index, 1);
  }
  record.undoneAt = now;
}
