// dist/qz/app/layout.js — the app chrome from the design's shared parts:
// Sidebar.dc.html, TopBar.dc.html, TabBar.dc.html (app layout) and FlowTop.dc.html
// (onboarding steps). Re-rendered on navigation, store changes and language change.

import { t, register, formatMoney, formatDate } from '../shared/i18n.js';
import { FEATURES } from '../shared/features.js';
import { html, icon, mark, avatar, raw } from './ui.js';
import { store } from './store.js';
import { currentUser } from '../shared/session.js';
import { amountsHidden } from '../shared/prefs.js';
import { inboxCount } from './inbox-items.js';
import { ITEMS as moneyItems } from './pages/money/tabs.js';
import homeStrings from './pages/home/home.i18n.js';
import { agentName, preferredName, today } from './money.js';
import common from '../shared/common.i18n.js';

register(common);
register(homeStrings);

const MAIN_NAV = [
  ['home', '/app/home', 'house', 'nav.home'],
  ['money', '/app/money', 'book-open', 'nav.money'],
  ['together', '/app/together', 'users', 'nav.together'],
  ...(FEATURES.wallet ? [['wallet', '/app/wallet', 'wallet', 'nav.wallet']] : []),
  ...(FEATURES.agent ? [['agent', '/app/agent', 'compass', 'nav.agent']] : []),
];
const YOU_NAV = [
  ['inbox', '/app/inbox', 'inbox', 'nav.inbox'],
  ['privacy', '/app/privacy', 'shield-check', 'nav.privacy'],
  ['data', '/app/settings/data', 'database', 'layout.data'],
  ['settings', '/app/settings', 'settings', 'nav.settings'],
  ['help', '/help', 'life-buoy', 'nav.help'],
];
const TABS = [
  ['home', '/app/home', 'house', 'nav.home'],
  ['money', '/app/money', 'book-open', 'nav.moneyShort'],
  ['new', '/app/new', 'plus', 'layout.add'],
  ['together', '/app/together', 'users', 'nav.together'],
  ...(FEATURES.wallet ? [['wallet', '/app/wallet', 'wallet', 'nav.wallet']] : []),
  ...(FEATURES.agent ? [['agent', '/app/agent', 'compass', 'nav.agent']] : []),
  ...(!FEATURES.wallet && !FEATURES.agent ? [['inbox', '/app/inbox', 'inbox', 'nav.inbox']] : []),
];

const userName = () => store.qz?.profile?.displayName || currentUser()?.name || currentUser()?.email || '';
function greeting() {
  const hour = new Date().getHours();
  const part = hour < 12 ? 'Morning' : hour < 18 ? 'Afternoon' : 'Evening';
  const name = preferredName(currentUser());
  return name ? t(`home.greet${part}`, { name }) : t(`home.greet${part}Anon`);
}

function ledgerNav(path, open, folded) {
  const current = path.split('/')[3] || 'activity';
  const selected = current === 'entry' ? 'activity' : current === 'review' ? 'categories' : current;
  const active = path.startsWith('/app/money');
  if (folded) return navItem(MAIN_NAV[1], active ? 'money' : '');
  return html`<div class="qz-books">
    <a class="hz-nav__item${!open && active ? ' is-active' : ''}" href="/app/money">${icon('book-open')}${t('nav.money')}</a>
    <button type="button" data-books aria-expanded="${String(open)}" aria-controls="qz-book-links" aria-label="${t('layout.books')}">${icon(open ? 'chevron-down' : 'chevron-right', { size: 'sm' })}</button>
  </div>
  <div id="qz-book-links" ${open ? '' : raw('hidden')}>${moneyItems.map(([key, href, label]) => html`<a href="${href}" ${active && selected === key ? raw('aria-current="page"') : ''}>${t(label)}</a>`)}</div>`;
}

function navItem([key, href, iconName, labelKey], active, count = 0) {
  const current = key === active;
  return html`<a class="hz-nav__item${current ? ' is-active' : ''}" href="${href}" title="${t(labelKey)}" aria-label="${t(labelKey)}" ${current ? raw('aria-current="page"') : ''}>${icon(iconName)}<span class="qz-nav-name">${t(labelKey)}</span>${count ? html`<span class="hz-count">${count}</span>` : ''}</a>`;
}

// Keep both entry links usable in a new tab after the list filters change.
export function syncNewEntryLinks(origin) {
  document.getElementById('qz-page').dataset.activityUrl = origin;
  for (const link of document.querySelectorAll('[data-new-entry]')) {
    link.href = origin ? `/app/new?return=${encodeURIComponent(origin)}` : '/app/new';
  }
}

export function sidebar({ nav: active, path }, folded, open, count = inboxCount()) {
  if (path === '/app/settings/data') active = 'data';
  const agent = FEATURES.agent ? store.qz?.agent : null;
  const limit = agent?.limits ? formatMoney(agent.limits.perPayment, agent.limits.currency) : '';
  return html`
    <div class="qz-side-head">
      <a class="hz-side__brand" href="/app/home" aria-label="${t('brand.home')}">${mark({ size: 28 })}<span class="hz-wordmark">${t('brand.name')}</span></a>
      <button type="button" data-fold aria-expanded="${String(!folded)}" aria-label="${t(folded ? 'layout.unfold' : 'layout.fold')}" title="${t(folded ? 'layout.unfold' : 'layout.fold')}">${icon(folded ? 'chevron-right' : 'chevron-left', { size: 'sm' })}</button>
    </div>
    <a class="hz-btn hz-btn--primary hz-btn--block" href="/app/new" data-new-entry title="${t('nav.new')}" aria-label="${t('nav.new')}">${icon('plus')}<span class="qz-nav-name">${t('nav.new')}</span></a>
    <nav class="hz-nav" style="margin-top:12px" aria-label="${t('nav.main')}">${MAIN_NAV.map(item => item[0] === 'money' ? ledgerNav(path, open, folded) : navItem(item, active))}</nav>
    <span class="hz-nav__label">${t('nav.you')}</span>
    <nav class="hz-nav" aria-label="${t('nav.you')}">${YOU_NAV.map(item => navItem(item, active, item[0] === 'inbox' ? count : 0))}</nav>
    <div class="hz-side__foot">
      ${agent ? html`<a class="hz-card hz-card--agent" href="/app/agent/rules" style="padding:14px;display:flex;flex-direction:column;gap:8px;text-decoration:none">
        <span class="label" style="display:flex;align-items:center;gap:8px;color:var(--agent)">${icon('compass')}${agent.enabled ? t('nav.agentOn', { name: agentName() }) : t('nav.agentOff', { name: agentName() })}</span>
        <span class="small" style="color:var(--ink)">${t('nav.agentLimit', { amount: limit })}</span>
      </a>` : ''}
      <a class="hz-me" aria-label="${t('nav.profile')}" href="/app/settings/profile">
        ${avatar(userName(), { self: true })}
        <span class="qz-me-info"><span class="label" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${userName()}</span><span class="small hz-muted">${t('layout.local')}</span></span>
      </a>
    </div>`;
}

export function topbar(path, count = inboxCount()) {
  const hidden = amountsHidden();
  const home = path === '/app/home';
  const section = moneyItems.find(([, href]) => path === href);
  const activity = path === '/app/money';
  return html`
    ${home || section ? html`<div class="qz-page-heading">
      <h1 id="qz-page-title" class="headline" tabindex="-1">${home ? greeting() : html`
        <span class="hz-only-desktop">${t(section[2])}</span>
        <span class="hz-only-mobile">
          <span class="qz-book-name">${t('nav.money')}</span>
          <span class="qz-book-short">${t('nav.moneyShort')}</span>
        </span>`}</h1>
      <span class="qz-top-note small hz-muted">${home ? formatDate(today(), 'weekday') : html`${icon('lock', { size: 'sm' })}${t('layout.private')}`}</span>
    </div>` : html`<a class="hz-top__brand" href="/app/home" aria-label="${t('brand.home')}">${mark({ size: 26 })}<span class="hz-wordmark">${t('brand.name')}</span></a>`}
    <div class="hz-top__end">
      <a class="qz-global-search" href="/app/search" aria-keyshortcuts="Meta+k Control+k" aria-label="${t('layout.search')}">${icon('search')}<span>${t('layout.search')}</span><kbd class="hz-kbd">⌘K</kbd></a>
      ${home || activity ? html`<a class="hz-btn hz-btn--secondary hz-hide-phone qz-import" href="/app/import">${icon('file-down')}${t('layout.import')}</a>` : ''}
      <button class="hz-btn hz-btn--ghost hz-btn--icon" type="button" data-qz-amounts aria-pressed="${hidden ? 'true' : 'false'}" aria-label="${hidden ? t('amounts.show') : t('amounts.hide')}">${icon(hidden ? 'eye-off' : 'eye')}</button>
      <a class="hz-btn hz-btn--ghost hz-btn--icon" href="/app/inbox" aria-label="${t('nav.inboxWaiting', { count })}" style="position:relative">${icon('bell')}${count ? raw('<span style="position:absolute;top:9px;right:10px;width:9px;height:9px;border-radius:50%;background:var(--danger);box-shadow:0 0 0 2px var(--ground)"></span>') : ''}</a>
      <a href="/app/settings/profile" aria-label="${t('nav.profile')}" style="display:flex;padding:4px;border-radius:50%;text-decoration:none">${avatar(userName(), { self: true })}</a>
    </div>`;
}

export function tabbar(active) {
  return html`
    <nav class="hz-tabbar" aria-label="${t('nav.main')}">${TABS.map(([key, href, iconName, labelKey]) => html`<a class="hz-tabbar__item${key === 'new' ? ' qz-tab-add' : ''}${key === active ? ' is-active' : ''}" href="${href}" ${key === 'new' ? raw('data-new-entry') : ''} ${key === active ? raw('aria-current="page"') : ''}>${icon(iconName)}${t(labelKey)}</a>`)}</nav>`;
}

/**
 * Header for a flow screen (AddEntry, Send, SplitBill…): close/back link, title,
 * optional end action (html``) and lead (html`` before the title, e.g. the agent avatar).
 * Use inside <div class="hz-flow">.
 */
export function flowTop({ title, closeHref = '/app/home', closeIcon = 'x', closeLabel = t('action.close'), end = '', lead = '', heading = false }) {
  const tag = heading ? 'h1' : 'span';
  const style = heading
    ? (lead ? ' style="margin:0;display:flex;align-items:center;gap:8px"' : ' style="margin:0"')
    : (lead ? ' style="display:flex;align-items:center;gap:8px"' : '');
  return html`<header class="hz-flow__top">
    <a href="${closeHref}" class="hz-btn hz-btn--ghost hz-btn--icon" aria-label="${closeLabel}">${icon(closeIcon)}</a>
    <${raw(tag)} class="heading" id="qz-page-title" tabindex="-1"${raw(style)}>${lead}${title}</${raw(tag)}>
    ${end || raw('<span style="width:44px" aria-hidden="true"></span>')}
  </header>`;
}

/** FlowTop.dc.html: back, "Step n of total: label" with bars, Finish later. */
export function stepTop({ step, total, label, backHref, finishHref = '/app/home' }) {
  const bars = Array.from({ length: total }, (_, index) => (index + 1 < step ? 'is-done' : index + 1 === step ? 'is-current' : ''));
  return html`<header class="hz-flow__top">
    <a href="${backHref}" class="hz-btn hz-btn--ghost hz-btn--icon" aria-label="${t('action.back')}">${icon('arrow-left')}</a>
    <div style="flex:1;max-width:440px;display:flex;flex-direction:column;gap:8px" aria-label="${t('layout.stepOf', { step, total })}">
      <span class="small hz-muted" style="text-align:center" id="qz-page-title" tabindex="-1">${t('layout.stepLabel', { step, total, label })}</span>
      <div class="hz-steps">${bars.map(cls => html`<span class="${cls}"></span>`)}</div>
    </div>
    <a class="hz-btn hz-btn--ghost" href="${finishHref}">${t('action.finishLater')}</a>
  </header>`;
}
