import { currencyDigits } from '../shared/i18n.js';
import { newId } from '../app/model.js';

export const MAX_JUNIORS = 4;
export const MAX_CASH = 1_000_000;
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];
export const FAMILY_RULES = { logSpending: true, approveWithdrawals: true, seeFoodTotal: false };
const MAX_RECORDS = 500;
const MAX_GOALS = 12;

export class FamilyError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const fail = code => { throw new FamilyError(code); };
const trim = (value, max) => {
  const text = String(value ?? '').trim();
  return text && text.length <= max ? text : '';
};

export const juniorList = family => Array.isArray(family?.juniors) ? family.juniors : [];
export const juniorById = (family, id) => juniorList(family).find(child => child.id === id);
export const juniorCurrency = child => child.pocketMoney?.currency || 'CNY';
export const juniorRules = child => ({ ...FAMILY_RULES, ...child.rules });
export const goalList = child => Array.isArray(child.goals) ? child.goals : [];
export const requestList = child => Array.isArray(child.requests) ? child.requests : [];
export const historyList = child => Array.isArray(child.history) ? child.history : [];
export const ageInYears = (birthYear, now = new Date()) => now.getFullYear() - Number(birthYear);

export function addJunior(family, { name, birthYear, currency }, now = new Date()) {
  const label = trim(name, 40);
  if (!label) fail('name');
  const year = Number(birthYear);
  const years = ageInYears(year, now);
  if (!Number.isInteger(year) || years < 0 || years >= 18) fail('year');
  if (!/^[A-Z]{3}$/.test(currency)) fail('currency');
  const juniors = juniorList(family);
  if (juniors.length >= MAX_JUNIORS) fail('limit');
  const child = {
    id: newId('junior'), name: label, birthYear: year, createdAt: now.toISOString(),
    pocketMoney: { amount: 0, currency, weekday: 6, active: false },
    rules: { ...FAMILY_RULES }, balance: 0, goals: [], requests: [], history: [],
  };
  family.juniors = [...juniors, child];
  return child;
}

const factor = child => 10 ** currencyDigits(juniorCurrency(child));

function cashUnits(child, raw, { allowZero = false } = {}) {
  const text = String(raw ?? '').trim();
  const value = Number(text);
  const unit = factor(child);
  const units = Math.round(value * unit);
  if (!/^\d+(?:\.\d+)?$/.test(text) || !Number.isFinite(value) || value > MAX_CASH ||
      units < (allowZero ? 0 : 1) || Math.abs(value * unit - units) > 0.000001) fail('amount');
  return units;
}

function updateBalance(child, delta) {
  const unit = factor(child);
  const updated = Math.round((Number(child.balance) || 0) * unit) + delta;
  if (updated < 0) fail('funds');
  if (updated > MAX_CASH * unit) fail('maxBalance');
  child.balance = updated / unit;
}

function record(child, amount, values, now) {
  child.history = [...historyList(child), { id: newId('junior-entry'), at: now.toISOString(), amount, ...values }].slice(-MAX_RECORDS);
}

export function setAllowance(child, { amount, weekday, active }) {
  const units = cashUnits(child, amount, { allowZero: !active });
  const day = Number(weekday);
  if (weekday === '' || !WEEKDAYS.includes(day)) fail('weekday');
  child.pocketMoney = { amount: units / factor(child), currency: juniorCurrency(child), weekday: day, active: Boolean(active) };
}

export function setJuniorRule(child, name, value) {
  if (!Object.hasOwn(FAMILY_RULES, name) || typeof value !== 'boolean') fail('rule');
  child.rules = { ...juniorRules(child), [name]: value };
}

export function cashEntry(child, kind, raw, category, now = new Date()) {
  if (kind !== 'spent' && kind !== 'received') fail('kind');
  if (kind === 'spent' && !juniorRules(child).logSpending) fail('spendingOff');
  const units = cashUnits(child, raw);
  const delta = kind === 'spent' ? -units : units;
  updateBalance(child, delta);
  record(child, delta / factor(child), { kind, category: trim(category, 40), note: '' }, now);
}

export function addGoal(child, { name, target }) {
  const label = trim(name, 60);
  if (!label) fail('goalName');
  const units = cashUnits(child, target);
  const goals = goalList(child);
  if (goals.length >= MAX_GOALS) fail('goalLimit');
  const goal = { id: newId('goal'), name: label, target: units / factor(child), saved: 0 };
  child.goals = [...goals, goal];
  return goal;
}

function newRequest(child, values, now) {
  const requests = requestList(child);
  const waiting = requests.filter(request => request.status === 'waiting').length;
  if (waiting >= MAX_RECORDS) fail('requestLimit');
  let prune = requests.length - MAX_RECORDS + 1;
  child.requests = requests.filter(request => {
    if (prune <= 0 || request.status === 'waiting') return true;
    prune -= 1;
    return false;
  });
  const request = { ...values, id: newId('junior-request'), at: now.toISOString(), status: 'waiting' };
  child.requests.push(request);
  return request;
}

export function requestCash(child, { amount, reason }, now = new Date()) {
  const note = trim(reason, 200);
  if (!note) fail('reason');
  const units = cashUnits(child, amount);
  return newRequest(child, { amount: units / factor(child), reason: note, kind: 'cash' }, now);
}

function transfer(child, goal, delta, now) {
  const unit = factor(child);
  const saved = Math.round((Number(goal.saved) || 0) * unit) + delta;
  if (saved < 0) fail('savedFunds');
  if (saved > MAX_CASH * unit) fail('maxBalance');
  updateBalance(child, -delta);
  goal.saved = saved / unit;
  record(child, -delta / unit, { kind: delta > 0 ? 'deposit' : 'withdraw', note: goal.name }, now);
}

export function moveSavings(child, goalId, raw, kind, now = new Date()) {
  const goal = goalList(child).find(item => item.id === goalId);
  if (!goal) fail('goalMissing');
  if (kind !== 'deposit' && kind !== 'withdraw') fail('kind');
  const units = cashUnits(child, raw);
  if (kind === 'withdraw') {
    if (units > Math.round((Number(goal.saved) || 0) * factor(child))) fail('savedFunds');
    if (juniorRules(child).approveWithdrawals) {
      return newRequest(child, { kind, goalId, amount: units / factor(child), reason: goal.name }, now);
    }
  }
  transfer(child, goal, kind === 'deposit' ? units : -units, now);
}

export function decideRequest(child, requestId, decision, now = new Date()) {
  const request = requestList(child).find(item => item.id === requestId);
  if (!request || request.status !== 'waiting') fail('decided');
  if (!['full', 'half', 'decline'].includes(decision)) fail('kind');
  let units = 0;
  if (decision !== 'decline') {
    units = cashUnits(child, request.amount);
    if (decision === 'half') units = Math.floor(units / 2);
    if (!units) fail('amount');
    if (request.kind === 'withdraw') {
      const goal = goalList(child).find(item => item.id === request.goalId);
      if (!goal) fail('goalMissing');
      transfer(child, goal, -units, now);
    } else {
      updateBalance(child, units);
      record(child, units / factor(child), { kind: 'approved', note: request.reason }, now);
    }
  }
  request.approvedAmount = units / factor(child);
  request.status = decision === 'decline' ? 'declined' : 'approved';
  request.decidedAt = now.toISOString();
}
