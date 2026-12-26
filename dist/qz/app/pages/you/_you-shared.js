// Shared parts of the "you" slice: the privacy log, the community account-sharing
// editor (same semantics as the classic organizations editor), and small helpers.
// Pages: inbox.js, privacy.js, share-request.js, family.js, junior-home.js, states.js.

import { t, register, label, formatMoney, formatDate } from '../../../shared/i18n.js';
import { html, raw, segmented, openDialog, setFieldError, ensureStylesheet } from '../../ui.js';
import { api } from '../../api.js';
import { store } from '../../store.js';
import { currentUser } from '../../../shared/session.js';
import { newId } from '../../model.js';
import { L, accounts, transactions, flowLabel } from '../../money.js';
import strings from './_you-shared.i18n.js';

register(strings);

export const YOU_CSS = '/qz/app/pages/you/you.css';
export const loadYouCss = () => ensureStylesheet(YOU_CSS);

export const LIMIT = 500;
export const nowIso = () => new Date().toISOString();
export const round2 = value => Math.round((Number(value) || 0) * 100) / 100;
export const me = () => currentUser()?.id || '';
export const myEmail = () => String(currentUser()?.email || '').toLowerCase();

/** Append to a bounded array in a draft. */
export function pushBounded(list, item, limit = LIMIT) {
  const next = Array.isArray(list) ? [...list, item] : [item];
  return next.slice(-limit);
}

// ---------------------------------------------------------------- privacy log

// Stored as { id, at, kind, params, text }. `text` is an English fallback for
// entries written before kinds existed (and for other slices' plain entries).
const LOG_KEYS = {
  shareApproved: 'youShared.log.shareApproved',
  shareDeclined: 'youShared.log.shareDeclined',
  accountShared: 'youShared.log.accountShared',
  accountChanged: 'youShared.log.accountChanged',
  accountUnshared: 'youShared.log.accountUnshared',
  linkStopped: 'youShared.log.linkStopped',
  summaryCopied: 'youShared.log.summaryCopied',
  defaultsChanged: 'youShared.log.defaultsChanged',
};
const LOG_ICONS = { shareApproved: 'eye', shareDeclined: 'eye-off', accountShared: 'heart-handshake', accountChanged: 'heart-handshake', accountUnshared: 'lock', linkStopped: 'unlink', summaryCopied: 'copy', defaultsChanged: 'sliders-horizontal' };

export function addLog(draft, kind, params = {}) {
  const privacy = draft.qz.privacy;
  privacy.log = pushBounded(privacy.log, { id: newId('plog'), at: nowIso(), kind, params, text: '' });
}
export const logText = entry => (entry?.kind && LOG_KEYS[entry.kind] ? t(LOG_KEYS[entry.kind], entry.params || {}) : String(entry?.text || ''));
export const logIcon = entry => LOG_ICONS[entry?.kind] || 'history';

// ---------------------------------------------------------------- communities

/** Fresh community list plus each community's detail (members, sharings). Never throws. */
export async function loadCommunities() {
  const slot = await store.refreshOrgs();
  store.ensureRemote();
  if (slot.status === 'unavailable') return { status: 'unavailable', communities: [] };
  if (slot.status === 'error') return { status: 'error', error: slot.error, communities: [] };
  const list = slot.data?.organizations || [];
  const communities = await Promise.all(list.map(async org => {
    try { return { org, detail: await api.orgs.detail(org.id) }; } catch (error) { return { org, error }; }
  }));
  return { status: 'ready', communities };
}

export const mySharings = detail => (detail?.sharings || []).filter(item => item.ownerId === me());

const DETAIL_KEYS = { none: 'youShared.detail.none', all: 'youShared.detail.all', filtered: 'youShared.detail.filtered' };
const BALANCE_KEYS = { none: 'youShared.balance.none', visible: 'youShared.balance.visible' };
const MODE_KEYS = { rolling: 'youShared.mode.rolling', existing: 'youShared.mode.existing' };

/** Plain sentences for one sharing: [details, balance, time range]. */
export function sharingSentences(sharing) {
  return [
    label(DETAIL_KEYS, sharing.detailVisibility, t('youShared.detail.none')),
    label(BALANCE_KEYS, sharing.balanceVisibility, t('youShared.balance.none')),
    sharing.detailVisibility === 'none' ? '' : (sharing.filterMode === 'existing'
      ? t('youShared.mode.existingUpTo', { date: sharing.snapshotDate ? formatDate(sharing.snapshotDate, 'medium') : t('youShared.mode.shareDay') })
      : t('youShared.mode.rollingLine')),
  ].filter(Boolean);
}

/** Entries of one account (same rule as the server's visibleForSharing step 1). */
function accountRows(account) {
  return transactions().filter(txn => (txn.accountId ? txn.accountId === account.id : txn.account === account.name)
    || (txn.flow === 'transfer' && (txn.targetAccountId ? txn.targetAccountId === account.id : txn.targetAccount === account.name)));
}

function sharingFromForm(form) {
  const values = new FormData(form);
  const detail = String(values.get('detail') || 'none');
  return {
    detail_visibility: detail,
    balance_visibility: String(values.get('balance') || 'none'),
    filter_mode: String(values.get('mode') || 'rolling'),
    filter_json: detail === 'filtered' ? {
      tag: String(values.get('tag') || 'all'), flow: String(values.get('flow') || 'all'),
      min: String(values.get('min') || ''), max: String(values.get('max') || ''), search: String(values.get('search') || '').trim(),
    } : null,
  };
}

/** What members would see with the settings in the form (computed here, like the classic preview). */
function localPreview(form) {
  const accountId = form.elements.account?.value;
  const account = accounts({ includeHidden: true }).find(item => item.id === accountId);
  if (!account) return t('youShared.previewPick');
  const settings = sharingFromForm(form);
  let rows = accountRows(account);
  if (settings.filter_mode === 'existing') { const last = transactions().map(txn => txn.date).sort().pop(); if (last) rows = rows.filter(txn => txn.date <= last); }
  const count = settings.detail_visibility === 'all' ? rows.length : settings.detail_visibility === 'filtered' ? L().filter(rows, settings.filter_json, store.ledger?.categories || []).length : 0;
  if (settings.balance_visibility !== 'visible') return t('youShared.previewNoBalance', { count });
  const balance = L().balances(store.ledger?.accounts || [], transactions()).find(item => item.id === account.id)?.balance || 0;
  return t('youShared.previewBalance', { count, balance: formatMoney(balance, account.currency) });
}

const option = (value, text, current) => html`<option value="${value}" ${value === current ? raw('selected') : ''}>${text}</option>`;

/**
 * Share an account with a community, or change an existing sharing.
 * existing: the sharing from organizationDetail (or null). accountId: preselected account.
 * Resolves true when the server saved it.
 */
export function openSharingDialog({ org, existing = null, accountId = '', taken = [] }) {
  const all = accounts();
  const chosen = existing?.accountId || accountId;
  const choices = existing ? all.filter(item => item.id === existing.accountId) : all.filter(item => !taken.includes(item.id) || item.id === chosen);
  const filter = existing?.filter || {};
  const tags = [...new Set(transactions().flatMap(txn => txn.tags || []))].sort();
  const detail = existing?.detailVisibility || 'all';
  return new Promise(resolve => {
    let saved = false;
    if (!choices.length) {
      openDialog({
        title: t('youShared.shareTitle', { name: org.name }),
        content: html`<p class="body hz-muted">${all.length ? t('youShared.allShared') : t('youShared.noAccounts')}</p>`,
        foot: html`${all.length ? '' : html`<a class="hz-btn hz-btn--secondary" href="/app/money/accounts" data-dialog-close>${t('youShared.addAccount')}</a>`}<button class="hz-btn hz-btn--primary" type="button" data-dialog-close>${t('action.close')}</button>`,
        onClose: () => resolve(false),
      });
      return;
    }
    let busy = false;
    openDialog({
      title: existing ? t('youShared.changeTitle', { account: existing.accountName, name: org.name }) : t('youShared.shareTitle', { name: org.name }),
      locked: () => busy,
      content: html`<form class="qz-form" novalidate data-sharing-form>
        <label class="hz-field"><span class="hz-label">${t('youShared.account')}</span>
          <select class="hz-select" name="${existing ? 'account-shown' : 'account'}" ${existing ? raw('disabled') : ''}>${choices.map(item => option(item.id, `${item.name} (${item.currency})`, chosen || choices[0].id))}</select>
          ${existing ? html`<input type="hidden" name="account" value="${existing.accountId}">` : ''}
        </label>
        <div class="hz-field"><span class="hz-label" id="ys-detail-l">${t('youShared.detailLabel')}</span>
          ${segmented('detail', detail, [{ value: 'none', label: t('youShared.detailNone') }, { value: 'all', label: t('youShared.detailAll') }, { value: 'filtered', label: t('youShared.detailFiltered') }], { label: t('youShared.detailLabel'), block: true })}</div>
        <div class="hz-card hz-card--sunken" data-filter-section style="display:${detail === 'filtered' ? 'flex' : 'none'};flex-direction:column;gap:14px;padding:16px">
          <span class="small hz-muted">${t('youShared.filterHelp')}</span>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:12px">
            <label class="hz-field"><span class="hz-label">${t('youShared.filterTag')}</span><select class="hz-select" name="tag">${option('all', t('youShared.filterAnyTag'), filter.tag || 'all')}${tags.map(tag => option(tag, tag, filter.tag || 'all'))}</select></label>
            <label class="hz-field"><span class="hz-label">${t('youShared.filterFlow')}</span><select class="hz-select" name="flow">${option('all', t('youShared.filterAnyFlow'), filter.flow || 'all')}${['expense', 'income', 'transfer', 'balance'].map(flow => option(flow, flowLabel(flow), filter.flow || 'all'))}</select></label>
            <label class="hz-field"><span class="hz-label">${t('youShared.filterMin')}</span><input class="hz-input" name="min" type="number" min="0" step="0.01" inputmode="decimal" value="${filter.min ?? ''}" placeholder="${t('youShared.noLimit')}"></label>
            <label class="hz-field"><span class="hz-label">${t('youShared.filterMax')}</span><input class="hz-input" name="max" type="number" min="0" step="0.01" inputmode="decimal" value="${filter.max ?? ''}" placeholder="${t('youShared.noLimit')}"></label>
          </div>
          <label class="hz-field"><span class="hz-label">${t('youShared.filterSearch')}</span><input class="hz-input" name="search" value="${filter.search || ''}" autocomplete="off"><span class="hz-hint">${t('youShared.filterSearchHint')}</span></label>
        </div>
        <div class="hz-field"><span class="hz-label">${t('youShared.modeLabel')}</span>
          ${segmented('mode', existing?.filterMode === 'existing' ? 'existing' : 'rolling', [{ value: 'rolling', label: t('youShared.modeRolling') }, { value: 'existing', label: t('youShared.modeExisting') }], { label: t('youShared.modeLabel'), block: true })}</div>
        <div class="hz-field"><span class="hz-label">${t('youShared.balanceLabel')}</span>
          ${segmented('balance', existing?.balanceVisibility === 'visible' ? 'visible' : 'none', [{ value: 'none', label: t('youShared.balanceHide') }, { value: 'visible', label: t('youShared.balanceShow') }], { label: t('youShared.balanceLabel'), block: true })}</div>
        <div class="hz-notice hz-notice--community" aria-live="polite"><span class="hz-i hz-i--eye" aria-hidden="true"></span><span><strong>${t('youShared.previewLead')}</strong> <span data-preview></span><span data-server-preview class="small" style="display:block"></span></span></div>
        <p class="small hz-muted">${t('youShared.privateNote')}</p>
        <p class="hz-error" data-form-error role="alert" hidden></p>
      </form>`,
      foot: html`<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn hz-btn--primary" type="button" data-save>${existing ? t('action.saveChanges') : t('youShared.shareButton')}</button>`,
      onMount: (root, close) => {
        const form = root.querySelector('[data-sharing-form]');
        const preview = root.querySelector('[data-preview]');
        const sync = () => {
          root.querySelector('[data-filter-section]').style.display = form.elements.detail.value === 'filtered' ? 'flex' : 'none';
          preview.textContent = localPreview(form);
        };
        form.addEventListener('change', sync);
        form.addEventListener('input', sync);
        form.addEventListener('submit', event => event.preventDefault());
        sync();
        if (existing) {
          const server = root.querySelector('[data-server-preview]');
          api.orgs.preview(org.id, existing.accountId)
            .then(result => { server.textContent = result.balance === null || result.balance === undefined ? t('youShared.serverNowNoBalance', { count: result.count }) : t('youShared.serverNow', { count: result.count, balance: formatMoney(result.balance, existing.currency) }); })
            .catch(() => { server.textContent = ''; });
        }
        const button = root.querySelector('[data-save]');
        const errorBox = root.querySelector('[data-form-error]');
        button.addEventListener('click', async () => {
          if (busy) return;
          const settings = sharingFromForm(form);
          const account = form.elements.account.value || existing?.accountId;
          errorBox.hidden = true;
          setFieldError(form, 'min', '');
          if (settings.filter_json && settings.filter_json.min && settings.filter_json.max && Number(settings.filter_json.min) > Number(settings.filter_json.max)) {
            setFieldError(form, 'min', t('youShared.minOverMax'));
            return;
          }
          busy = true;
          button.disabled = true;
          try {
            await api.orgs.saveSharing(org.id, { org_id: org.id, owner_id: me(), account_id: account, ...settings });
          } catch (error) {
            busy = false;
            button.disabled = false;
            errorBox.textContent = error?.userMessage || t('error.saveFailed');
            errorBox.hidden = false;
            return;
          }
          busy = false;
          saved = { accountId: account, accountName: all.find(item => item.id === account)?.name || existing?.accountName || '' };
          close(true);
        });
      },
      onClose: () => resolve(saved),
    });
  });
}

/** Record a sharing change in the privacy log (after the server saved it). */
export function logSharing(kind, { account, community }) {
  return store.commit(draft => addLog(draft, kind, { account, community }));
}
