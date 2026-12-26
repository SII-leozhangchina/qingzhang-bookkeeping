// =========================================================
// pages/review/index.js — 待核对页（hz-ui-app.js renderReview :2121-2175 迁入）
//
// 迁移范围（本文件）：
//  - 收件箱来源筛选与账户范围均由当前路由参数决定。
//  - reviewBound 守卫（:112 → 页面实例字段）：body change 委托只绑一次。
//  - confirmReviewedCategory（:2177-2201）是业务动作（分类级联重分类），
//    迁 actions 面：闭包仍持权威实现（saveAndRender 闭环依赖闭包 state）；
//    本页 data-confirm / data-edit-edit 分支经桥转发（b.confirmReviewed /
//    b.openCofferEntry），桥缺席时 no-op 记入 remaining。动作本体不重写。
//  - data-review-rule → keyword 字段显隐联动（原 renderReview :2162-2174
//    reviewBound 绑定）迁页面 mount 根委托。
//
// 确认提交（本轮返修）：点击即锁定触发按钮（disabled / aria-busy / 同步中），
// 等桥返回的 Promise settle（不设强制超时；旧同步路径按权威 txn.confirmed 判定）。
// 在途期间保留原 DOM、不重建卡片（失败自然保留分类/规则/关键词与用户选择），
// 仅成交后让连接中的原卡淡出 220ms 再按权威数据重画。核对范围由当前路由与
// getSyncFlags().currentUserId 组成；切范围/卸载丢弃过期回调。每张卡各自独立，
// 不加全站锁，也不影响其它卡继续操作。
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
const $ = (selector, scope) => (scope || (typeof document !== 'undefined' ? document : null))?.querySelector(selector);
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
const MINUS = '\u2212'; // 真减号
function money(n, c = 'CNY') { return host().QingZhangCofferLocal.money(n, c); }
function hook() { return host().QingZhangHzUI || null; }
function contextState() {
  const h = hook();
  return (h && typeof h.getState === 'function' ? h.getState() : { transactions: [], accounts: [], categories: [] }) || { transactions: [], accounts: [], categories: [] };
}
function bridge() { return host().QingZhangHzAppPages || {}; }
function setHidden(el, hidden) {
  if (!el) return;
  el.hidden = Boolean(hidden);
  el.classList.toggle('qz-hidden', Boolean(hidden));
}
function supportsServerFeatures() {
  const holder = host().QingZhangHzAppRouter;
  const flags = holder?.store?.getSyncFlags();
  return Boolean(flags?.localDevMode || flags?.syncMode === 'cloud');
}

// 分类视觉与选项（hz-ui-app.js :40-79 / :475-486 同款）。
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
// 单层分类选项：扁平列表按资金方向分组（optgroup 标签 = 支出/收入方向名，
// 不再是旧父级）。退款是普通 income 单层分类：待核对退款可原样确认/改选。
function option(value, label, chosen) { return `<option value="${esc(value)}"${value===chosen?' selected':''}>${esc(label)}</option>`; }
function categoriesFor(flow, includeHidden = false) {
  const b = bridge();
  return (b && typeof b.categoriesFor === 'function') ? b.categoriesFor(flow, includeHidden) : [];
}
function categoryOptions(flow, current='', valuesAsKeys=false) {
  const L = host().QingZhangLedger;
  const names = L.flowNames || {};
  const groups = new Map();
  for (const c of categoriesFor(flow)) {
    if (!groups.has(c.flow)) groups.set(c.flow, []);
    groups.get(c.flow).push(c);
  }
  let html = [...groups].map(([direction, cs]) => `<optgroup label="${esc(names[direction]||direction)}">${cs.map(c => option(valuesAsKeys?L.keyOf(c):c.label, c.label, current)).join('')}</optgroup>`).join('');
  if (current && !categoriesFor(flow).some(c => (valuesAsKeys?L.keyOf(c):c.label)===current)) html += option(current, current+'（已有分类）', current);
  return html;
}

// =========================================================
// 3. 待核对分类
// =========================================================
// 普通核对页保留历史记录。来自收件箱的路由只列入箱待办。
function reviewScopedAccount(state, accountId) {
  return accountId ? (state.accounts || []).find(a => a.id === accountId) || null : null;
}
function reviewAccountLabel(account) {
  const L = host().QingZhangLedger;
  const masked = L.maskedCardNumber(account.cardNumber || '');
  return `${account.name} (${account.currency||'CNY'})${masked?` · ${masked}`:''}`;
}
function reviewScopeNavigate(accountId) {
  const params = accountId ? { accountId } : {};
  const holder = host().QingZhangHzAppRouter;
  if (holder && holder.router && typeof holder.router.navigate === 'function') { holder.router.navigate({ view: 'review', params }); return true; }
  const h = hook();
  if (h && h.switchView) { h.switchView('review'); return true; }
  return false;
}

// ---------- 确认提交（状态只在页面实例内，不设全站锁） ----------
const CONFIRM_FADE_MS = 220; // 与 coffer-app.css .qz-card--leaving 过渡一致

function cssEscape(value) {
  try {
    return typeof CSS !== 'undefined' && CSS && typeof CSS.escape === 'function' ? CSS.escape(String(value)) : String(value).replace(/["\\]/g, '\\$&');
  } catch {
    return String(value);
  }
}
function busyLabel() {
  try {
    const label = t('review.confirm.syncing');
    if (label && label !== 'review.confirm.syncing') return label;
  } catch { /* i18n 缺席时用中文兜底 */ }
  return '同步中…';
}
function reduceMotion() {
  try {
    if (typeof window !== 'undefined' && window && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
  } catch { /* 取不到媒体查询时按正常动画处理 */ }
  const doc = typeof document !== 'undefined' ? document : null;
  return Boolean(doc && doc.documentElement && doc.documentElement.classList && doc.documentElement.classList.contains('qz-reduce-motion'));
}
// 真实登录身份（切换用户后丢弃过期回调）；宿主未装配时为空串。
function currentUserId() {
  const flags = host().QingZhangHzAppRouter?.store?.getSyncFlags?.();
  return flags?.currentUserId || '';
}
// 核对范围 = 当前路由过滤（收件箱/账户）+ 当前身份。账本内容不参与。
function scopeKey(params, userId = currentUserId()) {
  const p = params || {};
  return `${p.inbox === '1' ? 'inbox' : 'queue'}|${p.accountId || ''}|${userId || ''}`;
}
function setAttr(el, name, value) {
  if (el && typeof el.setAttribute === 'function') el.setAttribute(name, value);
}
function removeAttr(el, name) {
  if (el && typeof el.removeAttribute === 'function') el.removeAttribute(name);
}
function isOkResult(value) {
  return Boolean(value === true || (value && typeof value === 'object' && value.ok === true));
}
function isFailedResult(value) {
  return value === false || Boolean(value && typeof value === 'object' && value.ok === false);
}
function cardOf(button) {
  return button && button.closest ? (button.closest('article.hz-card') || button.closest('article')) : null;
}
function findConfirmButton(id) {
  const doc = typeof document !== 'undefined' ? document : null;
  return doc ? doc.querySelector(`[data-confirm="${cssEscape(id)}"]`) : null;
}
function cardForId(id) {
  return cardOf(findConfirmButton(id));
}
// 优先取当前 DOM 里的这张卡（重建后 entry.button 已同步；仍以 DOM 为准）。
function liveCard(entry) {
  return (entry.button && entry.button.isConnected !== false ? cardOf(entry.button) : null) || cardForId(entry.id) || entry.card || null;
}
function fieldIn(card, selector) {
  return card && card.querySelector ? card.querySelector(selector) : null;
}
// 失败草稿只在「其它卡成交导致重画」后回填；单纯失败不重建卡片，选择天然保留。
function captureDraft(card, id) {
  const e = cssEscape(id);
  const category = fieldIn(card, `[data-review-category="${e}"]`);
  const rule = fieldIn(card, `[data-review-rule="${e}"]`);
  const keyword = fieldIn(card, `[data-review-keyword="${e}"]`);
  return {
    category: category ? category.value : undefined,
    rule: rule ? rule.value : undefined,
    keyword: keyword ? keyword.value : undefined,
    hasCategory: Boolean(category),
    hasRule: Boolean(rule),
    hasKeyword: Boolean(keyword),
  };
}
function applyDraft(card, id, draft) {
  if (!card || !draft) return;
  const e = cssEscape(id);
  if (draft.hasCategory && draft.category !== undefined) {
    const category = fieldIn(card, `[data-review-category="${e}"]`);
    if (category) category.value = draft.category;
  }
  if (draft.hasRule && draft.rule !== undefined) {
    const rule = fieldIn(card, `[data-review-rule="${e}"]`);
    if (rule) {
      rule.value = draft.rule;
      const field = fieldIn(card, `[data-review-keyword-field="${e}"]`);
      const input = field ? field.querySelector('input') : null;
      if (field) setHidden(field, rule.value !== 'keyword');
      if (input) input.required = rule.value === 'keyword';
    }
  }
  if (draft.hasKeyword && draft.keyword !== undefined) {
    const keyword = fieldIn(card, `[data-review-keyword="${e}"]`);
    if (keyword) keyword.value = draft.keyword;
  }
}
function markBusy(entry) {
  const button = entry.button;
  if (!button) return;
  if (!entry.labelHtml) entry.labelHtml = button.innerHTML || '';
  button.disabled = true;
  setAttr(button, 'aria-busy', 'true');
  setAttr(button, 'data-qz-confirm-pending', '1');
  if (button.classList) button.classList.add('qz-confirm-busy');
  const card = entry.card || cardOf(button);
  if (card && card.classList) card.classList.add('qz-card--syncing');
  button.innerHTML = `<span class="qz-confirm-spinner" aria-hidden="true"></span>${esc(busyLabel())}`;
}
function restoreButton(entry) {
  if (entry.card && entry.card.classList) entry.card.classList.remove('qz-card--syncing');
  const button = entry.button && entry.button.isConnected !== false ? entry.button : findConfirmButton(entry.id);
  if (!button) return;
  const liveCardEl = cardOf(button);
  if (liveCardEl && liveCardEl.classList) liveCardEl.classList.remove('qz-card--syncing');
  button.disabled = false;
  removeAttr(button, 'aria-busy');
  removeAttr(button, 'data-qz-confirm-pending');
  if (button.classList) button.classList.remove('qz-confirm-busy');
  if (entry.labelHtml) button.innerHTML = entry.labelHtml;
}

// 详情和待核对页共用同一套控件。两页可能同时保留在 DOM 中，查询限定在当前表单内。
export function reviewFields(txn) {
  const L = host().QingZhangLedger;
  const canLearn = ['expense','income'].includes(L.flowOf(txn));
  const merchant = String(txn.merchant || '').trim();
  const canRemember = merchant && merchant !== '未命名交易';
  return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px;align-items:end">
        <label class="qz-field" style="min-width:0"><span class="qz-label">${t('entry.categorylabel')}</span><select class="hz-select" style="width:100%;min-width:0" data-review-category="${esc(txn.id)}" aria-label="${esc(t('review.choosecat', {merchant: txn.merchant}))}">${categoryOptions(L.flowOf(txn), txn.category)}</select></label>
        ${canLearn ? `<label class="qz-field" style="min-width:0"><span class="qz-label">${t('review.future')}</span><select class="hz-select" style="width:100%;min-width:0" data-review-rule="${esc(txn.id)}" aria-label="${esc(t('review.setrule', {merchant: txn.merchant}))}"><option value="none">${t('review.future.once')}</option>${canRemember ? option('merchant', t('review.future.merchant'), '') : ''}<option value="keyword">${t('review.future.keyword')}</option></select></label>
        <label class="qz-field qz-hidden" style="min-width:0" hidden data-review-keyword-field="${esc(txn.id)}"><span class="qz-label">${t('review.future.keyword')}</span><input class="hz-input" type="text" autocomplete="off" data-review-keyword="${esc(txn.id)}" maxlength="100" placeholder="${esc(t('review.keyword.placeholder'))}"></label>` : ''}
      </div>`;
}

export function updateReviewFields(event, pageRoot) {
  const select = event.target.closest ? event.target.closest('[data-review-rule]') : null;
  if (!select) return;
  const field = pageRoot.querySelector(`[data-review-keyword-field="${cssEscape(select.dataset.reviewRule)}"]`);
  if (field) {
    setHidden(field, select.value !== 'keyword');
    const input = field.querySelector('input');
    if (input) input.required = select.value === 'keyword';
  }
}

function renderReview(params = {}, mirror) {
  const L = host().QingZhangLedger;
  const state = contextState();
  const rows = L.sort(state.transactions.filter(params.inbox === '1' ? L.isInboxPending : t => !t.confirmed));
  // 未知账户提示后回落到当前队列。
  const accountId = params.accountId || '';
  const account = reviewScopedAccount(state, accountId);
  const scoped = account ? rows.filter(txn => L.accountMatch(txn, account)) : rows;
  // 账户范围镜像（每次从路由参数重算，不粘滞），供页面实例 local 使用。
  if (mirror) { mirror.accountScope = accountId; mirror.accountMissing = Boolean(accountId) && !account; }
  const body = $('#reviewBody');
  if (!body) return;
  const missingNotice = accountId && !account ? `<div class="hz-pop-in" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;border:1px solid var(--line);border-radius:var(--radius-md)" role="status"><span class="small">${esc(t('review.scope.missing'))}</span><button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" id="reviewScopeDismiss" aria-label="${esc(t('common.close'))}"><span class="hz-i hz-i--x hz-i--sm" aria-hidden="true"></span></button></div>` : '';
  const scopeChip = account ? `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;border:1px solid var(--line);border-radius:var(--radius-md)" role="status" aria-live="polite"><span class="hz-chip is-active" style="cursor:default">${esc(t('review.scope.label', {account: reviewAccountLabel(account), n: scoped.length}))}</span><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="reviewScopeClear"><span class="hz-i hz-i--x hz-i--sm" aria-hidden="true"></span>${esc(t('review.scope.clear'))}</button></div>` : '';
  const countLine = scoped.length ? `<p class="small hz-muted" id="reviewScopedCount" style="margin:0">${esc(t('review.pendingcount', {n: scoped.length}))}</p>` : '';
  if (!scoped.length) {
    body.innerHTML = `${missingNotice}${scopeChip}<div class="hz-empty"><span class="hz-i hz-i--circle-check hz-i--xl" aria-hidden="true" style="color:var(--inflow)"></span><span class="hz-empty__title">${t('review.done')}</span><span class="hz-empty__text">${t('review.done.note')}</span></div>`;
    return;
  }
  body.innerHTML = missingNotice + scopeChip + countLine + scoped.map(txn => {
    const confidence = Math.round((txn.confidence||0)*100);
    const confCls = confidence >= 90 ? 'hz-conf--high' : confidence >= 60 ? 'hz-conf--mid' : 'hz-conf--low';
    const confWord = confidence >= 90 ? t('review.confidence.high') : confidence >= 60 ? t('review.confidence.mid') : t('review.confidence.low');
    const rawRows = txn.raw ? Object.entries(txn.raw).slice(0, 8).map(([k, v]) => `<div style="display:grid;grid-template-columns:minmax(90px,auto) 1fr;gap:12px;padding:4px 0"><span class="small hz-muted">${esc(k)}</span><span class="small" style="word-break:break-all">${esc(v)}</span></div>`).join('') : '';
    return `<article class="hz-card" style="display:flex;flex-direction:column;gap:14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div style="display:flex;gap:14px;align-items:center;min-width:0">
          <span class="hz-cat ${categoryClass(txn)}">${categoryIconSpan(txn.category, L.flowOf(txn), categoryIconValue(state, txn.category, L.flowOf(txn)), categoryIcon(txn.category, L.flowOf(txn)))}</span>
          <div style="display:flex;flex-direction:column;gap:2px;min-width:0">
            <strong style="font:600 17px/24px var(--font-sans)">${esc(txn.merchant)}</strong>
            <span class="small hz-muted">${esc(txn.date)} · ${esc(txn.account)} · ${esc(txn.currency)}</span>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px">
          <span class="hz-amount">${L.flowOf(txn)==='income'?'+':MINUS}${money(Math.abs(txn.amount), txn.currency)}</span>
          <span class="hz-conf ${confCls}"><span class="hz-conf__bars"><i></i><i></i><i></i></span>${confWord} · ${confidence}%</span>
        </div>
      </div>
      <p class="small" style="color:var(--ink);margin:0">${T().lang()==='en'?'Why: ':''}${esc(txn.reason||t('review.checkimport'))}</p>
      ${rawRows ? `<details><summary class="hz-textbtn" style="font-weight:600">${t('review.raw')}</summary><div style="padding:8px 0 0">${rawRows}</div></details>` : ''}
      ${reviewFields(txn)}
      <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end">
        <button class="hz-btn hz-btn--ghost" type="button" data-edit-edit="${esc(txn.id)}"><span class="hz-i hz-i--pencil" aria-hidden="true"></span>${t('review.editdetail')}</button>
        <button class="hz-btn hz-btn--primary" type="button" data-confirm="${esc(txn.id)}"><span class="hz-i hz-i--check" aria-hidden="true"></span>${t('tx.batch.confirm')}</button>
      </div>
    </article>`;
  }).join('');
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  const local = { reviewBound: false, accountScope: '', accountMissing: false }; // :112 守卫迁页面实例字段；accountScope 为路由参数镜像
  const store = context && context.store;
  let disposed = false;
  let lastParams = {};
  let lastScopeKey = ''; // 上次 render 时的完整 scope（路由过滤 + 当时身份）；身份切换即视为换范围
  let deferred = false; // 在途保存期间有权威重画到达（先压住，等 settle 后补画）
  const pending = new Map(); // txnId → entry；只属于本页面实例
  const drafts = new Map(); // 失败/在途卡的选择；下次重画后回填
  const cleanups = [];

  function scopeOf(params) { return scopeKey(params); }

  // 旧同步通道无返回值：以权威 txn.confirmed 判定是否真的成交（仅此路径读状态）。
  function txnConfirmed(id) {
    let state = null;
    try {
      if (store && typeof store.getState === 'function') state = store.getState();
      else if (hook() && typeof hook().getState === 'function') state = hook().getState();
    } catch { state = null; }
    const txn = state && Array.isArray(state.transactions) ? state.transactions.find(item => item.id === id) : null;
    return Boolean(txn && txn.confirmed);
  }

  function cancelPending() {
    for (const entry of pending.values()) {
      entry.cancelled = true;
      if (entry.fadeTimer) clearTimeout(entry.fadeTimer);
    }
    pending.clear();
    // 批量预览打开期间切范围/卸载：关闭预览且零写入（桥缺席时 no-op）。
    const b = bridge();
    if (typeof b.closeReviewBatchPreview === 'function') { try { b.closeReviewBatchPreview(); } catch { /* 关闭失败不阻断 */ } }
  }

  function applyRender() {
    if (disposed) return;
    deferred = false;
    const scope = lastScopeKey;
    // 重建前保存仍在途卡片的选择：重画后按钮继续锁定且用户已选分类/规则/关键词不丢。
    for (const entry of pending.values()) {
      if (entry.cancelled || entry.fading || entry.scope !== scope) continue;
      const draft = captureDraft(liveCard(entry), entry.id);
      if (draft.hasCategory || draft.hasRule || draft.hasKeyword) drafts.set(entry.id, draft);
    }
    const toRestore = new Map(drafts);
    drafts.clear();
    renderReview(lastParams, local);
    for (const [id, draft] of toRestore) {
      const card = cardForId(id);
      if (card) applyDraft(card, id, draft);
    }
    for (const entry of pending.values()) {
      if (entry.cancelled || entry.fading || entry.scope !== scope) continue;
      const button = findConfirmButton(entry.id);
      if (!button) continue;
      entry.button = button;
      entry.card = cardOf(button);
      markBusy(entry); // 重画后同一按钮仍不可再提交
    }
  }

  // 最近一次点击是否还属于当前范围：回调落下时据此丢弃过期结果。
  function currentScope() { return lastScopeKey; }

  function settle(entry, ok) {
    if (disposed || entry.cancelled || entry.settled) return;
    // 过期回调（换身份/换范围后 pending 已清理或已被同 ID 新记录取代）不碰新用户 DOM 与 pending。
    if (pending.get(entry.id) !== entry || entry.scope !== currentScope()) return;
    entry.settled = true;
    if (!ok) {
      pending.delete(entry.id);
      restoreButton(entry); // 不重建卡片：原 DOM（分类/规则/关键词）自然保留
      if (deferred) {
        // 保存期间确有被推迟的权威重画：记下当前选择再补画（失败卡不被覆盖）。
        const draft = captureDraft(entry.card || cardForId(entry.id), entry.id);
        if (draft.hasCategory || draft.hasRule || draft.hasKeyword) drafts.set(entry.id, draft);
        let others = false;
        for (const other of pending.values()) {
          if (other.scope === entry.scope) { others = true; break; }
        }
        if (!others) applyRender(); // 还有同范围在途：等最后一条结束后再恢复权威计数/空态
      }
      return;
    }
    // 成交：只淡出仍连接的原卡，再按权威数据重画（最后一条 → 空态/计数随之更新）。
    entry.fading = true;
    const repaint = () => {
      entry.fadeTimer = 0;
      if (disposed || pending.get(entry.id) !== entry || entry.scope !== currentScope()) return; // 切身份即清理，不挂回
      pending.delete(entry.id);
      const gone = entry.card || cardForId(entry.id);
      if (gone && gone.parentNode) gone.parentNode.removeChild(gone); // 移除这张已连接的原 card
      for (const other of pending.values()) {
        if (other.scope === entry.scope) { deferred = true; return; } // 同范围仍有 pending：保留其它卡 DOM
      }
      applyRender();
    };
    const card = entry.card || cardForId(entry.id);
    if (!card || reduceMotion()) {
      if (card && card.parentNode) card.parentNode.removeChild(card);
      repaint();
      return;
    }
    if (card.classList) card.classList.add('qz-card--leaving');
    setAttr(card, 'aria-hidden', 'true');
    if (entry.button) entry.button.disabled = true;
    entry.fadeTimer = setTimeout(repaint, CONFIRM_FADE_MS);
  }

  function beginConfirm(button, id) {
    if (disposed || !button || pending.has(id)) return; // 同一按钮在途：拒绝重复提交
    const b = bridge();
    const confirmReviewed = b.confirmReviewed;
    if (typeof confirmReviewed !== 'function') return; // 桥缺席：保持原 no-op
    const entry = { id, scope: currentScope(), button, card: cardOf(button), labelHtml: '', fading: false, cancelled: false, settled: false, fadeTimer: 0 };
    pending.set(id, entry);
    markBusy(entry); // 立即 disabled + aria-busy + 同步中；其它卡不受影响
    // 批量分类预览（rule=merchant/keyword 且有额外匹配时桥弹 editorModal 预览）：
    // 返回 true = 预览已打开，本按钮保持锁定，等预览结果经 settlePreview 交还
    //（一起确认/只确认本笔 → ok=true 淡出；取消/切范围/卸载 → ok=false 恢复按钮，
    // 卡上分类/规则/关键词草稿原样保留）。false/桥缺席 = 走原单笔路径，行为不变。
    if (typeof b.previewReviewBatch === 'function') {
      let previewing = false;
      try {
        previewing = b.previewReviewBatch({ id, settlePreview: ok => settle(entry, Boolean(ok)) }) === true;
      } catch { previewing = false; }
      if (previewing) return;
    }
    let result;
    try {
      result = confirmReviewed.call(b, id); // 原写入通道，签名不变
    } catch {
      settle(entry, false);
      return;
    }
    if (result && typeof result.then === 'function') {
      // 必须等 promise settle，不设强制超时（网络慢时仍保持锁定）。
      Promise.resolve(result).then(value => settle(entry, (value === undefined || value === null) ? txnConfirmed(id) : isOkResult(value)), () => settle(entry, false));
      return;
    }
    // 旧同步路径：false / {ok:false} / 抛错为失败；无返回值按权威 txn.confirmed 判定。
    const ok = isFailedResult(result) ? false : (result === undefined || result === null) ? txnConfirmed(id) : true;
    settle(entry, ok);
  }

  function render(params) {
    if (disposed) return;
    const p = params && typeof params === 'object' ? params : {};
    const next = { ...p, accountId: typeof p.accountId === 'string' ? p.accountId : '' };
    const nextScope = scopeOf(next);
    const scopeChanged = nextScope !== lastScopeKey; // 与上次 render 时的完整 scope 比较（含当时 userId）
    lastParams = next;
    lastScopeKey = nextScope;
    if (scopeChanged) {
      cancelPending(); // 旧范围的在途回调作废，不把旧卡挂回新页面
      drafts.clear();
    } else if (hasPending(nextScope)) {
      deferred = true; // 同一范围保存在途：先不覆盖原 DOM（保住锁定与用户选择）
      return;
    }
    applyRender();
  }

  function hasPending(scope) {
    for (const entry of pending.values()) if (!entry.cancelled && entry.scope === scope) return true;
    return false;
  }

  function mount(root) {
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#reviewBody') : null);
    if (!pageRoot) return [];
    // reviewBound 守卫语义（原 renderReview :2162-2174）：change 委托一次绑定。
    const onChange = event => {
      if (disposed) return;
      updateReviewFields(event, pageRoot);
    };
    // data-confirm（确认分类，闭包权威动作经桥）/ data-edit-edit（localdev 直达
    // openCofferEntry，否则 openEntry —— 原 handleAction :4528/:4532 分支）。
    const onClick = event => {
      if (disposed) return;
      const button = event.target.closest ? event.target.closest('button') : null;
      if (!button) return;
      const b = bridge();
      const d = button.dataset;
      // 清除账户筛选/关闭「账户不存在」提示：导航到无参 #/review（路由权威）。
      if (button.id === 'reviewScopeClear' || button.id === 'reviewScopeDismiss') {
        local.accountScope = '';
        local.accountMissing = false;
        if (!reviewScopeNavigate('')) renderReview({}, local);
        return;
      }
      if (d.editEdit) {
        if (supportsServerFeatures()) { if (b.openCofferEntry) b.openCofferEntry(d.editEdit); }
        else if (b.openEntry) b.openEntry(d.editEdit);
        return;
      }
      if (d.confirm) { beginConfirm(button, d.confirm); return; }
    };
    pageRoot.addEventListener('change', onChange);
    pageRoot.addEventListener('click', onClick);
    const cleanup = () => {
      pageRoot.removeEventListener('change', onChange);
      pageRoot.removeEventListener('click', onClick);
    };
    cleanups.push(cleanup);
    return [cleanup];
  }

  function unmount() {
    disposed = true;
    // 离开页面：丢弃所有在途回调与淡出计时器，禁止在别的页面挂回旧卡。
    cancelPending();
    drafts.clear();
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() { return false; }

  return { id: 'review', mount, render, unmount, hasDraft, local, renderReview: renderReview };
}