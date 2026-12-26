// dist/qz/app/routes.js — every signed-in screen, its module, layout and nav item.
// Written once up front so feature slices only ADD page files at these paths and
// never edit this table. A missing module shows the "being built" state.
//
// layout: 'app'  → sidebar + top bar + phone tab bar (page renders <main> content)
//         'flow' → page renders its own .hz-flow header/body (design flow screens)
//         'bare' → nothing around the page (full-screen: simple home, scan, junior)
// nav:    which sidebar/tab item is current ('' = none)
// Design source for each route is named after the module (docs/Coffer_Horizon_Design_Source_v1.0/canvas).

const r = (path, module, layout = 'app', nav = '', design = '') => ({ path, module, layout, nav, design });

export const ROUTES = Object.freeze([
  // Home and my money — slice "money-a"
  r('/app/home', 'home/home.js', 'app', 'home', 'Home'),
  r('/app/home/simple', 'home/simple.js', 'bare', 'home', 'HomeSimple'),
  r('/app/money', 'money/activity.js', 'app', 'money', 'Transactions'),
  r('/app/money/entry/:id', 'money/entry.js', 'app', 'money', 'TxnDetail'),
  r('/app/money/entry/:id/edit', 'money/add-entry.js', 'flow', 'money', 'AddEntry'),
  r('/app/new', 'money/add-entry.js', 'flow', 'money', 'AddEntry'),
  r('/app/scan', 'money/scan.js', 'bare', 'money', 'ScanReceipt'),
  r('/app/search', 'search/search.js', 'app', '', 'Search'),
  // My money analysis and setup — slice "money-b"
  r('/app/money/budgets', 'money/budgets.js', 'app', 'money', 'Budgets'),
  r('/app/money/accounts', 'money/accounts.js', 'app', 'money', 'Accounts'),
  r('/app/money/reconcile', 'money/reconcile.js', 'app', 'money', 'Reconcile'),
  r('/app/money/forecast', 'money/forecast.js', 'app', 'money', 'Forecast'),
  r('/app/money/subscriptions', 'money/subscriptions.js', 'app', 'money', 'Subscriptions'),
  r('/app/money/assets', 'money/assets.js', 'app', 'money', 'Assets'),
  r('/app/money/reports', 'money/reports.js', 'app', 'money', 'Reports'),
  r('/app/money/flows', 'money/flows.js', 'app', 'money', 'MoneyFlows'),
  r('/app/money/categories', 'money/categories.js', 'app', 'money', 'Categories'),
  r('/app/money/review', 'money/review.js', 'app', 'money', 'Categories'),
  // Import — slice "import"
  r('/app/import', 'import/start.js', 'app', 'money', 'Import'),
  r('/app/import/connect', 'import/connect.js', 'app', 'money', 'ImportConnect'),
  r('/app/import/upload', 'import/upload.js', 'app', 'money', 'ImportUpload'),
  r('/app/import/review', 'import/review.js', 'app', 'money', 'ImportReview'),
  r('/app/import/template', 'import/template.js', 'app', 'money', 'ImportTemplate'),
  r('/app/import/history', 'import/history.js', 'app', 'money', 'Import'),
  // Together: groups and split bills — slice "together"
  r('/app/together', 'together/together.js', 'app', 'together', 'Together'),
  r('/app/together/new', 'together/new-group.js', 'flow', 'together', 'NewGroup'),
  r('/app/together/join', 'together/join.js', 'bare', 'together', 'JoinInvite'),
  r('/app/group/:id', 'together/group.js', 'app', 'together', 'Group'),
  r('/app/group/:id/split', 'together/split-bill.js', 'flow', 'together', 'SplitBill'),
  r('/app/group/:id/settle', 'together/settle-up.js', 'app', 'together', 'SettleUp'),
  r('/app/group/:id/settings', 'together/group-settings.js', 'app', 'together', 'GroupSettings'),
  r('/app/group/:id/pay', 'together/pay-link.js', 'app', 'together', 'PayRequest'),
  // Communities — slice "community"
  r('/app/community/new', 'community/new.js', 'flow', 'together', 'NewCommunity'),
  r('/app/community/:id', 'community/overview.js', 'app', 'together', 'Community'),
  r('/app/community/:id/ledger', 'community/ledger.js', 'app', 'together', 'CommunityLedger'),
  r('/app/community/:id/approvals', 'community/approvals.js', 'app', 'together', 'Approvals'),
  r('/app/community/:id/members', 'community/members.js', 'app', 'together', 'Members'),
  r('/app/community/:id/dues', 'community/dues.js', 'app', 'together', 'Dues'),
  r('/app/community/:id/report', 'community/report.js', 'app', 'together', 'AnnualReport'),
  r('/app/community/:id/settings', 'community/settings.js', 'app', 'together', 'CommunitySettings'),
  // Wallet (sandbox) — slice "wallet"
  r('/app/wallet', 'wallet/wallet.js', 'app', 'wallet', 'Wallet'),
  r('/app/wallet/add', 'wallet/add-money.js', 'flow', 'wallet', 'AddMoney'),
  r('/app/wallet/send', 'wallet/send.js', 'flow', 'wallet', 'Send'),
  r('/app/wallet/receive', 'wallet/receive.js', 'flow', 'wallet', 'Receive'),
  r('/app/wallet/cash-out', 'wallet/cash-out.js', 'flow', 'wallet', 'CashOut'),
  r('/app/wallet/payment/:id', 'wallet/payment.js', 'app', 'wallet', 'WalletTx'),
  r('/app/wallet/identity', 'wallet/identity.js', 'flow', 'wallet', 'Identity'),
  // Agent (Scout / 小探) — slice "agent"
  r('/app/agent', 'agent/ask.js', 'app', 'agent', 'Agent'),
  r('/app/agent/rules', 'agent/rules.js', 'app', 'agent', 'AgentRules'),
  r('/app/agent/activity', 'agent/activity.js', 'app', 'agent', 'AgentActivity'),
  r('/app/agent/approval/:id', 'agent/approval.js', 'flow', 'agent', 'AgentApproval'),
  r('/app/agent/wallet', 'agent/wallet.js', 'app', 'agent', 'AgentWallet'),
  // You: inbox, privacy, family, states — slice "you"
  r('/app/inbox', 'you/inbox.js', 'app', 'inbox', 'Inbox'),
  r('/app/privacy', 'you/privacy.js', 'app', 'privacy', 'Privacy'),
  r('/app/privacy/request/:id', 'you/share-request.js', 'flow', 'privacy', 'ShareRequest'),
  r('/app/settings/family', 'you/family.js', 'app', 'settings', 'Family'),
  r('/app/settings/family/:id', 'you/junior-home.js', 'bare', 'settings', 'JuniorHome'),
  r('/app/states', 'you/states.js', 'app', '', 'States'),
  // Settings — slice "settings"
  r('/app/settings', 'settings/display.js', 'app', 'settings', 'Settings'),
  r('/app/settings/profile', 'settings/profile.js', 'app', 'settings', 'SettingsProfile'),
  r('/app/settings/notifications', 'settings/notifications.js', 'app', 'settings', 'SettingsNotifications'),
  r('/app/settings/security', 'settings/security.js', 'app', 'settings', 'Security'),
  r('/app/settings/data', 'settings/data.js', 'app', 'settings', 'DataExport'),
  // Onboarding — slice "onboarding" (step 1–6)
  r('/app/welcome', 'onboarding/onboarding.js', 'flow', '', 'Onboard1'),
  r('/app/welcome/:step', 'onboarding/onboarding.js', 'flow', '', 'Onboard1'),
]);

export const REDIRECTS = Object.freeze({ '/app': '/app/home', '/app/': '/app/home', '/app/settings/display': '/app/settings' });

/** Match a pathname → { route, params } or null. */
export function matchRoute(pathname) {
  const clean = pathname.replace(/\/+$/, '') || '/';
  for (const route of ROUTES) {
    const names = [];
    const pattern = new RegExp(`^${route.path.replace(/:[a-zA-Z]+/g, name => { names.push(name.slice(1)); return '([^/]+)'; })}$`);
    const match = clean.match(pattern);
    if (match) {
      const params = {};
      names.forEach((name, index) => { params[name] = decodeURIComponent(match[index + 1]); });
      return { route, params };
    }
  }
  return null;
}
