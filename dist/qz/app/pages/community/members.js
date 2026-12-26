// Community members — design: canvas/Members.dc.html.
// Members come from the organization (api.orgs.detail: invite code for the admin,
// pending invitations) plus the community roles and this month's dues. The org admin
// invites by email and removes members; anyone can leave.

import { t, register, formatDate } from '../../../shared/i18n.js';
import { html, icon, on, toast, promptDialog, confirmDialog, copyText } from '../../ui.js';
import { api } from '../../api.js';
import { store } from '../../store.js';
import strings from './members.i18n.js';
import {
  communities, loadCommunity, problemPage, communityHead, communityTabs, plainName, personAvatar, roleChip, roleLabel,
  rateLabel, isTreasurer, meId, monthName, errorText, afterChange,
} from './shared.js';

register(strings);

let query = '';
let roleFilter = 'all';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function duesCell(state, member) {
  const row = (state.dues.members || []).find(item => item.userId === member.userId);
  if (!row) return html`<span class="hz-status hz-status--neutral">${icon('lock')}${t('communityMembers.duesHidden')}</span>`;
  if (row.paid) return html`<span class="hz-status hz-status--ok">${icon('circle-check')}${t('communityMembers.duesPaid')}</span>`;
  if (!row.owes) return html`<span class="hz-status hz-status--neutral">${icon('minus')}${t('communityMembers.duesNone')}</span>`;
  return html`<span class="hz-status hz-status--pending">${icon('clock')}${t('communityMembers.duesOpen')}</span>`;
}

function table(state) {
  const detail = state.detail;
  const admin = detail.isAdmin;
  const treasurer = isTreasurer(detail);
  const needle = query.trim().toLowerCase();
  const list = detail.members.filter(member => (roleFilter === 'all' || member.role === roleFilter)
    && (!needle || plainName(detail, member.userId, member.email).toLowerCase().includes(needle) || String(member.email).toLowerCase().includes(needle)));
  const month = monthName(state.dues.month);
  return html`<div class="hz-rows" role="table" aria-label="${t('communityMembers.tableLabel')}" style="--cols:minmax(0,2fr) minmax(0,1.1fr) minmax(0,1fr) 110px 140px;--cols-phone:minmax(0,1fr) auto">
      <div class="hz-rows__head" role="row"><span role="columnheader">${t('communityMembers.colMember')}</span><span role="columnheader" class="hz-hide-phone">${t('communityMembers.colRole')}</span><span role="columnheader">${t('communityMembers.colDues', { month })}</span><span role="columnheader" class="hz-hide-phone">${t('communityMembers.colJoined')}</span><span role="columnheader" class="hz-hide-phone"><span class="hz-visually-hidden">${t('communityMembers.rename')}</span></span></div>
      ${list.map(member => {
        const name = plainName(detail, member.userId, member.email);
        const day = String(member.joinedAt || '').slice(0, 10);
        const joined = day ? t('communityMembers.joinedMonth', { month: formatDate(day, 'monthShort'), year: day.slice(0, 4) }) : '';
        const note = member.userId === meId() ? t('community.you') : member.isAdmin ? t('communityMembers.admin') : member.rate !== 'standard' ? rateLabel(member.rate) : member.email;
        const canRename = member.userId === meId() || treasurer;
        return html`<div class="hz-rows__row" role="row">
          <span role="cell" class="hz-rows__cell" style="display:flex;align-items:center;gap:10px;min-width:0">${personAvatar(detail, member.userId, 'sm', member.email)}<span style="display:flex;flex-direction:column;min-width:0"><span style="font-weight:600;overflow:hidden;text-overflow:ellipsis">${name}</span><span class="small hz-muted" style="overflow:hidden;text-overflow:ellipsis">${note}</span><span class="small hz-muted hz-only-phone">${t('communityMembers.phoneSub', { role: roleLabel(member.role), date: joined })}</span></span></span>
          <span role="cell" class="hz-hide-phone">${roleChip(member.role)}</span>
          <span role="cell">${duesCell(state, member)}</span>
          <span role="cell" class="hz-muted hz-hide-phone">${joined}</span>
          <span role="cell" class="hz-hide-phone" style="display:flex;gap:4px;justify-content:flex-end">${canRename ? html`<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-action="rename" data-id="${member.userId}" data-current="${member.displayName || name}">${t('communityMembers.rename')}</button>` : ''}${admin && member.userId !== meId() ? html`<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-action="remove" data-id="${member.userId}" aria-label="${t('communityMembers.removeLabel', { name })}">${t('communityMembers.remove')}</button>` : ''}</span>
        </div>`;
      })}
    </div>
    ${list.length ? '' : html`<p class="small hz-muted" style="margin:0">${t('communityMembers.noMatch')}</p>`}
    <span class="small hz-muted">${t('communityMembers.shown', { shown: list.length, total: detail.members.length })}</span>`;
}

function chips() {
  const options = [['all', 'communityMembers.all'], ['treasurer', 'communityMembers.treasurers'], ['member', 'communityMembers.members'], ['viewer', 'communityMembers.viewers']];
  return html`<div style="display:flex;gap:6px;flex-wrap:wrap" role="radiogroup" aria-label="${t('communityMembers.roleFilter')}">${options.map(([value, key]) => html`<button class="hz-chip${roleFilter === value ? ' is-active' : ''}" type="button" role="radio" aria-checked="${roleFilter === value ? 'true' : 'false'}" data-role="${value}">${t(key)}</button>`)}</div>`;
}

function side(state) {
  const detail = state.detail;
  const pending = (state.org.members || []).filter(member => member.status === 'pending');
  return html`<div style="display:flex;flex-direction:column;gap:16px">
    ${state.org.inviteCode ? html`<section class="hz-card hz-card--community" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="community-code-h">
      <h2 class="heading" id="community-code-h">${t('communityMembers.codeTitle')}</h2>
      <span class="figure-lg" style="letter-spacing:.12em">${state.org.inviteCode}</span>
      <span class="small" style="color:var(--ink)">${t('communityMembers.codeText')}</span>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="copy-code" style="align-self:flex-start">${icon('copy')}${t('communityMembers.copyCode')}</button>
    </section>` : ''}
    ${pending.length ? html`<section class="hz-card hz-card--flush" aria-labelledby="community-pending-h">
      <h2 class="heading" id="community-pending-h" style="padding:16px 20px 6px">${t('communityMembers.pendingTitle')}</h2>
      ${pending.map(member => html`<div class="hz-li"><span class="hz-cat hz-cat--sm">${icon('mail')}</span><span class="hz-li__main"><span class="hz-li__title" style="overflow-wrap:anywhere">${member.email}</span></span><span class="hz-status hz-status--pending">${icon('clock')}${t('status.invited')}</span></div>`)}
    </section>` : ''}
    <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="community-roles-h">
      <h2 class="heading" id="community-roles-h">${t('communityMembers.rolesTitle')}</h2>
      <div style="display:flex;flex-direction:column;gap:12px">
        <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-start">${roleChip('treasurer')}<span class="small">${t('communityMembers.rolesTreasurer')}</span></div>
        <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-start">${roleChip('member')}<span class="small">${t('communityMembers.rolesMember')}</span></div>
        <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-start">${roleChip('viewer')}<span class="small">${t('communityMembers.rolesViewer')}</span></div>
      </div>
      ${isTreasurer(detail) ? html`<a class="hz-textbtn" href="/app/community/${encodeURIComponent(detail.id)}/settings#community-people-h">${t('communityMembers.rolesChange')}</a>` : ''}
      <div class="hz-notice hz-notice--info">${icon('lock')}<span>${t('communityMembers.private')}</span></div>
    </section>
    <button class="hz-btn hz-btn--secondary" type="button" data-action="leave" style="align-self:flex-start">${icon('log-out')}${t('communityMembers.leave')}</button>
  </div>`;
}

export default {
  title: (ctx, state) => (state?.detail ? `${t('communityMembers.title')} · ${state.detail.name}` : t('communityMembers.title')),
  live: false,
  load(ctx) {
    return loadCommunity(ctx.params.id, { org: () => api.orgs.detail(ctx.params.id), dues: () => communities.dues(ctx.params.id) });
  },
  render(ctx, state) {
    if (state.error) return problemPage(t('communityMembers.title'), state.error);
    const detail = state.detail;
    const myMember = detail.members.find(m => m.userId === meId());
    const actions = html`<button class="hz-btn hz-btn--secondary" type="button" data-action="rename" data-id="${meId()}" data-current="${myMember?.displayName || plainName(detail, meId())}">${icon('pencil')}${t('communityMembers.rename')}</button>${detail.isAdmin ? html`<button class="hz-btn hz-btn--primary" type="button" data-action="invite">${icon('user-plus')}${t('communityMembers.invite')}</button>` : ''}`;
    return html`<div style="display:flex;flex-direction:column;gap:22px">
      ${communityHead(detail, { scopeText: t('community.scope'), actions })}
      ${communityTabs(detail, 'members')}
      <div class="hz-pair">
        <section style="display:flex;flex-direction:column;gap:12px;min-width:0" aria-label="${t('communityMembers.tableLabel')}">
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
            <label class="hz-search" style="flex:1;min-width:min(240px,100%)">${icon('search')}<input name="member-search" value="${query}" placeholder="${t('communityMembers.searchCount', { count: detail.members.length })}" aria-label="${t('communityMembers.search')}" autocomplete="off"></label>
            ${chips()}
          </div>
          <div data-members style="display:flex;flex-direction:column;gap:12px">${table(state)}</div>
        </section>
        ${side(state)}
      </div>
    </div>`;
  },
  mount(root, ctx, state) {
    const offs = [on(root, 'click', '[data-action="retry"]', () => ctx.reload())];
    if (!state.detail) return () => offs.forEach(off => off());
    const redraw = () => { root.querySelector('[data-members]').innerHTML = String(table(state)); };
    offs.push(on(root, 'input', '[name="member-search"]', (event, input) => { query = input.value; redraw(); }));
    offs.push(on(root, 'click', '[data-role]', (event, button) => {
      roleFilter = button.dataset.role;
      for (const chip of root.querySelectorAll('[data-role]')) { const active = chip === button; chip.classList.toggle('is-active', active); chip.setAttribute('aria-checked', String(active)); }
      redraw();
    }));
    offs.push(on(root, 'click', '[data-action="copy-code"]', () => copyText(state.org.inviteCode)));
    offs.push(on(root, 'click', '[data-action="rename"]', async (event, button) => {
      const targetId = button.dataset.id || meId();
      const next = await promptDialog({
        title: t('communityMembers.renameTitle'),
        label: t('communityMembers.renameLabel'),
        value: button.dataset.current || '',
        help: t('communityMembers.renameHelp'),
        validate: text => (!text || text.length > 30 ? t('community.err.invalid_name') : ''),
      });
      if (!next) return;
      try {
        await communities.updateMemberName(state.orgId, { userId: targetId, name: next });
        if (targetId === meId()) {
          store.commit(ledger => {
            ledger.qz = ledger.qz || {};
            ledger.qz.profile = ledger.qz.profile || {};
            ledger.qz.profile.displayName = next;
          }).catch(() => {});
        }
        toast(t('communityMembers.renamed'));
        ctx.reload();
      } catch (error) { toast(errorText(error), { kind: 'warn' }); }
    }));
    offs.push(on(root, 'click', '[data-action="invite"]', async () => {
      const email = await promptDialog({ title: t('communityMembers.inviteTitle'), label: t('communityMembers.inviteLabel'), type: 'email', placeholder: 'name@example.com', confirmLabel: t('communityMembers.inviteSend'), help: t('communityMembers.inviteHelp'), validate: value => (EMAIL.test(value) ? '' : t('communityMembers.badEmail')) });
      if (!email) return;
      try {
        const result = await api.orgs.invite(state.orgId, email);
        toast(t('communityMembers.invited', { email: result.invited || email }));
        ctx.reload();
      } catch (error) { toast(errorText(error), { kind: 'warn' }); }
    }));
    offs.push(on(root, 'click', '[data-action="remove"]', async (event, button) => {
      const member = state.detail.members.find(item => item.userId === button.dataset.id);
      if (!member) return;
      const name = plainName(state.detail, member.userId, member.email);
      if (!(await confirmDialog({ title: t('communityMembers.removeTitle', { name }), body: t('communityMembers.removeBody'), confirmLabel: t('communityMembers.remove'), danger: true }))) return;
      try {
        await api.orgs.removeMember(state.orgId, member.userId);
        toast(t('communityMembers.removed'));
        afterChange();
        ctx.reload();
      } catch (error) { toast(errorText(error), { kind: 'warn' }); }
    }));
    offs.push(on(root, 'click', '[data-action="leave"]', async () => {
      if (!(await confirmDialog({ title: t('communityMembers.leaveTitle', { name: state.detail.name }), body: t('communityMembers.leaveBody'), confirmLabel: t('communityMembers.leave'), danger: true }))) return;
      try {
        await api.orgs.leave(state.orgId);
        toast(t('communityMembers.left'));
        store.refreshOrgs();
        afterChange();
        ctx.navigate('/app/together');
      } catch (error) { toast(errorText(error), { kind: 'warn' }); }
    }));
    return () => offs.forEach(off => off());
  },
};
