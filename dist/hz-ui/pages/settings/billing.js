// =========================================================
// pages/settings/billing.js — Settings 方案与计费面板（只读，零支付凭据）
//
// 真实数据源盘点（设计稿 Billing.dc.html 与真实 API 的取舍）：
//  - 服务端（server/ 全量核对）没有任何计费/订阅/发票/支付端点，也没有接入
//    支付供应商 → 方案卡片如实标注「未接入计费服务/未接入支付供应商：暂不可
//    在线支付」，绝不渲染价格、套餐周期切换或任何支付方式选择（设计稿的
//    ICBC Visa/月付/年付/发票表格按真实 API 取舍后不实现）。
//  - 发票与付款记录：真实空态（未接入支付供应商，本就不产生）。
//  - 本地用量：唯一真实数据源是当前账号账本 store.getState()（账目/账户/
//    分类/导入批次计数，如实计数不做估算）；云端模式要求登录后才有数据
//    （store.js：authRequired && !authActive → emptyState），此时如实显示
//    「云端账本未连接」，不把 0 当用量展示。
//  - 账号归属：window.QingZhangLocalDevAuth.currentUser()（localdev）/
//    window.QingZhangAuth.currentUser()（云端）——settings/index.js 与
//    group/index.js 的真实取法；store 状态本身随账号切换重置（不落
//    localStorage 缓存 → 无跨账号串数据面）。
//  - 发票信息（Round 2）：可编辑的个人发票名称与邮箱，由专用模块
//    billing-invoice.js 承载（本面板只做挂载/卸载接线——专属宿主节点
//    data-billing-invoice-host）。按账号保存到当前服务；折叠态零请求，展开后才 GET/PUT /api/billing/invoice-settings；
//    依然不存在任何支付凭据输入（卡号/有效期/CVV）。
//
// 健壮性：面板自身零按钮零输入（交互面全部在发票专用模块与真实端点上）；
// render 以 renderVersion 守卫 + teardown 先清理旧容器再渲染，
// 重复 render/dispose 安全；晚到的旧渲染不可能存在（同步渲染）。
//
// 面板契约：export createPanel(context) → { render(root), dispose() }；
// context 仅使用 store（controllerContext 真实能力子集）。双语：面板内
// zh/en 字典（不改共享 i18n.js），语言每次渲染现取 window.QingZhangI18n.lang()，
// 缺席回落中文。模块无顶层副作用，Node 可直接 import。
// =========================================================

import { createInvoiceSection } from './billing-invoice.js';

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}

// ---------- 面板私有双语文案（key 集合 zh/en 必须一致，回归钉死） ----------
const zh = {
  'bil.title': '方案与计费',
  'bil.subtitle': '当前账号的方案说明、本地真实用量与账单记录。本面板只读，不收集任何支付信息。',
  'bil.plan.label': '当前方案',
  'bil.plan.name': '未接入计费服务',
  'bil.plan.note': '本部署没有接入支付供应商：没有付费方案，不产生账单，也不会扣款。',
  'bil.pay.notice': '未接入支付供应商：暂不可在线支付；本页面不提供也不收集任何支付凭据（卡号、有效期、CVV）。',
  'bil.usage.title': '本地用量',
  'bil.usage.note': '来自当前账号账本的真实计数，不做估算；随账号切换，不跨账号共享。',
  'bil.usage.txns': '账目（笔）',
  'bil.usage.accounts': '账户（个）',
  'bil.usage.categories': '分类（个）',
  'bil.usage.imports': '导入批次（个）',
  'bil.usage.cloud.off': '云端账本未连接：登录后才能看到当前账号的用量。',
  'bil.usage.unavailable': '账本数据暂不可用，无法如实展示用量。',
  'bil.scope.local': '数据来源：本地开发账本',
  'bil.scope.cloud': '数据来源：云端账本',
  'bil.owner': '归属账号',
  'bil.owner.none': '未登录',
  'bil.invoices.title': '发票',
  'bil.invoices.empty': '暂无发票记录。',
  'bil.invoices.emptynote': '未接入支付供应商，不会产生发票。',
  'bil.payments.title': '付款记录',
  'bil.payments.empty': '暂无付款记录。',
  'bil.payments.emptynote': '未接入支付供应商，没有任何扣款。',
  'bil.methods.title': '支付方式',
  'bil.methods.empty': '未接入支付供应商，暂无可配置的支付方式。',
};
const en = {
  'bil.title': 'Plan & billing',
  'bil.subtitle': 'Your plan, real local usage and billing records for the current account. This panel is read-only and collects no payment information.',
  'bil.plan.label': 'Current plan',
  'bil.plan.name': 'No billing connected',
  'bil.plan.note': 'This deployment has no payment provider: no paid plans, no invoices and no charges.',
  'bil.pay.notice': 'No payment provider is connected: online payment is unavailable, and this page offers or collects no payment credentials (card number, expiry, CVV).',
  'bil.usage.title': 'Local usage',
  'bil.usage.note': 'Real counts from the current account\u2019s ledger — nothing is estimated; scoped to the account, never shared across accounts.',
  'bil.usage.txns': 'Entries',
  'bil.usage.accounts': 'Accounts',
  'bil.usage.categories': 'Categories',
  'bil.usage.imports': 'Import batches',
  'bil.usage.cloud.off': 'Cloud ledger not connected: sign in to see usage for your account.',
  'bil.usage.unavailable': 'Ledger data is not available right now, so usage cannot be shown honestly.',
  'bil.scope.local': 'Data source: local dev ledger',
  'bil.scope.cloud': 'Data source: cloud ledger',
  'bil.owner': 'Account',
  'bil.owner.none': 'Not signed in',
  'bil.invoices.title': 'Invoices',
  'bil.invoices.empty': 'No invoices yet.',
  'bil.invoices.emptynote': 'No payment provider is connected, so no invoices are issued.',
  'bil.payments.title': 'Payment records',
  'bil.payments.empty': 'No payment records.',
  'bil.payments.emptynote': 'No payment provider is connected, so there are no charges.',
  'bil.methods.title': 'Payment methods',
  'bil.methods.empty': 'No payment provider is connected, so there are no payment methods to configure.',
};

function interpolate(text, params) {
  let out = String(text);
  if (params) for (const k of Object.keys(params)) out = out.split('{' + k + '}').join(String(params[k]));
  return out;
}

// ---------- createPanel ----------
export function createPanel(context) {
  const store = (context && context.store) || null;
  let container = null;
  let boundContainer = null;
  let disposed = false;
  let renderVersion = 0;
  // 发票信息专用模块：独立宿主节点 + 自管监听/状态；本面板只在 render 挂载、
  // dispose 卸载，不承载其业务逻辑（见 billing-invoice.js）。
  const invoiceSection = createInvoiceSection(context);
  let invoiceHost = null;

  function text(key, params) {
    const I = host().QingZhangI18n;
    const lang = (I && typeof I.lang === 'function' && I.lang() === 'en') ? 'en' : 'zh';
    const dict = lang === 'en' ? en : zh;
    return interpolate(dict[key] != null ? dict[key] : key, params);
  }
  function readFlags() {
    try { return (store && typeof store.getSyncFlags === 'function' && store.getSyncFlags()) || {}; }
    catch { return {}; }
  }
  function readState() {
    try { return (store && typeof store.getState === 'function' && store.getState()) || null; }
    catch { return null; }
  }
  function currentUser() {
    // settings/index.js / group/index.js 的真实取法：localdev 与云端各取其认证组件。
    const h = host();
    const auth = readFlags().localDevMode ? h.QingZhangLocalDevAuth : h.QingZhangAuth;
    try { return (auth && typeof auth.currentUser === 'function' && auth.currentUser()) || null; }
    catch { return null; }
  }

  function usageBlock() {
    const flags = readFlags();
    // 云端未登录（store 返回 emptyState 的真实条件）：不把 0 当用量展示。
    if (!flags.localDevMode && flags.authRequired && !flags.authActive) {
      return `<p class="small hz-muted" style="margin:0" data-billing-cloud-off>${esc(text('bil.usage.cloud.off'))}</p>`;
    }
    const state = readState();
    if (!state) return `<p class="small hz-muted" style="margin:0" data-billing-unavailable>${esc(text('bil.usage.unavailable'))}</p>`;
    const count = list => Array.isArray(list) ? list.length : 0;
    const cell = ([label, value]) => `<span class="hz-card hz-card--sunken" style="padding:14px 16px;display:flex;flex-direction:column;gap:2px"><span class="small hz-muted">${esc(label)}</span><span class="title-sm">${Number(value) || 0}</span></span>`;
    return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(160px,100%),1fr));gap:12px" data-billing-usage>
      ${cell([text('bil.usage.txns'), count(state.transactions)])}
      ${cell([text('bil.usage.accounts'), count(state.accounts)])}
      ${cell([text('bil.usage.categories'), count(state.categories)])}
      ${cell([text('bil.usage.imports'), count(state.importBatches)])}
    </div>`;
  }

  function paint() {
    if (disposed || !container) return;
    const flags = readFlags();
    const user = currentUser();
    const owner = user ? (user.email || user.name || '—') : text('bil.owner.none');
    container.innerHTML = `
      <header style="display:flex;flex-direction:column;gap:4px">
        <h2 class="title-sm" style="margin:0">${esc(text('bil.title'))}</h2>
        <span class="small hz-muted">${esc(text('bil.subtitle'))}</span>
      </header>
      <section class="hz-card" data-billing-plan aria-labelledby="billingPlanH" style="display:flex;flex-direction:column;gap:12px;padding:26px">
        <span style="display:flex;flex-direction:column;gap:4px">
          <span class="small hz-muted">${esc(text('bil.plan.label'))}</span>
          <h2 class="title-sm" id="billingPlanH" style="margin:0;font-size:30px;line-height:36px">${esc(text('bil.plan.name'))}</h2>
          <span class="hz-muted">${esc(text('bil.plan.note'))}</span>
        </span>
        <div class="hz-notice hz-notice--info" role="note" data-billing-paynotice style="display:flex;gap:12px;align-items:flex-start">
          <span class="hz-i hz-i--info" aria-hidden="true" style="margin-top:2px"></span>
          <span style="flex:1">${esc(text('bil.pay.notice'))}</span>
        </div>
      </section>
      <section class="hz-card" data-billing-usagecard aria-labelledby="billingUsageH" style="display:flex;flex-direction:column;gap:12px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <h2 class="heading" id="billingUsageH" style="margin:0">${esc(text('bil.usage.title'))}</h2>
          <span class="hz-scope hz-scope--private">${esc(flags.localDevMode ? text('bil.scope.local') : text('bil.scope.cloud'))}</span>
        </div>
        ${usageBlock()}
        <span class="small hz-muted">${esc(text('bil.usage.note'))}</span>
        <span class="small" style="display:flex;justify-content:space-between;gap:12px;border-top:1px solid var(--line);padding-top:10px"><span class="hz-muted">${esc(text('bil.owner'))}</span><span>${esc(owner)}</span></span>
      </section>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:16px">
        <section class="hz-card" data-billing-invoices aria-labelledby="billingInvoicesH" style="display:flex;flex-direction:column;gap:8px">
          <h2 class="heading" id="billingInvoicesH" style="margin:0">${esc(text('bil.invoices.title'))}</h2>
          <div class="qz-empty" data-billing-invoices-empty>${esc(text('bil.invoices.empty'))}<br><span class="small hz-muted">${esc(text('bil.invoices.emptynote'))}</span></div>
        </section>
        <section class="hz-card" data-billing-payments aria-labelledby="billingPaymentsH" style="display:flex;flex-direction:column;gap:8px">
          <h2 class="heading" id="billingPaymentsH" style="margin:0">${esc(text('bil.payments.title'))}</h2>
          <div class="qz-empty" data-billing-payments-empty>${esc(text('bil.payments.empty'))}<br><span class="small hz-muted">${esc(text('bil.payments.emptynote'))}</span></div>
        </section>
        <section class="hz-card" data-billing-methods aria-labelledby="billingMethodsH" style="display:flex;flex-direction:column;gap:8px">
          <h2 class="heading" id="billingMethodsH" style="margin:0">${esc(text('bil.methods.title'))}</h2>
          <div class="qz-empty" data-billing-methods-empty>${esc(text('bil.methods.empty'))}</div>
        </section>
      </div>`;
    attachInvoice();
  }

  // 发票信息宿主节点：innerHTML 重置会把既有子节点摘下（同一节点内容与监听
  // 都在），重画后原样挂回——专用模块无需随面板重画重建。
  function attachInvoice() {
    if (disposed || !container || !invoiceHost) return;
    container.appendChild(invoiceHost);
  }

  function bindContainer(el) {
    // 本面板核心区只读、零交互元素，无监听可绑；交互面在发票专用模块自己的
    // 容器上（其挂载/监听由 billing-invoice.js 自管）。记录挂载容器保持与
    // family 面板同一摘除协议。
    boundContainer = el;
  }
  function teardown() {
    if (boundContainer) {
      boundContainer = null;
    }
    if (container && container.parentNode && typeof container.parentNode.removeChild === 'function') {
      container.parentNode.removeChild(container);
    }
    container = null;
  }

  return {
    // 供测试取私有字典 key 清单（zh/en 集合一致性回归）。
    textKeys: lang => Object.keys(lang === 'en' ? en : zh),
    render(root) {
      if (disposed) return;
      renderVersion += 1;
      // 先清理自身旧节点再渲染（可重复调用安全；纯同步渲染，无竞态窗口）。
      teardown();
      const doc = typeof document === 'undefined' ? null : document;
      const hostEl = (root && typeof root.appendChild === 'function') ? root : null;
      if (!doc || !hostEl) return;
      // 面板接管 root：清空既有子节点（装配方先写入的加载占位一并清掉；
      // 自身旧容器已由 teardown 摘除）。与 settings 页其他面板
      // （profile/data 的 replaceChildren）同契约；重复 render 同样安全。
      try { hostEl.innerHTML = ''; } catch { /* root 非标准容器时尽力而为 */ }
      container = doc.createElement('div');
      container.id = 'settingsBillingPanel';
      container.className = 'qz-viewbody';
      container.setAttribute('data-billing-panel', '');
      container.setAttribute('style', 'display:flex;flex-direction:column;gap:20px');
      hostEl.appendChild(container);
      bindContainer(container);
      invoiceHost = null; // 旧宿主随旧容器一起废弃；本轮重画后重建
      paint();
      // 发票信息区：专用模块挂到专属宿主（面板自身只做接线；模块自管
      // 能力检查与延迟加载）。
      const invoiceHostEl = doc.createElement('div');
      invoiceHostEl.id = 'billingInvoiceHost';
      invoiceHostEl.setAttribute('data-billing-invoice-host', '');
      container.appendChild(invoiceHostEl);
      invoiceHost = invoiceHostEl;
      invoiceSection.render(invoiceHostEl);
    },
    dispose() {
      disposed = true;
      renderVersion += 1;
      invoiceSection.dispose(); // 发票信息区：失效在途请求并摘除自己的容器
      invoiceHost = null;
      teardown();
    },
  };
}
