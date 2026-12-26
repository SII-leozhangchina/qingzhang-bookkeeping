// Recurring expense discovery. Suggestions are derived from ledger evidence. Only
// explicit choices are saved, and a schedule never creates a ledger transaction.
import { normMerchantKey, buildTemplateFromEntry } from './_entry-assist.js';
import { dateOK, plusDays, normalizeRecurring } from './_schedule.js';

const periods = {
  weekly:    { months: 0, tolerance: 1, min: 3, factor: 52 },
  monthly:   { months: 1, tolerance: 3, min: 3, factor: 12 },
  quarterly: { months: 3, tolerance: 3, min: 2, factor: 4 },
  yearly:    { months: 12, tolerance: 5, min: 2, factor: 1 },
};
const day = 86400000;
const stamp = s => Date.parse(s + 'T00:00:00Z') / day;
const iso = n => new Date(n * day).toISOString().slice(0, 10);
const price = row => Math.round(Math.abs(row.amount) * 100);
const merchantKey = name => normMerchantKey(name).normalize('NFKC');
const groupKey = row => JSON.stringify([merchantKey(row.merchant), row.currency, row.accountId || '']);
const compare = (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id);
const choices = ledger => Array.isArray(ledger.qz?.subscriptions?.items) ? ledger.qz.subscriptions.items : [];
const byKey = (map, key, value) => {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
};

// Price can change on the second annual renewal. Require explicit evidence
// in both descriptions in that case, not just a coincidental date match.
function renewalHint(row) {
  return /订阅|会员|续费|包月|包年|季卡|年卡|subscription|renewal|auto.?renew/i.test(
    [row.category, row.merchant, row.note, row.raw?.['商品'], row.raw?.['商品名称']].join(' '));
}

function advance(first, cadence, n, targetDay = Number(first.slice(-2))) {
  if (cadence === 'weekly') return stamp(first) + 7 * n;
  const y = Number(first.slice(0, 4)), m = Number(first.slice(5, 7)) - 1 + periods[cadence].months * n;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(targetDay, lastDay)) / day;
}

function eligibleGroups(ledger, today) {
  const hidden = new Set((ledger.accounts || []).filter(a => a.hidden || a.qzSandbox).map(a => a.id));
  const groups = new Map();
  const dates = new Map();
  for (const row of ledger.transactions || []) {
    if (!row?.id || row.flow !== 'expense' || row.qzSandbox || hidden.has(row.accountId) ||
        row.amount >= 0 || !Number.isFinite(row.amount) || !price(row) || row.splitGroupId ||
        row.date > today || row.role === 'refund' || row.reviewType === 'refund' ||
        row.category === '退款' || !/^[A-Z]{3}$/.test(row.currency)) continue;
    if (!dates.has(row.date)) dates.set(row.date, dateOK(row.date));
    if (!dates.get(row.date)) continue;
    const name = merchantKey(row.merchant);
    if (!name || name === '未命名交易') continue;
    byKey(groups, JSON.stringify([name, row.currency, row.accountId || '']), row);
  }
  for (const rows of groups.values()) rows.sort(compare);
  return groups;
}

// Build parallel sequences for the same merchant. At each date assign the
// strongest pairs first, so a cheaper plan cannot consume another plan's row.
function chains(entries, cadence) {
  const { tolerance, min } = periods[cadence];
  const due = new Map(), sequences = [];
  for (const [date, events] of entries) {
    const now = stamp(date), pairs = [];
    for (let k = -tolerance; k <= tolerance; k++) {
      for (const seq of due.get(now + k) || []) {
        if (seq.next !== now + k) continue;
        const prev = seq.rows.at(-1);
        for (const event of events) {
          const cur = event.row;
          if (cur.templateId && prev.templateId && cur.templateId !== prev.templateId) continue;
          const ratio = Math.abs(price(cur) - price(prev)) / price(prev);
          const linked = cur.templateId && cur.templateId === prev.templateId;
          if (!linked && ratio > (k === 0 && seq.rows.length >= 2 ? 1 : 0.6)) continue;
          pairs.push({ seq, event, rank: (linked ? -100 : ratio ? 10 + ratio : 0) + Math.abs(k) });
        }
      }
    }
    const used = new Set();
    const append = (seq, event) => {
      used.add(event);
      seq.rows.push(event.row);
      for (const found of event.extras) seq.extras.push(found);
      seq.next = advance(seq.rows[0].date, cadence, seq.rows.length);
      byKey(due, seq.next, seq);
    };
    for (const { seq, event } of pairs.sort((a,b) => a.rank - b.rank)) {
      if (!used.has(event) && seq.next <= now + tolerance) append(seq, event);
    }
    for (const event of events) {
      if (used.has(event)) continue;
      const seq = { cadence, rows: [], extras: [] };
      sequences.push(seq);
      append(seq, event);
    }
  }
  return sequences.filter(({ rows }) => {
    if (rows.length < min) return false;
    // Two distant purchases with different prices are weak evidence.
    const prices = new Set(rows.map(price));
    return prices.size < rows.length || rows.every(renewalHint) ||
      rows.every(row => row.templateId && row.templateId === rows[0].templateId);
  });
}

function discover(rows) {
  if (rows.length < 2) return [];
  const byDay = new Map();
  for (const row of rows) {
    const entries = byDay.get(row.date) || new Map();
    const key = price(row);
    if (entries.has(key)) entries.get(key).extras.push(row);
    else entries.set(key, { row, extras: [] });
    byDay.set(row.date, entries);
  }
  // Daily spending and large merchant batches would otherwise form spurious
  // weekly sequences. Never compare all pairs in an unbounded day of rows.
  const days = stamp(rows.at(-1).date) - stamp(rows[0].date);
  if (byDay.size > Math.max(3, (days / 7 + 1) * 2)) return [];
  // At least one price recurs, or the charges were entered with a plan.
  if (rows.length === new Set(rows.map(price)).size && !rows.some(r => r.templateId || renewalHint(r))) return [];
  const entries = [...byDay].filter(([, m]) => m.size <= 12).map(([d, m]) => [d, [...m.values()]]);
  if (entries.length < 2) return [];
  const candidates = [];
  for (const [cadence, spec] of Object.entries(periods)) {
    if (entries.length < spec.min || days < (spec.months * 28 || 7) * (spec.min - 1) - spec.tolerance) continue;
    candidates.push(...chains(entries, cadence));
  }
  const used = new Set();
  const byAmount = new Map();
  for (const row of rows) byKey(byAmount, price(row), row);
  return candidates.sort((a, b) => b.rows.length - a.rows.length).filter(s => {
    if (s.rows.some(row => used.has(row.id))) return false;
    // Reject accidental matches within a much denser set of same-price buys.
    const prices = new Set(s.rows.map(price));
    let similar = 0;
    for (const amount of prices) {
      for (const row of byAmount.get(amount)) {
        if (row.date >= s.rows[0].date && row.date <= s.rows.at(-1).date) similar++;
      }
    }
    if (similar > 2 * s.rows.length + s.extras.length) return false;
    for (const row of s.rows) used.add(row.id);
    return true;
  });
}

function inferSchedule(rows, cadence) {
  const first = rows[0].date;
  if (cadence === 'weekly') return { cadence, startDate: first, weekday: new Date(first).getUTCDay() };
  // Month ends clamp rather than drifting from the 31st to the 28th.
  const votes = new Map();
  for (const row of rows) {
    const d = Number(row.date.slice(-2));
    const key = plusDays(row.date, 1).endsWith('-01') ? 31 : d;
    votes.set(key, (votes.get(key) || 0) + 1);
  }
  const dayOfMonth = [...votes].sort((a,b) => b[1] - a[1])[0][0];
  return { cadence, startDate: first, dayOfMonth };
}

function templateScore(template, series) {
  const { entry, id } = template;
  if (series.rows.some(row => row.templateId === id)) return series.stale ? 90 : 100;
  if (template.subscriptionAnchorId && series.rows.some(r => r.id === template.subscriptionAnchorId)) return 85;
  if (entry.accountId && entry.accountId !== series.accountId) return 0;
  if (merchantKey(entry.merchant) !== merchantKey(series.merchant) || entry.currency !== series.currency) return 0;
  const schedule = normalizeRecurring(template.recurring);
  if (schedule?.cadence !== series.cadence || !series.rows.some(row => price(row) === price(entry))) return 0;
  if (series.cadence === 'weekly') {
    const diff = Math.abs(schedule.weekday - series.schedule.weekday);
    if (Math.min(diff, 7 - diff) > 1) return 0;
  } else {
    const month = date => Number(date.slice(5, 7));
    if (schedule.startDate && (month(schedule.startDate) - month(series.schedule.startDate)) % periods[series.cadence].months) return 0;
    if (Math.abs(schedule.dayOfMonth - series.schedule.dayOfMonth) > 3) return 0;
  }
  return (series.stale ? 1 : 8) + (entry.accountId ? 2 : 0) + (price(entry) === price(series) ? 4 : 0);
}

function linkTemplates(items, templates) {
  const pairs = [];
  for (const template of templates) {
    if (!template?.id || template.entry?.flow !== 'expense' || template.entry.qzSandbox || !normalizeRecurring(template.recurring)) continue;
    for (const item of items) {
      const score = templateScore(template, item);
      if (score) pairs.push({ score, template, item });
    }
  }
  const used = new Set();
  for (const { template, item } of pairs.sort((a,b) => b.score - a.score)) {
    if (used.has(template.id)) continue;
    if (item.template) { item.duplicateTemplate = true; used.add(template.id); continue; }
    item.template = template;
    item.name = String(template.name || item.name);
    used.add(template.id);
  }
}

function seriesFor(group, series, today) {
  const { rows, extras, cadence } = series;
  const last = rows.at(-1), prev = rows.at(-2);
  const schedule = inferSchedule(rows, cadence);
  const next = advance(schedule.startDate, cadence, rows.length, schedule.dayOfMonth);
  const amount = price(last) / 100;
  const previous = price(prev) / 100;
  const grace = { weekly: 3, monthly: 9, quarterly: 14, yearly: 30 }[cadence];
  return {
    group, rows, extras, schedule, cadence, nextDate: iso(next),
    stale: stamp(today) > next + grace,
    name: last.merchant, merchant: last.merchant, currency: last.currency, accountId: last.accountId || '',
    amount, previous, increase: amount > previous,
  };
}

function applyChoice(record, items, group, library, today) {
  let item = items.find(s => !s.record && s.rows.some(r => r.id === record.anchorId));
  const matching = row => record.templateId && row.templateId === record.templateId ||
    (price(row) === price(record) && !row.templateId);
  // A missing month can split the same service into two sequences. Keep
  // watching after the gap, without merging a parallel plan with a different
  // billing day or one already running when the user marked cancellation.
  if (dateOK(record.anchorDate)) {
    for (const next of [...items]) {
      if (next === item || next.record || next.cadence !== record.cadence || next.rows[0].date <= record.date || !next.rows.some(matching)) continue;
      const anchor = record.anchorDate;
      const start = next.rows[0].date;
      const months = (Number(start.slice(0,4)) - Number(anchor.slice(0,4))) * 12 +
        Number(start.slice(5,7)) - Number(anchor.slice(5,7));
      const period = periods[next.cadence];
      const steps = period.months ? Math.round(months / period.months) : Math.round((stamp(start) - stamp(anchor)) / 7);
      if (steps <= 0 || Math.abs(advance(anchor, next.cadence, steps) - stamp(start)) > period.tolerance) continue;
      if (!item) item = next;
      else {
        item.rows.push(...next.rows);
        for (const found of next.extras) item.extras.push(found);
        items.splice(items.indexOf(next), 1);
      }
    }
  }
  if (!item) {
    // Keep the user's decision available even after an import is undone.
    item = {
      ...record, group: groupKey(record), rows: group.filter(r => r.id === record.anchorId),
      extras: [], template: record.templateId && library.find(t => t?.id === record.templateId),
    };
    items.push(item);
  }
  item.record = record;
  if (record.status === 'cancelled') {
    const own = new Set(item.rows);
    const other = new Set(items.filter(i => i !== item).flatMap(i => i.rows));
    item.postCancel = group.filter(r => r.date > record.date && r.date <= today &&
      (own.has(r) || (matching(r) && !other.has(r))));
  }
}

export function subscriptionReport(ledger, today) {
  if (!ledger || !dateOK(today)) return [];
  const groups = eligibleGroups(ledger, today);
  const decisions = new Map();
  for (const rec of choices(ledger)) {
    if (rec?.id && ['cancelled','ignored'].includes(rec.status) && typeof rec.name === 'string' &&
        dateOK(rec.date) && Object.hasOwn(periods, rec.cadence)) byKey(decisions, groupKey(rec), rec);
  }
  const list = [];
  for (const key of new Set([...groups.keys(), ...decisions.keys()])) {
    const rows = groups.get(key) || [];
    const items = discover(rows).map(series => seriesFor(key, series, today));
    for (const rec of decisions.get(key) || []) applyChoice(rec, items, rows, ledger.templates || [], today);
    list.push(...items);
  }
  linkTemplates(list.filter(i => !i.record), ledger.templates || []);
  const parallels = new Map();
  for (const item of list) {
    const schedule = item.template?.recurring;
    const stopped = schedule?.paused || (schedule?.endDate && schedule.endDate < today);
    item.state = item.record?.status || (stopped ? 'stopped' : item.template ? 'planned' : item.stale ? 'stale' : 'new');
    item.active = item.state === 'new' || item.state === 'planned';
    item.annual = item.active ? Math.round(item.amount * 100) * periods[item.cadence].factor / 100 : 0;
    if (item.active) byKey(parallels, JSON.stringify([merchantKey(item.merchant), item.currency, item.cadence, item.amount]), item);
  }
  for (const peers of parallels.values()) {
    for (const item of peers) {
      item.peers = [];
      for (const p of peers) {
        if (p !== item && p.rows[0].date <= item.rows.at(-1).date && item.rows[0].date <= p.rows.at(-1).date) item.peers.push(p);
        if (item.peers.length === 4) break;
      }
    }
  }
  for (const item of list) {
    item.duplicate = Boolean(item.extras.length || item.peers?.length || item.duplicateTemplate);
    item.alert = Boolean(item.postCancel?.length || (item.active && (item.increase || item.duplicate)));
  }
  return list.sort((a, b) => Number(b.alert) - Number(a.alert) || Number(b.active) - Number(a.active)
    || (a.nextDate || a.record.date).localeCompare(b.nextDate || b.record.date) || a.name.localeCompare(b.name));
}

export function countSubscriptionAlerts(ledger, today) {
  return subscriptionReport(ledger, today).filter(s => s.alert).length;
}

export function subscriptionTotals(items, convert = amount => amount) {
  let annual = 0;
  const currencies = new Map(), missing = new Set();
  for (const item of items) {
    if (!item.active) continue;
    currencies.set(item.currency, (currencies.get(item.currency) || 0) + Math.round(item.annual * 100));
    const total = convert(item.annual, item.currency);
    if (!Number.isFinite(total)) missing.add(item.currency);
    else annual += total;
  }
  return { annual, monthly: annual / 12, missing: [...missing], currencies: [...currencies].map(([currency, cents]) => ({currency, total:cents / 100})) };
}

export function subscriptionTemplate(item, id) {
  const entry = item.rows.at(-1);
  const template = buildTemplateFromEntry({ ...entry, note: '', tags: [] },
    { id, name: item.name, recurring: item.schedule });
  template.subscriptionAnchorId = entry.id;
  return template;
}

export function subscriptionDecision(item, id, status, date) {
  const anchor = item.rows.at(-1);
  const record = { id, status, date, merchant: item.merchant, name: item.name, currency: item.currency,
    accountId: item.accountId, cadence: item.cadence, amount: item.amount, anchorId: anchor.id, anchorDate: anchor.date };
  if (item.template && status === 'cancelled') {
    record.templateId = item.template.id;
    const schedule = item.template.recurring;
    if (schedule.endDate) record.previousEndDate = schedule.endDate;
    if (schedule.startDate >= date) record.pausedByCancellation = true;
  }
  return record;
}

// Keep the decision and plan change in one revision. Never overwrite a change
// made later in the calendar, even if the original cancellation is restored.
export function setCancellation(draft, record, restore = false) {
  const list = choices(draft);
  draft.qz.subscriptions = { ...draft.qz.subscriptions, items: restore
    ? list.filter(r => r.id !== record.id)
    : [...list, record] };
  if (!record.templateId) return;
  const schedule = draft.templates.find(t => t?.id === record.templateId)?.recurring;
  if (!schedule) return;
  const end = plusDays(record.date, -1);
  if (record.pausedByCancellation) {
    if (restore) delete schedule.paused;
    else schedule.paused = true;
  } else if (!restore) schedule.endDate = end;
  else if (schedule.endDate === end) {
    if (record.previousEndDate) schedule.endDate = record.previousEndDate;
    else delete schedule.endDate;
  }
}
