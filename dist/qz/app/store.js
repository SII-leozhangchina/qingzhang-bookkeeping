// dist/qz/app/store.js — the signed-in user's books, in one place.
//
// Every ledger write goes through the existing revision-locked committer
// (dist/hz-ui/app/ledger-commit.js): mutate a copy → POST /api/ledger with
// expectedRevision → only a server-confirmed revision becomes the new state.
// 409 / 401 / network failures leave the state untouched (never a fake success).
// The `qz` extension (model.js) rides inside the same document.

import { createLedgerCommitter } from '../../hz-ui/app/ledger-commit.js';
import { api, ApiError } from './api.js';
import { authHeaders, currentUser } from '../shared/session.js';
import { normalizeQz, EMPTY_LEDGER, isSectionPatchNoop } from './model.js';

const L = () => window.QingZhangLedger;
const clone = value => JSON.parse(JSON.stringify(value));

const state = {
  status: 'idle',            // idle | loading | ready | error
  error: null,
  ledger: null,              // full document incl. qz
  revision: 0,
  config: null,              // classifier-rules.json (+ merchant overrides)
  overrides: {},
  classifier: null,
  viewCategories: [],
  remote: {
    groups: { status: 'idle', data: null, error: null },
    orgs: { status: 'idle', data: null, error: null },
    // GET /api/communities/inbox → { items: [...] } (community slice; 404 → unavailable)
    communities: { status: 'idle', data: null, error: null },
  },
};
const listeners = new Set();
let loading = null;

function notify(reason) {
  for (const listener of listeners) {
    try { listener(reason); } catch (error) { console.error(error); }
  }
}

function prepare(ledger) {
  const base = ledger ? L().validateBackup({ ...EMPTY_LEDGER, ...ledger }) : clone(EMPTY_LEDGER);
  const document = { ...clone(EMPTY_LEDGER), ...base };
  for (const key of ['tags', 'templates', 'queries', 'importBatches', 'statementLinks']) if (!Array.isArray(document[key])) document[key] = [];
  for (const key of ['rules', 'exactRules', 'fallbackByFlow']) if (!document[key] || typeof document[key] !== 'object') document[key] = {};
  const savedProfile = document.qz?.profile;
  document.qz = normalizeQz(document.qz);
  if (!savedProfile && currentUser()?.country) document.qz.profile.country = currentUser().country;
  delete document.demo;
  return document;
}

async function loadConfig() {
  if (state.config) return;
  const [rules, overrides] = await Promise.all([
    fetch('/classifier-rules.json', { cache: 'no-store' }).then(response => response.json()),
    fetch('/merchant-overrides.json', { cache: 'no-store' }).then(response => (response.ok ? response.json() : {})).catch(() => ({})),
  ]);
  state.config = rules;
  state.overrides = overrides || {};
}

function refreshClassifier() {
  if (!state.config || !state.ledger) return;
  state.viewCategories = window.QingZhangClassifierRuntime.compatibleCategories(state.config, state.ledger.categories);
  state.classifier = window.QingZhangClassifier.create({
    ...state.config,
    fallbackByFlow: { ...state.config.fallbackByFlow, ...state.ledger.fallbackByFlow },
    categories: state.viewCategories,
  }, state.overrides);
}

async function saveWithRevision({ snapshot, revision }) {
  const result = await api.ledger.save(snapshot, revision);
  if (!Number.isInteger(result?.revision) || result.revision !== revision + 1) throw new ApiError(500, 'server', 'revision not confirmed');
  return result.revision;
}

const committer = createLedgerCommitter({
  readState: () => state.ledger,
  readRevision: () => state.revision,
  commit: (snapshot, revision) => {
    state.ledger = prepare(snapshot);
    state.revision = revision;
    refreshClassifier();
    notify('commit');
  },
  persistLocal: () => {},
  authHeaders,
  saveWithRevision,
  readUserId: () => currentUser()?.id || null,
  serverMode: () => true,
  legacySync: () => false,
});

export const store = {
  get status() { return state.status; },
  get error() { return state.error; },
  get ledger() { return state.ledger; },
  get qz() { return state.ledger?.qz; },
  get revision() { return state.revision; },
  get config() { return state.config; },
  get classifier() { return state.classifier; },
  get viewCategories() { return state.viewCategories; },
  get remote() { return state.remote; },
  get busy() { return committer.isInFlight(); },

  subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },

  /** Load (or reload) the books from the server. */
  load({ force = false } = {}) {
    if (loading && !force) return loading;
    state.status = 'loading';
    state.error = null;
    notify('loading');
    loading = (async () => {
      try {
        const [, data] = await Promise.all([loadConfig(), api.ledger.get()]);
        state.ledger = prepare(data?.ledger || null);
        state.revision = Number(data?.revision) || 0;
        refreshClassifier();
        state.status = 'ready';
        notify('load');
      } catch (error) {
        state.status = 'error';
        state.error = error;
        notify('error');
        throw error;
      } finally {
        loading = null;
      }
    })();
    return loading;
  },

  /**
   * Change the books. mutate(draft) edits a full copy (draft.qz included) and may
   * throw a validation Error to cancel. Resolves { ok, error }. Never throws.
   */
  async commit(mutate) {
    if (!state.ledger) return { ok: false, error: new ApiError(0, 'notReady') };
    const result = await committer.commitAction({ mutate: draft => { draft.qz = normalizeQz(draft.qz); mutate(draft); } });
    if (!result.ok && result.error && !(result.error instanceof ApiError) && /另一项保存/.test(result.error.message)) {
      result.error = new ApiError(0, 'busy');
    }
    return result;
  },

  /** Shallow-merge a patch into one qz section: updateQz('prefs', { theme: 'dark' }). */
  async updateQz(section, patch) {
    if (!state.ledger) return { ok: false, error: new ApiError(0, 'notReady') };
    if (isSectionPatchNoop(state.ledger.qz?.[section], patch)) return { ok: true, unchanged: true };
    return store.commit(draft => { draft.qz[section] = { ...draft.qz[section], ...patch }; });
  },

  /** Cached Together groups (GET /api/groups). status: unavailable when the server has no groups API. */
  async refreshGroups() {
    return refreshRemote('groups', () => api.groups.list());
  },
  /** Cached communities (GET /api/organizations). */
  async refreshOrgs() {
    return refreshRemote('orgs', () => api.orgs.list());
  },
  /** Community items waiting for me (votes, dues), for the inbox. */
  async refreshCommunityInbox() {
    return refreshRemote('communities', () => api.request('/api/communities/inbox'));
  },
  ensureRemote() {
    if (state.remote.groups.status === 'idle') store.refreshGroups();
    if (state.remote.orgs.status === 'idle') store.refreshOrgs();
    if (state.remote.communities.status === 'idle') store.refreshCommunityInbox();
  },
};

async function refreshRemote(name, load) {
  const slot = state.remote[name];
  slot.status = slot.data ? 'refreshing' : 'loading';
  notify(`remote:${name}`);
  try {
    slot.data = await load();
    slot.status = 'ready';
    slot.error = null;
  } catch (error) {
    slot.error = error;
    // A bare 404 means this server has no such API (cloud has no groups backend);
    // a 404 that carries a message is a real "not found" error from the API itself.
    slot.status = error?.status === 404 && !error?.serverMessage ? 'unavailable' : 'error';
  }
  notify(`remote:${name}`);
  return slot;
}

/** User-facing message for a failed commit result. */
export function commitErrorMessage(error) {
  if (!error) return '';
  if (error instanceof ApiError) return error.userMessage;
  return error.message || '';
}
