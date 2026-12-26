// Identity.dc.html — four interactive simulation steps without sensitive inputs.
import { register, t } from '../../../shared/i18n.js';
import { currentUser } from '../../../shared/session.js';
import { formValues, html, icon, notice, on, raw, sandboxNotice, segmented, status, toast } from '../../ui.js';
import { commitErrorMessage, store } from '../../store.js';
import { preferredName } from '../../money.js';
import { DOCUMENT_TYPES, IDENTITY_REGIONS, usableWallet, verifySandboxIdentity } from '../../../lib/sandbox-wallet.js';
import { flowBody, requiresWallet, walletHref, walletState } from './shared.js';
import strings from './identity.i18n.js';

register(strings);

const steps = [1, 2, 3, 4];
const title = () => t('walletIdentity.title');
const countryLabel = code => t(`walletIdentity.country.${code}`);
const docLabel = documentType => t(`walletIdentity.doc.${documentType}`);
const ctas = ['walletIdentity.continue', 'walletIdentity.usePhoto', 'walletIdentity.useSelfie', 'walletIdentity.confirm'];

function stepHeader(step) {
  return html`<header class="hz-flow__top">
    ${step === 1 ? html`<a class="hz-btn hz-btn--ghost hz-btn--icon" href="${walletHref}" aria-label="${t('walletFlow.back')}">${icon('arrow-left')}</a>`
      : html`<button type="button" class="hz-btn hz-btn--ghost hz-btn--icon" data-identity-step="${step - 1}" aria-label="${t('action.back')}">${icon('arrow-left')}</button>`}
    <div style="flex:1;max-width:440px;display:flex;flex-direction:column;gap:8px">
      <span class="small hz-muted" style="text-align:center" id="qz-page-title" tabindex="-1">${t('layout.stepLabel', { step, total: 4, label: t(`walletIdentity.step.${step}`) })}</span>
      <div class="hz-steps" aria-hidden="true">${steps.map(n => html`<span class="${n < step ? 'is-done' : n === step ? 'is-current' : ''}"></span>`)}</div>
    </div>
    <a class="hz-btn hz-btn--ghost" href="${walletHref}">${t('action.finishLater')}</a>
  </header>`;
}

function stepDetails(data) {
  return html`<div class="hz-panel-in" style="display:flex;flex-direction:column;gap:18px">
    <h2 class="title-sm" tabindex="-1" data-identity-heading>${t('walletIdentity.step.1')}</h2>
    <div class="hz-field"><span class="hz-label">${t('walletIdentity.account')}</span><span style="overflow-wrap:anywhere">${preferredName(currentUser()) || currentUser()?.email || t('brand.name')}</span></div>
    <label class="hz-field"><span class="hz-label">${t('walletIdentity.region')}</span><select class="hz-select" name="country" required>
      ${IDENTITY_REGIONS.map(code => html`<option value="${code}" ${code === data.country ? raw('selected') : ''}>${countryLabel(code)}</option>`)}
    </select></label>
  </div>`;
}

function stepPhoto(data) {
  const options = DOCUMENT_TYPES.map(value => ({ value, label: docLabel(value) }));
  return html`<div class="hz-panel-in" style="display:flex;flex-direction:column;gap:18px">
    <h2 class="title-sm" tabindex="-1" data-identity-heading>${t('walletIdentity.photo')}</h2>
    ${segmented('documentType', data.documentType, options, { label: t('walletIdentity.documentType') })}
    <div style="position:relative;aspect-ratio:1.586;border-radius:var(--radius-lg);background:#0b2a33;display:grid;place-items:center;overflow:hidden">
      <div style="width:78%;aspect-ratio:1.586;border-radius:14px;border:2px dashed rgba(255,255,255,.55);display:grid;place-items:center;color:#cfe2e6;text-align:center;padding:12px">
        <span style="display:flex;flex-direction:column;align-items:center;gap:8px">${icon('id-card', { size: 'xl' })}<span class="label" data-wallet-doc-frame>${t('walletIdentity.documentFrame', { document: docLabel(data.documentType) })}</span></span>
      </div>
    </div>
    <p class="hz-muted" style="margin:0">${t('walletIdentity.photoSim')}</p>
  </div>`;
}

function stepSelfie() {
  return html`<div class="hz-panel-in" style="display:flex;flex-direction:column;gap:18px;align-items:center;text-align:center">
    <h2 class="title-sm" style="align-self:stretch;text-align:start" tabindex="-1" data-identity-heading>${t('walletIdentity.selfie')}</h2>
    <div style="width:min(220px,100%);aspect-ratio:11/14;border-radius:50%;border:3px solid var(--tide);background:var(--surface-sunken);display:grid;place-items:center;color:var(--ink-muted)">${icon('scan-face', { size: 'xl' })}</div>
    <p class="hz-muted" style="max-width:420px;margin:0">${t('walletIdentity.selfieSim')}</p>
  </div>`;
}

function stepReview(data) {
  const rows = [
    ['user', t('walletIdentity.region'), countryLabel(data.country), 'walletIdentity.change'],
    ['id-card', docLabel(data.documentType), t('walletIdentity.simulated'), 'walletIdentity.retake'],
    ['scan-face', t('walletIdentity.step.3'), t('walletIdentity.simulated'), 'walletIdentity.retake'],
  ];
  return html`<div class="hz-panel-in" style="display:flex;flex-direction:column;gap:16px">
    <h2 class="title-sm" tabindex="-1" data-identity-heading>${t('walletIdentity.step.4')}</h2>
    <div class="hz-list">${rows.map(([name, label, description, action], index) => html`<div class="hz-li">
      ${icon(name)}<span class="hz-li__main"><span class="hz-li__title">${label}</span><span class="hz-li__sub">${description}</span></span>
      <button type="button" class="hz-textbtn" data-identity-step="${index + 1}" style="min-height:44px">${t(action)}</button>
    </div>`)}</div>
    <label class="hz-field" style="display:flex;flex-direction:row;gap:12px;align-items:center;min-height:44px"><input class="hz-check" type="checkbox" name="agreed" required ${data.agreed ? raw('checked') : ''}><span>${t('walletIdentity.consent')}</span></label>
  </div>`;
}

export default {
  title,
  live: false,
  load() {
    const region = store.qz?.profile?.country;
    return { step: 1, passed: 1, country: IDENTITY_REGIONS.includes(region) ? region : 'CN', documentType: 'passport', photo: false, selfie: false, agreed: false };
  },
  render(_ctx, data) {
    const wallet = walletState();
    if (wallet.status === 'unavailable') return flowBody(title(), requiresWallet(wallet));
    if (usableWallet(wallet)) return flowBody(title(), html`<div class="hz-card hz-pop-in" style="display:flex;flex-direction:column;align-items:center;gap:14px;padding:28px;text-align:center" role="status" tabindex="-1" data-identity-heading>
      ${status('ok', t('walletIdentity.done'))}<p class="hz-muted">${t('walletIdentity.doneBody')}</p>
      <a class="hz-btn hz-btn--primary" href="${walletHref}">${t('walletFlow.back')}</a>
    </div>`);
    const { step, passed } = data;
    const stepContent = [stepDetails, stepPhoto, stepSelfie, stepReview][step - 1];
    return html`${stepHeader(step)}<main class="hz-flow__body"><div class="hz-flow__col" style="max-width:1040px;gap:22px">
      ${sandboxNotice()}
      <div style="width:100%;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:32px;align-items:start">
        <aside style="display:flex;flex-direction:column;gap:16px"><div style="display:flex;flex-direction:column;gap:8px"><h1 class="headline">${t('walletIdentity.headline')}</h1><p class="hz-muted">${t('walletIdentity.intro')}</p></div>
          <nav class="hz-steplist" aria-label="${t('walletIdentity.steps')}">${steps.map(n => html`<button type="button" class="hz-steplist__item ${n === step ? 'is-current' : n < step ? 'is-done' : ''}" data-identity-step="${n}" ${n === step ? raw('aria-current="step"') : ''} ${n > passed ? raw('disabled') : ''} style="min-height:44px"><span class="hz-steplist__num">${n < step ? icon('check') : n}</span>${t(`walletIdentity.step.${n}`)}</button>`)}</nav>
          ${notice('info', '', t('walletIdentity.data'), 'shield-check')}
        </aside>
        <form class="hz-card" data-wallet-identity style="padding:24px;display:flex;flex-direction:column;gap:20px">
          ${stepContent(data)}
          <p class="hz-error" role="alert" data-identity-error hidden style="margin:0"></p>
          <div class="hz-flow__foot" style="padding-top:6px;border-top:1px solid var(--line)">
            <button class="hz-btn hz-btn--ghost hz-btn--lg" type="button" data-identity-step="${step - 1}" ${step === 1 ? raw('disabled') : ''}>${t('action.back')}</button>
            <button class="hz-btn hz-btn--primary hz-btn--lg" type="submit">${t(ctas[step - 1])}</button>
          </div>
        </form>
      </div>
    </div></main>`;
  },
  mount(root, ctx, data) {
    const form = root.querySelector('[data-wallet-identity]');
    if (!form) return;
    let alive = true;
    let saving = false;

    function go(step) {
      if (saving || step < 1 || step > data.passed || step === data.step) return;
      data.step = step;
      ctx.rerender();
      root.querySelector('[data-identity-heading]')?.focus();
    }

    const offs = [
      on(root, 'click', '[data-identity-step]', (_event, button) => go(Number(button.dataset.identityStep))),
      on(root, 'change', '[data-wallet-identity] :is(select,input)', (_event, field) => {
        Object.assign(data, formValues(form));
        if (field.name === 'documentType') {
          form.querySelector('[data-wallet-doc-frame]').textContent = t('walletIdentity.documentFrame', { document: docLabel(data.documentType) });
        }
      }),
      on(root, 'submit', '[data-wallet-identity]', async event => {
        event.preventDefault();
        if (saving) return;
        Object.assign(data, formValues(form));
        if (data.step < 4) {
          if (data.step === 2) data.photo = true;
          if (data.step === 3) data.selfie = true;
          data.passed = Math.max(data.passed, data.step + 1);
          go(data.step + 1);
          return;
        }
        saving = true;
        const button = form.querySelector('[type="submit"]');
        const error = form.querySelector('[data-identity-error]');
        button.disabled = true;
        button.textContent = t('walletFlow.saving');
        error.hidden = true;
        const result = await store.commit(draft => verifySandboxIdentity(draft, data));
        if (!alive) return;
        if (result.ok) {
          ctx.rerender();
          root.querySelector('[data-identity-heading]')?.focus();
          toast(t('walletIdentity.done'));
        } else {
          saving = false;
          button.disabled = false;
          button.textContent = t('walletIdentity.confirm');
          error.textContent = commitErrorMessage(result.error);
          error.hidden = false;
        }
      }),
    ];
    return () => { alive = false; offs.forEach(off => off()); };
  },
};
