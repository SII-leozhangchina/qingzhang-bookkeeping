// The Qingzhang template — design: canvas/ImportTemplate.dc.html. A CSV whose
// columns the import reader recognises in Chinese or English (TEMPLATE_COLUMNS).
import { t, register, lang } from '../../../shared/i18n.js';
import { html, icon, pageHead, status, on, download, ensureStylesheet } from '../../ui.js';
import { homeCurrency, categoryLabel } from '../../money.js';
import { TEMPLATE_COLUMNS, templateCsv } from '../../lib/import-pipeline.js';
import { backLink } from './shared.js';
import strings from './template.i18n.js';

register(strings);

let downloaded = '';

const HELP = { date: 'importTemplate.helpDate', payee: 'importTemplate.helpPayee', amount: 'importTemplate.helpAmount', currency: 'importTemplate.helpCurrency', direction: 'importTemplate.helpDirection', account: 'importTemplate.helpAccount', category: 'importTemplate.helpCategory', note: 'importTemplate.helpNote', tags: 'importTemplate.helpTags' };
const NAME = { date: 'importTemplate.colDate', payee: 'importTemplate.colPayee', amount: 'importTemplate.colAmount', currency: 'importTemplate.colCurrency', direction: 'importTemplate.colDirection', account: 'importTemplate.colAccount', category: 'importTemplate.colCategory', note: 'importTemplate.colNote', tags: 'importTemplate.colTags' };
const EXAMPLE = [
  { date: '2026-11-02 12:30', payee: 'importTemplate.exLunch', amount: '-42.50', account: 'importTemplate.exCash', category: '餐饮' },
  { date: '2026-11-03', payee: 'importTemplate.exMarket', amount: '-128', account: 'importTemplate.exCard', category: '' },
  { date: '2026-11-05', payee: 'importTemplate.exSalary', amount: '8000', account: 'importTemplate.exCard', category: '' },
];

const other = () => (lang() === 'zh' ? 'en' : 'zh');
const fileName = language => t(language === 'zh' ? 'importTemplate.fileZh' : 'importTemplate.fileEn');

export default {
  title: () => t('importTemplate.title'),
  render() {
    const mine = lang() === 'zh' ? 'zh' : 'en';
    return html`<div class="qz-import" style="display:flex;flex-direction:column;gap:24px;min-width:0">
      ${backLink('/app/import', t('importTemplate.back'))}
      ${pageHead({
        title: t('importTemplate.title'),
        subtitle: t('importTemplate.subtitle'),
        actions: html`<button class="hz-btn hz-btn--secondary" type="button" data-download="${other()}">${icon('file-down')}${t(other() === 'zh' ? 'importTemplate.downloadZh' : 'importTemplate.downloadEn')}</button>
          <button class="hz-btn hz-btn--primary" type="button" data-download="${mine}">${icon('file-spreadsheet')}${t('importTemplate.download')}</button>`,
      })}
      ${downloaded ? html`<div class="hz-notice hz-notice--ok" role="status">${icon('circle-check')}<span><strong>${t('importTemplate.doneLead', { file: downloaded })}</strong> ${t('importTemplate.doneText')} <a class="hz-textbtn" href="/app/import/upload">${t('importTemplate.doneCta')}</a></span></div>` : ''}
      <section style="display:flex;flex-direction:column;gap:12px" aria-labelledby="cols-h">
        <h2 class="title-sm" id="cols-h">${t('importTemplate.colsTitle', { count: TEMPLATE_COLUMNS.length })}</h2>
        <div class="hz-tablewrap"><table class="hz-table">
          <thead><tr><th>${t('importTemplate.thColumn')}</th><th>${t('importTemplate.thHeader')}</th><th>${t('importTemplate.thNeeded')}</th><th>${t('importTemplate.thHow')}</th></tr></thead>
          <tbody>${TEMPLATE_COLUMNS.map(column => html`<tr>
            <td><strong>${t(NAME[column.key])}</strong></td>
            <td><code>${column.zh}</code> · <code>${column.en}</code></td>
            <td>${column.required ? status('ok', t('importTemplate.yes')) : status('neutral', t('importTemplate.no'), 'minus')}</td>
            <td class="hz-muted">${t(HELP[column.key], { currency: homeCurrency() })}</td>
          </tr>`)}</tbody>
        </table></div>
      </section>
      <div class="hz-pair">
        <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="eg-h">
          <h2 class="heading" id="eg-h">${t('importTemplate.exampleTitle')}</h2>
          <p class="small hz-muted">${t('importTemplate.exampleText')}</p>
          <div class="hz-tablewrap"><table class="hz-table" style="min-width:0">
            <thead><tr><th>${t(NAME.date)}</th><th>${t(NAME.payee)}</th><th class="is-num">${t(NAME.amount)}</th><th>${t(NAME.account)}</th><th>${t(NAME.category)}</th></tr></thead>
            <tbody>${EXAMPLE.map(row => html`<tr><td style="white-space:nowrap">${row.date}</td><td>${t(row.payee)}</td><td class="is-num"><code>${row.amount}</code></td><td>${t(row.account)}</td><td class="hz-muted">${row.category ? categoryLabel(row.category) : t('importTemplate.exEmpty')}</td></tr>`)}</tbody>
          </table></div>
        </section>
        <section class="hz-card hz-card--tint" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="mis-h">
          <h2 class="heading" id="mis-h">${t('importTemplate.tipsTitle')}</h2>
          <ul class="small" style="list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px">
            ${['importTemplate.tipMinus', 'importTemplate.tipDates', 'importTemplate.tipCurrency', 'importTemplate.tipSave', 'importTemplate.tipAgain'].map(key => html`<li style="display:flex;gap:8px;align-items:flex-start">${icon('check')}<span>${t(key, { currency: homeCurrency() })}</span></li>`)}
          </ul>
        </section>
      </div>
    </div>`;
  },
  mount(root, ctx) {
    ensureStylesheet('/qz/app/pages/import/import.css');
    return on(root, 'click', '[data-download]', (event, button) => {
      const language = button.dataset.download === 'en' ? 'en' : 'zh';
      const name = fileName(language);
      download(name, templateCsv(language), 'text/csv;charset=utf-8');
      downloaded = name;
      ctx.rerender();
    });
  },
};
