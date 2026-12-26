import { formatDateTime, formatNumber, hasKey, register, t } from '../../../shared/i18n.js';
import { agentName, today, txnById } from '../../money.js';
import { store } from '../../store.js';
import { amount, download, emptyState, html, icon, on, raw, sandboxNotice, status } from '../../ui.js';
import { activityTitle, activityWhy, agentHead, agentTabs, approvalHref, entryHref } from './_agent-shared.js';
import strings from './activity.i18n.js';

register(strings);
const FILTERS = ['all', 'payment', 'approval', 'transfer'];
const TRANSFERS = ['topUp', 'takeBack'];
// One icon per kind of action, as in the design's activity log.
const KIND_ICON = { approval: 'message-circle', note: 'message-circle', payment: 'receipt', topUp: 'arrow-down-left', takeBack: 'arrow-up-right', tidy: 'tag', reminder: 'bell' };

function kpi(symbol, label, value, foot = '') {
  return html`<div class="hz-kpi"><span class="hz-kpi__label">${icon(symbol)}${label}</span><span class="hz-kpi__value">${value}</span>${foot ? html`<span class="hz-kpi__foot">${foot}</span>` : ''}</div>`;
}

function statistics(agent) {
  const month = today().slice(0, 7);
  const currency = agent.limits.currency;
  const payments = agent.activity.filter(row => row.kind === 'payment' && row.status === 'done' && row.currency === currency && !row.approved && (row.day || row.at)?.startsWith(month));
  const approvals = agent.approvals.filter(row => row.kind === 'payment');
  const transferCount = agent.activity.filter(row => TRANSFERS.includes(row.kind)).length;
  return html`<div class="hz-kpis">
    ${kpi('receipt', t('agentActivity.autopaid'), amount(payments.reduce((sum, row) => sum + row.amount, 0), currency, { flow: 'transfer', sign: false }), t('agentUi.thisMonth'))}
    ${kpi('message-circle', t('agentActivity.requested'), formatNumber(approvals.length), t('agentActivity.awaiting', { count: approvals.filter(row => row.status === 'waiting').length }))}
    ${kpi('arrow-left-right', t('agentActivity.walletMoves'), formatNumber(transferCount))}
    ${kpi('tag', t('agentActivity.tidied'), formatNumber(agent.activity.filter(row => row.kind === 'tidy').length))}
  </div>`;
}

function activityRows(agent, filter) {
  const approvals = agent.approvals.filter(row => row.kind === 'payment').map(row => ({ ...row, kind: 'approval' }));
  const rows = [...agent.activity, ...approvals];
  return rows.filter(row => filter === 'all' || row.kind === filter || (filter === 'transfer' && TRANSFERS.includes(row.kind)))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

function tableRow(row) {
  const approval = row.kind === 'approval';
  const title = approval ? t('agentActivity.ruleReview', { payee: row.payee }) : activityTitle(row);
  const why = approval ? (row.reasons || []).map(key => `agentUi.reason.${key}`).filter(hasKey).map(key => t(key)).join(' · ') || row.reason : activityWhy(row);
  const href = approval ? approvalHref(row.id) : row.txnId && txnById(row.txnId) ? entryHref(row.txnId) : '';
  const formatted = Number.isFinite(row.amount) ? amount(row.kind === 'payment' || row.kind === 'takeBack' ? -row.amount : row.amount, row.currency, { flow: row.kind === 'topUp' ? 'income' : 'transfer', sign: row.kind === 'topUp' }) : '';
  const badge = approval && ['waiting', 'approved', 'declined'].includes(row.status)
    ? status(({ waiting: 'pending', approved: 'ok', declined: 'neutral' })[row.status], t(`status.${row.status}`))
    : '';
  const link = href ? html`<a class="hz-textbtn" style="min-height:44px" href="${href}">${t(approval ? 'agentActivity.action' : 'agentUi.receipt')}</a>` : '';
  return html`<div class="hz-rows__row" role="row">
    <span role="cell" class="hz-muted hz-hide-phone">${formatDateTime(row.at)}</span>
    <span role="cell" class="hz-rows__cell" style="display:flex;align-items:center;gap:10px;overflow-wrap:anywhere"><span class="hz-cat hz-cat--sm hz-cat--agent">${icon(KIND_ICON[row.kind] || 'compass')}</span>
      <span style="display:flex;flex-direction:column;min-width:0"><strong>${title}</strong>${badge ? html`<span>${badge}</span>` : ''}<span class="small hz-muted hz-only-phone">${formatDateTime(row.at)} · ${why}</span><span class="hz-only-phone">${link}</span></span>
    </span>
    <span role="cell" class="hz-rows__cell small hz-hide-phone">${why}</span>
    <span role="cell" class="is-num">${formatted}</span>
    <span role="cell" class="hz-hide-phone">${link}</span>
  </div>`;
}

export default {
  title: () => t('agentUi.activity'),
  render(ctx) {
    const { agent } = store.qz;
    const requested = ctx.query.get('show');
    const filter = FILTERS.includes(requested) ? requested : 'all';
    const rows = activityRows(agent, filter);
    const exportButton = agent.activity.length || agent.approvals.length
      ? html`<button type="button" class="hz-btn hz-btn--secondary" data-agent-export>${icon('download')}${t('agentActivity.export')}</button>`
      : '';
    return html`${agentHead(t('agentActivity.subtitle', { name: agentName() }), exportButton)}
      ${agentTabs('activity')}
      ${sandboxNotice()}
      ${statistics(agent)}
      <nav style="display:flex;gap:8px;flex-wrap:wrap" aria-label="${t('agentActivity.show')}">
        ${FILTERS.map(key => html`<a style="min-height:44px" class="hz-chip ${key === filter ? 'is-active' : ''}" href="/app/agent/activity${key === 'all' ? '' : `?show=${key}`}" ${key === filter ? raw('aria-current="page"') : ''}>${t(key === 'all' ? 'action.all' : `agentActivity.${key}`)}</a>`)}
      </nav>
      ${rows.length ? html`<div class="hz-rows" role="table" aria-label="${t('agentUi.activity')}" style="--cols:112px minmax(0,2fr) minmax(0,1.6fr) auto 110px;--cols-phone:minmax(0,1fr) auto">
        <div class="hz-rows__head" role="row"><span role="columnheader" class="hz-hide-phone">${t('agentUi.when')}</span><span role="columnheader">${t('agentUi.what')}</span><span role="columnheader" class="hz-hide-phone">${t('agentActivity.why')}</span><span role="columnheader" class="is-num">${t('agentUi.amount')}</span><span role="columnheader" class="hz-hide-phone">${t('agentActivity.action')}</span></div>
        ${rows.map(tableRow)}
      </div>` : emptyState({
        title: filter === 'all' ? t('agentActivity.empty') : t('agentActivity.noMatch'),
        text: filter === 'all' ? t('agentActivity.emptyHint') : '',
        actionLabel: filter === 'all' ? t('agentUi.ask', { name: agentName() }) : t('agentActivity.activityLink'),
        href: filter === 'all' ? '/app/agent' : '/app/agent/activity',
        iconName: 'history',
      })}`;
  },
  mount(root) {
    return on(root, 'click', '[data-agent-export]', () => {
      const { activity, approvals } = store.qz.agent;
      download(`agent-activity-${today()}.json`, JSON.stringify({ activity, approvals }, null, 2), 'application/json');
    });
  },
};
