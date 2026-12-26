// dist/qz/app/lib/import-draft.js — the one import draft of this tab, shared by
// the upload and review pages (module state survives client-side navigation).
//
// Decisions (duplicates, accounts, payment methods, repayments, holdings) live in
// the classic QingZhangImportSession, exactly as the classic app uses it. Saving
// is one revision-locked store.commit(): importSession.prepare() builds the new
// books from a copy, recordBatch() adds undo metadata, and the draft is kept when
// the server refuses (409 or offline) so nothing is lost.

import { store } from '../store.js';
import { CATEGORY_EN } from '../../shared/categories.i18n.js';
import { createPipeline, withImportTimeout, ImportError } from './import-pipeline.js';
import { statementEvidence } from '../pages/money/_reconcile-ledger.js';

const clone = value => JSON.parse(JSON.stringify(value));
const uid = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const listeners = new Set();

const categoryAliases = Object.fromEntries(Object.entries(CATEGORY_EN).map(([label, english]) => [String(english).toLowerCase(), label]));

let xlsxLoading = null;
/** SheetJS is ~1 MB: load the classic script only when an .xlsx arrives. */
function loadXlsx() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  xlsxLoading ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/xlsx.full.min.js';
    script.async = true;
    script.onload = () => (window.XLSX ? resolve(window.XLSX) : reject(new ImportError('readerMissing')));
    script.onerror = () => { xlsxLoading = null; script.remove(); reject(new ImportError('readerMissing')); };
    document.head.append(script);
  });
  return xlsxLoading;
}

let pdfLoading = null;
/** PDF.js, loaded like the classic app (dynamic module import + worker). */
function loadPdfjs() {
  if (window.QingZhangPdfjs) return Promise.resolve(window.QingZhangPdfjs);
  pdfLoading ||= import('/vendor/pdf.min.js').then(pdfjs => {
    pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.js';
    return pdfjs;
  }).catch(() => { pdfLoading = null; throw new ImportError('readerMissing'); });
  return pdfLoading;
}

export const pipeline = createPipeline({
  getLedger: () => store.ledger,
  getClassifier: () => store.classifier,
  getConfig: () => store.config,
  homeCurrency: () => store.qz?.profile?.homeCurrency || 'CNY',
  categoryAliases,
  uid,
  loadXlsx,
  loadPdfjs,
});

function notify() {
  // Snapshot: a listener re-renders its page, which unsubscribes and subscribes again.
  for (const listener of [...listeners]) {
    try { listener(); } catch (error) { console.error(error); }
  }
}

import { matchSources, orderKey } from './cross-source.js';
export const session = window.QingZhangImportSession.create({
  matchSources,
  getLedger: () => store.ledger,
  potentialDuplicates: pipeline.potentialDuplicates,
  reconcileBankBalances: pipeline.reconcileBankBalances,
  onChange: notify,
});
export const draft = session.draft;

/** UI-only state around the classic draft. */
export const ui = {
  files: [],          // [{ name, size, status: waiting|reading|read|unreadable|failed, kind, entries, skipped, reason, unmappedTable }]
  rawFiles: [],       // File[] retained in memory so custom column mappings can re-read without re-picking
  columnMappings: {}, // { [fileName]: mapping }
  error: null,        // last read error
  progress: null,     // { file, processed, total } while parsing large CSVs
  sourceOverride: '', // '' | 微信 | 支付宝 | 银行 — for files whose source can't be told (classic #importSourceOverride)
  restoreMode: 'merge', // merge | replace (JSON backup)
  edited: new Set(),  // entry ids changed in the review editor
  conflict: false,    // the last save hit a 409: books changed elsewhere
  readAt: '',
};

export const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
export const hasDraft = () => Boolean(draft.preview) || Boolean(draft.backup);

export function resetDraft() {
  session.reset();
  Object.assign(ui, { files: [], rawFiles: [], columnMappings: {}, sourceOverride: '', error: null, progress: null, restoreMode: 'merge', edited: new Set(), conflict: false, readAt: '' });
  notify();
}

async function runRead(files, columnMappings) {
  session.reset();
  Object.assign(ui, {
    error: null,
    progress: null,
    edited: new Set(),
    conflict: false,
    restoreMode: 'merge',
    files: files.map(file => ({ name: file.name, size: file.size, status: 'reading', kind: /\.json$/i.test(file.name) ? 'backup' : '', entries: 0, skipped: 0 })),
  });
  notify();
  let lastProgressPaint = 0;
  const onProgress = progress => {
    ui.progress = progress;
    const now = Date.now();
    if (now - lastProgressPaint >= 150) {
      lastProgressPaint = now;
      notify();
    }
  };
  try {
    const result = await session.readFiles(files, {
      readStatements: list => pipeline.readStatements(list, { columnMappings, onProgress }),
      withImportTimeout,
      deduplicate: pipeline.deduplicate,
    });
    if (!result) return null;
    session.preview(result);
    if (draft.backup) ui.files = [{ name: files[0].name, size: files[0].size, status: 'read', kind: 'backup', entries: draft.backup.transactions.length, skipped: 0 }];
    else ui.files = result.files || ui.files;
    ui.readAt = new Date().toISOString();
    return result;
  } catch (error) {
    ui.error = error;
    ui.files = ui.files.map(file => ({ ...file, status: 'failed' }));
    if (draft.backup === null && !draft.preview) session.reset();
    throw error;
  } finally {
    ui.progress = null;
    notify();
  }
}

/** Read the chosen files into a fresh draft. Resolves the preview, or null when superseded. */
export async function readFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) throw new ImportError('noFiles');
  if (draft.busy) return null;
  ui.sourceOverride = '';
  ui.rawFiles = files;
  ui.columnMappings = {};
  return runRead(files, ui.columnMappings);
}

/** Re-read the staged files after the user maps columns for an unrecognized CSV/TSV/XLSX file. */
export async function applyColumnMapping(fileName, mapping) {
  if (!ui.rawFiles.length || draft.busy) return null;
  ui.columnMappings = { ...ui.columnMappings, [fileName]: mapping };
  return runRead(ui.rawFiles, ui.columnMappings);
}

/** Backup restore: merge (default) or replace. Re-counts duplicates like the classic select. */
export function setRestoreMode(mode) {
  if (!draft.backup) return;
  ui.restoreMode = mode === 'replace' ? 'replace' : 'merge';
  session.preview({ items: draft.backup.transactions, duplicates: ui.restoreMode === 'replace' ? 0 : pipeline.deduplicate(draft.backup.transactions, store.ledger.transactions).duplicates });
  notify();
}

export function setSourceOverride(source) {
  ui.sourceOverride = ['微信', '支付宝', '银行'].includes(source) ? source : '';
  notify();
}

/** Holding product choice (classic data-holding-choice). */
export function setHoldingChoice(key, mode) {
  if (mode) draft.holdingChoices[key] = mode; else delete draft.holdingChoices[key];
  notify();
}

/** Classic resetImportEntry: back to what the file said. */
export function restoreEntry(id) {
  if (session.restoreImportEntry(id)) ui.edited.delete(id);
  notify();
}

/**
 * Classic saveEntry (import-edit branch) for the fields the review editor offers:
 * merchant, date, time, amount, category, note, tags, confirmed, and the account
 * for an Alipay payment-method entry. Throws ImportError('edit…') on bad input.
 */
export function saveEntry(id, fields) {
  const L = window.QingZhangLedger;
  const index = draft.items.findIndex(item => item.id === id);
  if (index < 0 || draft.backup || draft.committing) throw new ImportError('editMissing');
  const current = draft.items[index];
  const original = (draft.preview.creditItems?.length ? draft.preview.creditItems : draft.preview.items || []).find(item => item.id === id) || current;
  const flow = current.flow;
  const value = Number(fields.amount);
  const date = String(fields.date || '');
  const clock = String(fields.clock || '00:00');
  if (!Number.isFinite(value) || (flow !== 'balance' && value <= 0) || Math.abs(value) > 1e12 || !L.validDate(date)) throw new ImportError('editAmountDate');
  const lockedAmount = ['repayment', 'installmentPrincipal'].includes(current.role);
  if (lockedAmount && L.cents(value) !== L.cents(Math.abs(current.amount))) throw new ImportError('editLocked');
  const category = String(fields.category || '');
  if (flow !== 'balance' && !store.viewCategories.some(item => item.flow === flow && item.label === category)) throw new ImportError('editCategory');
  const accounts = entryAccounts();
  const account = accounts.find(item => item.id === (fields.accountId || current.accountId)) || accounts.find(item => item.id === current.accountId);
  const amount = flow === 'income' || flow === 'balance' ? value : -value;
  const time = `${date} ${clock}${clock.length === 5 ? ':00' : ''}`;
  const sameTarget = flow === 'transfer' && current.targetCurrency === current.currency;
  const txn = L.normalize({
    ...clone(original), id, date, time, merchant: String(fields.merchant || '').trim().slice(0, 100) || current.merchant, amount, flow, currency: current.currency, category,
    accountId: account?.id || current.accountId, account: account?.name || current.account,
    targetAccountId: flow === 'transfer' ? current.targetAccountId : '', targetAccount: flow === 'transfer' ? current.targetAccount : '',
    targetAmount: flow === 'transfer' ? (sameTarget && !lockedAmount ? value : current.targetAmount) : 0, targetCurrency: flow === 'transfer' ? current.targetCurrency : current.currency,
    tags: String(fields.tags || '').split(/[,，]/).map(tag => tag.trim()).filter(Boolean), note: String(fields.note || ''),
    source: original.source || current.source, confidence: 1, confirmed: fields.confirmed !== false, reason: '导入前手动修正',
  });
  if (current.role) {
    const originalCardId = draft.preview.creditPlan?.accountIds?.[original.accountId];
    if (current.role !== 'repayment' && originalCardId && txn.accountId !== originalCardId) throw new ImportError('editCard');
  }
  session.setImportEntryAccountOverride(id, txn.accountId === original.accountId ? '' : txn.accountId);
  draft.items[index] = { ...txn, id: original.id, role: original.role, statementLine: original.statementLine, paymentMethodGroupKey: original.paymentMethodGroupKey };
  ui.edited.add(id);
  session.recalculateImportPlan({ preserveDecisions: false });
  notify();
}

/** Accounts an entry may use in the editor (classic importEntryAccounts). */
export function entryAccounts() {
  if (draft.preview?.creditItems?.length) return draft.preview.creditPlan?.accounts || store.ledger.accounts;
  const list = new Map((draft.preview?.accountPlan?.accounts || store.ledger.accounts).map(account => [account.id, account]));
  for (const group of session.paymentMethodCandidates()) if (group.account && !list.has(group.incomingId)) list.set(group.incomingId, group.account);
  return [...list.values()];
}

/** Everything still blocking "Add N entries" (classic renderImportPreview counts). */
export function reviewState() {
  const result = draft.preview;
  if (!result) return null;
  const credit = result.creditPlan || {};
  const repaymentCandidates = credit.candidates || [];
  const unresolvedRepayments = repaymentCandidates.filter(candidate => !draft.repaymentLinks.has(candidate.entry.id)).length + (credit.missingRepaymentSources || []).length;
  let repaymentPolicyError = null;
  try { session.validateRepaymentDrafts(); } catch (error) { repaymentPolicyError = error; }
  const undecided = draft.candidates.filter(candidate => !draft.duplicateDecisions.has(candidate.id)).length;
  const holdings = holdingGroups();
  const holdingOpen = holdings.groups.filter(group => !['combined', 'separate'].includes(group.mode)).length;
  const needsSource = !draft.backup && draft.items.some(item => item.source === '待指定') && !ui.sourceOverride;
  const unresolved = (draft.cross?.pending || 0) + undecided + unresolvedRepayments + (credit.conflicts || []).length + (credit.unresolved || []).length + (repaymentPolicyError ? 1 : 0) + holdingOpen + (holdings.error ? 1 : 0) + (needsSource ? 1 : 0);
  const selected = draft.backup ? [] : session.selectedImportItems();
  const hasWork = Boolean(draft.cross?.matches.length || selected.length || result.accountPlan?.added || result.accountPlan?.openings || credit.added || Object.keys(credit.reused || {}).length);
  return { result, credit, undecided, unresolvedRepayments, repaymentPolicyError, holdings, holdingOpen, needsSource, unresolved, selected, hasWork };
}

/** Classic renderHoldingReview: groups of 零钱通 / 余额宝 moves needing combined/separate. */
export function holdingGroups() {
  if (draft.backup || !draft.preview) return { groups: [] };
  const L = window.QingZhangLedger;
  try {
    if (draft.preview.creditItems?.length) {
      const credit = session.currentCreditPlan();
      const selectedIds = new Set(session.selectedImportItems().map(item => item.id));
      return { groups: decorate(L.holdingCandidates(credit.accounts, credit.items.filter(item => selectedIds.has(item.id)))) };
    }
    const matching = session.selectedImportItems().filter(item => !item.role && !item.targetAccountId && !item.targetAccount && L.holdingProduct(item));
    if (!matching.length) return { groups: [] };
    const accounts = clone(draft.preview.accountPlan?.accounts || store.ledger.accounts);
    const items = clone(matching);
    const incomingList = draft.metadata?.accounts || [];
    const accountsById = new Map(accounts.map(item => [item.id, item]));
    const accountsByNameCurrency = new Map();
    for (const item of accounts) {
      const key = `${item.name}\0${item.currency}`;
      if (!accountsByNameCurrency.has(key)) accountsByNameCurrency.set(key, item);
    }
    for (const txn of items) {
      const incoming = incomingList.find(account => account.id === txn.accountId || account.name === txn.account);
      const id = draft.accountChoices.get(incoming?.id) || draft.preview.accountPlan?.accountIds[txn.accountId] || txn.accountId;
      const account = accountsById.get(id) || accountsByNameCurrency.get(`${txn.account}\0${txn.currency}`);
      if (account) { txn.accountId = account.id; txn.account = account.name; }
    }
    return { groups: decorate(L.holdingCandidates(accounts, items)) };
  } catch (error) {
    return { groups: [], error };
  }
}
const decorate = groups => groups.map(group => ({ ...group, mode: draft.holdingChoices[group.key] || group.account.holdingPolicies?.[group.product]?.mode || '' }));

function replaceContents(target, next) {
  const savedAt = target.savedAt;
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, next);
  if (savedAt) target.savedAt = savedAt;
}

/** Current books as a classic JSON backup (the replace-restore safety copy). */
export function backupJson() {
  const { savedAt, ...books } = store.ledger;
  void savedAt;
  return JSON.stringify({ format: 'qingzhang-backup', ...books, exportedAt: new Date().toISOString() }, null, 2);
}

/**
 * Save the draft into the books: one revision-locked commit.
 * → { ok, summary: {added, duplicates, skipped, accounts, openings, mappedAccounts}, batchId, error }
 * On failure the draft stays as it was (ui.conflict marks a 409).
 */
export async function commitDraft() {
  if (draft.committing || !hasDraft()) return { ok: false, error: new ImportError('nothingToSave') };
  draft.committing = true;
  ui.conflict = false;
  notify();
  let summary = null;
  let batchId = '';
  const label = draft.fileNames.join('、') || '账单导入';
  try {
    const result = await store.commit(books => {
      let next;
      let before = null;
      let record = false;
      if (draft.backup) {
        const replace = ui.restoreMode === 'replace';
        if (!replace) { before = clone(books); record = true; }
        const merged = pipeline.mergeBackup(books, clone(draft.backup), replace);
        next = merged.state;
        summary = { added: merged.added, duplicates: merged.duplicates, replaced: replace };
      } else {
        if (draft.cross?.pending) throw new ImportError('nothingToSave');
        const prepared = session.prepare(ui.sourceOverride, { deduplicate: pipeline.deduplicate, alignImportedAccounts: pipeline.alignImportedAccounts, accountKindForSource: pipeline.accountKindForSource, uid });
        next = prepared.state;
        if (draft.cross?.matches.length) {
          const targets = new Map(next.transactions.map(row => [row.id, row]));
          next.statementLinks ||= [];
          const claimed = new Set(next.statementLinks.filter(link => link.crossSource).map(link => link.transactionId));
          for (const { row, target } of draft.cross.matches) {
            const transaction = targets.get(target.id);
            if (!transaction || claimed.has(target.id)) throw new ImportError('nothingToSave');
            claimed.add(target.id);
            const line = row.statementLine || { documentKey: row.id, lineKey: row.id };
            const link = window.QingZhangStatementLinks.createLink({ id: uid(), line: { ...line, signature: line.signature || row.id }, transaction, accounts: next.accounts });
            const bankId = draft.preview.accountPlan?.accountIds?.[row.accountId] || row.accountId;
            link.crossSource = { rowId: row.id, source: row.source, externalId: row.externalId || '', orderKey: row.externalId ? orderKey(row) : '',
              ...statementEvidence(row, bankId) };
            next.statementLinks.push(link);
          }
          prepared.recordBatch = true;
          prepared.result.duplicates += draft.cross.matches.length;
        }
        before = prepared.before;
        record = prepared.recordBatch;
        summary = prepared.result;
      }
      pipeline.ensureAccounts(next);
      if (!draft.backup && draft.preview.bankItems?.length) {
        // Retain the original account even if the user later moves the
        // transaction. A bank balance can only belong to its source account.
        const imported = new Set(draft.preview.bankItems.map(row => row.id));
        const existing = new Set(books.transactions.map(row => row.id));
        for (const row of next.transactions) {
          if (imported.has(row.id) && !existing.has(row.id) && row.raw?.['银行余额'] != null) {
            row.bankStatementAccountId = row.accountId;
          }
        }
      }
      if (record) {
        const id = uid();
        window.QingZhangImportSession.recordBatch(before, next, { id, label, importedAt: new Date().toISOString() });
        if ((next.importBatches || []).some(batch => batch.id === id)) batchId = id;
      }
      replaceContents(books, next);
    });
    if (!result.ok) {
      ui.conflict = result.error?.code === 'conflict' || result.stale === true;
      return { ok: false, error: result.error };
    }
    session.reset();
    Object.assign(ui, { files: [], rawFiles: [], columnMappings: {}, sourceOverride: '', error: null, progress: null, edited: new Set(), conflict: false, restoreMode: 'merge', readAt: '' });
    return { ok: true, summary, batchId };
  } finally {
    draft.committing = false;
    notify();
  }
}

/** After a 409: load the latest books and re-check the draft against them. */
export async function reloadBooks() {
  await store.load({ force: true });
  ui.conflict = false;
  if (draft.preview && !draft.backup) session.recalculateImportPlan({ preserveDecisions: true });
  if (draft.backup) setRestoreMode(ui.restoreMode);
  notify();
}

// ---------------------------------------------------------------- import history (undo)

export const batches = () => [...(store.ledger?.importBatches || [])].sort((a, b) => String(b.importedAt || '').localeCompare(String(a.importedAt || '')));

/** Dry run of the classic undo: what would go. Throws when the batch is gone or undone. */
export const previewUndo = id => window.QingZhangImportBatches.undo(store.ledger, id);

/** Undo one import batch (classic undoImport) in one revision-locked commit. */
export async function undoBatch(id) {
  let outcome = null;
  const result = await store.commit(books => {
    outcome = window.QingZhangImportBatches.undo(books, id);
    replaceContents(books, outcome.state);
  });
  return result.ok ? { ok: true, result: outcome } : { ok: false, error: result.error };
}
