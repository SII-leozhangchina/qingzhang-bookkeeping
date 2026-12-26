// dist/qz/app/pages/money/_insights-assist.js — Pure zero-DOM helpers for
// actionable Budgets (per-category rollover, burn-rate month-end forecast, daily
// safe-to-spend) and Reports (period-over-period category movers and recurring
// bill commitments).

import { normalizeRecurring, recurringStatuses } from './_schedule.js';

const round2 = value => Math.round((Number(value) || 0) * 100) / 100;

/**
 * Compute per-category rollover for the current month when rollover is enabled.
 * Only positive unspent surplus from the previous month carries forward.
 */
export function computeCategoryRollover({ basePlan = 0, previousSpent = 0, enabled = false } = {}) {
  const base = Math.max(0, round2(basePlan));
  if (!enabled || base <= 0) return { basePlan: base, carry: 0, effectivePlan: base };
  const prev = Math.max(0, round2(previousSpent));
  const carry = Math.max(0, round2(base - prev));
  return { basePlan: base, carry, effectivePlan: round2(base + carry) };
}

/**
 * Compute daily safe-to-spend pace from remaining budget and remaining days in the month.
 */
export function computeSafeDailyPace({ remaining = 0, daysLeft = 0 } = {}) {
  if (remaining <= 0 || daysLeft <= 0) return 0;
  return round2(remaining / daysLeft);
}

/**
 * Compute month-end spending projection from spend-to-date and elapsed days.
 */
export function computeMonthForecast({ spent = 0, plan = 0, daysElapsed = 0, daysInMonth = 0 } = {}) {
  const cleanSpent = Math.max(0, round2(spent));
  if (cleanSpent <= 0 || daysElapsed < 1 || daysInMonth < 1) return null;
  const elapsed = Math.min(daysElapsed, daysInMonth);
  const dailyRate = round2(cleanSpent / elapsed);
  const projected = round2((cleanSpent / elapsed) * daysInMonth);
  const cleanPlan = Math.max(0, round2(plan));
  const delta = cleanPlan > 0 ? round2(projected - cleanPlan) : null;
  const status = cleanPlan > 0 ? (projected > cleanPlan ? 'over' : 'onTrack') : 'noPlan';
  return { dailyRate, projected, plan: cleanPlan, delta, status };
}

/**
 * Compute biggest spending increases and biggest savings between two periods,
 * including categories that dropped all the way to zero in the current period.
 */
export function computeCategoryMovers({ current = [], previous = [], limit = 4 } = {}) {
  const toMap = input => {
    if (input instanceof Map) return input;
    const map = new Map();
    for (const item of input || []) {
      if (!item?.label) continue;
      map.set(item.label, round2((map.get(item.label) || 0) + (Number(item.amount) || 0)));
    }
    return map;
  };
  const nowMap = toMap(current);
  const prevMap = toMap(previous);
  const labels = [...new Set([...nowMap.keys(), ...prevMap.keys()])];
  const all = [];

  for (const label of labels) {
    const currVal = round2(nowMap.get(label) || 0);
    const prevVal = round2(prevMap.get(label) || 0);
    const delta = round2(currVal - prevVal);
    if (delta === 0) continue;
    all.push({
      label,
      current: currVal,
      previous: prevVal,
      delta,
      percent: prevVal > 0 ? (currVal - prevVal) / prevVal : null,
      isNew: prevVal === 0 && currVal > 0,
      isGone: currVal === 0 && prevVal > 0,
    });
  }

  const increases = all
    .filter(item => item.delta > 0)
    .sort((a, b) => b.delta - a.delta || a.label.localeCompare(b.label))
    .slice(0, limit);
  const decreases = all
    .filter(item => item.delta < 0)
    .sort((a, b) => a.delta - b.delta || a.label.localeCompare(b.label))
    .slice(0, limit);

  return { increases, decreases, hasChanges: increases.length > 0 || decreases.length > 0 };
}

/**
 * Summarize monthly recurring commitments from saved recurring templates in ledger.templates.
 */
export function computeRecurringCommitments({ templates = [], transactions = [], todayStr = '', convert } = {}) {
  const fx = typeof convert === 'function' ? convert : (val => Number(val) || 0);
  const items = [];
  const missingSet = new Set();
  let monthlyOut = 0;
  let monthlyIn = 0;
  let loggedCount = 0;
  let dueCount = 0;
  let overdueCount = 0;

  const statuses = recurringStatuses(templates || [], transactions, todayStr);
  for (const tpl of templates || []) {
    if (!tpl || !tpl.id || !tpl.entry) continue;
    const schedule = normalizeRecurring(tpl.recurring);
    if (!schedule || schedule.paused || schedule.endDate && schedule.endDate < todayStr) continue;
    const entry = tpl.entry;
    const flow = entry.flow || 'expense';
    const rawAmount = Math.abs(Number(entry.amount) || 0);
    const currency = entry.currency || 'CNY';
    const converted = rawAmount > 0 ? fx(rawAmount, currency) : 0;
    const factor = ({ weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12 })[schedule.cadence];
    let monthlyHome = null;
    if (converted === null) {
      missingSet.add(currency);
    } else {
      monthlyHome = round2(converted * factor);
      if (flow === 'expense') monthlyOut = round2(monthlyOut + monthlyHome);
      else if (flow === 'income') monthlyIn = round2(monthlyIn + monthlyHome);
    }
    const status = statuses.get(tpl.id);
    if (status?.logged) loggedCount += 1;
    if (status?.due) dueCount += 1;
    if (status?.overdue) overdueCount += 1;
    items.push({
      id: tpl.id,
      name: tpl.name || entry.merchant || entry.category || '',
      flow,
      category: entry.category || '',
      cadence: schedule.cadence,
      dayOfMonth: schedule.dayOfMonth ?? null,
      weekday: schedule.weekday ?? null,
      amount: rawAmount,
      currency,
      monthlyHome,
      status,
    });
  }

  const rank = item => {
    if (item.status?.overdue) return 0;
    if (item.status?.dueToday) return 1;
    if (item.status?.dueSoon) return 2;
    if (!item.status?.logged) return 3;
    return 4;
  };
  items.sort((a, b) => rank(a) - rank(b) || (b.monthlyHome || 0) - (a.monthlyHome || 0) || a.name.localeCompare(b.name));

  return {
    count: items.length,
    inCycle: items.filter(item => item.status).length,
    monthlyOut,
    monthlyIn,
    loggedCount,
    dueCount,
    overdueCount,
    items,
    missingCurrencies: [...missingSet],
  };
}
