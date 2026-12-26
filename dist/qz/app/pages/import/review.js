// Check what Qingzhang found — design: canvas/ImportReview.dc.html.
// Ports every review section of the classic preview (renderImportPreview):
// counts, possible duplicates (a decision is required), account mapping (new vs
// existing, credit cards), Alipay payment-method groups, credit-card repayments,
// savings (零钱通/余额宝) moves, the source picker, backup restore mode, bank
// balance checks and the entry list with a per-entry editor. "Add N entries"
// saves everything in one revision-locked commit.
import { t, register, formatDate, formatNumber, formatMoney, formatTime } from '../../../shared/i18n.js';
import { html, icon, pageHead, notice, status, amount, emptyState, on, openDialog, confirmDialog, toast, download, setFieldError, announce, ensureStylesheet } from '../../ui.js';
import { store } from '../../store.js';
import { categoryLabel, kindLabel, today } from '../../money.js';
import { pipeline, session, draft, ui, hasDraft, reviewState, entryAccounts, saveEntry, restoreEntry, setHoldingChoice, setRestoreMode, setSourceOverride, commitDraft, reloadBooks, resetDraft, backupJson, subscribe } from '../../lib/import-draft.js';
import { FILE_KIND_KEYS, backLink, errorText, sourceName, methodLabel, accountName, undoFlow } from './shared.js';
import { confidenceChip } from '../money/_money-b-shared.js';
import strings from './review.i18n.js';

register(strings);

const ENTRY_PAGE = 100;
const DUP_PAGE = 25;

let actionError = null;  // last refused choice or save, shown at the top
let filter = '';         // review | all; '' = review when anything needs a look (the design leads with it)
let entryLimit = ENTRY_PAGE;
let dupLimit = DUP_PAGE;
let lastDraftKey = '';

const money = (value, currency) => formatMoney(value, currency);
const option = (value, label, chosen) => html`<option value="${value}" ${value === chosen ? 'selected' : ''}>${label}</option>`;
const accountOption = (account, chosen) => option(account.id, t('importReview.accountOption', { name: accountName(account.name), currency: account.currency }), chosen);
const sectionHead = (id, title, text = '') => html`<div style="display:flex;flex-direction:column;gap:4px"><h2 class="heading" id="${id}">${title}</h2>${text ? html`<p class="small hz-muted">${text}</p>` : ''}</div>`;
const isSkip = decision => decision === 'skip' || decision?.choice === 'skip';

// ---------------------------------------------------------------- counts

function kpis(state) {
  const { result, credit } = state;
  const review = state.reviewItems.length;
  const sureCount = Math.max(0, draft.items.length - review);
  const skippedDuplicates = draft.candidates.filter(candidate => isSkip(draft.duplicateDecisions.get(candidate.id))).length;
  const plan = result.accountPlan;
  const duplicates = (result.duplicates || 0) + (draft.cross?.matches.length || 0);
  const tiles = [
    {
      icon: 'file-check',
      label: t('importReview.kpiRead'),
      value: formatNumber(draft.items.length),
      foot: !draft.backup && state.selected.length !== draft.items.length
        ? t('importReview.kpiSelected', { count: formatNumber(state.selected.length), review: formatNumber(review) })
        : review > 0 && !draft.backup
          ? t('importReview.kpiReadBreakdown', { sure: formatNumber(sureCount), review: formatNumber(review) })
          : t('importReview.kpiReadFoot', { count: draft.fileNames.length }),
    },
    review > 0 && {
      icon: 'circle-help',
      label: t('importReview.kpiReview'),
      value: formatNumber(review),
      foot: t('importReview.kpiReviewSubset', { total: formatNumber(draft.items.length) }),
    },
    (duplicates > 0 || draft.candidates.length > 0) && { icon: 'copy', label: t('importReview.kpiDuplicates'), value: formatNumber(duplicates), foot: draft.candidates.length ? t('importReview.kpiPossible', { count: draft.candidates.length, skip: skippedDuplicates }) : t('importReview.kpiDuplicatesFoot') },
    result.skipped > 0 && { icon: 'list-filter', label: t('importReview.kpiSkipped'), value: formatNumber(result.skipped || 0), foot: t('importReview.kpiSkippedFoot') },
  ].filter(Boolean);
  if (result.unreadable) tiles.push({ icon: 'file-x', label: t('importReview.kpiUnreadable'), value: formatNumber(result.unreadable), foot: t('importReview.kpiUnreadableFoot') });
  if (plan && !draft.backup && (plan.added || plan.openings || credit.added || draft.accountChoices.size)) {
    const existing = draft.accountChoices.size;
    tiles.push({ icon: 'landmark', label: t('importReview.kpiAccounts'), value: formatNumber(Math.max(0, (plan.added || 0) - existing) + (credit.added || 0)), foot: plan.openings ? t('importReview.kpiOpenings', { count: plan.openings }) : existing ? t('importReview.kpiExisting', { count: existing }) : t('importReview.kpiAccountsFoot') });
  }
  return html`<div class="hz-kpis">${tiles.map(tile => html`<div class="hz-kpi"><span class="hz-kpi__label">${icon(tile.icon)}${tile.label}</span><span class="hz-kpi__value">${tile.value}</span><span class="hz-kpi__foot">${tile.foot}</span></div>`)}</div>`;
}

function declaredCountNotice() {
  const mismatched = (ui.files || []).filter(f =>
    f.status === 'read'
    && Number.isInteger(f.declaredCount)
    && Number.isInteger(f.actualDataRows)
    && f.declaredCount !== f.actualDataRows
  );
  if (!mismatched.length) return '';
  return mismatched.map(f => notice(
    'info',
    t('importReview.declaredLead'),
    t('importReview.declaredMismatch', {
      file: f.name,
      declared: formatNumber(f.declaredCount),
      actual: formatNumber(f.actualDataRows),
      read: formatNumber(f.entries),
      skipped: formatNumber(f.skipped || 0),
    }),
  ));
}

function warnings(state) {
  const { credit, repaymentPolicyError } = state;
  const name = id => draft.items.find(item => item.id === id)?.merchant || (draft.metadata?.accounts || []).find(account => account.id === id)?.name || id;
  const lines = [
    ...(credit.candidates || []).filter(candidate => !draft.repaymentLinks.has(candidate.entry.id)).map(candidate => t('importReview.warnCrossSource', { merchant: candidate.entry.merchant })),
    ...(credit.missingRepaymentSources || []).map(id => t('importReview.warnPickBank', { name: name(id) })),
    ...(credit.conflicts || []).map(item => errorText(new Error(typeof item === 'string' ? item : item.message || JSON.stringify(item)))),
    ...(credit.unresolved || []).map(id => t('importReview.warnPickCard', { name: name(id) })),
  ];
  if (repaymentPolicyError) lines.unshift(errorText(repaymentPolicyError));
  const ignoredMethod = draft.items.filter(item => draft.ignoredMethodGroups.has(item.paymentMethodGroupKey)).length;
  if (ignoredMethod && ignoredMethod === draft.items.length) lines.unshift(t('importReview.warnAllIgnored'));
  if (state.holdings.error) lines.push(errorText(state.holdings.error));
  return lines.length ? html`<div class="hz-notice hz-notice--warn" role="status">${icon('triangle-alert')}<span>${lines.map((line, index) => html`${index ? html`<br>` : ''}${line}`)}</span></div>` : '';
}

// ---------------------------------------------------------------- sections

function balanceChecks(state) {
  const { result } = state;
  const checks = result.creditItems?.length ? [] : result.bankItems?.length ? reconcile(result) : (result.bankReconciliations || []);
  if (!checks.length) return '';
  return html`<section style="display:flex;flex-direction:column;gap:10px" aria-labelledby="rv-bal-h">
    ${sectionHead('rv-bal-h', t('importReview.balanceTitle'), t('importReview.balanceText'))}
    ${checks.map(check => {
      const rows = session.selectedImportItems().filter(row => row.accountId === check.accountId && row.currency === check.currency);
      const total = sign => money(rows.reduce((sum, row) => sum + Math.max(0, Math.round(row.amount * 100) * sign), 0) / 100, check.currency);
      return html`<div class="small">${accountName(check.accountName)} · ${t('importReview.bankTotals',{ count: rows.length, income: total(1), expenses: total(-1) })}</div>`;
    })}
    ${checks.map(check => html`<div class="hz-notice ${check.difference ? 'hz-notice--warn' : 'hz-notice--ok'}">${icon(check.difference ? 'triangle-alert' : 'circle-check')}<span>
      <strong>${check.difference ? t('importReview.balanceOff', { account: accountName(check.accountName) }) : t('importReview.balanceMatch', { account: accountName(check.accountName) })}</strong>
      ${t('importReview.balanceDetail', { date: formatDate(check.time.slice(0, 10), 'medium'), time: formatTime(check.time), statement: money(check.statementBalance, check.currency), books: money(check.projectedBalance, check.currency) })}
      ${check.difference ? t(check.difference > 0 ? 'importReview.balanceMore' : 'importReview.balanceLess', { amount: money(Math.abs(check.difference), check.currency) }) : ''}
      ${state.unresolved ? t('importReview.balancePending') : ''}
    </span></div>`)}
  </section>`;
}
// Classic: bank PDF checks are recomputed against the current selection.
const reconcile = result => pipeline.reconcileBankBalances(result.bankItems, result.accountPlan, session.selectedImportItems(), store.ledger.transactions);

function crossSection() {
  const cross = draft.cross;
  if (!cross?.groups.length) return '';
  const label = row => [sourceName(row.source), row.account, row.raw?.['收/付款方式'] || row.raw?.支付方式, row.externalId].filter(Boolean).join(' · ');
  return html`<section class="hz-card" style="padding:16px;min-width:0;overflow-wrap:anywhere">
    <h2 class="heading">${t('importReview.cross', { merged: cross.matches.length, pending: cross.pending })}</h2>
    ${cross.groups.slice(0, dupLimit).map(({ row, options, auto, choice }) => html`
      <label class="hz-field" style="padding:12px 0;min-width:0">
        <strong>${row.merchant} · ${money(row.amount,row.currency)} · ${row.id.startsWith('cmb-debit-pdf:') ? row.date : row.time}</strong>
        <span>${label(row)}</span>
        <span class="small hz-muted">${t(auto ? 'importReview.matched' : 'importReview.possible')}</span>
        <select class="hz-select" style="max-width:100%;min-width:0" data-cross="${row.id}">
          ${option('', t('importReview.choose'), choice)}
          ${options.map(({target}) => option(target.id, t('importReview.merge', {entry: label(target) + ' · ' + target.time}), choice))}
          ${option('separate', t('importReview.separate'), choice)}
        </select>
      </label>`)}
    ${cross.groups.length > dupLimit ? html`<button class="hz-btn hz-btn--secondary" data-action="more-dups">${t('importReview.listMore',{count: Math.min(DUP_PAGE,cross.groups.length - dupLimit)})}</button>` : ''}
  </section>`;
}

function duplicatesSection() {
  if (!draft.candidates.length) return '';
  const visible = draft.candidates.slice(0, dupLimit);
  const remaining = draft.candidates.length - visible.length;
  return html`<section style="display:flex;flex-direction:column;gap:10px" aria-labelledby="rv-dup-h">
    ${sectionHead('rv-dup-h', t('importReview.dupTitle', { count: draft.candidates.length }), t('importReview.dupText'))}
    ${draft.candidates.length > 1 ? html`<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-dup-all="skip">${icon('copy')}${t('importReview.dupSkipAll', { count: formatNumber(draft.candidates.length) })}</button>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-dup-all="import">${icon('plus')}${t('importReview.dupImportAll', { count: formatNumber(draft.candidates.length) })}</button>
    </div>` : ''}
    ${visible.map((candidate, index) => {
      const txn = candidate.transaction;
      const decision = draft.duplicateDecisions.get(candidate.id);
      const choice = isSkip(decision) ? 'skip' : decision === 'import' ? 'import' : '';
      return html`<div class="hz-card ${choice ? 'hz-card--tint' : ''}" style="padding:16px 18px;display:flex;flex-wrap:wrap;gap:12px 16px;align-items:center">
        <div style="flex:1 1 260px;min-width:0;display:flex;flex-direction:column;gap:4px">
          <strong style="font:600 15px/20px var(--font-sans)">${txn.merchant}</strong>
          <span class="small hz-muted">${t('importReview.dupWhen', { date: formatDate(txn.date, 'medium'), time: formatTime(txn.time), account: accountName(txn.account) })}, ${amount(txn.amount, txn.currency, { flow: txn.flow })}</span>
          <span class="small">${t('importReview.dupThis', { source: sourceName(txn.source), category: categoryLabel(txn.category) })}</span>
          <ul class="small hz-muted" style="margin:0;padding-left:18px">${candidate.similar.map(old => html`<li>${t('importReview.dupOld', { merchant: old.merchant, source: sourceName(old.source), category: categoryLabel(old.category) })}</li>`)}</ul>
        </div>
        <div role="radiogroup" aria-label="${t('importReview.dupGroup', { merchant: txn.merchant })}" style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="hz-chip ${choice === 'skip' ? 'is-active' : ''}" style="min-height:44px" type="button" role="radio" aria-checked="${choice === 'skip' ? 'true' : 'false'}" id="rv-dup-${index}-skip" data-duplicate="${candidate.id}" data-choice="skip">${icon('copy')}${t('importReview.dupSkip')}</button>
          <button class="hz-chip ${choice === 'import' ? 'is-active' : ''}" style="min-height:44px" type="button" role="radio" aria-checked="${choice === 'import' ? 'true' : 'false'}" id="rv-dup-${index}-import" data-duplicate="${candidate.id}" data-choice="import">${icon('plus')}${t('importReview.dupImport')}</button>
        </div>
      </div>`;
    })}
    ${remaining > 0 ? html`<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;justify-content:space-between">
      <span class="small hz-muted" data-dups-count>${t('importReview.listShowing', { shown: formatNumber(visible.length), total: formatNumber(draft.candidates.length) })}</span>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="more-dups">${t('importReview.listMore', { count: formatNumber(Math.min(DUP_PAGE, remaining)) })}</button>
    </div>` : ''}
  </section>`;
}

function accountsSection() {
  const candidates = session.importAccountCandidates();
  const creditAccounts = (draft.metadata?.accounts || []).filter(account => account.kind === '信用卡' && account.statementKey);
  if (!draft.preview || draft.backup || (!candidates.length && !creditAccounts.length)) return '';
  const existing = store.ledger.accounts.filter(account => !account.hidden);
  const plan = draft.preview.creditPlan || {};
  return html`<section style="display:flex;flex-direction:column;gap:10px" aria-labelledby="rv-acc-h">
    ${sectionHead('rv-acc-h', t('importReview.accTitle'), t('importReview.accText'))}
    ${creditAccounts.map(account => {
      const selected = draft.accountChoices.get(account.id) || plan.accountIds?.[account.id] || '';
      const target = plan.accounts?.find(item => item.id === selected);
      const isNew = target?.id === account.id && !store.ledger.accounts.some(item => item.id === account.id);
      const value = isNew ? `new:${account.id}` : target ? target.id : '';
      const cards = existing.filter(item => item.kind === '信用卡' && item.currency === account.currency);
      return html`<div class="hz-card" style="padding:12px 16px;display:flex;gap:12px;flex-wrap:wrap;align-items:center">
        <div style="flex:1 1 220px;min-width:0"><strong style="font:600 15px/20px var(--font-sans)">${account.name}</strong><span class="small hz-muted" style="display:block">${account.cardLast4s?.length ? t('importReview.accCardEnding', { currency: account.currency, digits: account.cardLast4s.join(', ') }) : t('importReview.accCard', { currency: account.currency })}</span></div>
        <label class="hz-field" style="flex:0 1 300px"><span class="hz-label">${t('importReview.accCardPick')}</span>
          <select class="hz-select" id="rv-credit-${account.id}" data-credit-account="${account.id}">${option('', t('importReview.accCardChoose'), value)}${cards.map(card => accountOption(card, value))}${option(`new:${account.id}`, t('importReview.accCardNew', { name: account.name }), value)}</select></label>
      </div>`;
    })}
    ${candidates.map(account => {
      const choice = draft.accountChoices.get(account.id) || '';
      const compatible = existing.filter(item => item.currency === account.currency
        && (account.kind !== '信用卡' || item.kind === '信用卡')
        && (!account.offerAccountChoice || item.kind === '银行'));
      return html`<div class="hz-card" style="padding:12px 16px;display:flex;gap:12px;flex-wrap:wrap;align-items:center">
        <div style="flex:1 1 220px;min-width:0"><strong style="font:600 15px/20px var(--font-sans)">${accountName(account.name)}</strong><span class="small hz-muted" style="display:block">${choice ? t('importReview.accInto') : t('importReview.accNewKind', { currency: account.currency, kind: kindLabel(account.kind) })}</span></div>
        <label class="hz-field" style="flex:0 1 300px"><span class="hz-label">${t('importReview.accPick')}</span>
          <select class="hz-select" id="rv-acc-${account.id}" data-import-account="${account.id}">${option('', t('importReview.accNew', { name: accountName(account.name), currency: account.currency }), choice)}${compatible.map(item => accountOption(item, choice))}</select></label>
      </div>`;
    })}
  </section>`;
}

function methodsSection() {
  const groups = session.paymentMethodCandidates();
  if (!draft.preview || draft.backup || !groups.length) return '';
  return html`<section style="display:flex;flex-direction:column;gap:10px" aria-labelledby="rv-pm-h">
    ${sectionHead('rv-pm-h', t('importReview.pmTitle'), t('importReview.pmText'))}
    ${groups.map(group => {
      const selected = group.ignored ? 'ignore' : group.choice || `new:${group.incomingId}`;
      const existing = store.ledger.accounts.filter(account => !account.hidden && account.currency === group.currency);
      return html`<div class="hz-card ${group.ignored ? 'hz-card--sunken' : ''}" style="padding:12px 16px;display:flex;gap:12px;flex-wrap:wrap;align-items:center">
        <div style="flex:1 1 220px;min-width:0"><strong style="font:600 15px/20px var(--font-sans)">${methodLabel(group.label)}</strong><span class="small hz-muted" style="display:block">${group.ignored ? t('importReview.pmIgnored', { count: group.itemIds.length, currency: group.currency }) : t('importReview.pmMeta', { count: group.itemIds.length, currency: group.currency })}</span></div>
        <label class="hz-field" style="flex:0 1 300px"><span class="hz-label">${t('importReview.pmPick')}</span>
          <select class="hz-select" id="rv-pm-${group.key}" data-payment-method="${group.key}">${option(`new:${group.incomingId}`, t('importReview.pmNew', { name: accountName(group.account?.name || `支付宝 · ${group.label}`) }), selected)}${existing.map(account => accountOption(account, selected))}${option('ignore', t('importReview.pmIgnore'), selected)}</select></label>
      </div>`;
    })}
  </section>`;
}

function repaymentsSection() {
  const credit = draft.preview?.creditPlan;
  const entries = draft.items.filter(item => item.role === 'repayment');
  if (!entries.length) return '';
  const candidates = new Map((credit?.candidates || []).map(candidate => [candidate.entry.id, candidate.transactions]));
  const ignored = session.ignoredRepaymentIds();
  const ignoredCount = entries.filter(item => ignored.has(item.id)).length;
  return html`<section style="display:flex;flex-direction:column;gap:10px" aria-labelledby="rv-rep-h">
    ${sectionHead('rv-rep-h', t('importReview.repTitle'))}
    ${ignoredCount ? notice('info', t('importReview.repIgnoredLead', { count: ignoredCount }), t('importReview.repIgnoredText')) : notice('ok', t('importReview.repRecordLead'), t('importReview.repRecordText'))}
    ${entries.map(entry => {
      const policy = session.repaymentDraftFor(entry);
      const overridden = draft.repaymentOverrides.has(entry.id);
      const record = policy.mode === 'record' || overridden;
      const source = draft.repaymentSources.get(entry.id) || policy.accountId || '';
      const link = draft.repaymentLinks.get(entry.id) || '';
      const banks = store.ledger.accounts.filter(account => !account.hidden && account.kind === '银行' && account.currency === entry.currency);
      const invalid = record && !session.validRepaymentBank(store.ledger.accounts.find(account => account.id === source), entry.currency);
      const matches = candidates.get(entry.id) || [];
      return html`<div class="hz-card" style="padding:14px 16px;display:flex;flex-direction:column;gap:10px">
        <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
          <div style="flex:1 1 200px;min-width:0"><strong style="font:600 15px/20px var(--font-sans)">${entry.merchant}</strong><span class="small hz-muted" style="display:block">${formatDate(entry.date, 'medium')} · ${money(Math.abs(entry.amount), entry.currency)} · ${accountName(entry.targetAccount || entry.account)}</span></div>
          <label class="hz-field" style="flex:0 1 280px"><span class="hz-label">${t('importReview.repMode')}</span>
            <select class="hz-select" id="rv-repmode-${entry.id}" data-repayment-mode="${entry.id}">${option('ignore', t('importReview.repModeIgnore'), record ? 'record' : 'ignore')}${option('record', t('importReview.repModeRecord'), record ? 'record' : 'ignore')}</select></label>
        </div>
        ${invalid ? html`<p class="small" style="color:var(--danger);display:flex;gap:6px;align-items:center">${icon('triangle-alert')}${t('importReview.repInvalid')}</p>` : ''}
        ${record ? html`<label class="hz-field"><span class="hz-label">${t('importReview.repSource')}</span>
          <select class="hz-select" id="rv-repsrc-${entry.id}" data-repayment-source="${entry.id}">${option('', t('importReview.repSourceChoose'), source)}${banks.map(account => accountOption(account, source))}</select></label>` : ''}
        ${overridden ? '' : html`<label class="small" style="display:flex;gap:8px;align-items:center;min-height:44px"><input class="hz-check" type="checkbox" id="rv-repmem-${entry.id}" data-repayment-remember="${entry.id}" ${policy.remember ? 'checked' : ''}>${t('importReview.repRemember')}</label>`}
        ${record && matches.length ? html`<fieldset style="border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:8px"><legend class="small" style="font-weight:600;margin-bottom:6px">${t('importReview.repCross')}</legend>
          ${matches.map(old => html`<label class="small" style="display:flex;gap:8px;align-items:center;min-height:44px"><input type="radio" name="rv-link-${entry.id}" value="${old.id}" data-repayment-link="${entry.id}" ${link === old.id ? 'checked' : ''}>${t('importReview.repReuse', { from: accountName(old.account), to: accountName(old.targetAccount), date: formatDate(old.date, 'medium'), amount: money(Math.abs(old.amount), old.currency) })}</label>`)}
          <label class="small" style="display:flex;gap:8px;align-items:center;min-height:44px"><input type="radio" name="rv-link-${entry.id}" value="new" data-repayment-link="${entry.id}" ${link === 'new' ? 'checked' : ''}>${t('importReview.repNew')}</label>
        </fieldset>` : ''}
      </div>`;
    })}
  </section>`;
}

function holdingsSection(state) {
  const { groups } = state.holdings;
  if (!groups.length) return '';
  return html`<section style="display:flex;flex-direction:column;gap:10px" aria-labelledby="rv-hold-h">
    ${sectionHead('rv-hold-h', t('importReview.holdTitle'), t('importReview.holdText'))}
    ${groups.map((group, index) => html`<div class="hz-card" style="padding:12px 16px;display:flex;gap:12px;flex-wrap:wrap;align-items:center">
      <div style="flex:1 1 220px;min-width:0"><strong style="font:600 15px/20px var(--font-sans)">${accountName(group.account.name)} → ${group.product}</strong><span class="small hz-muted" style="display:block">${t('importReview.holdCount', { count: group.transactions.length })}</span></div>
      <label class="hz-field" style="flex:0 1 320px"><span class="hz-label">${t('importReview.holdPick')}</span>
        <select class="hz-select" id="rv-hold-${index}" data-holding-choice="${group.key}">${option('', t('importReview.holdChoose'), group.mode)}${option('combined', t('importReview.holdCombined'), group.mode)}${option('separate', t('importReview.holdSeparate'), group.mode)}</select></label>
    </div>`)}
  </section>`;
}

function sourceAndRestore(state) {
  const parts = [];
  if (state.needsSource || (!draft.backup && draft.items.some(item => item.source === '待指定'))) {
    parts.push(html`<label class="hz-field" style="max-width:420px"><span class="hz-label">${t('importReview.sourceLabel')}</span>
      <select class="hz-select" name="source" id="rv-source" aria-invalid="${state.needsSource ? 'true' : 'false'}">${option('', t('importReview.sourceChoose'), ui.sourceOverride)}${[['微信', 'importShared.source.wechat'], ['支付宝', 'importShared.source.alipay'], ['银行', 'importShared.source.bank']].map(([value, key]) => option(value, t(key), ui.sourceOverride))}</select>
      <span class="hz-hint">${t('importReview.sourceHint')}</span></label>`);
  }
  if (draft.backup) {
    parts.push(html`<fieldset style="border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:10px"><legend class="heading" style="margin-bottom:8px">${t('importReview.restoreTitle')}</legend>
      ${[['merge', 'importReview.restoreMerge', 'importReview.restoreMergeHelp'], ['replace', 'importReview.restoreReplace', 'importReview.restoreReplaceHelp']].map(([value, label, help]) => html`<label class="hz-card ${ui.restoreMode === value ? 'hz-card--tint' : ''}" style="padding:14px 16px;display:flex;gap:12px;align-items:flex-start;cursor:pointer">
        <input type="radio" name="restore" value="${value}" id="rv-restore-${value}" ${ui.restoreMode === value ? 'checked' : ''} style="margin-top:3px;accent-color:var(--tide)">
        <span style="display:flex;flex-direction:column;gap:4px"><span class="label">${t(label)}</span><span class="small hz-muted">${t(help)}</span></span>
      </label>`)}
    </fieldset>`);
  }
  return parts.length ? html`<section style="display:flex;flex-direction:column;gap:14px">${parts}</section>` : '';
}

// ---------------------------------------------------------------- entries

function entryStatus(item, sets) {
  if (draft.cross?.omitted.has(item.id)) return status('neutral', t('importReview.linked'), 'copy');
  if (sets.ignoredMethod) return status('neutral', t('importReview.stIgnoredGroup'), 'circle-x');
  if (sets.ignoredRepayment) return status('neutral', t('importReview.stIgnoredRepayment'), 'circle-x');
  if (sets.reused) return status('info', t('importReview.stLinked'), 'link');
  if (sets.candidate) {
    const decision = draft.duplicateDecisions.get(item.id);
    if (isSkip(decision)) return status('neutral', t('importReview.stSkip'), 'copy');
    if (decision === 'import') return status('ok', t('importReview.stKeep'));
    return status('pending', t('importReview.stDecide'), 'circle-help');
  }
  if (item.confirmed) return status('ok', t('importReview.stSure'));
  return Number.isFinite(Number(item.confidence)) && item.confidence !== null && item.confidence !== '' ? confidenceChip(item.confidence) : status('pending', t('importReview.stLook'), 'circle-help');
}

function entriesSection(state) {
  const credit = state.credit;
  const { candidateIds, reviewItems: review } = state;
  const ignoredRepayments = new Set((credit.ignoredRepayments || []).map(item => item.id));
  const shown = review.length ? filter || 'all' : 'all';
  const rows = shown === 'review' ? review : draft.items;
  const visibleRows = rows.slice(0, entryLimit);
  const remaining = rows.length - visibleRows.length;
  const openings = (draft.metadata?.accounts || []).filter(account => account.bankOpening && state.result.accountPlan?.appliedOpeningIds?.includes(account.id));
  return html`<section style="display:flex;flex-direction:column;gap:12px" aria-labelledby="rv-list-h">
    ${sectionHead('rv-list-h', t('importReview.listTitle'), draft.backup ? t('importReview.listBackupText') : t('importReview.listText'))}
    ${draft.backup || !review.length ? '' : html`<div class="hz-tabs" role="group" aria-label="${t('importReview.listFilter')}">
      ${[['all', t('importReview.filterAll'), draft.items.length], ['review', t('importReview.filterReview'), review.length]].map(([value, label, count]) => html`<button class="hz-tab ${shown === value ? 'is-active' : ''}" type="button" id="rv-filter-${value}" data-filter="${value}" aria-pressed="${shown === value ? 'true' : 'false'}">${label}<span class="hz-count hz-count--quiet">${formatNumber(count)}</span></button>`)}
    </div>`}
    ${rows.length || openings.length ? html`<div class="hz-tablewrap" style="position:relative"><table class="hz-table qz-review-rows" aria-labelledby="rv-list-h">
      <thead><tr><th>${t('importReview.colDate')}</th><th>${t('importReview.colMerchant')}</th><th>${t('importReview.colCategory')}</th><th class="is-num">${t('importReview.colAmount')}</th><th>${t('importReview.colStatus')}</th>${draft.backup ? '' : html`<th><span class="hz-visually-hidden">${t('importReview.colActions')}</span></th>`}</tr></thead>
      <tbody>
        ${visibleRows.map(item => {
          const sets = { ignoredMethod: draft.ignoredMethodGroups.has(item.paymentMethodGroupKey), ignoredRepayment: ignoredRepayments.has(item.id), reused: Boolean(credit.reused?.[item.id]), candidate: candidateIds.has(item.id) };
          const dim = sets.ignoredMethod || isSkip(draft.duplicateDecisions.get(item.id));
          return html`<tr style="${dim ? 'opacity:.55' : ''}">
            <td style="white-space:nowrap">${formatDate(item.date, 'medium')}${item.transactionDate ? html`<span class="small hz-muted" style="display:block">${t('importReview.booked', { date: formatDate(item.transactionDate, 'medium') })}</span>` : ''}</td>
            <td>${item.merchant}${!item.role || item.targetAccount ? html`<span class="small hz-muted" style="display:block">${accountName(item.account)}${item.targetAccount ? ` → ${accountName(item.targetAccount)}` : ''}</span>` : ''}</td>
            <td>${categoryLabel(item.category)}</td>
            <td class="is-num" style="white-space:nowrap">${amount(item.amount, item.currency, { flow: item.flow })}</td>
            <td>${entryStatus(item, sets)}</td>
            ${draft.backup ? '' : html`<td><div style="display:flex;gap:4px;justify-content:flex-end;flex-wrap:wrap">
              ${sets.ignoredRepayment ? html`<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" id="rv-inc-${item.id}" data-repayment-include="${item.id}">${t('importReview.include')}</button>` : html`<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" id="rv-edit-${item.id}" data-edit="${item.id}" aria-label="${t('importReview.editLabel', { merchant: item.merchant })}">${t('action.edit')}</button>`}
              ${ui.edited.has(item.id) ? html`<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-reset="${item.id}">${t('importReview.restoreEntry')}</button>` : ''}
            </div></td>`}
          </tr>`;
        })}
        ${openings.map(account => {
          const matched = state.result.accountPlan.accounts.find(item => item.id === state.result.accountPlan.accountIds[account.id]) || account;
          return html`<tr><td>${formatDate(account.openingDate, 'medium')}</td><td>${accountName(matched.name)}</td><td>${t('importReview.openingRow')}</td><td class="is-num">${money(account.openingBalance, account.currency)}</td><td>${status('info', t('importReview.openingStatus'), 'scale')}</td>${draft.backup ? '' : html`<td></td>`}</tr>`;
        })}
      </tbody></table></div>
      ${remaining > 0 ? html`<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;justify-content:space-between">
        <span class="small hz-muted" data-entries-count>${t('importReview.listShowing', { shown: formatNumber(visibleRows.length), total: formatNumber(rows.length) })}</span>
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="more-entries">${t('importReview.listMore', { count: formatNumber(Math.min(ENTRY_PAGE, remaining)) })}</button>
      </div>` : ''}` : html`<p class="small hz-muted">${t('importReview.listEmpty')}</p>`}
  </section>`;
}

// ---------------------------------------------------------------- editor (classic stagedEntry editor)

function openEditor(id, ctx) {
  const item = draft.items.find(entry => entry.id === id);
  if (!item || draft.committing) return;
  const flow = item.flow;
  const categories = store.viewCategories.filter(category => category.flow === flow);
  const parents = [...new Set(categories.filter(category => !category.hidden || category.label === item.category).map(category => category.parent))];
  const group = (draft.metadata?.paymentMethodGroups || []).find(entry => entry.key === item.paymentMethodGroupKey);
  const accounts = group ? entryAccounts().filter(account => !account.hidden && account.currency === item.currency) : [];
  const locked = ['repayment', 'installmentPrincipal'].includes(item.role);
  const content = html`<form class="qz-form" novalidate id="rv-edit-form">
    <label class="hz-field"><span class="hz-label">${t('importReview.edMerchant')}</span><input class="hz-input" name="merchant" maxlength="100" value="${item.merchant}" autocomplete="off"></label>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px">
      <label class="hz-field"><span class="hz-label">${t('importReview.edDate')}</span><input class="hz-input" type="date" name="date" value="${item.date}" required></label>
      <label class="hz-field"><span class="hz-label">${t('importReview.edTime')}</span><input class="hz-input" type="time" step="1" name="clock" value="${String(item.time || '').slice(11, 19) || '00:00:00'}"></label>
    </div>
    <label class="hz-field"><span class="hz-label">${t('importReview.edAmount', { currency: item.currency })}</span><input class="hz-input" type="number" inputmode="decimal" step="0.01" min="0" name="amount" value="${Math.abs(item.amount)}" ${locked ? 'readonly' : ''}>${locked ? html`<span class="hz-hint">${t('importReview.edAmountLocked')}</span>` : html`<span class="hz-hint">${t(flow === 'income' ? 'importReview.edAmountIn' : 'importReview.edAmountOut')}</span>`}</label>
    ${flow === 'balance' ? '' : html`<label class="hz-field"><span class="hz-label">${t('importReview.edCategory')}</span><select class="hz-select" name="category">
      ${parents.map(parent => html`<optgroup label="${categoryLabel(parent)}">${categories.filter(category => category.parent === parent && (!category.hidden || category.label === item.category)).map(category => option(category.label, categoryLabel(category.label), item.category))}</optgroup>`)}
    </select></label>`}
    ${group ? html`<label class="hz-field"><span class="hz-label">${t('importReview.edAccount')}</span><select class="hz-select" name="accountId">${accounts.map(account => accountOption(account, item.accountId))}</select><span class="hz-hint">${t('importReview.edAccountHint')}</span></label>` : ''}
    <label class="hz-field"><span class="hz-label">${t('importReview.edNote')}</span><input class="hz-input" name="note" value="${item.note || ''}" autocomplete="off"></label>
    <label class="hz-field"><span class="hz-label">${t('importReview.edTags')}</span><input class="hz-input" name="tags" value="${(item.tags || []).join(', ')}" autocomplete="off"><span class="hz-hint">${t('importReview.edTagsHint')}</span></label>
    <label class="small" style="display:flex;gap:8px;align-items:center;min-height:44px"><input class="hz-check" type="checkbox" name="confirmed" ${item.confirmed ? 'checked' : ''}>${t('importReview.edConfirmed')}</label>
    <p class="hz-error" data-form-error hidden></p>
  </form>`;
  openDialog({
    title: t('importReview.edTitle'),
    content,
    foot: html`<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn hz-btn--primary" type="button" data-save>${t('importReview.edSave')}</button>`,
    onMount: (root, close) => {
      const form = root.querySelector('form');
      const submit = event => {
        event?.preventDefault();
        const values = Object.fromEntries(new FormData(form));
        values.confirmed = form.elements.confirmed.checked;
        const error = form.querySelector('[data-form-error]');
        setFieldError(form, 'amount', '');
        try {
          saveEntry(id, values);
        } catch (problem) {
          const text = errorText(problem);
          if (problem.code === 'editAmountDate') setFieldError(form, 'amount', text);
          error.textContent = text;
          error.hidden = false;
          return;
        }
        close();
        toast(t('importReview.edSaved'));
        ctx.rerender();
      };
      form.addEventListener('submit', submit);
      root.querySelector('[data-save]').addEventListener('click', submit);
    },
  });
}

// ---------------------------------------------------------------- page

function addLabel(state) {
  if (draft.backup) {
    if (ui.restoreMode === 'replace') return t('importReview.addReplace');
    return t('importReview.addMerge', { count: Math.max(0, draft.items.length - (state.result.duplicates || 0)) });
  }
  if (!state.selected.length && draft.cross?.matches.length) return t('importReview.saveLinks');
  return t('importReview.add', { count: state.selected.length });
}

function subtitle() {
  let minDate = '';
  let maxDate = '';
  for (const item of draft.items) {
    if (!item.date) continue;
    if (!minDate || item.date < minDate) minDate = item.date;
    if (!maxDate || item.date > maxDate) maxDate = item.date;
  }
  const files = draft.fileNames.join(', ');
  if (!minDate) return files;
  if (minDate === maxDate) return `${files} · ${formatDate(minDate, 'medium')}`;
  return t('importReview.subtitle', { files, count: draft.items.length, from: formatDate(minDate, 'medium'), to: formatDate(maxDate, 'medium') });
}

async function save(ctx) {
  actionError = null;
  if (draft.backup && ui.restoreMode === 'replace') {
    const yes = await confirmDialog({ title: t('importReview.replaceTitle'), body: t('importReview.replaceBody'), confirmLabel: t('importReview.replaceConfirm'), danger: true });
    if (!yes) return;
    download(t('importReview.backupFile', { date: today() }), backupJson(), 'application/json');
  }
  const gap = draft.preview?.bankItems?.length && !draft.preview.creditItems?.length
    ? reconcile(draft.preview).find(check => check.difference && check.time.slice(0,10) <= today()) : null;
  const outcome = await commitDraft();
  if (!outcome.ok) {
    actionError = outcome.error;
    ctx.rerender();
    announce(errorText(outcome.error));
    return;
  }
  filter = '';
  entryLimit = ENTRY_PAGE;
  dupLimit = DUP_PAGE;
  lastDraftKey = '';
  const { summary, batchId } = outcome;
  const message = summary.replaced
    ? t('importReview.doneReplaced', { count: summary.added })
    : [t('importReview.doneAdded', { count: summary.added }), summary.duplicates ? t('importReview.doneDuplicates', { count: summary.duplicates }) : '', summary.skipped ? t('importReview.doneSkipped', { count: summary.skipped }) : '', summary.accounts ? t('importReview.doneAccounts', { count: summary.accounts }) : ''].filter(Boolean).join(' ');
  toast(message, batchId ? { actionLabel: t('action.undo'), onAction: () => undoFlow(batchId), duration: 10000 } : {});
  if (gap && store.ledger.accounts.some(a => a.id === gap.accountId)) {
    toast(t('importReview.balanceOff', { account: accountName(gap.accountName) }), {
      kind: 'warn', duration: 11000, actionLabel: t('moneyTabs.reconcile'),
      onAction: () => ctx.navigate('/app/money/reconcile?' + new URLSearchParams({ account: gap.accountId, month: gap.time.slice(0,7) })),
    });
  }
  ctx.navigate('/app/money');
}

export default {
  title: () => t('importReview.title'),
  live: false,
  render() {
    if (!store.ledger) return '';
    if (!hasDraft()) {
      return html`${backLink('/app/import/upload', t('importReview.back'))}
        ${pageHead({ title: t('importReview.title') })}
        ${emptyState({ title: t('importReview.emptyTitle'), text: t('importReview.emptyText'), actionLabel: t('importReview.emptyCta'), href: '/app/import/upload', iconName: 'file-up' })}`;
    }
    const draftKey = `${ui.readAt}|${draft.items.length}`;
    if (draftKey !== lastDraftKey) {
      lastDraftKey = draftKey;
      filter = '';
      actionError = null;
      entryLimit = ENTRY_PAGE;
      dupLimit = DUP_PAGE;
    }
    const state = reviewState();
    state.candidateIds = new Set(draft.candidates.map(candidate => candidate.id));
    state.reviewItems = (draft.backup ? draft.items : state.selected).filter(item =>
      !item.confirmed || (state.candidateIds.has(item.id) && !draft.duplicateDecisions.has(item.id)));
    const types = [...new Set(ui.files.map(file => FILE_KIND_KEYS[file.kind]).filter(Boolean).map(key => t(key)))];
    const disabled = draft.committing || state.unresolved > 0 || (!draft.backup && !state.hasWork);
    const button = html`<button class="hz-btn hz-btn--primary" type="button" data-action="save" ${disabled ? 'disabled' : ''} aria-describedby="rv-blocked">${draft.committing ? t('importReview.saving') : addLabel(state)}</button>`;
    const blocked = state.unresolved ? t('importReview.blocked', { count: state.unresolved }) : (!draft.backup && !state.hasWork ? t('importReview.blockedNothing') : '');
    return html`<div class="qz-import qz-review">
      <div class="qz-review-context">
        ${backLink(draft.backup ? '/app/import?restore=1' : '/app/import', t('importReview.files'))}
        ${types.length ? html`<p class="qz-recognized">${icon('file-check')}${t('importReview.identified', { types: types.join(' / ') })}</p>` : ''}
      </div>
      ${pageHead({ title: t(draft.backup ? 'importReview.restoreHeading' : 'importReview.check'), subtitle: subtitle() })}
      ${ui.conflict ? html`<div class="hz-notice hz-notice--warn" role="alert">${icon('refresh-cw')}<span><strong>${t('importReview.conflictLead')}</strong> ${t('importReview.conflictText')} <button class="hz-textbtn" type="button" data-action="reload">${t('importReview.conflictCta')}</button></span></div>`
        : actionError ? html`<div class="hz-notice hz-notice--danger" role="alert">${icon('triangle-alert')}<span>${errorText(actionError)}</span></div>` : ''}
      ${sourceAndRestore(state)}
      ${kpis(state)}
      ${declaredCountNotice()}
      ${warnings(state)}
      ${balanceChecks(state)}
      ${crossSection()}
      ${duplicatesSection()}
      ${accountsSection()}
      ${methodsSection()}
      ${repaymentsSection()}
      ${holdingsSection(state)}
      ${entriesSection(state)}
      <div class="qz-import-save">
        <button class="hz-btn hz-btn--secondary" type="button" data-action="cancel" ${draft.committing ? 'disabled' : ''}>${t(draft.backup ? 'importReview.cancelRestore' : 'importReview.cancel')}</button>
        <span style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;justify-content:flex-end">${blocked ? html`<span class="small hz-muted" id="rv-blocked">${blocked}</span>` : html`<span class="small hz-muted" id="rv-blocked">${t('importReview.ready')}</span>`}${button}</span>
      </div>
    </div>`;
  },
  mount(root, ctx) {
    ensureStylesheet('/qz/app/pages/import/import.css');
    const unsubscribe = subscribe(() => ctx.rerender());
    const attempt = work => {
      actionError = null;
      try { work(); } catch (error) { actionError = error; announce(errorText(error)); }
      ctx.rerender();
    };
    const offs = [
      on(root, 'change', '[data-cross]', (event, el) => attempt(() => {
        draft.crossChoices.set(el.dataset.cross, el.value);
        session.recalculateImportPlan();
      })),
      on(root, 'change', '[data-credit-account]', (event, el) => attempt(() => session.chooseCreditAccount(el.dataset.creditAccount, el.value))),
      on(root, 'change', '[data-import-account]', (event, el) => attempt(() => session.chooseImportAccount(el.dataset.importAccount, el.value))),
      on(root, 'change', '[data-payment-method]', (event, el) => attempt(() => session.choosePaymentMethodAccount(el.dataset.paymentMethod, el.value))),
      on(root, 'change', '[data-holding-choice]', (event, el) => attempt(() => setHoldingChoice(el.dataset.holdingChoice, el.value))),
      on(root, 'change', '[data-repayment-mode]', (event, el) => attempt(() => session.chooseRepaymentMode(el.dataset.repaymentMode, el.value))),
      on(root, 'change', '[data-repayment-source]', (event, el) => attempt(() => session.chooseRepaymentSource(el.dataset.repaymentSource, el.value))),
      on(root, 'change', '[data-repayment-link]', (event, el) => attempt(() => session.chooseRepaymentLink(el.dataset.repaymentLink, el.value))),
      on(root, 'change', '[data-repayment-remember]', (event, el) => attempt(() => session.chooseRepaymentRemember(el.dataset.repaymentRemember, el.checked))),
      on(root, 'change', 'select[name="source"]', (event, el) => attempt(() => setSourceOverride(el.value))),
      on(root, 'change', 'input[name="restore"]', (event, el) => attempt(() => setRestoreMode(el.value))),
      on(root, 'click', '[data-duplicate]', (event, el) => attempt(() => session.chooseImportDuplicate(el.dataset.duplicate, el.dataset.choice))),
      on(root, 'click', '[data-dup-all]', (event, el) => attempt(() => session.chooseAllImportDuplicates(el.dataset.dupAll))),
      on(root, 'click', '[data-action="more-entries"]', () => { entryLimit += ENTRY_PAGE; ctx.rerender(); }),
      on(root, 'click', '[data-action="more-dups"]', () => { dupLimit += DUP_PAGE; ctx.rerender(); }),
      on(root, 'click', '[data-repayment-include]', (event, el) => attempt(() => session.chooseRepaymentMode(el.dataset.repaymentInclude, 'record'))),
      on(root, 'click', '[data-reset]', (event, el) => attempt(() => restoreEntry(el.dataset.reset))),
      on(root, 'click', '[data-filter]', (event, el) => { filter = el.dataset.filter; entryLimit = ENTRY_PAGE; ctx.rerender(); }),
      on(root, 'click', '[data-edit]', (event, el) => openEditor(el.dataset.edit, ctx)),
      on(root, 'click', '[data-action="save"]', () => save(ctx)),
      on(root, 'click', '[data-action="reload"]', async () => { try { await reloadBooks(); actionError = null; } catch (error) { actionError = error; } ctx.rerender(); }),
      on(root, 'click', '[data-action="cancel"]', async () => {
        if (draft.committing) return;
        if (ui.edited.size && !await confirmDialog({ title: t('importReview.cancelEdited'), confirmLabel: t('importReview.cancel'), danger: true })) return;
        const destination = draft.backup ? '/app/settings/data' : '/app/import';
        actionError = null;
        entryLimit = ENTRY_PAGE;
        dupLimit = DUP_PAGE;
        lastDraftKey = '';
        resetDraft();
        ctx.navigate(destination);
      }),
    ];
    return () => { offs.forEach(off => off()); unsubscribe(); };
  },
};
