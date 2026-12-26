import { register, t } from '../../../shared/i18n.js';
import { FEATURES } from '../../../shared/features.js';
import { defaultQz } from '../../model.js';
import strings from './onboarding.i18n.js';

register(strings);

export const STEP_COUNT = 6;
export const activeStepCount = ({ includeAgent = FEATURES.agent } = {}) => (includeAgent ? STEP_COUNT : 5);
const REASONS = ['own', 'people', 'community', 'family'];
export const COUNTRIES = {
  CN: 'CNY', ID: 'IDR', SG: 'SGD', JP: 'JPY', US: 'USD', GB: 'GBP',
  HK: 'HKD', AU: 'AUD', CA: 'CAD', KR: 'KRW', DE: 'EUR', FR: 'EUR',
};
export const IMPORT_WAYS = ['connect', 'upload', 'template', 'empty'];
export const PROVIDERS = ['icbc', 'alipay', 'wechat', 'cmb', 'bca', 'gopay', 'dbs', 'paypay'];
export const AGENT_MODES = ['small', 'ask', 'off'];
export const MIN_DAILY = 100;
export const MAX_DAILY = 2000;
const defaults = defaultQz();

export function browserRegion(tag) {
  try {
    const country = new Intl.Locale(tag).maximize().region;
    if (Object.hasOwn(COUNTRIES, country)) return { country, currency: COUNTRIES[country] };
  } catch { /* An incomplete browser locale can have no region. */ }
  return { country: '', currency: defaults.profile.homeCurrency };
}

export function allowedStep(requested, onboarding, { includeAgent = true } = {}) {
  const maxStep = activeStepCount({ includeAgent });
  const unlocked = onboarding.done ? maxStep : Math.max(1, Math.min(maxStep, Math.trunc(Number(onboarding.step)) || 1));
  return /^[1-6]$/.test(requested) ? Math.min(unlocked, Number(requested)) : unlocked;
}

export function currencyOptions(qz) {
  return [...new Set([...Object.values(COUNTRIES), ...Object.keys(qz.fx.rates), qz.profile.homeCurrency])]
    .filter(code => /^[A-Z]{3}$/.test(code));
}

function requireChoice(valid, field) {
  if (valid) return;
  const error = new Error(t('onboard.invalid'));
  error.field = field;
  throw error;
}

/** Apply the current step to the revision-locked store draft. */
export function applyStep(qz, step, values, finishedAt = new Date().toISOString(), { includeAgent = true } = {}) {
  const onboarding = qz.onboarding;
  const maxStep = activeStepCount({ includeAgent });
  requireChoice(Number.isInteger(step) && step >= 1 && step <= allowedStep(undefined, onboarding, { includeAgent }));

  switch (step) {
    case 1: {
      const { reasons, initialRegion } = values;
      requireChoice(Array.isArray(reasons) && reasons.every(reason => REASONS.includes(reason)), 'reasons');
      onboarding.reasons = [...new Set(reasons)];
      if (initialRegion && !onboarding.region.currency) onboarding.region = { ...onboarding.region, ...initialRegion };
      break;
    }
    case 2: {
      const { country, currency, language } = values;
      requireChoice(country === '' || /^[A-Z]{2}$/.test(country), 'country');
      requireChoice(currencyOptions(qz).includes(currency), 'currency');
      requireChoice(['en', 'zh', 'auto'].includes(language), 'language');
      Object.assign(qz.profile, { country, homeCurrency: currency });
      qz.prefs.language = language;
      Object.assign(onboarding.region, { country, currency, language });
      break;
    }
    case 3: {
      const { homeView, textSize, theme } = values;
      requireChoice(['full', 'simple'].includes(homeView), 'homeView');
      requireChoice(['default', 'large', 'xl'].includes(textSize), 'textSize');
      requireChoice(['system', 'light', 'dark', 'contrast'].includes(theme), 'theme');
      const look = { homeView, textSize, theme };
      Object.assign(qz.prefs, look);
      Object.assign(onboarding.look, look);
      break;
    }
    case 4: {
      const { way, providers = [] } = values;
      requireChoice(IMPORT_WAYS.includes(way), 'way');
      requireChoice(Array.isArray(providers) && providers.every(provider => PROVIDERS.includes(provider)), 'providers');
      onboarding.import = { ...onboarding.import, way, providers: way === 'connect' ? [...new Set(providers)] : [] };
      break;
    }
    case 5: {
      const { groupsSeeTotalsOnly, searchableByEmail } = values;
      requireChoice(typeof groupsSeeTotalsOnly === 'boolean' && typeof searchableByEmail === 'boolean');
      const preferences = { groupsSeeTotalsOnly, searchableByEmail };
      Object.assign(qz.privacy.defaults, preferences);
      Object.assign(onboarding.privacy, preferences);
      if (!includeAgent) {
        if (qz.agent) qz.agent.enabled = false;
        onboarding.done = true;
        onboarding.finishedAt = finishedAt;
      }
      break;
    }
    case 6: {
      const { mode, perDay } = values;
      const name = String(values.name ?? '').trim();
      requireChoice(name.length <= 20, 'name');
      requireChoice(AGENT_MODES.includes(mode), 'mode');
      requireChoice(mode === 'off' || Number.isInteger(perDay) && perDay >= MIN_DAILY && perDay <= MAX_DAILY, 'perDay');
      const agent = qz.agent;
      Object.assign(agent, { name, enabled: mode !== 'off' });
      if (mode !== 'off') {
        Object.assign(agent.limits, {
          perDay,
          perPayment: mode === 'ask' ? 0 : Math.min(defaults.agent.limits.perPayment, perDay),
          perMonth: Math.max(perDay, agent.limits.perMonth),
          currency: qz.profile.homeCurrency,
        });
        Object.assign(agent.askFirst, { newPayee: true, overLimit: true, groupMoney: true, sharing: true });
        agent.mayDo.payKnownBills = true;
      }
      Object.assign(onboarding.agent, { name, mode, perDay });
      onboarding.done = true;
      onboarding.finishedAt = finishedAt;
      break;
    }
  }

  onboarding.step = Math.max(allowedStep(undefined, onboarding, { includeAgent }), Math.min(step + 1, maxStep));
}
