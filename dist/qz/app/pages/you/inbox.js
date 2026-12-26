// Inbox — design: canvas/Inbox.dc.html. The items are deriveInbox() (inbox-items.js),
// the single list shared with the sidebar badge and Home › Needs you. Read and
// dismissed state lives in qz.inbox (this slice's section), keyed by item id.

import { t, register, formatDateTime } from '../../../shared/i18n.js';
import { FEATURES } from '../../../shared/features.js';
import { html, icon, avatar, pageHead, emptyState, on, toast } from '../../ui.js';
import { store, commitErrorMessage } from '../../store.js';
import { deriveInbox, isRead } from '../../inbox-items.js';
import { agentName } from '../../money.js';
import { loadYouCss } from './_you-shared.js';
import strings from './inbox.i18n.js';

register(strings);

let filter = 'all';
let saving = false;

const FILTERS = ['all', ...(FEATURES.agent ? ['agent'] : []), 'people', 'club', 'coffer'];
const filterLabel = key => ({ all: t('action.all'), coffer: t('brand.name'), agent: agentName(), people: t('inbox.filterPeople'), club: t('inbox.filterClubs') }[key]);

/** Keep the read/dismissed maps bounded: drop keys for items that no longer exist. */
function prune(map, liveIds) {
  const entries = Object.entries(map || {});
  if (entries.length <= 400) return { ...map };
  return Object.fromEntries(entries.filter(([id]) => liveIds.has(id)).slice(-400));
}

async function markRead(ids, ctx) {
  if (saving || !ids.length) return;
  saving = true;
  ctx.rerender();
  const live = new Set(deriveInbox({ includeDismissed: true }).map(item => item.id));
  const result = await store.commit(draft => {
    const read = prune(draft.qz.inbox.read, live);
    for (const id of ids) read[id] = true;
    draft.qz.inbox.read = read;
  });
  saving = false;
  if (!result.ok) { toast(commitErrorMessage(result.error), { kind: 'warn' }); ctx.rerender(); return; }
  toast(t('inbox.markedRead'));
}

async function setDismissed(id, value, ctx) {
  if (saving) return;
  saving = true;
  ctx.rerender();
  const live = new Set(deriveInbox({ includeDismissed: true }).map(item => item.id));
  const result = await store.commit(draft => {
    const dismissed = prune(draft.qz.inbox.dismissed, live);
    if (value) dismissed[id] = true; else delete dismissed[id];
    draft.qz.inbox.dismissed = dismissed;
  });
  saving = false;
  if (!result.ok) { toast(commitErrorMessage(result.error), { kind: 'warn' }); ctx.rerender(); return; }
  if (value) toast(t('inbox.dismissed'), { actionLabel: t('action.undo'), onAction: () => setDismissed(id, false, ctx) });
  else toast(t('inbox.restored'));
}

/** The leading mark, as on the board: the agent's avatar, a person's or community's
 *  initials when the item comes from someone, else the item's category icon. */
function lead(item) {
  const qz = store.qz;
  if (item.kind === 'agent') return html`<span class="hz-avatar hz-avatar--agent">${icon('compass')}</span>`;
  if (item.kind === 'share') {
    const request = (qz.privacy.requests || []).find(entry => `share:${entry.id}` === item.id);
    const name = request?.from || request?.fromEmail;
    if (name) return avatar(name, { id: request.fromEmail || name });
  }
  if (item.kind === 'family') {
    const junior = (qz.family.juniors || []).find(entry => item.id.startsWith(`family:${entry.id}:`));
    if (junior?.name) return avatar(junior.name, { id: junior.id });
  }
  if (item.kind === 'community') {
    const source = (store.remote.communities.data?.items || []).find(entry => item.id.startsWith(`community:${entry.communityId}:`));
    if (source?.communityName) return avatar(source.communityName, { id: source.communityId });
  }
  return html`<span class="hz-cat hz-cat--sm ${item.cat || ''}">${icon(item.icon || 'bell')}</span>`;
}

const BUTTON = { agent: 'hz-btn--agent', invite: 'hz-btn--secondary' };

function row(item) {
  const unread = !isRead(item.id);
  return html`<div class="hz-li" style="align-items:flex-start;flex-wrap:wrap;cursor:default" data-item="${item.id}">
    ${lead(item)}
    <span class="hz-li__main" style="min-width:min(220px,100%)">
      <span class="hz-li__title">${unread ? html`<span class="ys-unread" role="img" aria-label="${t('inbox.unread')}"></span>` : ''}${item.title}</span>
      ${item.sub ? html`<span class="hz-li__sub">${item.sub}</span>` : ''}
      ${item.at ? html`<span class="small hz-muted">${formatDateTime(item.at)}</span>` : ''}
    </span>
    <span style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-left:auto">
      <a class="hz-btn ${BUTTON[item.kind] || 'hz-btn--primary'} hz-btn--sm" href="${item.href}">${item.cta || t('action.open')}</a>
      <button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-action="dismiss" data-id="${item.id}" aria-label="${t('inbox.dismissLabel', { title: item.title })}" ${saving ? 'disabled' : ''}>${t('inbox.dismiss')}</button>
    </span>
  </div>`;
}

export default {
  title: () => t('inbox.title'),
  load() {
    loadYouCss();
    store.ensureRemote();
  },
  render() {
    const all = deriveInbox();
    const unreadIds = all.filter(item => !isRead(item.id)).map(item => item.id);
    const shown = filter === 'all' ? all : all.filter(item => item.filter === filter);
    const counts = Object.fromEntries(FILTERS.map(key => [key, key === 'all' ? all.length : all.filter(item => item.filter === key).length]));
    const remote = store.remote;
    const stillLoading = ['loading', 'idle'].includes(remote.groups.status) || ['loading', 'idle'].includes(remote.orgs.status);
    const dismissedCount = deriveInbox({ includeDismissed: true }).length - all.length;
    const lead = all.length ? t('inbox.lead', { count: all.length }) : t('inbox.caughtUp');

    let body;
    if (!all.length) {
      body = stillLoading ? html`<div class="hz-card hz-card--flush" style="padding:8px 20px">${html`<span class="hz-skel" style="height:52px;width:100%;display:block;margin:10px 0"></span>`}</div>`
        : html`<div class="hz-empty hz-pop-in"><span class="hz-cat hz-cat--lg hz-cat--in">${icon('check-check')}</span><span class="hz-empty__title">${t('inbox.emptyTitle')}</span><span class="hz-empty__text">${t('inbox.emptyText')}</span></div>`;
    } else if (!shown.length) {
      body = emptyState({ title: t('inbox.filterEmptyTitle'), text: t('inbox.filterEmptyText'), iconName: 'filter' });
    } else {
      body = html`<section style="display:flex;flex-direction:column;gap:10px" aria-labelledby="ys-needs-h">
        <h2 class="title-sm" id="ys-needs-h">${t('inbox.needsTitle')}</h2>
        <div class="hz-card hz-card--flush" style="overflow:hidden">${shown.map(row)}</div>
      </section>`;
    }

    const problems = ['groups', 'orgs'].filter(name => remote[name].status === 'error');
    return html`<div style="display:flex;flex-direction:column;gap:20px">
      ${pageHead({
        title: t('inbox.title'),
        subtitle: lead,
        actions: html`<button class="hz-btn hz-btn--ghost" type="button" data-action="read-all" ${unreadIds.length && !saving ? '' : 'disabled'}>${icon('check-check')}${t('inbox.markAll')}</button><a class="hz-btn hz-btn--ghost hz-btn--icon" href="/app/settings/notifications" aria-label="${t('inbox.settings')}" title="${t('inbox.settings')}">${icon('settings')}</a>`,
      })}
      <div class="ys-chips" role="radiogroup" aria-label="${t('inbox.show')}">${FILTERS.map(key => html`<button class="hz-chip${filter === key ? ' is-active' : ''}" type="button" role="radio" aria-checked="${filter === key ? 'true' : 'false'}" tabindex="${filter === key ? '0' : '-1'}" data-action="filter" data-filter="${key}">${filterLabel(key)}${counts[key] ? html`<span class="hz-chip__count">${counts[key]}</span>` : ''}</button>`)}</div>
      ${problems.length ? html`<div class="hz-notice hz-notice--warn">${icon('triangle-alert')}<span style="flex:1">${t('inbox.partial')}</span><button class="hz-textbtn" type="button" data-action="retry-remote">${t('action.retry')}</button></div>` : ''}
      ${body}
      ${dismissedCount ? html`<p class="small hz-muted">${t('inbox.dismissedCount', { count: dismissedCount })} <button class="hz-textbtn" type="button" data-action="restore-all" ${saving ? 'disabled' : ''}>${t('inbox.restoreAll')}</button></p>` : ''}
    </div>`;
  },
  mount(root, ctx) {
    loadYouCss();
    root.classList.add('hz-page--narrow');
    const offs = [
      on(root, 'click', '[data-action="filter"]', (event, button) => { filter = button.dataset.filter; ctx.rerender(); root.querySelector(`[data-filter="${filter}"]`)?.focus(); }),
      on(root, 'keydown', '[data-action="filter"]', (event, button) => {
        if (!['ArrowRight', 'ArrowLeft'].includes(event.key)) return;
        event.preventDefault();
        const index = (FILTERS.indexOf(button.dataset.filter) + (event.key === 'ArrowRight' ? 1 : FILTERS.length - 1)) % FILTERS.length;
        filter = FILTERS[index];
        ctx.rerender();
        root.querySelector(`[data-filter="${filter}"]`)?.focus();
      }),
      on(root, 'click', '[data-action="read-all"]', () => markRead(deriveInbox().filter(item => !isRead(item.id)).map(item => item.id), ctx)),
      on(root, 'click', '[data-action="dismiss"]', (event, button) => setDismissed(button.dataset.id, true, ctx)),
      on(root, 'click', '[data-action="restore-all"]', async () => {
        if (saving) return;
        saving = true;
        ctx.rerender();
        const result = await store.commit(draft => { draft.qz.inbox.dismissed = {}; });
        saving = false;
        if (!result.ok) { toast(commitErrorMessage(result.error), { kind: 'warn' }); ctx.rerender(); return; }
        toast(t('inbox.restored'));
      }),
      on(root, 'click', '[data-action="retry-remote"]', () => { store.refreshGroups(); store.refreshOrgs(); store.refreshCommunityInbox(); }),
    ];
    return () => { root.classList.remove('hz-page--narrow'); offs.forEach(off => off()); };
  },
};
