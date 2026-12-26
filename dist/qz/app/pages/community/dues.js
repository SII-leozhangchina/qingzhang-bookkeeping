import { t, register, formatDate } from '../../../shared/i18n.js';
import { html, icon, emptyState, on, toast, confirmDialog } from '../../ui.js';
import { bindCharts } from '../../charts.js';
import { communities, loadCommunity, problemPage, communityHead, communityTabs, thisMonth, monthText, isTreasurer, money, meId, plainName, personAvatar, rateLabel, afterChange, errorText } from './shared.js';
import strings from './dues.i18n.js';
register(strings);

const monthsBefore = target => Array.from({ length: 6 }, (_, i) => {
  const [year, month] = target.split('-').map(Number), date = new Date(year, month - 6 + i, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}).filter(month => month >= '2000-01');
const targetMonth = ctx => /^\d{4}-(0[1-9]|1[0-2])$/.test(ctx.query.get('month') || '') ? ctx.query.get('month') : thisMonth();
/** Members paid per month as the design's columns; the month on screen in the community colour. */
function columns(history, current) {
  const top = Math.max(1, ...history.map(item => Math.max(item.paidCount, item.totalCount)));
  return html`<div style="overflow-x:auto"><div style="display:grid;grid-template-columns:repeat(${history.length},minmax(48px,1fr));gap:8px;min-width:${history.length * 56}px;align-items:end;height:180px" role="img" aria-label="${t('communityDues.chartLabel')}: ${history.map(item => `${monthText(item.month)} ${item.paidCount}`).join(', ')}">
    ${history.map(item => html`<div style="display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;justify-content:flex-end"><span class="small" style="font-weight:600">${item.paidCount}</span><span style="width:70%;min-height:2px;border-radius:6px 6px 2px 2px;background:${item.month === current ? 'var(--community)' : 'var(--chart-5)'};height:${Math.round(item.paidCount / top * 100)}%"></span><span class="small hz-muted">${formatDate(`${item.month}-01`, 'monthShort')}</span></div>`)}
  </div></div>`;
}

function list(rows, data, paid) {
  const personal = !data.dues.canRecordOthers;
  const title = personal ? (paid ? 'myPaid' : 'myOpen') : (paid ? 'paidTitle' : 'unpaidTitle');
  const empty = personal ? (paid ? 'myNonePaid' : 'myNoneOpen') : (paid ? 'nonePaid' : 'allPaid');
  return html`<section class="hz-card hz-card--flush">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 20px 6px"><h2 class="heading">${t(`communityDues.${title}`)}</h2>${rows.length ? html`<span class="hz-count hz-count--quiet">${rows.length}</span>` : ''}</div>
    ${rows.length ? rows.map(row => html`<div class="hz-li">
      ${personAvatar(data.detail, row.userId, 'sm', row.email)}
      <span class="hz-li__main"><span class="hz-li__title">${plainName(data.detail, row.userId, row.email)}</span><span class="hz-li__sub">${paid ? t('communityDues.paidSub', { date: formatDate(row.paidAt, 'medium'), name: plainName(data.detail, row.recordedBy, row.recordedByEmail) }) : rateLabel(row.rate)}</span></span>
      <span class="small qz-amount">${money(row.amount, data.dues.currency)}</span>
      ${!paid && (data.dues.canRecordOthers || row.userId === meId()) ? html`<button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-pay="${row.userId}" aria-label="${t('communityDues.recordLabel', { name: plainName(data.detail, row.userId, row.email) })}">${t('communityDues.record')}</button>` : ''}
      ${paid && data.dues.canRecordOthers ? html`<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-unpay="${row.userId}" aria-label="${t('communityDues.undoTitle', { name: plainName(data.detail, row.userId, row.email) })}">${icon('undo-2', { size: 'sm' })}${t('communityDues.undo')}</button>` : ''}
    </div>`) : html`<p class="small hz-muted" style="padding:10px 20px 18px">${t(`communityDues.${empty}`)}</p>`}
  </section>`;
}

export default {
  title: () => t('communityDues.title'), live: false,
  load(ctx) {
    const target = targetMonth(ctx);
    return loadCommunity(ctx.params.id, { dues: () => communities.dues(ctx.params.id, target), history: () => Promise.all(monthsBefore(target).map(month => communities.dues(ctx.params.id, month))) });
  },
  render(ctx, data) {
    if (!data.detail) return problemPage(t('communityDues.title'), data.error);
    const d = data.dues, c = d.currency, settings = `/app/community/${encodeURIComponent(data.detail.id)}/settings`;
    const mine = d.me, paid = d.members.filter(row => row.paid), open = d.members.filter(row => row.owes && !row.paid);
    const actions = html`<label class="hz-field"><span class="hz-visually-hidden">${t('communityDues.month')}</span><input class="hz-input" type="month" data-month max="${thisMonth()}" value="${d.month}"></label>`;
    const head = html`${communityHead(data.detail, { scopeText: t('community.scope'), actions })}${communityTabs(data.detail, 'dues')}`;
    if (!d.dues.amount && !d.dues.studentAmount) return html`${head}${emptyState({ title: t('communityDues.offTitle'), text: t(isTreasurer(data.detail) ? 'communityDues.offTextTreasurer' : 'communityDues.offText'), actionLabel: isTreasurer(data.detail) ? t('communityDues.setDues') : '', href: settings, iconName: 'calendar' })}`;
    return html`${head}<div class="hz-kpis">
      <div class="hz-kpi"><span class="hz-kpi__label">${icon('calendar')}${t('communityDues.kpiDues')}</span><span class="hz-kpi__value">${t('communityDues.perMonth', { amount: money(d.dues.amount, c) })}</span><span class="hz-kpi__foot">${t('communityDues.kpiDuesFoot', { student: money(d.dues.studentAmount, c), day: d.dues.dueDay })}</span></div>
      <div class="hz-kpi"><span class="hz-kpi__label">${monthText(d.month)}</span><span class="hz-kpi__value">${t('communityDues.paidOf', { paid: d.paidCount, total: d.totalCount })}</span><span class="hz-progress hz-progress--sm hz-progress--community"><span style="width:${d.totalCount ? Math.min(100, d.paidCount / d.totalCount * 100) : 0}%"></span></span><span class="hz-kpi__foot">${t('communityDues.collectedOf', { collected: money(d.collected, c), expected: money(d.expected, c) })}</span></div>
      <div class="hz-kpi"><span class="hz-kpi__label">${t('communityDues.kpiMine')}</span><span class="hz-kpi__value">${t(mine?.paid ? 'communityDues.minePaid' : mine?.owes ? 'communityDues.mineOpen' : 'communityDues.mineNone', { amount: money(mine?.amount || 0, c) })}</span>${mine?.owes && !mine.paid ? html`<span class="hz-kpi__foot">${t('communityDues.mineFootOpen')}</span>` : ''}</div>
    </div>
    <div class="hz-pair"><section class="hz-card" style="display:flex;flex-direction:column;gap:16px"><h2 class="heading">${t('communityDues.chartTitle')}</h2>${columns(data.history, d.month)}</section>${list(open, data, false)}</div>
    ${list(paid, data, true)}<p class="small hz-muted">${t('communityDues.privateNote')}</p>
    <section class="hz-card hz-card--tint qz-form"><h2 class="heading">${t('communityDues.howTitle')}</h2><p class="small hz-muted">${t('communityDues.howText')}</p>${isTreasurer(data.detail) ? html`<a class="hz-link" href="${settings}">${t('communityDues.change')}</a>` : ''}</section>`;
  },
  mount(root, ctx, data) {
    const offs = [on(root, 'click', '[data-action="retry"]', () => ctx.reload()), bindCharts(root)];
    offs.push(on(root, 'change', '[data-month]', (event, input) => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(input.value)) ctx.navigate(`${ctx.path}?month=${input.value}`); }));
    let busy = false;
    offs.push(on(root, 'click', '[data-pay]', async (event, button) => {
      if (busy || !data.dues) return;
      busy = true;
      const target = button.dataset.pay;
      const confirmed = await confirmDialog({ title: t('communityDues.recordLabel', { name: plainName(data.detail, target) }), body: t('communityDues.mineFootOpen'), confirmLabel: t('communityDues.record') });
      if (!confirmed) { busy = false; return; }
      button.disabled = true;
      try { const result = await communities.payDues(data.detail.id, { userId: target, month: data.dues.month }); toast(t(result.already ? 'communityDues.already' : 'communityDues.marked')); afterChange(); ctx.reload(); }
      catch (error) { toast(errorText(error), { kind: 'warn' }); button.disabled = false; }
      finally { busy = false; }
    }));
    offs.push(on(root, 'click', '[data-unpay]', async (event, button) => {
      if (busy || !data.dues) return;
      busy = true;
      const target = button.dataset.unpay;
      const confirmed = await confirmDialog({ title: t('communityDues.undoTitle', { name: plainName(data.detail, target) }), body: t('communityDues.undoBody'), confirmLabel: t('communityDues.undo'), danger: true });
      if (!confirmed) { busy = false; return; }
      button.disabled = true;
      try { await communities.unpayDues(data.detail.id, { userId: target, month: data.dues.month }); toast(t('communityDues.undone')); afterChange(); ctx.reload(); }
      catch (error) { toast(errorText(error), { kind: 'warn' }); button.disabled = false; }
      finally { busy = false; }
    }));
    return () => offs.forEach(off => off());
  },
};
