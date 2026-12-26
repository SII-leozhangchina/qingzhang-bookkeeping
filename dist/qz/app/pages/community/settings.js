import { t } from '../../../shared/i18n.js';
import { html, icon, formValues, on, toast } from '../../ui.js';
import { communityConfig } from '../../../lib/community-config.js';
import { numberField, aboutFields, publicField, settingsValues } from './config-form.js';
import { communities, loadCommunity, communityHead, communityTabs, problemPage, isTreasurer, errorText, afterChange, limitMoney, treasurerCount } from './shared.js';

/** Approval rules as the design's table: the spending band (limits editable) and who approves it. */
function ruleTable(v, detail) {
  const c = detail.settings.currency;
  const limit = (name, key, value) => html`<label class="hz-field" style="flex:1;min-width:96px"><span class="hz-visually-hidden">${t(`communityConfig.${key}`)}</span><input class="hz-input" style="min-height:40px" name="${name}" type="number" min="0" step="0.01" inputmode="decimal" value="${value}"></label>`;
  const count = treasurerCount(detail);
  return html`<div class="hz-rows" role="table" aria-label="${t('communityConfig.rules')}" style="--cols:minmax(0,1.3fr) minmax(0,1fr);--cols-phone:minmax(0,1.1fr) minmax(0,1fr)">
    <div class="hz-rows__head" role="row"><span role="columnheader">${t('communityConfig.spending')}</span><span role="columnheader">${t('communityConfig.whoApproves')}</span></div>
    <div class="hz-rows__row" role="row"><span role="cell" style="display:flex;align-items:center;gap:8px">${t('communityConfig.upTo')}${limit('one', 'one', v.one)}</span><span role="cell">${t('communityConfig.anyOne')}</span></div>
    <div class="hz-rows__row" role="row"><span role="cell" style="display:flex;align-items:center;gap:8px">${t('communityConfig.upTo')}${limit('two', 'two', v.two)}</span><span role="cell">${count >= 2 ? t('communityConfig.twoOf', { count }) : t('communityConfig.twoAny')}</span></div>
    <div class="hz-rows__row" role="row"><span role="cell">${t('communityConfig.over', { limit: limitMoney(v.two, c) })}</span><span role="cell">${t('communityConfig.membersVote')}</span></div>
  </div><p class="hz-hint">${t('communityConfig.rulesHint')}</p>`;
}

export default {
  title: () => t('communityConfig.settings'), live: false,
  load: ctx => loadCommunity(ctx.params.id),
  render(ctx, data) {
    if (!data.detail) return problemPage(t('communityConfig.settings'), data.error);
    const detail = data.detail, v = settingsValues(detail.settings), readonly = !isTreasurer(detail);
    const base = `/app/community/${encodeURIComponent(detail.id)}`;
    return html`${communityHead(detail, { scopeText: t('community.scope') })}${communityTabs(detail, 'settings')}
      <div class="hz-notice hz-notice--community">${icon(readonly ? 'lock' : 'vote')}<span>${t(readonly ? 'communityConfig.readonly' : 'communityConfig.direct')}</span></div>
      <form class="qz-form" data-community-settings novalidate><fieldset ${readonly ? html`disabled` : ''} style="border:0;padding:0;margin:0;min-width:0"><div class="hz-pair">
        <div style="display:flex;flex-direction:column;gap:16px;min-width:0"><section class="hz-card qz-form" aria-labelledby="community-about-h"><h2 class="heading" id="community-about-h">${t('communityConfig.about')}</h2>${aboutFields(v)}${numberField('opening', 'opening', v.opening)}</section><section class="hz-card qz-form" aria-labelledby="community-rules-h"><h2 class="heading" id="community-rules-h">${t('communityConfig.rules')}</h2>${ruleTable(v, detail)}</section></div>
        <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
          <section class="hz-card" style="display:flex;flex-direction:column;gap:4px" aria-labelledby="community-public-h"><h2 class="heading" id="community-public-h" style="padding-bottom:6px">${t('communityConfig.publicHeading')}</h2><div style="border-top:1px solid var(--line)">${publicField(v)}</div>${detail.settings.public.enabled ? html`<a class="hz-textbtn" href="/c?id=${encodeURIComponent(detail.id)}" style="padding-top:10px;align-self:flex-start">${t('communityConfig.publicLink')}</a>` : ''}</section>
          <section class="hz-card qz-form" aria-labelledby="community-dues-h"><h2 class="heading" id="community-dues-h">${t('communityConfig.duesHeading')}</h2>${numberField('dues', 'dues', v.dues)}${numberField('student', 'student', v.student)}${numberField('day', 'day', v.day, 'max="28" step="1"')}</section>
          <p class="small hz-muted" style="margin:0">${t('communityConfig.unavailable')}</p>
        </div>
      </div></fieldset><p class="hz-error" data-form-error role="alert"></p><div style="display:flex;gap:12px;flex-wrap:wrap">${readonly ? '' : html`<button class="hz-btn hz-btn--primary" type="submit">${icon('check')}${t('communityConfig.save')}</button>`}<a class="hz-btn hz-btn--secondary" href="${base}/members">${t('communityConfig.manage')}</a></div></form>`;
  },
  mount(root, ctx, data) {
    const off = on(root, 'click', '[data-action="retry"]', () => ctx.reload());
    if (!data.detail || !isTreasurer(data.detail)) return off;
    let busy = false;
    root.querySelector('[data-community-settings]').addEventListener('submit', async event => {
      event.preventDefault(); if (busy) return;
      const form = event.currentTarget, parsed = communityConfig(formValues(form)), error = form.querySelector('[data-form-error]');
      if (parsed.error) { error.textContent = t(`communityConfig.${parsed.error}Error`); return; }
      busy = true; form.querySelector('[type="submit"]').disabled = true; error.textContent = '';
      try { await communities.saveSettings(data.detail.id, parsed.settings); toast(t('communityConfig.saved')); afterChange(); ctx.reload(); }
      catch (failure) { error.textContent = errorText(failure); busy = false; form.querySelector('[type="submit"]').disabled = false; }
    });
    return off;
  },
};
