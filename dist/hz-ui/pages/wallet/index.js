// =========================================================
// pages/wallet/ — 个人钱包页（Accounts「电子钱包 · 查看详情」的落地视图）
//
// 验收口径（个人钱包详情 = 当前个人账本全部账户的合计视图）：
//  - 含当前个人账本的【全部账户类别】（微信/支付宝/电子钱包、银行、现金、
//    信用卡、投资、其他……）且【含已归档（hidden）账户】——与 Accounts
//    总览同一口径（accounts 页 renderAccountsBody：「总览含隐藏/归档与
//    负余额账户」）。归档只是展示/汇总：归档行带「已归档」标记（复用
//    acct.archived），绝不改写账户 hidden 状态、绝不解除归档。
//  - 余额 = L.balances 的账户真实余额（期初 + 流水事件，转账两腿各按
//    自身腿金额记一次），按原币种分组展示；组内合计与 Accounts 总览
//    currencyOverviewHtml 同一整数分算法（L.sum = Σ L.cents）；绝不做
//    汇率折算、绝不跨币种加总。信用卡等负债账户按带符号负余额如实计入。
//  - 流水 = 近 14 天内与这些账户相关的交易（L.accountMatch：转账两腿 +
//    旧行名称/币种回退，与 transactions 页同一语义）；单记录转账即使
//    两腿都在集合内也只出一行，余额侧由 balanceEvents 按腿各记一次，
//    绝不倍计。转账行按本页账户集合判腿：集合内账户为源腿 → MINUS +
//    源腿 amount/currency；集合内账户仅是目标腿 → + 且金额/币种取真实
//    目标腿 targetAmount??|amount| 与 targetCurrency||currency（与
//    balanceEvents/accountMatch 同一字段契约，跨币种不折算）；两腿都在
//    集合内（内部互转/同户自转）→ 单行无符号前缀，方向由 源 → 目标
//    表达，不计入收支统计——账本内互转对分币合计净效应为零。
//  - Scout 卡是可点入口 → budgets 视图（Scout 额度调整建议现居预算页；
//    Accounts 页的手动 Scout 信封 UI 已被移除，不再展示「未连接」误导）；
//    社区金库后端确实未实现，保留如实置灰。
//  - 事件：data-wallet-detail="mine" → accounts 视图（卡级入口，账户行
//    本身不可点）；data-coffer-detail → openCofferDetail 经闭包钩子转发；
//    mount 根委托一次绑定，render 重建内容后不重复绑定。
//  - 权威状态（state.transactions/accounts）经闭包 HzUI 钩子 getState()
//    读取（深拷贝，:5047 clone 语义）；账本范围即 getState() 给出的
//    当前个人账本，本页不做任何跨账本聚合。
//
// §7 零相对依赖：不 import 兄弟模块；依赖来自 window.QingZhang* 与注入 context。
// =========================================================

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
  return (h && typeof h.getState === 'function' ? h.getState() : { accounts: [], transactions: [] }) || { accounts: [], transactions: [] };
}

// ---------- 分类视觉（hz-ui-app.js :40-79 同款纯函数，页面内不依赖闭包） ----------
const CATEGORY_ICONS = [
  ['餐饮', 'utensils'], ['食品', 'utensils'], ['超市', 'shopping-basket'], ['购物', 'shopping-bag'], ['衣服', 'shirt'],
  ['饮品', 'coffee'], ['咖啡', 'coffee'], ['交通', 'car'], ['出租', 'car'], ['加油', 'fuel'], ['停车', 'circle-parking'],
  ['居住', 'house'], ['房', 'house'], ['水电', 'plug'], ['通讯', 'phone'], ['医疗', 'stethoscope'], ['药', 'pill'],
  ['教育', 'graduation-cap'], ['运动', 'dumbbell'], ['娱乐', 'clapperboard'], ['电影', 'clapperboard'], ['旅行', 'plane'],
  ['宠物', 'paw-print'], ['工资', 'banknote'], ['理财', 'chart-pie'], ['转账', 'arrow-left-right'], ['还款', 'credit-card'],
];
const FALLBACK_CATEGORY_ICON = {expense:'receipt', income:'arrow-down-left', transfer:'arrow-left-right', balance:'scale'};
function categoryIcon(name, flow) {
  const key = String(name||'');
  for (const [word, icon] of CATEGORY_ICONS) if (key.includes(word)) return icon;
  return FALLBACK_CATEGORY_ICON[flow] || 'ellipsis';
}
// 分类图标（用户自定义优先；未自定义维持本页既有默认）。
// 按 flow+label 的查找与图标渲染统一由 coffer-local-core 提供（WeakMap 索引 +
// 原始名称回退 + PNG 归一化缓存）；本页只转发参数，不再本地建索引/缓存。
function categoryIconValue(state, label, flow, rawLabel = label) {
  const core = host().QingZhangCofferLocal;
  return core && typeof core.categoryIconValue === 'function' ? core.categoryIconValue(state, label, flow, rawLabel) : undefined;
}
function categoryIconSpan(label, flow, icon, fallbackSlug) {
  const core = host().QingZhangCofferLocal;
  if (core && typeof core.categoryIconSpan === 'function') return core.categoryIconSpan(label, flow, icon, fallbackSlug);
  // 宿主核心过旧（无共享渲染）：沿用本页既有默认图标，不伪造自选样式。
  return `<span class="hz-i hz-i--${fallbackSlug}" aria-hidden="true"></span>`;
}
function categoryClass(t) {
  const L = host().QingZhangLedger;
  const flow = L.flowOf(t);
  if (flow === 'income') return 'hz-cat--in';
  if (flow === 'transfer') return 'hz-cat--tide';
  return '';
}

// ---------- 个人钱包（当前个人账本全部账户的合计视图，含已归档） ----------
// 与 pages/accounts/index.js 的 KIND_ICONS / KIND_KEYS 同形定义（§7 零相对
// 依赖，页面内同形，不 import 兄弟模块）。类别全集：现金/银行/微信/支付宝/
// 电子钱包/信用卡/投资/其他（store 对 kind 仅约束 ≤32 字符字符串；未知
// 类别按「其他」标签/图标兜底展示，绝不因类别被排除——与 Accounts 总览
// 的「全部账户」口径一致）。
const KIND_ICONS = { '现金':'coins','银行':'landmark','微信':'wallet','支付宝':'wallet','电子钱包':'wallet','信用卡':'credit-card','投资':'trending-up','其他':'ellipsis' };
const KIND_KEYS = { '现金':'acct.kind.cash','银行':'acct.kind.bank','微信':'acct.kind.wechat','支付宝':'acct.kind.alipay','电子钱包':'acct.kind.ewallet','信用卡':'acct.kind.credit','投资':'acct.kind.invest','其他':'acct.kind.other' };
function kindLabel(kind) { return t(KIND_KEYS[kind] || 'acct.kind.other'); }
// 原币金额带符号（MINUS 约定）：正数无前缀、负数 MINUS + 绝对值，绝不 "+-"。
function signedMoney(value, currency, money) {
  return (value < 0 ? MINUS : '') + money(Math.abs(value), currency);
}
// 转账两腿判定（与 L.accountMatch / balanceEvents 同一字段契约）：
// id 优先，无 id 旧行按 名称+币种 回退；目标腿币种 targetCurrency||currency、
// 金额 targetAmount??|amount|（跨币种转账目标腿用自身原币，绝不折算）。
function transferLegs(txn, wallets) {
  const currency = txn.currency || 'CNY';
  const targetCurrency = txn.targetCurrency || currency;
  const sourceMatch = a => txn.accountId ? txn.accountId === a.id : (txn.account === a.name && currency === (a.currency || 'CNY'));
  const targetMatch = a => txn.targetAccountId ? txn.targetAccountId === a.id : (!!txn.targetAccount && txn.targetAccount === a.name && targetCurrency === (a.currency || 'CNY'));
  return { source: wallets.some(sourceMatch), target: wallets.some(targetMatch), targetCurrency };
}

function renderWalletBody(local, state, money, today) {
  const body = $('#walletBody');
  if (!body) return;
  const L = host().QingZhangLedger;
  // 余额权威：L.balances（期初 + balanceEvents；转账两腿各按自身腿金额
  // 记一次，同账户同交易不倍计）。取当前个人账本【全部账户】——所有类别、
  // 含已归档（hidden）——与 Accounts 总览 renderAccountsBody 同一口径。
  // 归档仅展示/汇总（行内带 acct.archived 标记），不改写任何账户状态。
  const accounts = L.balances(state.accounts, state.transactions, today);
  // 按原币种分组：组内 L.sum（整数分，与 Accounts 总览 currencyOverviewHtml
  // 的 Σ L.cents 同一算法）合计，组间绝不加总、绝不折算。
  const byCurrency = new Map();
  for (const a of accounts) {
    if (!byCurrency.has(a.currency)) byCurrency.set(a.currency, []);
    byCurrency.get(a.currency).push(a);
  }
  const tokens = [...byCurrency.entries()].map(([c, list]) => ({ c, total: L.sum(list.map(a => a.balance)), n: list.length }));
  // 流水：近 14 天、只含与本页账户集合相关的交易（L.accountMatch：转账两腿 +
  // 旧行名称/币种回退，与 transactions 页账户范围同一语义）。单记录转账
  // 即使两腿都命中也只出一行（some 匹配一次），余额侧由 balanceEvents
  // 按腿各记一次，绝不倍计。
  const from = L.dayOffset(today, -13);
  const walletTransactions = state.transactions.filter(txn =>
    txn.date <= today && accounts.some(account => L.accountMatch(txn, account)));
  const recentTransactions = walletTransactions.filter(txn => txn.date >= from);
  const lastDate = walletTransactions.reduce((latest, txn) => txn.date > latest ? txn.date : latest, '');
  // 本月收支（本页账户范围，按原币种分组；组间绝不加总）：收入只计 income +
  // 正 balance 调整，支出只计 expense + 负 balance 调整；转账一律不计——
  // 内部互转/自转不虚增收支，外部转账沿用 transactions 页 cofferSummary
  // 口径（只汇总 income/expense 两种 flow）。计数为本月截至今天的全部本页账户相关笔数。
  const monthStart = today.slice(0, 7) + '-01';
  const monthRows = walletTransactions.filter(txn => txn.date >= monthStart);
  const flowTotals = new Map();
  for (const txn of monthRows) {
    const flow = L.flowOf(txn);
    let value = 0, currency = txn.currency;
    if (flow === 'income' || (flow === 'balance' && txn.amount > 0)) value = Math.abs(txn.amount);
    else if (flow === 'expense' || (flow === 'balance' && txn.amount < 0)) value = -Math.abs(txn.amount);
    else continue;
    if (!flowTotals.has(currency)) flowTotals.set(currency, { income: [], expense: [] });
    flowTotals.get(currency)[value >= 0 ? 'income' : 'expense'].push(Math.abs(value));
  }
  const flowSummaryHtml = [...flowTotals.entries()].map(([c, v]) => `<span style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font:400 15px/22px var(--font-sans)" data-wallet-month-flow="${esc(c)}"><span class="hz-muted">${esc(c)}</span><strong class="qz-amount"><span style="color:var(--inflow)">+${esc(money(L.sum(v.income), c))}</span> / ${MINUS}${esc(money(L.sum(v.expense), c))}</strong></span>`).join('');
  // 逐户余额行（负余额如实 MINUS；金额为原币种，行本身不可点——入口在
  // 「我的钱包」卡级）。类别用真实 KIND_ICONS/KIND_KEYS 标签；归档行附
  // 「已归档」标记（acct.archived，与 Accounts 卡片同一词条），只读展示。
  const accountRows = accounts.map(a => `<span class="small" style="display:flex;gap:8px;justify-content:space-between;align-items:center;flex-wrap:wrap" data-wallet-account="${esc(a.id)}"><span style="display:inline-flex;align-items:center;gap:8px;min-width:0"><span class="hz-i hz-i--${KIND_ICONS[a.kind || '其他'] || 'ellipsis'} hz-i--sm" aria-hidden="true"></span>${esc(a.name)} · ${esc(kindLabel(a.kind))}${a.hidden ? ` · ${esc(t('acct.archived'))}` : ''}</span><span class="hz-amount qz-amount">${esc(signedMoney(a.balance, a.currency, money))}</span></span>`).join('');
  const rows = L.sort(recentTransactions).slice(0, 6);
  const walletRows = rows.map(txn => {
    const flow = L.flowOf(txn), catView = host().QingZhangCategoryMigration ? host().QingZhangCategoryMigration.resolve({label: txn.category, flow: L.flowOf(txn)}, {}, state.categories) : {effectiveCategory: txn.category, status: ''};
    const label = catView.effectiveCategory || t('common.unclassified');
    // 流水行金额（本页账户集合视角判腿，全部原币 money() 格式化，无折算）：
    //  - 收入 +；支出 MINUS；balance 调整按 txn.amount 实际正负（正 +、
    //    负 MINUS、零无符号）。
    //  - 转账：两腿都在本页账户集合（内部互转/同户自转）→ 单行无符号前缀，
    //    方向由 源 → 目标 表达；集合内账户为源腿（目标在集合外）→ MINUS +
    //    源腿 amount/currency；集合内账户仅是目标腿 → + 且金额/币种取真实
    //    目标腿 targetAmount??|amount| 与 targetCurrency||currency。
    let amountValue = txn.amount, amountCurrency = txn.currency, prefix = txn.amount > 0 ? '+' : txn.amount < 0 ? MINUS : '', inflowStyle = flow === 'income';
    if (flow === 'transfer') {
      const legs = transferLegs(txn, accounts);
      if (legs.source && legs.target) { prefix = ''; inflowStyle = false; }
      else if (legs.target) {
        amountValue = Math.abs(txn.targetAmount ?? Math.abs(txn.amount));
        amountCurrency = legs.targetCurrency;
        prefix = '+'; inflowStyle = true;
      } else { prefix = MINUS; inflowStyle = false; }
    }
    const amountText = prefix + money(Math.abs(amountValue), amountCurrency);
    const link = flow === 'transfer' ? `${txn.account} → ${txn.targetAccountId && txn.targetAccountId === txn.accountId ? t('tx.transfer.internal') : (txn.targetAccount || t('common.unspecified'))}` : txn.account;
    const d = new Date(txn.date + 'T12:00:00');
    const when = settingsDateFormat() === 'i' ? txn.date : d.toLocaleDateString(localeOf(), { day: 'numeric', month: 'short' });
    return {
      when, icon: categoryIconSpan(label, flow, categoryIconValue(state, label, flow, txn.category), categoryIcon(label, flow)), cat: categoryClass(txn), what: txn.merchant,
      sub: `${txn.account}${catView.status === 'deferred' ? ` · ${t('wallet.deferred')}` : ''}`,
      link, amount: amountText,
      amtCls: inflowStyle ? 'hz-amount--in' : '', id: txn.id,
    };
  });
  body.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:16px">
      <button class="hz-wallet" type="button" data-wallet-detail="mine" style="border:0;font:inherit;text-align:left;cursor:pointer">
        <span class="hz-wallet__top"><span class="hz-wallet__label"><span class="hz-i hz-i--wallet" aria-hidden="true"></span>${t('wallet.mine')}</span><span class="hz-wallet__muted">${esc(t('wallet.mine.accounts', {n: accounts.length}))}</span></span>
        <span><span class="hz-wallet__balance" style="display:block">${tokens.length === 0 ? '—' : tokens.length === 1 ? esc(signedMoney(tokens[0].total, tokens[0].c, money)) : esc(t('wallet.mine.multicurrency'))}</span><span class="hz-wallet__muted">${esc(t('wallet.mine.note'))}</span></span>
        <span class="hz-wallet__tokens">${tokens.length ? tokens.map(tk => `<span class="hz-token"><span class="hz-token__dot">${esc(tk.c.slice(0, 1))}</span><span class="qz-amount">${esc(signedMoney(tk.total, tk.c, money))}</span> · ${tk.n}</span>`).join('') : `<span class="hz-wallet__muted">${t('wallet.mine.empty')}</span>`}</span>
      </button>
      <button class="hz-wallet hz-wallet--agent" type="button" data-wallet-detail="scout" title="${esc(t('wallet.scout.goto'))}" style="border:0;font:inherit;text-align:left;cursor:pointer">
        <span class="hz-wallet__top"><span class="hz-wallet__label"><span class="hz-i hz-i--compass" aria-hidden="true"></span>${t('wallet.scout')}</span><span class="hz-wallet__muted">${t('wallet.scout.note')}</span></span>
        <span><span class="hz-wallet__balance" style="display:block;font-size:22px;line-height:28px">${esc(t('wallet.scout.quota'))}</span><span class="hz-wallet__muted">${esc(t('wallet.scout.goto'))}</span></span>
        <span class="hz-wallet__tokens"></span>
      </button>
      <button class="hz-wallet hz-wallet--community" type="button" disabled title="${esc(t('wallet.community.title'))}" style="border:0;font:inherit;text-align:left;cursor:not-allowed;opacity:.6">
        <span class="hz-wallet__top"><span class="hz-wallet__label"><span class="hz-i hz-i--heart-handshake" aria-hidden="true"></span>${t('wallet.community')}</span><span class="hz-wallet__muted">${t('wallet.community.note')}</span></span>
        <span><span class="hz-wallet__balance" style="display:block">—</span><span class="hz-wallet__muted">${t('wallet.notconnected')}</span></span>
        <span class="hz-wallet__tokens"></span>
      </button>
    </div>
    <div class="hz-pair">
      <section style="display:flex;flex-direction:column;gap:12px" aria-labelledby="walletActH">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <h2 class="title-sm" id="walletActH">${t('wallet.activity')}</h2>
        </div>
        <div class="hz-rows hz-hide-phone" role="table" aria-label="${esc(t('wallet.activity.table'))}" style="--cols:76px minmax(0,2fr) minmax(0,1fr) 140px;--cols-phone:minmax(0,1fr) auto">
          <div class="hz-rows__head" role="row"><span role="columnheader" class="hz-hide-phone">${t('wallet.activity.col.when')}</span><span role="columnheader">${t('wallet.activity.col.what')}</span><span role="columnheader" class="hz-hide-phone">${t('wallet.activity.col.link')}</span><span role="columnheader" class="is-num">${t('wallet.activity.col.amount')}</span></div>
          ${walletRows.length ? walletRows.map(r => `
          <button class="hz-rows__row" role="row" type="button" data-coffer-detail="${esc(r.id)}" style="border:0;font:inherit;background:inherit;color:inherit;text-align:left;width:100%">
            <span role="cell" class="hz-muted hz-hide-phone">${esc(r.when)}</span>
            <span role="cell" class="hz-rows__cell" style="display:flex;align-items:center;gap:10px"><span class="hz-cat hz-cat--sm ${r.cat}">${r.icon}</span><span style="display:flex;flex-direction:column;min-width:0"><span style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.what)}</span><span class="small hz-muted">${esc(r.sub)}</span></span></span>
            <span role="cell" class="hz-hide-phone"><span class="hz-scope hz-scope--private">${esc(r.link)}</span></span>
            <span role="cell" class="is-num"><span class="hz-amount ${r.amtCls}">${esc(r.amount)}</span></span>
          </button>`).join('') : `<div class="hz-empty" style="grid-column:1/-1">${t('wallet.activity.empty')}</div>`}
        </div>
        <div class="hz-card hz-card--flush hz-only-phone" style="padding:2px 16px"><div class="hz-txns">${walletRows.length ? walletRows.map(r => `<button class="hz-txn" type="button" data-coffer-detail="${esc(r.id)}"><span class="hz-cat ${r.cat}">${r.icon}</span><span class="hz-txn__main"><span class="hz-txn__title">${esc(r.what)}</span><span class="hz-txn__meta">${esc(r.when)}, ${esc(r.sub)}</span></span><span class="hz-txn__end"><span class="hz-amount ${r.amtCls}">${esc(r.amount)}</span></span></button>`).join('') : `<div class="hz-empty">${t('wallet.activity.empty')}</div>`}</div></div>
      </section>
      <div style="display:flex;flex-direction:column;gap:16px">
        <section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="walletListH">
          <h2 class="heading" id="walletListH">${t('wallet.accounts.title')}</h2>
          ${accounts.length ? accountRows : `<div class="hz-empty">${esc(t('wallet.accounts.empty'))}</div>`}
        </section>
        <section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="walletSafeH">
          <div style="display:flex;justify-content:space-between;align-items:center"><h2 class="heading" id="walletSafeH">${t('wallet.safety')}</h2><a class="hz-textbtn" href="#/settings?tab=security">${esc(t('settings.tab.security'))}</a></div>
          <span style="display:flex;justify-content:space-between;font:400 15px/22px var(--font-sans)"><span class="hz-muted">${T().lang() === 'en' ? 'Entries this month' : '本月账目'}</span><strong>${monthRows.length}</strong></span>
          <span style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font:400 15px/22px var(--font-sans)"><span class="hz-muted">${esc(t('wallet.stats.month'))}</span><span class="small hz-muted">${esc(t('wallet.stats.legend'))}</span></span>
          ${flowSummaryHtml}
          <span style="display:flex;justify-content:space-between;font:400 15px/22px var(--font-sans)"><span class="hz-muted">${t('acct.title')}</span><strong>${accounts.length}</strong></span>
          <span style="display:flex;justify-content:space-between;font:400 15px/22px var(--font-sans)"><span class="hz-muted">${T().lang() === 'en' ? 'Currencies' : '币种'}</span><strong>${[...byCurrency.keys()].join(', ') || '—'}</strong></span>
          <span style="display:flex;justify-content:space-between;font:400 15px/22px var(--font-sans)"><span class="hz-muted">${T().lang() === 'en' ? 'Last entry' : '最近一笔'}</span><strong>${esc(lastDate || '—')}</strong></span>
        </section>
        <section class="hz-card hz-card--tint" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="walletHeldH">
          <h2 class="heading" id="walletHeldH">${T().lang() === 'en' ? 'How your money is held' : '资金如何保管'}</h2>
          <p class="small" style="color:var(--ink)">${t('wallet.safety.note')}</p>
          <span style="display:flex;gap:16px;flex-wrap:wrap"><button class="hz-textbtn" type="button" id="walletBackup">${T().lang() === 'en' ? 'Download full backup' : '下载完整备份'}</button></span>
        </section>
      </div>
    </div>`;
}
function localeOf() { return host().QingZhangI18n ? host().QingZhangI18n.localeOf() : 'zh-CN'; }
function settingsDateFormat() {
  // 闭包 settings 不可直达：从 localStorage qzcoffer-settings 读（闭包与 store 写同一 key）。
  try {
    const raw = (typeof localStorage !== 'undefined' ? localStorage : null)?.getItem?.('qzcoffer-settings');
    const data = raw ? JSON.parse(raw) : {};
    return ['d','i','m'].includes(data.dateFormat) ? data.dateFormat : 'd';
  } catch { return 'd'; }
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  const local = {}; // 个人钱包视图无单位切换：金额一律原币种展示。
  let disposed = false;
  let renderVersion = 0;
  const cleanups = [];

  function money(n, c) { return host().QingZhangCofferLocal.money(n, c); }
  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function mount(root) {
    // 事件委托：data-coffer-detail / #walletBackup / data-wallet-detail
    // （→ accounts 视图，原 renderWallet :1292-1295 绑定迁入根委托）。
    // 原实现每次 renderWallet 对 detail/backup 重绑（innerHTML 重建后旧
    // 节点监听丢弃，语义等价）；此处一次性委托，render 零重复绑定。
    // 单位切换（data-wallet-unit）已随固定汇率折算一并移除。
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#walletBody') : null);
    if (!pageRoot) return [];
    const onClick = event => {
      if (disposed) return;
      const button = event.target.closest ? event.target.closest('button') : null;
      if (!button) return;
      if (button.dataset.cofferDetail) {
        const h = hook();
        if (h && typeof h.openCofferDetail === 'function') h.openCofferDetail(button.dataset.cofferDetail);
        return;
      }
      if (button.id === 'walletBackup') {
        // downloadBackup 仍在闭包（未导出）：经闭包钩子 render 后由全局委托触发？
        // 兼容批次如实处理：闭包钩子未导出 downloadBackup——按钮点击转发到
        // window.QingZhangHzAppPages.downloadBackup（本批次未提供，保留
        // no-op 并在迁移记录中上报 remaining）。
        const bridge = host().QingZhangHzAppPages;
        if (bridge && typeof bridge.downloadBackup === 'function') bridge.downloadBackup();
        return;
      }
      if (button.dataset.walletDetail === 'mine') {
        context.navigate({ view: 'accounts', params: {} });
        return;
      }
      if (button.dataset.walletDetail === 'scout') {
        // Scout 调整建议与接受后的分类预算都在预算页。
        context.navigate({ view: 'budgets', params: {} });
        return;
      }
    };
    pageRoot.addEventListener('click', onClick);
    const cleanup = () => pageRoot.removeEventListener('click', onClick);
    cleanups.push(cleanup);
    return [cleanup];
  }

  function render(params) {
    const version = ++renderVersion;
    if (disposed || version !== renderVersion) return;
    renderWalletBody(local, contextState(), money, today());
  }

  function unmount() {
    disposed = true;
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() { return false; }

  return { id: 'wallet', mount, render, unmount, hasDraft, local };
}
