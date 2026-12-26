import { detectLang, formatDate, formatMoney, intlLocale, LANG_KEY, setLang, t } from '../../../shared/i18n.js';
import { FEATURES } from '../../../shared/features.js';
import { currentUser, safeNext } from '../../../shared/session.js';
import { resolveTheme } from '../../../shared/prefs.js';
import { stepTop } from '../../layout.js';
import { agentName, homeCurrency, preferredName, sorted, totalBalance, transactions } from '../../money.js';
import { commitErrorMessage, store } from '../../store.js';
import { amount, avatar, ensureStylesheet, html, icon, notice, raw, sandboxNotice, scope, segmented, setFieldError, status, toast, toggle } from '../../ui.js';
import { activeStepCount, AGENT_MODES, allowedStep, applyStep, browserRegion, COUNTRIES, currencyOptions, MAX_DAILY, MIN_DAILY, PROVIDERS } from './flow.js';

const LABELS = ['about', 'region', 'look', 'import', 'privacy', 'agent'];
const REASONS = [['own', 'lock'], ['people', 'users'], ['community', 'heart-handshake'], ['family', 'house']];
const VIEWS = [['full', 'layout-grid'], ['simple', 'a-large-small']];
const SIZES = ['default', 'large', 'xl'];
const THEMES = ['light', 'dark', 'contrast', 'system'];
const WAYS = [['connect', 'link'], ['upload', 'file-up'], ['template', 'file-spreadsheet'], ['empty', 'pencil']];
const BANKS = new Set(['icbc', 'cmb', 'bca', 'dbs']);
const MODES = ['zap', 'message-circle', 'circle-pause'];
const text = (key, parameters) => t('onboard.' + key, parameters);
const userName = () => preferredName(currentUser());
const checked = active => active ? raw('checked') : '';
const selected = active => active ? raw('selected') : '';
const hidden = invisible => invisible ? raw('hidden') : '';

function stepPath(ctx, step, { afterLanguage = false, edit = ctx.query.get('edit') === '1' } = {}) {
  const query = new URLSearchParams();
  const next = safeNext(ctx.query.get('next'), '');
  if (next) query.set('next', next);
  const language = ctx.query.get('lang');
  if (!afterLanguage && ['en', 'zh'].includes(language)) query.set('lang', language);
  if (edit) query.set('edit', '1');
  return '/app/welcome/' + step + (query.size ? '?' + query : '');
}

function headline(title, lead, intro = '') {
  return html`<div class="qz-onboard-heading">${intro}<h1 class="headline">${title}</h1><p class="lead hz-muted">${lead}</p></div>`;
}

function choice(name, value, active, glyph, title, details, { multiple = false, compact = false } = {}) {
  return html`<label class="hz-choice qz-onboard-choice${compact ? ' hz-choice--compact' : ''}${active ? ' is-selected' : ''}">
    <input class="hz-visually-hidden" id="onboard-${name}-${value}" name="${name}" type="${multiple ? 'checkbox' : 'radio'}" value="${value}" ${checked(active)}>
    <span class="hz-choice__icon">${icon(glyph)}</span>
    <span class="hz-choice__body"><span class="hz-choice__title">${title}</span><span class="hz-choice__text">${details}</span></span>
    <span class="hz-choice__mark" aria-hidden="true"></span>
  </label>`;
}

function choiceGroup(name, label, list, value, css = '', options = {}) {
  return html`<div class="qz-onboard-choices ${css}" role="${options.multiple ? 'group' : 'radiogroup'}" aria-label="${label}">
    ${list.map(([key, glyph]) => choice(name, key, options.multiple ? value.includes(key) : value === key, glyph, text(key), text(key + 'Text'), options))}
  </div>`;
}

const pickCount = count => count ? text('picked', { count }) : text('nonePicked');

function about() {
  const name = userName();
  return html`
    ${headline(text('reasonsTitle'), text('reasonsLead'), html`<p class="small hz-muted">${name ? text('greeting', { name }) : text('greetingEmpty')}</p>`)}
    ${choiceGroup('reasons', text('reasonsTitle'), REASONS, store.qz.onboarding.reasons, '', { multiple: true })}
    ${notice('info', text('privateLead'), text('privateText'), 'lock')}`;
}

function regionPreview(currency) {
  return html`<span class="small hz-muted">${text('regionSample')}</span>
    <span class="qz-onboard-region-sample">${amount(1234.56, currency, { sign: false, size: 'xl' })}
      ${amount(18500, currency)}<span class="body hz-muted">${formatDate('2026-04-26', 'medium')}</span></span>`;
}

function region() {
  const { profile, prefs, onboarding } = store.qz;
  const defaults = onboarding.region;
  const started = onboarding.step < 3 && Boolean(defaults.currency);
  const country = started ? defaults.country : profile.country;
  const currency = started ? defaults.currency : profile.homeCurrency;
  const regions = new Intl.DisplayNames(intlLocale(), { type: 'region' });
  const currencies = new Intl.DisplayNames(intlLocale(), { type: 'currency' });
  const countries = [...new Set([...Object.keys(COUNTRIES), country])].filter(code => /^[A-Z]{2}$/.test(code));
  return html`
    ${headline(text('regionTitle'), text('regionLead'))}
    <div class="qz-onboard-regions">
      <label class="hz-field"><span class="hz-label">${text('country')}</span><select class="hz-select" name="country">
        ${countries.map(code => html`<option value="${code}" ${selected(code === country)}>${regions.of(code)}</option>`)}
        <option value="" ${selected(!country)}>${text('otherCountry')}</option>
      </select></label>
      <label class="hz-field"><span class="hz-label">${text('currency')}</span><select class="hz-select" name="currency">
        ${currencyOptions(store.qz).map(code => html`<option value="${code}" ${selected(code === currency)}>${text('currencyName', { name: currencies.of(code), code })}</option>`)}
      </select></label>
    </div>
    <div class="hz-field"><span class="hz-label">${t('lang.label')}</span>
      ${segmented('language', prefs.language, ['en', 'zh', 'auto'].map(value => ({ value, label: t('lang.' + value) })), { label: t('lang.label') })}
    </div>
    <div class="hz-card hz-card--tint qz-onboard-gap" data-onboard-region-preview>${regionPreview(currency)}</div>
    ${notice('', text('regionNotice'), text('regionNoticeText'), 'globe')}`;
}

function previewTransactions(currency) {
  const entries = sorted(transactions()).slice(0, 2);
  if (!entries.length) return html`<p class="small hz-muted">${text('noEntries')}</p>`;
  return html`<div class="hz-txns">${entries.map(entry => html`<div class="hz-txn" style="min-height:60px;padding:10px 0">
    <span class="hz-txn__main"><span class="hz-txn__title">${entry.merchant}</span><span class="hz-txn__meta">${formatDate(entry.date, 'short')}</span></span>
    <span class="hz-txn__end">${amount(entry.amount, entry.currency || currency)}</span>
  </div>`)}</div>`;
}

function lookPreview({ theme, textSize, homeView }) {
  const name = userName();
  const currency = homeCurrency();
  const { total: balance } = totalBalance();
  return html`<div class="hz-root hz-panel-in qz-onboard-home-preview" data-theme="${resolveTheme(theme)}" data-preview-size="${textSize}">
    <div class="qz-onboard-preview-heading"><span class="title-sm">${name}</span>${avatar(name)}</div>
    ${homeView === 'simple' ? html`<div class="hz-card qz-onboard-gap">
      <span class="body hz-muted">${text('myMoney')}</span>${amount(balance, currency, { size: 'xl', sign: false })}
      <span class="qz-onboard-preview-actions"><span class="hz-btn hz-btn--primary">${text('add')}</span><span class="hz-btn hz-btn--secondary">${text('payBack')}</span></span>
    </div>` : html`<div class="hz-kpis">
      <div class="hz-kpi"><span class="hz-kpi__label">${icon('lock')}${text('myMoney')}</span><span class="hz-kpi__value">${formatMoney(balance, currency)}</span></div>
      <div class="hz-kpi"><span class="hz-kpi__label">${icon('users')}${text('owed')}</span><span class="small hz-muted">${text('groupBalances')}</span></div>
    </div><div class="hz-card">${previewTransactions(currency)}</div>`}
  </div>`;
}

function look() {
  const prefs = store.qz.prefs;
  return html`
    ${headline(text('lookTitle'), text('lookLead'))}
    <div class="qz-onboard-pair">
      <div class="qz-onboard-sections">
        <div class="hz-field"><span class="hz-label">${text('viewLabel')}</span>
          ${choiceGroup('homeView', text('viewLabel'), VIEWS, prefs.homeView, '', { compact: true })}
        </div>
        <div class="hz-field"><span class="hz-label">${text('sizeLabel')}</span>
          ${segmented('textSize', prefs.textSize, SIZES.map(value => ({ value, label: text(value) })), { label: text('sizeLabel'), block: true })}
        </div>
        <div class="hz-field"><span class="hz-label">${text('themeLabel')}</span>
          <div class="qz-onboard-themes" role="radiogroup" aria-label="${text('themeLabel')}">${THEMES.map(theme => html`<label class="hz-choice hz-choice--compact qz-onboard-choice qz-onboard-theme${theme === prefs.theme ? ' is-selected' : ''}">
            <input class="hz-visually-hidden" type="radio" id="onboard-theme-${theme}" name="theme" value="${theme}" ${checked(theme === prefs.theme)}>
            <span class="qz-onboard-swatch" data-theme="${resolveTheme(theme)}" aria-hidden="true"><span></span><span></span></span>
            <span class="label">${text(theme)}</span>
          </label>`)}</div>
        </div>
      </div>
      <div class="qz-onboard-preview"><span class="small hz-muted">${text('homePreview')}</span><div data-onboard-look-preview>${lookPreview(prefs)}</div></div>
    </div>`;
}

function importStep() {
  const saved = store.qz.onboarding.import || {};
  const way = saved.way || 'connect';
  return html`
    ${headline(text('importTitle'), text('importLead'))}
    ${choiceGroup('way', text('importTitle'), WAYS, way, 'qz-onboard-ways')}
    <section class="hz-card qz-onboard-gap" data-import-panel="connect" aria-labelledby="onboard-apps" ${hidden(way !== 'connect')}>
      <div class="qz-onboard-preview-heading"><h2 class="heading" id="onboard-apps">${text('apps')}</h2><span class="small hz-muted" data-onboard-provider-count aria-live="polite">${pickCount(saved.providers?.length || 0)}</span></div>
      <div class="qz-onboard-apps">${PROVIDERS.map(provider => {
        const bank = BANKS.has(provider);
        return choice('providers', provider, saved.providers?.includes(provider), bank ? 'landmark' : 'wallet', text(provider), text(bank ? 'appBank' : 'appWallet'), { multiple: true, compact: true });
      })}</div>
      ${notice('info', text('connectNotice'), text('connectNoticeText'), 'eye')}
    </section>
    <section class="hz-drop" data-import-panel="upload" ${hidden(way !== 'upload')}>
      <span class="hz-drop__icon">${icon('cloud-upload')}</span><h2 class="heading">${text('uploadPanel')}</h2><p class="hz-muted">${text('uploadTextPanel')}</p>
      <a href="/app/import/upload" class="hz-btn hz-btn--secondary" data-onboard-jump>${text('openImport')}</a>
    </section>
    <section class="hz-card qz-onboard-gap" data-import-panel="template" ${hidden(way !== 'template')}>
      <h2 class="heading">${text('templatePanel')}</h2><p class="hz-muted">${text('templateTextPanel')}</p>
      <a href="/app/import/template" class="hz-btn hz-btn--secondary" data-onboard-jump>${icon('file-spreadsheet')}${text('template')}</a>
    </section>
    <div data-import-panel="empty" ${hidden(way !== 'empty')}>${notice('', text('emptyNotice'), text('emptyNoticeText'), 'pencil')}</div>`;
}

function privacyFixed(label, detail) {
  return html`<div class="hz-switchrow">
    <span class="hz-switchrow__text"><span class="label">${text(label)}</span><span class="small hz-muted">${text(detail)}</span></span>
    ${status('neutral', text('always'), 'lock')}
  </div>`;
}

function privacyPreview(totalsOnly) {
  const name = userName();
  const item = (glyph, key) => html`<span class="hz-consent__item">${icon(glyph)}${text(key)}</span>`;
  return html`<div class="hz-card hz-panel-in qz-onboard-gap" style="box-shadow:var(--shadow-float)">
    <div class="qz-onboard-preview-heading">${avatar(name, { size: 'lg' })}<span class="qz-onboard-profile"><span class="heading">${name}</span><span class="small hz-muted">${text('groupMember')}</span></span></div>
    <div class="hz-consent__cols">
      <div class="hz-consent__col hz-consent__col--share"><span class="label">${text('shared')}</span>
        ${item('check', 'addedEntries')}${item('check', totalsOnly ? 'shareTotals' : 'shareDetails')}
      </div>
      <div class="hz-consent__col hz-consent__col--keep"><span class="label">${text('kept')}</span>
        ${['neverBalance', 'neverEntries', 'neverGroups'].map(key => item('lock', key))}
      </div>
    </div>
  </div>`;
}

function privacy() {
  const defaults = store.qz.privacy.defaults;
  return html`
    ${headline(text('privacyTitle'), text('privacyLead'), html`<div>${scope('private', text('privateByDefault'))}</div>`)}
    <div class="qz-onboard-pair">
      <div class="hz-card qz-onboard-privacy">
        ${privacyFixed('groupsOnly', 'groupsOnlyText')}
        ${toggle('groupsSeeTotalsOnly', defaults.groupsSeeTotalsOnly, text('totalsOnly'), text('totalsOnlyText'))}
        ${toggle('searchableByEmail', defaults.searchableByEmail, text('emailSearch'), text('emailSearchText'))}
        ${privacyFixed('consent', 'consentText')}
      </div>
      <div class="qz-onboard-preview"><span class="small hz-muted">${text('sharePreview')}</span>
        <div data-onboard-privacy-preview>${privacyPreview(defaults.groupsSeeTotalsOnly)}</div>
        ${notice('info', text('privacyLater'), '', 'shield-check')}
      </div>
    </div>`;
}

function limitText(mode, limit) {
  return mode === 'ask' ? text('everyPayment') : text('paymentLimit', { amount: formatMoney(Math.min(300, limit), homeCurrency()) });
}

const rangeFill = limit => (limit - MIN_DAILY) * 100 / (MAX_DAILY - MIN_DAILY) + '%';

function agent() {
  const { agent: saved, onboarding } = store.qz;
  const mode = !saved.enabled ? 'off' : saved.limits.perPayment === 0 || !onboarding.agent.mode ? 'ask' : 'small';
  const limit = Math.max(MIN_DAILY, Math.min(MAX_DAILY, Math.round(Number(saved.limits.perDay) || 500)));
  const name = agentName();
  return html`
    <div class="qz-onboard-agent-heading">
      <span class="hz-avatar hz-avatar--agent hz-avatar--xl">${icon('compass')}</span>
      <div class="qz-onboard-heading"><h1 class="headline" data-onboard-agent-title>${text('agentTitle', { name })}</h1><p class="lead hz-muted" data-onboard-agent-lead>${text('agentLead', { name })}</p></div>
    </div>
    ${sandboxNotice()}
    <label class="hz-field">
      <span class="hz-label">${text('agentName')}</span>
      <input class="hz-input" name="name" maxlength="20" value="${saved.name}" placeholder="${t('agent.defaultName')}" aria-describedby="onboard-name-hint">
      <span class="hz-hint" id="onboard-name-hint">${text('agentNameHint')}</span>
    </label>
    <div class="hz-field"><span class="hz-label">${text('agentMode')}</span>
      ${choiceGroup('mode', text('agentMode'), AGENT_MODES.map((key, index) => [key, MODES[index]]), mode, '', { compact: true })}
    </div>
    <div class="hz-card qz-onboard-gap" data-onboard-agent-limits ${hidden(mode === 'off')}>
      <label class="hz-field">
        <span class="qz-onboard-preview-heading"><span class="hz-label">${text('dailyLimit')}</span><span class="figure" data-onboard-limit>${formatMoney(limit, homeCurrency())}</span></span>
        <input type="range" class="hz-range" name="perDay" aria-label="${text('dailyLimit')}" style="--fill:${rangeFill(limit)}" min="${MIN_DAILY}" max="${MAX_DAILY}" step="1" value="${limit}">
        <span class="hz-hint" data-onboard-payment>${limitText(mode, limit)}</span>
      </label>
      <p class="small hz-muted">${text('funding')}</p>
    </div>`;
}

const BODY = [about, region, look, importStep, privacy, agent];

function done(ctx) {
  const name = userName();
  const path = safeNext(ctx.query.get('next'), '');
  const home = store.qz.prefs.homeView === 'simple' ? '/app/home/simple' : '/app/home';
  const pathName = path.split(/[?#]/, 1)[0];
  const homeTarget = ['/app', '/app/', '/app/home'].includes(pathName);
  const welcomeTarget = pathName === '/app/welcome' || pathName.startsWith('/app/welcome/');
  const next = path && !homeTarget && !welcomeTarget ? path : home;
  return html`<main class="qz-onboard-done hz-pop-in">
    <img class="qz-onboard-landscape" src="/hz/assets/horizon-day.jpg" alt="">
    <div class="hz-halo qz-onboard-done-content" data-theme="light">
      ${status('ok', text('done'), 'circle-check')}
      <h1 class="display" id="qz-page-title" tabindex="-1">${name ? text('welcome', { name }) : text('welcomeEmpty')}</h1>
      <p class="lead">${FEATURES.agent ? text(store.qz.agent.enabled ? 'doneOn' : 'doneOff', { name: agentName() }) : text('doneMvp')}</p>
      <div class="qz-onboard-preview-actions">
        <a class="hz-btn hz-btn--primary hz-btn--lg" href="${next}">${text(next === home ? 'home' : 'return')}</a>
        <a class="hz-btn hz-btn--glass hz-btn--lg" href="${stepPath(ctx, 1, { edit: true })}">${text('edit')}</a>
      </div>
    </div>
  </main>`;
}

function readAnswers(step, form) {
  const data = new FormData(form);
  if (step === 1) return { reasons: data.getAll('reasons'), initialRegion: store.revision === 0 ? browserRegion(navigator.languages?.[0] || navigator.language) : undefined };
  if (step === 4) return { way: data.get('way'), providers: data.getAll('providers') };
  if (step === 5) return { groupsSeeTotalsOnly: data.has('groupsSeeTotalsOnly'), searchableByEmail: data.has('searchableByEmail') };
  if (step === 6) return { name: data.get('name'), mode: data.get('mode'), perDay: Number(data.get('perDay')) };
  return Object.fromEntries(data);
}

function refreshPreview(root, step, values, form) {
  if (step === 1) root.querySelector('[data-onboard-count]').textContent = pickCount(values.reasons.length);
  if (step === 2) root.querySelector('[data-onboard-region-preview]').innerHTML = String(regionPreview(values.currency));
  if (step === 3) root.querySelector('[data-onboard-look-preview]').innerHTML = String(lookPreview(values));
  if (step === 4) {
    for (const panel of root.querySelectorAll('[data-import-panel]')) panel.hidden = panel.dataset.importPanel !== values.way;
    root.querySelector('[data-onboard-provider-count]').textContent = pickCount(values.providers.length);
  }
  if (step === 5) root.querySelector('[data-onboard-privacy-preview]').innerHTML = String(privacyPreview(values.groupsSeeTotalsOnly));
  if (step === 6) {
    const name = values.name.trim() || t('agent.defaultName');
    root.querySelector('[data-onboard-agent-title]').textContent = text('agentTitle', { name });
    root.querySelector('[data-onboard-agent-lead]').textContent = text('agentLead', { name });
    root.querySelector('[data-onboard-agent-limits]').hidden = values.mode === 'off';
    root.querySelector('[data-onboard-limit]').textContent = formatMoney(values.perDay, homeCurrency());
    root.querySelector('[data-onboard-payment]').textContent = limitText(values.mode, values.perDay);
    form.elements.perDay.style.setProperty('--fill', rangeFill(values.perDay));
  }
}

function changeLanguage(choice) {
  if (choice === 'auto') {
    try { localStorage.removeItem(LANG_KEY); } catch { /* Storage can be disabled. */ }
    setLang(detectLang({ stored: null, search: '' }), { persist: false });
  } else {
    setLang(choice);
  }
}

export default {
  live: false,
  title: () => text('title'),
  load() {
    ensureStylesheet('/qz/app/pages/onboarding/onboarding.css');
  },
  render(ctx) {
    const total = activeStepCount({ includeAgent: FEATURES.agent });
    const step = allowedStep(ctx.params.step, store.qz.onboarding, { includeAgent: FEATURES.agent });
    if (step === total && store.qz.onboarding.done && ctx.query.get('edit') !== '1') return done(ctx);
    const back = step === 1 ? '/app/home' : stepPath(ctx, step - 1);
    return html`
      ${stepTop({ step, total, label: text(LABELS[step - 1]), backHref: back })}
      <main class="hz-flow__body">
        <form class="hz-flow__col${[3, 5].includes(step) ? ' qz-onboard-wide' : ''}" data-onboard-step="${step}" novalidate>
          ${BODY[step - 1]()}
          <p class="hz-error" role="alert" data-onboard-error hidden></p>
          <div class="hz-flow__foot">
            ${step === 1 ? html`<span class="small hz-muted" data-onboard-count aria-live="polite">${pickCount(store.qz.onboarding.reasons.length)}</span>` : html`<a class="hz-btn hz-btn--ghost hz-btn--lg" href="${back}">${t('action.back')}</a>`}
            <button class="hz-btn hz-btn--primary hz-btn--lg" type="submit">${step === total ? text('finish') : t('action.continue')}${step < total ? icon('arrow-right') : ''}</button>
          </div>
        </form>
      </main>`;
  },
  mount(root, ctx) {
    const form = root.querySelector('[data-onboard-step]');
    if (!form) return;
    const total = activeStepCount({ includeAgent: FEATURES.agent });
    const step = Number(form.dataset.onboardStep);
    if (ctx.path !== '/app/welcome/' + step) {
      ctx.navigate(stepPath(ctx, step), { replace: true });
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    const button = form.querySelector('[type="submit"]');
    const errorBox = form.querySelector('[data-onboard-error]');
    let busy = false;
    const save = async destination => {
      if (busy) return;
      busy = true;
      errorBox.hidden = true;
      button.disabled = true;
      form.setAttribute('aria-busy', 'true');
      const values = readAnswers(step, form);
      const result = await store.commit(draft => applyStep(draft.qz, step, values, undefined, { includeAgent: FEATURES.agent }));
      if (signal.aborted) return;
      busy = false;
      button.disabled = false;
      form.removeAttribute('aria-busy');
      if (!result.ok) {
        const message = commitErrorMessage(result.error) || text('invalid');
        errorBox.textContent = message;
        errorBox.hidden = false;
        if (result.error?.field) {
          setFieldError(form, result.error.field, message);
          form.querySelector('[aria-invalid="true"]')?.focus();
        }
        return;
      }
      if (step === 2) changeLanguage(values.language);
      toast(text('saved'));
      if (step === total) ctx.navigate(stepPath(ctx, total, { edit: false }), { replace: true });
      else ctx.navigate(destination || stepPath(ctx, step + 1, { afterLanguage: step === 2 }));
    };

    const syncChoices = () => {
      for (const input of form.querySelectorAll('.qz-onboard-choice > input')) {
        input.closest('.qz-onboard-choice')?.classList.toggle('is-selected', input.checked);
      }
    };
    const onFieldUpdate = event => {
      if (event.target.name && event.target.getAttribute('aria-invalid') === 'true') setFieldError(form, event.target.name, '');
      if (step === 2 && event.target.name === 'country') {
        const currency = COUNTRIES[event.target.value];
        if (currency) form.elements.currency.value = currency;
      }
      syncChoices();
      refreshPreview(root, step, readAnswers(step, form), form);
    };
    syncChoices();

    form.addEventListener('submit', event => {
      event.preventDefault();
      save();
    }, { signal });
    form.addEventListener('input', onFieldUpdate, { signal });
    form.addEventListener('change', onFieldUpdate, { signal });
    form.addEventListener('click', event => {
      const link = event.target.closest('[data-onboard-jump]');
      if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      save(link.getAttribute('href'));
    }, { signal });
    return () => controller.abort();
  },
};
