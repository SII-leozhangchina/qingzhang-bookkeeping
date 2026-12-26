// Community approvals — design: canvas/Approvals.dc.html.
// Requests waiting for votes (who approved so far, what my vote does, approve or
// decline with an optional note), the approval rules and recent decisions.
// "Ask for money" opens the request dialog (also via ?ask=1).

import { t, register, formatDate, intlLocale } from '../../../shared/i18n.js';
import { html, icon, on, emptyState } from '../../ui.js';
import strings from './approvals.i18n.js';
import {
  communities, loadCommunity, problemPage, communityHead, communityTabs, money, approvalCard, bindVotes, rulesGrid,
  nameIn, isTreasurer, canAsk, openAskDialog,
} from './shared.js';

register(strings);

let askedFromQuery = false;

function decided(state) {
  const list = state.requests.requests.filter(request => request.status !== 'waiting').slice(0, 8);
  if (!list.length) return html`<p class="small hz-muted" style="margin:0">${t('communityApprovals.decidedEmpty')}</p>`;
  const list_ = new Intl.ListFormat(intlLocale(), { style: 'long', type: 'conjunction' });
  return html`<div class="hz-timeline">${list.map(request => {
    const approved = request.status === 'approved';
    const deciders = request.votes.filter(vote => vote.vote === (approved ? 'approve' : 'decline'));
    const names = list_.format(deciders.map(vote => nameIn(state.detail, vote.userId, vote.email)));
    const date = formatDate(String(request.decidedAt || request.createdAt).slice(0, 10), 'short');
    const note = deciders.find(vote => vote.note)?.note || '';
    const line = approved ? t('communityApprovals.approvedBy', { names, date }) : note ? t('communityApprovals.declinedWithNote', { names, note, date }) : t('communityApprovals.declinedBy', { names, date });
    return html`<div class="hz-timeline__item${approved ? ' is-done' : ''}"><span class="hz-timeline__dot"${approved ? '' : ' style="background:var(--danger-soft);color:var(--danger)"'}>${icon(approved ? 'check' : 'x')}</span><span style="min-width:0"><span class="label" style="display:block;overflow-wrap:anywhere">${t('communityApprovals.approvedLine', { title: request.title, amount: money(request.amount, request.currency) })}</span><span class="small hz-muted">${line}</span></span></div>`;
  })}</div>`;
}

export default {
  title: (ctx, state) => (state?.detail ? `${t('communityApprovals.title')} · ${state.detail.name}` : t('communityApprovals.title')),
  live: false,
  load(ctx) {
    askedFromQuery = false;
    return loadCommunity(ctx.params.id, { requests: () => communities.requests(ctx.params.id), entries: () => communities.entries(ctx.params.id) });
  },
  render(ctx, state) {
    if (state.error) return problemPage(t('communityApprovals.title'), state.error);
    const detail = state.detail;
    const waiting = state.requests.requests.filter(request => request.status === 'waiting');
    const ask = canAsk(detail) ? html`<button class="hz-btn hz-btn--primary" type="button" data-action="ask">${icon('hand-coins')}${t('communityApprovals.ask')}</button>` : '';
    return html`<div style="display:flex;flex-direction:column;gap:22px">
      ${communityHead(detail, { scopeText: t('community.scope'), actions: ask })}
      ${communityTabs(detail, 'approvals')}
      <div class="hz-pair">
        <section style="display:flex;flex-direction:column;gap:14px;min-width:0" aria-labelledby="community-q-h">
          <h2 class="title-sm" id="community-q-h">${t('communityApprovals.waiting')}</h2>
          ${waiting.length ? waiting.map(request => approvalCard(request, detail, { withNote: true })) : emptyState({ title: t('communityApprovals.emptyTitle'), text: canAsk(detail) ? t('communityApprovals.emptyText') : t('communityApprovals.emptyTextViewer'), actionLabel: canAsk(detail) ? t('communityApprovals.ask') : '', action: 'ask', iconName: 'vote' })}
        </section>
        <div style="display:flex;flex-direction:column;gap:16px">
          <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="community-rules-h">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="heading" id="community-rules-h">${t('communityApprovals.rulesTitle')}</h2>${isTreasurer(detail) ? html`<a class="hz-textbtn" href="/app/community/${encodeURIComponent(detail.id)}/settings">${t('communityApprovals.rulesChange')}</a>` : ''}</div>
            ${rulesGrid(detail.settings)}
            <span class="small hz-muted">${t('community.ruleSelf')} ${t('communityApprovals.rulesNote')}</span>
          </section>
          <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="community-hist-h">
            <h2 class="heading" id="community-hist-h">${t('communityApprovals.decidedTitle')}</h2>
            ${decided(state)}
          </section>
        </div>
      </div>
    </div>`;
  },
  mount(root, ctx, state) {
    const offs = [on(root, 'click', '[data-action="retry"]', () => ctx.reload())];
    if (!state.detail) return () => offs.forEach(off => off());
    const ask = () => openAskDialog({ detail: state.detail, categories: [...new Set(state.entries.entries.map(entry => entry.category).filter(name => name !== '会费'))], onCreated: () => ctx.reload() });
    offs.push(bindVotes(root, state.orgId, () => ctx.reload()));
    offs.push(on(root, 'click', '[data-action="ask"]', ask));
    if (!askedFromQuery && ctx.query.get('ask') === '1' && canAsk(state.detail)) { askedFromQuery = true; setTimeout(ask, 0); }
    return () => offs.forEach(off => off());
  },
};
