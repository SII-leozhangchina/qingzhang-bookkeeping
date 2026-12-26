// Upload files — design: canvas/ImportUpload.dc.html. Drop zone + picker, one row
// per file with what Qingzhang made of it, interactive column mapping for custom
// CSV/TSV/XLSX headers, then on to the review page. Files are read in this browser
// only (classic readStatements semantics, 120 s timeout).
import { t, register, formatNumber } from '../../../shared/i18n.js';
import { html, raw, confirmDialog, icon, pageHead, notice, status, on, ensureStylesheet } from '../../ui.js';
import { ACCEPT } from '../../lib/import-pipeline.js';
import { validateColumnMapping } from '../../lib/csv-mapper.js';
import { draft, ui, hasDraft, readFiles, applyColumnMapping, resetDraft, setSourceOverride, subscribe } from '../../lib/import-draft.js';
import { backLink, errorText, fileIcon, fileSize, FILE_KIND_KEYS } from './shared.js';
import strings from './upload.i18n.js';

register(strings);

const REASON_KEYS = { type: 'importUpload.reasonType', tooBig: 'importUpload.reasonTooBig', columns: 'importUpload.reasonColumns', sheet: 'importUpload.reasonSheet' };
const SOURCES = [['', 'importUpload.sourceAsk'], ['微信', 'importShared.source.wechat'], ['支付宝', 'importShared.source.alipay'], ['银行', 'importShared.source.bank']];

let mapperDrafts = new Map();
let mapperErrors = new Map();
let openAutoMappers = new Set();

function mapperStateFor(file) {
  if (!mapperDrafts.has(file.name)) {
    const saved = ui.columnMappings?.[file.name];
    const guess = saved || file.unmappedTable?.guess || {};
    mapperDrafts.set(file.name, {
      headerRowIndex: guess.headerRowIndex ?? file.unmappedTable?.headerRowIndex ?? 0,
      amountMode: guess.amountMode === 'split' ? 'split' : 'single',
      dateCol: guess.dateCol ?? -1,
      timeCol: guess.timeCol ?? -1,
      amountCol: guess.amountCol ?? -1,
      incomeCol: guess.incomeCol ?? -1,
      expenseCol: guess.expenseCol ?? -1,
      merchantCol: guess.merchantCol ?? -1,
      productCol: guess.productCol ?? -1,
      directionCol: guess.directionCol ?? -1,
      categoryCol: guess.categoryCol ?? -1,
      currencyCol: guess.currencyCol ?? -1,
      accountCol: guess.accountCol ?? -1,
      noteCol: guess.noteCol ?? -1,
      externalIdCol: guess.externalIdCol ?? -1,
      statusCol: guess.statusCol ?? -1,
      defaultFlow: guess.defaultFlow || 'auto',
    });
  }
  return mapperDrafts.get(file.name);
}

function columnOptions(headers, selected) {
  return html`<option value="-1" ${selected < 0 ? raw('selected') : ''}>${t('importUpload.mapNone')}</option>${headers.map((label, idx) => html`<option value="${idx}" ${idx === selected ? raw('selected') : ''}>${label}</option>`)}`;
}

function mapperCards() {
  if (draft.busy) return '';
  const candidates = ui.files.filter(file =>
    file.unmappedTable && (
      (file.status === 'unreadable' && file.reason === 'columns')
      || (file.status === 'read' && openAutoMappers.has(file.name))
    ));
  if (!candidates.length) return '';
  return candidates.map((file, fileIdx) => {
    const table = file.unmappedTable;
    const state = mapperStateFor(file);
    const err = mapperErrors.get(file.name) || '';
    const headingId = `up-map-h-${fileIdx}`;
    const isAuto = file.status === 'read';
    return html`<section class="hz-card" id="up-mapper-${fileIdx}" data-mapper-file="${file.name}" style="display:flex;flex-direction:column;gap:16px" aria-labelledby="${headingId}">
      <div style="display:flex;flex-direction:column;gap:4px">
        <h2 class="heading" id="${headingId}">${t('importUpload.mapTitle', { file: file.name })}</h2>
        <p class="small hz-muted">${t(isAuto ? 'importUpload.mapAutoIntro' : 'importUpload.mapIntro', { count: table.totalRows })}</p>
      </div>
      <div class="qz-mapper-preview">
        <table aria-label="${t('importUpload.mapPreviewLabel', { file: file.name })}">
          <thead><tr>${table.headers.map(h => html`<th scope="col">${h}</th>`)}</tr></thead>
          <tbody>${table.sampleRows.map(row => html`<tr>${row.map(cell => html`<td>${cell}</td>`)}</tr>`)}</tbody>
        </table>
      </div>
      <div class="qz-mapper-grid">
        <label class="hz-field"><span class="hz-label">${t('importUpload.mapDate')}</span><select class="hz-select" data-map-field="dateCol">${columnOptions(table.headers, state.dateCol)}</select></label>
        <label class="hz-field"><span class="hz-label">${t('importUpload.mapAmountMode')}</span><select class="hz-select" data-map-field="amountMode">
          <option value="single" ${state.amountMode === 'single' ? raw('selected') : ''}>${t('importUpload.mapModeSingle')}</option>
          <option value="split" ${state.amountMode === 'split' ? raw('selected') : ''}>${t('importUpload.mapModeSplit')}</option>
        </select></label>
        ${state.amountMode === 'single'
          ? html`<label class="hz-field"><span class="hz-label">${t('importUpload.mapAmount')}</span><select class="hz-select" data-map-field="amountCol">${columnOptions(table.headers, state.amountCol)}</select></label>
            <label class="hz-field"><span class="hz-label">${t('importUpload.mapSignRule')}</span><select class="hz-select" data-map-field="defaultFlow">
              <option value="auto" ${state.defaultFlow === 'auto' ? raw('selected') : ''}>${t('importUpload.mapSignAuto')}</option>
              <option value="expense" ${state.defaultFlow === 'expense' ? raw('selected') : ''}>${t('importUpload.mapSignExpense')}</option>
              <option value="income" ${state.defaultFlow === 'income' ? raw('selected') : ''}>${t('importUpload.mapSignIncome')}</option>
            </select></label>`
          : html`<label class="hz-field"><span class="hz-label">${t('importUpload.mapIncome')}</span><select class="hz-select" data-map-field="incomeCol">${columnOptions(table.headers, state.incomeCol)}</select></label>
            <label class="hz-field"><span class="hz-label">${t('importUpload.mapExpense')}</span><select class="hz-select" data-map-field="expenseCol">${columnOptions(table.headers, state.expenseCol)}</select></label>`}
        <label class="hz-field"><span class="hz-label">${t('importUpload.mapMerchant')}</span><select class="hz-select" data-map-field="merchantCol">${columnOptions(table.headers, state.merchantCol)}</select></label>
        <label class="hz-field"><span class="hz-label">${t('importUpload.mapDirection')}</span><select class="hz-select" data-map-field="directionCol">${columnOptions(table.headers, state.directionCol)}</select></label>
        <label class="hz-field"><span class="hz-label">${t('importUpload.mapCategory')}</span><select class="hz-select" data-map-field="categoryCol">${columnOptions(table.headers, state.categoryCol)}</select></label>
        <label class="hz-field"><span class="hz-label">${t('importUpload.mapCurrency')}</span><select class="hz-select" data-map-field="currencyCol">${columnOptions(table.headers, state.currencyCol)}</select></label>
        <label class="hz-field"><span class="hz-label">${t('importUpload.mapAccount')}</span><select class="hz-select" data-map-field="accountCol">${columnOptions(table.headers, state.accountCol)}</select></label>
        <label class="hz-field"><span class="hz-label">${t('importUpload.mapNote')}</span><select class="hz-select" data-map-field="noteCol">${columnOptions(table.headers, state.noteCol)}</select></label>
      </div>
      ${err ? html`<p class="hz-error" role="alert">${err}</p>` : ''}
      <div style="display:flex;justify-content:flex-end;gap:8px">
        ${isAuto ? html`<button class="hz-btn hz-btn--ghost" type="button" data-action="toggle-mapper" data-file="${file.name}">${t('importUpload.hideColumns')}</button>` : ''}
        <button class="hz-btn hz-btn--primary" type="button" data-action="apply-mapping" data-file="${file.name}">${icon('check', { size: 'sm' })}${t('importUpload.mapApply')}</button>
      </div>
    </section>`;
  });
}

function declaredCountNotice() {
  if (draft.busy) return '';
  const mismatched = ui.files.filter(f =>
    f.status === 'read'
    && Number.isInteger(f.declaredCount)
    && Number.isInteger(f.actualDataRows)
    && f.declaredCount !== f.actualDataRows
  );
  if (!mismatched.length) return '';
  return mismatched.map(f => notice(
    'info',
    t('importUpload.declaredLead'),
    t('importUpload.declaredMismatch', {
      file: f.name,
      declared: formatNumber(f.declaredCount),
      actual: formatNumber(f.actualDataRows),
      read: formatNumber(f.entries),
    }),
  ));
}

function fileStatus(file) {
  if (file.status === 'reading') return status('pending', t('importUpload.statusReading'));
  if (file.status === 'read') return file.entries ? status('ok', t('importUpload.statusFound', { count: file.entries })) : status('neutral', t('importUpload.statusNone'));
  if (file.status === 'unreadable') return status('danger', t('importUpload.statusUnreadable'), 'file-x');
  return status('danger', t('importUpload.statusFailed'), 'circle-x');
}

function fileMeta(file) {
  const parts = [fileSize(file.size)];
  if (file.status === 'read' && FILE_KIND_KEYS[file.kind]) parts.push(t(FILE_KIND_KEYS[file.kind]));
  if (file.status === 'read' && file.skipped) parts.push(t('importUpload.skippedRows', { count: file.skipped }));
  if (file.status === 'unreadable' && REASON_KEYS[file.reason]) parts.push(t(REASON_KEYS[file.reason]));
  return parts.join(' · ');
}

function summary() {
  if (draft.busy || !hasDraft()) return '';
  const result = draft.preview;
  const found = draft.items.length;
  const duplicates = result?.duplicates || 0;
  if (draft.backup) {
    return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="up-sum-h">
      <h2 class="heading" id="up-sum-h">${t('importUpload.backupTitle')}</h2>
      <p class="small hz-muted">${t('importUpload.backupText', { count: draft.backup.transactions.length, accounts: (draft.backup.accounts || []).length })}</p>
      <div style="display:flex;justify-content:flex-end"><a class="hz-btn hz-btn--primary hz-btn--lg" href="/app/import/review">${t('importUpload.backupCta')}${icon('arrow-right')}</a></div>
    </section>`;
  }
  const nothing = !found && !result?.accountPlan?.added && !result?.accountPlan?.openings && !(result?.bankReconciliations || []).length;
  const hasMappers = ui.files.some(file => file.status === 'unreadable' && file.reason === 'columns' && file.unmappedTable);
  if (nothing && hasMappers) return '';
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="up-sum-h">
    <h2 class="heading" id="up-sum-h">${nothing ? t('importUpload.nothingTitle') : t('importUpload.foundTitle', { count: found })}</h2>
    <p class="small hz-muted">${[
      duplicates ? t('importUpload.duplicates', { count: duplicates }) : '',
      result?.skipped ? t('importUpload.skipped', { count: result.skipped }) : '',
      result?.unreadable ? t('importUpload.unreadable', { count: result.unreadable }) : '',
      nothing && !duplicates ? t('importUpload.nothingText') : '',
    ].filter(Boolean).join(' ')}</p>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
      <span class="small hz-muted">${t('importUpload.notSaved')}</span>
      ${nothing ? html`<button class="hz-btn hz-btn--secondary" type="button" data-action="pick">${t('importUpload.tryOther')}</button>` : html`<a class="hz-btn hz-btn--primary hz-btn--lg" href="/app/import/review">${t('importUpload.checkCta', { count: found })}${icon('arrow-right')}</a>`}
    </div>
  </section>`;
}

export default {
  title: () => t('importUpload.title'),
  live: false,
  render(ctx) {
    const busy = draft.busy;
    const restore = ctx.query.get('restore') === '1';
    const embedded = ctx.path === '/app/import';
    // Keep a pending statement intact until the user actually chooses a backup.
    const otherDraft = restore && !busy && ui.files.length && !ui.files.some(file => /\.json$/i.test(file.name));
    const ready = !busy && !otherDraft && ui.files.length > 0;
    return html`<div class="qz-import qz-picker">
      ${embedded ? '' : html`${backLink('/app/import', t('importUpload.back'))}
        ${pageHead({ title: t(restore ? 'importUpload.restore' : 'layout.import') })}`}
      <section class="hz-drop qz-drop${ready ? ' is-read' : ''}" data-drop aria-labelledby="up-drop-h" aria-busy="${String(busy)}">
        <span class="qz-drop-icon">${icon(restore ? 'database' : 'file-down')}</span>
        <div>
          <h2 class="title-sm" id="up-drop-h">${t(restore ? 'importUpload.restoreDrop' : 'importUpload.dropTitle')}</h2>
          <p class="hz-muted">${t(restore ? 'importUpload.restoreTip' : 'importUpload.tips')}</p>
        </div>
        <button class="hz-btn hz-btn--primary" type="button" data-action="pick" ${busy ? raw('disabled') : ''}>${icon('plus', { size: 'sm' })}${t(restore ? 'importUpload.restorePick' : ready ? 'importUpload.change' : 'importUpload.pick')}</button>
        <input hidden id="up-file" name="statements" type="file" ${restore ? '' : raw('multiple')} accept="${restore ? '.json' : ACCEPT}" aria-label="${t('importUpload.choose')}" ${busy ? raw('disabled') : ''}>
        ${restore || ready ? '' : html`<span class="small hz-muted qz-file-kinds">${t('importUpload.types')}</span>`}
      </section>
      <div class="qz-drop-info">
        <span>${icon('lock', { size: 'sm' })}${t('importUpload.local')}</span>
        ${ready ? html`<button class="hz-textbtn" type="button" data-action="restart">${t('importUpload.startOver')}</button>` : ''}
      </div>
      <p class="hz-error" role="alert" data-picker-error hidden></p>
      ${otherDraft ? html`<a class="hz-link" href="/app/import">${t('importUpload.pending')}</a>` : html`
      ${!busy && !draft.backup && draft.items.some(item => item.source === '待指定') ? html`
        <label class="hz-field"><span class="hz-label">${t('importUpload.sourceLabel')}</span>
          <select class="hz-select" name="source">${SOURCES.map(([value, key]) => html`<option value="${value}" ${ui.sourceOverride === value ? raw('selected') : ''}>${t(key)}</option>`)}</select>
        </label>` : ''}
      <div aria-live="polite">${busy ? notice('info', t('importUpload.busyLead', { count: ui.files.length }), ui.progress?.total ? t('importUpload.busyProgress', { file: ui.progress.file, processed: formatNumber(ui.progress.processed), total: formatNumber(ui.progress.total) }) : t('importUpload.busyText'), 'hourglass') : ''}</div>
      ${ui.error && !busy ? html`<div class="hz-notice hz-notice--danger" role="alert">${icon('triangle-alert')}<span><strong>${t('importUpload.errorLead')}</strong> ${errorText(ui.error)}</span></div>` : ''}
      ${ui.files.length ? html`<section class="hz-card hz-card--flush" style="padding:4px 22px" aria-label="${t('importUpload.filesLabel')}">
        ${ui.files.map(file => html`<div class="hz-file">
          <span class="hz-cat ${file.status === 'read' ? 'hz-cat--tide' : ''}">${icon(fileIcon(file.name))}</span>
          <span class="hz-file__main"><span class="hz-file__name" title="${file.name}">${file.name}</span><span class="small hz-muted">${fileMeta(file)}</span></span>
          ${file.status === 'read' && file.unmappedTable ? html`<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-action="toggle-mapper" data-file="${file.name}">${t(openAutoMappers.has(file.name) ? 'importUpload.hideColumns' : 'importUpload.adjustColumns')}</button>` : ''}
          ${fileStatus(file)}
        </div>`)}
      </section>` : ''}
      ${declaredCountNotice()}
      ${mapperCards()}
      ${summary()}`}
    </div>`;
  },
  mount(root, ctx) {
    ensureStylesheet('/qz/app/pages/import/import.css');
    const restore = ctx.query.get('restore') === '1';
    const unsubscribe = subscribe(() => ctx.rerender());
    const read = async files => {
      if (!files?.length || draft.busy || draft.committing) return;
      const error = root.querySelector('[data-picker-error]');
      error.hidden = true;
      if (restore && (files.length !== 1 || !/\.json$/i.test(files[0].name))) {
        error.textContent = t('importUpload.restoreError');
        error.hidden = false;
        return;
      }
      if (hasDraft() && !await confirmDialog({ title: t('importUpload.replaceDraft'), body: t('importUpload.replaceHelp'), confirmLabel: t('importUpload.replaceYes') })) return;
      mapperDrafts = new Map();
      mapperErrors = new Map();
      openAutoMappers = new Set();
      let result;
      try { result = await readFiles(files); } catch { /* shown from ui.error */ }
      // Only skip the intermediate summary for a clean read. Column mapping,
      // failed files and count mismatches keep their diagnostics here.
      const clean = result && !ui.error && ui.files.every(file => file.status === 'read'
        && !file.skipped && !file.unmappedTable
        && (file.declaredCount == null || file.declaredCount === file.actualDataRows));
      if (clean && (draft.backup || draft.items.length) && ctx.isCurrent()) {
        ctx.navigate('/app/import/review');
        return;
      }
      if (!ctx.isCurrent()) return;
      ctx.rerender();
      root.querySelector('#up-mapper-0, #up-sum-h, .hz-notice--danger')?.scrollIntoView?.({ block: 'nearest' });
    };
    const offs = [
      on(root, 'change', '#up-file', (event, input) => {
        const files = [...input.files];
        input.value = '';
        read(files);
      }),
      on(root, 'click', '[data-action="pick"]', () => root.querySelector('#up-file')?.click()),
      on(root, 'change', 'select[name="source"]', (event, select) => setSourceOverride(select.value)),
      on(root, 'click', '[data-action="toggle-mapper"]', (event, button) => {
        const fileName = button.dataset.file;
        if (!fileName) return;
        if (openAutoMappers.has(fileName)) openAutoMappers.delete(fileName);
        else openAutoMappers.add(fileName);
        ctx.rerender();
      }),
      on(root, 'change', '[data-map-field]', (event, select) => {
        const card = select.closest('[data-mapper-file]');
        if (!card) return;
        const fileName = card.dataset.mapperFile;
        const file = ui.files.find(item => item.name === fileName);
        if (!file) return;
        const state = mapperStateFor(file);
        const field = select.dataset.mapField;
        state[field] = ['amountMode', 'defaultFlow'].includes(field) ? select.value : Number(select.value);
        mapperErrors.delete(fileName);
        if (field === 'amountMode') ctx.rerender();
      }),
      on(root, 'click', '[data-action="apply-mapping"]', async (event, button) => {
        const fileName = button.dataset.file;
        const file = ui.files.find(item => item.name === fileName);
        if (!file) return;
        const mapping = mapperStateFor(file);
        const check = validateColumnMapping(mapping);
        if (!check.ok) {
          const msgKey = check.error === 'date' ? 'importUpload.mapErrDate' : check.error === 'splitAmount' ? 'importUpload.mapErrSplit' : 'importUpload.mapErrAmount';
          mapperErrors.set(fileName, t(msgKey));
          ctx.rerender();
          return;
        }
        mapperErrors.delete(fileName);
        openAutoMappers.delete(fileName);
        try { await applyColumnMapping(fileName, { ...mapping }); } catch { /* shown from ui.error */ }
        ctx.rerender();
        root.querySelector('#up-sum-h, .hz-notice--danger')?.scrollIntoView?.({ block: 'nearest' });
      }),
      on(root, 'click', '[data-action="restart"]', async () => {
        if (hasDraft() && !await confirmDialog({ title: t('importUpload.startOver'), body: t('importUpload.replaceHelp'), confirmLabel: t('importUpload.startOver') })) return;
        mapperDrafts = new Map();
        mapperErrors = new Map();
        openAutoMappers = new Set();
        resetDraft();
        ctx.rerender();
        root.querySelector('[data-action="pick"]')?.focus();
      }),
      on(root, 'dragover', '[data-drop]', (event, zone) => { event.preventDefault(); zone.classList.add('is-over'); }),
      on(root, 'dragleave', '[data-drop]', (event, zone) => { if (!zone.contains(event.relatedTarget)) zone.classList.remove('is-over'); }),
      on(root, 'drop', '[data-drop]', (event, zone) => { event.preventDefault(); zone.classList.remove('is-over'); if (!draft.busy) read([...(event.dataTransfer?.files || [])]); }),
    ];
    return () => { offs.forEach(off => off()); unsubscribe(); };
  },
};
