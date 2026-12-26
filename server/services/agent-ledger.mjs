import ledgerRules from '../../dist/shared/ledger-rules.cjs';
import createAgentQuery from '../../dist/shared/agent-query.cjs';
import '../../dist/report-stats.js';
import '../../dist/budgets.js';
import '../../dist/budget-stats.js';
import '../../dist/budget-scout.js';

// The classic scripts expose their pure engines on the host. Inject ledgerRules
// explicitly as the browser and server use different module entry points.
const monthFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit' });
export const agentLedger = createAgentQuery({
  currentMonth: () => monthFormatter.format(new Date()),
  ledgerRules, reports: globalThis.QingZhangReportStats, budgets: globalThis.QingZhangBudgets,
  budgetStats: globalThis.QingZhangBudgetStats, budgetScout: globalThis.QingZhangBudgetScout,
});
