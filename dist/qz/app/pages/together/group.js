// Group — design: canvas/Group.dc.html (+ M-Group for phones).
// Header with people, currency and my balance; members with their balance; expenses
// newest first (what, who paid, split, my share, delete when I added it or I am an
// admin); the fewest payments to settle (detail.settlePath); who paid what; and the
// payments already recorded (detail.settlements).

import { t, register, formatDate, formatDateTime } from '../../../shared/i18n.js';
import { html, icon, amount, status, scope, emptyState, on, confirmDialog, promptDialog, toast } from '../../ui.js';
import { hbars, SERIES } from '../../charts.js';
import { api } from '../../api.js';
import {
  loadGroup, refreshGroup, groupProblem, meId, nameIn, sentenceName, personAvatar, activeMembers, isAdmin, myNet,
  isSettled, money, shareCentsOf, kindLabel, isGroupArchived,
} from './_together-shared.js';
import { openSettlementPoster } from './_settlement-card.js';
import strings from './group.i18n.js';

register(strings);

const SPLIT_KEYS = { even: 'groupPage.splitEven', shares: 'groupPage.splitShares', exact: 'groupPage.splitExact' };
/** First word of a display name, as the design's member cards and table use ("Kenji"). */
const firstName = name => String(name || '').trim().split(/\s+/)[0] || String(name || '');
const BAR_COLORS = ['', SERIES.community, 'var(--blush-ink)', 'var(--sand-ink)', SERIES.neutral];

function memberCard(detail, member) {
  const net = Number(detail.net?.[member.userId]) || 0;
  let end;
  if (member.status === 'pending') end = status('pending', t('groupPage.invited'));
  else if (isSettled(net)) end = status('ok', t('groupPage.settled'));
  else if (net > 0) end = html`<span class="small" style="color:var(--inflow);font-weight:600">${t('groupPage.owed', { amount: money(net, detail.currency) })}</span>`;
  else end = html`<span class="small" style="font-weight:600">${t('groupPage.owes', { amount: money(-net, detail.currency) })}</span>`;
  const sub = member.status === 'pending' ? member.email : member.isVirtual ? t('groupPage.roleVirtual') : member.role === 'admin' ? t('groupPage.roleAdmin') : t('groupPage.roleMember');
  return html`<div class="hz-card" style="padding:14px 16px;display:flex;align-items:center;gap:12px">
    ${personAvatar(detail, member.userId)}
    <span style="flex:1;min-width:0"><span class="label" style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${member.status === 'pending' ? member.email.split('@')[0] : firstName(nameIn(detail, member.userId))}</span><span class="small hz-muted" style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${sub}</span></span>
    <span class="qz-amount">${end}</span>
  </div>`;
}

function sortedExpenses(detail) {
  return (detail.expenses || []).map((expense, index) => ({ expense, index }))
    .sort((a, b) => (a.expense.date === b.expense.date ? b.index - a.index : a.expense.date < b.expense.date ? 1 : -1))
    .map(item => item.expense);
}

function expensesCard(detail) {
  const me = meId();
  const rows = sortedExpenses(detail);
  const head = html`<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 20px 8px;flex-wrap:wrap"><h2 class="heading" id="group-ex-h">${t('groupPage.expenses')}</h2><a class="hz-btn hz-btn--secondary hz-btn--sm" href="/app/group/${encodeURIComponent(detail.id)}/split">${icon('plus')}${t('groupPage.split')}</a></div>`;
  if (!rows.length) {
    return html`<section class="hz-card hz-card--flush" aria-labelledby="group-ex-h">${head}<div style="padding:0 20px 20px">${emptyState({ title: t('groupPage.emptyTitle'), text: t('groupPage.emptyText'), actionLabel: t('groupPage.split'), href: `/app/group/${encodeURIComponent(detail.id)}/split`, iconName: 'receipt' })}</div></section>`;
  }
  const admin = isAdmin(detail);
  const groupHref = encodeURIComponent(detail.id);
  let totalCents = 0;
  let mineCents = 0;
  const body = rows.map(expense => {
    const shareCents = shareCentsOf(expense, me);
    totalCents += Math.round(expense.amount * 100);
    mineCents += shareCents;
    const payer = nameIn(detail, expense.paid_by);
    const people = Object.keys(expense.split?.amounts || expense.split?.shares || {}).length || (expense.split?.members || []).length;
    const split = t(SPLIT_KEYS[expense.split_mode] || SPLIT_KEYS.even, { count: people });
    const canModify = admin || expense.created_by === me;
    return html`<div class="hz-rows__row" role="row">
      <span role="cell" class="hz-muted hz-hide-phone">${formatDate(expense.date, 'short')}</span>
      <span role="cell" class="hz-rows__cell" style="display:flex;flex-direction:column;min-width:0"><span style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${expense.description}</span><span class="small hz-muted hz-hide-phone" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${split}</span><span class="small hz-muted hz-only-phone">${t('groupPage.phoneLine', { date: formatDate(expense.date, 'short'), payer, share: money(shareCents / 100, detail.currency) })}</span></span>
      <span role="cell" class="hz-rows__cell hz-hide-phone" style="display:flex;align-items:center;gap:8px">${personAvatar(detail, expense.paid_by, 'xs')}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${payer}">${firstName(payer)}</span></span>
      <span role="cell" class="is-num"><span class="qz-amount">${money(expense.amount, detail.currency)}</span></span>
      <span role="cell" class="is-num hz-muted hz-hide-phone"><span class="qz-amount">${shareCents ? money(shareCents / 100, detail.currency) : t('groupPage.notIn')}</span></span>
      <span role="cell" style="text-align:right;display:flex;justify-content:flex-end;gap:2px">${canModify ? html`<a class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" href="/app/group/${groupHref}/split?edit=${encodeURIComponent(expense.id)}" aria-label="${t('groupPage.editLabel', { what: expense.description })}">${icon('pencil')}</a><button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-action="delete" data-id="${expense.id}" data-what="${expense.description}" aria-label="${t('groupPage.deleteLabel', { what: expense.description })}">${icon('trash-2')}</button>` : ''}</span>
    </div>`;
  });
  return html`<section class="hz-card hz-card--flush" aria-labelledby="group-ex-h">
    ${head}
    <div class="hz-rows" role="table" aria-labelledby="group-ex-h" style="--cols:64px minmax(0,2.2fr) minmax(0,1fr) 104px 96px 80px;--cols-phone:minmax(0,1fr) auto 80px;border:0;border-radius:0">
      <div class="hz-rows__head" role="row"><span role="columnheader" class="hz-hide-phone">${t('groupPage.colDate')}</span><span role="columnheader">${t('groupPage.colWhat')}</span><span role="columnheader" class="hz-hide-phone">${t('groupPage.colPaidBy')}</span><span role="columnheader" class="is-num">${t('groupPage.colTotal')}</span><span role="columnheader" class="is-num hz-hide-phone">${t('groupPage.colShare')}</span><span role="columnheader"><span class="hz-visually-hidden">${t('groupPage.colActions')}</span></span></div>
      ${body}
      <div class="hz-rows__row" role="row" style="background:var(--surface-sunken);font-weight:600"><span role="cell" class="hz-hide-phone"></span><span role="cell" style="display:flex;flex-direction:column"><span>${t('groupPage.sumLabel')}</span><span class="small hz-muted hz-only-phone" style="font-weight:400">${t('groupPage.sumShare', { amount: money(mineCents / 100, detail.currency) })}</span></span><span role="cell" class="hz-hide-phone"></span><span role="cell" class="is-num"><span class="qz-amount">${money(totalCents / 100, detail.currency)}</span></span><span role="cell" class="is-num hz-hide-phone"><span class="qz-amount">${money(mineCents / 100, detail.currency)}</span></span><span role="cell"></span></div>
    </div>
  </section>`;
}

function settleCard(detail) {
  const me = meId();
  const path = detail.settlePath || [];
  const line = transfer => {
    const toMe = transfer.to === me;
    const fromMe = transfer.from === me;
    const text = fromMe ? t('groupPage.youPay', { name: sentenceName(detail, transfer.to) }) : toMe ? t('groupPage.paysYou', { name: sentenceName(detail, transfer.from) }) : t('groupPage.pays', { from: sentenceName(detail, transfer.from), to: sentenceName(detail, transfer.to) });
    return html`<div style="display:grid;grid-template-columns:32px minmax(0,1fr) auto;gap:10px;align-items:center;padding:10px 0;border-top:1px solid var(--line)">
      ${personAvatar(detail, transfer.from, 'sm')}
      <span class="label" style="min-width:0;overflow-wrap:anywhere">${text}</span>
      ${amount(toMe ? transfer.amount : fromMe ? -transfer.amount : transfer.amount, detail.currency, { flow: toMe ? 'income' : fromMe ? 'expense' : 'transfer', sign: toMe, className: 'figure' })}
    </div>`;
  };
  const mine = path.some(transfer => transfer.from === me || transfer.to === me);
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="group-settle-h">
    <h2 class="heading" id="group-settle-h">${t('groupPage.settleTitle')}</h2>
    ${path.length ? html`<p class="small hz-muted">${t('groupPage.settleCount', { count: path.length })}</p>${path.map(line)}` : html`<p class="small hz-muted">${(detail.expenses || []).length ? t('groupPage.allSquare') : t('groupPage.nothingYet')}</p>`}
    <div style="display:flex;flex-direction:column;gap:8px">
      ${mine ? html`<a class="hz-btn hz-btn--primary hz-btn--block" href="/app/group/${encodeURIComponent(detail.id)}/settle">${t('groupPage.settleUp')}</a>` : ''}
      ${(detail.expenses || []).length ? html`<button class="hz-btn hz-btn--secondary hz-btn--block" type="button" data-action="poster">${icon('image')}${t('groupPage.poster')}</button>` : ''}
    </div>
  </section>`;
}

function paidCard(detail) {
  const totals = new Map();
  for (const expense of detail.expenses || []) totals.set(expense.paid_by, (totals.get(expense.paid_by) || 0) + Math.round(expense.amount * 100));
  if (!totals.size) return '';
  const all = [...totals.values()].reduce((sum, value) => sum + value, 0) || 1;
  const items = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([userId, cents], index) => ({ label: nameIn(detail, userId), value: cents, max: all, text: money(cents / 100, detail.currency), color: BAR_COLORS[index % BAR_COLORS.length] }));
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="group-paid-h">
    <h2 class="heading" id="group-paid-h">${t('groupPage.whoPaid')}</h2>
    ${hbars(items)}
  </section>`;
}

function historyCard(detail) {
  const list = [...(detail.settlements || [])].reverse();
  if (!list.length) return '';
  return html`<section class="hz-card hz-card--flush" aria-labelledby="group-history-h">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 20px 8px"><h2 class="heading" id="group-history-h">${t('groupPage.historyTitle')}</h2><span class="hz-count hz-count--quiet">${list.length}</span></div>
    ${list.map(item => html`<div class="hz-li" style="min-height:0">
      <span class="hz-cat hz-cat--sm hz-cat--in">${icon('check-check')}</span>
      <span class="hz-li__main"><span class="hz-li__title">${t('groupPage.paid', { from: nameIn(detail, item.from), to: item.to === meId() ? t('groupPage.youLower') : sentenceName(detail, item.to) })}</span><span class="hz-li__sub">${item.settledAt ? t('groupPage.recordedAt', { when: formatDateTime(item.settledAt) }) : t('groupPage.recorded')}</span></span>
      <span class="qz-amount figure">${money(item.amount, detail.currency)}</span>
    </div>`)}
  </section>`;
}

function page(detail) {
  const people = activeMembers(detail);
  const net = myNet(detail);
  const archived = isGroupArchived(detail);
  const balance = isSettled(net)
    ? status('ok', t('groupPage.youSettled'))
    : html`<span class="small" style="display:inline-flex;gap:6px;align-items:center">${net > 0 ? t('groupPage.youAreOwed') : t('groupPage.youOwe')} ${amount(net, detail.currency, { flow: net > 0 ? 'income' : 'expense' })}</span>`;
  const id = encodeURIComponent(detail.id);
  return html`
    <a class="hz-back" href="/app/together">${icon('arrow-left')}${t('groupPage.back')}</a>
    <div class="hz-pagehead">
      <div class="hz-pagehead__text">
        <span style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">${scope('shared', t('groupPage.sharedWith', { count: people.length }))}${archived ? status('neutral', t('together.archived'), 'archive') : ''}</span>
        <h1 class="headline" id="qz-page-title" tabindex="-1" style="overflow-wrap:anywhere">${detail.name}</h1>
        <span class="hz-muted">${t('groupPage.subtitle', { kind: kindLabel(detail.kind), currency: detail.currency })}</span>
        <span style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:4px">${balance}</span>
      </div>
      <div class="hz-pagehead__actions"><a class="hz-btn hz-btn--ghost hz-btn--icon" href="/app/group/${id}/settings" aria-label="${t('groupPage.settings')}">${icon('settings')}</a><button class="hz-btn hz-btn--secondary" type="button" data-action="poster">${icon('image')}${t('groupPage.poster')}</button><a class="hz-btn hz-btn--secondary" href="/app/group/${id}/settle">${t('groupPage.settleUp')}</a><a class="hz-btn hz-btn--primary" href="/app/group/${id}/split">${icon('plus')}${t('groupPage.split')}</a></div>
    </div>
    <section aria-labelledby="group-members-h" style="display:flex;flex-direction:column;gap:10px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="label hz-muted" id="group-members-h" style="margin:0">${t('groupPage.members')}</h2><button class="hz-textbtn" type="button" data-action="add-virtual">${icon('user-plus', { size: 'sm' })}${t('groupPage.addFriend')}</button></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px">${(detail.members || []).map(member => memberCard(detail, member))}</div>
    </section>
    <div class="hz-pair">
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">${expensesCard(detail)}${historyCard(detail)}</div>
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">${settleCard(detail)}${paidCard(detail)}</div>
    </div>`;
}

export default {
  title: (ctx, state) => state?.detail?.name || t('groupPage.title'),
  load: ctx => loadGroup(ctx.params.id),
  render(ctx, state) {
    if (!state?.detail) return html`<a class="hz-back" href="/app/together">${icon('arrow-left')}${t('groupPage.back')}</a><h1 class="hz-visually-hidden" id="qz-page-title" tabindex="-1">${t('groupPage.title')}</h1>${groupProblem(state?.error)}`;
    return page(state.detail);
  },
  mount(root, ctx, state) {
    const offs = [
      on(root, 'click', '[data-action="retry-group"]', async () => { await refreshGroup(state); ctx.rerender(); }),
      on(root, 'click', '[data-action="poster"]', () => { if (state?.detail) openSettlementPoster(state.detail); }),
      on(root, 'click', '[data-action="add-virtual"]', async () => {
        if (!state?.detail) return;
        const name = await promptDialog({
          title: t('groupPage.addFriendTitle'),
          label: t('groupPage.addFriendLabel'),
          placeholder: t('groupPage.addFriendPlaceholder'),
          help: t('groupPage.addFriendHelp'),
          confirmLabel: t('action.add'),
          validate: text => (!text || text.length > 30 ? t('server.memberNickLength') : ''),
        });
        if (!name) return;
        try {
          await api.groups.addVirtualMember(state.groupId, name);
          toast(t('groupPage.friendAdded', { name }));
          await refreshGroup(state);
          ctx.rerender();
        } catch (error) {
          toast(error?.userMessage || t('error.generic'), { kind: 'danger' });
        }
      }),
      on(root, 'click', '[data-action="delete"]', async (event, button) => {
        const { id, what } = button.dataset;
        const yes = await confirmDialog({ title: t('groupPage.deleteTitle'), body: t('groupPage.deleteBody', { what }), confirmLabel: t('action.delete'), danger: true });
        if (!yes) return;
        try {
          await api.groups.deleteExpense(state.groupId, id);
          toast(t('groupPage.deleted', { what }));
        } catch (error) {
          toast(error?.userMessage || t('error.generic'), { kind: 'danger' });
        }
        await refreshGroup(state);
        ctx.rerender();
      }),
    ];
    return () => offs.forEach(off => off());
  },
  live: true,
};
