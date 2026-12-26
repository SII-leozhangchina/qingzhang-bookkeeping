// dist/qz/app/inbox-items.js — the one list of "things that need you".
// Used by the sidebar badge, Home › Needs you and the Inbox page, so the counts
// always agree. Derived from the books (qz) and the cached remote lists; read/
// dismissed state lives in qz.inbox keyed by item id.

import { store } from './store.js';
import { t, register, formatMoney, formatPercent } from '../shared/i18n.js';
import { FEATURES } from '../shared/features.js';
import strings from './inbox-items.i18n.js';
import { categoryRows, effectivePlan, spentIn } from './pages/money/_budget-totals.js';
import { needsReview, agentName, categoryLabel, today, homeCurrency } from './money.js';

register(strings);

/**
 * → [{ id, kind, filter, icon, cat, title, sub, href, cta, at, people? }]
 * kind: review | agent | share | family | invite | owed | community | budget
 * filter (Inbox chips): coffer | agent | people | club
 */
export function deriveInbox({ includeDismissed = false } = {}) {
  const qz = store.qz;
  if (!qz) return [];
  const items = [];
  const review = needsReview();
  if (review.length) {
    items.push({ id: `review:${review.length}`, kind: 'review', filter: 'coffer', icon: 'file-spreadsheet', cat: 'hz-cat--tide', title: t('inboxItems.review', { count: review.length }), sub: t('inboxItems.reviewSub'), href: '/app/money/review', cta: t('inboxItems.reviewCta'), at: '' });
  }
  if (FEATURES.agent) {
    for (const approval of qz.agent.approvals || []) {
      if (approval.status !== 'waiting') continue;
      items.push({ id: `agent:${approval.id}`, kind: 'agent', filter: 'agent', icon: 'compass', cat: 'hz-cat--agent', title: approval.title || t('inboxItems.agentPayment', { payee: approval.payee, amount: formatMoney(approval.amount, approval.currency) }), sub: t('inboxItems.agentSub', { name: agentName() }), href: `/app/agent/approval/${encodeURIComponent(approval.id)}`, cta: t('inboxItems.agentCta'), at: approval.at });
    }
  }
  for (const request of qz.privacy.requests || []) {
    if (request.status !== 'waiting') continue;
    items.push({ id: `share:${request.id}`, kind: 'share', filter: 'people', icon: 'eye', cat: 'hz-cat--tide', title: t('inboxItems.share', { name: request.from, what: request.what }), sub: request.why || t('inboxItems.shareSub'), href: `/app/privacy/request/${encodeURIComponent(request.id)}`, cta: t('inboxItems.shareCta'), at: request.at });
  }
  for (const junior of qz.family.juniors || []) {
    for (const request of junior.requests || []) {
      if (request.status !== 'waiting') continue;
      items.push({ id: `family:${junior.id}:${request.id}`, kind: 'family', filter: 'people', icon: 'piggy-bank', cat: '', title: t('inboxItems.family', { name: junior.name, amount: formatMoney(request.amount, junior.pocketMoney?.currency || 'CNY') }), sub: request.reason || '', href: '/app/settings/family', cta: t('inboxItems.familyCta'), at: request.at });
    }
  }
  // Budget alerts (Budgets page switches): over plan, or 80% used, this month.
  const alerts = qz.budgets?.alerts || {};
  if (alerts.over || alerts.nearLimit) {
    const month = today().slice(0, 7);
    const currency = homeCurrency();
    const checks = categoryRows().filter(row => row.plan > 0).map(row => ({ ...row, name: categoryLabel(row.label) }));
    const plan = effectivePlan().total;
    if (plan > 0) checks.unshift({ key: 'total', name: t('inboxItems.budgetTotal'), plan, spent: spentIn(today()) });
    for (const check of checks) {
      const over = check.spent > check.plan;
      const near = !over && check.spent / check.plan >= 0.8;
      if (over && alerts.over) items.push({ id: `budget:${month}:${check.key}:over`, kind: 'budget', filter: 'coffer', icon: 'triangle-alert', cat: '', title: t('inboxItems.budgetOver', { name: check.name, amount: formatMoney(check.spent - check.plan, currency) }), sub: t('inboxItems.budgetSub', { spent: formatMoney(check.spent, currency), plan: formatMoney(check.plan, currency) }), href: '/app/money/budgets', cta: t('inboxItems.budgetCta'), at: '' });
      else if (near && alerts.nearLimit) items.push({ id: `budget:${month}:${check.key}:near`, kind: 'budget', filter: 'coffer', icon: 'gauge', cat: '', title: t('inboxItems.budgetNear', { name: check.name, percent: formatPercent(check.spent / check.plan) }), sub: t('inboxItems.budgetRemaining', { left: formatMoney(check.plan - check.spent, currency) }), href: '/app/money/budgets', cta: t('inboxItems.budgetCta'), at: '' });
    }
  }
  const groups = store.remote.groups.data;
  for (const invitation of groups?.invitations || []) {
    items.push({ id: `invite:group:${invitation.groupId}`, kind: 'invite', filter: 'people', icon: 'users', cat: '', title: t('inboxItems.inviteGroup', { name: invitation.name }), sub: t('inboxItems.inviteSub'), href: `/app/together/join?group=${encodeURIComponent(invitation.groupId)}`, cta: t('inboxItems.inviteCta'), at: '' });
  }
  for (const group of groups?.groups || []) {
    if (!(group.myNet > 0.004)) continue;
    items.push({ id: `owed:${group.id}:${Math.round(group.myNet * 100)}`, kind: 'owed', filter: 'people', icon: 'hand-coins', cat: '', title: t('inboxItems.owed', { amount: formatMoney(group.myNet, group.currency), name: group.name }), sub: t('inboxItems.owedSub'), href: `/app/group/${encodeURIComponent(group.id)}/settle`, cta: t('inboxItems.owedCta'), at: '' });
  }
  const orgs = store.remote.orgs.data;
  for (const invitation of orgs?.invitations || []) {
    items.push({ id: `invite:community:${invitation.orgId}`, kind: 'invite', filter: 'club', icon: 'heart-handshake', cat: 'hz-cat--community', title: t('inboxItems.inviteCommunity', { name: invitation.name }), sub: t('inboxItems.inviteSub'), href: `/app/together/join?community=${encodeURIComponent(invitation.orgId)}`, cta: t('inboxItems.inviteCta'), at: '' });
  }
  for (const item of store.remote.communities.data?.items || []) {
    items.push({ id: `community:${item.communityId}:${item.kind}:${item.requestId || ''}`, kind: 'community', filter: 'club', icon: item.kind === 'dues' ? 'calendar-clock' : 'vote', cat: 'hz-cat--community', title: item.kind === 'dues' ? t('inboxItems.dues', { name: item.communityName, amount: formatMoney(item.amount, item.currency) }) : t('inboxItems.vote', { title: item.title, amount: formatMoney(item.amount, item.currency) }), sub: item.kind === 'dues' ? t('inboxItems.duesSub') : t('inboxItems.voteSub', { name: item.communityName }), href: item.kind === 'dues' ? `/app/community/${encodeURIComponent(item.communityId)}/dues` : `/app/community/${encodeURIComponent(item.communityId)}/approvals`, cta: t('inboxItems.voteCta'), at: item.at || '' });
  }
  const dismissed = qz.inbox?.dismissed || {};
  return includeDismissed ? items : items.filter(item => !dismissed[item.id]);
}

export const inboxCount = () => deriveInbox().length;
export const isRead = id => Boolean(store.qz?.inbox?.read?.[id]);
