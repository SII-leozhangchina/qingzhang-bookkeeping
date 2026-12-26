import { t, register, formatDate, formatPercent } from '../../../shared/i18n.js';
import { html, icon, on, download, status } from '../../ui.js';
import { lineChart, bindCharts } from '../../charts.js';
import { communities, loadCommunity, problemPage, communityHead, communityTabs, money, monthText, categoryText } from './shared.js';
import strings from './report.i18n.js';
register(strings);
export default {
  title: () => t('communityReport.title'),
  load: ctx => loadCommunity(ctx.params.id, { report: () => communities.report(ctx.params.id, /^\d{4}$/.test(ctx.query.get('year') || '') ? ctx.query.get('year') : '') }),
  render(ctx, data) {
    if (!data.detail) return problemPage(t('communityReport.title'), data.error);
    const r = data.report, c = r.currency;
    const actions = html`<select class="hz-select" data-year aria-label="${t('communityReport.year')}" style="width:auto">${[...new Set([...r.years, r.year])].map(year => html`<option value="${year}" ${Number(year) === r.year ? html`selected` : ''}>${year}</option>`)}</select><button class="hz-btn hz-btn--secondary" type="button" data-print>${icon('printer')}${t('communityReport.print')}</button><button class="hz-btn hz-btn--secondary" type="button" data-export>${icon('download')}${t('communityReport.download')}</button>`;
    return html`${communityHead(data.detail, { scopeText: t('community.scope'), actions })}${communityTabs(data.detail, 'report')}<article class="hz-card qz-form" style="padding:clamp(20px,3vw,40px);gap:28px;max-width:1000px;width:100%;align-self:center;box-shadow:var(--shadow-float)" aria-labelledby="report-title">
      <header style="display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;border-bottom:1px solid var(--line);padding-bottom:24px"><div><p class="small hz-muted">${t('communityReport.period', { year: r.year })}</p><h2 class="display" id="report-title" style="font-size:clamp(30px,4vw,44px);line-height:1.15">${t('communityReport.heading', { year: r.year })}</h2><p class="hz-muted">${r.name} · ${t('communityReport.members', { count: r.members })}</p></div>${status(r.publicEnabled ? 'info' : 'neutral', t(r.publicEnabled ? 'communityReport.public' : 'communityReport.private'), r.publicEnabled ? 'globe' : 'lock')}</header>
      <div class="hz-notice hz-notice--community">${icon('info')}<span>${t('communityReport.notice')}</span></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(170px,100%),1fr));gap:20px">${[['in',r.totals.in],['out',r.totals.out],['start',r.totals.start],['end',r.totals.end],['approved',r.approvals.approved],['receipts',r.receipts]].map(([key, value]) => html`<div style="display:flex;flex-direction:column;gap:4px"><span class="small hz-muted">${t(`communityReport.${key}`)}</span><span class="figure-lg qz-amount" style="${key === 'in' ? 'color:var(--inflow)' : ''}">${['approved','receipts'].includes(key) ? value : money(value, c)}</span></div>`)}</div>
      <section class="qz-form"><h3 class="heading">${t('communityReport.spend')}</h3>${r.byCategory.out.length ? r.byCategory.out.map((row, index) => html`<div class="hz-hbar"><span class="small">${categoryText(row.category)}</span><span class="figure" style="font-size:14px">${t('communityReport.share', { amount: money(row.amount, c), share: formatPercent(r.totals.out ? row.amount / r.totals.out : 0) })}</span><div class="hz-hbar__track"><span style="width:${r.totals.out ? Math.min(100, row.amount / r.totals.out * 100) : 0}%;background:var(--chart-${index % 5 + 1})"></span></div></div>`) : html`<p class="small hz-muted">${t('communityReport.empty')}</p>`}</section>
      <section class="qz-form"><h3 class="heading">${t('communityReport.months')}</h3>${lineChart({ labels: r.months.map(row => formatDate(`${row.month}-01`, 'monthShort')), series: [{ label: t('communityReport.in'), values: r.months.map(row => row.in), color: 'var(--inflow)' }, { label: t('communityReport.out'), values: r.months.map(row => row.out), color: 'var(--chart-2)' }], format: value => money(value,c), ariaLabel: t('communityReport.chart') })}</section>
      <footer class="small hz-muted" style="border-top:1px solid var(--line);padding-top:16px">${t('communityReport.ledger')} <a class="hz-link" href="/app/community/${encodeURIComponent(r.id)}/ledger">${t('communityReport.openLedger')}</a></footer>
    </article>`;
  },
  mount(root, ctx, data) {
    const offs = [bindCharts(root), on(root,'click','[data-action="retry"]',()=>ctx.reload()), on(root,'change','[data-year]',(event,input)=>ctx.navigate(`${ctx.path}?year=${encodeURIComponent(input.value)}`)), on(root,'click','[data-print]',()=>window.print()), on(root,'click','[data-export]',()=>download(`clear-track-community-${data.report.year}.json`,JSON.stringify(data.report,null,2),'application/json'))];
    return () => offs.forEach(off=>off());
  },
};
