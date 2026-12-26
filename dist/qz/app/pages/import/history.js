// Import history — every import batch (ledger.importBatches) with the classic
// undo (QingZhangImportBatches.undo): entries still in the books, unused accounts
// it created and changed starting balances are taken back; other entries stay.
import { t, register, formatDate, formatDateTime, formatNumber } from '../../../shared/i18n.js';
import { html, icon, pageHead, status, emptyState, on, ensureStylesheet } from '../../ui.js';
import { store } from '../../store.js';
import { moneyTabs } from '../money/tabs.js';
import { batches } from '../../lib/import-draft.js';
import { backLink, batchLabel, undoFlow } from './shared.js';
import strings from './history.i18n.js';

register(strings);

function row(batch) {
  const entries = (batch.transactionIds || []).length;
  const accounts = (batch.createdAccounts || []).length;
  const undone = Boolean(batch.undoneAt);
  return html`<tr>
    <td style="min-width:180px"><span style="display:flex;gap:10px;align-items:flex-start">${icon(/\.pdf/i.test(batch.label || '') ? 'file-text' : /\.json/i.test(batch.label || '') ? 'database' : 'file-spreadsheet')}<span style="min-width:0;overflow-wrap:break-word">${batchLabel(batch)}<span class="small hz-muted qz-import-phone-meta" style="display:none">${t('importHistory.rowMeta', { date: batch.importedAt ? formatDateTime(batch.importedAt) : '', count: entries })}${undone ? html`<span style="display:block;margin-top:4px">${status('neutral', t('importHistory.undone'), 'undo-2')}</span>` : ''}</span></span></span></td>
    <td class="hz-hide-phone" style="white-space:nowrap">${batch.importedAt ? formatDateTime(batch.importedAt) : ''}</td>
    <td class="is-num hz-hide-phone">${formatNumber(entries)}</td>
    <td class="is-num hz-hide-phone">${formatNumber(accounts)}</td>
    <td class="hz-hide-phone">${undone
      ? html`${status('neutral', t('importHistory.undone'), 'undo-2')}<span class="small hz-muted" style="display:block">${t('importHistory.undoneDetail', { date: formatDate(batch.undoneAt, 'medium'), count: batch.undoResult?.removedTransactions ?? entries })}</span>`
      : status('ok', t('importHistory.added'))}</td>
    <td style="text-align:right;width:1%">${undone ? '' : html`<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-undo="${batch.id}" aria-label="${t('importHistory.undoLabel', { name: batchLabel(batch) })}">${icon('undo-2')}${t('action.undo')}</button>`}</td>
  </tr>`;
}

export default {
  title: () => t('importHistory.title'),
  render() {
    if (!store.ledger) return '';
    const list = batches();
    const active = list.filter(batch => !batch.undoneAt);
    return html`<div class="qz-import" style="display:flex;flex-direction:column;gap:24px;min-width:0">
      ${backLink('/app/import', t('importHistory.back'))}
      ${pageHead({ title: t('importHistory.title'), subtitle: t('importHistory.subtitle'), actions: html`<a class="hz-btn hz-btn--primary" href="/app/import/upload">${icon('file-up')}${t('importHistory.upload')}</a>` })}
      ${moneyTabs('')}
      ${list.length ? html`<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="hist-h">
        <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:baseline"><h2 class="heading" id="hist-h">${t('importHistory.listTitle', { count: list.length })}</h2><span class="small hz-muted">${t('importHistory.active', { count: active.length })}</span></div>
        <div class="hz-tablewrap" style="position:relative"><table class="hz-table" style="min-width:0">
          <thead><tr><th>${t('importHistory.colFiles')}</th><th class="hz-hide-phone">${t('importHistory.colDate')}</th><th class="is-num hz-hide-phone">${t('importHistory.colEntries')}</th><th class="is-num hz-hide-phone">${t('importHistory.colAccounts')}</th><th class="hz-hide-phone">${t('importHistory.colStatus')}</th><th><span class="hz-visually-hidden">${t('importHistory.colAction')}</span></th></tr></thead>
          <tbody>${list.map(row)}</tbody>
        </table></div>
        <p class="small hz-muted">${t('importHistory.note')}</p>
      </section>` : emptyState({ title: t('importHistory.emptyTitle'), text: t('importHistory.emptyText'), actionLabel: t('importHistory.upload'), href: '/app/import/upload', iconName: 'history' })}
    </div>`;
  },
  mount(root, ctx) {
    ensureStylesheet('/qz/app/pages/import/import.css');
    return on(root, 'click', '[data-undo]', async (event, button) => {
      button.disabled = true;
      const done = await undoFlow(button.dataset.undo);
      if (done) ctx.rerender(); else button.disabled = false;
    });
  },
};
