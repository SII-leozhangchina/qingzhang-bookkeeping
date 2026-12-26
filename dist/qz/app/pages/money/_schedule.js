// Recurrence is evaluated on calendar dates. A ledger row can settle one occurrence only.
const DAY = 86400000;
const steps = { monthly: 1, quarterly: 3, yearly: 12 };
const stamp = date => Date.parse(date + 'T00:00:00Z');
const iso = ms => new Date(ms).toISOString().slice(0, 10);
export const plusDays = (date, n) => iso(stamp(date) + n * DAY);
export const dateOK = value => /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(stamp(value)) && iso(stamp(value)) === value;
const monthIndex = d => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
const dayAt = (index, day) => {
  const last = new Date(Date.UTC(Math.floor(index / 12), index % 12 + 1, 0)).getUTCDate();
  return iso(Date.UTC(Math.floor(index / 12), index % 12, Math.min(day, last)));
};
const bounded = (value, fallback, min, max) => {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? Math.max(min, Math.min(n, max)) : fallback;
};
export function normalizeRecurring(input, fallbackDate = '') {
  if (!input || !['weekly','monthly','quarterly','yearly'].includes(input.cadence)) return null;
  const { cadence } = input;
  const start = dateOK(input.startDate) ? input.startDate : '';
  const ref = start || (dateOK(fallbackDate) ? fallbackDate : '');
  const s = { cadence };
  if (cadence === 'weekly') s.weekday = bounded(input.weekday, ref ? new Date(stamp(ref)).getUTCDay() : 1, 0, 6);
  else s.dayOfMonth = bounded(input.dayOfMonth, ref ? Number(ref.slice(-2)) : 1, 1, 31);
  if (start) s.startDate = start;
  if (steps[cadence] > 1) {
    if (!ref) return null;
    s.startDate = ref;
  }
  if (dateOK(input.endDate)) s.endDate = input.endDate;
  if (input.paused === true) s.paused = true;
  return s;
}

function occurrences(template, from, to, result) {
  const s = normalizeRecurring(template.recurring);
  if (!s || s.paused) return;
  const start = s.startDate > from ? s.startDate : from;
  const end = s.endDate && s.endDate < to ? s.endDate : to;
  if (start > end) return;
  const push = (dueDate, first, last) => {
    if (dueDate >= start && dueDate <= end)
      result.push({ template, dueDate, first, last, matched: null, schedule:s });
  };
  if (s.cadence === 'weekly') {
    const offset = (s.weekday - new Date(stamp(start)).getUTCDay() + 7) % 7;
    for (let d = plusDays(start, offset); d <= end; d = plusDays(d, 7)) push(d, d, plusDays(d, 6));
    return;
  }
  const interval = steps[s.cadence];
  const anchor = monthIndex(s.startDate || start);
  for (let m = monthIndex(start); m <= monthIndex(end); m++) {
    if ((m - anchor) % interval === 0) push(dayAt(m, s.dayOfMonth), dayAt(m, 1), dayAt(m, 31));
  }
}

const clean = value => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
const amountKey = row => Math.round(Math.abs(Number(row.amount)) * 100);
const matchKey = row => [row.flow, row.currency, amountKey(row)].join('|');
function matches(item, row) {
  const e = item.template.entry;
  if (row.date < item.first || row.date > item.last || row.flow !== e.flow || row.currency !== e.currency) return false;
  if (row.templateId) return row.templateId === item.template.id;
  if (e.accountId && row.accountId && row.accountId !== e.accountId) return false;
  if (e.targetAccountId && row.targetAccountId !== e.targetAccountId) return false;
  if (e.category && row.category !== e.category) return false;
  const name = clean(e.merchant);
  return (!name || name === '未命名交易' || name === clean(row.merchant))
    && amountKey(e) === amountKey(row) && Math.abs(stamp(row.date) - stamp(item.dueDate)) <= 6 * DAY;
}

export function scheduledItems(templates, rows, from, to) {
  const result = [];
  if (!dateOK(from) || !dateOK(to) || to < from) return result;
  for (const tpl of templates) if (tpl?.id && tpl.entry && !tpl.entry.qzSandbox) occurrences(tpl, from, to, result);
  if (!result.length) return result;
  const pool = new Map();
  const earliest = from.slice(0,7) + '-01', latest = [plusDays(to, 6), dayAt(monthIndex(to), 31)].sort().at(-1);
  const keys = new Set(result.flatMap(item => ['id:' + item.template.id, matchKey(item.template.entry)]));
  for (const row of rows) {
    if (!row || row.qzSandbox || row.date < earliest || row.date > latest) continue;
    const key = row.templateId ? 'id:' + row.templateId : matchKey(row);
    if (!keys.has(key)) continue;
    if (!pool.has(key)) pool.set(key, []);
    pool.get(key).push(row);
  }
  const pairs = [];
  for (const item of result) {
    for (const key of ['id:' + item.template.id, matchKey(item.template.entry)]) {
      for (const row of pool.get(key) || []) {
        if (matches(item, row)) pairs.push({item, row, rank: (row.templateId ? 0 : 100)
          + Math.abs(stamp(row.date) - stamp(item.dueDate)) / DAY
          + (row.accountId && item.template.entry.accountId === row.accountId ? 0 : 0.5)});
      }
    }
  }
  const used = new Set();
  for (const { item, row } of pairs.sort((a,b) => a.rank - b.rank)) {
    if (item.matched || used.has(row)) continue;
    item.matched = row;
    used.add(row);
  }
  return result.sort((a,b) => a.dueDate.localeCompare(b.dueDate));
}

// Weekly cycles start on the chosen weekday. Month-based cycles cover their due month.
export function recurringStatuses(templates, rows, today) {
  const map = new Map();
  if (!dateOK(today)) return map;
  const month = today.slice(0,7) + '-01';
  const week = plusDays(today, -6);
  const items = scheduledItems(templates, rows, week < month ? week : month, dayAt(monthIndex(today), 31));
  for (const {template, dueDate, schedule, matched} of items) {
    if (schedule.cadence === 'weekly' ? dueDate < week || dueDate > today : dueDate < month) continue;
    const diff = (stamp(dueDate) - stamp(today)) / DAY;
    map.set(template.id, { ...schedule, dueDate, logged: Boolean(matched), dueToday: !matched && !diff,
      overdue: !matched && diff < 0, dueSoon: !matched && diff > 0 && diff <= 5, due: !matched && diff <= 5 });
  }
  return map;
}
