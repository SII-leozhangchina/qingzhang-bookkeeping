// Community overview — design: canvas/Community.dc.html (phone: M-Community).
// Hero, tabs, KPIs, requests waiting for my vote, latest entries, this month's dues,
// the money rules and the yearly report link. Data: community detail, requests, entries.

import { t, register, formatDate } from '../../../shared/i18n.js';
import { html, icon, on, toast } from '../../ui.js';
import strings from './overview.i18n.js';
import {
  communities, loadCommunity, problemPage, communityTabs, money, monthName, approvalCard, bindVotes, afterChange,
  plainName, categoryText, treasurerCount, isTreasurer, canAsk, rulesLines, errorText, openAskDialog, receiptsText, entryTitle, entryDay,
} from './shared.js';

register(strings);

function hero(detail) {
  const s = detail.settings;
  const role = detail.myRole === 'treasurer' ? t('communityOverview.roleTreasurer', { count: treasurerCount(detail) }) : detail.myRole === 'viewer' ? t('communityOverview.roleViewer') : t('communityOverview.roleMember');
  const base = `/app/community/${encodeURIComponent(detail.id)}`;
  const action = isTreasurer(detail)
    ? html`<a class="hz-btn" href="${base}/ledger?add=1" style="background:#f2f7f6;color:#03151a">${icon('plus')}${t('communityOverview.addEntry')}</a>`
    : canAsk(detail) ? html`<button class="hz-btn" type="button" data-action="ask" style="background:#f2f7f6;color:#03151a">${icon('hand-coins')}${t('communityOverview.ask')}</button>` : '';
  return html`<section style="position:relative;isolation:isolate;overflow:hidden;border-radius:var(--radius-xl);min-height:220px;padding:28px;display:flex;flex-direction:column;justify-content:flex-end;gap:10px;color:#f2f7f6" aria-labelledby="qz-page-title">
    <img src="/hz/assets/horizon-dusk.jpg" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 70%;z-index:-2">
    <div style="position:absolute;inset:0;z-index:-1;background:linear-gradient(180deg,rgba(2,16,21,.1),rgba(2,16,21,.75))"></div>
    <span class="hz-scope hz-scope--community" style="align-self:flex-start">${icon('heart-handshake')}${t('community.scopeMembers', { count: detail.members.length })}</span>
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap">
      <div style="display:flex;flex-direction:column;gap:4px;min-width:0;flex:1 1 320px;max-width:760px"><h1 class="headline" id="qz-page-title" tabindex="-1" style="color:#f2f7f6;overflow-wrap:anywhere">${detail.name}</h1>${s.description ? html`<span style="color:#c9dade;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden" title="${s.description}">${s.description}</span>` : ''}<span style="color:#c9dade">${role}</span></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;flex:none">${s.public.enabled ? html`<a class="hz-btn hz-btn--on-deep" href="/c?id=${encodeURIComponent(detail.id)}" target="_blank" rel="noopener">${icon('globe')}${t('communityOverview.publicPage')}</a>` : ''}${action}</div>
    </div>
  </section>`;
}

function kpis(detail) {
  const sum = detail.summary;
  const c = sum.currency;
  const owes = sum.duesTotal > 0;
  const share = owes ? Math.min(100, (sum.duesPaid / sum.duesTotal) * 100) : 0;
  return html`<div class="hz-kpis">
    <div class="hz-kpi"><span class="hz-kpi__label">${icon('landmark')}${t('communityOverview.treasury')}</span><span class="hz-kpi__value qz-amount">${money(sum.treasury, c)}</span><span class="hz-kpi__foot">${detail.settings.openingBalance ? t('communityOverview.treasuryFoot', { amount: money(detail.settings.openingBalance, c) }) : t('communityOverview.treasuryFootNone')}</span></div>
    <div class="hz-kpi"><span class="hz-kpi__label">${icon('calendar-check')}${t('communityOverview.duesKpi', { month: monthName(sum.month) })}</span>${owes ? html`<span class="hz-kpi__value">${t('communityOverview.duesOf', { paid: sum.duesPaid, total: sum.duesTotal })}</span><span class="hz-progress hz-progress--sm hz-progress--community"><span style="width:${share.toFixed(0)}%"></span></span><span class="hz-kpi__foot">${t('communityOverview.duesCollected', { amount: money(sum.duesCollected, c) })}</span>` : html`<span class="hz-kpi__value">—</span><span class="hz-kpi__foot">${t('communityOverview.duesNone')}</span>`}</div>
    <div class="hz-kpi"><span class="hz-kpi__label">${icon('arrow-down-left')}${t('communityOverview.inYear')}</span><span class="hz-kpi__value qz-amount"${sum.inThisYear > 0 ? ' style="color:var(--inflow)"' : ''}>${money(sum.inThisYear, c)}</span><span class="hz-kpi__foot">${t('communityOverview.entries', { count: sum.entryCount })}</span></div>
    <div class="hz-kpi"><span class="hz-kpi__label">${icon('arrow-up-right')}${t('communityOverview.outYear')}</span><span class="hz-kpi__value qz-amount">${money(sum.outThisYear, c)}</span><span class="hz-kpi__foot">${sum.pendingCount ? t('communityOverview.pending', { count: sum.pendingCount }) : t('communityOverview.pendingNone')}</span></div>
  </div>`;
}

function waiting(state) {
  const base = `/app/community/${encodeURIComponent(state.detail.id)}`;
  const mine = state.requests.requests.filter(request => request.canVote).slice(0, 3);
  return html`<section style="display:flex;flex-direction:column;gap:12px" aria-labelledby="community-vote-h">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="title-sm" id="community-vote-h">${t('communityOverview.waitingTitle')}</h2><a class="hz-textbtn" href="${base}/approvals">${t('communityOverview.allApprovals')}</a></div>
    ${mine.length ? mine.map(request => approvalCard(request, state.detail, { headingClass: 'heading' })) : html`<p class="small hz-muted hz-card" style="margin:0">${t('communityOverview.nothingWaiting')}</p>`}
  </section>`;
}

function latest(state) {
  const base = `/app/community/${encodeURIComponent(state.detail.id)}`;
  const rows = state.entries.entries.slice(0, 3);
  const c = state.entries.currency;
  return html`<section class="hz-card hz-card--flush" aria-labelledby="community-led-h">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 20px 6px"><h2 class="heading" id="community-led-h">${t('communityOverview.latestTitle')}</h2><a class="hz-textbtn" href="${base}/ledger">${t('communityOverview.openLedger')}</a></div>
    ${rows.length ? rows.map(entry => html`<div class="hz-li">
      <span class="hz-cat hz-cat--sm${entry.flow === 'income' ? ' hz-cat--in' : ''}">${icon(entry.flow === 'income' ? 'arrow-down-left' : entry.receipts ? 'paperclip' : 'receipt-text')}</span>
      <span class="hz-li__main"><span class="hz-li__title">${entryTitle(entry, state.detail)}</span><span class="hz-li__sub">${t('communityOverview.entrySub', { date: entryDay(entry.date), name: plainName(state.detail, entry.createdBy, entry.createdByEmail) })} · ${entry.source === 'dues' ? t('community.noReceiptNeeded') : receiptsText(entry.receipts)}</span></span>
      <span class="hz-amount${entry.flow === 'income' ? ' hz-amount--in' : ''} qz-amount">${money(entry.flow === 'income' ? entry.amount : -entry.amount, c, { sign: entry.flow === 'income' })}</span>
    </div>`) : html`<p class="small hz-muted" style="padding:12px 20px 18px;margin:0">${t('communityOverview.latestEmpty')}</p>`}
  </section>`;
}

function duesCard(detail) {
  const sum = detail.summary;
  const base = `/app/community/${encodeURIComponent(detail.id)}`;
  const month = monthName(sum.month);
  let body;
  if (!sum.duesTotal) body = html`<span class="small hz-muted">${t('communityOverview.duesOff')}</span>`;
  else {
    const dots = Array.from({ length: Math.min(sum.duesTotal, 120) }, (_, index) => index < sum.duesPaid);
    const left = sum.duesTotal - sum.duesPaid;
    body = html`<div style="display:flex;gap:3px;flex-wrap:wrap" role="img" aria-label="${t('communityOverview.duesDots', { paid: sum.duesPaid, total: sum.duesTotal })}">${dots.map(paid => html`<span style="width:14px;height:14px;border-radius:4px;background:${paid ? 'var(--community)' : 'var(--surface-sunken)'};${paid ? '' : 'box-shadow:inset 0 0 0 1px var(--line)'}"></span>`)}</div>
      <span class="small hz-muted">${left ? t('communityOverview.duesLeft', { count: left, day: detail.settings.dues.dueDay }) : t('communityOverview.duesAllPaid')}</span>`;
  }
  const my = sum.myDues;
  const mine = my.owes ? (my.paid
    ? html`<span class="hz-status hz-status--ok" style="align-self:flex-start">${icon('circle-check')}${t('communityOverview.myDuesPaid')}</span>`
    : html`<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="small" style="color:var(--ink);flex:1;min-width:160px">${t('communityOverview.myDuesOpen', { amount: money(my.amount, sum.currency) })}</span><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="pay-mine">${icon('check')}${t('communityOverview.markPaid')}</button></div>`) : '';
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="community-dues-h">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="heading" id="community-dues-h">${t('communityOverview.duesTitle', { month })}</h2><a class="hz-textbtn" href="${base}/dues">${t('communityOverview.duesDetails')}</a></div>
    ${body}${mine}
  </section>`;
}

function side(detail) {
  const base = `/app/community/${encodeURIComponent(detail.id)}`;
  const year = detail.summary.month.slice(0, 4);
  return html`<div style="display:flex;flex-direction:column;gap:16px">
    ${duesCard(detail)}
    <section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="community-rule-h">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="heading" id="community-rule-h">${t('communityOverview.rulesTitle')}</h2>${isTreasurer(detail) ? html`<a class="hz-textbtn" href="${base}/settings">${t('communityOverview.rulesChange')}</a>` : ''}</div>
      ${rulesLines(detail.settings)}
    </section>
    <section class="hz-card hz-card--community" style="display:flex;flex-direction:column;gap:8px" aria-labelledby="community-rep-h">
      <h2 class="heading" id="community-rep-h">${t('communityOverview.reportTitle', { year })}</h2>
      <span class="small" style="color:var(--ink)">${t('communityOverview.reportText')}</span>
      <a class="hz-textbtn" href="${base}/report">${t('communityOverview.reportLink')}</a>
    </section>
  </div>`;
}

export default {
  title: (ctx, state) => state?.detail?.name || t('communityOverview.title'),
  load: ctx => loadCommunity(ctx.params.id, { requests: () => communities.requests(ctx.params.id), entries: () => communities.entries(ctx.params.id) }),
  render(ctx, state) {
    if (state.error) return problemPage(t('communityOverview.title'), state.error);
    const detail = state.detail;
    const setup = isTreasurer(detail) && !detail.settings.configured
      ? html`<div class="hz-notice hz-notice--community" style="align-items:center">${icon('settings')}<span style="flex:1"><strong>${t('communityOverview.setupLead')}</strong> ${t('communityOverview.setupText')}</span><a class="hz-btn hz-btn--secondary hz-btn--sm" href="/app/community/${encodeURIComponent(detail.id)}/settings">${t('communityOverview.setupAction')}</a></div>` : '';
    return html`<div style="display:flex;flex-direction:column;gap:22px">
      ${hero(detail)}
      ${communityTabs(detail, 'overview')}
      ${setup}
      ${kpis(detail)}
      <div class="hz-pair">
        <div style="display:flex;flex-direction:column;gap:16px;min-width:0">${waiting(state)}${latest(state)}</div>
        ${side(detail)}
      </div>
    </div>`;
  },
  mount(root, ctx, state) {
    const offs = [on(root, 'click', '[data-action="retry"]', () => ctx.reload())];
    if (!state.detail) return () => offs.forEach(off => off());
    offs.push(bindVotes(root, state.orgId, () => ctx.reload()));
    offs.push(on(root, 'click', '[data-action="ask"]', () => openAskDialog({ detail: state.detail, categories: [...new Set(state.entries.entries.map(entry => entry.category))], onCreated: () => ctx.reload() })));
    offs.push(on(root, 'click', '[data-action="pay-mine"]', async (event, button) => {
      button.disabled = true;
      try {
        await communities.payDues(state.orgId, {});
        toast(t('communityOverview.markedPaid'));
        afterChange();
        ctx.reload();
      } catch (error) {
        button.disabled = false;
        toast(errorText(error), { kind: 'warn' });
      }
    }));
    return () => offs.forEach(off => off());
  },
};
