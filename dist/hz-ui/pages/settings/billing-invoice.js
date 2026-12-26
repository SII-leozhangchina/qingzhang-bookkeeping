// =========================================================
// pages/settings/billing-invoice.js — Settings 计费面板「发票信息」专用模块
//
// 真实数据契约（server/features/billing-invoice.mjs +
// server/services/billing-invoice.mjs，localdev 和 cloud 共用接口）：
//  - GET /api/billing/invoice-settings → { invoiceName, email, revision,
//    updatedAt, hasRecord }（无记录 → '' / '' / revision 0）。
//  - PUT /api/billing/invoice-settings { invoiceName, email, expectedRevision }
//    → 200 { invoiceName, email, revision, updatedAt }；过期 revision → 409。
//
// 发票名称和邮箱按认证账号保存。云端使用该账号的私有设置文档。
//
// 折叠交互：面板渲染时零请求（settings/billing 面板的「只读零请求」契约不受
// 影响）——用户点「填写/编辑发票信息」展开后才 GET 已保存值；保存走 PUT。
//
// 409 冲突 UX：双语提示 + 自动重读权威值（revision 刷新），用户输入保留在
// 输入框、可直接重试；绝不静默覆盖。失败：保留输入、明确错误、可重试。
//
// 结构：本模块由 billing.js 挂到自己的专属宿主节点（data-billing-invoice-host），
// 事件监听绑在本模块自己的容器上；render 可重复调用，dispose 失效在途请求。
// billing.js 只做挂载/卸载接线。双语：面板内 zh/en 字典（不改共享 i18n.js），
// 语言每次渲染现取 window.QingZhangI18n.lang()，缺席回落中文。用户可控文本
// 全部 esc() 转义。模块无顶层副作用，Node 可直接 import。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
// 与 server/services/groups.mjs / billing-invoice service 同款邮箱规则。
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- 模块私有双语文案（key 集合 zh/en 必须一致，回归钉死） ----------
const zh = {
  'inv.cloud.title': '发票信息',
  'inv.cloud.subtitle': '发票名称与收票邮箱保存在当前云端账号中。',
  'inv.cloud.collapsed': '已保存，展开可查看与编辑。',
  'inv.cloud.saved': '已保存到当前账号。',
  'inv.title': '发票信息（本机保存）',
  'inv.subtitle': '可编辑的个人发票名称与邮箱，仅保存在本机、按账号隔离；不会发送到任何云端或第三方。',
  'inv.localdev.only': '当前部署未启用发票资料服务。',
  'inv.fetch.unavailable': '网络功能未就绪，无法读取发票信息。',
  'inv.expand': '填写发票信息',
  'inv.expand.edit': '编辑发票信息',
  'inv.collapse': '收起',
  'inv.collapsed': '已在本机保存，展开后可查看与编辑。',
  'inv.loading': '正在读取发票信息…',
  'inv.load.error': '发票信息读取失败：{message}',
  'inv.retry': '重试',
  'inv.name.label': '发票名称',
  'inv.name.placeholder': '例如：张三（个人）',
  'inv.email.label': '收票邮箱（可选）',
  'inv.email.placeholder': 'name@example.com',
  'inv.save': '保存',
  'inv.saving': '保存中…',
  'inv.saved': '已保存到本机（按账号隔离）。',
  'inv.err.name': '请输入 1 至 80 个字符的发票名称。',
  'inv.err.email': '请输入有效的邮箱地址（或留空）。',
  'inv.err.save': '保存失败：{message}',
  'inv.conflict': '数据已被其他会话更新：已重新读取权威值，你的输入已保留，请重试。',
  'inv.savedat': '上次保存：{time}',
};
const en = {
  'inv.cloud.title': 'Invoice information',
  'inv.cloud.subtitle': 'Your invoice name and email are saved in your cloud account.',
  'inv.cloud.collapsed': 'Saved. Expand to view and edit.',
  'inv.cloud.saved': 'Saved to your account.',
  'inv.title': 'Invoice information (stored on this device)',
  'inv.subtitle': 'Editable personal invoice name and email, stored locally on this device and scoped to your account; never sent to any cloud or third party.',
  'inv.localdev.only': 'Invoice information is unavailable in this deployment.',
  'inv.fetch.unavailable': 'No network channel is wired up, so invoice information cannot be loaded.',
  'inv.expand': 'Fill in invoice information',
  'inv.expand.edit': 'Edit invoice information',
  'inv.collapse': 'Collapse',
  'inv.collapsed': 'Saved on this device — expand to view and edit.',
  'inv.loading': 'Loading invoice information…',
  'inv.load.error': 'Could not load invoice information: {message}',
  'inv.retry': 'Retry',
  'inv.name.label': 'Invoice name',
  'inv.name.placeholder': 'e.g. Zhang San (individual)',
  'inv.email.label': 'Email for invoices (optional)',
  'inv.email.placeholder': 'name@example.com',
  'inv.save': 'Save',
  'inv.saving': 'Saving…',
  'inv.saved': 'Saved locally (scoped to your account).',
  'inv.err.name': 'The invoice name must be 1–80 characters.',
  'inv.err.email': 'Enter a valid email address (or leave it empty).',
  'inv.err.save': 'Could not save: {message}',
  'inv.conflict': 'The data was updated by another session: authoritative values have been re-read and your input is kept — please retry.',
  'inv.savedat': 'Last saved: {time}',
};

function interpolate(text, params) {
  let out = String(text);
  if (params) for (const k of Object.keys(params)) out = out.split('{' + k + '}').join(String(params[k]));
  return out;
}

// ---------- createInvoiceSection ----------
// context 真实能力子集：{ store, authHeaders, isStale? }（settings/index.js
// panelContext 的真实字段）。请求走全局 fetch（与 settings profile 面板同款：
// 相对路径 + context.authHeaders()）。
export function createInvoiceSection(context) {
  const store = (context && context.store) || null;
  let container = null;
  let boundContainer = null;
  let disposed = false;
  let loadSeq = 0;      // 取数代数（展开时的一次 GET）
  let opSeq = 0;
  let saveOp = null;    // 在途保存 op id（按钮「保存中…」+ 禁用）
  const local = {
    expanded: false,    // 折叠态默认（面板零请求契约）
    loading: false,
    loadError: null,
    fetchUnavailable: false,
    revision: 0,        // 权威 revision（保存载荷 expectedRevision）
    savedAt: null,
    hasRecord: false,
    draft: { invoiceName: '', email: '' }, // 输入草稿（失败/冲突保留，可重试）
    notice: '', noticeError: '', conflict: false,
  };

  function text(key, params) {
    const I = host().QingZhangI18n;
    const lang = (I && typeof I.lang === 'function' && I.lang() === 'en') ? 'en' : 'zh';
    const dict = lang === 'en' ? en : zh;
    const flags = readFlags();
    const cloudKey = key.replace('inv.', 'inv.cloud.');
    if (!flags.localDevMode && flags.syncMode === 'cloud' && dict[cloudKey]) return interpolate(dict[cloudKey], params);
    return interpolate(dict[key] != null ? dict[key] : key, params);
  }
  function readFlags() {
    try { return (store && typeof store.getSyncFlags === 'function' && store.getSyncFlags()) || {}; }
    catch { return {}; }
  }
  function cloudUnavailable() {
    const flags = readFlags();
    return flags.localDevMode === false && flags.syncMode !== 'cloud';
  }
  function fetchAvailable() {
    return typeof globalThis.fetch === 'function';
  }
  const isStale = token => disposed || token !== loadSeq || (context && typeof context.isStale === 'function' && context.isStale());
  const errorMessage = error => String((error && error.message) || error || '');

  async function authHeadersSafe() {
    try { return (context && typeof context.authHeaders === 'function') ? (await context.authHeaders()) : {}; }
    catch { return {}; }
  }
  async function apiFetch(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(await authHeadersSafe()), ...(options.headers || {}) },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = Error(data.message || `请求失败（${response.status}）`);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  // ---------- 展开（首次展开才 GET；折叠态面板零请求） ----------
  async function expand() {
    if (local.expanded && !local.loadError) { local.expanded = false; paint(); return; } // 再点收起
    if (cloudUnavailable() || !fetchAvailable()) return;
    const token = ++loadSeq;
    local.expanded = true;
    local.loading = true;
    local.loadError = null;
    paint();
    let payload;
    try { payload = await apiFetch('/api/billing/invoice-settings'); }
    catch (error) {
      if (isStale(token)) return;
      local.loading = false;
      local.loadError = errorMessage(error);
      paint();
      return;
    }
    if (isStale(token)) return;
    local.loading = false;
    local.revision = Number((payload || {}).revision) || 0;
    local.savedAt = (payload || {}).updatedAt || null;
    local.hasRecord = Boolean((payload || {}).hasRecord);
    // 权威值入草稿（输入框为空时才填充，避免覆盖用户正在输入的内容；无输入
    // 历史时直接回填权威值）。
    if (!local.touched) local.draft = { invoiceName: (payload || {}).invoiceName || '', email: (payload || {}).email || '' };
    paint();
  }

  // ---------- 保存（PUT；409 → 重读权威 + 冲突提示 + 输入保留） ----------
  async function save() {
    if (cloudUnavailable() || !fetchAvailable() || saveOp != null) return;
    const invoiceName = String(local.draft.invoiceName || '').trim();
    const email = String(local.draft.email || '').trim();
    if (!invoiceName || invoiceName.length > 80) { local.noticeError = text('inv.err.name'); local.notice = ''; local.conflict = false; paint(); return; }
    if (email && !EMAIL_PATTERN.test(email)) { local.noticeError = text('inv.err.email'); local.notice = ''; local.conflict = false; paint(); return; }
    const token = loadSeq;
    const op = ++opSeq;
    saveOp = op;
    local.notice = ''; local.noticeError = ''; local.conflict = false;
    paint(); // 在途：按钮禁用 + 「保存中…」
    let failure = null;
    let result = null;
    try {
      result = await apiFetch('/api/billing/invoice-settings', {
        method: 'PUT',
        body: JSON.stringify({ invoiceName, email, expectedRevision: local.revision }),
      });
    } catch (error) { failure = error; }
    if (saveOp === op) saveOp = null;
    if (isStale(token)) { paint(); return; } // 晚到的旧操作：只刷新在途标记
    if (failure) {
      // 失败：输入保留（draft 不动）、明确错误、可重试；409 冲突 → 重读权威值
      //（revision 刷新）+ 双语冲突提示，绝不静默覆盖用户输入。
      if (failure.status === 409) {
        local.conflict = true;
        local.noticeError = errorMessage(failure);
        readFresh();
      } else {
        local.conflict = false;
        local.noticeError = text('inv.err.save', { message: errorMessage(failure) });
        paint();
      }
      return;
    }
    local.revision = Number((result || {}).revision) || local.revision + 1;
    local.savedAt = (result || {}).updatedAt || null;
    local.hasRecord = true;
    local.notice = text('inv.saved');
    local.noticeError = '';
    local.conflict = false;
    paint();
  }

  // 重读权威值：只刷新 revision/已保存值，不清空用户正在编辑的草稿。
  async function readFresh() {
    if (cloudUnavailable() || !fetchAvailable()) { paint(); return; }
    const token = ++loadSeq;
    let payload;
    try { payload = await apiFetch('/api/billing/invoice-settings'); }
    catch { if (!isStale(token)) paint(); return; }
    if (isStale(token)) return;
    local.revision = Number((payload || {}).revision) || 0;
    local.savedAt = (payload || {}).updatedAt || null;
    local.hasRecord = Boolean((payload || {}).hasRecord);
    paint();
  }

  // ---------- 渲染 ----------
  function formBlock() {
    if (local.loading) {
      return `<div style="display:flex;flex-direction:column;gap:8px">
        <div class="qz-empty" data-invoice-loading>${esc(text('inv.loading'))}</div>
        <span><button class="hz-textbtn" type="button" id="invoiceCollapseBtn">${esc(text('inv.collapse'))}</button></span>
      </div>`;
    }
    if (local.loadError) {
      return `<div style="display:flex;flex-direction:column;gap:8px">
        <p class="qz-formerror" role="alert" style="margin:0">${esc(text('inv.load.error', { message: local.loadError }))}</p>
        <span><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="invoiceRetryBtn">${esc(text('inv.retry'))}</button></span>
      </div>`;
    }
    return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px">
        <label class="hz-field"><span class="hz-label">${esc(text('inv.name.label'))}</span>
          <input class="hz-input" id="invoiceNameInput" maxlength="80" data-invoice-input="invoiceName" value="${esc(local.draft.invoiceName)}" placeholder="${esc(text('inv.name.placeholder'))}"></label>
        <label class="hz-field"><span class="hz-label">${esc(text('inv.email.label'))}</span>
          <input class="hz-input" type="email" id="invoiceEmailInput" maxlength="254" data-invoice-input="email" value="${esc(local.draft.email)}" placeholder="${esc(text('inv.email.placeholder'))}"></label>
      </div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <button class="hz-btn hz-btn--primary" type="button" id="invoiceSaveBtn"${saveOp != null ? ' disabled' : ''}>${saveOp != null ? esc(text('inv.saving')) : esc(text('inv.save'))}</button>
        <button class="hz-textbtn" type="button" id="invoiceCollapseBtn"${saveOp != null ? ' disabled' : ''}>${esc(text('inv.collapse'))}</button>
        ${local.notice ? `<span class="hz-status hz-status--ok" role="status" data-invoice-ok>${esc(local.notice)}</span>` : ''}
        ${local.noticeError ? `<span class="qz-formerror" role="alert" data-invoice-error>${esc(local.noticeError)}${local.conflict ? `<br>${esc(text('inv.conflict'))}` : ''}</span>` : ''}
        ${local.savedAt && local.hasRecord ? `<span class="small hz-muted">${esc(text('inv.savedat', { time: local.savedAt }))}</span>` : ''}
      </div>`;
  }

  function paint() {
    if (disposed || !container) return;
    const unavailable = cloudUnavailable() || !fetchAvailable();
    const head = `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <h3 class="heading" style="margin:0">${esc(text('inv.title'))}</h3>
        <span class="hz-scope hz-scope--private">${readFlags().localDevMode === false ? 'cloud' : 'local'}</span>
      </div>
      <span class="small hz-muted">${esc(text('inv.subtitle'))}</span>`;
    if (unavailable) {
      container.innerHTML = `<section class="hz-card hz-card--sunken" data-billing-invoice style="display:flex;flex-direction:column;gap:8px">
        ${head}
        <div class="qz-empty" data-invoice-unavailable>${esc(cloudUnavailable() ? text('inv.localdev.only') : text('inv.fetch.unavailable'))}</div>
      </section>`;
      return;
    }
    const body = local.expanded
      ? formBlock()
      : `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <span class="small hz-muted">${esc(text('inv.collapsed'))}</span>
          <button class="hz-btn hz-btn--secondary" type="button" id="invoiceExpandBtn">${esc(local.hasRecord ? text('inv.expand.edit') : text('inv.expand'))}</button>
        </div>`;
    container.innerHTML = `<section class="hz-card hz-card--sunken" data-billing-invoice style="display:flex;flex-direction:column;gap:10px">
      ${head}
      ${body}
    </section>`;
  }

  // ---------- 事件委托（绑在本模块容器上；render 重建容器时随旧容器一起摘除） ----------
  function onClick(event) {
    if (disposed) return;
    const target = event && event.target;
    if (!target) return;
    const button = target.closest ? target.closest('button') : (target.tagName === 'BUTTON' ? target : null);
    if (!button || button.disabled) return;
    if (button.id === 'invoiceExpandBtn') return void expand();
    if (button.id === 'invoiceCollapseBtn') { if (saveOp != null) return; local.expanded = false; paint(); return; }
    if (button.id === 'invoiceRetryBtn') { local.loadError = null; return void expand(); }
    if (button.id === 'invoiceSaveBtn') return void save();
  }
  function onInput(event) {
    if (disposed) return;
    const target = event && event.target;
    if (!target) return;
    const slot = target.dataset && target.dataset.invoiceInput;
    if (!slot) return;
    local.touched = true; // 用户改过输入：重读不再回填覆盖
    if (slot === 'invoiceName') local.draft.invoiceName = target.value == null ? '' : String(target.value);
    if (slot === 'email') local.draft.email = target.value == null ? '' : String(target.value);
  }
  function bindContainer(el) {
    el.addEventListener('click', onClick);
    el.addEventListener('input', onInput);
    boundContainer = el;
  }
  function teardown() {
    if (boundContainer) {
      boundContainer.removeEventListener('click', onClick);
      boundContainer.removeEventListener('input', onInput);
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
      teardown();
      const doc = typeof document === 'undefined' ? null : document;
      const hostEl = (root && typeof root.appendChild === 'function') ? root : null;
      if (!doc || !hostEl) return;
      // 本模块接管宿主节点（billing.js 传入的专属空宿主）：清空既有子节点后
      // 挂自己的容器；重复 render 同样安全（折叠态/展开态由 local 状态恢复）。
      try { hostEl.innerHTML = ''; } catch { /* 宿主非标准容器时尽力而为 */ }
      container = doc.createElement('div');
      container.id = 'billingInvoiceSection';
      container.setAttribute('data-billing-invoice-section', '');
      container.setAttribute('style', 'display:flex;flex-direction:column;gap:10px');
      hostEl.appendChild(container);
      bindContainer(container);
      paint();
    },
    dispose() {
      disposed = true;
      loadSeq += 1;  // 在途取数/保存即刻作废
      saveOp = null;
      teardown();
    },
  };
}
