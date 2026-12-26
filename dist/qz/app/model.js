// dist/qz/app/model.js — the `qz` extension stored inside the user's ledger
// document (same revision lock, isolation and backup as transactions).
// Server validation ignores unknown top-level keys and L.validateBackup keeps
// them, so no schema change is needed. Each section belongs to one feature slice;
// write only your own section. Amounts are numbers in the stated currency.
// Pure module (no DOM): tests import it.

export const QZ_VERSION = 1;

export function defaultQz() {
  return {
    version: QZ_VERSION,
    // Settings › Profile
    profile: {
      displayName: '',          // empty → the account name from sign-in
      preferredName: '',        // "Good evening, {preferredName}"
      homeCurrency: 'CNY',      // totals, budgets and reports
      country: '',              // ISO 3166 alpha-2, e.g. "CN"
      city: '',
      plan: 'free',             // free | plus | community (display only; Billing)
    },
    // Settings › Display and language (mirrored to localStorage for first paint)
    prefs: {
      language: 'auto',         // auto | en | zh
      theme: 'system',          // system | light | dark | contrast
      textSize: 'default',      // default | large | xl
      reduceMotion: false,
      hideAmounts: false,       // start with amounts hidden
      homeView: 'full',         // full | simple
      weekStart: 1,             // 1 = Monday, 0 = Sunday
      calmMode: false,
    },
    // Settings › Notifications
    notifications: {
      channels: { push: true, email: true },
      events: {
        payments: { push: true, email: false },
        approvals: { push: true, email: true },
        groups: { push: true, email: false },
        community: { push: true, email: true },
        agent: { push: true, email: false },
        security: { push: true, email: true },
        reports: { push: false, email: true },
        product: { push: false, email: false },
      },
      quietHours: { enabled: false, from: '22:00', to: '07:00', urgent: true },
      digest: 'weekly',         // off | weekly | monthly
    },
    // My money › Budgets. categories: { "<flow>|<label>": monthly amount }
    budgets: { monthlyPlan: 0, categories: {}, rollover: false, alerts: { nearLimit: true, over: true } },
    // Wallet (sandbox: no real money moves; see wallet pages)
    wallet: {
      status: 'none',           // none | active | unavailable
      identity: { status: 'none', verifiedAt: '', country: '', method: '' }, // none | pending | verified
      holdings: [],             // { id, token: 'USDT'|'USDC', network: 'Tron'|'Polygon'|'Ethereum', amount }
      addresses: [],            // { id, label, network, address, trusted, addedAt, availableAt }
      safety: { dailyLimit: 1000, holdNewAddresses: true, passkeyEveryPayment: true },
      payments: [],             // { id, kind: add|send|receive|cashout|agentTopUp|agentTakeBack, token, network, amount, fiatAmount, fiatCurrency, counterparty, status, createdAt, note, ledgerTxnId, fee }
      rates: { USDT: { CNY: 7.144, JPY: 148, IDR: 16300, SGD: 1.296, USD: 1 }, USDC: { CNY: 7.144, JPY: 148, IDR: 16300, SGD: 1.296, USD: 1 } },
    },
    // Agent (Scout / 小探): rule-based over the real ledger, sandbox payments
    agent: {
      name: '',                 // empty → t('agent.defaultName')
      enabled: true,
      limits: { perPayment: 300, perDay: 500, perMonth: 3000, currency: 'CNY' },
      askFirst: { newPayee: true, overLimit: true, groupMoney: true, sharing: true },
      mayDo: { payKnownBills: true, payDues: true, tidyEntries: true, remindPeople: true },
      payees: [],               // { id, name, limit, alwaysAsk, category }
      activity: [],             // { id, at, kind: payment|tidy|reminder|topUp|takeBack|note, title, detail, amount, currency, status, txnId }
      approvals: [],            // { id, at, kind: payment|share, title, payee, amount, currency, reason, status: waiting|approved|declined, decidedAt }
      wallet: { balance: 0, token: 'USDT', network: 'Polygon', history: [] },
      chat: [],                 // { id, role: user|agent, text, at } (last 50)
    },
    // Family and junior accounts (no wallet, no agent, cannot pay people)
    family: { juniors: [] },    // { id, name, birthYear, pocketMoney: { amount, currency, weekday, active }, balance, goals: [{ id, name, target, saved }], requests: [{ id, at, amount, reason, status }], history: [{ id, at, amount, note }] }
    // Privacy and sharing
    privacy: {
      defaults: { newEntries: 'private', groupsSeeTotalsOnly: true, searchableByEmail: false },
      links: [],                // { id, kind: report|pay, title, scope, createdAt, expiresAt, opens, revoked, token }
      requests: [],             // { id, from, fromEmail, what, why, status: waiting|approved|declined, at, decidedAt, days }
      log: [],                  // { id, at, text }
    },
    // Settings › Security (sandbox records; real sign-in is handled by the server)
    security: { passkeys: [], sessions: [], recoveryContacts: [], twoStep: false, loginAlerts: true },
    // Retain the legacy billing field when restoring backups.
    billing: { plan: 'free', cycle: 'monthly', method: null, invoices: [] },
    // Onboarding answers
    onboarding: { done: false, step: 1, reasons: [], region: { country: '', currency: '' }, look: {}, privacy: {}, agent: {}, finishedAt: '' },
    // Inbox read/dismissed state, keyed by the derived item id
    inbox: { read: {}, dismissed: {} },
    // Approximate exchange rates for "≈" totals across currencies: units per 1 USD.
    // Editable in Settings › Display; never used to move money.
    fx: { base: 'USD', rates: { USD: 1, CNY: 7.144, JPY: 148, IDR: 16300, SGD: 1.296, EUR: 0.92, GBP: 0.79, HKD: 7.8, AUD: 1.52, CAD: 1.37, KRW: 1380 }, updatedAt: '2026-11-01' },
    // Import › Connect an app (honest: none connected until a partner exists)
    connections: [],            // { id, provider, status: waitlist, at }
    recent: { searches: [] },
  };
}

const isObject = value => value && typeof value === 'object' && !Array.isArray(value);

/** Defaults filled in under any stored values; unknown keys kept (forward compatible). */
export function mergeDefaults(defaults, stored) {
  if (!isObject(stored)) return defaults;
  const out = { ...stored };
  for (const [key, value] of Object.entries(defaults)) {
    if (!(key in stored) || stored[key] === null || stored[key] === undefined) out[key] = value;
    else if (isObject(value) && isObject(stored[key]) && Object.keys(value).length) out[key] = mergeDefaults(value, stored[key]);
  }
  return out;
}

export const normalizeQz = stored => mergeDefaults(defaultQz(), stored);

export const EMPTY_LEDGER = Object.freeze({
  format: 'qingzhang-backup', version: 2, transactions: [], accounts: [], categories: [],
  rules: {}, exactRules: {}, fallbackByFlow: {}, tags: [], templates: [], queries: [],
  importBatches: [], statementLinks: [],
});

/** Deep equality for JSON-serializable values (used to skip redundant ledger commits). */
export function jsonEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) if (!jsonEqual(a[i], b[i])) return false;
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key) || !jsonEqual(a[key], b[key])) return false;
  }
  return true;
}

/** True when shallow-merging patch into current leaves every patched key unchanged. */
export function isSectionPatchNoop(current, patch) {
  if (!isObject(patch)) return true;
  const base = isObject(current) ? current : {};
  return Object.entries(patch).every(([key, value]) => Object.prototype.hasOwnProperty.call(base, key) && jsonEqual(base[key], value));
}

/** Short unique id for new records. */
export const newId = (prefix = 'qz') => `${prefix}-${(globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`)}`;
