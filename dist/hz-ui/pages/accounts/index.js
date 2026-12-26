// =========================================================
// pages/accounts/ — 账户页（按 docs/Coffer_Horizon_Design_Source_v1.0/
// canvas/Accounts.dc.html 重建，适配真实数据模型与中文优先 i18n）。
//
// 结构（自上而下）：
//  - 总览：#balanceDate（默认今天）+ 添加现金；每币种一块——净额
//    （含隐藏/归档与负余额账户，绝不换汇）、较上月末增减（所选日期
//    的上一自然月末 balances 对比）、正余额构成条（14px pill +
//    hz-legend，--chart-1..5 循环）与「负余额」列表；无正余额的币种
//    不出构成条（净额与负列表照常）。总览只来自真实账户：预算卡是
//    展示投影，绝不计入总览。
//  - 账户卡（可见账户）：名称/类型/掩码卡号/更新方式（只认有效批次的
//    真实字段证据：transactionIds ∩ 本账户流水 / createdAccounts /
//    openingChanges，取 max importedAt；无批次证据的旧数据按显式
//    '手动' 来源 → 手动记账，否则来源未知）/状态
//    （核对差异≠0 → 余额不一致，且待核对 N>0 时 review 链接并列保留；
//    无差异时待核对 N 笔 → review 链接；否则核对一致）/原币种余额。
//    期初、笔数、收支/转账/调整明细收进
//    每卡折叠区（data-account-detail 展开，仍可达）。动作全保留：
//    查看流水（context.navigate transactions + accountId）/编辑/
//    归档恢复/保护删除（均经桥）。
//  - 钱包卡：微信/支付宝/电子钱包 可见账户逐个列原币种余额（不折算、
//    不跨币种聚合、不再加总——已在总览计过），查看详情 → wallet 视图。
//  - 共享预算卡：预算管理的月度分类预算与实际支出对比（只读，绝不
//    写入）。数据走预算页同一口径：桥 listBudgetComparisonWithRefs
//    （优先；按月份过滤）→ 兜底 QingZhangBudgetStats + 桥 listBudgets
//    → 都缺席如实降级 unavailable。月份切换（prev/next/本月/type=month）
//    与行级命中交易折叠均为页面局部状态；「管理预算」→ budgets 视图。
//    历史手动 Scout 信封 UI 已移除（ledger.scout 数据保留在盘上不动，
//    本页绝不读写）。金额一律整数分。
//  - 隐藏账户（hz-card--sunken）：默认收起，「显示 N 个隐藏账户」
//    toggle（aria-expanded）；展开后同款全卡（含恢复）；仍计入总览。
//  - 账号与安全卡：signOut/switchUser/wipeData 原样保留（经桥）。
//
// §7 零相对依赖：除本页 local.js 外不 import 兄弟模块；依赖来自
// window.QingZhang* 与注入 context（createPage(context) →
// { id, mount, render, unmount, hasDraft, local }）。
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
const MINUS = '−';
function hook() { return host().QingZhangHzUI || null; }
function contextState() {
  const h = hook();
  return (h && typeof h.getState === 'function' ? h.getState() : { transactions: [], accounts: [], categories: [] }) || { transactions: [], accounts: [], categories: [] };
}
function bridge() { return host().QingZhangHzAppPages || {}; }
function money(n, c) { return host().QingZhangCofferLocal.money(n, c); }
// 金额展示：预算对比行按分存储的字段经 cents/100 回到元再格式化
// （与 budgets 页同口径）。
function moneyCents(c, currency) { return money(c / 100, currency); }
// 元 → 整数分（字符串拼整数，不做浮点乘法；L.cents 同源舍入语义）。
function toCents(n) {
  const L = host().QingZhangLedger;
  return L ? L.cents(n) : Math.round(Number(n || 0) * 100);
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function syncFlags() {
  const holder = host().QingZhangHzAppRouter;
  return (holder && holder.store ? holder.store.getSyncFlags() : {}) || {};
}
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
// 所选日期的上一自然月末（YYYY-MM-DD）：月中选择也与上月末对比。
function prevMonthEnd(date) {
  const text = DATE_PATTERN.test(String(date || '')) ? String(date) : today();
  const [y, m] = text.split('-').map(Number);
  const d = new Date(y, m - 1, 0); // 上月第 0 天 = 上月最后一天
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const EWALLET_KINDS = new Set(['微信', '支付宝', '电子钱包']);
const KIND_ICONS = { '现金':'coins','银行':'landmark','微信':'wallet','支付宝':'wallet','电子钱包':'wallet','信用卡':'credit-card','投资':'trending-up','其他':'ellipsis' };
const KIND_KEYS = { '现金':'acct.kind.cash','银行':'acct.kind.bank','微信':'acct.kind.wechat','支付宝':'acct.kind.alipay','电子钱包':'acct.kind.ewallet','信用卡':'acct.kind.credit','投资':'acct.kind.invest','其他':'acct.kind.other' };
function kindLabel(kind) { return t(KIND_KEYS[kind] || 'acct.kind.other'); }

// ---------- 账户派生字段：更新方式 / 待核对 / 核对差异 ----------
// 更新方式（无银行直连，只认有效批次的真实字段证据，绝不按账户名等启发式
// 猜测）：state.importBatches 中 !undoneAt 的批次，任一字段与账户真实关联
// 即算文件导入——transactionIds ∩ 本账户流水（账户匹配走 L.accountMatch：
// 转账两腿都算、无 id 旧行按 名称+币种 回退）；createdAccounts（账户对象
// 数组，import-batches.record 存完整快照）含本账户 id；openingChanges
//（{id,before,after} 对象数组）含本账户期初变更。日期取命中批次 max
// importedAt（非有限日期不参与），按 i18n localeOf 格式化。无批次证据的
// 旧数据：本账户任一流水显式 source '手动'（手动写入方 saveCofferEntry/
// saveEntry 的默认来源，锁定契约）→ 手动记账；否则 → 来源未知。
function updateMethodOf(a, state) {
  const L = host().QingZhangLedger;
  const rows = state.transactions.filter(txn => L.accountMatch(txn, a));
  const ids = new Set(rows.map(txn => txn.id));
  const batches = (Array.isArray(state.importBatches) ? state.importBatches : []).filter(batch => batch && !batch.undoneAt);
  const hits = batches.filter(batch =>
    (batch.transactionIds || []).some(id => ids.has(id))
    || (batch.createdAccounts || []).some(created => created && created.id === a.id)
    || (batch.openingChanges || []).some(change => change && change.id === a.id));
  if (hits.length) {
    const times = hits.map(batch => Date.parse(batch.importedAt)).filter(Number.isFinite);
    let date = '';
    if (times.length) {
      const parsed = new Date(Math.max(...times));
      try { date = parsed.toLocaleDateString(T().localeOf(), { year: 'numeric', month: 'short', day: 'numeric' }); } catch { date = parsed.toISOString().slice(0, 10); }
    }
    return { label: t('acct.update.import'), icon: 'file-spreadsheet', date };
  }
  const manual = rows.some(txn => String(txn.source ?? '').trim() === '手动');
  if (manual) return { label: t('acct.update.manual'), icon: 'pencil', date: '' };
  return { label: t('acct.update.unknown'), icon: 'circle-help', date: '' };
}
// 待核对笔数（本账户全部实际待核对行，不受截止日影响）：!confirmed 且
// 行匹配走 L.accountMatch（与 review 页 #/review?accountId=… 同一语义：
// id 优先、转账两腿都算、无 id 旧行按 名称+币种 回退，同名异币账户互相
// 隔离）。卡片数 = 点击 review 入口所见行数；截止日只影响余额/总览/
// 核对差异（reconcileOf 与 L.balances），不影响待核对口径。
function pendingCountOf(a, state) {
  const L = host().QingZhangLedger;
  return state.transactions.filter(txn => !txn.confirmed && L.accountMatch(txn, a)).length;
}
// 核对差异：期初+收入−支出+转入−转出+调整。行集合与待核对/交易页同一
// L.accountMatch 口径（转账两腿、旧行名称/币种回退）；每条匹配行按命中腿
// 各计一次：源腿（accountId 或旧行 名称+币种 命中）计 txn.amount（收支/
// 转出/调整），转账目标腿（targetAccountId 或旧行 targetAccount+币种 命中）
// 计 +targetAmount??|amount|（转入，跨币种取目标腿金额）。账户内部划转
// 两腿同户时一进一出相抵。期初只在截止日 >= openingDate 时计入（与
// L.balances 同口径）；无 openingDate 保持既有语义（始终计入）。
function reconcileOf(a, date, state) {
  const L = host().QingZhangLedger;
  const currency = a.currency || 'CNY';
  const rows = state.transactions.filter(txn => L.accountMatch(txn, a));
  const inRange = rows.filter(txn => txn.date <= date);
  const sourceLeg = txn => txn.accountId ? txn.accountId === a.id : (txn.account === a.name && (txn.currency || 'CNY') === currency);
  const targetLeg = txn => L.flowOf(txn) === 'transfer' && (txn.targetAccountId ? txn.targetAccountId === a.id : (!!txn.targetAccount && txn.targetAccount === a.name && (txn.targetCurrency || txn.currency || 'CNY') === currency));
  let income = 0, expense = 0, inflow = 0, outflow = 0, adjust = 0;
  for (const txn of inRange) {
    const flow = L.flowOf(txn);
    if (sourceLeg(txn)) {
      if (flow === 'income') income += toCents(txn.amount);
      else if (flow === 'expense') expense += toCents(-txn.amount);
      else if (flow === 'transfer') outflow += toCents(Math.abs(txn.amount));
      else if (flow === 'balance') adjust += toCents(txn.amount);
    }
    if (targetLeg(txn)) inflow += toCents(Math.abs(txn.targetAmount ?? txn.amount));
  }
  const openingCents = a.openingDate && a.openingDate > date ? 0 : toCents(a.openingBalance);
  const expect = openingCents + income - expense + inflow - outflow + adjust;
  const diff = toCents(a.balance) - expect;
  return {
    rows,
    s: { income: income / 100, expense: expense / 100 },
    inflow: inflow / 100,
    outflow: outflow / 100,
    adjust: adjust / 100,
    openingCents,
    expectCents: expect,
    diffCents: diff,
  };
}

// ---------- 总览：每币种净额 / 较上月末 / 构成条 / 负余额 ----------
function deltaHtml(deltaCents, currency, prevDate) {
  const cls = deltaCents > 0 ? ' hz-delta--up' : deltaCents < 0 ? ' hz-delta--down' : '';
  const icon = deltaCents < 0 ? 'trending-down' : 'trending-up';
  const amount = (deltaCents > 0 ? '+' : deltaCents < 0 ? MINUS : '') + money(Math.abs(deltaCents) / 100, currency);
  return `<span class="hz-delta${cls}"><span class="hz-i hz-i--${icon}" aria-hidden="true"></span>${esc(t('acct.delta', { amount, date: prevDate }))}</span>`;
}
function compositionHtml(positives, currency) {
  // 份额只取正余额账户；颜色 --chart-1..5 循环；aria-label 带名称+百分比。
  const totalCents = positives.reduce((n, a) => n + toCents(a.balance), 0);
  if (!positives.length || totalCents <= 0) return '';
  const shares = positives.map((a, i) => ({
    name: a.name,
    percent: Math.round(toCents(a.balance) * 1000 / totalCents) / 10,
    color: `var(--chart-${(i % 5) + 1})`,
  }));
  const aria = shares.map(s => `${s.name} ${s.percent}%`).join(', ');
  const bar = shares.map(s => `<span style="width:${s.percent}%;background:${s.color}"></span>`).join('');
  const legend = shares.map(s => `<span style="min-width:0;overflow-wrap:anywhere"><i style="background:${s.color}"></i>${esc(s.name)} ${s.percent}%</span>`).join('');
  return `<div style="display:flex;height:14px;border-radius:999px;overflow:hidden;gap:2px" role="img" aria-label="${esc(aria)}">${bar}</div>
    <div class="hz-legend">${legend}</div>`;
}
function currencyOverviewHtml(currency, accounts, prevAccounts, date, prevDate) {
  const inCurrency = accounts.filter(a => a.currency === currency);
  const netCents = inCurrency.reduce((n, a) => n + toCents(a.balance), 0);
  const prevCents = prevAccounts.filter(a => a.currency === currency).reduce((n, a) => n + toCents(a.balance), 0);
  const positives = inCurrency.filter(a => toCents(a.balance) > 0);
  const negatives = inCurrency.filter(a => toCents(a.balance) < 0);
  const negativeHtml = negatives.length ? `<div style="display:flex;flex-direction:column;gap:4px" data-negative-list="${esc(currency)}">
      <span class="small hz-muted">${esc(t('acct.negative.title'))}</span>
      ${negatives.map(a => `<span class="small" style="display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap"><span>${esc(a.name)}</span><span class="hz-amount" style="color:var(--danger)">${MINUS}${money(Math.abs(a.balance), currency)}</span></span>`).join('')}
    </div>` : '';
  return `<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-label="${esc(t('acct.overview.currency', { currency }))}" data-overview-currency="${esc(currency)}">
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap">
      <div style="display:flex;flex-direction:column;gap:4px;min-width:0">
        <h2 class="small hz-muted" style="font-weight:600;margin:0">${esc(t('acct.overview.currency', { currency }))}</h2>
        <span class="figure-lg" style="font:600 28px/34px var(--font-sans)">${netCents < 0 ? MINUS : ''}${money(Math.abs(netCents) / 100, currency)}</span>
      </div>
      ${deltaHtml(netCents - prevCents, currency, prevDate)}
    </div>
    <span class="small hz-muted">${esc(t('acct.overview.foot', { n: inCurrency.length, date }))}</span>
    ${compositionHtml(positives, currency)}
    ${negativeHtml}
  </section>`;
}

// ---------- 账户卡 ----------
// 余额不一致警告态不吞掉待核对入口：mismatch 徽标与「N 笔待核对」review
// 链接并列展示（仍可点击带 accountId 跳 review）；无差异时保持原三态。
function statusHtml(a, recon, pending) {
  const pendingLink = pending > 0
    ? `<a class="hz-status hz-status--info" href="#/review?accountId=${encodeURIComponent(a.id)}" data-account-review="${esc(a.id)}"><span class="hz-i hz-i--file-spreadsheet" aria-hidden="true"></span>${esc(t('acct.status.pending', { n: pending }))}</a>`
    : '';
  if (recon.diffCents !== 0) {
    return `<span class="hz-status hz-status--pending"><span class="hz-i hz-i--triangle-alert" aria-hidden="true"></span>${esc(t('acct.status.mismatch'))}</span>${pendingLink}`;
  }
  if (pendingLink) return pendingLink;
  return `<span class="hz-status hz-status--ok"><span class="hz-i hz-i--check" aria-hidden="true"></span>${esc(t('acct.confirmmatch'))}</span>`;
}
function accountDetailHtml(a, date, recon) {
  const { rows, s, inflow, outflow, adjust, expectCents, openingCents } = recon;
  const lines = [
    t('acct.detail.opening', { amount: money(openingCents / 100, a.currency), n: rows.length }),
    t('acct.detail.flow', { income: money(s.income, a.currency), expense: money(s.expense, a.currency) }),
  ];
  if (inflow || outflow) lines.push(t('acct.detail.transfer', { inflow: money(inflow, a.currency), outflow: money(outflow, a.currency) }));
  if (adjust) lines.push(t('acct.recharge') + ' ' + (adjust > 0 ? '+' : MINUS) + money(Math.abs(adjust), a.currency));
  if (recon.diffCents !== 0) {
    lines.push(t('acct.netassets.note', { adjust: (inflow || outflow) ? t('acct.internalmove.full') : '', early: '' }) + ' = ' + money(expectCents / 100, a.currency) + (a.openingDate && a.openingDate > date ? t('acct.early') : ''));
  }
  return lines.map(line => `<span class="small hz-muted" style="display:block">${esc(line)}</span>`).join('');
}
function renderAccountCard(a, date, state, local) {
  const L = host().QingZhangLedger;
  const recon = reconcileOf(a, date, state);
  const pending = pendingCountOf(a, state);
  const update = updateMethodOf(a, state);
  const kindIcon = KIND_ICONS[a.kind || '其他'] || 'ellipsis';
  const detailOpen = local.detailOpen.has(a.id);
  const masked = ['银行', '信用卡'].includes(a.kind) && a.cardNumber ? `${kindLabel(a.kind)} ${L.maskedCardNumber(a.cardNumber)}` : '';
  return `<article class="hz-card ${a.hidden ? 'hz-card--sunken' : ''}" style="display:flex;flex-direction:column;gap:12px" data-account-card="${esc(a.id)}">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
      <div style="display:flex;gap:14px;align-items:center;min-width:0">
        <span class="hz-cat ${a.kind === '信用卡' ? 'hz-cat--tide' : ''}"><span class="hz-i hz-i--${kindIcon}" aria-hidden="true"></span></span>
        <div style="display:flex;flex-direction:column;gap:2px;min-width:0">
          <span class="hz-scope hz-scope--private">${esc(a.currency)} · ${esc(kindLabel(a.kind))}${a.hidden ? ` · ${esc(t('acct.archived'))}` : ''}</span>
          <strong style="font:600 17px/24px var(--font-sans);overflow-wrap:anywhere">${esc(a.name)}</strong>
          ${masked ? `<span class="small hz-muted">${esc(masked)}</span>` : ''}
        </div>
      </div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:2px">
        <span class="hz-amount figure-lg" style="font-size:26px;line-height:32px">${money(a.balance, a.currency)}</span>
      </div>
    </div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <span class="small hz-muted"><span class="hz-i hz-i--${update.icon} hz-i--sm" aria-hidden="true"></span> ${esc(update.label)}${update.date ? ` · ${esc(t('acct.update.last', { date: update.date }))}` : ''}</span>
      ${statusHtml(a, recon, pending)}
    </div>
    <button class="hz-textbtn" type="button" style="align-self:flex-start" data-account-detail="${esc(a.id)}" aria-expanded="${detailOpen}">${esc(detailOpen ? t('acct.detail.hide') : t('acct.detail.show'))}</button>
    ${detailOpen ? `<div style="display:flex;flex-direction:column;gap:2px" data-account-detail-body="${esc(a.id)}">${accountDetailHtml(a, date, recon)}</div>` : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-account-filter="${esc(a.id)}">${esc(t('acct.viewtxns'))}</button>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-account-edit="${esc(a.id)}">${esc(t('common.edit'))}</button>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-account-hide="${esc(a.id)}">${esc(a.hidden ? t('common.restore') : t('common.archive'))}</button>
      <button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-account-delete="${esc(a.id)}">${esc(t('common.delete'))}</button>
    </div>
  </article>`;
}

// ---------- 钱包卡（只计一次：余额已在总览，这里只逐户展示原币种） ----------
function walletCardHtml(visible) {
  const wallets = visible.filter(a => EWALLET_KINDS.has(a.kind));
  const rows = wallets.length
    ? wallets.map(a => `<span class="small" style="display:flex;gap:8px;justify-content:space-between;align-items:center;flex-wrap:wrap"><span style="display:inline-flex;align-items:center;gap:8px;min-width:0"><span class="hz-i hz-i--wallet hz-i--sm" aria-hidden="true"></span>${esc(a.name)} · ${esc(kindLabel(a.kind))}</span><span class="hz-amount">${money(a.balance, a.currency)}</span></span>`).join('')
    : `<div class="hz-empty">${esc(t('acct.wallet.empty'))}</div>`;
  return `<section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="acctWalletH" data-wallet-card>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <h2 class="heading" id="acctWalletH" style="margin:0">${esc(t('acct.wallet.title'))}</h2>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="acctWalletDetail">${esc(t('acct.wallet.detail'))}</button>
    </div>
    <p class="small hz-muted" style="margin:0">${esc(t('acct.wallet.note'))}</p>
    ${rows}
  </section>`;
}

// ---------- 共享预算卡（预算管理的月度分类预算，只读展示） ----------
// 与预算页同一数据源：优先桥 listBudgetComparisonWithRefs（权威 state
// 预算 + 命中交易引用，按月份过滤）；桥缺席（vm/冒烟宿主）兜底纯统计
// QingZhangBudgetStats.budgetComparisonWithRefs + 桥 listBudgets 预算行；
// 两者都缺席 → 如实降级 unavailable（绝不造假数据）。本卡零写入：
// 无表单、无草稿、无保存按钮；月份切换与明细折叠是纯局部状态。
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
// 预算键与存储层 keyOf 同构（month|categoryId|currency），仅作 DOM 定位；
// categoryId 可含 '|'（opaque 标签），折叠集合直接存整串键——比对时用
// 渲染行生成的同构键，无需再拆段。
function budgetKeyOf(row) { return `${row.month}|${row.categoryId}|${row.currency}`; }
function budgetCategoryLabel(categoryId) { return categoryId === '' ? t('mm.budgets.uncategorized') : categoryId; }
// 所选月份的对比行：桥优先 → 纯统计 + listBudgets 预算 → null（降级）。
function budgetComparisonRows(state, month) {
  const b = bridge();
  if (typeof b.listBudgetComparisonWithRefs === 'function') {
    try { return b.listBudgetComparisonWithRefs(state.transactions, { month }); } catch { return null; }
  }
  const stats = host().QingZhangBudgetStats;
  if (stats && typeof stats.budgetComparisonWithRefs === 'function' && typeof b.listBudgets === 'function') {
    // 兜底路径传入全量 transactions（统计内部先按稳定 id 去重再归集），
    // 结果按所选月份过滤，与桥路径同口径，不漏出无关月份行。
    try { return stats.budgetComparisonWithRefs(state.transactions, b.listBudgets({ month })).filter(row => row.month === month); } catch { return null; }
  }
  return null;
}
// 剩余/超支展示（budgets 页 remainingHtml 同语义）：无预算 '—'；超支
// MINUS + overspentCents（danger）；有剩余 remainingCents（inflow）。
function budgetRemainingHtml(row) {
  if (row.status === 'no-budget') return '<span class="hz-muted">—</span>';
  if (row.status === 'overspent') return `<span class="hz-amount" style="color:var(--danger)">${MINUS}${moneyCents(row.overspentCents, row.currency)}</span>`;
  if (row.status === 'on-budget') return `<span class="hz-amount">${moneyCents(0, row.currency)}</span>`;
  return `<span class="hz-amount" style="color:var(--inflow)">${moneyCents(row.remainingCents, row.currency)}</span>`;
}
function budgetStatusBadge(row) {
  if (row.status === 'no-budget') return `<span class="hz-status hz-status--neutral">${esc(t('mm.budgets.status.none'))}</span>`;
  if (row.status === 'overspent') return `<span class="hz-status hz-status--danger">${esc(t('mm.budgets.status.over'))}</span>`;
  if (row.status === 'on-budget') return `<span class="hz-status hz-status--pending">${esc(t('mm.budgets.status.exact'))}</span>`;
  return `<span class="hz-status hz-status--ok">${esc(t('mm.budgets.status.within'))}</span>`;
}
// 命中交易明细（可折叠，默认收起）：日期/描述（备注或商户，取非空者，
// 全 esc()）/金额（支出为负数，按 -amount 正数展示——与对比行 spent
// 同口径）。交易对象是账本源引用，字段缺席如实空。
function budgetDetailHtml(row) {
  const txns = Array.isArray(row.transactions) ? row.transactions : [];
  if (!txns.length) return `<p class="small hz-muted" style="margin:0;padding:4px 0">${esc(t('acct.budget.detail.empty'))}</p>`;
  return `<div style="display:flex;flex-direction:column;gap:4px" data-budget-detail-body="${esc(budgetKeyOf(row))}">${txns.map(txn => `<span class="small" style="display:flex;gap:10px;align-items:baseline;flex-wrap:wrap"><span style="min-width:90px">${esc(txn.date || '')}</span><span class="hz-amount">${moneyCents(-toCents(txn.amount), txn.currency || row.currency)}</span><span class="hz-muted" style="flex:1;min-width:120px">${esc(String(txn.note || txn.merchant || ''))}</span></span>`).join('')}</div>`;
}
function budgetRowHtml(row, local) {
  const key = budgetKeyOf(row);
  const detailOpen = local.budgetDetailOpen.has(key);
  const hasBudget = row.budgetCents !== null && row.budgetCents !== undefined;
  return `<div style="display:flex;flex-direction:column;gap:6px;padding:10px 0;border-top:1px solid var(--line)" data-budget-row="${esc(key)}" data-budget-status="${esc(row.status)}">
    <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
      <div style="min-width:140px;flex:1"><strong>${esc(budgetCategoryLabel(row.categoryId))}</strong></div>
      <span class="hz-chip" style="cursor:default">${esc(row.currency)}</span>
      <div class="is-num" style="min-width:110px"><span class="small hz-muted" style="display:block">${esc(t('mm.budgets.col.budget'))}</span>${hasBudget ? `<span class="hz-amount">${moneyCents(row.budgetCents, row.currency)}</span>` : '<span class="hz-muted">—</span>'}</div>
      <div class="is-num" style="min-width:110px"><span class="small hz-muted" style="display:block">${esc(t('mm.budgets.col.spent'))}</span><span class="hz-amount">${moneyCents(row.spentCents, row.currency)}</span><span class="small hz-muted" style="display:block">${esc(t('mm.entries', { n: row.count }))}</span></div>
      <div class="is-num" style="min-width:110px"><span class="small hz-muted" style="display:block">${esc(t('mm.budgets.col.remaining'))}</span>${budgetRemainingHtml(row)}</div>
      ${budgetStatusBadge(row)}
      <button class="hz-textbtn" type="button" data-budget-detail="${esc(key)}" aria-expanded="${detailOpen}">${esc(detailOpen ? t('acct.budget.detail.hide') : t('acct.budget.detail.show'))}</button>
    </div>
    ${detailOpen ? budgetDetailHtml(row) : ''}
  </div>`;
}
function budgetCardHtml(local, state) {
  const month = MONTH_PATTERN.test(local.budgetMonth || '') ? local.budgetMonth : currentMonth();
  local.budgetMonth = month;
  const rows = budgetComparisonRows(state, month);
  const rowsHtml = rows === null
    ? `<p class="small hz-muted" style="margin:0">${esc(t('acct.budget.unavailable'))}</p>`
    : rows.length
      ? rows.map(row => budgetRowHtml(row, local)).join('')
      : `<p class="small hz-muted" style="margin:0">${esc(t('acct.budget.empty'))}</p>`;
  return `<section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="acctBudgetH" data-budget-card>
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
      <div style="display:flex;flex-direction:column;gap:2px;min-width:0">
        <h2 class="heading" id="acctBudgetH" style="margin:0">${esc(t('acct.budget.title'))}</h2>
        <span class="small hz-muted">${esc(t('acct.budget.subtitle'))}</span>
      </div>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="acctBudgetManage">${esc(t('acct.budget.manage'))}</button>
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      <button class="hz-btn hz-btn--secondary hz-btn--icon hz-btn--sm" type="button" id="acctBudgetPrevMonth" aria-label="${esc(t('review.month.prev'))}"><span class="hz-i hz-i--chevron-left" aria-hidden="true"></span></button>
      <input class="hz-input" type="month" id="acctBudgetMonth" value="${esc(month)}" aria-label="${esc(t('review.month.select'))}" style="min-height:36px;width:auto">
      <button class="hz-btn hz-btn--secondary hz-btn--icon hz-btn--sm" type="button" id="acctBudgetNextMonth" aria-label="${esc(t('review.month.next'))}"><span class="hz-i hz-i--chevron-right" aria-hidden="true"></span></button>
      <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="acctBudgetThisMonth">${esc(t('mm.budgets.thismonth'))}</button>
    </div>
    ${rowsHtml}
  </section>`;
}


// ---------- 隐藏账户（默认收起；仍计入总览） ----------
function hiddenSectionHtml(hidden, date, state, local) {
  if (!hidden.length) return '';
  const open = Boolean(local.hiddenOpen);
  return `<section class="hz-card hz-card--sunken" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="acctHiddenH" data-hidden-section>
    <h2 class="heading" id="acctHiddenH" style="margin:0">${esc(t('acct.hidden.title'))}</h2>
    <p class="small hz-muted" style="margin:0">${esc(t('acct.hidden.note'))}</p>
    <button class="hz-textbtn" type="button" style="align-self:flex-start" id="acctHiddenToggle" aria-expanded="${open}">${esc(open ? t('acct.hidden.hide', { n: hidden.length }) : t('acct.hidden.show', { n: hidden.length }))}</button>
    ${open ? `<div class="qz-viewbody" data-hidden-cards>${hidden.map(a => renderAccountCard(a, date, state, local)).join('')}</div>` : ''}
  </section>`;
}

// ---------- 账号与安全（原卡逐字保留） ----------
function securityCardHtml() {
  const flags = syncFlags();
  const localDevMode = flags.localDevMode;
  const syncMode = flags.syncMode || 'local';
  return `<section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="secH">
      <h2 class="heading" id="secH">${t('acct.security')}</h2>
      ${(() => {
        const user = flags.authRequired ? (localDevMode ? host().QingZhangLocalDevAuth?.currentUser() : host().QingZhangAuth?.currentUser()) : null;
        if (!user) return `<p class="small hz-muted" style="margin:0">${t('acct.security.local')}</p>`;
        if (localDevMode) return `<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
          <span class="hz-avatar hz-avatar--lg">${esc((user.name||user.email||'用').slice(0,1))}</span>
          <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px">
            <strong style="font:600 16px/22px var(--font-sans);overflow-wrap:anywhere">${esc(user.name||t('common.demo.user'))}</strong>
            <span class="small hz-muted" style="overflow-wrap:anywhere">${esc(user.email)} · ${T().lang()==='en'?'Local dev identity, data lives in project files':'本地开发身份，数据保存在项目文件中'}</span>
          </div>
          <button class="hz-btn hz-btn--secondary" type="button" id="accountSwitchUser"><span class="hz-i hz-i--users" aria-hidden="true"></span>${t('top.switchuser')}</button>
        </div>
        <p class="small hz-muted" style="margin:0">${t('acct.security.localdev')}</p>`;
        return `<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
          <span class="hz-avatar hz-avatar--lg">${esc((user.email||'用').slice(0,1).toUpperCase())}</span>
          <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px">
            <strong style="font:600 16px/22px var(--font-sans);overflow-wrap:anywhere">${esc(user.email)}</strong>
            <span class="small hz-muted">${syncMode==='cloud'?t('top.storage.cloud'):t('top.storage')}</span>
          </div>
          <button class="hz-btn hz-btn--secondary" type="button" id="accountSignOut"><span class="hz-i hz-i--log-out" aria-hidden="true"></span>${t('top.logout')}</button>
        </div>`;
      })()}
      <div class="hz-sep"></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between">
        <span class="small hz-muted">${syncMode === 'cloud'
          ? esc(t('acct.wipe.cloud.note'))
          : esc(t('acct.wipe.note', {what:t('acct.wipe.what.local'), warn:t('acct.unrecoverable')}))}</span>
        <button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" id="wipeData"><span class="hz-i hz-i--trash-2" aria-hidden="true"></span>${t('acct.wipe')}</button>
      </div>
    </section>`;
}

// ---------- renderAccountsBody ----------
function renderAccountsBody(local) {
  const body = $('#accountsBody');
  if (!body) return;
  const L = host().QingZhangLedger;
  const state = contextState();
  const date = $('#balanceDate')?.value || today();
  const prevDate = prevMonthEnd(date);
  // 总览含隐藏/归档与负余额账户（既有语义保持）；卡片区分可见/隐藏。
  const accounts = L.balances(state.accounts, state.transactions, date);
  const prevAccounts = L.balances(state.accounts, state.transactions, prevDate);
  const currencies = [...new Set(accounts.map(a => a.currency))];
  const visible = accounts.filter(a => !a.hidden);
  const hidden = accounts.filter(a => a.hidden);
  const overviewHtml = currencies.length
    ? currencies.map(c => currencyOverviewHtml(c, accounts, prevAccounts, date, prevDate)).join('')
    : `<div class="hz-empty">${esc(t('acct.empty'))}</div>`;
  body.innerHTML = `
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">
      <label class="qz-field" style="max-width:220px"><span class="qz-label">${esc(t('acct.openingdate'))}</span><input class="hz-input" type="date" id="balanceDate" value="${esc(date)}"></label>
      <button class="hz-btn hz-btn--secondary" type="button" id="acctAddCash"><span class="hz-i hz-i--banknote" aria-hidden="true"></span>${esc(t('acct.addcash'))}</button>
    </div>
    ${overviewHtml}
    <div class="qz-viewbody" id="accountCards">
      ${visible.length ? visible.map(a => renderAccountCard(a, date, state, local)).join('') : (hidden.length ? `<div class="hz-empty">${esc(t('acct.visible.empty'))}</div>` : '')}
    </div>
    ${walletCardHtml(visible)}
    ${budgetCardHtml(local, state)}
    ${hiddenSectionHtml(hidden, date, state, local)}
    ${securityCardHtml()}`;
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  const local = createLocal();
  let disposed = false;
  let renderVersion = 0;
  const cleanups = [];
  const b = bridge();

  function mount(root) {
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#accountsBody') : null);
    if (!pageRoot) return [];
    // 页面根委托：mount 一次绑定，render 重建内容零重复绑定。
    const onInput = event => {
      if (disposed) return;
      void event; // 本页现无文本输入草稿（预算卡只读），input 仅保留委托位。
    };
    const onChange = event => {
      if (disposed) return;
      const id = event.target.id;
      if (id === 'balanceDate') { renderAccountsBody(local); return; }
      // 预算卡月份选择：type=month 变更即切换（与 budgets 页同款语义）。
      if (id === 'acctBudgetMonth') {
        const value = event.target.value;
        if (MONTH_PATTERN.test(value)) { local.budgetMonth = value; renderAccountsBody(local); }
        else event.target.value = local.budgetMonth || currentMonth();
        return;
      }
    };
    const onClick = event => {
      if (disposed) return;
      const target = event.target;
      const anchor = target.closest ? target.closest('a') : null;
      if (anchor && anchor.dataset.accountReview) {
        // 待核对徽标：经路由带账户范围（router ACCOUNT_PARAM_VIEWS 已支持）。
        if (event.preventDefault) event.preventDefault();
        context.navigate({ view: 'review', params: { accountId: anchor.dataset.accountReview } });
        return;
      }
      const button = target.closest ? target.closest('button') : null;
      if (!button || button.disabled) return;
      const d = button.dataset;
      if (button.id === 'accountSignOut') { if (b.signOutFlow) b.signOutFlow(); return; }
      if (button.id === 'accountSwitchUser') { if (b.switchUserFlow) b.switchUserFlow(); return; }
      if (button.id === 'wipeData') { if (b.wipeDataFlow) b.wipeDataFlow(); return; }
      if (button.id === 'acctAddCash') { if (b.editAccount) b.editAccount(undefined, { kind: '现金' }); return; }
      if (button.id === 'acctWalletDetail') { context.navigate({ view: 'wallet', params: {} }); return; }
      if (button.id === 'acctHiddenToggle') { local.hiddenOpen = !local.hiddenOpen; renderAccountsBody(local); return; }
      // ---- 共享预算卡（只读）：月份切换 / 明细折叠 / 去预算页 ----
      if (button.id === 'acctBudgetPrevMonth' || button.id === 'acctBudgetNextMonth') {
        local.budgetMonth = shiftMonth(local.budgetMonth || currentMonth(), button.id === 'acctBudgetPrevMonth' ? -1 : 1);
        renderAccountsBody(local); return;
      }
      if (button.id === 'acctBudgetThisMonth') { local.budgetMonth = currentMonth(); renderAccountsBody(local); return; }
      // 「管理预算」→ 预算页且保持本卡所选月份：与收件箱提醒「查看」同款
      // 经桥 navigateBudgets（store.runtime 手递 budgetsFocusMonth，预算页
      // render 消费一次即清除）；桥缺席（vm/冒烟）回退原 navigate。
      if (button.id === 'acctBudgetManage') {
        const month = MONTH_PATTERN.test(local.budgetMonth || '') ? local.budgetMonth : currentMonth();
        if (b.navigateBudgets) b.navigateBudgets(month);
        else context.navigate({ view: 'budgets', params: {} });
        return;
      }
      if (d.budgetDetail) {
        if (local.budgetDetailOpen.has(d.budgetDetail)) local.budgetDetailOpen.delete(d.budgetDetail);
        else local.budgetDetailOpen.add(d.budgetDetail);
        renderAccountsBody(local); return;
      }
      if (d.accountDetail) {
        if (local.detailOpen.has(d.accountDetail)) local.detailOpen.delete(d.accountDetail);
        else local.detailOpen.add(d.accountDetail);
        renderAccountsBody(local); return;
      }
      if (d.accountEdit) { if (b.editAccount) b.editAccount(d.accountEdit); return; }
      if (d.accountHide) { if (b.toggleAccountHidden) b.toggleAccountHidden(d.accountHide); return; }
      if (d.accountDelete) { if (b.deleteAccount) b.deleteAccount(d.accountDelete); return; }
      if (d.accountFilter) { context.navigate({ view: 'transactions', params: { accountId: d.accountFilter } }); return; }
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
    renderAccountsBody(local);
  }

  function unmount() {
    disposed = true;
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() {
    // 本页已无任何可编辑草稿（共享预算卡只读；总览日期读 DOM 不算草稿）。
    // §2 规则 7 的表单草稿保护在此页已无适用表单，保留钩子恒返回 false。
    return false;
  }

  return { id: 'accounts', mount, render, unmount, hasDraft, local };
}
