// Search — design: canvas/Search.dc.html.
// One box (also ?q=): entries, accounts, categories, people, groups, communities and app pages,
// grouped. Enter opens the first result and remembers the search in qz.recent.searches
// (last 8). The "Try" chips are the user's own recent shops, never sample data.

import { t, register, formatDate, formatMoney } from '../../../shared/i18n.js';
import { FEATURES } from '../../../shared/features.js';
import { html, icon, amount, avatar, on, toast } from '../../ui.js';
import { store, commitErrorMessage } from '../../store.js';
import { api } from '../../api.js';
import { sessionConfig, currentUser } from '../../../shared/session.js';
import { L, transactions, accountBalances, categoryLabel, categoryIcon, categoryClass, kindLabel, flowLabel, agentName, convert, homeCurrency } from '../../money.js';
import { matchesText } from '../money/_money-a-shared.js';
import strings from './search.i18n.js';

register(strings);

const ENTRY_LIMIT = 20;
const RECENT_LIMIT = 8;
const GROUP_LIMIT = 6;

// [label key, href, icon, section key]
const PAGES = [
  ['search.page.home', '/app/home', 'house', 'nav.home'],
  ['search.page.simple', '/app/home/simple', 'sun', 'nav.home'],
  ['search.page.activity', '/app/money', 'book-open', 'nav.money'],
  ['search.page.add', '/app/new', 'plus', 'nav.money'],
  ['search.page.scan', '/app/scan', 'scan-line', 'nav.money'],
  ['search.page.budgets', '/app/money/budgets', 'target', 'nav.money'],
  ['search.page.accounts', '/app/money/accounts', 'wallet-cards', 'nav.money'],
  ['moneyTabs.reconcile', '/app/money/reconcile', 'scale', 'nav.money'],
  ['moneyTabs.forecast', '/app/money/forecast', 'calendar', 'nav.money'],
  ['moneyTabs.subscriptions', '/app/money/subscriptions', 'repeat', 'nav.money'],
  ['moneyTabs.assets', '/app/money/assets', 'trending-up', 'nav.money'],
  ['search.page.reports', '/app/money/reports', 'chart-column', 'nav.money'],
  ['search.page.flows', '/app/money/flows', 'waves', 'nav.money'],
  ['search.page.categories', '/app/money/categories', 'tags', 'nav.money'],
  ['search.page.review', '/app/money/review', 'list-checks', 'nav.money'],
  ['search.page.import', '/app/import', 'file-up', 'nav.money'],
  ['search.page.together', '/app/together', 'users', 'nav.together'],
  ['search.page.newGroup', '/app/together/new', 'user-plus', 'nav.together'],
  ...(FEATURES.wallet ? [['search.page.wallet', '/app/wallet', 'wallet', 'nav.wallet']] : []),
  ...(FEATURES.agent ? [['search.page.agent', '/app/agent', 'compass', 'nav.agent']] : []),
  ['search.page.inbox', '/app/inbox', 'inbox', 'nav.you'],
  ['search.page.privacy', '/app/privacy', 'shield-check', 'nav.you'],
  ['search.page.settings', '/app/settings', 'settings', 'nav.settings'],
  ['search.page.profile', '/app/settings/profile', 'circle-user', 'nav.settings'],
  ['search.page.notifications', '/app/settings/notifications', 'bell', 'nav.settings'],
  ['search.page.security', '/app/settings/security', 'shield', 'nav.settings'],
  ['search.page.data', '/app/settings/data', 'database', 'nav.settings'],
  ['search.page.family', '/app/settings/family', 'baby', 'nav.settings'],
  ['search.page.help', '/help', 'life-buoy', 'nav.help'],
];

let query = '';
let focusOnMount = false;
// Group details (members, who owes whom), so people and groups can be found by each other.
const groupDetails = new Map(); // id → { key, data|null }

function loadGroupDetails(onReady) {
  for (const group of (store.remote.groups.data?.groups || []).slice(0, 12)) {
    const key = `${group.id}:${group.myNet}`;
    if (groupDetails.get(group.id)?.key === key) continue;
    groupDetails.set(group.id, { key, data: null });
    api.groups.detail(group.id).then(data => { groupDetails.set(group.id, { key, data }); onReady(); }).catch(() => {});
  }
}

const detailOf = group => groupDetails.get(group.id)?.data || null;
const isActiveMember = (detail, userId) => (detail?.members || []).some(member => member.userId === userId && member.status === 'active');

/** "Kyoto trip. Owes you ¥1,033.82": the groups shared with a person, and what they owe in them. */
function personSub(user) {
  const me = currentUser()?.id;
  const shared = (store.remote.groups.data?.groups || []).filter(group => isActiveMember(detailOf(group), user.id));
  if (!shared.length) return user.name ? user.email : t('search.personSub');
  const names = shared.map(group => group.name).join(t('search.listSep'));
  let owed = 0;
  let unconverted = false;
  for (const group of shared) {
    for (const step of detailOf(group).settlePath || []) {
      const value = step.from === user.id && step.to === me ? step.amount : step.from === me && step.to === user.id ? -step.amount : 0;
      if (!value) continue;
      const home = convert(value, group.currency);
      if (home === null || home === undefined) unconverted = true; else owed += home;
    }
  }
  if (unconverted || Math.abs(owed) < 0.005) return names;
  return owed > 0 ? t('search.personOwesYou', { groups: names, amount: formatMoney(owed, homeCurrency()) }) : t('search.personYouOwe', { groups: names, amount: formatMoney(-owed, homeCurrency()) });
}

/** Other active members' names in a group, for matching and for its second line. */
function memberNames(group) {
  const me = currentUser()?.id;
  const users = sessionConfig()?.users || [];
  return (detailOf(group)?.members || []).filter(member => member.status === 'active' && member.userId !== me)
    .map(member => users.find(user => user.id === member.userId)?.name || String(member.email || '').split('@')[0]).filter(Boolean);
}

const has = (text, needle) => String(text || '').toLowerCase().includes(needle);

function find(q) {
  const needle = q.trim().toLowerCase();
  if (!needle) return { groups: [], total: 0 };
  const groups = [];
  const entries = L().sort(transactions().filter(txn => matchesText(txn, needle, { label: categoryLabel })));
  if (entries.length) {
    groups.push({
      key: 'entries', title: t('search.entries'), count: entries.length,
      items: entries.slice(0, ENTRY_LIMIT).map(txn => {
        const flow = L().flowOf(txn);
        return {
          href: `/app/money/entry/${encodeURIComponent(txn.id)}`, cat: `hz-cat--sm ${categoryClass(txn)}`, iconName: categoryIcon(txn.category, flow),
          title: txn.merchant, sub: t('search.entrySub', { date: formatDate(txn.date, 'medium'), category: categoryLabel(txn.category) }),
          end: amount(flow === 'transfer' ? -Math.abs(txn.amount) : txn.amount, txn.currency, { flow }),
        };
      }),
      more: entries.length > ENTRY_LIMIT ? { href: `/app/money?q=${encodeURIComponent(q.trim())}`, label: t('search.allEntries', { count: entries.length }) } : null,
    });
  }
  const accountsFound = accountBalances({ includeHidden: true }).filter(account => has(account.name, needle) || has(kindLabel(account.kind), needle));
  if (accountsFound.length) {
    groups.push({
      key: 'accounts', title: t('search.accounts'), count: accountsFound.length,
      items: accountsFound.map(account => ({
        href: `/app/money?account=${encodeURIComponent(account.name)}`, cat: 'hz-cat--sm hz-cat--tide', iconName: 'wallet-cards',
        title: account.name, sub: t('search.accountSub', { kind: kindLabel(account.kind), currency: account.currency }),
        end: html`<span class="hz-amount qz-amount" data-amount>${formatMoney(account.balance, account.currency)}</span>`,
      })),
    });
  }
  const counts = new Map();
  for (const txn of transactions()) { const key = `${L().flowOf(txn)}|${txn.category}`; counts.set(key, (counts.get(key) || 0) + 1); }
  const categories = (store.viewCategories || []).filter(category => !category.hidden && (has(category.label, needle) || has(categoryLabel(category.label), needle) || has(category.parent, needle) || has(categoryLabel(category.parent), needle)));
  if (categories.length) {
    groups.push({
      key: 'categories', title: t('search.categories'), count: categories.length,
      items: categories.map(category => {
        const key = `${category.flow}|${category.label}`;
        return {
          href: `/app/money?category=${encodeURIComponent(key)}`, cat: `hz-cat--sm${category.flow === 'income' ? ' hz-cat--in' : category.flow === 'transfer' ? ' hz-cat--tide' : ''}`, iconName: categoryIcon(category.label, category.flow),
          title: categoryLabel(category.label), sub: flowLabel(category.flow), end: html`<span class="small hz-muted">${t('search.entryCount', { count: counts.get(key) || 0 })}</span>`,
        };
      }),
    });
  }
  const me = currentUser();
  const people = (sessionConfig()?.users || []).filter(user => user.id !== me?.id && (has(user.name, needle) || has(user.email, needle)));
  if (people.length) {
    groups.push({
      key: 'people', title: t('search.people'), count: people.length,
      items: people.map(user => ({ href: '/app/together', avatar: avatar(user.name || user.email, { id: user.id, size: 'sm' }), title: user.name || user.email, sub: personSub(user) })),
    });
  }
  const groupList = (store.remote.groups.data?.groups || []).filter(group => has(group.name, needle) || memberNames(group).some(name => has(name, needle)));
  if (groupList.length) {
    groups.push({
      key: 'groups', title: t('search.groups'), count: groupList.length,
      items: groupList.map(group => ({ href: `/app/group/${encodeURIComponent(group.id)}`, avatar: avatar(group.name, { id: group.id, size: 'sm' }), title: group.name, sub: memberNames(group).length ? t('search.groupWith', { names: memberNames(group).join(t('search.listSep')), currency: group.currency }) : t('search.groupSub', { count: group.memberCount || 0, currency: group.currency }) })),
    });
  }
  const orgs = (store.remote.orgs.data?.organizations || []).filter(org => has(org.name, needle));
  if (orgs.length) {
    groups.push({
      key: 'communities', title: t('search.communities'), count: orgs.length,
      items: orgs.map(org => ({ href: `/app/community/${encodeURIComponent(org.id)}`, cat: 'hz-cat--sm hz-cat--community', iconName: 'heart-handshake', title: org.name, sub: t('search.communitySub') })),
    });
  }
  const pages = PAGES.filter(([key]) => has(t(key), needle));
  if (pages.length) {
    groups.push({
      key: 'pages', title: t('search.pages'), count: pages.length,
      items: pages.map(([key, href, iconName, section]) => ({ href, cat: 'hz-cat--sm hz-cat--tide', iconName, title: t(key), sub: t(section) })),
    });
  }
  return { groups, total: groups.reduce((sum, group) => sum + group.count, 0) };
}

function item(entry) {
  return html`<a class="hz-li" href="${entry.href}">${entry.avatar || html`<span class="hz-cat ${entry.cat}">${icon(entry.iconName)}</span>`}<span class="hz-li__main"><span class="hz-li__title">${entry.title}</span><span class="hz-li__sub">${entry.sub}</span></span><span class="hz-li__end">${entry.end || ''}${icon('chevron-right', { size: 'sm' })}</span></a>`;
}

function blank() {
  const recent = store.qz?.recent?.searches || [];
  if (!recent.length) return html`<p class="small hz-muted">${t('search.blankHelp')}</p>`;
  return html`<section style="display:flex;flex-direction:column;gap:8px" aria-labelledby="search-recent-h">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="heading" id="search-recent-h">${t('search.recent')}</h2><button class="hz-textbtn" type="button" data-action="clear-recent">${t('search.clearRecent')}</button></div>
    <div class="hz-card hz-card--flush" style="overflow:hidden">${recent.map(text => html`<button class="hz-li" type="button" data-run="${text}" style="width:100%;text-align:left;background:transparent;border-left:0;border-right:0;border-bottom:0;font:inherit;color:inherit;cursor:pointer">${icon('history')}<span class="hz-li__main"><span class="hz-li__title">${text}</span></span></button>`)}</div>
  </section>`;
}

function results() {
  const q = query.trim();
  if (!q) return blank();
  const { groups, total } = find(q);
  if (!total) {
    return html`<div class="hz-empty hz-pop-in"><span class="hz-cat hz-cat--lg">${icon('file-search')}</span>
      <p class="hz-empty__title">${t('search.noneTitle', { query: q })}</p>
      <p class="hz-empty__text">${t('search.noneText')}</p>
      ${FEATURES.agent ? html`<a class="hz-btn hz-btn--secondary" href="/app/agent?q=${encodeURIComponent(q)}">${icon('compass')}${t('search.askAgent', { name: agentName() })}</a>` : ''}</div>`;
  }
  return html`<span class="small hz-muted" role="status">${t('search.count', { count: total, query: q })}</span>
    ${groups.map(group => html`<section style="display:flex;flex-direction:column;gap:8px" aria-labelledby="search-${group.key}-h">
      <h2 class="heading" id="search-${group.key}-h" style="display:flex;gap:8px;align-items:center">${group.title}<span class="hz-count hz-count--quiet">${group.count}</span></h2>
      <div class="hz-card hz-card--flush" style="overflow:hidden">${group.items.slice(0, group.key === 'entries' ? ENTRY_LIMIT : GROUP_LIMIT).map(item)}</div>
      ${group.more ? html`<a class="hz-textbtn" href="${group.more.href}" style="align-self:flex-start">${group.more.label}${icon('chevron-right', { size: 'sm' })}</a>` : ''}
    </section>`)}`;
}

function tries() {
  const seen = new Set();
  for (const txn of L().sort(transactions())) {
    if (txn.merchant && txn.merchant !== '未命名交易') seen.add(txn.merchant);
    if (seen.size >= 5) break;
  }
  if (!seen.size) return '';
  return html`<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"><span class="small hz-muted" style="margin-right:4px">${t('search.try')}</span>${[...seen].map(text => html`<button class="hz-chip" type="button" data-run="${text}">${text}</button>`)}</div>`;
}

function syncUrl() {
  if (window.location.pathname !== '/app/search') return;
  const q = query.trim();
  window.history.replaceState(window.history.state, '', `/app/search${q ? `?q=${encodeURIComponent(q)}` : ''}`);
}

async function remember(text) {
  const q = text.trim();
  if (!q || store.qz?.recent?.searches?.[0] === q) return;
  const result = await store.commit(draft => {
    const list = Array.isArray(draft.qz.recent?.searches) ? draft.qz.recent.searches : [];
    draft.qz.recent = { ...draft.qz.recent, searches: [q, ...list.filter(item => item !== q)].slice(0, RECENT_LIMIT) };
  });
  if (!result.ok && result.error?.code !== 'busy') toast(commitErrorMessage(result.error) || t('error.saveFailed'), { kind: 'warn' });
}

// The palette uses the same local matches as the full search page. Typing
// never writes history or amounts to storage, and actions only open forms.
const ACTIONS = [
  ['search.out', '/app/new?flow=expense', 'arrow-up-right'],
  ['search.in', '/app/new?flow=income', 'arrow-down-left'],
  ['search.transfer', '/app/new?flow=transfer', 'arrow-up-down'],
  ['search.pending', '/app/money/review', 'list-checks'],
  ['search.import', '/app/import', 'file-down'],
  ['search.backup', '/app/settings/data', 'database'],
];

function commandList(text) {
  const needle = text.trim().toLowerCase();
  const actions = ACTIONS.filter(([key]) => t(key).toLowerCase().includes(needle)).map(([key, href, iconName]) =>
    ({ href, title: t(key), iconName, cat: 'hz-cat--sm hz-cat--tide' }));
  const matches = find(text);
  const groups = actions.length ? [{ title: t('search.quick'), items: actions }] : [];
  for (const group of matches.groups) {
    const items = group.items.filter(result => !actions.some(action => action.href === result.href)).slice(0, 5);
    if (items.length) groups.push({ title: group.title, items });
  }
  if (!groups.length) return html`<p role="status" class="qz-no-results">${t('search.noMatch')}</p>`;
  return html`${groups.map(group => html`<section class="qz-command-group" role="group" aria-label="${group.title}">
    <h2>${group.title}</h2>${group.items.map(item)}
  </section>`)}
    ${needle && matches.total ? item({ title: t('search.more'), href: `/app/search?q=${encodeURIComponent(text.trim())}`, iconName: 'search', cat: 'hz-cat--sm' }) : ''}`;
}

function palette() {
  return html`<div class="qz-command-field">${icon('search')}
    <input id="command-q" name="q" type="text" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="command-results" aria-label="${t('search.command')}" placeholder="${t('search.command')}" autocomplete="off" spellcheck="false">
    <button class="hz-btn hz-btn--ghost hz-btn--icon" type="button" data-panel-close aria-label="${t('action.close')}">${icon('x')}</button>
  </div>
  <div id="command-results" role="listbox" aria-label="${t('search.title')}" data-panel-scroll></div>
  <div class="qz-command-foot"><kbd>↑ ↓</kbd> ${t('search.move')} <kbd>↵</kbd> ${t('search.enter')} <kbd>Esc</kbd> ${t('search.close')}</div>`;
}

function mountPalette(root) {
  const input = root.querySelector('#command-q');
  const list = root.querySelector('#command-results');
  let links = [];
  let active = -1;
  const select = (index, scroll = false) => {
    links[active]?.setAttribute('aria-selected', 'false');
    active = index;
    if (!links[index]) { input.removeAttribute('aria-activedescendant'); return; }
    links[index].setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', links[index].id);
    if (scroll) links[index].scrollIntoView({ block: 'nearest' });
  };
  const update = () => {
    list.innerHTML = String(commandList(input.value));
    links = [...list.querySelectorAll('a')];
    links.forEach((link, i) => {
      link.id = `command-${i}`;
      link.tabIndex = -1;
      link.setAttribute('role', 'option');
      link.setAttribute('aria-selected', 'false');
    });
    list.scrollTop = 0;
    select(links.length ? 0 : -1);
  };
  update();
  input.addEventListener('input', event => { if (!event.isComposing) update(); });
  input.addEventListener('compositionend', update);
  input.addEventListener('keydown', event => {
    if (!links.length || event.isComposing) return;
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      select((active + (event.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length, true);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      links[active]?.click();
    }
  });
  list.addEventListener('pointermove', event => {
    const link = event.target.closest('a');
    if (link && event.pointerType === 'mouse' && link !== links[active]) select(links.indexOf(link));
  });
}

export default {
  title: () => t('search.title'),
  load(ctx) {
    if (ctx.panel) return;
    query = ctx.query.get('q') || '';
    focusOnMount = true;
    store.ensureRemote();
  },
  render(ctx) {
    if (ctx.panel) return palette();
    return html`<div style="width:100%;max-width:calc(var(--reading-max) + 80px);display:flex;flex-direction:column;gap:18px">
      <h1 class="hz-visually-hidden" id="qz-page-title" tabindex="-1">${t('search.title')}</h1>
      <form role="search" data-search novalidate>
        <label class="hz-search hz-search--lg" style="box-shadow:var(--shadow-sm)">${icon('search')}<input type="search" name="q" id="search-q" value="${query}" placeholder="${t('search.placeholder')}" aria-label="${t('search.label')}" autocomplete="off" enterkeyhint="search">${query ? html`<button class="hz-btn hz-btn--ghost hz-btn--icon hz-btn--sm" type="button" data-action="clear" aria-label="${t('search.clear')}">${icon('x')}</button>` : ''}</label>
      </form>
      <div data-tries>${tries()}</div>
      <div data-results style="display:flex;flex-direction:column;gap:18px">${results()}</div>
    </div>`;
  },
  mount(root, ctx) {
    if (ctx.panel) return mountPalette(root);
    const input = root.querySelector('#search-q');
    if (focusOnMount) {
      focusOnMount = false;
      setTimeout(() => { if (document.contains(input)) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); } }, 0);
    }
    const paint = () => {
      root.querySelector('[data-results]').innerHTML = String(results());
      root.querySelector('[data-tries]').innerHTML = String(tries());
      const clear = root.querySelector('[data-action="clear"]');
      if (Boolean(query) !== Boolean(clear)) { ctx.rerender(); focusEnd(); }
    };
    const focusEnd = () => {
      const field = root.querySelector('#search-q');
      if (!field) return;
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    };
    let timer = null;
    const run = text => { query = text; syncUrl(); ctx.rerender(); focusEnd(); };
    const refresh = () => { if (root.querySelector('[data-results]')) paint(); };
    loadGroupDetails(refresh);
    const offDetails = store.subscribe(() => loadGroupDetails(refresh));
    const offs = [
      on(root, 'input', '#search-q', (event, field) => {
        query = field.value;
        clearTimeout(timer);
        timer = setTimeout(() => { syncUrl(); paint(); }, 100);
      }),
      on(root, 'submit', '[data-search]', event => {
        event.preventDefault();
        clearTimeout(timer);
        const q = root.querySelector('#search-q').value;
        query = q;
        syncUrl();
        if (!q.trim()) return;
        remember(q);
        const first = find(q).groups[0]?.items[0];
        if (first) ctx.navigate(first.href);
        else paint();
      }),
      on(root, 'click', '[data-run]', (event, button) => run(button.dataset.run)),
      on(root, 'click', '[data-action="clear"]', () => run('')),
      on(root, 'click', '[data-action="clear-recent"]', async () => {
        const result = await store.commit(draft => { draft.qz.recent = { ...draft.qz.recent, searches: [] }; });
        toast(result.ok ? t('search.recentCleared') : (commitErrorMessage(result.error) || t('error.saveFailed')), { kind: result.ok ? 'ok' : 'warn' });
      }),
    ];
    return () => { clearTimeout(timer); offDetails(); offs.forEach(off => off()); };
  },
};
