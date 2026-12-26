// Shared by the budget page, home overview and inbox alerts. Keep recorded
// plans, category mappings and carry-over identical on all three surfaces.
import { store } from '../../store.js';
import { today, transactions, inRange, totals, monthRange, spendByCategory, budgetFor } from '../../money.js';
import { addMonths, monthStart, personalCategories, effectiveLabel } from './_money-b-shared.js';
import { computeCategoryRollover } from './_insights-assist.js';

const budgets = () => store.qz.budgets;
const monthKey = date => date.slice(0, 7);
const round2 = value => Math.round(value * 100) / 100;

/** Plan that applied to a month: the recorded one, else the current plan. */
function planOf(month) {
  const history = budgets().history || {};
  const key = monthKey(month);
  if (month === monthStart(today())) return { plan: Number(budgets().monthlyPlan) || 0, recorded: true };
  if (Object.prototype.hasOwnProperty.call(history, key)) return { plan: Number(history[key]) || 0, recorded: true };
  return { plan: Number(budgets().monthlyPlan) || 0, recorded: false };
}

const actualPeriod = month => month === monthStart(today()) ? { from:month, to:today() } : monthRange(month);
export const spentIn = month => totals(inRange(transactions(), actualPeriod(month))).out;

export function effectivePlan(month = monthStart(today())) {
  const base = planOf(month);
  let carry = 0;
  if (budgets().rollover && month === monthStart(today()) && base.plan) {
    const previous = addMonths(month, -1);
    const before = planOf(previous);
    // Only a plan that was really recorded for last month can carry over.
    if (before.recorded && before.plan) carry = Math.max(0, round2(before.plan - spentIn(previous)));
  }
  return { ...base, carry, total: round2(base.plan + carry) };
}

function categorySpendMap(targetMonth, labels) {
  const spent = new Map(spendByCategory(inRange(transactions(), actualPeriod(targetMonth))).map(group => [group.label, group.amount]));
  for (const [label, value] of [...spent]) {
    const target = !labels.has(label) && effectiveLabel(label, 'expense');
    if (target && target !== label && labels.has(target)) { spent.set(target, (spent.get(target) || 0) + value); spent.delete(label); }
  }
  return spent;
}

export function categoryRows(month = monthStart(today())) {
  const isCurrent = month === monthStart(today());
  const rolloverOn = Boolean(isCurrent && budgets().rollover);
  const categories = personalCategories('expense');
  const labels = new Set(categories.map(category => category.label));
  const spent = categorySpendMap(month, labels);
  const prevSpent = rolloverOn ? categorySpendMap(addMonths(month, -1), labels) : new Map();
  const buildRow = (label, amount) => {
    const key = `expense|${label}`;
    const base = budgetFor(key);
    const rolled = computeCategoryRollover({ basePlan: base, previousSpent: prevSpent.get(label) || 0, enabled: rolloverOn });
    return { label, key, basePlan: rolled.basePlan, carry: rolled.carry, plan: rolled.effectivePlan, spent: round2(amount || 0) };
  };
  const rows = categories.map(category => buildRow(category.label, spent.get(category.label)));
  for (const [label, value] of spent) if (!labels.has(label) && value) rows.push(buildRow(label, value));
  return rows.sort((a, b) => (b.plan > 0) - (a.plan > 0) || b.plan - a.plan || b.spent - a.spent || a.label.localeCompare(b.label));
}
