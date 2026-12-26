// DataExport.dc.html: real local downloads and the existing cloud deletion endpoint.
import { t, register, formatMoney, formatToken } from '../../../shared/i18n.js';
import { FEATURES } from '../../../shared/features.js';
import { currentUser, sessionConfig, authHeaders, signOut } from '../../../shared/session.js';
import { store } from '../../store.js';
import { html, icon, pageHead, download, toast, openDialog, setFieldError } from '../../ui.js';
import { ledgerBackup, transactionsCsv } from '../../../lib/data-export.js';
import { agentName } from '../../money.js';
import { settingsTabs } from './tabs.js';
import strings from './data.i18n.js';
register(strings);

/** Things to settle before closing (board: "N things to sort out first"), from real data only. */
function toSort() {
  const items = [];
  for (const group of store.remote.groups.data?.groups || []) {
    const net = Number(group.myNet) || 0;
    if (Math.abs(net) < 0.005) continue;
    const amount = formatMoney(Math.abs(net), group.currency);
    items.push(net < 0
      ? { icon: 'users', title: t('data.sortOwe', { amount, name: group.name }), sub: t('data.sortOweSub'), href: `/app/group/${encodeURIComponent(group.id)}/settle`, cta: t('data.sortSettle') }
      : { icon: 'hand-coins', title: t('data.sortOwed', { amount, name: group.name }), sub: t('data.sortOwedSub'), href: `/app/group/${encodeURIComponent(group.id)}/settle`, cta: t('data.sortSettle') });
  }
  if (FEATURES.wallet) {
    for (const holding of store.qz.wallet?.holdings || []) {
      if (!(Number(holding.amount) > 0)) continue;
      items.push({ icon: 'wallet', title: t('data.sortWallet', { amount: formatToken(holding.amount, holding.token) }), sub: t('data.sortWalletSub'), href: '/app/wallet/cash-out', cta: t('data.sortCashOut') });
    }
  }
  if (FEATURES.agent) {
    const agentWallet = store.qz.agent?.wallet;
    if (Number(agentWallet?.balance) > 0) items.push({ icon: 'compass', title: t('data.sortAgent', { amount: formatToken(agentWallet.balance, agentWallet.token || 'USDT'), name: agentName() }), sub: t('data.sortAgentSub'), href: '/app/agent/wallet', cta: t('data.sortTakeBack') });
  }
  const juniors = store.qz.family?.juniors || [];
  if (juniors.length) items.push({ icon: 'piggy-bank', title: t('data.sortJuniors', { count: juniors.length }), sub: t('data.sortJuniorsSub'), href: '/app/settings/family', cta: t('data.sortOpenFamily') });
  return items;
}

function sortList() {
  const groups = store.remote.groups.status;
  if (groups === 'idle' || groups === 'loading') return html`<span class="hz-skel" style="height:44px;width:100%;display:block"></span>`;
  const items = toSort();
  if (!items.length) return html`<p class="small hz-muted">${t('data.sortNone')}</p>`;
  return html`<p class="small hz-muted">${t('data.sortLead', { count: items.length })}</p>
    <div class="hz-timeline">${items.map(item => html`<div class="hz-timeline__item"><span class="hz-timeline__dot">${icon(item.icon)}</span><span style="display:flex;flex-direction:column;gap:8px;min-width:0;flex:1"><span style="display:flex;flex-direction:column"><span class="label">${item.title}</span><span class="small hz-muted">${item.sub}</span></span><a class="hz-btn hz-btn--secondary hz-btn--sm" href="${item.href}" style="align-self:flex-start">${item.cta}</a></span></div>`)}</div>`;
}

export default {
  title: () => t('data.title'), live: false,
  load() { store.ensureRemote(); },
  render() {
    const available = sessionConfig()?.accountDeletion === true;
    return html`${pageHead({ title: t('data.title'), subtitle: t('data.lead') })}${settingsTabs('data')}
      <div class="qz-backups">
        <section class="hz-card qz-backup" aria-labelledby="export-title">
          <h2 class="title-sm" id="export-title">${icon('download')}${t('data.download')}</h2>
          <form class="qz-form" data-export>
            <div class="hz-field" style="gap:10px"><span class="hz-label" id="format-l">${t('data.format')}</span><div class="hz-seg hz-seg--block" role="radiogroup" aria-labelledby="format-l"><label><input type="radio" name="format" value="json" checked><span class="hz-seg__item">${t('data.json')}</span></label><label><input type="radio" name="format" value="csv"><span class="hz-seg__item">${t('data.csv')}</span></label></div></div>
            <p class="small hz-muted" data-format-hint>${t('data.jsonHint')}</p>
            <label style="display:flex;gap:12px;align-items:flex-start" data-prefs><input class="hz-check" name="preferences" type="checkbox" checked><span><span class="label">${t('data.preferences')}</span><span class="small hz-muted" style="display:block">${t('data.preferencesHint')}</span></span></label>
            <fieldset data-range hidden style="border:0;padding:0;margin:0;min-width:0"><div class="hz-pair"><label class="hz-field"><span class="hz-label">${t('data.from')}</span><input class="hz-input" type="date" name="from"></label><label class="hz-field"><span class="hz-label">${t('data.to')}</span><input class="hz-input" type="date" name="to"></label></div><p class="hz-hint">${t('data.rangeHint')}</p></fieldset>
            <button class="hz-btn hz-btn--primary hz-btn--lg" type="submit" style="align-self:flex-start">${icon('download')}<span data-download-label>${t('data.prepare')}</span></button>
          </form>
          <p class="small" role="status" data-export-status></p>
          <p class="small hz-muted qz-backup-tip">${icon('lock', { size: 'sm' })}${t('data.warning')}</p>
        </section>
        <section class="hz-card qz-backup" aria-labelledby="restore-title">
          <h2 class="title-sm" id="restore-title">${icon('history')}${t('data.import')}</h2>
          <p>${t('data.restoreLead')}</p>
          <a class="hz-btn hz-btn--secondary" href="/app/import?restore=1">${icon('folder-open')}${t('data.choose')}</a>
          <p class="small hz-muted qz-backup-tip">${icon('shield-check', { size: 'sm' })}${t('data.protect')}</p>
        </section>
      </div>
      <div class="qz-account-info">
        <section><h2 class="heading">${t('data.shared')}</h2><p class="body hz-muted">${t('data.sharedLead')}</p></section>
        <section aria-labelledby="close-title">
          <h2 class="heading" id="close-title">${t(available ? 'data.close' : 'data.session')}</h2>
          ${available ? html`<div data-sort>${sortList()}</div>` : ''}
          <p class="body hz-muted">${t(available ? 'data.closeCloud' : 'data.closeLocal')}</p>
          ${available ? html`<button class="hz-btn hz-btn--danger" type="button" data-close style="align-self:flex-start">${icon('user-x')}${t('data.closeButton')}</button>` : html`<button class="hz-btn hz-btn--secondary" type="button" data-sign-out style="align-self:flex-start">${icon('log-out')}${t('data.signOut')}</button>`}
        </section>
      </div>`;
  },
  mount(root) {
    // The page is not live (the form keeps its state); refresh only the checklist when groups arrive.
    const sortBox = root.querySelector('[data-sort]');
    const unsubscribe = store.subscribe(() => { if (sortBox?.isConnected) sortBox.innerHTML = String(sortList()); });
    const form = root.querySelector('[data-export]');
    const sync = () => {
      const csv = form.elements.format.value === 'csv';
      form.querySelector('[data-download-label]').textContent = t(csv ? 'data.csvButton' : 'data.prepare');
      root.querySelector('[data-export-status]').textContent = '';
      setFieldError(form, 'to', '');
      form.querySelector('[data-range]').hidden = !csv;
      form.querySelector('[data-prefs]').hidden = csv;
      form.querySelector('[data-format-hint]').textContent = t(csv ? 'data.csvHint' : 'data.jsonHint');
    };
    form.addEventListener('change', sync);
    form.addEventListener('submit', event => {
      event.preventDefault();
      setFieldError(form, 'to', '');
      const csv = form.elements.format.value === 'csv';
      const from = form.elements.from.value, to = form.elements.to.value;
      if (csv && from && to && from > to) { setFieldError(form, 'to', t('data.rangeError')); form.elements.to.focus(); return; }
      const stamp = new Date().toISOString().slice(0, 10);
      if (csv) download(`clear-track-entries-${stamp}.csv`, transactionsCsv(store.ledger, { from, to }), 'text/csv;charset=utf-8');
      else download(`clear-track-backup-${stamp}.json`, JSON.stringify(ledgerBackup(store.ledger, { includePreferences: form.elements.preferences.checked }), null, 2), 'application/json');
      root.querySelector('[data-export-status]').textContent = t('data.ready');
    });
    root.querySelector('[data-sign-out]')?.addEventListener('click', () => signOut());
    root.querySelector('[data-close]')?.addEventListener('click', () => {
      if (store.busy) { toast(t('data.busy'), { kind: 'warn' }); return; }
      let pending = false;
      openDialog({
        title: t('data.close'), locked: () => pending,
        content: html`<p class="small hz-muted">${t('data.closeCloud')}</p><p class="small">${currentUser()?.email || ''}</p><form class="qz-form" data-delete-form><label class="hz-field"><span class="hz-label">${t('data.password')}</span><input class="hz-input" type="password" name="password" maxlength="72" autocomplete="current-password"></label><label class="hz-field"><span class="hz-label">${t('data.confirm')}</span><input class="hz-input" name="confirmation" autocomplete="off"></label><p class="hz-error" data-delete-error role="alert"></p></form>`,
        foot: html`<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn hz-btn--danger" type="button" data-delete>${t('data.closeButton')}</button>`,
        onMount(dialog) {
          const form = dialog.querySelector('[data-delete-form]');
          form.addEventListener('submit', event => event.preventDefault());
          dialog.querySelector('[data-delete]').addEventListener('click', async event => {
            if (pending) return;
            const error = dialog.querySelector('[data-delete-error]');
            if (!form.elements.password.value || form.elements.confirmation.value !== 'CLOSE') { error.textContent = t('data.confirmError'); return; }
            if (store.busy) { error.textContent = t('data.busy'); return; }
            pending = true; event.currentTarget.disabled = true;
            const button = event.currentTarget;
            try {
              const response = await fetch('/api/auth/account', { method: 'DELETE', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) }, body: JSON.stringify({ password: form.elements.password.value, confirmation: '注销账号' }) });
              if (response.status !== 204) throw Error('deletion failed');
              window.QingZhangAuth?.forgetAccount();
              window.location.replace('/login?account=deleted');
            } catch { error.textContent = t('data.deleteError'); pending = false; button.disabled = false; }
            finally { form.elements.password.value = ''; }
          });
        },
      });
    });
    return () => unsubscribe();
  },
};
