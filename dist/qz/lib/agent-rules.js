// Deterministic ledger answers and synchronous sandbox rules. Payment mutations
// run inside the signed-in ledger's revision-locked commit.

const MAX_AMOUNT = 1_000_000_000;
const LOG_LIMIT = 500;
const PAYMENT_PERMISSIONS = Object.freeze({ bill: 'payKnownBills', dues: 'payDues' });
export const LIMIT_KEYS = Object.freeze(['perPayment', 'perDay', 'perMonth']);
export const ASK_FIRST = Object.freeze(['newPayee', 'overLimit', 'groupMoney', 'sharing']);

export class AgentError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const fail = code => { throw new AgentError(code); };
const cents = value => Math.round(value * 100);
const money = value => cents(value) / 100;
const bounded = (rows, row) => [...rows, row].slice(-LOG_LIMIT);
const normalName = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

export function agentAmount(value, { allowZero = false } = {}) {
  if (typeof value === 'string') {
    const text = value.trim();
    if (!/^\d+(?:\.\d{1,2})?$/u.test(text)) fail('invalidAmount');
    value = Number(text);
  }
  if (!Number.isFinite(value) || value < 0 || (value === 0 && !allowZero)
    || value > MAX_AMOUNT || money(value) !== value) fail('invalidAmount');
  return value;
}

function validDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const time = Date.parse(`${day}T12:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day;
}

function validateDate({ day, at }) {
  if (!validDay(day) || typeof at !== 'string' || !Number.isFinite(Date.parse(at))) fail('invalidDate');
}

export function saveAgentPayee(agent, { id, name, limit, alwaysAsk }) {
  name = typeof name === 'string' ? name.trim() : '';
  if (!name || name.length > 100) fail('invalidPayee');
  limit = agentAmount(limit, { allowZero: true });
  const byId = agent.payees.find(payee => payee.id === id);
  const byName = agent.payees.find(payee => normalName(payee.name) === normalName(name));
  if (byId && byName && byId !== byName) fail('duplicatePayee');
  const existing = byId || byName;
  if (!existing && agent.payees.length >= LOG_LIMIT) fail('tooManyPayees');
  const payee = { ...existing, id: existing?.id || id, name, limit, alwaysAsk: alwaysAsk === true };
  agent.payees = existing ? agent.payees.map(item => (item === existing ? payee : item)) : [...agent.payees, payee];
  return payee;
}

// Keep the monthly cents and a day index independent of the visible 500-event
// log, so busy books still enforce spending caps after old rows roll off.
function spendingForMonth(agent, day) {
  const month = day.slice(0, 7);
  const { currency } = agent.limits;
  const stored = agent.spending;
  if (stored?.month === month && stored.currency === currency) return stored;
  const spending = { month, currency, total: 0, days: {} };
  for (const row of agent.activity) {
    const date = row.day || String(row.at).slice(0, 10);
    if (row.kind !== 'payment' || !['done', 'paid', 'approved'].includes(row.status)
      || row.currency !== currency || !validDay(date) || !date.startsWith(month)
      || !Number.isFinite(row.amount) || row.amount <= 0) continue;
    const usage = cents(row.amount);
    spending.total += usage;
    spending.days[date] = (spending.days[date] || 0) + usage;
  }
  return spending;
}

export function agentSpending(agent, day) {
  const usage = spendingForMonth(agent, day);
  return { day: (usage.days[day] || 0) / 100, month: usage.total / 100 };
}

function verifyPermission(agent, kind) {
  if (agent.enabled !== true) fail('paused');
  if (!Object.hasOwn(PAYMENT_PERMISSIONS, kind) || agent.mayDo[PAYMENT_PERMISSIONS[kind]] !== true) fail('forbidden');
}

function reasonsToAsk(agent, { payee, amount, kind, day }) {
  const trusted = agent.payees.find(row => normalName(row.name) === normalName(payee));
  const spent = agentSpending(agent, day);
  const checks = [
    ['newPayee', !trusted],
    ['alwaysAsk', trusted?.alwaysAsk === true],
    ['groupMoney', kind === 'dues'],
    ['perPayment', cents(amount) > cents(agentAmount(agent.limits.perPayment, { allowZero: true }))],
    ['perDay', cents(spent.day) + cents(amount) > cents(agentAmount(agent.limits.perDay, { allowZero: true }))],
    ['perMonth', cents(spent.month) + cents(amount) > cents(agentAmount(agent.limits.perMonth, { allowZero: true }))],
    ['payeeLimit', trusted && cents(amount) > cents(agentAmount(trusted.limit, { allowZero: true }))],
  ];
  // New payees, shared money, and limits always require review, including
  // when an older backup contains a disabled askFirst flag.
  return checks.filter(([, applies]) => applies).map(([reason]) => reason);
}

function pay(draft, request, approved) {
  const { agent, wallet } = draft.qz;
  const { token, network } = agent.wallet;
  const { id, payee, amount, currency, at, day } = request;
  if (currency !== agent.limits.currency) fail('currencyChanged');
  const rate = wallet.rates?.[token]?.[currency];
  if (!Number.isFinite(rate) || rate <= 0) fail('missingRate');
  const tokenAmount = money(amount / rate);
  if (!Number.isFinite(tokenAmount) || tokenAmount <= 0 || tokenAmount > MAX_AMOUNT) fail('invalidAmount');
  const previousBalance = agentAmount(agent.wallet.balance, { allowZero: true });
  if (cents(previousBalance) < cents(tokenAmount)) fail('insufficient');
  const spending = spendingForMonth(agent, day);
  const limitAmount = cents(amount);
  const txnId = `agent-payment-${id}`;
  const record = {
    id, kind: 'payment', status: 'done', at, day, payee, amount, currency,
    tokenAmount, token, network, rate, txnId, approved,
  };
  agent.wallet.balance = (cents(previousBalance) - cents(tokenAmount)) / 100;
  agent.wallet.history = bounded(agent.wallet.history, {
    id, at, day, kind: 'payment', payee, amount: tokenAmount, token, network, fiatAmount: amount, fiatCurrency: currency, txnId,
  });
  agent.activity = bounded(agent.activity, record);
  agent.spending = {
    ...spending, total: spending.total + limitAmount, days: { ...spending.days, [day]: (spending.days[day] || 0) + limitAmount },
  };
  return { ...record, previousBalance };
}

export function requestAgentPayment(draft, { id, payee, amount, kind, day, at }) {
  const { agent } = draft.qz;
  verifyPermission(agent, kind);
  validateDate({ day, at });
  if (typeof id !== 'string' || !id || id.length > 140) fail('invalidRequest');
  if (agent.approvals.some(row => row.id === id) || agent.activity.some(row => row.id === id)
    || draft.transactions.some(row => row.id === `agent-payment-${id}`)) fail('duplicate');
  payee = typeof payee === 'string' ? payee.trim() : '';
  if (!payee || payee.length > 100) fail('invalidPayee');
  amount = agentAmount(amount);
  const reasonList = reasonsToAsk(agent, { payee, amount, kind, day });
  const request = { id, payee, amount, currency: agent.limits.currency, at, day, kind: 'payment', paymentKind: kind };
  if (!reasonList.length) return pay(draft, request, false);

  // Keep pending decisions addressable until the user resolves them.
  if (agent.approvals.filter(row => row.status === 'waiting').length >= LOG_LIMIT) fail('tooManyApprovals');
  const approval = { ...request, status: 'waiting', reasons: reasonList };
  const pending = [...agent.approvals.filter(row => row.status === 'waiting'), approval];
  const closed = agent.approvals.filter(row => row.status !== 'waiting');
  agent.approvals = LOG_LIMIT > pending.length ? [...closed.slice(pending.length - LOG_LIMIT), ...pending] : pending;
  return approval;
}

export function decideAgentPayment(draft, { id, decision, amount, day, at }) {
  const { agent } = draft.qz;
  validateDate({ day, at });
  const request = agent.approvals.find(row => row.id === id && row.kind === 'payment');
  if (!request) fail('invalidRequest');
  if (request.status !== 'waiting') fail('closed');
  if (!['approved', 'declined'].includes(decision)) fail('invalidRequest');
  if (decision === 'declined') {
    const declined = { ...request, status: 'declined', decidedAt: at };
    agent.approvals = agent.approvals.map(row => (row === request ? declined : row));
    return declined;
  }
  verifyPermission(agent, request.paymentKind || 'bill');
  if (draft.transactions.some(row => row.id === `agent-payment-${id}`)) fail('duplicate');
  const result = pay(draft, { ...request, amount: agentAmount(amount ?? request.amount), day, at }, true);
  agent.approvals = agent.approvals.map(row => (row === request
    ? { ...request, status: 'approved', decidedAt: at, paidAmount: result.amount, txnId: result.txnId }
    : row));
  return result;
}

function ledgerPeriod(query, fallback) {
  if (/\btoday\b|今天|今日/u.test(query)) return 'today';
  if (/\blast month\b|上个?月/u.test(query)) return 'lastMonth';
  if (/\bthis month\b|本月|这个月/u.test(query)) return 'thisMonth';
  return fallback;
}

function periodRows(rows, period, day) {
  if (period === 'today') return rows.filter(row => row.date === day);
  if (period === 'all') return rows.filter(row => row.date <= day);
  const month = day.slice(0, 7);
  if (period === 'thisMonth') return rows.filter(row => row.date?.startsWith(month) && row.date <= day);
  const previous = new Date(`${month}-01T12:00:00Z`);
  previous.setUTCMonth(previous.getUTCMonth() - 1);
  const lastMonth = previous.toISOString().slice(0, 7);
  return rows.filter(row => row.date?.startsWith(lastMonth));
}

/** Select local book data only. An unrecognized prompt produces structured help. */
export function answerLedger({ rows, query, day, currency, rates }) {
  query = normalName(query);
  let kind = 'search';
  if (/\b(largest|biggest)\b.*\b(expense|purchase|spend)|最大.*(支出|消费)/u.test(query)) kind = 'largest';
  else if (/\b(spend|spent|spending|expenses?)\b|支出|花了|消费/u.test(query)) kind = 'spending';
  else if (/\b(income|earned|earnings)\b|收入|赚了/u.test(query)) kind = 'income';
  else if (/\b(recent|latest)\b.*\b(entries|activity|transactions?)\b|最近.*(账|交易|记录)/u.test(query)) kind = 'recent';
  const period = ledgerPeriod(query, ['search', 'recent'].includes(kind) ? 'all' : 'thisMonth');
  const ordered = periodRows(rows, period, day)
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.time || '').localeCompare(String(a.time || '')));
  if (kind === 'search') {
    const search = query.replace(/^(?:search(?: for)?|find)\s+|^(?:查找|搜索)\s*/u, '').trim();
    const found = search ? ordered.filter(row => [row.merchant, row.category, row.note, ...(row.tags || [])]
      .some(value => normalName(value).includes(search))) : [];
    return { kind: found.length ? 'search' : 'unsupported', rows: found.slice(0, 5), count: found.length };
  }
  if (kind === 'recent') return { kind: ordered.length ? kind : 'empty', period, count: ordered.length, rows: ordered.slice(0, 5) };

  const flow = kind === 'income' ? 'income' : 'expense';
  const matching = ordered.filter(row => (row.flow || (row.category === '转账' ? 'transfer' : row.amount > 0 ? 'income' : 'expense')) === flow
    && Number.isFinite(row.amount));
  let missingRates = 0;
  let converted = false;
  const amounts = [];
  for (const row of matching) {
    const rate = row.currency === currency ? 1 : rates?.[currency] / rates?.[row.currency];
    if (!Number.isFinite(rate) || rate <= 0) { missingRates++; continue; }
    if (row.currency !== currency) converted = true;
    amounts.push({ row, amount: Math.abs(row.amount) * rate });
  }
  const total = money(amounts.reduce((sum, entry) => sum + entry.amount, 0));
  if (kind === 'largest') amounts.sort((a, b) => b.amount - a.amount);
  return {
    kind: amounts.length ? kind : 'empty', period, currency, total, count: amounts.length, converted, missingRates,
    rows: kind === 'largest' ? amounts.slice(0, 1).map(item => item.row) : [],
  };
}
