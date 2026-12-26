import { t } from '../../../shared/i18n.js';
import { html, icon, formValues, on, toast } from '../../ui.js';
import { store } from '../../store.js';
import { api } from '../../api.js';
import { homeCurrency } from '../../money.js';
import { sessionMode } from '../../../shared/session.js';
import { communities, errorText, problemPage } from './shared.js';
import { communityConfig } from '../../../lib/community-config.js';
import { aboutFields, ruleFields, publicField } from './config-form.js';

/** FlowTop as the NewCommunity board: close, "Start a community, step n of 3" with bars, nothing on the right. */
function top(step, { titleId = true } = {}) {
  const bars = [1, 2, 3].map(index => (index < step ? 'is-done' : index === step ? 'is-current' : ''));
  return html`<header class="hz-flow__top">
    <a href="/app/together" class="hz-btn hz-btn--ghost hz-btn--icon" aria-label="${t('action.close')}">${icon('x')}</a>
    <div style="flex:1;max-width:440px;display:flex;flex-direction:column;gap:8px">
      <span class="small hz-muted" style="text-align:center"${titleId ? html` id="qz-page-title" tabindex="-1"` : ''}>${t('communityConfig.step', { step })}</span>
      <div class="hz-steps" aria-hidden="true">${bars.map(cls => html`<span class="${cls}"></span>`)}</div>
    </div>
    <span style="width:44px" aria-hidden="true"></span>
  </header>`;
}

export default {
  title: () => t('communityConfig.new'), live: false,
  load: async () => {
    await store.ensureRemote();
    return { step: 1, created: null, error: '', busy: false, values: { name: '', currency: homeCurrency(), description: '', one: 1000, two: 10000, dues: 0, student: 0, day: 1, opening: 0, public: false } };
  },
  render(ctx, data) {
    const unavailable = store.remote.communities.status === 'unavailable' || store.remote.orgs.status === 'unavailable';
    if (unavailable) return html`${top(1, { titleId: false })}<main class="hz-flow__body">${problemPage(t('communityConfig.new'), { status: 404 })}</main>`;
    return html`${top(data.step)}
      <main class="hz-flow__body"><div class="hz-flow__col"><form class="qz-form" data-new-community novalidate style="gap:22px">
        <span style="display:flex;flex-direction:column;gap:8px"><h1 class="headline">${t(`communityConfig.step${data.step}`)}</h1><p class="lead hz-muted" style="margin:0">${t(`communityConfig.lead${data.step}`)}</p></span>
        ${data.step === 1 ? aboutFields(data.values, { name: true }) : data.step === 2 ? ruleFields(data.values) : publicField(data.values)}
        ${data.step === 3 ? html`<div class="hz-notice hz-notice--community">${icon('info')}<span>${t('communityConfig.unavailable')}</span></div>` : ''}
        <p class="hz-error" data-form-error role="alert">${data.error}</p>
        ${data.created ? html`<p class="small">${t('communityConfig.partial')}</p><a class="hz-link" href="/app/community/${encodeURIComponent(data.created)}">${t('communityConfig.openCreated')}</a>` : ''}
        <div class="hz-flow__foot">${data.step > 1 && !data.created ? html`<button class="hz-btn hz-btn--ghost hz-btn--lg" type="button" data-back>${t('action.back')}</button>` : html`<span aria-hidden="true"></span>`}<button class="hz-btn hz-btn--primary hz-btn--lg" type="submit">${t(data.step === 3 ? 'communityConfig.create' : 'action.continue')}</button></div>
      </form></div></main>`;
  },
  mount(root, ctx, data) {
    const form = root.querySelector('[data-new-community]');
    if (!form) return;
    const capture = () => Object.assign(data.values, formValues(form));
    root.querySelector('[data-back]')?.addEventListener('click', () => { capture(); data.step--; data.error = ''; ctx.rerender(); });
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (data.busy) return;
      capture(); data.error = '';
      if (data.step === 1 && (!data.values.name.trim() || data.values.name.trim().length > 60)) data.error = t('communityConfig.nameError');
      const parsed = communityConfig(data.values);
      if (!data.error && parsed.error) data.error = t(`communityConfig.${parsed.error}Error`);
      if (data.error) { form.querySelector('[data-form-error]').textContent = data.error; return; }
      if (data.step < 3) { data.step++; ctx.rerender(); return; }
      data.busy = true; form.querySelector('[type="submit"]').disabled = true;
      try {
        if (!data.created) { const result = await api.orgs.create(data.values.name.trim()); data.created = result.id; }
        await communities.saveSettings(data.created, parsed.settings);
        await store.refreshOrgs(); toast(t('communityConfig.saved'));
        ctx.navigate(`/app/community/${encodeURIComponent(data.created)}/members`);
      } catch (error) { data.error = errorText(error); data.busy = false; ctx.rerender(); }
    });
  },
};
