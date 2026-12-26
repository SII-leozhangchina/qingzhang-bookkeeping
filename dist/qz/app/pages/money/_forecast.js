import { scheduledItems, plusDays } from './_schedule.js';

const cents = value => Math.round((Number(value) || 0) * 100);
const liquid = a => a.kind !== '信用卡' && a.kind !== '投资';
export const activeAccounts = list => list.filter(a => !a.hidden && !a.qzSandbox);
const groupByDay = items => {
  const groups = new Map();
  for (const item of items) {
    if (!groups.has(item.date)) groups.set(item.date, []);
    groups.get(item.date).push(item);
  }
  return groups;
};

/**
 * Today's actual balances already include entries dated today. Following days
 * use booked entries once, replacing their matching estimates. Transfers move
 * money by two independent legs including the actual target currency.
 */
export function forecast({ ledger, today, rules, convert, currency, scope = '', days = 30,
  calendarFrom = today.slice(0,7) + '-01', calendarTo = today, plan = 0, everyday = false }) {
  const accounts = activeAccounts(ledger.accounts || []);
  const individual = accounts.find(a => a.id === scope);
  const included = new Set(accounts.filter(a => individual ? a === individual : scope === '*' || liquid(a)).map(a => a.id));
  const base = individual?.currency || currency;
  const missing = new Set();
  const fx = (n, c, dest = base) => {
    if (!n || c === dest) return n;
    const value = convert(n / 100, c, dest);
    if (!Number.isFinite(value)) { missing.add(c); return 0; }
    return cents(value);
  };
  const actual = (ledger.transactions || []).filter(row => !row.qzSandbox);
  const templates = (ledger.templates || []).filter(t => t?.id && t.entry && t.recurring && !t.entry.qzSandbox);
  const since = plusDays(today, -30);
  const month = today.slice(0, 7);
  const lastDay = new Date(Date.UTC(+today.slice(0,4), +today.slice(5,7), 0)).toISOString().slice(0,10);
  const first = calendarFrom < since ? calendarFrom : since;
  const until = plusDays(today, days - 1);
  const end = [lastDay, calendarTo, until].sort().at(-1);
  // A charge posted early may belong to a later day of this month. Resolve
  // the full matching window even when the selected horizon ends mid-cycle.
  const lastMonthDay = new Date(Date.UTC(+end.slice(0,4), +end.slice(5,7), 0)).toISOString().slice(0,10);
  const items = scheduledItems(templates, actual, plusDays(first, -7), lastMonthDay);
  const matched = new Set(items.map(i => i.matched).filter(Boolean));
  const byId = new Map(accounts.map(a => [a.id, a]));
  const byName = new Map(accounts.map(a => [a.name + '|' + a.currency, a.id]));
  const source = e => e.accountId || byName.get(e.account + '|' + e.currency) || '';
  const target = e => e.targetAccountId || byName.get(e.targetAccount + '|' + (e.targetCurrency || e.currency)) || '';
  const relevant = e => !individual || source(e) === scope || target(e) === scope;
  const events = items.map(item => ({
    date: item.matched?.date || item.dueDate, plannedDate: item.dueDate, template: item.template,
    row: item.matched, entry: item.matched || item.template.entry,
    status: item.matched ? (item.matched.date > today ? 'booked' : 'logged') : item.dueDate < today ? 'overdue' : 'expected',
  })).filter(item => item.date <= end && relevant(item.entry));
  const future = actual.filter(row => row.date > today && row.date <= end);
  for (const row of future) if (!matched.has(row) && relevant(row))
    events.push({date: row.date, row, entry: row, status: 'booked'});
  events.sort((a,b) => a.date.localeCompare(b.date));
  const pending = items.filter(item => !item.matched && item.dueDate >= today && item.dueDate <= end)
    .map(item => ({...item.template.entry, date:item.dueDate, forecast:true}));
  const postings = groupByDay([...future, ...pending]);
  const byDay = groupByDay(events);

  let dailySum = 0, spent = 0, reserved = 0;
  for (const row of actual) {
    if (rules.flowOf(row) !== 'expense' || row.date < since || row.date > lastDay) continue;
    const amount = Math.abs(cents(row.amount));
    if (!scope && row.date.startsWith(month)) {
      if (row.date <= today) spent += fx(amount, row.currency, currency);
      else reserved += fx(amount, row.currency, currency);
    }
    if (everyday && row.date < today && !matched.has(row) &&
      (included.has(source(row)) || (!source(row) && !individual))) dailySum += fx(amount, row.currency);
  }
  for (const e of pending) if (!scope && e.flow === 'expense' && e.date <= lastDay) reserved += fx(Math.abs(cents(e.amount)), e.currency, currency);
  const daily = Math.round(dailySum / 30);
  const budgetLeft = !scope && plan > 0 ? cents(plan) - spent - reserved : null;
  const allowance = budgetLeft === null ? null : Math.max(0, Math.floor(budgetLeft / (+lastDay.slice(-2) - +today.slice(-2) + 1))) / 100;
  const current = rules.balances(accounts, actual, today);
  const balances = new Map(current.map(a => [a.id, cents(a.balance)]));
  let balance = 0, inflow = 0, outflow = 0;
  for (const a of current) if (included.has(a.id)) balance += fx(cents(a.balance), a.currency);
  const initial = balance;
  let lowest = null, beforeIncome = initial, nextIncome = '', opening = 0, unknownAccount = false;
  const timeline = [], warnings = new Map(), upcoming = [];
  const openings = groupByDay(accounts.filter(a => a.openingDate > today).map(a => ({date:a.openingDate, account:a})));
  const changes = (e, day) => {
    const id = source(e);
    const transfer = rules.flowOf(e) === 'transfer';
    const leg = (accountId, amount, cur) => {
      if (accountId && !byId.has(accountId)) { if (e.forecast) unknownAccount = true; return 0; }
      if (accountId && byId.get(accountId).currency !== cur) { unknownAccount = true; return 0; }
      if (accountId) balances.set(accountId, balances.get(accountId) + amount);
      if (accountId ? !included.has(accountId) : individual || transfer) return 0;
      return fx(amount, cur);
    };
    const from = leg(id, cents(e.amount), e.currency);
    const to = transfer ? leg(target(e), e.targetAmount ? cents(e.targetAmount) : Math.abs(cents(e.amount)), e.targetCurrency || e.currency) : 0;
    const move = from + to;
    if (move > 0) day.incoming += move;
    else day.outgoing -= move;
    if (move > 0 && rules.flowOf(e) === 'income') day.hasIncome = true;
  };
  for (let date = today; date <= end; date = plusDays(date, 1)) {
    const day = { date, incoming:0, outgoing:0, opening:0, events:byDay.get(date) || [] };
    for (const {account} of openings.get(date) || []) {
      const amount = cents(account.openingBalance);
      balances.set(account.id, balances.get(account.id) + amount);
      if (included.has(account.id)) day.opening += fx(amount, account.currency);
    }
    for (const entry of postings.get(date) || []) changes(entry, day);
    balance += day.opening + day.incoming - day.outgoing - daily;
    day.balance = balance / 100;
    day.incoming /= 100; day.outgoing /= 100; day.opening /= 100;
    timeline.push(day);
    if (date > until) continue;
    if (!nextIncome && day.hasIncome) nextIncome = date;
    if (!nextIncome) beforeIncome = Math.min(beforeIncome, balance);
    if (!lowest || day.balance < lowest.balance) lowest = day;
    inflow += cents(day.incoming); outflow += cents(day.outgoing); opening += cents(day.opening);
    for (const a of accounts) if (included.has(a.id) && liquid(a) && balances.get(a.id) < 0 && !warnings.has(a.id))
      warnings.set(a.id, {account:a, date, balance:balances.get(a.id) / 100});
    for (const event of day.events) if (event.status !== 'logged') upcoming.push(event);
  }
  return { currency:base, individual, events, byDay, timeline, initial:initial/100, days, until,
    closing:timeline[days - 1].balance, inflow:inflow/100, outflow:outflow/100, opening:opening/100,
    daily:daily/100, nextIncome, beforeIncome:Math.max(0,beforeIncome)/100, lowest, upcoming, warnings:[...warnings.values()],
    missing:[...missing], unknownAccount, reserved:reserved/100, allowance, budgetLeft:budgetLeft === null ? null : budgetLeft/100,
    approximate:accounts.some(a => included.has(a.id) && a.currency !== base) };
}
