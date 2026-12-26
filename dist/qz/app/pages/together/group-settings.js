// Group settings — design: canvas/GroupSettings.dc.html.
// Name, purpose and currency are shown read-only (the groups API cannot change them).
// Admins invite by email, see and copy the invite code (detail.inviteCode is null for
// everyone else) and remove people (the server refuses while someone is not square, and
// we show its reason). Anyone can leave once square. The design's rule switches
// (fewest payments, editing, reminders, agents) and archive/export are left out: groups
// have no such settings.

import { t, register, formatDate } from '../../../shared/i18n.js';
import { html, icon, status, notice, toggle, on, confirmDialog, promptDialog, copyText, setFieldError, toast } from '../../ui.js';
import { api } from '../../api.js';
import { store } from '../../store.js';
import {
  KINDS, loadGroup, refreshGroup, groupProblem, backToGroup, meId, nameIn, sentenceName, personAvatar, isAdmin, myNet, isSettled,
  money, kindLongLabel, currencyName, joinLink, meEmail, isGroupArchived, setLocalGroupArchived,
} from './_together-shared.js';
import strings from './group-settings.i18n.js';

register(strings);

let leaveProblem = '';
let memberProblem = '';
let busy = false;

function about(detail) {
  if (!isAdmin(detail)) {
    const row = (label, value) => html`<div style="display:flex;flex-direction:column;gap:2px;padding:12px 14px;border-radius:var(--radius-md);background:var(--surface-sunken)"><span class="small hz-muted">${label}</span><span class="label" style="overflow-wrap:anywhere">${value}</span></div>`;
    return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-labelledby="gs-about-h">
      <h2 class="heading" id="gs-about-h">${t('groupSettings.about')}</h2>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:12px">
        ${row(t('groupSettings.name'), detail.name)}
        ${row(t('groupSettings.kind'), kindLongLabel(detail.kind))}
        ${row(t('groupSettings.currency'), currencyName(detail.currency))}
      </div>
      <p class="small hz-muted">${icon('lock', { size: 'sm' })} ${t('groupSettings.readOnly')}</p>
    </section>`;
  }
  const archived = isGroupArchived(detail);
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-labelledby="gs-about-h">
    <h2 class="heading" id="gs-about-h">${t('groupSettings.about')}</h2>
    <form id="gs-about-form" novalidate style="display:flex;flex-direction:column;gap:14px">
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:12px">
        <label class="hz-field"><span class="hz-label">${t('groupSettings.name')}</span><input class="hz-input" name="name" maxlength="40" value="${detail.name}" required></label>
        <label class="hz-field"><span class="hz-label">${t('groupSettings.kind')}</span><select class="hz-select" name="kind">${KINDS.map(item => html`<option value="${item.value}" ${item.value === detail.kind ? html`selected` : ''}>${kindLongLabel(item.value)}</option>`)}</select></label>
        <div style="display:flex;flex-direction:column;gap:4px;padding:10px 14px;border-radius:var(--radius-md);background:var(--surface-sunken)"><span class="small hz-muted">${t('groupSettings.currency')}</span><span class="label">${currencyName(detail.currency)}</span><span class="small hz-muted">${t('groupSettings.currencyLocked')}</span></div>
      </div>
      ${toggle('archived', archived, t('groupSettings.archiveLabel'), t('groupSettings.archiveHelp'))}
      <div><button class="hz-btn hz-btn--primary" type="submit">${icon('check')}${t('groupSettings.saveAbout')}</button></div>
    </form>
  </section>`;
}

function inviteCard(detail) {
  const admin = isAdmin(detail);
  const code = detail.inviteCode || '';
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-labelledby="gs-invite-h">
    <h2 class="heading" id="gs-invite-h">${t('groupSettings.inviteTitle')}</h2>
    <form id="gs-virtual-form" novalidate style="display:flex;flex-direction:column;gap:8px">
      <label class="hz-label" for="gs-virtual-name">${t('groupSettings.virtualTitle')}</label>
      <div style="display:flex;gap:8px"><input class="hz-input" id="gs-virtual-name" name="virtualName" type="text" maxlength="30" autocomplete="off" placeholder="${t('groupSettings.virtualPlaceholder')}" style="flex:1;min-width:0"><button class="hz-btn hz-btn--secondary" type="submit">${icon('user-plus')}${t('groupSettings.virtualAdd')}</button></div>
      <span class="hz-hint">${t('groupSettings.virtualHint')}</span>
    </form>
    ${admin ? html`<form id="gs-invite-form" novalidate style="display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--line);padding-top:14px">
      <label class="hz-label" for="gs-invite-email">${t('groupSettings.inviteEmail')}</label>
      <div style="display:flex;gap:8px"><input class="hz-input" id="gs-invite-email" name="email" type="email" inputmode="email" autocomplete="off" placeholder="${t('groupSettings.invitePlaceholder')}" style="flex:1;min-width:0"><button class="hz-btn hz-btn--secondary" type="submit">${icon('mail')}${t('groupSettings.invite')}</button></div>
      <span class="hz-hint">${t('groupSettings.inviteHint')}</span>
    </form>` : html`<p class="small hz-muted" style="border-top:1px solid var(--line);padding-top:12px;margin:0">${t('groupSettings.inviteAdminsOnly')}</p>`}
    ${admin && code ? html`<div style="display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--line);padding-top:14px">
      <span class="hz-label">${t('groupSettings.code')}</span>
      <div class="hz-address"><span style="font:600 22px/30px var(--font-sans);letter-spacing:.18em;font-variant-numeric:tabular-nums">${code.slice(0, 3)} ${code.slice(3)}</span><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="copy-code" data-code="${code}">${icon('copy')}${t('action.copy')}</button></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center"><button class="hz-textbtn" type="button" data-action="copy-link" data-link="${joinLink(detail.id, code)}">${icon('link', { size: 'sm' })}${t('groupSettings.copyLink')}</button><span class="small hz-muted">${t('groupSettings.codeHint')}</span></div>
    </div>` : ''}
  </section>`;
}

function membersCard(detail) {
  const me = meId();
  const admin = isAdmin(detail);
  const members = [...(detail.members || [])].sort((a, b) => (a.status === b.status ? 0 : a.status === 'active' ? -1 : 1));
  return html`<section class="hz-card hz-card--flush" aria-labelledby="gs-members-h">
    <div style="display:flex;justify-content:space-between;align-items:center;padding:18px 22px 6px"><h2 class="heading" id="gs-members-h">${t('groupSettings.members')}</h2><span class="hz-count hz-count--quiet">${members.length}</span></div>
    ${memberProblem ? html`<div style="padding:0 22px 8px">${notice('danger', '', memberProblem)}</div>` : ''}
    ${members.map(member => {
      const net = Number(detail.net?.[member.userId]) || 0;
      const pending = member.status === 'pending';
      const virtual = Boolean(member.isVirtual);
      const writtenName = pending ? member.email : sentenceName(detail, member.userId);
      const title = pending ? member.email : (member.userId === me ? `${writtenName}（${t('together.you')}）` : nameIn(detail, member.userId));
      const balance = pending ? t('groupSettings.waiting') : isSettled(net) ? t('groupSettings.square') : net > 0 ? t('groupSettings.isOwed', { amount: money(net, detail.currency) }) : t('groupSettings.owes', { amount: money(-net, detail.currency) });
      const since = member.joinedAt ? t('groupSettings.since', { date: formatDate(member.joinedAt.slice(0, 10), 'medium') }) : '';
      const canRemove = admin && member.userId !== me;
      const canRename = !pending && (virtual || member.userId === me || admin);
      const canClaim = !pending && virtual;
      const canTransferAdmin = admin && !pending && !virtual && member.userId !== me && member.role !== 'admin';
      return html`<div class="hz-li" style="flex-wrap:wrap">
        ${personAvatar(detail, member.userId)}
        <span class="hz-li__main" style="min-width:160px"><span class="hz-li__title" style="overflow-wrap:anywhere">${title}</span><span class="hz-li__sub">${[pending ? '' : (virtual ? t('groupSettings.virtualSub') : member.email), balance, since].filter(Boolean).join(' · ')}</span></span>
        <span style="display:flex;gap:6px;align-items:center;margin-left:auto;flex-wrap:wrap">
          ${pending ? status('pending', t('groupSettings.invited')) : virtual ? status('info', t('together.virtual'), 'user') : status('neutral', member.role === 'admin' ? t('groupSettings.admin') : t('groupSettings.member'), member.role === 'admin' ? 'shield-check' : 'user')}
          ${canRename ? html`<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-action="rename-member" data-id="${member.userId}" data-current="${member.displayName || writtenName}">${icon('pencil', { size: 'sm' })}${t('groupSettings.rename')}</button>` : ''}
          ${canClaim ? html`<button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="claim-member" data-id="${member.userId}" data-name="${writtenName}">${t('groupSettings.claim')}</button>` : ''}
          ${canTransferAdmin ? html`<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-action="transfer-admin" data-id="${member.userId}" data-name="${writtenName}">${icon('crown', { size: 'sm' })}${t('groupSettings.transferAdmin')}</button>` : ''}
          ${canRemove ? html`<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-action="remove" data-id="${member.userId}" data-name="${writtenName}" data-pending="${pending ? '1' : ''}">${pending ? t('groupSettings.cancelInvite') : t('action.remove')}</button>` : ''}
        </span>
      </div>`;
    })}
  </section>`;
}

function leaveCard(detail) {
  const net = myNet(detail);
  const hint = isSettled(net) ? t('groupSettings.leaveSquare') : net > 0 ? t('groupSettings.leaveOwed', { amount: money(net, detail.currency) }) : t('groupSettings.leaveOwe', { amount: money(-net, detail.currency) });
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:14px;border-color:var(--danger-soft)" aria-labelledby="gs-leave-h">
    <h2 class="heading" id="gs-leave-h">${t('groupSettings.leaveTitle')}</h2>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap"><span style="display:flex;flex-direction:column;gap:4px;max-width:520px"><span class="small">${t('groupSettings.leaveRule')}</span><span class="small hz-muted">${hint}</span></span><button class="hz-btn hz-btn--danger" type="button" data-action="leave">${icon('log-out')}${t('groupSettings.leave')}</button></div>
    <div aria-live="polite">${leaveProblem ? notice('danger', t('groupSettings.leaveRefused'), leaveProblem) : ''}</div>
    ${isSettled(net) ? '' : html`<a class="hz-textbtn" style="align-self:flex-start" href="/app/group/${encodeURIComponent(detail.id)}/settle">${t('groupSettings.goSettle')}${icon('chevron-right', { size: 'sm' })}</a>`}
  </section>`;
}

function page(detail) {
  // The design: one centred column, members right after "About the group".
  return html`<div style="max-width:800px;width:100%;margin:0 auto;display:flex;flex-direction:column;gap:22px">
    ${backToGroup(detail)}
    <div class="hz-pagehead"><div class="hz-pagehead__text"><h1 class="headline" id="qz-page-title" tabindex="-1">${t('groupSettings.title')}</h1><span class="hz-muted">${isAdmin(detail) ? t('groupSettings.subtitleAdmin') : t('groupSettings.subtitleMember')}</span></div></div>
    ${about(detail)}
    ${membersCard(detail)}
    ${inviteCard(detail)}
    ${leaveCard(detail)}</div>`;
}

export default {
  title: (ctx, state) => (state?.detail ? t('groupSettings.titleNamed', { name: state.detail.name }) : t('groupSettings.title')),
  load: ctx => { leaveProblem = ''; memberProblem = ''; busy = false; return loadGroup(ctx.params.id); },
  render(ctx, state) {
    if (!state?.detail) return html`<a class="hz-back" href="/app/together">${icon('arrow-left')}${t('groupSettings.back')}</a><h1 class="hz-visually-hidden" id="qz-page-title" tabindex="-1">${t('groupSettings.title')}</h1>${groupProblem(state?.error)}`;
    return page(state.detail);
  },
  mount(root, ctx, state) {
    const offs = [
      on(root, 'click', '[data-action="retry-group"]', async () => { await refreshGroup(state); ctx.rerender(); }),
      on(root, 'click', '[data-action="copy-code"]', (event, button) => copyText(button.dataset.code)),
      on(root, 'click', '[data-action="copy-link"]', (event, button) => copyText(button.dataset.link)),
      on(root, 'submit', '#gs-about-form', async event => {
        event.preventDefault();
        if (busy) return;
        const form = event.target;
        const name = form.elements.name.value.trim();
        const kind = form.elements.kind.value;
        const archived = Boolean(form.elements.archived?.checked);
        if (!name || name.length > 40) { setFieldError(form, 'name', t('server.groupNameLength')); form.elements.name.focus(); return; }
        setFieldError(form, 'name', '');
        busy = true;
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
          await api.groups.updateSettings(state.detail.id, { name, kind, archived });
          setLocalGroupArchived(state.detail.id, archived);
          toast(t('groupSettings.aboutSaved'));
          busy = false;
          await refreshGroup(state);
          ctx.rerender();
        } catch (error) {
          busy = false;
          button.disabled = false;
          toast(error?.userMessage || t('error.generic'), { kind: 'danger' });
        }
      }),
      on(root, 'submit', '#gs-virtual-form', async event => {
        event.preventDefault();
        if (busy) return;
        const form = event.target;
        const nick = form.elements.virtualName.value.trim();
        if (!nick || nick.length > 30) { setFieldError(form, 'virtualName', t('server.memberNickLength')); form.elements.virtualName.focus(); return; }
        setFieldError(form, 'virtualName', '');
        busy = true;
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
          await api.groups.addVirtualMember(state.detail.id, nick);
          toast(t('groupSettings.virtualAdded', { name: nick }));
          busy = false;
          await refreshGroup(state);
          ctx.rerender();
          root.querySelector('#gs-virtual-name')?.focus();
        } catch (error) {
          busy = false;
          button.disabled = false;
          setFieldError(form, 'virtualName', error?.userMessage || t('error.generic'));
          form.elements.virtualName.focus();
        }
      }),
      on(root, 'submit', '#gs-invite-form', async event => {
        event.preventDefault();
        const form = event.target;
        const email = form.elements.email.value.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setFieldError(form, 'email', t('groupSettings.emailInvalid')); form.elements.email.focus(); return; }
        if (email === meEmail()) { setFieldError(form, 'email', t('groupSettings.emailSelf')); form.elements.email.focus(); return; }
        if (busy) return;
        busy = true;
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
          await api.groups.invite(state.detail.id, email);
          toast(t('groupSettings.inviteSent', { email }));
          busy = false;
          await refreshGroup(state);
          ctx.rerender();
          root.querySelector('#gs-invite-email')?.focus();
        } catch (error) {
          busy = false;
          button.disabled = false;
          setFieldError(form, 'email', error?.userMessage || t('error.generic'));
          form.elements.email.focus();
        }
      }),
      on(root, 'click', '[data-action="rename-member"]', async (event, button) => {
        const { id, current } = button.dataset;
        const next = await promptDialog({
          title: t('groupSettings.renameTitle'),
          label: t('groupSettings.renameLabel'),
          value: current || '',
          help: t('groupSettings.renameHelp'),
          validate: text => (!text || text.length > 30 ? t('server.memberNickLength') : ''),
        });
        if (!next) return;
        try {
          await api.groups.updateMemberName(state.detail.id, id, next);
          if (id === meId()) {
            store.commit(ledger => {
              ledger.qz = ledger.qz || {};
              ledger.qz.profile = ledger.qz.profile || {};
              ledger.qz.profile.displayName = next;
            }).catch(() => {});
          }
          toast(t('groupSettings.renamed'));
          await refreshGroup(state);
          ctx.rerender();
        } catch (error) {
          toast(error?.userMessage || t('error.generic'), { kind: 'danger' });
        }
      }),
      on(root, 'click', '[data-action="claim-member"]', async (event, button) => {
        const { id, name } = button.dataset;
        const yes = await confirmDialog({
          title: t('groupSettings.claimTitle', { name }),
          body: t('groupSettings.claimBody', { name }),
          confirmLabel: t('groupSettings.claim'),
        });
        if (!yes) return;
        try {
          await api.groups.claimMember(state.detail.id, id);
          memberProblem = '';
          toast(t('groupSettings.claimed', { name }));
          await refreshGroup(state);
          ctx.rerender();
        } catch (error) {
          memberProblem = error?.userMessage || t('error.generic');
          ctx.rerender();
        }
      }),
      on(root, 'click', '[data-action="transfer-admin"]', async (event, button) => {
        const { id, name } = button.dataset;
        const yes = await confirmDialog({
          title: t('groupSettings.transferTitle', { name }),
          body: t('groupSettings.transferBody', { name }),
          confirmLabel: t('groupSettings.transferAdmin'),
        });
        if (!yes) return;
        try {
          await api.groups.transferAdmin(state.detail.id, id);
          memberProblem = '';
          toast(t('groupSettings.transferred', { name }));
          await refreshGroup(state);
          ctx.rerender();
        } catch (error) {
          memberProblem = error?.userMessage || t('error.generic');
          ctx.rerender();
        }
      }),
      on(root, 'click', '[data-action="remove"]', async (event, button) => {
        const { id, name, pending } = button.dataset;
        const yes = await confirmDialog({
          title: pending ? t('groupSettings.cancelTitle', { name }) : t('groupSettings.removeTitle', { name }),
          body: pending ? t('groupSettings.cancelBody') : t('groupSettings.removeBody', { name }),
          confirmLabel: pending ? t('groupSettings.cancelInvite') : t('action.remove'),
          danger: true,
        });
        if (!yes) return;
        try {
          await api.groups.removeMember(state.detail.id, id);
          memberProblem = '';
          toast(pending ? t('groupSettings.cancelled', { name }) : t('groupSettings.removed', { name }));
        } catch (error) {
          memberProblem = t('groupSettings.removeRefused', { name, reason: error?.userMessage || t('error.generic') });
        }
        await refreshGroup(state);
        ctx.rerender();
      }),
      on(root, 'click', '[data-action="leave"]', async () => {
        const detail = state.detail;
        const yes = await confirmDialog({ title: t('groupSettings.leaveConfirmTitle', { name: detail.name }), body: t('groupSettings.leaveConfirmBody'), confirmLabel: t('groupSettings.leave'), danger: true });
        if (!yes) return;
        try {
          await api.groups.leave(detail.id);
          leaveProblem = '';
          store.refreshGroups();
          toast(t('groupSettings.left', { name: detail.name }));
          ctx.navigate('/app/together', { replace: true });
        } catch (error) {
          leaveProblem = error?.userMessage || t('error.generic');
          await refreshGroup(state);
          ctx.rerender();
          root.querySelector('[data-action="leave"]')?.focus();
        }
      }),
    ];
    return () => offs.forEach(off => off());
  },
  live: false,
};
