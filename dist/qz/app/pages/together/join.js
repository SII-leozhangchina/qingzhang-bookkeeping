// Join an invitation — design: canvas/JoinInvite.dc.html (bare layout).
// Links: /app/together/join?group=<id>&code=123456 · ?code=123456 · ?community=<id>[&code=…]
// Shows what you are joining (the name when we can know it: an email invitation, or a
// group you are already in), then Join / Not now. The server has no "preview by code",
// so a code-only link names the group after joining. "Not now" leaves an email
// invitation waiting in Together; nothing is declined.

import { t, register } from '../../../shared/i18n.js';
import { html, icon, mark, avatar, notice, on, announce } from '../../ui.js';
import { api } from '../../api.js';
import { store } from '../../store.js';
import { isUnavailable } from './_together-shared.js';
import strings from './join.i18n.js';

register(strings);

let busy = false;

async function inspect(ctx) {
  const query = ctx.query;
  const state = {
    kind: query.get('community') ? 'community' : 'group',
    groupId: query.get('group') || '',
    communityId: query.get('community') || '',
    code: String(query.get('code') || '').replace(/\D/g, ''),
    name: '',
    virtualMembers: [],
    claimUserId: '',
    claimedName: '',
    phase: 'open',       // open | member | joined | invalid | unavailable
    targetId: '',
    error: '',
  };
  const hasCode = /^\d{6}$/.test(state.code);
  if (!state.groupId && !state.communityId && !hasCode) { state.phase = 'invalid'; return state; }
  if (state.code && !hasCode) { state.phase = 'invalid'; return state; }
  try {
    if (state.kind === 'group') {
      if (state.groupId) {
        const data = await api.groups.list();
        const mine = (data.groups || []).find(group => group.id === state.groupId);
        const invitation = (data.invitations || []).find(item => item.groupId === state.groupId);
        if (mine) { state.phase = 'member'; state.name = mine.name; state.targetId = mine.id; }
        else if (invitation) state.name = invitation.name;
        else if (!hasCode) state.phase = 'invalid';
      }
      if (state.phase === 'open' && hasCode) {
        try {
          const preview = await api.groups.previewCode(state.code);
          if (preview.alreadyMember) {
            state.phase = 'member';
            state.name = preview.name;
            state.targetId = preview.groupId;
          } else {
            state.groupId = state.groupId || preview.groupId;
            state.name = preview.name || state.name;
            state.virtualMembers = preview.virtualMembers || [];
          }
        } catch { /* code may belong to a community; join() will try orgs next */ }
      }
    } else if (state.kind === 'community') {
      const data = await api.orgs.list();
      const mine = (data.organizations || []).find(org => org.id === state.communityId);
      const invitation = (data.invitations || []).find(item => item.orgId === state.communityId);
      if (mine) { state.phase = 'member'; state.name = mine.name; state.targetId = mine.id; }
      else if (invitation) state.name = invitation.name;
      else if (!hasCode) state.phase = 'invalid';
    }
  } catch (error) {
    if (isUnavailable(error) && state.groupId) state.phase = 'unavailable';
  }
  return state;
}

const targetHref = state => (state.kind === 'group' ? `/app/group/${encodeURIComponent(state.targetId)}` : `/app/community/${encodeURIComponent(state.targetId)}`);

function title(state) {
  if (state.phase === 'joined') return t('joinInvite.joinedTitle');
  if (state.phase === 'member') return t('joinInvite.memberTitle', { name: state.name });
  if (state.phase === 'invalid') return t('joinInvite.invalidTitle');
  if (state.phase === 'unavailable') return t('joinInvite.unavailableTitle');
  if (state.name) return state.kind === 'group' ? t('joinInvite.titleGroup', { name: state.name }) : t('joinInvite.titleCommunity', { name: state.name });
  return state.kind === 'group' ? t('joinInvite.titleGroupCode') : t('joinInvite.titleCommunityCode');
}

function claimPicker(state) {
  if (state.kind !== 'group' || !state.virtualMembers?.length) return '';
  return html`<fieldset class="hz-field" style="gap:8px;border:0;padding:0;margin:0">
    <legend class="hz-label" style="padding:0;margin-bottom:6px">${t('joinInvite.claimLabel')}</legend>
    <div style="display:flex;flex-direction:column;gap:8px">
      <label class="hz-choice hz-choice--compact${!state.claimUserId ? ' is-selected' : ''}" style="padding:10px 14px;align-items:center;gap:10px">
        <input type="radio" name="claimUserId" value="" ${!state.claimUserId ? html`checked` : ''}>
        <span class="label">${t('joinInvite.claimNew')}</span>
      </label>
      ${state.virtualMembers.map(vm => html`<label class="hz-choice hz-choice--compact${state.claimUserId === vm.userId ? ' is-selected' : ''}" style="padding:10px 14px;align-items:center;gap:10px">
        <input type="radio" name="claimUserId" value="${vm.userId}" ${state.claimUserId === vm.userId ? html`checked` : ''}>
        ${avatar(vm.displayName, { id: vm.userId, size: 'xs' })}
        <span class="label">${t('joinInvite.claimSpot', { name: vm.displayName })}</span>
      </label>`)}
    </div>
  </fieldset>`;
}

function body(state) {
  const heading = html`<h1 class="headline" id="qz-page-title" tabindex="-1" style="font-size:30px;line-height:36px;overflow-wrap:anywhere">${title(state)}</h1>`;
  if (state.phase === 'joined') {
    const text = state.kind === 'group'
      ? (state.claimedName ? t('joinInvite.claimedGroup', { name: state.name, claimed: state.claimedName }) : t('joinInvite.joinedGroup', { name: state.name }))
      : t('joinInvite.joinedCommunity', { name: state.name });
    return html`<div class="hz-pop-in" style="display:flex;flex-direction:column;align-items:center;gap:14px;text-align:center"><span class="hz-cat hz-cat--lg hz-cat--in">${icon('circle-check')}</span>${heading}<p class="hz-muted">${text}</p><a class="hz-btn hz-btn--primary hz-btn--lg" href="${targetHref(state)}">${state.kind === 'group' ? t('joinInvite.openGroup') : t('joinInvite.openCommunity')}</a></div>`;
  }
  if (state.phase === 'member') {
    return html`<div style="display:flex;flex-direction:column;align-items:center;gap:14px;text-align:center"><span class="hz-cat hz-cat--lg hz-cat--tide">${icon('users')}</span>${heading}<p class="hz-muted">${t('joinInvite.memberText')}</p><a class="hz-btn hz-btn--primary hz-btn--lg" href="${targetHref(state)}">${state.kind === 'group' ? t('joinInvite.openGroup') : t('joinInvite.openCommunity')}</a></div>`;
  }
  if (state.phase === 'invalid' || state.phase === 'unavailable') {
    return html`<div style="display:flex;flex-direction:column;align-items:center;gap:14px;text-align:center"><span class="hz-cat hz-cat--lg">${icon(state.phase === 'invalid' ? 'link' : 'info')}</span>${heading}<p class="hz-muted">${state.phase === 'invalid' ? t('joinInvite.invalidText') : t('joinInvite.unavailableText')}</p><a class="hz-btn hz-btn--primary hz-btn--lg" href="/app/together">${t('joinInvite.toTogether')}</a></div>`;
  }
  const label = state.name || state.code;
  return html`
    <div style="display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center">
      ${state.name ? avatar(state.name, { id: state.groupId || state.communityId, size: 'lg' }) : html`<span class="hz-cat hz-cat--lg ${state.kind === 'group' ? 'hz-cat--tide' : 'hz-cat--community'}">${icon(state.kind === 'group' ? 'users' : 'heart-handshake')}</span>`}
      ${heading}
      <p class="hz-muted">${state.code ? t('joinInvite.withCode', { code: state.code }) : t('joinInvite.byEmail')}</p>
    </div>
    ${claimPicker(state)}
    <div class="hz-consent__cols">
      <div class="hz-consent__col hz-consent__col--share"><span class="label">${state.kind === 'group' ? t('joinInvite.groupSees') : t('joinInvite.communitySees')}</span><span class="hz-consent__item">${icon('check')}${t('joinInvite.seesName')}</span><span class="hz-consent__item">${icon('check')}${state.kind === 'group' ? t('joinInvite.seesExpenses') : t('joinInvite.seesShared')}</span></div>
      <div class="hz-consent__col hz-consent__col--keep"><span class="label">${t('joinInvite.private')}</span><span class="hz-consent__item">${icon('lock')}${t('joinInvite.privateBooks')}</span><span class="hz-consent__item">${icon('lock')}${t('joinInvite.privateOther')}</span></div>
    </div>
    <div data-slot="error" aria-live="polite">${state.error ? notice('danger', '', state.error) : ''}</div>
    <div style="display:flex;flex-direction:column;gap:10px"><button class="hz-btn hz-btn--primary hz-btn--lg hz-btn--block" type="button" data-action="join">${state.name ? t('joinInvite.joinNamed', { name: label }) : t('joinInvite.join')}</button><a class="hz-btn hz-btn--ghost hz-btn--block" href="/app/together">${t('joinInvite.notNow')}</a></div>
    <p class="small hz-muted" style="text-align:center">${state.code ? t('joinInvite.notNowCode') : t('joinInvite.notNowEmail')}</p>`;
}

async function join(state) {
  if (state.kind === 'community') {
    const result = await api.orgs.join(state.communityId, state.code);
    state.targetId = state.communityId;
    state.name = result?.joined || state.name;
    store.refreshOrgs();
    return;
  }
  if (state.groupId) {
    const result = await api.groups.join(state.groupId, state.code, state.claimUserId);
    state.targetId = state.groupId;
    state.name = result?.joined || state.name;
    state.claimedName = result?.claimed || '';
    store.refreshGroups();
    return;
  }
  // Code only: a group code, or else a community code.
  try {
    const result = await api.groups.joinWithCode(state.code, state.claimUserId);
    state.targetId = result.groupId;
    state.name = result.name;
    state.claimedName = result?.claimed || '';
    store.refreshGroups();
  } catch (error) {
    if (error?.status !== 404) throw error;
    const result = await api.orgs.joinWithCode(state.code);
    state.kind = 'community';
    state.targetId = result.orgId;
    state.name = result.name;
    store.refreshOrgs();
  }
}

export default {
  title: (ctx, state) => (state ? title(state) : t('joinInvite.pageTitle')),
  load: ctx => { busy = false; return inspect(ctx); },
  render(ctx, state) {
    const dark = document.documentElement.dataset.theme === 'dark';
    return html`<div style="position:relative;isolation:isolate;min-height:100vh;font-family:var(--font-sans);color:var(--ink);display:flex;flex-direction:column;align-items:center;padding:28px 16px 48px;overflow:hidden">
      <img src="${dark ? '/hz/assets/horizon-dusk.jpg' : '/hz/assets/horizon-day.jpg'}" alt="" style="position:absolute;left:0;right:0;bottom:0;width:100%;height:62%;object-fit:cover;object-position:30% 100%;z-index:-1">
      <div style="position:absolute;inset:0;z-index:-1;background:linear-gradient(180deg,var(--ground) 38%,color-mix(in srgb,var(--ground) 40%,transparent) 70%,transparent)"></div>
      <a href="/app/home" style="display:flex;align-items:center;gap:10px;color:var(--ink);text-decoration:none;margin-bottom:40px" aria-label="${t('brand.home')}">${mark({ size: 28 })}<span class="hz-wordmark" style="font-size:22px">${t('brand.name')}</span></a>
      <main class="hz-card" style="width:100%;max-width:560px;padding:clamp(20px,5vw,32px);display:flex;flex-direction:column;gap:20px;box-shadow:var(--shadow-float)">${body(state)}</main>
    </div>`;
  },
  mount(root, ctx, state) {
    const offs = [
      on(root, 'change', 'input[name="claimUserId"]', (event, input) => {
        state.claimUserId = input.value;
        root.querySelectorAll('input[name="claimUserId"]').forEach(radio => radio.closest('.hz-choice')?.classList.toggle('is-selected', radio.checked));
      }),
      on(root, 'click', '[data-action="join"]', async (event, button) => {
        if (busy) return;
        busy = true;
        button.disabled = true;
        button.textContent = t('joinInvite.joining');
        try {
          await join(state);
          state.phase = 'joined';
          state.error = '';
          busy = false;
          ctx.rerender();
          announce(title(state));
          root.querySelector('#qz-page-title')?.focus();
        } catch (error) {
          busy = false;
          state.error = error?.status === 404 && !state.groupId && !state.communityId ? t('joinInvite.codeUnknown') : isUnavailable(error) ? t('joinInvite.unavailableText') : error?.userMessage || t('error.generic');
          ctx.rerender();
          root.querySelector('[data-action="join"]')?.focus();
        }
      }),
    ];
    return () => offs.forEach(off => off());
  },
  live: false,
};
