// Read-only historical ledger. Build one sparse index per visit, independent
// of the number of days queried. Account matching and transfer legs come from
// the same balanceEvents() as the ledger, including legacy name-only entries.
import { currencyDigits } from '../../../shared/i18n.js';

const FIRST = '0000-00-00';
const FLOWS = ['income', 'expense', 'balance', 'transfer', 'exchange', 'opening'];
const zero = () => ({ income: 0, expense: 0, balance: 0, transfer: 0, exchange: 0, opening: 0 });
const empty = { ...zero(), assets: 0, debt: 0 };

function latest(series, date) {
  let lo = 0, hi = series.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (series[mid].date <= date) lo = mid + 1;
    else hi = mid;
  }
  return series[lo - 1];
}

// Attribution and drill-down must agree about the kind of each movement.
export function assetFlow(txn, rules) {
  const flow = rules.flowOf(txn);
  if (flow === 'transfer' && txn.targetCurrency && txn.targetCurrency !== txn.currency) return 'exchange';
  return flow;
}

export function buildAssetHistory({
  accounts = [], transactions = [], rules, convert, homeCurrency = 'CNY', currency = '', includeHidden = false,
}) {
  const visible = accounts.filter(a => !a.qzSandbox && (includeHidden || !a.hidden));
  const selected = visible.filter(a => !currency || a.currency === currency);
  const display = currency || homeCurrency;
  const rates = selected.map(a => {
    if (a.currency === display) return 1;
    const factor = convert?.(1, a.currency, display);
    return Number.isFinite(factor) && factor > 0 ? factor : null;
  });
  const missing = new Set();
  const days = new Map();
  // All entries are integer cents in their native currency. Value the past
  // consistently with the one available rate table. No invented FX history.
  function add(date, index, cents, flow) {
    if (!cents) return;
    let day = days.get(date);
    if (!day) days.set(date, day = { moves: new Map(), amounts: zero() });
    day.moves.set(index, (day.moves.get(index) || 0) + cents);
    if (rates[index] !== null) day.amounts[flow] += cents * rates[index];
  }
  selected.forEach((account, i) => {
    if (rates[i] === null) missing.add(account.currency);
    add(account.openingDate || FIRST, i, rules.cents(account.openingBalance), 'opening');
  });
  const grouped = new Map();
  for (const txn of transactions) {
    if (txn.qzSandbox) continue;
    const flow = assetFlow(txn, rules);
    if (!grouped.has(flow)) grouped.set(flow, []);
    grouped.get(flow).push(txn);
  }
  for (const [flow, rows] of grouped) {
    for (const event of rules.balanceEvents(selected, rows)) add(event.date, event.index, event.cents, flow);
  }

  const native = selected.map(() => []);
  const totals = [];
  const current = { ...empty };
  const dates = [...days.keys()].sort();
  for (const date of dates) {
    const { moves, amounts } = days.get(date);
    for (const [i, change] of moves) {
      const previous = native[i].at(-1)?.cents || 0;
      const next = previous + change;
      native[i].push({ date, cents: next });
      if (rates[i] === null) continue;
      current.assets += (Math.max(0, next) - Math.max(0, previous)) * rates[i];
      current.debt += (Math.max(0, -next) - Math.max(0, -previous)) * rates[i];
    }
    for (const key of FLOWS) current[key] += amounts[key];
    totals.push({ date, ...current });
  }

  const unit = (10 ** currencyDigits(display)) / 100;
  const rounded = cents => Math.round(cents * unit) || 0;
  const major = amount => amount / (unit * 100);
  const at = date => latest(totals, date) || empty;
  const netUnits = state => rounded(state.assets - state.debt);
  function snapshot(date) {
    const row = at(date), net = netUnits(row), assets = rounded(row.assets);
    return { date, assets: major(assets), debt: major(assets - net), net: major(net) };
  }
  // Signed contributions. A transfer between included accounts cancels,
  // except for differences in the actual currencies exchanged. Separating
  // rounding keeps the bridge exact even for mixed or zero-decimal currencies.
  function period(from, to) {
    const previous = rules.dayOffset(from, -1);
    const start = at(previous), end = at(to);
    const change = netUnits(end) - netUnits(start);
    const impact = {};
    let rest = change;
    for (const flow of FLOWS) {
      const amount = rounded(end[flow] - start[flow]);
      impact[flow] = major(amount);
      rest -= amount;
    }
    impact.rounding = major(rest);
    return { from, to, previous, before: major(netUnits(start)), ...snapshot(to), change: major(change), impact };
  }
  function accountAt(index, date) {
    const cents = latest(native[index], date)?.cents || 0;
    return { balance: cents / 100, converted: rates[index] === null ? null : major(rounded(cents * rates[index])) };
  }
  return {
    visible, selected, display, rates, missing: [...missing],
    hasRate: rates.some(r => r !== null),
    approximate: selected.some((a, i) => rates[i] !== null && a.currency !== display),
    firstDate: dates.find(d => d !== FIRST), snapshot, accountAt, period,
  };
}

// Chart intervals cover the selected range exactly, including empty days and
// partial months. Cap geometry even for very long active histories. Callers
// can still query any single date in constant space via snapshot().
export function assetIntervals(from, to, rules) {
  if (!rules.validDate(from) || !rules.validDate(to) || from > to) return [];
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
  const years = Math.ceil(months / 12);
  const stride = days <= 120 ? 0 : months <= 180 ? 1 : Math.ceil(years / 180) * 12;
  const result = [];
  for (let date = from; date <= to;) {
    let stop = date;
    if (stride) {
      const d = new Date(date + 'T12:00:00Z');
      d.setUTCMonth(d.getUTCMonth() + stride, 0);
      stop = d.getUTCFullYear() > 9999 ? to : d.toISOString().slice(0, 10);
      if (stop > to) stop = to;
    }
    result.push({ from: date, to: stop });
    if (stop === to) break;
    date = rules.dayOffset(stop, 1);
  }
  return result;
}
