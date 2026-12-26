// Together — design: canvas/Together.dc.html. Your groups (api.groups.list), pending
// invitations, communities (api.orgs.list) and the two ways in: start a group or join
// with a 6-digit code. Cloud deployments have no groups API (404 → "unavailable"):
// the page explains that and still lists communities.

import { t, register, formatMoney, formatDate } from '../../../shared/i18n.js';
import { html, icon, avatar, amount, pageHead, emptyState, errorState, skeleton, status, notice, on, openDialog, setFieldError, toast, announce } from '../../ui.js';
import { api } from '../../api.js';
import { communities } from '../../api-communities.js';
import { store } from '../../store.js';
import { homeCurrency, convert } from '../../money.js';
import { kindLabel, kindIcon, isSettled, money, isGroupArchived } from './_together-shared.js';
import strings from './together.i18n.js';

register(strings);

// One-line result shown after accepting or declining, kept for this history entry only.
let flash = null;
const historyKey = () => window.history.state?.key || '';
const setFlash = (kind, text, href = '', linkLabel = '') => { flash = { key: historyKey(), kind, text, href, linkLabel }; };
const currentFlash = () => (flash && flash.key === historyKey() ? flash : null);

/** Sum of positive (or negative) balances in the home currency; null when a rate is missing. */
function sumBalances(groups, sign) {
  const home = homeCurrency();
  let total = 0;
  let approximate = false;
  for (const group of groups) {
    const value = Number(group.myNet) || 0;
    if (sign > 0 ? value <= 0.004 : value >= -0.004) continue;
    const converted = convert(Math.abs(value), group.currency, home);
    if (converted === null) return { total: null, approximate: true };
    if (group.currency !== home) approximate = true;
    total += converted;
  }
  return { total: Math.round(total * 100) / 100, approximate };
}

function kpis(groups, orgs, groupsOff) {
  const active = groups.filter(group => !isGroupArchived(group));
  const owedList = active.filter(group => group.myNet > 0.004).sort((a, b) => b.myNet - a.myNet);
  const oweList = active.filter(group => group.myNet < -0.004).sort((a, b) => a.myNet - b.myNet);
  const owed = sumBalances(active, 1);
  const owe = sumBalances(active, -1);
  const shown = value => (value.total === null ? t('together.kpiMixed') : money(value.total, homeCurrency()));
  const owedFoot = groupsOff ? t('together.kpiOff') : owedList[0] ? (owed.approximate ? t('together.kpiFromApprox', { name: owedList[0].name }) : t('together.kpiFrom', { name: owedList[0].name })) : t('together.kpiOwedNone');
  const oweFoot = groupsOff ? t('together.kpiOff') : oweList[0] ? (owe.approximate ? t('together.kpiFromApprox', { name: oweList[0].name }) : t('together.kpiFrom', { name: oweList[0].name })) : t('together.kpiOweNone');
  const settleHref = group => (group ? `/app/group/${encodeURIComponent(group.id)}/settle` : '');
  const kpi = (href, body) => (href ? html`<a class="hz-kpi" href="${href}" style="text-decoration:none;color:inherit">${body}</a>` : html`<div class="hz-kpi">${body}</div>`);
  const admins = orgs.filter(org => org.role === 'admin').length;
  return html`<div class="hz-kpis">
    ${kpi(settleHref(owedList[0]), html`<span class="hz-kpi__label">${icon('arrow-down-left')}${t('together.kpiOwed')}</span><span class="hz-kpi__value"${owed.total > 0 ? html` style="color:var(--inflow)"` : ''}><span class="qz-amount">${owed.total > 0 ? '+' : ''}${shown(owed)}</span></span><span class="hz-kpi__foot">${owedFoot}</span>`)}
    ${kpi(settleHref(oweList[0]), html`<span class="hz-kpi__label">${icon('arrow-up-right')}${t('together.kpiOwe')}</span><span class="hz-kpi__value"><span class="qz-amount">${owe.total > 0 ? '−' : ''}${shown(owe)}</span></span><span class="hz-kpi__foot">${oweFoot}</span>`)}
    ${kpi('', html`<span class="hz-kpi__label">${icon('users')}${t('together.kpiGroups')}</span><span class="hz-kpi__value">${t('together.kpiGroupsValue', { count: active.length })}</span><span class="hz-kpi__foot">${active.length ? t('together.kpiSettled', { count: active.filter(group => isSettled(group.myNet)).length }) : t('together.kpiNone')}</span>`)}
    ${kpi('', html`<span class="hz-kpi__label">${icon('heart-handshake')}${t('together.kpiCommunities')}</span><span class="hz-kpi__value">${orgs.length}</span><span class="hz-kpi__foot">${orgs.some(org => details.get(org.id)?.myRole === 'treasurer') ? t('together.kpiTreasurer') : admins ? t('together.kpiAdmin', { count: admins }) : orgs.length ? t('together.kpiMember') : t('together.kpiNone')}</span>`)}
  </div>`;
}

function invitationRow({ kind, id, name }) {
  return html`<section class="hz-notice hz-notice--info" style="align-items:center;flex-wrap:wrap" aria-label="${t('together.inviteLabel', { name })}">
    ${avatar(name, { id, size: '' })}
    <span style="flex:1;min-width:220px"><strong>${kind === 'group' ? t('together.inviteGroup', { name }) : t('together.inviteCommunity', { name })}</strong> ${t('together.inviteText')}</span>
    <span style="display:flex;gap:8px;flex-wrap:wrap"><button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-action="accept" data-kind="${kind}" data-id="${id}" data-name="${name}">${t('together.join')}</button><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="decline" data-kind="${kind}" data-id="${id}" data-name="${name}">${t('together.decline')}</button></span>
  </section>`;
}

function groupCard(group) {
  const net = Number(group.myNet) || 0;
  const archived = isGroupArchived(group);
  const balance = isSettled(net)
    ? html`<span style="display:flex;flex-direction:column;gap:2px"><span class="small hz-muted">${t('together.balance')}</span>${status('ok', t('together.settled'))}</span>`
    : html`<span style="display:flex;flex-direction:column"><span class="small hz-muted">${net > 0 ? t('together.youAreOwed') : t('together.youOwe')}</span>${amount(net, group.currency, { flow: net > 0 ? 'income' : 'expense', className: 'figure' })}</span>`;
  return html`<a class="hz-card hz-card--link" href="/app/group/${encodeURIComponent(group.id)}" style="display:flex;flex-direction:column;gap:16px;text-decoration:none;color:inherit${archived ? ';opacity:.82' : ''}">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px"><span style="display:flex;flex-direction:column;gap:4px;min-width:0"><span class="title-sm" style="overflow-wrap:anywhere">${group.name}</span><span class="small hz-muted">${t('together.groupMeta', { kind: kindLabel(group.kind), currency: group.currency })}${archived ? ` · ${t('together.archived')}` : ''}</span></span><span class="hz-cat hz-cat--tide">${icon(archived ? 'archive' : kindIcon(group.kind))}</span></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px"><span style="display:flex;flex-direction:column"><span class="small hz-muted">${t('together.people')}</span><span class="figure">${t('together.peopleCount', { count: group.memberCount })}</span></span>${balance}</div>
    <span class="small hz-muted" style="display:flex;align-items:center;gap:8px;border-top:1px solid var(--line);padding-top:12px">${icon(group.myRole === 'admin' ? 'shield-check' : 'users', { size: 'sm' })}${group.myRole === 'admin' ? t('together.roleAdmin') : t('together.roleMember')}</span>
  </a>`;
}

function groupsSection(slot, groupsOff) {
  const list = slot.data?.groups || [];
  const active = list.filter(group => !isGroupArchived(group));
  const archived = list.filter(group => isGroupArchived(group));
  let body;
  if (groupsOff) body = unavailableCard();
  else if (slot.status === 'idle' || slot.status === 'loading') body = skeleton(2);
  else if (slot.status === 'error') body = errorState(slot.error, { retry: 'retry-groups' });
  else if (!list.length) body = emptyState({ title: t('together.emptyTitle'), text: t('together.emptyText'), actionLabel: t('together.start'), href: '/app/together/new', iconName: 'users' });
  else {
    body = html`<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(330px,100%),1fr));gap:16px">
      ${active.map(groupCard)}
      <a class="hz-card hz-card--link" href="/app/together/new" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;border-style:dashed;min-height:200px;text-align:center;text-decoration:none;color:inherit"><span class="hz-cat hz-cat--tide">${icon('plus')}</span><span class="heading">${t('together.start')}</span><span class="small hz-muted">${t('together.startHint')}</span></a>
    </div>
    ${archived.length ? html`<details class="hz-card" style="padding:14px 18px"><summary class="label" style="cursor:pointer;display:inline-flex;align-items:center;gap:8px">${icon('archive', { size: 'sm' })}${t('together.archivedGroups', { count: archived.length })}</summary><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:14px;margin-top:14px">${archived.map(groupCard)}</div></details>` : ''}`;
  }
  return html`<section style="display:flex;flex-direction:column;gap:12px" aria-labelledby="together-groups-h">
    <h2 class="title-sm" id="together-groups-h">${t('together.groups')}</h2>
    ${body}
  </section>`;
}

const unavailableCard = () => html`<div class="hz-card" style="display:flex;gap:14px;align-items:flex-start">
  <span class="hz-cat hz-cat--tide">${icon('info')}</span>
  <span style="display:flex;flex-direction:column;gap:4px"><span class="heading">${t('together.offTitle')}</span><span class="small hz-muted">${t('together.offBody')}</span></span>
</div>`;

// Community details (treasury, dues, my role) for the cards, fetched once per visit.
const details = new Map();
let redraw = null;
function detailFor(org) {
  if (store.remote.communities.status === 'unavailable') return null;
  if (!details.has(org.id)) {
    details.set(org.id, null);
    communities.detail(org.id).then(detail => { details.set(org.id, detail); redraw?.(); }).catch(() => {});
  }
  return details.get(org.id);
}
const votesFor = orgId => (store.remote.communities.data?.items || []).filter(item => item.communityId === orgId && item.kind === 'vote').length;

function communityCard(org) {
  const detail = detailFor(org);
  const href = `/app/community/${encodeURIComponent(org.id)}`;
  if (!detail) {
    return html`<a class="hz-card hz-card--link hz-card--community" href="${href}" style="display:flex;align-items:center;gap:14px;text-decoration:none;color:inherit">
      <span class="hz-cat hz-cat--lg hz-cat--community" style="background:rgba(255,255,255,.6)">${icon('heart-handshake')}</span>
      <span style="display:flex;flex-direction:column;gap:2px;flex:1;min-width:0"><span class="title-sm" style="overflow-wrap:anywhere">${org.name}</span><span class="small hz-muted">${org.role === 'admin' ? t('together.communityAdmin') : t('together.communityMember')}</span></span>
      ${icon('chevron-right')}
    </a>`;
  }
  const sum = detail.summary;
  const roleKey = detail.myRole === 'treasurer' ? 'together.communityTreasurerOf' : detail.myRole === 'viewer' ? 'together.communityViewerOf' : 'together.communityMemberOf';
  const votes = votesFor(org.id);
  return html`<a class="hz-card hz-card--link hz-card--community" href="${href}" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:20px;align-items:center;text-decoration:none;color:inherit">
    <span style="display:flex;align-items:center;gap:14px;min-width:0"><span class="hz-cat hz-cat--lg hz-cat--community" style="background:rgba(255,255,255,.6)">${icon('heart-handshake')}</span><span style="display:flex;flex-direction:column;gap:2px;min-width:0"><span class="title-sm" style="overflow-wrap:anywhere">${detail.name}</span><span class="small hz-muted">${t(roleKey, { count: detail.members.length })}</span></span></span>
    <span style="display:flex;flex-direction:column"><span class="small hz-muted">${t('together.communityTreasury')}</span><span class="figure-lg qz-amount">${formatMoney(sum.treasury, sum.currency)}</span></span>
    ${sum.duesTotal ? html`<span style="display:flex;flex-direction:column;gap:6px"><span class="small hz-muted">${t('together.communityDues', { month: formatDate(`${sum.month}-01`, 'month'), paid: sum.duesPaid, total: sum.duesTotal })}</span><span class="hz-progress hz-progress--sm hz-progress--community"><span style="width:${Math.min(100, sum.duesPaid / sum.duesTotal * 100).toFixed(0)}%"></span></span></span>` : html`<span class="small hz-muted">${t('together.communityNoDues')}</span>`}
    ${votes ? html`<span class="hz-status hz-status--pending" style="justify-self:start">${icon('clock')}${t('together.communityVotes', { count: votes })}</span>` : html`<span class="hz-status hz-status--ok" style="justify-self:start">${icon('circle-check')}${t('together.communityNoVotes')}</span>`}
  </a>`;
}

function communitiesSection(slot) {
  const list = slot.data?.organizations || [];
  const treasuryOff = store.remote.communities.status === 'unavailable';
  const canCreate = slot.status !== 'unavailable' && !treasuryOff;
  let body;
  if (slot.status === 'idle' || slot.status === 'loading') body = skeleton(1);
  else if (slot.status === 'unavailable' || (treasuryOff && !list.length)) body = html`<p class="small hz-muted">${t('together.communitiesOff')}</p>`;
  else if (slot.status === 'error') body = errorState(slot.error, { retry: 'retry-orgs' });
  else if (!list.length) body = html`<div class="hz-card" style="display:flex;gap:14px;align-items:center;flex-wrap:wrap"><span class="hz-cat hz-cat--community">${icon('heart-handshake')}</span><span style="flex:1;min-width:200px" class="small hz-muted">${t('together.communitiesEmpty')}</span><a class="hz-btn hz-btn--secondary hz-btn--sm" href="/app/community/new">${t('together.startCommunity')}</a></div>`;
  else {
    body = html`<div style="display:flex;flex-direction:column;gap:12px">${list.map(communityCard)}</div>`;
  }
  return html`<section style="display:flex;flex-direction:column;gap:12px" aria-labelledby="together-comm-h">
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:12px"><h2 class="title-sm" id="together-comm-h">${t('together.communities')}</h2>${canCreate ? html`<a class="hz-textbtn" href="/app/community/new">${t('together.startCommunity')}</a>` : ''}</div>
    ${body}
  </section>`;
}

/** Join with a code: try groups first (routing to the claim page when virtual spots exist), then communities. */
function joinWithCodeDialog(ctx) {
  openDialog({
    title: t('together.codeTitle'),
    content: html`<form class="qz-form" novalidate style="display:flex;flex-direction:column;gap:14px">
      <p class="small hz-muted">${t('together.codeHelp')}</p>
      <label class="hz-field"><span class="hz-label">${t('together.codeLabel')}</span><input class="hz-input" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="000000" style="font:600 22px/30px var(--font-sans);letter-spacing:.2em;font-variant-numeric:tabular-nums" autofocus></label>
      <div data-slot="error"></div>
    </form>`,
    foot: html`<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn hz-btn--primary" type="button" data-confirm>${t('together.join')}</button>`,
    onMount: (root, close) => {
      const form = root.querySelector('form');
      const button = root.querySelector('[data-confirm]');
      const errorSlot = root.querySelector('[data-slot="error"]');
      const submit = async event => {
        event?.preventDefault();
        if (button.disabled) return;
        const code = form.elements.code.value.replace(/\s/g, '');
        errorSlot.innerHTML = '';
        if (!/^\d{6}$/.test(code)) { setFieldError(form, 'code', t('together.codeInvalid')); return; }
        setFieldError(form, 'code', '');
        button.disabled = true;
        try {
          let preview = null;
          try { preview = await api.groups.previewCode(code); } catch { /* fall through */ }
          if (preview && !preview.alreadyMember && preview.virtualMembers?.length) {
            close();
            ctx.navigate(`/app/together/join?group=${encodeURIComponent(preview.groupId)}&code=${encodeURIComponent(code)}`);
            return;
          }
          let result = null;
          let groupError = null;
          try { result = await api.groups.joinWithCode(code); }
          catch (error) { groupError = error; }
          if (result) {
            store.refreshGroups();
            toast(t('together.joinedToast', { name: result.name }));
            close();
            ctx.navigate(`/app/group/${encodeURIComponent(result.groupId)}`);
            return;
          }
          // Unknown group code (or no groups API here): it may be a community code.
          if (groupError.status === 404) {
            const org = await api.orgs.joinWithCode(code);
            store.refreshOrgs();
            toast(t('together.joinedToast', { name: org.name }));
            close();
            ctx.navigate(`/app/community/${encodeURIComponent(org.orgId)}`);
            return;
          }
          throw groupError;
        } catch (error) {
          const message = error?.status === 404 ? t('together.codeUnknown') : error?.userMessage || t('error.generic');
          errorSlot.innerHTML = String(notice('danger', '', message));
          button.disabled = false;
        }
      };
      form.addEventListener('submit', submit);
      button.addEventListener('click', submit);
    },
  });
}

export default {
  title: () => t('together.title'),
  load() {
    // Fresh lists every visit (the cache keeps showing while it refreshes).
    if (store.remote.groups.status !== 'loading') store.refreshGroups();
    if (store.remote.orgs.status !== 'loading') store.refreshOrgs();
    if (store.remote.communities.status !== 'loading') store.refreshCommunityInbox?.();
    details.clear();
  },
  render() {
    const groupsSlot = store.remote.groups;
    const orgsSlot = store.remote.orgs;
    const groupsOff = groupsSlot.status === 'unavailable';
    const groups = groupsSlot.data?.groups || [];
    const orgs = orgsSlot.data?.organizations || [];
    const invitations = [
      ...(groupsSlot.data?.invitations || []).map(item => ({ kind: 'group', id: item.groupId, name: item.name })),
      ...(orgsSlot.data?.invitations || []).map(item => ({ kind: 'community', id: item.orgId, name: item.name })),
    ];
    const message = currentFlash();
    return html`
      ${pageHead({
        title: t('together.title'),
        subtitle: t('together.subtitle'),
        actions: html`<button class="hz-btn hz-btn--secondary" type="button" data-action="join-code">${icon('qr-code')}${t('together.joinCode')}</button>${groupsOff ? '' : html`<a class="hz-btn hz-btn--primary" href="/app/together/new">${icon('plus')}${t('together.start')}</a>`}`,
      })}
      ${kpis(groups, orgs, groupsOff)}
      ${message ? html`<div class="hz-notice hz-notice--${message.kind} hz-pop-in" role="status">${icon(message.kind === 'ok' ? 'circle-check' : 'info')}<span style="flex:1"><strong>${message.text}</strong></span>${message.href ? html`<a class="hz-textbtn" href="${message.href}">${message.linkLabel}</a>` : ''}</div>` : ''}
      ${invitations.map(invitationRow)}
      ${groupsSection(groupsSlot, groupsOff)}
      ${communitiesSection(orgsSlot)}`;
  },
  mount(root, ctx) {
    redraw = () => ctx.rerender();
    const offs = [
      on(root, 'click', '[data-action="join-code"]', () => joinWithCodeDialog(ctx)),
      on(root, 'click', '[data-action="retry-groups"]', () => store.refreshGroups()),
      on(root, 'click', '[data-action="retry-orgs"]', () => store.refreshOrgs()),
      on(root, 'click', '[data-action="accept"]', async (event, button) => {
        const { kind, id, name } = button.dataset;
        button.disabled = true;
        try {
          if (kind === 'group') await api.groups.join(id, '');
          else await api.orgs.join(id, '');
          const href = kind === 'group' ? `/app/group/${encodeURIComponent(id)}` : `/app/community/${encodeURIComponent(id)}`;
          setFlash('ok', t('together.joinedFlash', { name }), href, t('action.open'));
          announce(t('together.joinedFlash', { name }));
          await (kind === 'group' ? store.refreshGroups() : store.refreshOrgs());
        } catch (error) {
          button.disabled = false;
          toast(error?.userMessage || t('error.generic'), { kind: 'danger' });
        }
      }),
      on(root, 'click', '[data-action="decline"]', async (event, button) => {
        const { kind, id, name } = button.dataset;
        button.disabled = true;
        try {
          if (kind === 'group') await api.groups.decline(id);
          else await api.orgs.decline(id);
          setFlash('info', t('together.declinedFlash', { name }));
          announce(t('together.declinedFlash', { name }));
          await (kind === 'group' ? store.refreshGroups() : store.refreshOrgs());
        } catch (error) {
          button.disabled = false;
          toast(error?.userMessage || t('error.generic'), { kind: 'danger' });
        }
      }),
    ];
    return () => { redraw = null; offs.forEach(off => off()); };
  },
  live: true,
};
