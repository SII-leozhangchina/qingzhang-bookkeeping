// Connect an app — design: canvas/ImportConnect.dc.html. Honest version: no
// provider can be connected yet. "Tell me when it's ready" records interest in
// qz.connections ({ id, provider, status: 'waitlist', at }); this slice owns it.
import { t, register, formatDate } from '../../../shared/i18n.js';
import { html, icon, pageHead, notice, status, on, toast, ensureStylesheet } from '../../ui.js';
import { store, commitErrorMessage } from '../../store.js';
import { newId } from '../../model.js';
import { backLink } from './shared.js';
import strings from './connect.i18n.js';

register(strings);

const PROVIDERS = [
  { id: 'open-banking', kind: 'bank', icon: 'landmark', name: 'importConnect.pOpenBanking', text: 'importConnect.pOpenBankingText', instead: 'importConnect.insteadBank' },
  { id: 'wechat-pay', kind: 'wallet', icon: 'smartphone', name: 'importConnect.pWechat', text: 'importConnect.pWechatText', instead: 'importConnect.insteadWechat' },
  { id: 'alipay', kind: 'wallet', icon: 'wallet', name: 'importConnect.pAlipay', text: 'importConnect.pAlipayText', instead: 'importConnect.insteadAlipay' },
  { id: 'travel', kind: 'travel', icon: 'plane', name: 'importConnect.pTravel', text: 'importConnect.pTravelText', instead: 'importConnect.insteadTravel' },
];
const KINDS = [['all', 'importConnect.kindAll'], ['bank', 'importConnect.kindBank'], ['wallet', 'importConnect.kindWallet'], ['travel', 'importConnect.kindTravel']];
const MAX_CONNECTIONS = 50;

let kind = 'all';
let selected = PROVIDERS[0].id;
let saving = false;

const waitlisted = provider => (store.qz?.connections || []).find(item => item.provider === provider && item.status === 'waitlist');

async function toggleWaitlist(provider, ctx) {
  if (saving) return;
  saving = true;
  ctx.rerender();
  const joined = Boolean(waitlisted(provider.id));
  const result = await store.commit(draft => {
    const list = Array.isArray(draft.qz.connections) ? draft.qz.connections : [];
    draft.qz.connections = joined
      ? list.filter(item => !(item.provider === provider.id && item.status === 'waitlist'))
      : [...list.filter(item => item.provider !== provider.id), { id: newId('conn'), provider: provider.id, status: 'waitlist', at: new Date().toISOString() }].slice(-MAX_CONNECTIONS);
  });
  saving = false;
  if (result.ok) toast(t(joined ? 'importConnect.leftToast' : 'importConnect.joinedToast', { name: t(provider.name) }));
  else toast(commitErrorMessage(result.error), { kind: 'warn' });
  ctx.rerender();
}

function detail(provider) {
  const entry = waitlisted(provider.id);
  return html`<aside class="hz-card" style="display:flex;flex-direction:column;gap:16px;align-self:start" aria-labelledby="cn-sel-h">
    <div style="display:flex;gap:12px;align-items:center">
      <span class="hz-cat">${icon(provider.icon)}</span>
      <span style="display:flex;flex-direction:column;gap:2px"><span class="heading" id="cn-sel-h">${t(provider.name)}</span><span class="small hz-muted">${t(provider.text)}</span></span>
    </div>
    ${notice('info', t('importConnect.notYetLead', { name: t(provider.name) }), t('importConnect.notYetText'))}
    <div class="hz-consent__cols">
      <div class="hz-consent__col hz-consent__col--share"><span class="label">${t('importConnect.wouldSee')}</span>
        <span class="hz-consent__item">${icon('check')}${t('importConnect.seeEntries')}</span>
        <span class="hz-consent__item">${icon('check')}${t('importConnect.seeBalances')}</span>
      </div>
      <div class="hz-consent__col hz-consent__col--keep"><span class="label">${t('importConnect.wouldNot')}</span>
        <span class="hz-consent__item">${icon('lock')}${t('importConnect.notMove')}</span>
        <span class="hz-consent__item">${icon('lock')}${t('importConnect.notPassword')}</span>
      </div>
    </div>
    <p class="small hz-muted">${t(provider.instead)}</p>
    <a class="hz-btn hz-btn--primary hz-btn--block" href="/app/import/upload">${icon('file-up')}${t('importConnect.uploadInstead')}</a>
    ${entry ? html`<div class="hz-notice hz-notice--ok" role="status">${icon('circle-check')}<span><strong>${t('importConnect.onListLead')}</strong> ${t('importConnect.onListText', { date: formatDate(entry.at, 'medium') })}</span></div>` : ''}
    <button class="hz-btn hz-btn--secondary hz-btn--block" type="button" data-action="waitlist" ${saving ? 'disabled' : ''}>${icon(entry ? 'bell-off' : 'bell')}${saving ? t('importConnect.saving') : t(entry ? 'importConnect.leave' : 'importConnect.join')}</button>
    <p class="small hz-muted">${t('importConnect.listHonest')}</p>
  </aside>`;
}

export default {
  title: () => t('importConnect.title'),
  render() {
    if (!store.ledger) return '';
    const list = PROVIDERS.filter(provider => kind === 'all' || provider.kind === kind);
    const current = PROVIDERS.find(provider => provider.id === selected) || PROVIDERS[0];
    return html`<div class="qz-import" style="display:flex;flex-direction:column;gap:22px;min-width:0">
      ${backLink('/app/import', t('importConnect.back'))}
      ${pageHead({ title: t('importConnect.title'), subtitle: t('importConnect.subtitle') })}
      <div style="display:flex;gap:8px;flex-wrap:wrap" role="radiogroup" aria-label="${t('importConnect.kindLabel')}">
        ${KINDS.map(([value, key]) => html`<button class="hz-chip ${kind === value ? 'is-active' : ''}" type="button" role="radio" aria-checked="${kind === value ? 'true' : 'false'}" id="cn-kind-${value}" data-kind="${value}" style="min-height:44px">${t(key)}</button>`)}
      </div>
      <div class="hz-pair">
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(min(260px,100%),1fr));gap:10px;align-content:start">
          ${list.map(provider => html`<button class="hz-choice hz-choice--compact ${provider.id === current.id ? 'is-selected' : ''}" type="button" id="cn-p-${provider.id}" data-provider="${provider.id}" aria-pressed="${provider.id === current.id ? 'true' : 'false'}">
            <span class="hz-cat hz-cat--sm">${icon(provider.icon)}</span>
            <span class="hz-choice__body"><span class="label">${t(provider.name)}</span><span class="small hz-muted">${t(provider.text)}</span></span>
            ${waitlisted(provider.id) ? status('info', t('importConnect.statusListed'), 'bell') : status('neutral', t('importConnect.statusNotYet'), 'clock')}
          </button>`)}
          <div class="hz-empty" style="padding:24px 16px;grid-column:1 / -1">
            <span class="hz-empty__title">${t('importConnect.notListedTitle')}</span>
            <span class="hz-empty__text">${t('importConnect.notListedText')}</span>
            <a class="hz-btn hz-btn--secondary" href="/app/import/upload">${t('importConnect.uploadStatement')}</a>
          </div>
        </div>
        ${detail(current)}
      </div>
    </div>`;
  },
  mount(root, ctx) {
    ensureStylesheet('/qz/app/pages/import/import.css');
    const offs = [
      on(root, 'click', '[data-kind]', (event, button) => {
        kind = button.dataset.kind;
        const visible = PROVIDERS.filter(provider => kind === 'all' || provider.kind === kind);
        if (!visible.some(provider => provider.id === selected)) selected = visible[0]?.id || selected;
        ctx.rerender();
      }),
      on(root, 'click', '[data-provider]', (event, button) => { selected = button.dataset.provider; ctx.rerender(); }),
      on(root, 'click', '[data-action="waitlist"]', () => toggleWaitlist(PROVIDERS.find(provider => provider.id === selected) || PROVIDERS[0], ctx)),
    ];
    return () => offs.forEach(off => off());
  },
};
