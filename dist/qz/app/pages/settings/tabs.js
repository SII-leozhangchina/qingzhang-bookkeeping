// Settings tab bar (Settings.dc.html), shared by the settings and you (family) pages.
import { t, register } from '../../../shared/i18n.js';
import { tabs } from '../../ui.js';
import strings from './tabs.i18n.js';

register(strings);

const ITEMS = [
  ['profile', '/app/settings/profile', 'settingsTabs.profile'],
  ['data', '/app/settings/data', 'settingsTabs.data'],
  ['display', '/app/settings', 'settingsTabs.display'],
  ['notifications', '/app/settings/notifications', 'settingsTabs.notifications'],
  ['security', '/app/settings/security', 'settingsTabs.security'],
  ['family', '/app/settings/family', 'settingsTabs.family'],
];

/** active: profile | display | notifications | security | family | data */
export const settingsTabs = active => tabs(t('settingsTabs.label'), ITEMS.map(([key, href, label]) => ({ href, label: t(label), active: key === active })));
