// "My money" tab bar (Transactions.dc.html), shared by the money, money-b and import pages.
import { t, register } from '../../../shared/i18n.js';
import { html, tabs } from '../../ui.js';
import strings from './tabs.i18n.js';

register(strings);

export const ITEMS = [
  ['activity', '/app/money', 'moneyTabs.activity'],
  ['budgets', '/app/money/budgets', 'moneyTabs.budgets'],
  ['accounts', '/app/money/accounts', 'moneyTabs.accounts'],
  ['reconcile', '/app/money/reconcile', 'moneyTabs.reconcile'],
  ['forecast', '/app/money/forecast', 'moneyTabs.forecast'],
  ['subscriptions', '/app/money/subscriptions', 'moneyTabs.subscriptions'],
  ['assets', '/app/money/assets', 'moneyTabs.assets'],
  ['reports', '/app/money/reports', 'moneyTabs.reports'],
  ['flows', '/app/money/flows', 'moneyTabs.flows'],
  ['categories', '/app/money/categories', 'moneyTabs.categories'],
];

/** active: activity | budgets | accounts | reports | flows | categories | '' (import pages) */
export const moneyTabs = (active, counts = {}) => tabs(t('moneyTabs.label'), ITEMS.map(([key, href, label]) => ({ href, label: t(label), active: key === active, count: counts[key] || 0 })));

/** The app bar names the current section. Route actions stay in the page so
 * their handlers and focus remain local, including after a sidebar change. */
export const moneyTools = (active, actions, counts) => html`
  ${moneyTabs(active, counts)}
  <div class="qz-book-tools" role="group" aria-label="${t(ITEMS.find(([key]) => key === active)[2])}">${actions}</div>`;
