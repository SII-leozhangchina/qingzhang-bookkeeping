// dist/qz/app/pages/money/_reconcile-split.js — Pure helpers for category-split
// transactions and quick account balance reconciliation. Zero DOM access so Node
// unit tests import it directly.

const MAX_AMOUNT = 1e12;
const BALANCE_CATEGORY = '余额调整';
const RECONCILE_MERCHANT = '余额对账';

export function amountScale(digits = 2) {
  const n = Math.max(0, Math.min(4, Number.isInteger(digits) ? digits : 2));
  return 10 ** n;
}

export function toMinorUnits(value, digits = 2) {
  const scale = amountScale(digits);
  return Math.round((Number(value) || 0) * scale);
}

export function fromMinorUnits(minor, digits = 2) {
  const scale = amountScale(digits);
  const n = Math.max(0, Math.min(4, Number.isInteger(digits) ? digits : 2));
  const raw = minor / scale;
  return Object.is(raw, -0) ? 0 : Number(raw.toFixed(n));
}

export function formatMinorInput(minor, digits = 2) {
  const value = fromMinorUnits(minor, digits);
  const n = Math.max(0, Math.min(4, Number.isInteger(digits) ? digits : 2));
  if (n === 0) return String(Math.round(value));
  return value.toFixed(n).replace(/\.?0+$/, '');
}

/**
 * Parse a user-entered decimal string in integer minor units.
 */
export function parseDecimalAmount(raw, { digits = 2, allowZero = false, allowNegative = false } = {}) {
  const cleaned = String(raw ?? '').trim().replace(/[,，\s]/g, '');
  if (!cleaned) return { ok: false, code: 'empty', digits };
  const negative = cleaned.startsWith('-');
  if (negative && !allowNegative) return { ok: false, code: 'invalid', digits };
  const unsigned = negative || cleaned.startsWith('+') ? cleaned.slice(1) : cleaned;
  if (!unsigned || !/^\d+(?:\.\d*)?$/.test(unsigned)) return { ok: false, code: 'invalid', digits };
  const dot = unsigned.indexOf('.');
  const fracLen = dot >= 0 ? unsigned.length - dot - 1 : 0;
  if (digits === 0 && fracLen > 0) return { ok: false, code: 'noDecimals', digits };
  if (fracLen > digits) return { ok: false, code: 'decimals', digits };
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || Math.abs(parsed) >= MAX_AMOUNT) return { ok: false, code: 'range', digits };
  const minor = toMinorUnits(parsed, digits);
  if (!allowZero && !allowNegative && minor <= 0) return { ok: false, code: 'nonPositive', digits };
  if (!allowZero && allowNegative && minor === 0) return { ok: false, code: 'nonPositive', digits };
  return { ok: true, value: fromMinorUnits(minor, digits), minor };
}

// ---------------------------------------------------------------- split transactions

/**
 * Compute remaining unassigned minor units for a split entry.
 * Returns null when totalRaw is not a valid positive amount yet.
 */
export function remainingSplitMinor({ totalRaw, parts = [], digits = 2 } = {}) {
  const total = parseDecimalAmount(totalRaw, { digits, allowZero: false, allowNegative: false });
  if (!total.ok) return null;
  let assigned = 0;
  for (const part of parts) {
    const parsed = parseDecimalAmount(part?.raw ?? part?.amount, { digits, allowZero: true, allowNegative: false });
    if (parsed.ok && parsed.minor > 0) assigned += parsed.minor;
  }
  return {
    totalMinor: total.minor,
    assignedMinor: assigned,
    remainingMinor: total.minor - assigned,
  };
}

/**
 * Validate a category-split breakdown against the total amount and allowed categories.
 */
export function validateSplitParts({ totalRaw, parts = [], allowedCategories = [], digits = 2 } = {}) {
  const total = parseDecimalAmount(totalRaw, { digits, allowZero: false, allowNegative: false });
  if (!total.ok) {
    return { ok: false, code: 'total', totalCode: total.code, partErrors: [], normalizedParts: [] };
  }
  if (!Array.isArray(parts) || parts.length < 2) {
    return { ok: false, code: 'minParts', totalMinor: total.minor, partErrors: [], normalizedParts: [] };
  }
  const allowed = allowedCategories instanceof Set ? allowedCategories : new Set(allowedCategories);
  const partErrors = [];
  const normalizedParts = [];
  let sumMinor = 0;

  parts.forEach((part, index) => {
    const category = String(part?.category || '').trim();
    const amountRes = parseDecimalAmount(part?.raw ?? part?.amount, { digits, allowZero: false, allowNegative: false });
    const rowErr = {};
    if (!category || (allowed.size && !allowed.has(category))) rowErr.category = 'category';
    if (!amountRes.ok) rowErr.amount = amountRes.code;
    if (rowErr.category || rowErr.amount) {
      partErrors.push({ index, ...rowErr });
      return;
    }
    sumMinor += amountRes.minor;
    normalizedParts.push({
      category,
      amount: amountRes.value,
      minor: amountRes.minor,
      note: String(part?.note || '').trim().slice(0, 120),
    });
  });

  if (partErrors.length) {
    return { ok: false, code: 'parts', totalMinor: total.minor, sumMinor, diffMinor: total.minor - sumMinor, partErrors, normalizedParts };
  }
  const diffMinor = total.minor - sumMinor;
  if (diffMinor !== 0) {
    return { ok: false, code: 'mismatch', totalMinor: total.minor, sumMinor, diffMinor, partErrors: [], normalizedParts };
  }
  return { ok: true, totalMinor: total.minor, sumMinor, diffMinor: 0, partErrors: [], normalizedParts };
}

/**
 * Build atomic sibling transactions sharing one splitGroupId.
 */
export function buildSplitEntries({ baseEntry, parts = [], splitGroupId, newId, normalize } = {}) {
  if (!baseEntry || !['expense', 'income'].includes(baseEntry.flow)) {
    throw new Error('Split entries are only supported for expense and income flows.');
  }
  if (!Array.isArray(parts) || parts.length < 2) {
    throw new Error('At least two split parts are required.');
  }
  const groupId = splitGroupId || (typeof newId === 'function' ? newId('split') : `split-${Date.now()}`);
  const baseNote = String(baseEntry.note || '').trim();
  const makeId = typeof newId === 'function' ? () => newId('txn') : (_, i) => `txn-${Date.now()}-${i}`;

  return parts.map((part, index) => {
    const absAmount = Math.abs(Number(part.amount) || 0);
    const signed = baseEntry.flow === 'income' ? absAmount : -absAmount;
    const partNote = String(part.note || '').trim();
    const combinedNote = partNote && baseNote
      ? `${partNote} · ${baseNote}`.slice(0, 2000)
      : (partNote || baseNote).slice(0, 2000);
    const rawEntry = {
      ...baseEntry,
      id: makeId(part, index),
      amount: signed,
      category: part.category,
      note: combinedNote,
      splitGroupId: groupId,
      splitPart: { index: index + 1, total: parts.length },
    };
    const out = typeof normalize === 'function' ? normalize(rawEntry) : rawEntry;
    out.splitGroupId = groupId;
    out.splitPart = { index: index + 1, total: parts.length };
    return out;
  });
}

/**
 * Return sibling transactions belonging to the same splitGroupId, ordered by part index.
 */
export function splitSiblings(transactions = [], txn) {
  const groupId = txn?.splitGroupId;
  if (!groupId) return { groupId: '', entries: [], totalAmount: 0, currency: txn?.currency || 'CNY' };
  const entries = transactions
    .filter(item => item && !item.qzSandbox && item.splitGroupId === groupId)
    .sort((a, b) => (Number(a.splitPart?.index) || 999) - (Number(b.splitPart?.index) || 999) || String(a.id).localeCompare(String(b.id)));
  const totalMinor = entries.reduce((sum, item) => sum + toMinorUnits(Math.abs(Number(item.amount) || 0), 2), 0);
  return {
    groupId,
    entries,
    totalAmount: fromMinorUnits(totalMinor, 2),
    currency: txn?.currency || entries[0]?.currency || 'CNY',
  };
}

// ---------------------------------------------------------------- balance reconciliation

/**
 * Compute exact integer-minor-unit adjustment needed to reconcile an account
 * from its current book balance to the user's real-world balance.
 */
export function computeReconciliation({ currentBalance = 0, actualRaw = '', digits = 2 } = {}) {
  const parsed = parseDecimalAmount(actualRaw, { digits, allowZero: true, allowNegative: true });
  if (!parsed.ok) return { ok: false, code: parsed.code, digits };
  const currentMinor = toMinorUnits(currentBalance, digits);
  const actualMinor = parsed.minor;
  const deltaMinor = actualMinor - currentMinor;
  const delta = fromMinorUnits(deltaMinor, digits);
  return {
    ok: true,
    currentBalance: fromMinorUnits(currentMinor, digits),
    actualBalance: parsed.value,
    delta,
    deltaMinor,
    direction: deltaMinor > 0 ? 'up' : deltaMinor < 0 ? 'down' : 'matched',
  };
}

/**
 * Build a clean `balance` adjustment transaction for account reconciliation.
 */
export function buildReconciliationEntry({
  account,
  reconciliation,
  date,
  clock = '00:00',
  note = '',
  merchant = RECONCILE_MERCHANT,
  newId,
  normalize,
} = {}) {
  if (!account || !account.id) throw new Error('Account is required.');
  if (!reconciliation?.ok || reconciliation.deltaMinor === 0) throw new Error('Non-zero reconciliation delta is required.');
  const cleanClock = /^\d{2}:\d{2}(?::\d{2})?$/.test(String(clock || '')) ? String(clock) : '00:00';
  const time = `${date} ${cleanClock.length === 5 ? `${cleanClock}:00` : cleanClock}`;
  const rawEntry = {
    id: typeof newId === 'function' ? newId('txn') : `txn-${Date.now()}`,
    date,
    time,
    merchant: String(merchant || RECONCILE_MERCHANT).trim().slice(0, 100),
    amount: reconciliation.delta,
    flow: 'balance',
    currency: account.currency || 'CNY',
    category: BALANCE_CATEGORY,
    parent: BALANCE_CATEGORY,
    accountId: account.id,
    account: account.name,
    targetAccountId: '',
    targetAccount: '',
    targetAmount: 0,
    targetCurrency: account.currency || 'CNY',
    tags: [],
    note: String(note || '').trim().slice(0, 2000),
    source: '手动',
    confidence: 1,
    confirmed: true,
  };
  return typeof normalize === 'function' ? normalize(rawEntry) : rawEntry;
}
