// Start a group — design: canvas/NewGroup.dc.html (flow layout).
// name (1–40), what it's for (trip/home/event/gift/other), main currency (3 letters,
// default home currency), people to invite by email → api.groups.create, then
// api.groups.invite per email → show the 6-digit code with copy and share → open it.
// The design's "Settle in digital dollars" switch is left out: groups have no such setting.

import { t, register } from '../../../shared/i18n.js';
import { html, icon, avatar, notice, on, setFieldError, copyText, toast, announce } from '../../ui.js';
import { flowTop } from '../../layout.js';
import { api } from '../../api.js';
import { store } from '../../store.js';
import { homeCurrency } from '../../money.js';
import { KINDS, kindLongLabel, currencyCodes, currencyName, meEmail, plainName, meId, isUnavailable, joinLink, shareOrCopy, unavailableNotice } from './_together-shared.js';
import strings from './new-group.i18n.js';

register(strings);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PRESETS = [
  { id: 'trip', kind: 'trip', icon: 'plane', label: 'newGroup.preset.trip', sample: 'newGroup.presetSample.trip' },
  { id: 'couple', kind: 'other', icon: 'heart', label: 'newGroup.preset.couple', sample: 'newGroup.presetSample.couple' },
  { id: 'home', kind: 'home', icon: 'house', label: 'newGroup.preset.home', sample: 'newGroup.presetSample.home' },
  { id: 'event', kind: 'event', icon: 'utensils', label: 'newGroup.preset.event', sample: 'newGroup.presetSample.event' },
  { id: 'gift', kind: 'gift', icon: 'gift', label: 'newGroup.preset.gift', sample: 'newGroup.presetSample.gift' },
];

let draft = null;     // { preset, name, myNick, kind, currency, virtuals: [], typedVirtual, emails: [], typed }
let created = null;   // { id, name, inviteCode, kind, currency, virtualCount, invited: [], failed: [{email, message}] }
let problem = '';     // last create error (shown above the button)

const defaultMyNick = () => String(store.qz?.profile?.preferredName || store.qz?.profile?.displayName || '').trim().slice(0, 30);
const fresh = () => ({ preset: 'trip', name: '', myNick: defaultMyNick(), kind: 'trip', currency: homeCurrency(), virtuals: [], typedVirtual: '', emails: [], typed: '' });

function virtualChips() {
  return draft.virtuals.map((nick, index) => html`<span class="hz-chip" style="cursor:default;padding:0 4px 0 6px;max-width:100%">${avatar(nick, { id: `v:${nick}`, size: 'xs' })}<span style="overflow:hidden;text-overflow:ellipsis">${nick}</span><span class="small hz-muted" style="font-size:11px">${t('newGroup.virtualBadge')}</span><button class="hz-btn hz-btn--ghost hz-btn--icon" type="button" data-action="remove-virtual" data-index="${index}" aria-label="${t('newGroup.removePerson', { email: nick })}" style="min-height:32px;width:32px;padding:0">${icon('x', { size: 'sm' })}</button></span>`);
}

function chips() {
  return draft.emails.map((email, index) => html`<span class="hz-chip" style="cursor:default;padding:0 4px 0 4px;max-width:100%">${avatar(email, { id: email, size: 'xs' })}<span style="overflow:hidden;text-overflow:ellipsis">${email}</span><button class="hz-btn hz-btn--ghost hz-btn--icon" type="button" data-action="remove-email" data-index="${index}" aria-label="${t('newGroup.removePerson', { email })}" style="min-height:32px;width:32px;padding:0">${icon('x', { size: 'sm' })}</button></span>`);
}

function previewAvatars() {
  const meLabel = draft.myNick.trim() || plainName(meId());
  const peers = [...draft.virtuals.map(n => ({ label: n, id: `v:${n}` })), ...draft.emails.map(e => ({ label: e, id: e }))];
  return html`${avatar(meLabel, { self: true, size: 'sm' })}${peers.slice(0, 5).map(p => avatar(p.label, { id: p.id, size: 'sm' }))}`;
}

function samplePlaceholder() {
  const preset = PRESETS.find(item => item.id === draft.preset);
  return preset ? t(preset.sample) : t('newGroup.namePlaceholder');
}

function preview() {
  const count = draft.virtuals.length + draft.emails.length + 1;
  return html`<div class="hz-card" style="display:flex;flex-direction:column;gap:14px;box-shadow:var(--shadow-float)">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px"><span style="display:flex;flex-direction:column;gap:4px;min-width:0"><span class="title-sm" data-preview="name" style="overflow-wrap:anywhere">${draft.name.trim() || samplePlaceholder()}</span><span class="small hz-muted" data-preview="meta">${t('newGroup.previewMeta', { kind: kindLongLabel(draft.kind), currency: draft.currency })}</span></span><span class="hz-avatars" data-preview="avatars">${previewAvatars()}</span></div>
    <span class="hz-scope hz-scope--shared" style="align-self:flex-start" data-preview="count">${icon('users')}${t('newGroup.previewCount', { count })}</span>
    <div class="hz-consent__cols" style="grid-template-columns:1fr">
      <div class="hz-consent__col hz-consent__col--share"><span class="label">${t('newGroup.membersSee')}</span><span class="hz-consent__item">${icon('check')}${t('newGroup.seeEntries')}</span><span class="hz-consent__item">${icon('check')}${t('newGroup.seeWho')}</span></div>
      <div class="hz-consent__col hz-consent__col--keep"><span class="label">${t('newGroup.neverShown')}</span><span class="hz-consent__item">${icon('lock')}${t('newGroup.neverItems')}</span></div>
    </div>
  </div>`;
}

function formView() {
  const codes = currencyCodes();
  if (!codes.includes(draft.currency)) codes.unshift(draft.currency);
  const groupsOff = store.remote.groups.status === 'unavailable';
  return html`<form id="new-group-form" novalidate style="width:100%;max-width:1000px;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(420px,100%),1fr));gap:36px;align-items:start">
    <div style="display:flex;flex-direction:column;gap:22px">
      ${groupsOff ? unavailableNotice() : ''}
      <div class="hz-field" style="gap:8px"><span class="hz-label">${t('newGroup.presetsLabel')}</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap" data-slot="presets">
          ${PRESETS.map(p => html`<button class="hz-chip${draft.preset === p.id ? ' is-active' : ''}" type="button" data-action="preset" data-preset="${p.id}">${icon(p.icon, { size: 'sm' })}${t(p.label)}</button>`)}
        </div>
      </div>
      <fieldset class="hz-field" style="gap:10px;border:0;padding:0;margin:0"><legend class="hz-label" style="padding:0;margin-bottom:10px">${t('newGroup.kindLabel')}</legend>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(140px,100%),1fr));gap:8px">
          ${KINDS.map(kind => html`<label class="hz-choice hz-choice--compact${kind.value === draft.kind ? ' is-selected' : ''}" style="flex-direction:column;align-items:flex-start;gap:8px;padding:14px"><input class="hz-visually-hidden" type="radio" name="kind" value="${kind.value}" ${kind.value === draft.kind ? html`checked` : ''}>${icon(kind.icon, { size: 'lg' })}<span class="label">${kindLongLabel(kind.value)}</span></label>`)}
        </div>
      </fieldset>
      <label class="hz-field"><span class="hz-label">${t('newGroup.name')}</span><input class="hz-input" name="name" maxlength="40" autocomplete="off" value="${draft.name}" placeholder="${samplePlaceholder()}" required><span class="hz-hint">${t('newGroup.nameHint')}</span></label>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:12px">
        <label class="hz-field"><span class="hz-label">${t('newGroup.myNick')}</span><input class="hz-input" name="myNick" maxlength="30" autocomplete="off" value="${draft.myNick}" placeholder="${t('newGroup.myNickPlaceholder')}"><span class="hz-hint">${t('newGroup.myNickHint')}</span></label>
        <label class="hz-field"><span class="hz-label">${t('newGroup.currency')}</span><select class="hz-select" name="currency">${codes.map(code => html`<option value="${code}" ${code === draft.currency ? html`selected` : ''}>${currencyName(code)}</option>`)}</select><span class="hz-hint">${t('newGroup.currencyHint')}</span></label>
      </div>
      <div class="hz-field" style="gap:10px"><label class="hz-label" for="new-group-virtual">${t('newGroup.virtualLabel')}</label>
        <div style="display:flex;gap:8px"><input class="hz-input" id="new-group-virtual" name="virtualName" type="text" autocomplete="off" placeholder="${t('newGroup.virtualPlaceholder')}" value="${draft.typedVirtual}" style="flex:1;min-width:0"><button class="hz-btn hz-btn--secondary hz-btn--lg" type="button" data-action="add-virtual">${t('action.add')}</button></div>
        <span class="hz-hint">${t('newGroup.virtualHint')}</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap" data-slot="virtual-chips" aria-live="polite">${virtualChips()}</div>
      </div>
      <div class="hz-field" style="gap:10px"><label class="hz-label" for="new-group-email">${t('newGroup.invite')}</label>
        <div style="display:flex;gap:8px"><input class="hz-input" id="new-group-email" name="email" type="email" inputmode="email" autocomplete="off" placeholder="${t('newGroup.invitePlaceholder')}" value="${draft.typed}" style="flex:1;min-width:0"><button class="hz-btn hz-btn--secondary hz-btn--lg" type="button" data-action="add-email">${t('action.add')}</button></div>
        <span class="hz-hint">${t('newGroup.inviteHint')}</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap" data-slot="chips" aria-live="polite">${chips()}</div>
      </div>
    </div>
    <aside style="display:flex;flex-direction:column;gap:12px;position:sticky;top:24px">
      <span class="small hz-muted">${t('newGroup.previewTitle')}</span>
      <div data-slot="preview">${preview()}</div>
      <div data-slot="problem">${problem ? notice('danger', '', problem) : ''}</div>
      <button class="hz-btn hz-btn--primary hz-btn--lg hz-btn--block" type="submit" data-slot="submit" ${groupsOff ? html`disabled` : ''}>${draft.emails.length ? t('newGroup.createInvite') : t('newGroup.create')}</button>
    </aside>
  </form>`;
}

function doneView() {
  const link = joinLink(created.id, created.inviteCode);
  const code = `${created.inviteCode.slice(0, 3)} ${created.inviteCode.slice(3)}`;
  const summaryLines = [
    created.virtualCount ? t('newGroup.readyVirtual', { count: created.virtualCount }) : '',
    created.invited.length ? t('newGroup.readyInvited', { count: created.invited.length }) : '',
  ].filter(Boolean);
  return html`<section class="hz-card hz-pop-in" style="width:100%;max-width:560px;display:flex;flex-direction:column;gap:18px;box-shadow:var(--shadow-float)" aria-labelledby="new-group-done-h">
    <div style="display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center">
      <span class="hz-cat hz-cat--lg hz-cat--in">${icon('circle-check')}</span>
      <h1 class="headline" id="new-group-done-h" style="font-size:30px;line-height:36px">${t('newGroup.readyTitle', { name: created.name })}</h1>
      <p class="hz-muted">${summaryLines.length ? summaryLines.join(' ') : t('newGroup.readyNoInvites')}</p>
    </div>
    ${created.failed.length ? notice('warn', t('newGroup.inviteFailedLead', { count: created.failed.length }), created.failed.map(item => `${item.email}: ${item.message}`).join(' · ')) : ''}
    <div style="display:flex;flex-direction:column;gap:8px">
      <span class="hz-label">${t('newGroup.codeLabel')}</span>
      <div class="hz-address"><span style="font:600 26px/34px var(--font-sans);letter-spacing:.18em;font-variant-numeric:tabular-nums" aria-label="${t('newGroup.codeAria', { code: created.inviteCode.split('').join(' ') })}">${code}</span><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-action="copy-code">${icon('copy')}${t('action.copy')}</button></div>
      <span class="hz-hint">${t('newGroup.codeHint')}</span>
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap">
      <button class="hz-btn hz-btn--secondary" type="button" data-action="share" data-link="${link}">${icon('share-2')}${t('newGroup.shareLink')}</button>
      <a class="hz-btn hz-btn--primary" href="/app/group/${encodeURIComponent(created.id)}" style="flex:1">${t('newGroup.open')}</a>
    </div>
  </section>`;
}

function updatePreview(root) {
  const slot = root.querySelector('[data-slot="preview"]');
  if (slot) slot.innerHTML = String(preview());
  const submit = root.querySelector('[data-slot="submit"]');
  if (submit) submit.textContent = draft.emails.length ? t('newGroup.createInvite') : t('newGroup.create');
}

function addVirtual(root) {
  const form = root.querySelector('#new-group-form');
  const input = form.elements.virtualName;
  const rawValue = input.value.trim();
  if (!rawValue) { setFieldError(form, 'virtualName', t('newGroup.virtualEmpty')); return false; }
  const parts = rawValue.split(/[,，、;；]+/).map(s => s.trim()).filter(Boolean);
  if (!parts.length) { setFieldError(form, 'virtualName', t('newGroup.virtualEmpty')); return false; }
  for (const part of parts) {
    if (part.length > 30) { setFieldError(form, 'virtualName', t('newGroup.virtualInvalid')); return false; }
    if (draft.virtuals.some(v => v.toLowerCase() === part.toLowerCase())) {
      setFieldError(form, 'virtualName', t('newGroup.virtualTwice'));
      return false;
    }
  }
  if (draft.virtuals.length + parts.length > 30) { setFieldError(form, 'virtualName', t('newGroup.emailMany')); return false; }
  setFieldError(form, 'virtualName', '');
  draft.virtuals.push(...parts);
  draft.typedVirtual = '';
  input.value = '';
  root.querySelector('[data-slot="virtual-chips"]').innerHTML = String(virtualChips());
  updatePreview(root);
  announce(t('newGroup.added', { email: parts.join('、') }));
  input.focus();
  return true;
}

function addEmail(root) {
  const form = root.querySelector('#new-group-form');
  const input = form.elements.email;
  const email = input.value.trim().toLowerCase();
  if (!email) { setFieldError(form, 'email', t('newGroup.emailEmpty')); return false; }
  if (!EMAIL.test(email)) { setFieldError(form, 'email', t('newGroup.emailInvalid')); return false; }
  if (email === meEmail()) { setFieldError(form, 'email', t('newGroup.emailSelf')); return false; }
  if (draft.emails.includes(email)) { setFieldError(form, 'email', t('newGroup.emailTwice')); return false; }
  if (draft.emails.length >= 30) { setFieldError(form, 'email', t('newGroup.emailMany')); return false; }
  setFieldError(form, 'email', '');
  draft.emails.push(email);
  draft.typed = '';
  input.value = '';
  root.querySelector('[data-slot="chips"]').innerHTML = String(chips());
  updatePreview(root);
  announce(t('newGroup.added', { email }));
  input.focus();
  return true;
}

async function create(root, button) {
  const form = root.querySelector('#new-group-form');
  const name = draft.name.trim();
  let bad = false;
  if (!name || name.length > 40) { setFieldError(form, 'name', t('newGroup.nameInvalid')); bad = true; } else setFieldError(form, 'name', '');
  if (!/^[A-Z]{3}$/.test(draft.currency)) { setFieldError(form, 'currency', t('newGroup.currencyInvalid')); bad = true; }
  if (form.elements.virtualName?.value.trim()) {
    if (!addVirtual(root)) bad = true;
  } else if (form.elements.virtualName) {
    setFieldError(form, 'virtualName', '');
  }
  // A typed but not added address is almost always meant to be invited.
  if (form.elements.email.value.trim()) {
    if (!addEmail(root)) bad = true;
  } else {
    setFieldError(form, 'email', '');
  }
  if (bad) { form.querySelector('[aria-invalid="true"]')?.focus(); return; }
  button.disabled = true;
  button.textContent = t('newGroup.creating');
  const slot = root.querySelector('[data-slot="problem"]');
  slot.innerHTML = '';
  let group;
  try {
    group = await api.groups.create({ name, kind: draft.kind, currency: draft.currency, virtualMembers: draft.virtuals });
  } catch (error) {
    problem = isUnavailable(error) ? t('newGroup.unavailable') : error?.userMessage || t('error.generic');
    slot.innerHTML = String(notice('danger', '', problem));
    button.disabled = false;
    button.textContent = draft.emails.length ? t('newGroup.createInvite') : t('newGroup.create');
    return;
  }
  const myNick = draft.myNick.trim();
  if (myNick) {
    try { await api.groups.updateMemberName(group.id, meId(), myNick); } catch { /* optional */ }
    if (!store.qz?.profile?.displayName && !store.qz?.profile?.preferredName) {
      store.commit(ledger => {
        ledger.qz = ledger.qz || {};
        ledger.qz.profile = ledger.qz.profile || {};
        ledger.qz.profile.displayName = myNick;
      }).catch(() => {});
    }
  }
  const invited = [];
  const failed = [];
  for (const email of draft.emails) {
    try { await api.groups.invite(group.id, email); invited.push(email); }
    catch (error) { failed.push({ email, message: error?.userMessage || t('error.generic') }); }
  }
  created = { ...group, virtualCount: draft.virtuals.length, invited, failed };
  problem = '';
  store.refreshGroups();
  toast(t('newGroup.createdToast', { name: group.name }));
  return true;
}

export default {
  title: () => t('newGroup.title'),
  load() {
    draft = fresh();
    created = null;
    problem = '';
    store.ensureRemote();
  },
  render() {
    if (!draft) draft = fresh();
    return html`${flowTop({ title: t('newGroup.title'), closeHref: created ? `/app/group/${encodeURIComponent(created.id)}` : '/app/together', heading: !created })}
      <main class="hz-flow__body">${created ? doneView() : formView()}</main>`;
  },
  mount(root, ctx) {
    const offs = [
      on(root, 'click', '[data-action="preset"]', (event, button) => {
        const preset = PRESETS.find(item => item.id === button.dataset.preset);
        if (!preset) return;
        draft.preset = preset.id;
        draft.kind = preset.kind;
        root.querySelectorAll('[data-action="preset"]').forEach(chip => chip.classList.toggle('is-active', chip.dataset.preset === preset.id));
        root.querySelectorAll('input[name="kind"]').forEach(radio => {
          radio.checked = radio.value === preset.kind;
          radio.closest('.hz-choice')?.classList.toggle('is-selected', radio.checked);
        });
        const nameInput = root.querySelector('input[name="name"]');
        if (nameInput) nameInput.placeholder = samplePlaceholder();
        updatePreview(root);
      }),
      on(root, 'input', 'input[name="name"]', (event, input) => {
        draft.name = input.value;
        const form = root.querySelector('#new-group-form');
        if (form) setFieldError(form, 'name', '');
        const node = root.querySelector('[data-preview="name"]');
        if (node) node.textContent = draft.name.trim() || samplePlaceholder();
      }),
      on(root, 'input', 'input[name="myNick"]', (event, input) => {
        draft.myNick = input.value;
        updatePreview(root);
      }),
      on(root, 'input', 'input[name="virtualName"]', (event, input) => {
        draft.typedVirtual = input.value;
        const form = root.querySelector('#new-group-form');
        if (form) setFieldError(form, 'virtualName', '');
      }),
      on(root, 'input', 'input[name="email"]', (event, input) => {
        draft.typed = input.value;
        const form = root.querySelector('#new-group-form');
        if (form) setFieldError(form, 'email', '');
      }),
      on(root, 'change', 'input[name="kind"]', (event, input) => {
        draft.kind = input.value;
        const match = PRESETS.find(item => item.kind === draft.kind);
        draft.preset = match ? match.id : '';
        root.querySelectorAll('[data-action="preset"]').forEach(chip => chip.classList.toggle('is-active', chip.dataset.preset === draft.preset));
        root.querySelectorAll('input[name="kind"]').forEach(radio => radio.closest('.hz-choice')?.classList.toggle('is-selected', radio.checked));
        const nameInput = root.querySelector('input[name="name"]');
        if (nameInput) nameInput.placeholder = samplePlaceholder();
        updatePreview(root);
      }),
      on(root, 'change', 'select[name="currency"]', (event, select) => { draft.currency = select.value; updatePreview(root); }),
      on(root, 'keydown', 'input[name="virtualName"]', event => { if (event.key === 'Enter') { event.preventDefault(); addVirtual(root); } }),
      on(root, 'click', '[data-action="add-virtual"]', () => addVirtual(root)),
      on(root, 'click', '[data-action="remove-virtual"]', (event, button) => {
        const [nick] = draft.virtuals.splice(Number(button.dataset.index), 1);
        root.querySelector('[data-slot="virtual-chips"]').innerHTML = String(virtualChips());
        updatePreview(root);
        announce(t('newGroup.removed', { email: nick }));
        root.querySelector('input[name="virtualName"]')?.focus();
      }),
      on(root, 'keydown', 'input[name="email"]', event => { if (event.key === 'Enter') { event.preventDefault(); addEmail(root); } }),
      on(root, 'click', '[data-action="add-email"]', () => addEmail(root)),
      on(root, 'click', '[data-action="remove-email"]', (event, button) => {
        const [email] = draft.emails.splice(Number(button.dataset.index), 1);
        root.querySelector('[data-slot="chips"]').innerHTML = String(chips());
        updatePreview(root);
        announce(t('newGroup.removed', { email }));
        root.querySelector('input[name="email"]')?.focus();
      }),
      on(root, 'submit', '#new-group-form', async event => {
        event.preventDefault();
        const button = root.querySelector('[data-slot="submit"]');
        if (button.disabled) return;
        if (await create(root, button)) {
          ctx.rerender();
          root.querySelector('#new-group-done-h')?.focus?.();
        }
      }),
      on(root, 'click', '[data-action="copy-code"]', () => copyText(created.inviteCode)),
      on(root, 'click', '[data-action="share"]', async (event, button) => {
        const result = await shareOrCopy({ title: created.name, text: t('newGroup.shareText', { name: created.name, code: created.inviteCode }), url: button.dataset.link });
        if (result === 'copied') toast(t('newGroup.linkCopied'));
        else if (result === 'failed') toast(t('error.generic'), { kind: 'warn' });
      }),
    ];
    return () => offs.forEach(off => off());
  },
  live: false,
};
