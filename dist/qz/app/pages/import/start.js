// Start with the same file picker, parser and pending draft as /app/import/upload.
import { t, register, formatDate, formatNumber } from '../../../shared/i18n.js';
import { html, icon, pageHead, status, on } from '../../ui.js';
import { store } from '../../store.js';
import { batches } from '../../lib/import-draft.js';
import { backLink, batchLabel, undoFlow } from './shared.js';
import upload from './upload.js';
import strings from './start.i18n.js';

register(strings);

const SUPPORTED = ['importStart.supportWechat', 'importStart.supportAlipay', 'importStart.supportBank', 'importStart.supportPdf', 'importStart.supportTemplate', 'importStart.supportBackup'];

/** One recent-imports row. Exported for the history page. */
const fileIconFor = label => icon(/\.pdf/i.test(label || '') ? 'file-text' : /\.json/i.test(label || '') ? 'database' : 'file-spreadsheet');
const undoButton = batch => html`<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-action="undo-batch" data-batch="${batch.id}" aria-label="${t('importStart.undoLabel', { name: batchLabel(batch) })}">${t('action.undo')}</button>`;

/** Recent imports, as the design's table: file, when, entries, status, then Undo. */
function batchRow(batch) {
  const entries = (batch.transactionIds || []).length;
  const undone = Boolean(batch.undoneAt);
  const when = batch.importedAt ? formatDate(batch.importedAt, 'short') : '';
  return html`<tr>
    <td><span style="display:flex;align-items:center;gap:10px"><span style="color:var(--ink-muted);display:inline-flex">${fileIconFor(batch.label)}</span><span style="min-width:0;overflow-wrap:anywhere;display:flex;flex-direction:column">
      <strong>${batchLabel(batch)}</strong>
      <span class="small hz-muted qz-import-phone-meta" style="display:none">${t('importStart.rowMeta', { date: when, count: entries })}</span>
    </span></span></td>
    <td class="hz-muted hz-hide-phone" style="white-space:nowrap">${when}</td>
    <td class="is-num hz-hide-phone">${formatNumber(entries)}</td>
    <td>${undone ? status('neutral', t('importStart.statusUndone'), 'undo-2') : status('ok', t('importStart.statusSaved'))}</td>
    <td style="text-align:right;width:1%">${undone ? '' : undoButton(batch)}</td>
  </tr>`;
}

function recentCard() {
  const list = batches();
  if (!list.length) return '';
  return html`<section style="display:flex;flex-direction:column;gap:12px;min-width:0" aria-labelledby="rec-h">
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px"><h2 class="title-sm" id="rec-h">${t('importStart.recentTitle')}</h2><a class="hz-textbtn" href="/app/import/history">${t('importStart.recentAll')}${icon('chevron-right', { size: 'sm' })}</a></div>
    <div class="hz-tablewrap" style="position:relative"><table class="hz-table" style="min-width:0">
      <thead><tr><th>${t('importStart.colFile')}</th><th class="hz-hide-phone">${t('importStart.colWhen')}</th><th class="is-num hz-hide-phone">${t('importStart.colEntries')}</th><th>${t('importStart.colStatus')}</th><th><span class="hz-visually-hidden">${t('importStart.colAction')}</span></th></tr></thead>
      <tbody>${list.slice(0, 5).map(batchRow)}</tbody>
    </table></div>
  </section>`;
}

export default {
  title: ctx => t(ctx.query.get('restore') === '1' ? 'importUpload.restore' : 'importStart.title'),
  live: false,
  render(ctx) {
    if (!store.ledger) return '';
    const restore = ctx.query.get('restore') === '1';
    return html`<div class="qz-import qz-import-start">
      ${restore ? backLink('/app/settings/data', t('layout.data')) : ''}
      ${pageHead({
        title: t(restore ? 'importUpload.restore' : 'importStart.title'),
        actions: html`<a class="hz-textbtn" href="/app/import/history">${icon('history', { size: 'sm' })}${t('importStart.history')}</a>`,
      })}
      ${upload.render(ctx)}
      ${restore ? '' : html`<nav class="qz-import-links" aria-label="${t('importStart.title')}">
        <a href="/app/import/template">${icon('file-spreadsheet')}${t('importStart.template')}${icon('chevron-right', { size: 'sm' })}</a>
        <a href="/app/import?restore=1">${icon('database')}${t('importStart.restore')}${icon('chevron-right', { size: 'sm' })}</a>
        <details>
          <summary>${icon('file-check')}${t('importStart.support')}${icon('chevron-down', { size: 'sm' })}</summary>
          <ul>${SUPPORTED.map(key => html`<li>${t(key)}</li>`)}</ul>
        </details>
      </nav>`}
      ${recentCard()}
    </div>`;
  },
  mount(root, ctx) {
    const cleanup = upload.mount(root, ctx);
    const off = on(root, 'click', '[data-action="undo-batch"]', async (event, button) => {
      button.disabled = true;
      const done = await undoFlow(button.dataset.batch);
      if (!done) button.disabled = false;
      else ctx.rerender();
    });
    return () => { off(); cleanup(); };
  },
};
