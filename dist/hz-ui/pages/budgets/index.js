// =========================================================
// pages/budgets/ — 预算页（My money 月度分类预算）
//
// 本期接入前三项能力（月度分类预算 / 实际支出归集 / 预算与实际对比）：
//  - 月份选择：type=month 输入 + 上/下月切换（与 transactions 日历同款），
//    默认当前月；预算与支出按所选月份分列展示。
//  - 编辑/清除预算：按 分类×币种 设置或修改额度（输入元 → 按币种小数位
//    转整数分），行内草稿编辑（与 categories 页同模式）；持久化经
//    window.QingZhangHzAppPages 的 setBudget/updateBudget/clearBudget
//    （ledger-actions.js 具名动作 → commit(expectedRevision)，服务端确认
//    才提交权威）。REVISION_CONFLICT 时重读权威刷新展示并提示重试；
//    校验失败草稿不丢、行内报错；saving/clearing 防重复提交。
//  - 对比展示：QingZhangBudgetStats.budgetComparison 的整数字段
//    （spentCents/budgetCents/remainingCents/overspentCents）渲染
//    无预算/有剩余/恰好花完/超支 四态；比较一律整数分，展示才经
//    QingZhangCofferLocal.money(cents/100, currency) 格式化（零小数
//    币种 JPY/IDR 由 amountDigits 决定输入步长与精度）。
//
// 数据口径（与统计层一致，见 dist/budget-stats.js 头注）：
//  - categoryId 即支出分类的原始标签（'' = 未分类）；预算键不含月份外
//    的展示投影——分类改名/合并后旧标签预算仍按原标签对账，行上标注
//    「分类已移除/已合并」提示（引用核对由页面负责，存储层不猜测）。
//  - 分类来源与其他页一致：桥 categoriesFor('expense')（兼容视图），
//    含未分类哨兵项；多币种正确分列（币种来源 = 账本币种 ∪ 所选月支出
//    ∪ 所选月预算）。
//
// 剩余三项能力（80% 提醒 / Scout 建议 / 结余参考）在本页呈现：
//  - 提醒开关 + 当月命中提示（§「预算提醒」卡片，mm/budgets.alerts.*）；
//  - Scout 建议卡片（当前月；模块/桥缺席时如实降级 unavailable）；
//  - 结余参考卡片（上一自然月只读参考，绝不写入）。
//
// 静态壳（页头 data-i18n mm.budgets.title/subtitle）在 dist/app.html
// 的 budgetsView；本文件 render 只填 #budgetsBody。全部文案经 t(key)
// 每次 render 重新求值（settings 切语言 → controller.renderCurrent →
// render 重建）。导航选中态由 controller.applyViewChrome 统一处理。
//
// §7 零相对依赖：除本页 local.js 外不 import 兄弟模块；协议见 app/page.js
// （createPage(context) → { id, mount, render, unmount, hasDraft }）。
// =========================================================

import { createLocal } from './local.js';

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
const T = () => host().QingZhangI18n;
const t = (key, params) => T().t(key, params);
const $ = (selector, scope) => (scope || (typeof document === 'undefined' ? null : document)).querySelector(selector);
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
const MINUS = '\u2212'; // 真减号
function money(cents, currency) { return host().QingZhangCofferLocal.money(cents / 100, currency); }
function digitsOf(currency) { return host().QingZhangCofferLocal.amountDigits(currency); }
function bridge() { return host().QingZhangHzAppPages || {}; }
function contextState() {
  // store 权威优先（与桥 listBudgets 同一数据源）；HzUI 钩子兜底（vm/冒烟）。
  const holder = host().QingZhangHzAppRouter;
  const store = holder && holder.store;
  if (store && typeof store.getState === 'function') return store.getState();
  const h = host().QingZhangHzUI;
  return (h && typeof h.getState === 'function' ? h.getState() : { transactions: [], accounts: [], categories: [] }) || { transactions: [], accounts: [], categories: [] };
}
function toast(message) { const b = bridge(); if (b.toast) b.toast(message); }
function option(value, label, chosen) { return `<option value="${esc(value)}"${value===chosen?' selected':''}>${esc(label)}</option>`; }
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
function currentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function shiftMonth(month, step) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + step, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
// 预算键与存储层 keyOf 同构（month|categoryId|currency），仅作 DOM 定位。
function keyOf(record) { return `${record.month}|${record.categoryId}|${record.currency}`; }
// 行编辑按钮 data-budget-edit 的值即 keyOf（month|categoryId|currency）；
// categoryId 可含 '|'（ opaque 标签），故月份取首段、币种取末段、中间
// 全部归 categoryId——与存储层键规范化同构，不做二次猜测。
function keyFromEditValue(value) {
  const text = String(value ?? '');
  const first = text.indexOf('|'), last = text.lastIndexOf('|');
  if (first < 0 || last <= first) return null;
  return { month: text.slice(0, first), categoryId: text.slice(first + 1, last), currency: text.slice(last + 1) };
}
function categoryLabel(categoryId) { return categoryId === '' ? t('mm.budgets.uncategorized') : categoryId; }
function currenciesOf(state, month, budgets) {
  return [...new Set([
    'CNY',
    ...state.accounts.map(a => a.currency).filter(Boolean),
    ...state.transactions.map(txn => txn.currency).filter(Boolean),
    ...budgets.filter(b => b.month === month).map(b => b.currency),
  ])].sort();
}
// 分类引用核对（存储层不校验分类存在性，页面负责标注）：
//  '' 未分类恒合法；标签在兼容视图/账本分类中 → 正常；被 legacyCategoryMap
//  合并 → 「已合并 → 新分类」；两者皆无 → 「分类已移除」（仍可编辑/清除）。
function categoryStatus(categoryId, state) {
  if (categoryId === '') return { kind: 'ok', label: categoryLabel(categoryId) };
  const b = bridge();
  const view = (typeof b.categoriesFor === 'function' ? b.categoriesFor('expense', true) : []);
  if (view.some(c => c.label === categoryId) || (state.categories || []).some(c => c.flow === 'expense' && c.label === categoryId)) {
    return { kind: 'ok', label: categoryId };
  }
  const mapping = (b.config || {}).legacyCategoryMap || {};
  const mapped = mapping[categoryId];
  if (typeof mapped === 'string' && mapped) return { kind: 'merged', label: categoryId, target: mapped };
  return { kind: 'missing', label: categoryId };
}
// 金额输入（元）→ 整数分：按币种小数位校验精度（JPY/IDR 零小数），
// 字符串拼整数避免浮点乘法误差；上限与存储层一致（< 1e14 分）。
// 零小数币种输入即整数元，转分同样 ×100（与统计层 L.cents(amount) 同口径，
// 展示 money(cents/100) 才回到元）。
function parseAmountCents(raw, currency) {
  const text = String(raw ?? '').trim();
  if (!text) return { error: t('mm.budgets.error.empty') };
  const digits = digitsOf(currency);
  const pattern = digits === 0 ? /^\d+$/ : new RegExp(`^\\d+(?:\\.\\d{1,${digits}})?$`);
  if (!pattern.test(text)) return { error: t('mm.budgets.error.amount', { currency, digits }) };
  const [whole, fraction = ''] = text.split('.');
  const cents = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents >= 1e14) return { error: t('mm.budgets.error.toolarge') };
  return { cents };
}
// 整数分 → 输入框回显（元字符串，按币种小数位；不引入浮点误差）。
// 零小数币种（JPY/IDR）：amountCents 仍是分口径（与统计层 L.cents 一致，
// 展示 cents/100），输入回显同样 cents/100 取整——输入 1000（JPY 元）
// 存 100000 分，回显 1000。
function centsToInput(cents, currency) {
  const digits = digitsOf(currency);
  if (digits === 0) return String(Math.round(cents / 100));
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

// 新增表单 DOM → local.add 草稿（render 重建前收集，避免输入丢失）。
function syncAddForm(local) {
  const target = $('#budgetAddTarget');
  if (!target) return;
  const amount = $('#budgetAddAmount');
  const at = target.value.lastIndexOf('|');
  if (at < 0) return;
  local.add = {
    categoryId: target.value.slice(0, at),
    currency: target.value.slice(at + 1),
    raw: amount ? amount.value : '',
    error: local.add ? local.add.error : '',
  };
}

// ---------- 预算提醒（80% 阈值站内提醒）：开关 + 当月命中提示 ----------
// 纯逻辑核心在 dist/budget-alerts.js（QingZhangBudgetAlerts，阈值判定/
// 快照合并/已读状态，老账本无 budgetAlerts 字段视为关闭）；读写动作在
// ledger-actions.js（setBudgetAlertsEnabled/alertsEnabled/listAlerts），
// 经 actions-legacy 桥（window.QingZhangHzAppPages）暴露给本页。桥键
// 缺席（vm/冒烟宿主）时如实降级：不渲染开关（不造假状态）。
// 提醒快照只读展示：阈值百分比 = spent*100/budget（整数分换算，零预算
// 有支出按 100% 展示）；「已读」状态在收件箱页处理，本页只提示命中。
function alertsEnabledSafe() {
  const b = bridge();
  try { return typeof b.alertsEnabled === 'function' ? b.alertsEnabled() : null; } catch { return null; }
}
function listAlertsSafe() {
  const b = bridge();
  try { return typeof b.listAlerts === 'function' ? b.listAlerts(contextState().transactions, new Date()) : null; } catch { return null; }
}
function alertPercentOf(alert) {
  if (!Number.isSafeInteger(alert.spentCents) || !Number.isSafeInteger(alert.budgetCents) || alert.budgetCents < 0) return null;
  if (alert.budgetCents === 0) return alert.spentCents > 0 ? 100 : 0;
  return Math.round(alert.spentCents * 100 / alert.budgetCents);
}
function alertsCardHtml(local, month) {
  const b = bridge();
  if (typeof b.setBudgetAlertsEnabled !== 'function' || typeof b.alertsEnabled !== 'function') return '';
  const enabled = alertsEnabledSafe();
  if (enabled === null) return '';
  const toggling = Boolean(local.alertToggling);
  // 当前月命中提示：只对「所选月份 === 当前自然月」的提醒展示（提醒
  // 本身只针对当前月，见 budget-alerts.js 头注；其他月份不提示）。
  const nowMonth = currentMonth();
  const alerts = month === nowMonth ? (listAlertsSafe() || []) : [];
  const hits = alerts.map(alert => ({ alert, percent: alertPercentOf(alert) }));
  const rowsHtml = enabled && hits.length
    ? `<ul class="body" style="margin:0;padding-inline-start:22px;display:flex;flex-direction:column;gap:6px">${hits.map(({ alert, percent }) => `
        <li>${esc(alert.categoryId === '' ? t('budgets.alerts.item.uncategorized', { currency: alert.currency }) : t('budgets.alerts.item.title', { category: alert.categoryId, currency: alert.currency }))} · ${esc(percent === null ? t('budgets.alerts.threshold.unknown') : t('budgets.alerts.threshold', { percent }))}${alert.spentCents > alert.budgetCents ? ` · ${esc(t('budgets.alerts.overspent', { amount: money(alert.spentCents - alert.budgetCents, alert.currency) }))}` : ''}</li>`).join('')}</ul>`
    : '';
  const hint = enabled ? t('budgets.alerts.subtitle') : t('budgets.alerts.disabled.hint');
  return `<section class="hz-card" style="display:flex;flex-direction:column;gap:8px" aria-label="${esc(t('budgets.alerts.title'))}">
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <h2 class="heading" style="margin:0">${esc(t('budgets.alerts.title'))}</h2>
      <button class="hz-btn hz-btn--${enabled ? 'ghost' : 'primary'} hz-btn--sm" type="button" id="budgetAlertsToggle" ${toggling ? 'disabled' : ''} aria-pressed="${enabled}">${esc(toggling ? t('mm.form.saving') : enabled ? t('budgets.alerts.disable') : t('budgets.alerts.enable'))}</button>
      <span class="hz-count hz-count--quiet">${hits.length}</span>
    </div>
    <p class="small hz-muted" style="margin:0">${esc(hint)}</p>
    ${rowsHtml}
    ${!enabled ? '' : (hits.length ? '' : `<p class="small hz-muted" style="margin:0">${esc(t('budgets.alerts.empty'))}</p>`)}
    <p class="qz-formerror" id="budgetAlertsError" role="alert" style="margin:0" ${local.alertError ? '' : 'hidden'}>${esc(local.alertError || '')}</p>
  </section>`;
}

// ---------- Scout 额度调整建议（当前自然月，跨预算调拨） ----------
// 纯逻辑核心在 dist/budget-scout.js（QingZhangBudgetScout.buildSuggestions，
// 四个已完结月的缺口/结余证据 → 同币种「缺口分类 ← 结余分类」建议）；接受/
// 忽略动作由 ledger-actions.js 提供（acceptBudgetScout/dismissBudgetScout，
// 经桥暴露，接受 = 一次 expectedRevision 提交原子改写两条预算）。模块或桥
// 键缺席时如实降级 unavailable（不渲染建议、不造假数据）；建议为空时区分
// 「证据不足」（不足 4 个已完结月/无 3 个达标月）与「暂无建议」——判断用
// scout 模块自身导出的纯函数，缺席时退化为通用空态文案。
// 本页只读渲染 + 用户点击触发写入；render 绝不产生提交。
function scoutApi() { return host().QingZhangBudgetScout || null; }
function scoutSuggestionsSafe() {
  const core = scoutApi();
  const b = bridge();
  if (!core || typeof core.buildSuggestions !== 'function') return null;
  // 优先桥动作（ledger-actions.listBudgetScoutSuggestions：与纯核心同一
  // 口径，从权威 state 计算）；桥缺席（vm/冒烟）直接调纯核心。两者都只读。
  if (typeof b.listBudgetScoutSuggestions === 'function') {
    try { return b.listBudgetScoutSuggestions(contextState().transactions); } catch { return null; }
  }
  try { return core.buildSuggestions(contextState(), contextState().transactions, new Date()); } catch { return null; }
}
// 证据不足判定：历史窗（当前月前 4 个已完结月）内「有预算的月份」少于 4
// → 明确解释 Scout 还不能给建议（不是无建议，是无证据）。
function scoutInsufficientEvidence() {
  const core = scoutApi();
  const stats = host().QingZhangBudgetStats;
  const b = bridge();
  if (!core || !stats || typeof b.listBudgets !== 'function') return false;
  try {
    const months = core.historyMonths(new Date());
    const budgets = b.listBudgets({});
    const budgetedMonths = new Set(budgets.map(row => row.month).filter(m => months.includes(m)));
    return budgetedMonths.size < months.length;
  } catch { return false; }
}
function scoutRowHtml(suggestion, busy) {
  const label = target => esc(target.categoryId === '' ? t('budgets.scout.category.uncategorized') : target.categoryId);
  // 展示值兜底：cents 缺席/非有限数（NaN/Infinity）按 0 渲染，行降级不崩溃
  // （money 内部 Number(n)||0 只挡 NaN，不挡 Infinity）。
  const cents = value => Number.isFinite(value) ? value : 0;
  const months = side => Array.isArray(side) ? side : [];
  const adjustCents = cents(suggestion.adjustCents);
  const targetAfterCents = cents(suggestion.target.targetBudgetAfterCents);
  const donorAfterCents = cents(suggestion.donor.donorBudgetAfterCents);
  const currency = suggestion.currency || 'CNY';
  return `<div style="padding:10px 0;border-top:1px solid var(--line)" data-scout-row="${esc(suggestion.id)}">
    <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
      <div style="min-width:200px;flex:1">
        <strong>${label(suggestion.target)}</strong>
        <span class="small hz-muted" style="display:block">${esc(t('budgets.scout.evidence.deficit', { n: months(suggestion.target.deficitMonths).length, month: months(suggestion.target.deficitMonths)[0]?.month || suggestion.currentMonth }))} · ${esc(t('budgets.scout.avg', { amount: money(cents(suggestion.target.avgDeficitCents), currency) }))}</span>
      </div>
      <span class="hz-i hz-i--arrow-left-right" aria-hidden="true"></span>
      <div style="min-width:200px;flex:1">
        <strong>${label(suggestion.donor)}</strong>
        <span class="small hz-muted" style="display:block">${esc(t('budgets.scout.evidence.surplus', { n: months(suggestion.donor.surplusMonths).length, month: months(suggestion.donor.surplusMonths)[0]?.month || suggestion.currentMonth }))} · ${esc(t('budgets.scout.avg', { amount: money(cents(suggestion.donor.avgSurplusCents), currency) }))}</span>
      </div>
      <div class="is-num" style="min-width:110px"><span class="small hz-muted" style="display:block">${esc(t('budgets.scout.adjust'))}</span><span class="hz-amount" style="color:var(--inflow)">${money(adjustCents, currency)}</span></div>
      <span class="hz-chip" style="cursor:default">${esc(suggestion.currency)}</span>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-scout-accept="${esc(suggestion.id)}" ${busy ? 'disabled' : ''}>${esc(busy ? t('mm.form.saving') : t('budgets.scout.accept'))}</button>
        <button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-scout-dismiss="${esc(suggestion.id)}" ${busy ? 'disabled' : ''}>${esc(t('budgets.scout.dismiss'))}</button>
      </div>
    </div>
    <p class="small hz-muted" style="margin:4px 0 0">${esc(t('budgets.scout.transfer', {
      target: suggestion.target.categoryId === '' ? t('budgets.scout.category.uncategorized') : suggestion.target.categoryId,
      from: money(cents(suggestion.target.currentBudgetCents), currency),
      to: money(targetAfterCents, currency),
    }))}${esc(t('budgets.scout.transfer.donor', {
      donor: suggestion.donor.categoryId === '' ? t('budgets.scout.category.uncategorized') : suggestion.donor.categoryId,
      from: money(cents(suggestion.donor.currentBudgetCents), currency),
      to: money(donorAfterCents, currency),
    }))}</p>
  </div>`;
}
function scoutCardHtml(local) {
  const b = bridge();
  const core = scoutApi();
  const actionsReady = typeof b.acceptBudgetScout === 'function' && typeof b.dismissBudgetScout === 'function';
  if (!core || !actionsReady) {
    // 模块/动作缺席：如实「组件未加载」（与预算主表 mm.budgets.unavailable
    // 同一降级形态，绝不渲染假建议）。
    return `<section class="hz-card" style="display:flex;flex-direction:column;gap:8px" aria-label="${esc(t('budgets.scout.title'))}">
      <h2 class="heading" style="margin:0">${esc(t('budgets.scout.title'))}</h2>
      <p class="small hz-muted" style="margin:0">${esc(t('budgets.scout.unavailable'))}</p>
    </section>`;
  }
  const suggestions = scoutSuggestionsSafe();
  if (suggestions === null) {
    return `<section class="hz-card" style="display:flex;flex-direction:column;gap:8px" aria-label="${esc(t('budgets.scout.title'))}">
      <h2 class="heading" style="margin:0">${esc(t('budgets.scout.title'))}</h2>
      <p class="small hz-muted" style="margin:0">${esc(t('budgets.scout.unavailable'))}</p>
    </section>`;
  }
  const nowMonth = currentMonth();
  const insufficient = !suggestions.length && scoutInsufficientEvidence();
  const inner = suggestions.length
    ? suggestions.map(suggestion => scoutRowHtml(suggestion, local.scoutBusy.has(suggestion.id))).join('')
    : `<p class="small hz-muted" style="margin:0;padding:10px 0">${esc(insufficient ? t('budgets.scout.insufficient') : t('budgets.scout.empty'))}</p>`;
  return `<section class="hz-card hz-card--flush" style="padding:2px 20px" aria-label="${esc(t('budgets.scout.title'))}">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:16px 2px 4px">
      <h2 class="heading" style="margin:0">${esc(t('budgets.scout.title'))}</h2>
      <span class="small hz-muted">${esc(t('budgets.scout.note', { month: nowMonth }))}</span>
    </div>
    ${inner}
  </section>`;
}

// ---------- 结余参考（上一自然月只读） ----------
// 纯逻辑核心在 dist/budget-savings.js（QingZhangBudgetSavings.savingsReference：
// viewedMonth 的上一自然月、有预算分类的 预算−支出 合计，按币种分列、绝不
// 跨币种相加）。只读卡片：没有接受按钮、没有任何写入口；币种行「无正结余」
// 如实展示（零结余 = 明确的 0 文案，不用 0 冒充无数据）。模块缺席 → 如实
// unavailable；无预算月 → no-budget 状态文案。
function savingsApi() { return host().QingZhangBudgetSavings || null; }
function savingsReferenceSafe(month) {
  const core = savingsApi();
  const b = bridge();
  if (!core || typeof core.savingsReference !== 'function' || typeof b.listBudgets !== 'function') return null;
  try { return core.savingsReference(contextState().transactions, b.listBudgets({}), month); } catch { return null; }
}
function savingsCardHtml(local, month) {
  const core = savingsApi();
  if (!core) {
    return `<section class="hz-card" style="display:flex;flex-direction:column;gap:8px" aria-label="${esc(t('budgets.savings.title'))}">
      <h2 class="heading" style="margin:0">${esc(t('budgets.savings.title'))}</h2>
      <p class="small hz-muted" style="margin:0">${esc(t('budgets.savings.unavailable'))}</p>
    </section>`;
  }
  const reference = savingsReferenceSafe(month);
  if (!reference) {
    return `<section class="hz-card" style="display:flex;flex-direction:column;gap:8px" aria-label="${esc(t('budgets.savings.title'))}">
      <h2 class="heading" style="margin:0">${esc(t('budgets.savings.title'))}</h2>
      <p class="small hz-muted" style="margin:0">${esc(t('budgets.savings.unavailable'))}</p>
    </section>`;
  }
  const stateText = reference.state === 'no-budget' ? t('budgets.savings.state.nobudget')
    : reference.state === 'positive' ? t('budgets.savings.state.positive') : t('budgets.savings.state.nonpositive');
  const rowsHtml = reference.currencies.map(g => `<div style="padding:10px 0;border-top:1px solid var(--line)" data-savings-currency="${esc(g.currency)}">
      <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
        <span class="hz-chip" style="cursor:default">${esc(g.currency)}</span>
        <div class="is-num" style="min-width:110px"><span class="small hz-muted" style="display:block">${esc(t('budgets.savings.col.budget'))}</span><span class="hz-amount">${money(g.budgetTotalCents, g.currency)}</span></div>
        <div class="is-num" style="min-width:110px"><span class="small hz-muted" style="display:block">${esc(t('budgets.savings.col.spent'))}</span><span class="hz-amount">${money(g.spentTotalCents, g.currency)}</span></div>
        <div class="is-num" style="min-width:110px"><span class="small hz-muted" style="display:block">${esc(t('budgets.savings.col.savings'))}</span><span class="hz-amount" style="color:${g.savingsCents > 0 ? 'var(--inflow)' : 'var(--danger)'}">${money(g.savingsCents, g.currency)}</span><span class="small hz-muted" style="display:block">${esc(t(g.savingsCents > 0 ? 'budgets.savings.currency.positive' : 'budgets.savings.currency.nonpositive'))}</span></div>
        <div class="is-num" style="min-width:90px"><span class="small hz-muted" style="display:block">${esc(t('budgets.savings.col.rows'))}</span><span class="hz-amount">${g.rowCount}</span></div>
      </div>
    </div>`).join('');
  return `<section class="hz-card hz-card--flush" style="padding:2px 20px" aria-label="${esc(t('budgets.savings.title'))}">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:16px 2px 4px">
      <h2 class="heading" style="margin:0">${esc(t('budgets.savings.title'))}</h2>
      <span class="small hz-muted">${esc(t('budgets.savings.prevmonth', { month: reference.prevMonth }))}</span>
    </div>
    <div style="padding:0 2px">
      <p class="small hz-muted" style="margin:0">${esc(stateText)}</p>
      ${reference.currencies.length ? `<p class="small hz-muted" style="margin:4px 0 0">${esc(t('budgets.savings.asof', { month }))}</p>` : ''}
    </div>
    ${rowsHtml}
    <p class="small hz-muted" style="margin:0;padding:10px 2px">${esc(t('budgets.savings.readonly'))}</p>
  </section>`;
}
// ---------- 渲染 ----------
function comparisonRows(state, month) {
  const stats = host().QingZhangBudgetStats;
  const b = bridge();
  if (!stats || typeof b.listBudgets !== 'function') return null;
  const budgets = b.listBudgets({ month });
  // budgetComparison 覆盖支出键∪预算键并集；只取所选月份（其余月份归集
  // 结果丢弃，不影响正确性——去重/flow 口径由统计层保证）。
  return stats.budgetComparison(state.transactions, budgets).filter(row => row.month === month);
}
function statusBadge(row) {
  if (row.status === 'no-budget') return `<span class="hz-status hz-status--neutral">${esc(t('mm.budgets.status.none'))}</span>`;
  if (row.status === 'overspent') return `<span class="hz-status hz-status--danger">${esc(t('mm.budgets.status.over'))}</span>`;
  if (row.status === 'on-budget') return `<span class="hz-status hz-status--pending">${esc(t('mm.budgets.status.exact'))}</span>`;
  return `<span class="hz-status hz-status--ok">${esc(t('mm.budgets.status.within'))}</span>`;
}
function progressHtml(row) {
  if (row.status === 'no-budget') return '';
  // 百分比只做展示投影（整数分比较后再换算），进度封顶 100%。
  const percent = row.budgetCents === 0 ? (row.spentCents > 0 ? 100 : 0) : Math.min(100, Math.round(row.spentCents * 100 / row.budgetCents));
  const variant = row.status === 'overspent' ? ' hz-progress--over' : '';
  return `<div class="hz-progress hz-progress--sm${variant}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-label="${esc(t('mm.budgets.progress.aria', { percent }))}"><span style="width:${percent}%"></span></div>`;
}
function remainingHtml(row) {
  if (row.status === 'no-budget') return '<span class="hz-muted">—</span>';
  if (row.status === 'overspent') return `<span class="hz-amount" style="color:var(--danger)">${MINUS}${money(row.overspentCents, row.currency)}</span><span class="small hz-muted" style="display:block">${esc(t('mm.budgets.overspentby'))}</span>`;
  if (row.status === 'on-budget') return `<span class="hz-amount">${money(0, row.currency)}</span><span class="small hz-muted" style="display:block">${esc(t('mm.budgets.spentall'))}</span>`;
  return `<span class="hz-amount" style="color:var(--inflow)">${money(row.remainingCents, row.currency)}</span>`;
}
function categoryCellHtml(row, state) {
  const status = categoryStatus(row.categoryId, state);
  const hint = status.kind === 'merged' ? t('mm.budgets.cat.merged', { target: status.target })
    : status.kind === 'missing' ? t('mm.budgets.cat.missing') : '';
  return `<strong>${esc(status.label)}</strong>${hint ? `<span class="small hz-muted" style="display:block">${esc(hint)}</span>` : ''}`;
}
function draftFormHtml(draft) {
  const saving = Boolean(draft.saving);
  return `<div class="hz-pop-in" style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;padding:10px 0;border-top:1px solid var(--line)" data-budget-draft-row="${esc(keyOf(draft))}">
    <label class="qz-field" style="min-width:160px"><span class="qz-label">${esc(t('mm.budgets.amount', { currency: draft.currency }))}</span><input class="hz-input" id="budgetDraftAmount" inputmode="decimal" value="${esc(draft.raw)}" placeholder="${esc(digitsOf(draft.currency) === 0 ? '0' : '0.00')}" aria-label="${esc(t('mm.budgets.amount', { currency: draft.currency }))}" ${saving ? 'disabled' : ''}></label>
    <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" id="budgetDraftSave" ${saving ? 'disabled' : ''}>${esc(saving ? t('mm.form.saving') : t('common.save'))}</button>
    <button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" id="budgetDraftCancel" ${saving ? 'disabled' : ''}>${esc(t('common.cancel'))}</button>
    <p class="qz-formerror" id="budgetDraftError" role="alert" style="flex-basis:100%;margin:0" ${draft.error ? '' : 'hidden'}>${esc(draft.error || '')}</p>
  </div>`;
}
function rowHtml(row, local, state) {
  const key = keyOf(row);
  const draft = local.draft && keyOf(local.draft) === key ? local.draft : null;
  const clearing = local.clearing === key;
  const busy = Boolean((local.draft && local.draft.saving) || local.clearing);
  const hasBudget = row.budgetCents !== null;
  return `<div style="padding:12px 0;border-top:1px solid var(--line)" data-budget-row="${esc(key)}" data-budget-status="${row.status}">
    <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
      <div style="min-width:140px;flex:1">${categoryCellHtml(row, state)}</div>
      <span class="hz-chip" style="cursor:default">${esc(row.currency)}</span>
      <div class="is-num" style="min-width:120px"><span class="small hz-muted" style="display:block">${esc(t('mm.budgets.col.spent'))}</span><span class="hz-amount">${money(row.spentCents, row.currency)}</span><span class="small hz-muted" style="display:block">${esc(t('mm.entries', { n: row.count }))}</span></div>
      <div class="is-num" style="min-width:120px"><span class="small hz-muted" style="display:block">${esc(t('mm.budgets.col.budget'))}</span>${hasBudget ? `<span class="hz-amount">${money(row.budgetCents, row.currency)}</span>` : `<span class="hz-muted">—</span>`}</div>
      <div class="is-num" style="min-width:120px"><span class="small hz-muted" style="display:block">${esc(t('mm.budgets.col.remaining'))}</span>${remainingHtml(row)}</div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${statusBadge(row)}
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-budget-edit="${esc(key)}" ${busy ? 'disabled' : ''}>${esc(hasBudget ? t('common.edit') : t('mm.budgets.set'))}</button>
        ${hasBudget ? `<button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-budget-clear="${esc(key)}" ${busy ? 'disabled' : ''}>${esc(clearing ? t('mm.budgets.clearing') : t('mm.budgets.clear'))}</button>` : ''}
      </div>
    </div>
    ${progressHtml(row)}
    ${draft ? draftFormHtml(draft) : ''}
  </div>`;
}
// 「新增预算」候选：所选月尚无预算、且无支出的 分类×币种 组合（有支出
// 无预算的行已由对比并集展示，可直接在行上设置）。分类含未分类哨兵。
function addFormHtml(local, state, month, rows, currencies) {
  const b = bridge();
  const categories = typeof b.categoriesFor === 'function' ? b.categoriesFor('expense') : [];
  const covered = new Set(rows.map(row => `${row.categoryId}|${row.currency}`));
  const choices = [];
  const seen = new Set();
  for (const currency of currencies) {
    for (const c of [{ label: '' }, ...categories]) {
      const choiceKey = `${c.label}|${currency}`;
      if (covered.has(choiceKey) || seen.has(choiceKey)) continue;
      seen.add(choiceKey);
      choices.push({ categoryId: c.label, currency });
    }
  }
  if (!choices.length) return '';
  const add = local.add || { categoryId: choices[0].categoryId, currency: choices[0].currency, raw: '', error: '' };
  const selectedKey = `${add.categoryId}|${add.currency}`;
  const saving = Boolean(local.draft && local.draft.saving);
  return `<section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-label="${esc(t('mm.budgets.add.title'))}">
    <h2 class="heading" style="margin:0">${esc(t('mm.budgets.add.title'))}</h2>
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">
      <label class="qz-field" style="min-width:200px"><span class="qz-label">${esc(t('mm.budgets.add.target'))}</span><select class="hz-select" id="budgetAddTarget" ${saving ? 'disabled' : ''}>${choices.map(c => option(`${c.categoryId}|${c.currency}`, `${categoryLabel(c.categoryId)} · ${c.currency}`, selectedKey)).join('')}</select></label>
      <label class="qz-field" style="min-width:160px"><span class="qz-label">${esc(t('mm.budgets.amount', { currency: add.currency }))}</span><input class="hz-input" id="budgetAddAmount" inputmode="decimal" value="${esc(add.raw)}" placeholder="${esc(digitsOf(add.currency) === 0 ? '0' : '0.00')}" ${saving ? 'disabled' : ''}></label>
      <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" id="budgetAddSave" ${saving ? 'disabled' : ''}>${esc(t('mm.budgets.set'))}</button>
    </div>
    <p class="qz-formerror" id="budgetAddError" role="alert" style="margin:0" ${add.error ? '' : 'hidden'}>${esc(add.error || '')}</p>
  </section>`;
}
function renderBudgets(local, context) {
  const body = $('#budgetsBody');
  if (!body) return;
  // 新增表单的 DOM 值先收进草稿（render 会重建 innerHTML，未收集的值会丢）。
  syncAddForm(local);
  if (!MONTH_PATTERN.test(local.month || '')) local.month = currentMonth();
  // 跨页月份手递（收件箱提醒行「查看」→ 本页精确月份）：读
  // store.runtime.budgetsFocusMonth，消费一次即清除（consume-once——
  // 之后切走再切回不跳回旧月份；render 期间无值零动作）。读取面只在
  // QingZhangHzAppRouter.store 在场时生效（测试/冒烟宿主无 router 面时
  // getRuntime 兜底 {}，行为不变）。
  try {
    const holder = host().QingZhangHzAppRouter;
    const runtimeStore = holder && holder.store;
    if (runtimeStore && typeof runtimeStore.getRuntime === 'function') {
      const focus = runtimeStore.getRuntime().budgetsFocusMonth;
      if (MONTH_PATTERN.test(String(focus || ''))) {
        local.month = String(focus);
        local.draft = null; local.add = null;
        if (typeof runtimeStore.setRuntime === 'function') runtimeStore.setRuntime({ budgetsFocusMonth: null });
      }
    }
  } catch (e) { /* 手递读取失败按无值处理 */ }
  const month = local.month;
  const state = contextState();
  const b = bridge();
  const stats = host().QingZhangBudgetStats;
  const rows = comparisonRows(state, month);
  const budgets = typeof b.listBudgets === 'function' ? b.listBudgets({ month }) : [];
  const currencies = currenciesOf(state, month, budgets);
  const unavailable = !stats || typeof b.listBudgets !== 'function';
  const monthLabel = esc(t('mm.budgets.month.title', { month }));
  body.innerHTML = `
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      <button class="hz-btn hz-btn--secondary hz-btn--icon hz-btn--sm" type="button" id="budgetPrevMonth" aria-label="${esc(t('review.month.prev'))}"><span class="hz-i hz-i--chevron-left" aria-hidden="true"></span></button>
      <input class="hz-input" type="month" id="budgetMonth" value="${esc(month)}" aria-label="${esc(t('review.month.select'))}" style="min-height:36px;width:auto">
      <button class="hz-btn hz-btn--secondary hz-btn--icon hz-btn--sm" type="button" id="budgetNextMonth" aria-label="${esc(t('review.month.next'))}"><span class="hz-i hz-i--chevron-right" aria-hidden="true"></span></button>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="budgetThisMonth">${esc(t('mm.budgets.thismonth'))}</button>
      <span class="small hz-muted" style="margin-left:auto">${esc(t('mm.budgets.scope.note'))}</span>
    </div>
    ${unavailable ? `<p class="qz-formerror" role="alert">${esc(t('mm.budgets.unavailable'))}</p>` : ''}
    <section class="hz-card hz-card--flush" style="padding:2px 20px" aria-label="${monthLabel}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:16px 2px 4px"><h2 class="heading" style="margin:0">${monthLabel}</h2><span class="small hz-muted">${esc(t('mm.budgets.compare.note'))}</span></div>
      ${rows && rows.length ? rows.map(row => rowHtml(row, local, state)).join('') : `<p class="small hz-muted" style="padding:12px 0">${esc(t('mm.budgets.empty'))}</p>`}
    </section>
    ${!unavailable ? addFormHtml(local, state, month, rows || [], currencies) : ''}
    ${alertsCardHtml(local, month)}
    ${scoutCardHtml(local)}
    ${savingsCardHtml(local, month)}`;
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  const local = createLocal();
  local.month = currentMonth();
  local.add = null; // 「新增预算」表单草稿 {categoryId, currency, raw, error}
  let disposed = false;
  let renderVersion = 0;
  const cleanups = [];

  // 提交失败分流：commit 路径的 onRejected 已 toast/存储警告条，页面不
  // 重复弹；REVISION_CONFLICT 额外重读权威刷新展示并提示重试（不自动
  // 重试写入，避免覆盖他人意图）。返回 true 表示冲突（草稿应关闭）。
  async function handleBudgetError(error) {
    if (error && error.code === 'REVISION_CONFLICT') {
      toast(t('mm.budgets.conflict'));
      await refreshAuthority();
      return true;
    }
    return false;
  }
  // 重读权威（GET /api/ledger，store.loadProjectLedger 同 bootstrap 装载
  // 路径）：成功 setState + 重渲染；失败保持现有展示（错误已由存储警告
  // 提示），不阻断。
  async function refreshAuthority() {
    const holder = host().QingZhangHzAppRouter;
    const store = holder && holder.store;
    if (!store || typeof store.loadProjectLedger !== 'function') return;
    try {
      const fresh = await store.loadProjectLedger(store.load());
      if (disposed) return;
      store.setState(fresh);
      renderBudgets(local, context);
    } catch (e) { /* 重读失败：保持现有展示，存储警告已提示 */ }
  }

  function beginEdit(key) {
    const b = bridge();
    const record = typeof b.getBudget === 'function' ? b.getBudget(key) : null;
    local.draft = { ...key, raw: record ? centsToInput(record.amountCents, key.currency) : '', error: '', saving: false };
    local.add = null;
    renderBudgets(local, context);
    $('#budgetDraftAmount')?.focus();
  }
  async function saveDraft() {
    const draft = local.draft;
    if (!draft || draft.saving) return;
    const parsed = parseAmountCents(draft.raw, draft.currency);
    if (parsed.error) { draft.error = parsed.error; renderBudgets(local, context); $('#budgetDraftAmount')?.focus(); return; }
    const b = bridge();
    const key = { month: draft.month, categoryId: draft.categoryId, currency: draft.currency };
    const exists = typeof b.getBudget === 'function' && Boolean(b.getBudget(key));
    const action = exists ? b.updateBudget : b.setBudget;
    if (typeof action !== 'function') { draft.error = t('mm.budgets.unavailable'); renderBudgets(local, context); return; }
    draft.saving = true; draft.error = '';
    renderBudgets(local, context);
    try {
      await action.call(b, key, parsed.cents);
      if (disposed) return;
      local.draft = null;
      // 成功 toast 由 commitLedgerAction 统一提示；权威提交已触发
      // rerenderAfterWrite，这里再渲染一次保证草稿关闭后的行状态一致。
      renderBudgets(local, context);
    } catch (error) {
      if (disposed) return;
      const conflict = await handleBudgetError(error);
      if (conflict) { local.draft = null; renderBudgets(local, context); return; }
      // 校验失败/断网等：草稿保留（值不丢），行内展示错误供修改重试。
      if (local.draft) { local.draft.saving = false; local.draft.error = String(error && error.message || t('mm.budgets.savefailed')); }
      renderBudgets(local, context);
    }
  }
  function clearBudgetFlow(key) {
    const b = bridge();
    if (typeof b.clearBudget !== 'function' || local.clearing) return;
    const label = `${categoryLabel(key.categoryId)} · ${key.currency} · ${key.month}`;
    const doClear = async () => {
      if (local.clearing) return;
      local.clearing = keyOf(key);
      renderBudgets(local, context);
      try {
        await b.clearBudget(key);
        if (disposed) return;
        local.clearing = null;
        if (local.draft && keyOf(local.draft) === keyOf(key)) local.draft = null;
        renderBudgets(local, context);
      } catch (error) {
        if (disposed) return;
        const conflict = await handleBudgetError(error);
        local.clearing = null;
        if (!conflict && local.draft && keyOf(local.draft) === keyOf(key)) {
          local.draft.saving = false;
          local.draft.error = String(error && error.message || t('mm.budgets.savefailed'));
        }
        renderBudgets(local, context);
      }
    };
    if (typeof b.openEditor === 'function') {
      b.openEditor(t('mm.budgets.clear.title'), `<p class="body hz-muted">${esc(t('mm.budgets.clear.confirm', { target: label }))}</p>`, doClear, t('mm.budgets.clear'));
    } else if (typeof host().confirm === 'function') {
      if (host().confirm(t('mm.budgets.clear.confirm', { target: label }))) doClear();
    } else doClear();
  }
  async function saveAdd() {
    const add = local.add;
    if (!add || (local.draft && local.draft.saving)) return;
    const parsed = parseAmountCents(add.raw, add.currency);
    if (parsed.error) { add.error = parsed.error; renderBudgets(local, context); return; }
    const b = bridge();
    if (typeof b.setBudget !== 'function') { add.error = t('mm.budgets.unavailable'); renderBudgets(local, context); return; }
    const key = { month: local.month, categoryId: add.categoryId, currency: add.currency };
    // 提交期间以行内草稿的 saving 态呈现：若该键已有对比行（如权威刷新
    // 后出现支出），行上显示「保存中…」；否则新增表单整体禁用（busy）。
    // 失败时候选行可能仍不存在——回退到新增表单内联报错（值不丢）。
    // 保留 add 草稿直到成功：syncAddForm 在每次 render 前从 DOM 收集，
    // 置 null 会被 DOM 值复活，导致错误文案被清空。
    local.draft = { ...key, raw: add.raw, error: '', saving: true };
    renderBudgets(local, context);
    try {
      await b.setBudget(key, parsed.cents);
      if (disposed) return;
      local.draft = null; local.add = null;
      renderBudgets(local, context);
    } catch (error) {
      if (disposed) return;
      const conflict = await handleBudgetError(error);
      local.draft = null;
      if (conflict) { local.add = null; renderBudgets(local, context); return; }
      const message = String(error && error.message || t('mm.budgets.savefailed'));
      const rowExists = (comparisonRows(contextState(), local.month) || []).some(row => keyOf(row) === keyOf(key));
      if (rowExists) {
        local.draft = { ...key, raw: add.raw, saving: false, error: message };
        local.add = null;
      } else {
        local.add = { ...add, error: message };
      }
      renderBudgets(local, context);
    }
  }
  function readAddForm() { syncAddForm(local); }

  // ---------- 预算提醒开关 / Scout 建议动作（用户点击才写，render 零提交） ----------
  // 开关失败分流与预算 CRUD 同款：REVISION_CONFLICT → 重读权威 + 提示重试；
  // 其余错误行内展示（alertError），不弹双 toast（commit 路径已提示）。
  async function handleAlertActionError(error) {
    const conflict = await handleBudgetError(error);
    if (!conflict) local.alertError = String(error && error.message || t('mm.budgets.savefailed'));
    return conflict;
  }
  async function toggleAlerts() {
    const b = bridge();
    if (typeof b.setBudgetAlertsEnabled !== 'function' || local.alertToggling) return;
    const enabled = alertsEnabledSafe();
    if (enabled === null) return;
    local.alertToggling = true; local.alertError = '';
    renderBudgets(local, context);
    try {
      await b.setBudgetAlertsEnabled(!enabled);
      if (disposed) return;
    } catch (error) {
      if (disposed) return;
      await handleAlertActionError(error);
    } finally {
      if (!disposed) { local.alertToggling = false; renderBudgets(local, context); }
    }
  }
  // Scout 接受/忽略：建议对象取自渲染时的同一份纯计算结果（id + adjustCents
  // 由 acceptSuggestion 在 mutate 内复核——等待期间账本已变会 throw，按
  // 冲突分流处理）。动作在 ledger-actions（桥缺席时按钮不渲染，不会到这）。
  // ledger-actions 的签名是 acceptBudgetScout(suggestion, transactions,
  // options)——transactions 显式传当前权威交易（复核在 mutate 内重算，
  // 双重防线：等待弹窗期间账本已变 → 复核 throw → 409 分流）。
  async function scoutAccept(suggestion) {
    const b = bridge();
    if (typeof b.acceptBudgetScout !== 'function' || local.scoutBusy.has(suggestion.id)) return;
    local.scoutBusy.add(suggestion.id); local.alertError = '';
    renderBudgets(local, context);
    try {
      await b.acceptBudgetScout(suggestion, contextState().transactions);
      if (disposed) return;
    } catch (error) {
      if (disposed) return;
      await handleAlertActionError(error);
    } finally {
      if (!disposed) { local.scoutBusy.delete(suggestion.id); renderBudgets(local, context); }
    }
  }
  async function scoutDismiss(id) {
    const b = bridge();
    if (typeof b.dismissBudgetScout !== 'function' || local.scoutBusy.has(id)) return;
    local.scoutBusy.add(id); local.alertError = '';
    renderBudgets(local, context);
    try {
      await b.dismissBudgetScout(id);
      if (disposed) return;
    } catch (error) {
      if (disposed) return;
      await handleAlertActionError(error);
    } finally {
      if (!disposed) { local.scoutBusy.delete(id); renderBudgets(local, context); }
    }
  }

  function mount(root) {
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#budgetsBody') : null);
    if (!pageRoot) return [];
    const onInput = event => {
      if (disposed) return;
      if (event.target.id === 'budgetDraftAmount' && local.draft && !local.draft.saving) { local.draft.raw = event.target.value; return; }
      if (event.target.id === 'budgetAddAmount') { readAddForm(); return; }
    };
    const onChange = event => {
      if (disposed) return;
      if (event.target.id === 'budgetMonth') {
        const value = event.target.value;
        if (MONTH_PATTERN.test(value)) { local.month = value; local.draft = null; local.add = null; renderBudgets(local, context); }
        else event.target.value = local.month;
        return;
      }
      if (event.target.id === 'budgetAddTarget') { readAddForm(); renderBudgets(local, context); return; }
    };
    const onClick = event => {
      if (disposed) return;
      const button = event.target.closest ? event.target.closest('button') : null;
      if (!button || button.disabled) return;
      const d = button.dataset;
      if (button.id === 'budgetPrevMonth' || button.id === 'budgetNextMonth') {
        local.month = shiftMonth(local.month, button.id === 'budgetPrevMonth' ? -1 : 1);
        local.draft = null; local.add = null;
        renderBudgets(local, context); return;
      }
      if (button.id === 'budgetThisMonth') { local.month = currentMonth(); local.draft = null; local.add = null; renderBudgets(local, context); return; }
      if (button.id === 'budgetAlertsToggle') { toggleAlerts(); return; }
      if (d.budgetEdit) { const key = keyFromEditValue(d.budgetEdit); if (key) beginEdit(key); return; }
      if (d.budgetClear) { const key = keyFromEditValue(d.budgetClear); if (key) clearBudgetFlow(key); return; }
      if (button.id === 'budgetDraftSave') { saveDraft(); return; }
      if (button.id === 'budgetDraftCancel') { if (local.draft && !local.draft.saving) { local.draft = null; renderBudgets(local, context); } return; }
      if (button.id === 'budgetAddSave') { readAddForm(); saveAdd(); return; }
      if (d.scoutAccept || d.scoutDismiss) {
        // 建议对象从最近一次渲染的纯计算结果里按 id 找回（buildSuggestions
        // 幂等，重算同输入同输出；acceptSuggestion 的 mutate 内还有一道复核）。
        const suggestions = scoutSuggestionsSafe() || [];
        const suggestion = suggestions.find(item => item.id === (d.scoutAccept || d.scoutDismiss));
        if (d.scoutAccept && suggestion) { scoutAccept(suggestion); return; }
        if (d.scoutDismiss) { scoutDismiss(d.scoutDismiss); return; }
      }
    };
    pageRoot.addEventListener('input', onInput);
    pageRoot.addEventListener('change', onChange);
    pageRoot.addEventListener('click', onClick);
    const cleanup = () => {
      pageRoot.removeEventListener('input', onInput);
      pageRoot.removeEventListener('change', onChange);
      pageRoot.removeEventListener('click', onClick);
    };
    cleanups.push(cleanup);
    return [cleanup];
  }

  function render(params) {
    const version = ++renderVersion;
    if (disposed || version !== renderVersion) return;
    renderBudgets(local, context);
  }

  function unmount() {
    disposed = true;
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() {
    // §2 规则 7 表单草稿保护：行内编辑/新增表单有输入时视为有草稿。
    return Boolean((local.draft && local.draft.raw) || (local.add && local.add.raw));
  }

  return { id: 'budgets', mount, render, unmount, hasDraft, local, renderBudgets: () => renderBudgets(local, context) };
}