// Native page registry: importing it does not register browser globals.
import { createTogetherPage } from '../pages/together/index.js';
import { renderTogether as renderTogetherPage, GROUP_KIND_LABELS, initialsOf } from '../pages/together/render.js';
import { createGroupPage } from '../pages/group/index.js';
import { renderGroup as renderGroupPage } from '../pages/group/render.js';
// 本批次（settings/inbox/categories/accounts/wallet/insights/organizations）：
// 七页 createPage 工厂同模式装载（页面文件顶层无相互 import，唯一 import
// 发生在本入口——手册 §7「零相互 import」的唯一例外）。
import { createPage as createSettingsPage } from '../pages/settings/index.js';
import { createPage as createInboxPage } from '../pages/inbox/index.js';
import { createPage as createCategoriesPage } from '../pages/categories/index.js';
import { createPage as createAccountsPage } from '../pages/accounts/index.js';
import { createPage as createWalletPage } from '../pages/wallet/index.js';
import { createPage as createInsightsPage } from '../pages/insights/index.js';
import { createPage as createOrganizationsPage } from '../pages/organizations/index.js';
// 流水与详情批次（本批次）：home/overview/transactions/detail/review 五页。
import { createPage as createHomePage } from '../pages/home/index.js';
import { createPage as createOverviewPage } from '../pages/overview/index.js';
import { createPage as createTransactionsPage } from '../pages/transactions/index.js';
import { createPage as createDetailPage } from '../pages/detail/index.js';
import { createPage as createReviewPage, reviewFields, updateReviewFields } from '../pages/review/index.js';
// budgets：My money 本地范围预算页（月度分类预算 / 支出归集 / 预算对比）。
import { createPage as createBudgetsPage } from '../pages/budgets/index.js';
// reports/money-flows：My money 本地范围新视图批次（报表月报 / 资金流向）。
// 页面文件已落地，转为正式静态 import（与上方各批次同一装载模式）。
import { createPage as createReportsPage } from '../pages/reports/index.js';
import { createPage as createMoneyFlowsPage } from '../pages/money-flows/index.js';
import { createPage as createAgentPage } from '../pages/agent/index.js';
import { createPage as createHelpPage } from '../pages/help/index.js';
// privacy：隐私与共享页（真实 /api/privacy/* + 既有 report-shares 接口）。
import { createPage as createPrivacyPage } from '../pages/privacy/index.js';
// components/chart.js（图表渲染原语：HOME_VIEW_META/renderTrendSvg/
// bindHomeFlowChart/renderKpi/renderHbars）——零相对依赖组件文件，
// 在本入口装载后挂到运行时桥（home/overview 的 chartApi 与 insights 页
// 的 QingZhangHzAppPages.chart 都从这里取）。
import * as chart from '../components/chart.js';

export const pageFactories = Object.freeze({
  home: createHomePage, overview: createOverviewPage, transactions: createTransactionsPage,
  review: createReviewPage, insights: createInsightsPage, categories: createCategoriesPage,
  accounts: createAccountsPage, organizations: createOrganizationsPage, together: createTogetherPage,
  group: createGroupPage, wallet: createWalletPage, inbox: createInboxPage,
  detail: createDetailPage, settings: createSettingsPage, budgets: createBudgetsPage,
  reports: createReportsPage, 'money-flows': createMoneyFlowsPage, privacy: createPrivacyPage, agent: createAgentPage, help: createHelpPage,
});
export const VIEWS = Object.freeze(Object.keys(pageFactories));

export function installPageRuntime(runtime, pagesBridge) {
  Object.assign(runtime, { renderTogetherPage, renderGroupPage, GROUP_KIND_LABELS, initialsOf, chart });
  Object.assign(pagesBridge, { reviewFields, updateReviewFields });
  pagesBridge.chart = { renderTrendSvg: chart.renderTrendSvg, renderHbars: chart.renderHbars, renderKpi: chart.renderKpi, bindTrendSplitCharts: chart.bindTrendSplitCharts };
}
