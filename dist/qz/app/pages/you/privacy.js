// Privacy — design: canvas/Privacy.dc.html (+ M-Privacy). What others can see, in plain
// words: accounts shared with communities (server: /api/organizations sharings, same
// semantics as the classic editor), groups, live links, waiting requests, defaults and
// the privacy log. qz.privacy is this slice's section.

import { amountsHidden } from '../../../shared/prefs.js';
import { t, HIDDEN_AMOUNT, register, formatDate, formatDateTime, formatMoney } from '../../../shared/i18n.js';
import { FEATURES } from '../../../shared/features.js';
import { html, icon, avatar, pageHead, notice, skeleton, toggle, on, toast, openDialog, confirmDialog, status } from '../../ui.js';
import { store, commitErrorMessage } from '../../store.js';
import { api } from '../../api.js';
import { newId } from '../../model.js';
import { today, transactions, inRange, monthRange, previousMonth, totals, spendByCategory, categoryLabel, homeCurrency, agentName, L } from '../../money.js';
import { loadYouCss, loadCommunities, mySharings, sharingSentences, openSharingDialog, logSharing, addLog, logText, logIcon, pushBounded, nowIso } from './_you-shared.js';
import strings from './privacy.i18n.js';

register(strings);

let busy = false;
let showAllLog = false;
let viewer = '';

const visibleTitle = link => link.kind === 'pay' && amountsHidden() ? HIDDEN_AMOUNT : link.title;
const money = value => formatMoney(value, homeCurrency());
const linkLive = link => !link.revoked && (!link.expiresAt || String(link.expiresAt).slice(0, 10) >= today());
const requestEnd = request => (request.decidedAt && request.days ? L().dayOffset(String(request.decidedAt).slice(0, 10), Number(request.days)) : '');
const activeApproved = request => request.status === 'approved' && requestEnd(request) >= today();

// ---------------------------------------------------------------- sections

function communitiesCard(data) {
  const canCreate = store.remote.communities.status !== 'unavailable' && data?.status !== 'unavailable';
  let body;
  if (!data) body = skeleton(2);
  else if (data.status === 'unavailable') body = html`<p class="small hz-muted">${t('privacy.orgsUnavailable')}</p>`;
  else if (data.status === 'error') body = html`<p class="small hz-muted">${data.error?.userMessage || t('state.errorBody')} <button class="hz-textbtn" type="button" data-action="reload">${t('action.retry')}</button></p>`;
  else if (!data.communities.length) body = html`<p class="small hz-muted">${t('privacy.orgsNone')}${canCreate ? html` <a class="hz-textbtn" href="/app/community/new">${t('privacy.orgsStart')}</a>` : ''}</p>`;
  else {
    body = data.communities.map(({ org, detail, error }) => {
      const mine = mySharings(detail);
      return html`<div style="display:flex;flex-direction:column;gap:10px;padding:14px 0;border-top:1px solid var(--line)">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <span class="hz-person"><span class="hz-cat hz-cat--sm hz-cat--community">${icon('heart-handshake')}</span><span style="display:flex;flex-direction:column;min-width:0"><span class="hz-person__name">${org.name}</span><span class="hz-person__sub">${detail ? t('privacy.orgMembers', { count: (detail.members || []).filter(member => member.status === 'active').length }) : ''}</span></span></span>
          <a class="hz-textbtn" href="/app/community/${encodeURIComponent(org.id)}">${t('privacy.orgOpen')}${icon('chevron-right', { size: 'sm' })}</a>
        </div>
        ${error ? html`<p class="small hz-muted">${error.userMessage} <button class="hz-textbtn" type="button" data-action="reload">${t('action.retry')}</button></p>` : html`
          ${mine.length ? mine.map(sharing => html`<div class="hz-card hz-card--sunken" style="padding:14px 16px;display:flex;flex-direction:column;gap:8px">
            <span style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center"><span class="label">${sharing.accountName} <span class="small hz-muted">${sharing.currency}</span></span>${sharing.sharedAt ? html`<span class="small hz-muted">${t('privacy.since', { date: formatDate(sharing.sharedAt, 'medium') })}</span>` : ''}</span>
            <ul class="small" style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:2px">${sharingSentences(sharing).map(line => html`<li>${line}</li>`)}</ul>
            <span style="display:flex;gap:8px;flex-wrap:wrap"><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="change-share" data-org="${org.id}" data-account="${sharing.accountId}" ${busy ? 'disabled' : ''}>${t('privacy.change')}</button><button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-action="stop-share" data-org="${org.id}" data-account="${sharing.accountId}" ${busy ? 'disabled' : ''}>${t('privacy.stopSharing')}</button></span>
          </div>`) : html`<p class="small hz-muted">${t('privacy.orgNothing', { name: org.name })}</p>`}
          <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="new-share" data-org="${org.id}" style="align-self:flex-start" ${busy ? 'disabled' : ''}>${icon('share-2')}${t('privacy.shareAccount')}</button>`}
      </div>`;
    });
  }
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:6px;padding:24px" aria-labelledby="ys-orgs-h">
    <div style="display:flex;flex-direction:column;gap:4px;padding-bottom:6px"><h2 class="title-sm" id="ys-orgs-h">${t('privacy.orgsTitle')}</h2><span class="small hz-muted">${t('privacy.orgsLead')}</span></div>
    ${body}
  </section>`;
}

// "See what others see" (board: the viewer switcher). Built only from what the app
// really shares: group entries, accounts shared with a community, live pay links and
// (when enabled) the agent's rules. Nothing here is a sample.
function viewers(data) {
  const list = [];
  const groups = store.remote.groups.data?.groups || [];
  const communities = data?.communities || [];
  const agent = agentName();
  const notAgent = FEATURES.agent ? [t('privacy.eyesNoAgent', { name: agent })] : [];
  for (const group of groups.slice(0, 3)) {
    list.push({
      key: `group:${group.id}`, label: group.name, mark: avatar(group.name, { id: group.id, size: 'lg' }),
      who: group.name, how: t('privacy.eyesGroupSub', { count: group.memberCount || 0 }),
      sees: [t('privacy.eyesGroupEntries', { name: group.name }), t('privacy.eyesName')],
      hidden: [t('privacy.eyesAccounts'), ...(groups.length > 1 ? [t('privacy.eyesOtherGroups')] : []), t('privacy.eyesTotals'), ...notAgent],
    });
  }
  for (const { org, detail } of communities.slice(0, 2)) {
    const shared = mySharings(detail).map(sharing => t('privacy.eyesSharedAccount', { account: sharing.accountName }));
    list.push({
      key: `org:${org.id}`, label: org.name, mark: html`<span class="hz-avatar hz-avatar--lg hz-avatar--4">${icon('heart-handshake')}</span>`,
      who: t('privacy.eyesOrgWho', { name: org.name }), how: detail ? t('privacy.orgMembers', { count: (detail.members || []).filter(member => member.status === 'active').length }) : '',
      sees: [t('privacy.eyesOrgEntries', { name: org.name }), ...shared, t('privacy.eyesName')],
      hidden: [shared.length ? t('privacy.eyesOtherAccounts') : t('privacy.eyesAccounts'), t('privacy.eyesYourGroups'), ...notAgent],
    });
  }
  const live = (store.qz.privacy.links || []).filter(link => link.kind === 'pay' && linkLive(link));
  list.push({
    key: 'online', label: t('privacy.eyesOnline'), mark: html`<span class="hz-avatar hz-avatar--lg">${icon('globe')}</span>`,
    who: t('privacy.eyesOnlineWho'), how: t('privacy.eyesOnlineSub'),
    sees: live.length ? live.map(link => t('privacy.eyesLink', { title: visibleTitle(link) })) : [t('privacy.eyesNothing')],
    hidden: [t('privacy.eyesBooks'), t('privacy.eyesAccounts')],
  });
  if (FEATURES.agent) {
    const enabled = store.qz.agent?.enabled !== false;
    list.push({
      key: 'agent', label: agent, mark: html`<span class="hz-avatar hz-avatar--lg hz-avatar--agent">${icon('compass')}</span>`,
      who: agent, how: enabled ? t('privacy.eyesAgentOn') : t('privacy.eyesAgentOff'),
      sees: [t('privacy.eyesAgentEntries'), t('privacy.eyesAgentRules')],
      hidden: [t('privacy.eyesSignIn'), t('privacy.eyesOthersBooks'), t('privacy.eyesNoOutside')],
    });
  }
  return list;
}

function eyesCard(data) {
  const list = viewers(data);
  const current = list.find(item => item.key === viewer) || list[0];
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:18px;padding:24px" aria-labelledby="ys-eyes-h">
    <div style="display:flex;flex-direction:column;gap:4px"><h2 class="title-sm" id="ys-eyes-h">${t('privacy.eyesTitle')}</h2><span class="small hz-muted">${t('privacy.eyesLead')}</span></div>
    <div class="hz-seg" role="radiogroup" aria-label="${t('privacy.eyesLookAs')}" style="align-self:flex-start;max-width:100%;overflow-x:auto;flex-wrap:nowrap">${list.map(item => html`<button class="hz-seg__item${item === current ? ' is-active' : ''}" type="button" role="radio" aria-checked="${item === current ? 'true' : 'false'}" tabindex="${item === current ? '0' : '-1'}" data-action="viewer" data-viewer="${item.key}">${item.label}</button>`)}</div>
    <div class="hz-person">${current.mark}<span style="display:flex;flex-direction:column;min-width:0"><span class="hz-person__name">${current.who}</span><span class="hz-person__sub">${current.how}</span></span></div>
    <div class="hz-consent__cols">
      <div class="hz-consent__col hz-consent__col--share"><span class="label">${t('privacy.eyesCan')}</span>${current.sees.map(line => html`<span class="hz-consent__item">${icon('check')}${line}</span>`)}</div>
      <div class="hz-consent__col hz-consent__col--keep"><span class="label">${t('privacy.eyesCant')}</span>${current.hidden.map(line => html`<span class="hz-consent__item">${icon('lock')}${line}</span>`)}</div>
    </div>
  </section>`;
}

function requestsCard() {
  const waiting = (store.qz.privacy.requests || []).filter(request => request.status === 'waiting');
  if (!waiting.length) return '';
  return html`<section class="hz-card hz-card--tint" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="ys-ask-h">
    <h2 class="heading" id="ys-ask-h">${t('privacy.waitingTitle')}</h2>
    ${waiting.map(request => html`<div style="display:flex;flex-direction:column;gap:10px">
      <div class="hz-person">${avatar(request.from || request.fromEmail, { id: request.fromEmail || request.from })}<span style="display:flex;flex-direction:column;min-width:0"><span class="hz-person__name">${t('privacy.asks', { name: request.from || request.fromEmail, what: request.what })}</span>${request.why ? html`<span class="hz-person__sub">${request.why}</span>` : ''}</span></div>
      <a class="hz-btn hz-btn--primary" href="/app/privacy/request/${encodeURIComponent(request.id)}" style="align-self:flex-start">${t('privacy.answer', { name: request.from || request.fromEmail })}</a>
    </div>`)}
  </section>`;
}

function linkRow(link) {
  const isPay = link.kind === 'pay';
  const sub = isPay
    ? (link.expiresAt ? t('privacy.paySub', { scope: link.scope || '', date: formatDate(String(link.expiresAt).slice(0, 10), 'medium') }) : t('privacy.paySubOpen', { scope: link.scope || '' }))
    : t('privacy.reportSub', { scope: link.scope || '' });
  return html`<div style="display:flex;align-items:center;gap:12px;padding:12px 0;border-top:1px solid var(--line);flex-wrap:wrap">
    <span class="hz-cat hz-cat--sm">${icon(isPay ? 'qr-code' : 'file-text')}</span>
    <span style="flex:1;min-width:min(180px,100%);display:flex;flex-direction:column"><span class="label">${visibleTitle(link)}</span><span class="small hz-muted">${sub}</span>${link.opens ? html`<span class="small hz-muted">${t('privacy.opens', { count: link.opens })}</span>` : ''}</span>
    <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="stop-link" data-id="${link.id}" ${busy ? 'disabled' : ''}>${t('privacy.stop')}</button>
  </div>`;
}

function approvedRow(request) {
  return html`<div style="display:flex;align-items:center;gap:12px;padding:12px 0;border-top:1px solid var(--line);flex-wrap:wrap">
    <span class="hz-cat hz-cat--sm hz-cat--tide">${icon('eye')}</span>
    <span style="flex:1;min-width:min(180px,100%);display:flex;flex-direction:column"><span class="label">${t('privacy.approvedTitle', { name: request.from || request.fromEmail, what: request.what })}</span><span class="small hz-muted">${t('privacy.approvedSub', { date: formatDate(requestEnd(request), 'medium') })}</span></span>
    <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="stop-request" data-id="${request.id}" ${busy ? 'disabled' : ''}>${t('privacy.stop')}</button>
  </div>`;
}

function placesNote(data) {
  const groups = store.remote.groups.status === 'ready' || store.remote.groups.status === 'refreshing' ? (store.remote.groups.data?.groups || []).length : null;
  const communities = data?.communities ? data.communities.length : null;
  if (groups === null || communities === null || !(groups + communities)) return '';
  return html`<span class="small hz-muted" style="border-top:1px solid var(--line);padding-top:12px">${t('privacy.placesNote', { groups: t('privacy.placesGroups', { count: groups }), communities: t('privacy.placesCommunities', { count: communities }) })} <a class="hz-textbtn" href="/app/together">${t('privacy.manageGroups')}</a></span>`;
}

function linksCard(data) {
  const links = store.qz.privacy.links || [];
  const live = links.filter(linkLive).reverse();
  const ended = links.filter(link => !linkLive(link)).reverse().slice(0, 10);
  const approved = (store.qz.privacy.requests || []).filter(activeApproved);
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:6px" aria-labelledby="ys-links-h">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding-bottom:4px"><h2 class="heading" id="ys-links-h">${t('privacy.linksTitle')}</h2><button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-action="summary" ${busy ? 'disabled' : ''}>${icon('file-text')}${t('privacy.shareSummary')}</button></div>
    ${live.length || approved.length ? html`${approved.map(approvedRow)}${live.map(linkRow)}` : html`<p class="small hz-muted" style="padding:12px 0;border-top:1px solid var(--line)">${t('privacy.linksNone')}</p>`}
    ${ended.length ? html`<details style="border-top:1px solid var(--line);padding-top:10px"><summary class="small hz-muted" style="cursor:pointer;min-height:32px">${t('privacy.endedCount', { count: ended.length })}</summary>
      ${ended.map(link => html`<div style="display:flex;align-items:center;gap:12px;padding:10px 0"><span style="flex:1;min-width:0;display:flex;flex-direction:column"><span class="small">${visibleTitle(link)}</span><span class="small hz-muted">${link.revoked ? t('privacy.endedStopped') : t('privacy.endedExpired')}</span></span>${status('neutral', link.revoked ? t('privacy.stopped') : t('privacy.expired'), link.revoked ? 'circle-x' : 'clock')}</div>`)}
    </details>` : ''}
    ${placesNote(data)}
  </section>`;
}

function defaultsCard() {
  const defaults = store.qz.privacy.defaults || {};
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:4px" aria-labelledby="ys-def-h">
    <h2 class="heading" id="ys-def-h" style="padding-bottom:6px">${t('privacy.defaultsTitle')}</h2>
    <div class="hz-switchrow" style="border-top:1px solid var(--line)"><span class="hz-switchrow__text"><span class="label">${t('privacy.defNewEntries')}</span><span class="small hz-muted">${t('privacy.defNewEntriesText')}</span></span>${status('ok', t('privacy.always'), 'lock')}</div>
    <div data-defaults>
      ${toggle('groupsSeeTotalsOnly', defaults.groupsSeeTotalsOnly !== false, t('privacy.defTotals'), t('privacy.defTotalsText'))}
      ${toggle('searchableByEmail', Boolean(defaults.searchableByEmail), t('privacy.defEmail'), t('privacy.defEmailText'))}
    </div>
    <span class="small hz-muted" style="border-top:1px solid var(--line);padding-top:12px">${t('privacy.defaultsNote')}</span>
  </section>`;
}

function logCard() {
  const entries = [...(store.qz.privacy.log || [])].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const shown = showAllLog ? entries : entries.slice(0, 8);
  return html`<section class="hz-card" style="display:flex;flex-direction:column;gap:16px" aria-labelledby="ys-log-h">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="heading" id="ys-log-h">${t('privacy.logTitle')}</h2><span class="small hz-muted">${t('privacy.logNewest')}</span></div>
    ${entries.length ? html`<div class="hz-timeline">${shown.map(entry => html`<div class="hz-timeline__item"><span class="hz-timeline__dot">${icon(logIcon(entry))}</span><span style="display:flex;flex-direction:column;min-width:0"><span class="label">${amountsHidden() && (entry.kind === 'linkStopped' || entry.text) ? HIDDEN_AMOUNT : logText(entry)}</span><span class="small hz-muted">${formatDateTime(entry.at)}</span></span></div>`)}</div>
      ${entries.length > shown.length ? html`<button class="hz-textbtn" type="button" data-action="log-all" style="align-self:flex-start">${t('privacy.logAll', { count: entries.length })}</button>` : ''}`
      : html`<p class="small hz-muted">${t('privacy.logNone')}</p>`}
  </section>`;
}

// ---------------------------------------------------------------- actions

function findSharing(data, orgId, accountId) {
  const item = data?.communities?.find(entry => entry.org.id === orgId);
  return { item, sharing: mySharings(item?.detail).find(entry => entry.accountId === accountId) || null };
}

async function afterServerChange(ctx, kind, params, message) {
  const result = await logSharing(kind, params);
  toast(message);
  if (!result.ok) toast(t('privacy.logFailed', { reason: commitErrorMessage(result.error) }), { kind: 'warn' });
  ctx.reload();
}

async function commitWithToast(ctx, mutate, message, { quiet = false } = {}) {
  busy = true;
  if (!quiet) ctx.rerender();
  const result = await store.commit(mutate);
  busy = false;
  if (!result.ok) { toast(commitErrorMessage(result.error), { kind: 'warn' }); ctx.rerender(); return false; }
  if (message) toast(message);
  return true;
}

function summaryText(monthStart) {
  const rows = inRange(transactions(), monthRange(monthStart));
  const sums = totals(rows);
  const month = formatDate(monthStart, 'monthYear');
  const lines = [
    t('privacy.sumHead', { month }),
    t('privacy.sumIn', { amount: money(sums.in) }),
    t('privacy.sumOut', { amount: money(sums.out) }),
    t('privacy.sumLeft', { amount: formatMoney(sums.net, homeCurrency(), { sign: true }) }),
  ];
  const cats = spendByCategory(rows);
  if (cats.length) {
    lines.push('', t('privacy.sumByCat'));
    for (const cat of cats) lines.push(t('privacy.sumCatLine', { name: categoryLabel(cat.label), amount: money(cat.amount) }));
  }
  lines.push('', t('privacy.sumFoot'));
  return { text: lines.join('\n'), month, count: rows.length };
}

function openSummary(ctx) {
  const months = [];
  let cursor = `${today().slice(0, 7)}-01`;
  for (let index = 0; index < 12; index += 1) { months.push(cursor); cursor = previousMonth(cursor); }
  const withData = months.filter(month => inRange(transactions(), monthRange(month)).length);
  if (!withData.length) {
    openDialog({ title: t('privacy.sumTitleDialog'), content: html`<p class="body hz-muted">${t('privacy.sumNoData')}</p>`, foot: html`<button class="hz-btn hz-btn--primary" type="button" data-dialog-close>${t('action.close')}</button>` });
    return;
  }
  const initial = withData.includes(previousMonth(today())) ? previousMonth(today()) : withData[0];
  openDialog({
    title: t('privacy.sumTitleDialog'),
    content: html`<form class="qz-form" novalidate>
      ${notice('info', t('privacy.sumNoticeLead'), t('privacy.sumNotice'))}
      <label class="hz-field"><span class="hz-label">${t('privacy.sumMonth')}</span><select class="hz-select" name="month">${withData.map(month => html`<option value="${month}" ${month === initial ? 'selected' : ''}>${formatDate(month, 'monthYear')}</option>`)}</select></label>
      <label class="hz-field"><span class="hz-label">${t('privacy.sumPreview')}</span><textarea class="hz-textarea" name="text" rows="10" readonly style="font-family:var(--font-mono, monospace);font-size:14px"></textarea><span class="hz-hint">${t('privacy.sumHint')}</span></label>
      <p class="hz-error" data-error role="alert" hidden></p>
    </form>`,
    foot: html`<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn hz-btn--primary" type="button" data-copy>${icon('copy')}${t('privacy.sumCopy')}</button>`,
    onMount: (root, close) => {
      const form = root.querySelector('form');
      const fill = () => { form.elements.text.value = summaryText(form.elements.month.value).text; };
      form.elements.month.addEventListener('change', fill);
      form.addEventListener('submit', event => event.preventDefault());
      fill();
      const button = root.querySelector('[data-copy]');
      button.addEventListener('click', async () => {
        const errorBox = root.querySelector('[data-error]');
        errorBox.hidden = true;
        const monthStart = form.elements.month.value;
        const { text, month } = summaryText(monthStart);
        try { await navigator.clipboard.writeText(text); } catch {
          form.elements.text.focus();
          form.elements.text.select();
          errorBox.textContent = t('privacy.sumCopyFailed');
          errorBox.hidden = false;
          return;
        }
        button.disabled = true;
        const record = { id: newId('link'), kind: 'report', title: t('privacy.sumRecordTitle', { month }), scope: t('privacy.sumScope'), createdAt: nowIso(), expiresAt: '', opens: 0, revoked: false, token: '', month: monthStart.slice(0, 7) };
        const result = await store.commit(draft => {
          draft.qz.privacy.links = pushBounded(draft.qz.privacy.links, record);
          addLog(draft, 'summaryCopied', { month });
        });
        button.disabled = false;
        if (!result.ok) { errorBox.textContent = t('privacy.sumCopiedNotSaved', { reason: commitErrorMessage(result.error) }); errorBox.hidden = false; return; }
        close();
        toast(t('privacy.sumCopied'));
      });
    },
  });
}

export default {
  title: () => t('privacy.title'),
  async load() {
    loadYouCss();
    return loadCommunities();
  },
  render(ctx, data) {
    return html`
      ${pageHead({
        title: t('privacy.title'),
        subtitle: t('privacy.subtitle'),
        actions: html`<a class="hz-btn hz-btn--secondary" href="/app/settings/data">${icon('download')}${t('privacy.copyData')}</a>`,
      })}
      <div class="hz-pair">
        <div style="display:flex;flex-direction:column;gap:16px;min-width:0">${eyesCard(data)}${communitiesCard(data)}</div>
        <div style="display:flex;flex-direction:column;gap:16px;min-width:0">${requestsCard()}${linksCard(data)}</div>
      </div>
      <div class="hz-pair">${logCard()}${defaultsCard()}</div>`;
  },
  mount(root, ctx, data) {
    const offs = [
      on(root, 'click', '[data-action="reload"]', () => ctx.reload()),
      on(root, 'click', '[data-action="log-all"]', () => { showAllLog = true; ctx.rerender(); }),
      on(root, 'click', '[data-action="viewer"]', (event, button) => { viewer = button.dataset.viewer; ctx.rerender(); root.querySelector(`[data-viewer="${CSS.escape(viewer)}"]`)?.focus(); }),
      on(root, 'keydown', '[data-action="viewer"]', (event, button) => {
        if (!['ArrowRight', 'ArrowLeft'].includes(event.key)) return;
        event.preventDefault();
        const keys = [...root.querySelectorAll('[data-action="viewer"]')].map(item => item.dataset.viewer);
        viewer = keys[(keys.indexOf(button.dataset.viewer) + (event.key === 'ArrowRight' ? 1 : keys.length - 1)) % keys.length];
        ctx.rerender();
        root.querySelector(`[data-viewer="${CSS.escape(viewer)}"]`)?.focus();
      }),
      on(root, 'click', '[data-action="summary"]', () => openSummary(ctx)),
      on(root, 'click', '[data-action="new-share"]', async (event, button) => {
        if (busy) return;
        const item = data?.communities?.find(entry => entry.org.id === button.dataset.org);
        if (!item) return;
        const saved = await openSharingDialog({ org: item.org, taken: mySharings(item.detail).map(sharing => sharing.accountId) });
        if (saved) await afterServerChange(ctx, 'accountShared', { account: saved.accountName, community: item.org.name }, t('privacy.sharedToast', { account: saved.accountName, name: item.org.name }));
      }),
      on(root, 'click', '[data-action="change-share"]', async (event, button) => {
        if (busy) return;
        const { item, sharing } = findSharing(data, button.dataset.org, button.dataset.account);
        if (!item || !sharing) return;
        const saved = await openSharingDialog({ org: item.org, existing: sharing });
        if (saved) await afterServerChange(ctx, 'accountChanged', { account: sharing.accountName, community: item.org.name }, t('privacy.changedToast'));
      }),
      on(root, 'click', '[data-action="stop-share"]', async (event, button) => {
        if (busy) return;
        const { item, sharing } = findSharing(data, button.dataset.org, button.dataset.account);
        if (!item || !sharing) return;
        const yes = await confirmDialog({ title: t('privacy.stopShareTitle', { account: sharing.accountName }), body: t('privacy.stopShareBody', { name: item.org.name }), confirmLabel: t('privacy.stopSharing'), danger: true });
        if (!yes) return;
        busy = true;
        ctx.rerender();
        try { await api.orgs.unshare(item.org.id, sharing.accountId); } catch (error) {
          busy = false;
          ctx.rerender();
          toast(error?.userMessage || t('error.saveFailed'), { kind: 'warn' });
          return;
        }
        busy = false;
        await afterServerChange(ctx, 'accountUnshared', { account: sharing.accountName, community: item.org.name }, t('privacy.unsharedToast', { account: sharing.accountName }));
      }),
      on(root, 'click', '[data-action="stop-link"]', async (event, button) => {
        if (busy) return;
        const link = (store.qz.privacy.links || []).find(entry => entry.id === button.dataset.id);
        if (!link) return;
        const body = link.kind === 'pay'
          ? (link.expiresAt ? t('privacy.stopPayBody', { date: formatDate(String(link.expiresAt).slice(0, 10), 'medium') }) : t('privacy.stopPayBodyOpen'))
          : t('privacy.stopReportBody');
        const yes = await confirmDialog({ title: t('privacy.stopLinkTitle', { title: visibleTitle(link) }), body, confirmLabel: t('privacy.stop'), danger: true });
        if (!yes) return;
        await commitWithToast(ctx, draft => {
          const target = (draft.qz.privacy.links || []).find(entry => entry.id === link.id);
          if (!target) throw new Error(t('privacy.linkGone'));
          target.revoked = true;
          target.revokedAt = nowIso();
          addLog(draft, 'linkStopped', { title: link.title });
        }, t('privacy.linkStopped'));
      }),
      on(root, 'click', '[data-action="stop-request"]', async (event, button) => {
        if (busy) return;
        const request = (store.qz.privacy.requests || []).find(entry => entry.id === button.dataset.id);
        if (!request) return;
        const yes = await confirmDialog({ title: t('privacy.stopRequestTitle', { name: request.from || request.fromEmail }), body: t('privacy.stopRequestBody'), confirmLabel: t('privacy.stop'), danger: true });
        if (!yes) return;
        await commitWithToast(ctx, draft => {
          const target = (draft.qz.privacy.requests || []).find(entry => entry.id === request.id);
          if (!target) throw new Error(t('privacy.linkGone'));
          target.status = 'stopped';
          target.stoppedAt = nowIso();
          addLog(draft, 'linkStopped', { title: t('privacy.approvedTitle', { name: request.from || request.fromEmail, what: request.what }) });
        }, t('privacy.linkStopped'));
      }),
      on(root, 'change', '[data-defaults] input[type="checkbox"]', async (event, input) => {
        if (busy) { input.checked = !input.checked; return; }
        const ok = await commitWithToast(ctx, draft => {
          draft.qz.privacy.defaults = { ...draft.qz.privacy.defaults, [input.name]: input.checked };
          addLog(draft, 'defaultsChanged');
        }, t('toast.saved'), { quiet: true });
        if (!ok) input.checked = !input.checked;
      }),
    ];
    return () => offs.forEach(off => off());
  },
};
