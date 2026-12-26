// =========================================================
// pages/detail/index.js — 交易详情页（hz-ui-app.js :1772-1897 迁入）
//
// 迁移范围（本文件）：
//  - openCofferDetail/detailBack/detailRow/DETAIL_NOT_CONNECTED（:1772-1794）。
//  - renderDetail（:1795-1897 模板逐字迁入：返回按钮/头部/详情行/转账双方/
//    Split/Receipt/Who can see/History/动作条）。
//  - detailEntryId/detailReturnView 是路由参数的权威来源（手册 §1.1）：
//    store.runtime（app/store.js 已有字段）；本页读写经 store.getRuntime/
//    setRuntime，HzUI 钩子 openCofferDetail 的兼容副本继续写闭包变量并
//    switchView('detail') —— 双轨一致（闭包副本为兼容权威，页面 render 从
//    store.runtime 读，controller.onNavigate 时同步写入）。
//  - 事件：data-detail-back / data-detail-edit（原 bindUi #detailBody 委托
//    :4786-4790）迁到页面根委托。
//
// 测试钉死（tests/coffer-local.test.mjs:1079-1106）：`BACK_LABELS[detailReturnView] || t('mm.tabs.activity')`
// 形状保留。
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
const localeOf = () => T().localeOf();
const $ = (selector, scope) => (scope || (typeof document !== 'undefined' ? document : null))?.querySelector(selector);
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
const MINUS = '\u2212'; // 真减号
function money(n, c = 'CNY') { return host().QingZhangCofferLocal.money(n, c); }
// 时间兼容解析（与 transactions 页 clockOf 同口径）：记录可能存「仅时分秒」
// （导入/夹具 time:"09:30:00"）或「日期+时间」（手动保存 "2026-11-02 09:30:00"
// / ISO）。旧写法 time.slice(11,16) 对仅时分秒记录取到空串并伪造 '00:00'。
// 无法解析/缺失 → ''（展示层不伪造时间，省略时间段落）。
function clockOf(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const match = raw.match(/(?:T|\s|^)(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return '';
  const hh = Number(match[1]), mm = Number(match[2]), ss = Number(match[3] || 0);
  if (hh > 23 || mm > 59 || ss > 59) return '';
  return `${String(hh).padStart(2, '0')}:${match[2]}`;
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function hook() { return host().QingZhangHzUI || null; }
// 只读快照：优先 store.rawState()（权威引用，页面绝不改写），避免
// HzUI.getState() 的双层全账本深拷贝；store 缺席时回落钩子（兼容宿主）。
function contextState() {
  const holder = host().QingZhangHzAppRouter;
  const store = holder && holder.store;
  if (store && typeof store.rawState === 'function') {
    const raw = store.rawState();
    if (raw) return raw;
  }
  const h = hook();
  return (h && typeof h.getState === 'function' ? h.getState() : { transactions: [], accounts: [], categories: [] }) || { transactions: [], accounts: [], categories: [] };
}
function bridge() { return host().QingZhangHzAppPages || {}; }
function currentViewName(context) {
  const holder = host().QingZhangHzAppRouter;
  const current = holder && holder.router ? holder.router.current() : null;
  return current ? current.view : (context && context.store && context.store.getView ? context.store.getView() : 'transactions');
}

// 分类视觉（hz-ui-app.js :40-79 同款纯函数）。
function categoryIcon(name, flow) {
  return host().QingZhangCofferLocal.categoryIcon(name, flow);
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
function categoryClass(txn) {
  const L = host().QingZhangLedger;
  const flow = L.flowOf(txn);
  if (flow === 'income') return 'hz-cat--in';
  if (flow === 'transfer') return 'hz-cat--tide';
  return '';
}
function categoryView(label, flow) {
  const CM = host().QingZhangCategoryMigration;
  if (!CM) return { effectiveCategory: label, effectiveParent: label, status: '', reason: '' };
  const config = (bridge().config) || {};
  return CM.resolve({label, flow}, config, contextState().categories);
}
function transactionCategory(txn) { return categoryView(txn.category, host().QingZhangLedger.flowOf(txn)); }
function categoryHint(view) { return view.status === 'mapped' ? t('cat.hint.mapped', {source: view.sourceCategory}) : view.status === 'deferred' ? t('cat.hint.deferred') : ''; }
function settingsOf(context) {
  const store = context && context.store;
  if (store && typeof store.getSettings === 'function') return store.getSettings();
  try {
    const raw = (typeof localStorage !== 'undefined' ? localStorage : null)?.getItem?.('qzcoffer-settings');
    const data = raw ? JSON.parse(raw) : {};
    return { theme:'light', reduceMotion:false, hideAmounts:false, textSize:'normal', dateFormat:'d', weekStart:1, language:'zh', ...data };
  } catch { return { dateFormat:'d' }; }
}
// cofferDate（hz-ui-app.js:1626-1634 逐字迁入）。
function cofferDate(t, settings) {
  // 'Today' 逻辑保留（三档格式均显示 Today）；其余按 dateFormat 设置格式化：
  // d = 1 Nov 2026 / i = 2026-11-01 / m = Nov 1, 2026。
  if (t.date === today()) return T().lang() === 'en' ? 'Today' : '今天';
  const date = new Date(t.date+'T12:00:00');
  if (settings.dateFormat === 'i') return t.date;
  if (settings.dateFormat === 'm') return date.toLocaleDateString(localeOf(),{day:'numeric',month:'short',year:'numeric'});
  return date.toLocaleDateString(localeOf(),{day:'numeric',month:'short',year:'numeric'});
}

// ---------- 交易详情层 ----------
// 行点击入口：Activity/Wallet 的 data-coffer-detail 与 Home Recent activity 的 data-edit（localdev 下经 handleAction 改道）。
// 查看详情不改账本。按需打开分类核对表单，其他编辑仍走 openCofferEntry。
function openCofferDetail(id = null, context) {
  // ID 存在与归属校验：按当前权威数据找记录；不存在（已删除/切换账号后
  // 的旧 id）绝不导航——不显示旧账号/旧记录的详情。
  const t = id ? contextState().transactions.find(x => x.id === id) : null;
  if (!t) return;
  const view = currentViewName(context);
  const store = context && context.store;
  if (view !== 'detail') {
    if (store && store.setRuntime) store.setRuntime({ detailReturnView: view });
    // 记住来处视图的路由参数（账户范围 accountId 等）：返回时原样恢复。
    const holder = host().QingZhangHzAppRouter;
    const current = holder && holder.router ? holder.router.current() : null;
    if (store && store.setRuntime) store.setRuntime({ detailReturnParams: current && current.params ? { ...current.params } : {} });
  }
  if (store && store.setRuntime) store.setRuntime({ detailEntryId: t.id });
  context.navigate({ view: 'detail', params: { id: t.id } });
}
function detailBack(context) {
  const store = context && context.store;
  const runtime = (store && store.getRuntime) ? store.getRuntime() : {};
  const detailReturnView = runtime.detailReturnView || 'transactions';
  if (store && store.setRuntime) store.setRuntime({ detailEntryId: '' });
  // 返回记住真实来处视图：详情层可从任意视图的行进入（Home/Wallet/总览/收支分析等），
  // 未知或非法来处才回落 transactions。
  const known = ['home','overview','transactions','review','insights','categories','accounts','organizations','wallet','settings','inbox'];
  const view = known.includes(detailReturnView) ? detailReturnView : 'transactions';
  // 恢复来处路由参数（账户范围）：仅 transactions/review 接受 accountId
  // （router.ACCOUNT_PARAM_VIEWS 同口径）；其余视图不带参返回。
  const saved = runtime.detailReturnParams && typeof runtime.detailReturnParams === 'object' ? runtime.detailReturnParams : {};
  const params = {};
  if (['transactions','review'].includes(view) && typeof saved.accountId === 'string' && saved.accountId) params.accountId = saved.accountId;
  if (view === 'review' && saved.inbox === '1') params.inbox = '1';
  if (store && store.setRuntime) store.setRuntime({ detailReturnParams: {} });
  context.navigate({ view, params });
}
// 详情 hz-li 行（原版 :37-40：hz-li__sub 为字段名、hz-li__title 为值；首行 border-top:0）。
function detailRow(sub, titleHtml, { right = '', first = false, title = '' } = {}) {
  return `<div class="hz-li"${first ? ' style="border-top:0"' : ''}><span class="hz-li__main"${title ? ` title="${esc(title)}"` : ''}><span class="hz-li__sub">${esc(sub)}</span><span class="hz-li__title">${titleHtml}</span></span>${right}</div>`;
}
// 本地无数据支撑的原版字段（Split/Receipt/共享/History）：保留结构用「—」占位并 title 注明，不硬编码演示数据。
const DETAIL_NOT_CONNECTED = () => t('common.notconnected.detail');
function reviewPanel(entry, flow, store) {
  const flags = store?.getSyncFlags?.();
  if (!flags?.localDevMode && flags?.syncMode !== 'cloud') return '';
  if (!['income','expense'].includes(flow)) return '';
  return `<section class="hz-card" style="display:grid;gap:12px;min-width:0" aria-label="${esc(t('review.title'))}">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
      <button type="button" class="hz-btn hz-btn--secondary" data-detail-review="${esc(entry.id)}" aria-expanded="false" aria-controls="detailReviewForm">
        <span class="hz-i hz-i--tags" aria-hidden="true"></span>${esc(t('detail.review'))}
      </button>
      <a href="#/review" class="hz-textbtn">${esc(t('detail.reviewQueue'))}<span class="hz-i hz-i--chevron-right" aria-hidden="true"></span></a>
    </div>
    <form hidden class="qz-hidden" id="detailReviewForm" data-detail-form="${esc(entry.id)}" novalidate></form>
  </section>`;
}

function openReview(button, form) {
  const open = form.hidden;
  const entry = contextState().transactions.find(row => row.id === button.dataset.detailReview);
  if (!entry || form.dataset.detailForm !== entry.id) return;
  if (!form.children.length) {
    form.innerHTML = `${bridge().reviewFields(entry)}
      <div style="display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-top:12px">
        <span class="small hz-muted" style="flex:1 1 220px">${esc(t('detail.reviewHint'))}</span>
        <button type="submit" class="hz-btn hz-btn--primary" data-detail-confirm>${esc(t('tx.batch.confirm'))}</button>
      </div>
      <p class="small qz-hidden" role="alert" style="color:var(--outflow);margin:8px 0 0" hidden></p>`;
  }
  button.setAttribute('aria-expanded', String(open));
  form.hidden = !open;
  form.classList.toggle('qz-hidden', !open);
  if (open) {
    form.querySelector('[data-review-category]').focus({ preventScroll: true });
    if (host().matchMedia?.('(max-width: 1023px)').matches) form.scrollIntoView({ block: 'center' });
  }
}

function renderDetail(params, context) {
  const body = $('#detailBody'); if (!body) return;
  const L = host().QingZhangLedger;
  const state = contextState();
  const settings = settingsOf(context);
  const store = context && context.store;
  const runtime = (store && store.getRuntime) ? store.getRuntime() : {};
  const detailEntryId = (params && params.id) || runtime.detailEntryId || '';
  const detailReturnView = runtime.detailReturnView || 'transactions';
  const entry = state.transactions.find(x => x.id === detailEntryId);
  if (!entry) {
    body.innerHTML = `<button class="hz-back" type="button" data-detail-back="1"><span class="hz-i hz-i--arrow-left" aria-hidden="true"></span>${esc(t('detail.back'))}</button><div class="hz-empty"><span class="hz-i hz-i--search hz-i--xl" aria-hidden="true" style="color:var(--tide)"></span><span class="hz-empty__title">${T().lang()==='en'?'Entry not found':'记录不存在'}</span><span class="hz-empty__text">${t('mm.entry.notfound')}</span></div>`;
    return;
  }
  const flow = L.flowOf(entry), catView = transactionCategory(entry), label = catView.effectiveCategory || t('common.unclassified');
  const hint = categoryHint(catView);
  // 分类图标：用户自定义优先（effectiveCategory 命中，其次交易原始 label）。
  const icon = categoryIconSpan(label, flow, categoryIconValue(state, label, flow, entry.category), categoryIcon(label, flow));
  const sign = flow === 'income' ? '+' : flow === 'transfer' ? '' : entry.amount < 0 ? MINUS : '';
  const amount = `${sign}${money(Math.abs(entry.amount), entry.currency)}`;
  // 兼容「仅时分秒」与「日期+时间」两种记录形态；缺失/无法解析不伪造
  //（不再默认补 00:00），头部时间段落省略时间部分。
  const clockText = clockOf(entry.time);
  const isTransfer = flow === 'transfer';
  // 还款语义：导入暂存行有 role='repayment'，本地保存的还款以分类「信用卡还款」为准；付款银行 = 转出账户。
  const isRepayment = isTransfer && (entry.role === 'repayment' || entry.statementLine?.role === 'repayment' || entry.businessType === 'repayment');
  const account = state.accounts.find(a => a.id === entry.accountId);
  const cardMask = account?.cardNumber ? ` ••${L.maskedCardNumber(account.cardNumber).slice(-4)}` : '';
  const imported = entry.source && entry.source !== '手动';
  const targetName = entry.targetAccount || '';
  const targetAmountText = money(entry.targetAmount ?? Math.abs(entry.amount), entry.targetCurrency || entry.currency);
  // 返回按钮文案随真实来处视图（与 detailBack 的回落口径一致：未知来处显示 Activity）。
  const BACK_LABELS = { home: t('home.title'), wallet: t('wallet.title'), overview: t('nav.overview'), insights: t('nav.insights'), review: t('home.needsyou'), transactions: t('mm.tabs.activity') };
  const backLabel = BACK_LABELS[detailReturnView] || t('mm.tabs.activity');
  // 原版头右列是汇率注（JPY 8,400 at 20.70 to the yuan）；本地不存汇率，用真实来源/原因替代，缺失时「—」。
  const sourceReason = [entry.source, entry.reason].filter(Boolean).join(' · ') || '—';
  const rows = [];
  rows.push(detailRow(t('entry.categorylabel'), `${esc(label)}${hint ? `<span class="small hz-muted" style="display:block">${esc(hint)}</span>` : ''}`,
    { first: true, right: !entry.confirmed ? `<span class="hz-status hz-status--pending"><span class="hz-i hz-i--circle-help" aria-hidden="true"></span>${t('status.pending')}</span>` : '' }));
  rows.push(detailRow(T().lang()==='en'?'Paid with':'支付账户', `${esc(entry.account)}${esc(cardMask)}`, {
    right: isRepayment
      ? `<span class="hz-status hz-status--ok"><span class="hz-i hz-i--link" aria-hidden="true"></span>${esc(t('detail.repayment', {account: entry.account}))}</span>`
      : imported ? `<span class="hz-status hz-status--ok"><span class="hz-i hz-i--link" aria-hidden="true"></span>${T().lang()==='en'?'From your bank':'来自账单导入'}</span>`
      : `<span class="small hz-muted">${t('detail.manual')}</span>`,
  }));
  if (isTransfer) {
    // 转账双方（Paid with=转出账户 → To 转入账户 + Amount in 转入金额）；无 target 数据时按规则「—」+title，不硬编码。
    if (targetName) {
      rows.push(detailRow(t('detail.to'), esc(targetName), { right: `<span class="figure" title="${esc(t('detail.amountin.of', {currency: entry.targetCurrency || entry.currency}))}">${esc(targetAmountText)}</span>` }));
      rows.push(detailRow(t('detail.amountin'), esc(targetAmountText)));
    } else {
      rows.push(detailRow(t('detail.to'), '—', { title: t('detail.to.missing') }));
      rows.push(detailRow(t('detail.amountin'), '—', { title: t('detail.amountin.missing') }));
    }
  }
  rows.push(detailRow(T().lang()==='en'?'Shop':'商户', esc(entry.merchant), { right: `<span class="small hz-muted">${imported ? t('mm.entry.source.imported') : t('detail.shop.manual')}</span>` }));
  rows.push(detailRow(t('detail.note'), entry.note ? esc(entry.note) : '—', { title: entry.note ? '' : t('detail.note.empty') }));
  rows.push(detailRow(t('detail.tags'), entry.tags?.length ? entry.tags.map(tag => `<span class="hz-chip" style="min-height:32px">${esc(tag)}</span>`).join(' ') : '—', { title: entry.tags?.length ? '' : t('common.untagged') }));
  rows.push(detailRow(T().lang()==='en'?'Source':'来源', entry.source ? esc(entry.source) : '—', { right: `<span class="small hz-muted">${entry.reason ? esc(entry.reason) : '—'}</span>`, title: entry.source ? '' : (T().lang()==='en'?'Source not recorded':'来源未记录') }));
  body.innerHTML = `
    <button class="hz-back" type="button" data-detail-back="1"><span class="hz-i hz-i--arrow-left" aria-hidden="true"></span>${esc(backLabel)}</button>
    <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap">
      <span class="hz-cat hz-cat--lg ${categoryClass(entry)}">${icon}</span>
      <div style="flex:1;min-width:220px;display:flex;flex-direction:column;gap:4px">
        <h1 class="headline">${esc(entry.merchant)}</h1>
        <span class="hz-muted" title="${esc(t('detail.when.title'))}">${esc(clockText ? t('detail.when', {date: cofferDate(entry, settings), time: clockText, account: entry.account}) : `${cofferDate(entry, settings)}, ${entry.account}`)}</span>
      </div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">
        <span class="hz-amount" style="font-family:var(--font-display);font-size:44px;line-height:48px;font-weight:400">${esc(amount)}</span>
        <span class="small hz-muted">${esc(sourceReason)}</span>
      </div>
    </div>
    ${reviewPanel(entry, flow, store)}
    <div class="hz-pair">
      <div style="display:flex;flex-direction:column;gap:16px">
        <section class="hz-list" aria-label="${T().lang()==='en'?'Details':'详情'}">${rows.join('')}</section>
        <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="detailSplitH">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap"><h2 class="heading" id="detailSplitH">${t('detail.split')}</h2><button class="hz-textbtn" type="button" disabled title="${esc(t('detail.yourshare.notconnected', {reason: DETAIL_NOT_CONNECTED()}))}">${T().lang()==='en'?'Change the split':'调整拆分'}</button></div>
          <div class="hz-split"><div class="small hz-muted" style="padding:12px 0" title="${esc(t('detail.split.notconnected', {reason: DETAIL_NOT_CONNECTED()}))}">—</div></div>
          <div class="hz-split__total"><span>${t('detail.yourshare')}</span><span title="${esc(t('detail.yourshare.notconnected', {reason: DETAIL_NOT_CONNECTED()}))}">—</span></div>
        </section>
        <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="detailReceiptH">
          <h2 class="heading" id="detailReceiptH">${T().lang()==='en'?'Receipt':'票据'}</h2>
          <div style="display:grid;grid-template-columns:120px minmax(0,1fr);gap:16px;align-items:start">
            <div style="aspect-ratio:3/4;border-radius:var(--radius-md);background:repeating-linear-gradient(180deg,var(--surface) 0 14px,var(--surface-sunken) 14px 16px);border:1px solid var(--line);display:grid;place-items:center"><span class="hz-i hz-i--receipt-text hz-i--xl" aria-hidden="true" style="color:var(--ink-muted)"></span></div>
            <div style="display:flex;flex-direction:column;gap:8px">
              <span class="label" title="${esc(t('detail.receipt.store', {reason: DETAIL_NOT_CONNECTED()}))}">—</span>
              <span class="small hz-muted" title="${esc(t('detail.receipt.confidence', {reason: DETAIL_NOT_CONNECTED()}))}">${t('detail.receipt.ocr')}</span>
              <span class="hz-conf" title="${esc(t('detail.receipt.confidence', {reason: DETAIL_NOT_CONNECTED()}))}"><span class="hz-conf__bars"><i></i><i></i><i></i></span>—</span>
            </div>
          </div>
        </section>
      </div>
      <div style="display:flex;flex-direction:column;gap:16px">
        <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="detailSeeH">
          <h2 class="heading" id="detailSeeH">${T().lang()==='en'?'Who can see this':'谁可以看到'}</h2>
          <span class="hz-scope hz-scope--shared" style="align-self:flex-start" title="${esc(t('detail.notconnected.groupshare', {reason: DETAIL_NOT_CONNECTED()}))}">—</span>
          <p class="small hz-muted">${t('detail.privacy')}</p>
          <label class="hz-switchrow" style="min-height:44px" title="${esc(t('detail.sharereceipt.notconnected', {reason: DETAIL_NOT_CONNECTED()}))}"><span class="small" style="color:var(--ink)">${T().lang()==='en'?'Share the receipt photo too':'同时共享票据照片'}</span><input class="hz-switch" type="checkbox" disabled title="${esc(t('detail.notconnected.groupshare', {reason: DETAIL_NOT_CONNECTED()}))}"></label>
        </section>
        <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="detailHistH">
          <h2 class="heading" id="detailHistH">${T().lang()==='en'?'History':'操作历史'}</h2>
          <div class="hz-timeline">
            <div class="hz-timeline__item"><span class="hz-timeline__dot"><span class="hz-i hz-i--eye" aria-hidden="true"></span></span><span><span class="label" style="display:block" title="${esc(t('detail.notconnected.audit', {reason: DETAIL_NOT_CONNECTED()}))}">—</span><span class="small hz-muted" title="${esc(t('detail.notconnected.audit', {reason: DETAIL_NOT_CONNECTED()}))}">${t('detail.history.empty')}</span></span></div>
          </div>
        </section>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="hz-btn" type="button" data-detail-edit="${esc(entry.id)}"><span class="hz-i hz-i--pencil" aria-hidden="true"></span>${t('common.edit')}</button>
          <button class="hz-btn hz-btn--secondary" type="button" disabled title="${esc(t('detail.hide.disabled'))}"><span class="hz-i hz-i--eye-off" aria-hidden="true"></span>${t('detail.hide')}</button>
          <button class="hz-btn hz-btn--danger" type="button" disabled title="${esc(t('detail.delete.disabled'))}"><span class="hz-i hz-i--trash-2" aria-hidden="true"></span>${t('common.delete')}</button>
        </div>
      </div>
    </div>`;
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  const local = {}; // detailEntryId/detailReturnView 是路由参数 → store.runtime（非页面局部）
  let disposed = false;
  let renderVersion = 0;
  const cleanups = [];

  let activeReview = null;
  function resetPreview() {
    if (!activeReview) return;
    activeReview = null;
    bridge().closeReviewBatchPreview?.();
  }

  async function confirmReview(form) {
    if (disposed || activeReview || !form.isConnected) return;
    const b = bridge();
    const id = form.dataset.detailForm;
    const error = form.querySelector('[role="alert"]');
    const button = form.querySelector('[data-detail-confirm]');
    const controls = form.querySelectorAll('input,select,button');
    const keywordInput = form.querySelector('[data-review-keyword]');
    const showError = message => {
      error.textContent = message;
      error.hidden = !message;
      error.classList.toggle('qz-hidden', !message);
    };
    showError('');
    const useKeyword = form.querySelector('[data-review-rule]').value === 'keyword';
    // The review action validates the keyword against the full record before any write.
    activeReview = form;
    for (const input of controls) input.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = t('review.confirm.syncing');
    const settle = () => {
      if (activeReview !== form) return;
      activeReview = null;
      for (const input of controls) input.disabled = false;
      button.removeAttribute('aria-busy');
      button.textContent = t('tx.batch.confirm');
    };
    try {
      if (b.previewReviewBatch({ id, detailForm: form, settlePreview: settle })) return;
      const result = await b.confirmReviewed(id, form);
      if (!result?.ok) showError(result?.error?.message || t('review.batchpreview.failed'));
    } catch (error) {
      showError(error?.message || t('review.batchpreview.failed'));
    }
    settle();
    if (useKeyword && !error.hidden && form.isConnected) keywordInput.focus();
  }

  function mount(root) {
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#detailBody') : null);
    if (!pageRoot) return [];
    const onSubmit = event => {
      if (!event.target.matches('form[data-detail-form]')) return;
      event.preventDefault();
      confirmReview(event.target);
    };
    const onChange = event => {
      const form = event.target.closest('[data-detail-form]');
      if (!form) return;
      const error = form.querySelector('[role="alert"]');
      error.textContent = '';
      error.hidden = true;
      error.classList.add('qz-hidden');
      if (!event.target.matches('[data-review-rule]')) return;
      bridge().updateReviewFields(event, form);
      if (event.target.value === 'keyword') {
        const input = form.querySelector('[data-review-keyword]');
        input.focus({ preventScroll: true });
        if (host().matchMedia?.('(max-width: 1023px)').matches) input.scrollIntoView({ block: 'center' });
      }
    };
    const onClick = event => {
      if (disposed) return;
      const button = event.target.closest ? event.target.closest('button') : null;
      if (!button) return;
      const b = bridge();
      if (button.dataset.detailReview) {
        if (!activeReview) openReview(button, $('#detailReviewForm', pageRoot));
        return;
      }
      if (button.dataset.detailEdit) { if (b.openCofferEntry) b.openCofferEntry(button.dataset.detailEdit); return; }
      if ('detailBack' in button.dataset) { detailBack(context); return; }
    };
    pageRoot.addEventListener('click', onClick);
    pageRoot.addEventListener('change', onChange);
    pageRoot.addEventListener('submit', onSubmit);
    const cleanup = () => {
      pageRoot.removeEventListener('click', onClick);
      pageRoot.removeEventListener('change', onChange);
      pageRoot.removeEventListener('submit', onSubmit);
      $('#detailReviewForm', pageRoot)?.replaceChildren();
    };
    cleanups.push(cleanup);
    return [cleanup];
  }

  function render(params) {
    const version = ++renderVersion;
    if (disposed || version !== renderVersion) return;
    if (activeReview && params?.id && params.id !== activeReview.dataset.detailForm) resetPreview();
    renderDetail(params || {}, context);
  }

  function unmount() {
    disposed = true;
    resetPreview();
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() { return false; }

  return { id: 'detail', mount, render, unmount, hasDraft, local, openCofferDetail: id => openCofferDetail(id, context), detailBack: () => detailBack(context), renderDetail: params => renderDetail(params || {}, context) };
}
