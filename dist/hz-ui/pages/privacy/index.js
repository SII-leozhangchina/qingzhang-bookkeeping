// =========================================================
// pages/privacy/ — 「Privacy 隐私与共享」页（设计稿 Privacy.dc.html /
// M-Privacy.dc.html / ShareRequest.dc.html 的信息架构，hz-ui 组件实现）。
//
// 真实接口（localdev 与 cloud 同一契约；错误体平铺 {code,message}，
// 文案优先用服务端 message，按 HTTP 状态码 + code 分支）：
//   GET  /api/privacy/overview            → viewers/shares/pendingCount/preferences
//   GET  /api/privacy/view/:userId        → 该成员实际能/不能看到的内容
//   GET  /api/privacy/requests            → {incoming,outgoing}
//   GET  /api/privacy/requests/:id/preview[?includeCategories=&months=]
//   POST /api/privacy/requests            {ownerId,reason,currency?,months?,includeCategories?}
//   POST /api/privacy/requests/:id/decision {decision,duration?,includeCategories?,months?}
//   POST /api/privacy/requests/:id/withdraw
//   GET  /api/privacy/grants              → {granted,received}
//   POST /api/privacy/grants/:id/open     → {summary,openedAt}；410 GRANT_INACTIVE / 409 ALREADY_CONSUMED
//   POST /api/privacy/grants/:id/revoke   → {grant}
//   GET/PUT /api/privacy/preferences      （PUT 带 expectedRevision；409 REVISION_CONFLICT → 刷新重试）
//   GET  /api/privacy/activity            → 最近 7 天时间线
// 报表分享链接复用既有 /api/report-shares（GET 列表 / DELETE 撤销，7 天
// 到期与撤销 410 语义由服务端权威）；组织账户共享入口复用 organizations 页。
//
// 防串页/防串人（app/page.js 协议 + organizations 页同款）：
//  - 每次 render 入口 ++renderVersion，每个 await 后 isStale() 丢弃过期响应；
//  - 渲染入口捕获 viewerId（当前登录用户），异步落地前复核身份一致——
//    换号后旧请求晚到不得覆盖新身份数据；unmount 即 disposed，实例被
//    controller.resetForUserSwitch / onNavigate 清缓存重建（无跨用户缓存）。
//
// 后端未就绪（404）时如实显示错误态 + 重试，绝不造假数据兜底。
// 设计稿中的手机号发现/模型训练/Scout/客服/收款链接未实现：置灰「即将推出」。
//
// §7 零相对依赖：除本页 format.js（纯函数）外不 import 兄弟模块；
// 依赖来自 window.QingZhang*（i18n/auth 头/桥）与注入 context。
// =========================================================

import { moneyOf, labelOf, monthLabel, timeLabel, reasonLength } from './format.js';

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
function bridge() { return host().QingZhangHzAppPages || {}; }
function toast(message) { const b = bridge(); if (b.toast) b.toast(message); }
function storeOf(context) {
  if (context && context.store) return context.store;
  const holder = host().QingZhangHzAppRouter;
  return (holder && holder.store) || null;
}
function syncFlags(context) {
  const store = storeOf(context);
  try { return (store && store.getSyncFlags()) || {}; } catch { return {}; }
}
function viewerIdOf(context) {
  const flags = syncFlags(context);
  try {
    const auth = flags.localDevMode ? host().QingZhangLocalDevAuth : host().QingZhangAuth;
    return auth?.currentUser()?.id || flags.currentUserId || null;
  } catch { return flags.currentUserId || null; }
}
function authHeadersFn() {
  const fn = host().QingZhangHzAppLegacyAuthHeaders;
  return typeof fn === 'function' ? fn : null;
}
function shareApi() { return host().QingZhangReportShare || null; }
function initialsOf(text) {
  return String(text || 'U').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || 'U';
}
const CURRENCIES = ['CNY', 'USD', 'EUR', 'HKD', 'JPY', 'IDR', 'GBP', 'SGD'];
const DURATIONS = ['day', '30d', 'until-stopped'];
const GRANT_STATUSES = ['active', 'consumed', 'expired', 'revoked', 'voided'];

// ---------- 真实同源 fetch（带鉴权头；错误对象携带 status/code） ----------
async function privacyFetch(path, options = {}) {
  const headers = authHeadersFn();
  if (!headers) throw Error(t('privacy.error.noauth'));
  const response = await host().fetch(path, {
    cache: 'no-store',
    ...options,
    headers: { 'Content-Type': 'application/json', ...(await headers()), ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = Error(data && data.message ? String(data.message) : t('privacy.error.http', { status: response.status }));
    error.status = response.status;
    error.code = data && typeof data.code === 'string' ? data.code : null;
    throw error;
  }
  return data;
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  let disposed = false;
  let renderVersion = 0;
  const cleanups = [];
  // 页面局部状态（实例私有；换号时实例销毁重建，天然不串人）。
  const local = {
    status: 'loading',        // loading | ready | error
    error: '',
    overview: null,           // GET /api/privacy/overview 权威快照
    requests: null,           // GET /api/privacy/requests
    grants: null,             // GET /api/privacy/grants
    activity: null,           // GET /api/privacy/activity
    activityError: '',
    selectedViewerId: null,   // 「看看别人看到什么」选中成员
    viewerDetail: null,       // GET /api/privacy/view/:id
    viewerLoading: false,
    viewerError: '',
    preview: null,            // { requestId, data, months, includeCategories, loading, error, deciding }
    form: null,               // { ownerId, reason, months, currency, includeCategories, sending, error }
    opened: {},               // grantId → { summary, openedAt }（显式打开的会话内展示）
    grantErrors: {},          // grantId → 打开/撤销失败的行内提示
    busyGrant: '',            // 在途打开/撤销的 grantId
    revokingShare: '',        // 在途撤销的报表链接 token
    unsharingOrg: '',         // 在途取消共享的组织账户键 orgId|accountId
    prefs: null,              // { photo, currency, settled }
    prefsRevision: null,
    prefsSaving: '',          // 在途保存的偏好键
    prefsError: '',
    prefsConflict: false,
  };

  const isStale = version => version !== renderVersion || disposed;
  // 渲染入口捕获身份；每个 await 后复核（换号后旧响应一律丢弃）。
  const identityGuard = (version, viewerId) => () => isStale(version) || viewerIdOf(context) !== viewerId;

  // 一次查看的会话内展示纪律：已打开汇总（local.opened）只在授权仍可访问
  // 时保留。显式刷新/重取权威清单后，凡授权已撤销/过期/作废/已消费完毕/
  // 从清单消失（失去关系或不可访问）者，清除其旧 summary——卡片显示终态
  // 但不再复显金额。day 型 consumed 仍属「本次已查看」合法终态：当次打开
  // 成功后允许显示，但下一次显式刷新若清单仍含 consumed 则保留当次展示，
  // 若清单已不含该授权（被撤销/作废/失去）则清除。
  function pruneOpenedSummaries(grantsData) {
    const received = (grantsData && grantsData.received) || [];
    const byId = new Map(received.map(g => [g.id, g]));
    for (const grantId of Object.keys(local.opened)) {
      const grant = byId.get(grantId);
      // 授权从收件人清单消失（失去关系/不可访问）→ 清除。
      if (!grant) { delete local.opened[grantId]; continue; }
      // 撤销/过期/作废 → 清除（不再复显金额）。consumed 保留当次展示。
      if (['revoked', 'expired', 'voided'].includes(grant.status)) delete local.opened[grantId];
    }
  }

  function body() { return $('#privacyBody'); }
  function setError(message) {
    const el = $('#privacyError');
    if (el) { el.textContent = String(message || ''); el.hidden = !message; }
  }

  // ---------- 数据加载（overview 权威；其余分区各自容错） ----------
  async function loadAll(version, viewerId) {
    const stale = identityGuard(version, viewerId);
    local.status = 'loading'; local.error = '';
    paint();
    let overview;
    try { overview = await privacyFetch('/api/privacy/overview'); }
    catch (error) {
      if (stale()) return;
      local.status = 'error';
      local.error = error.message;
      paint();
      return;
    }
    if (stale()) return;
    local.overview = overview;
    local.status = 'ready';
    if (overview.preferences) {
      local.prefs = { ...overview.preferences };
      // overview 不带 expectedRevision：偏好首次保存前经 GET preferences 取。
      if (local.prefsRevision === null) local.prefsRevision = undefined;
    }
    const viewers = overview.viewers || [];
    if (!local.selectedViewerId || !viewers.some(v => v.id === local.selectedViewerId)) {
      local.selectedViewerId = viewers.length ? viewers[0].id : null;
      local.viewerDetail = null; local.viewerError = '';
    }
    paint();
    // 并行补齐分区（各自错误各自展示，不阻断整页）。
    const selected = local.selectedViewerId;
    const jobs = [
      privacyFetch('/api/privacy/requests').then(data => { if (!stale()) local.requests = data; }, error => { if (!stale()) local.requests = { error: error.message }; }),
      privacyFetch('/api/privacy/grants').then(data => {
        if (stale()) return;
        local.grants = data;
        // 撤销/过期/作废/失去/不可访问的授权：清除本会话已打开的汇总展示。
        // 一次查看只在「当前打开成功且授权仍可访问」时允许当次显示；显式
        // 刷新拿到权威清单后，凡不可访问授权的旧 summary 一律清除（不复显）。
        pruneOpenedSummaries(data);
      }, error => { if (!stale()) local.grants = { error: error.message }; }),
      privacyFetch('/api/privacy/activity').then(data => { if (!stale()) { local.activity = data; local.activityError = ''; } }, error => { if (!stale()) local.activityError = error.message; }),
      privacyFetch('/api/privacy/preferences').then(data => {
        if (stale()) return;
        local.prefs = { ...data.preferences };
        local.prefsRevision = data.expectedRevision;
        local.prefsError = '';
      }, error => {
        if (stale()) return;
        // overview.preferences 缺席时如实错误态（defaultsSectionHtml 渲染重试）。
        local.prefsError = error.message;
      }),
    ];
    const selectedViewer = viewers.find(v => v.id === selected);
    if (selected && !isPublicViewer(selectedViewer)) jobs.push(loadViewer(version, viewerId, selected, { repaint: false }));
    await Promise.all(jobs);
    if (!stale()) paint();
  }

  async function loadViewer(version, viewerId, userId, { repaint = true } = {}) {
    const stale = identityGuard(version, viewerId);
    local.viewerLoading = true; local.viewerError = '';
    if (repaint) paintViewer();
    try {
      const data = await privacyFetch(`/api/privacy/view/${encodeURIComponent(userId)}`);
      if (stale() || local.selectedViewerId !== userId) return;
      local.viewerDetail = data;
    } catch (error) {
      if (stale() || local.selectedViewerId !== userId) return;
      local.viewerDetail = null;
      local.viewerError = error.message;
    }
    local.viewerLoading = false;
    if (!stale() && repaint) paintViewer();
  }

  // ---------- 渲染 ----------
  function paint() {
    const root = body();
    if (!root || disposed) return;
    if (local.status === 'loading') {
      root.innerHTML = `<div class="qz-empty" id="privacyLoading" role="status" aria-busy="true">${esc(t('privacy.loading'))}</div>`;
      return;
    }
    if (local.status === 'error') {
      root.innerHTML = `
        <p class="qz-formerror" id="privacyError" role="alert">${esc(local.error)}</p>
        <button class="hz-btn hz-btn--secondary" type="button" id="privacyRetry"><span class="hz-i hz-i--refresh-cw hz-i--sm" aria-hidden="true"></span>${esc(t('common.refresh'))}</button>`;
      return;
    }
    const overview = local.overview || {};
    root.innerHTML = `
      <p class="qz-formerror" id="privacyError" role="alert" hidden></p>
      ${viewersSectionHtml(overview)}
      ${incomingSectionHtml()}
      ${outgoingSectionHtml()}
      ${requestFormHtml()}
      ${sharingSectionHtml(overview)}
      ${activitySectionHtml()}
      ${defaultsSectionHtml()}
      ${upcomingSectionHtml()}`;
    paintViewer();
    paintPreview();
  }

  // —— 「看看别人看到什么」：成员选择 + 能看/不能看两栏 ——
  // 语义：owner=登录人，viewer=选择的共同成员；detail 是「我对外披露给该
  // 成员的范围预览」（canSee/cantSee {zh,en} 数组）。本视角绝不展示月度
  // 汇总金额——数字唯一入口是申请人显式 POST open。
  const isPublicViewer = viewer => Boolean(viewer && (viewer.kind === 'public' || viewer.id === 'public'));
  // 成员名：服务端可能给 {zh,en} 双语（public 访客）或字符串。
  const viewerNameOf = viewer => (viewer && typeof viewer.name === 'object' ? labelOf(viewer.name) : (viewer && viewer.name) || '');
  function viewersSectionHtml(overview) {
    const viewers = overview.viewers || [];
    const seg = viewers.length ? `
      <div class="hz-seg" role="radiogroup" aria-label="${esc(t('privacy.viewers.pick'))}" id="privacyViewerSeg" style="flex-wrap:wrap">
        ${viewers.map(v => `<button class="hz-seg__item${local.selectedViewerId === v.id ? ' is-active' : ''}" type="button" role="radio" aria-checked="${local.selectedViewerId === v.id}" data-privacy-viewer="${esc(v.id)}">${isPublicViewer(v) ? `<span class="hz-i hz-i--globe hz-i--sm" aria-hidden="true"></span>${esc(viewerNameOf(v) || t('privacy.viewers.public'))}` : esc(viewerNameOf(v) || v.initials || v.id)}</button>`).join('')}
      </div>` : '';
    return `
      <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="privacyViewersH" id="privacyViewersSection">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <h2 class="heading" id="privacyViewersH">${esc(t('privacy.viewers.title'))}</h2>
          <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="privacyRefresh"><span class="hz-i hz-i--refresh-cw hz-i--sm" aria-hidden="true"></span>${esc(t('common.refresh'))}</button>
        </div>
        <p class="small hz-muted" style="margin:0">${esc(t('privacy.viewers.note'))}</p>
        ${viewers.length ? seg : `<div class="qz-empty" id="privacyViewersEmpty">${esc(t('privacy.viewers.empty'))}</div>`}
        <div id="privacyViewerDetail"></div>
      </section>`;
  }

  function paintViewer() {
    const wrap = $('#privacyViewerDetail');
    if (!wrap || disposed || local.status !== 'ready') return;
    const viewers = (local.overview && local.overview.viewers) || [];
    const viewer = viewers.find(v => v.id === local.selectedViewerId) || null;
    if (!viewer) { wrap.innerHTML = ''; return; }
    // 公开访客：无 /view/public 端点，直接渲染 overview 携带的 canSee/cantSee。
    if (isPublicViewer(viewer)) {
      renderSeeColumns(wrap, viewer, viewer.canSee || [], viewer.cantSee || [], []);
      return;
    }
    // viewOf 返回前一律加载态（不展示 overview 旧快照——以 detail 为权威）。
    if (local.viewerLoading || (!local.viewerDetail && !local.viewerError)) {
      wrap.innerHTML = `<div class="qz-empty" role="status" aria-busy="true" id="privacyViewerLoading">${esc(t('privacy.viewers.loading'))}</div>`;
      return;
    }
    if (local.viewerError) {
      wrap.innerHTML = `<p class="qz-formerror" role="alert" id="privacyViewerError">${esc(local.viewerError)}</p>`;
      return;
    }
    const detail = local.viewerDetail;
    // detail.canSee/cantSee 权威（viewOf 返回 {zh,en} 数组）；detail 缺席
    // 该字段时回落 overview 快照（后端未升级期间的兼容路径）。
    const canSee = Array.isArray(detail.canSee) ? detail.canSee : (viewer.canSee || []);
    const cantSee = Array.isArray(detail.cantSee) ? detail.cantSee : (viewer.cantSee || []);
    const contexts = detail.contexts || viewer.contexts || [];
    renderSeeColumns(wrap, viewer, canSee, cantSee, contexts);
  }

  // 能看/不能看两栏（成员/公开访客共用；绝不渲染月度金额——GET 视角只
  // 展示范围文案，数字唯一入口是显式 POST open）。
  function renderSeeColumns(wrap, viewer, canSee, cantSee, contexts) {
    const contextText = contexts.map(c => `${c.kind === 'organization' ? t('privacy.context.org') : t('privacy.context.group')} · ${c.name}`).join(' · ');
    const listHtml = (items, icon) => items.length
      ? items.map(item => `<li style="display:flex;gap:8px;align-items:flex-start;padding:4px 0"><span class="hz-i hz-i--${icon} hz-i--sm" aria-hidden="true" style="margin-top:2px"></span><span>${esc(labelOf(item))}</span></li>`).join('')
      : `<li class="small hz-muted" style="padding:4px 0">${esc(t('privacy.viewers.none'))}</li>`;
    wrap.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        ${isPublicViewer(viewer)
          ? `<span class="hz-avatar hz-avatar--sm"><span class="hz-i hz-i--globe hz-i--sm" aria-hidden="true"></span></span>`
          : `<span class="hz-avatar hz-avatar--sm">${esc(viewer.initials || initialsOf(viewerNameOf(viewer)))}</span>`}
        <strong style="font:600 15px/20px var(--font-sans)">${esc(viewerNameOf(viewer) || (isPublicViewer(viewer) ? t('privacy.viewers.public') : ''))}</strong>
        ${contextText ? `<span class="small hz-muted">${esc(contextText)}</span>` : ''}
        ${isPublicViewer(viewer) ? '' : `<button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-privacy-request="${esc(viewer.id)}" style="margin-left:auto"><span class="hz-i hz-i--share-2 hz-i--sm" aria-hidden="true"></span>${esc(t('privacy.request.new'))}</button>`}
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:14px" id="privacySeeCols">
        <div class="hz-card hz-card--sunken" style="padding:14px 16px">
          <span class="label" style="color:var(--inflow)">${esc(t('privacy.viewers.cansee'))}</span>
          <ul style="list-style:none;margin:6px 0 0;padding:0" id="privacyCanSee">${listHtml(canSee, 'check')}</ul>
        </div>
        <div class="hz-card hz-card--sunken" style="padding:14px 16px">
          <span class="label">${esc(t('privacy.viewers.cantsee'))}</span>
          <ul style="list-style:none;margin:6px 0 0;padding:0" id="privacyCantSee">${listHtml(cantSee, 'lock')}</ul>
        </div>
      </div>`;
  }

  // —— 「等待你的答复」：incoming 申请卡片 + 审批预览 ——
  function applicantName(req) {
    const a = req.applicant || {};
    return a.name || a.initials || t('privacy.request.someone');
  }
  function incomingSectionHtml() {
    const data = local.requests;
    // 只展示待答复（pending）的申请；已处理（approved/rejected/withdrawn）
    // 不再占用「等待你的答复」区。
    const incoming = data && Array.isArray(data.incoming) ? data.incoming.filter(req => req.status === 'pending') : [];
    const cards = incoming.map(req => `
      <article class="hz-card hz-card--sunken" style="padding:14px 16px;display:flex;flex-direction:column;gap:8px" data-privacy-incoming="${esc(req.id)}">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span class="hz-avatar hz-avatar--sm">${esc((req.applicant && req.applicant.initials) || initialsOf(applicantName(req)))}</span>
          <strong style="font:600 15px/20px var(--font-sans)">${esc(applicantName(req))}</strong>
          <span class="small hz-muted">${esc(t('privacy.incoming.wants'))}</span>
        </div>
        ${req.reason ? `<p class="small" style="margin:0">“${esc(req.reason)}”</p>` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-privacy-preview="${esc(req.id)}">${esc(t('privacy.incoming.review'))}</button>
        </div>
        ${local.preview && local.preview.requestId === req.id ? '<div id="privacyPreviewWrap"></div>' : ''}
      </article>`).join('');
    const inner = data && data.error
      ? `<p class="qz-formerror" role="alert">${esc(data.error)}</p>`
      : data === null
        ? `<div class="qz-empty" role="status" aria-busy="true">${esc(t('privacy.loading'))}</div>`
        : cards || `<div class="qz-empty" id="privacyIncomingEmpty">${esc(t('privacy.incoming.empty'))}</div>`;
    return `
      <section style="display:flex;flex-direction:column;gap:12px" aria-labelledby="privacyIncomingH" id="privacyIncomingSection">
        <div style="display:flex;align-items:center;gap:10px"><h2 class="title-sm" id="privacyIncomingH">${esc(t('privacy.incoming.title'))}</h2>${incoming.length ? `<span class="hz-count">${incoming.length}</span>` : ''}</div>
        ${inner}
      </section>`;
  }

  function summaryTableHtml(summary, { includeCategories }) {
    if (!summary || !Array.isArray(summary.rows)) return `<div class="qz-empty">${esc(t('privacy.summary.empty'))}</div>`;
    const currency = summary.currency || 'CNY';
    const rows = summary.rows.map(row => `
      <tr data-privacy-summary-row="${esc(row.month)}">
        <td>${esc(monthLabel(row.month))}</td>
        <td class="is-num"><span class="hz-amount hz-amount--in">${esc(moneyOf(row.income, currency))}</span></td>
        <td class="is-num"><span class="hz-amount">${esc(moneyOf(row.expense, currency))}</span></td>
        <td class="is-num"><span class="hz-amount${row.net > 0 ? ' hz-amount--in' : ''}">${esc(moneyOf(row.net, currency))}</span></td>
      </tr>
      ${includeCategories && Array.isArray(row.categories) && row.categories.length ? `<tr><td colspan="4" class="small hz-muted" style="padding-top:0">${row.categories.map(c => `${esc(c.name ?? c.category)} ${esc(moneyOf(c.amountCents ?? c.amount, currency))}`).join(' · ')}</td></tr>` : ''}`).join('');
    return `
      <div class="hz-tablewrap">
        <table class="hz-table" data-privacy-summary="${esc(currency)}">
          <thead><tr><th>${esc(t('privacy.summary.month'))}</th><th class="is-num">${esc(t('privacy.summary.income'))}</th><th class="is-num">${esc(t('privacy.summary.expense'))}</th><th class="is-num">${esc(t('privacy.summary.net'))}</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  function paintPreview() {
    const wrap = $('#privacyPreviewWrap');
    if (!wrap || disposed || !local.preview) return;
    const p = local.preview;
    if (p.loading) {
      wrap.innerHTML = `<div class="qz-empty" role="status" aria-busy="true" id="privacyPreviewLoading">${esc(t('privacy.preview.loading'))}</div>`;
      return;
    }
    if (p.error && !p.data) {
      wrap.innerHTML = `<p class="qz-formerror" role="alert" id="privacyPreviewError">${esc(p.error)}</p>
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-privacy-preview-retry="${esc(p.requestId)}">${esc(t('common.refresh'))}</button>`;
      return;
    }
    const preview = p.data ? p.data.preview : null;
    wrap.innerHTML = `
      <div class="hz-card" style="padding:14px 16px;display:flex;flex-direction:column;gap:10px;border:1px solid var(--line)">
        <strong style="font:600 15px/20px var(--font-sans)">${esc(t('privacy.preview.title'))}</strong>
        <p class="small hz-muted" style="margin:0">${esc(t('privacy.preview.note'))}</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
          <div class="hz-seg" role="radiogroup" aria-label="${esc(t('privacy.preview.months'))}">
            ${[3, 6].map(n => `<button class="hz-seg__item${p.months === n ? ' is-active' : ''}" type="button" role="radio" aria-checked="${p.months === n}" data-privacy-preview-months="${n}" ${p.deciding ? 'disabled' : ''}>${esc(t('privacy.months.n', { n }))}</button>`).join('')}
          </div>
          <label class="hz-switchrow" style="min-height:36px;gap:8px"><span class="small">${esc(t('privacy.preview.withcats'))}</span><input class="hz-switch" type="checkbox" id="privacyPreviewCats" ${p.includeCategories ? 'checked' : ''} ${p.deciding ? 'disabled' : ''}></label>
        </div>
        ${summaryTableHtml(preview, { includeCategories: p.includeCategories })}
        <div style="display:flex;flex-direction:column;gap:6px">
          <span class="label">${esc(t('privacy.preview.duration'))}</span>
          <div class="hz-seg" role="radiogroup" aria-label="${esc(t('privacy.preview.duration'))}" id="privacyDurationSeg">
            ${DURATIONS.map(d => `<button class="hz-seg__item${p.duration === d ? ' is-active' : ''}" type="button" role="radio" aria-checked="${p.duration === d}" data-privacy-duration="${d}" ${p.deciding ? 'disabled' : ''}>${esc(t('privacy.duration.' + d))}</button>`).join('')}
          </div>
        </div>
        ${p.error ? `<p class="qz-formerror" role="alert" id="privacyDecisionError">${esc(p.error)}</p>` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="hz-btn hz-btn--primary" type="button" id="privacyApprove" ${p.deciding ? 'disabled' : ''}>${esc(p.deciding ? t('privacy.preview.deciding') : t('privacy.preview.approve'))}</button>
          <button class="hz-btn hz-btn--secondary" type="button" id="privacyReject" ${p.deciding ? 'disabled' : ''}>${esc(t('privacy.preview.reject'))}</button>
        </div>
        <p class="small hz-muted" style="margin:0">${esc(t('privacy.preview.lognote'))}</p>
      </div>`;
  }

  // —— 「发起申请」 + outgoing 状态跟踪 ——
  function requestFormHtml() {
    const f = local.form;
    if (!f) return `
      <section style="display:flex;flex-direction:column;gap:10px" aria-labelledby="privacyRequestH" id="privacyRequestSection">
        <h2 class="title-sm" id="privacyRequestH">${esc(t('privacy.request.title'))}</h2>
        <p class="small hz-muted" style="margin:0">${esc(t('privacy.request.note'))}</p>
      </section>`;
    const viewers = (local.overview && local.overview.viewers) || [];
    const target = viewers.find(v => v.id === f.ownerId) || null;
    return `
      <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="privacyRequestH" id="privacyRequestSection">
        <h2 class="title-sm" id="privacyRequestH">${esc(t('privacy.request.title'))}</h2>
        <p class="small hz-muted" style="margin:0">${esc(t('privacy.request.to', { name: target ? target.name : f.ownerId }))}</p>
        <label style="display:flex;flex-direction:column;gap:6px"><span class="label">${esc(t('privacy.request.reason'))}</span>
          <textarea class="hz-input" id="privacyReason" rows="3" maxlength="200" placeholder="${esc(t('privacy.request.reason.placeholder'))}">${esc(f.reason)}</textarea>
          <span class="small hz-muted" id="privacyReasonCount">${reasonLength(f.reason)}/200</span>
        </label>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
          <div class="hz-seg" role="radiogroup" aria-label="${esc(t('privacy.preview.months'))}">
            ${[3, 6].map(n => `<button class="hz-seg__item${f.months === n ? ' is-active' : ''}" type="button" role="radio" aria-checked="${f.months === n}" data-privacy-form-months="${n}">${esc(t('privacy.months.n', { n }))}</button>`).join('')}
          </div>
          <label style="display:flex;align-items:center;gap:6px"><span class="small">${esc(t('privacy.request.currency'))}</span>
            <select class="hz-input" id="privacyFormCurrency" style="width:auto">${CURRENCIES.map(c => `<option value="${c}"${f.currency === c ? ' selected' : ''}>${c}</option>`).join('')}</select>
          </label>
          <label class="hz-switchrow" style="min-height:36px;gap:8px"><span class="small">${esc(t('privacy.preview.withcats'))}</span><input class="hz-switch" type="checkbox" id="privacyFormCats" ${f.includeCategories ? 'checked' : ''}></label>
        </div>
        ${f.error ? `<p class="qz-formerror" role="alert" id="privacyRequestError">${esc(f.error)}</p>` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="hz-btn hz-btn--primary" type="button" id="privacySendRequest" ${f.sending ? 'disabled' : ''}>${esc(f.sending ? t('privacy.request.sending') : t('privacy.request.send'))}</button>
          <button class="hz-btn hz-btn--ghost" type="button" id="privacyCancelRequest" ${f.sending ? 'disabled' : ''}>${esc(t('common.cancel'))}</button>
        </div>
      </section>`;
  }

  function grantStatusText(status) {
    return GRANT_STATUSES.includes(status) ? t('privacy.grant.status.' + status) : t('privacy.grant.status.unknown');
  }
  function outgoingSectionHtml() {
    const data = local.requests;
    const outgoing = data && Array.isArray(data.outgoing) ? data.outgoing : [];
    if (!outgoing.length) return '';
    const rows = outgoing.map(req => `
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)" data-privacy-outgoing="${esc(req.id)}">
        <div style="flex:1;min-width:180px;display:flex;flex-direction:column;gap:2px">
          <strong style="font:600 15px/20px var(--font-sans)">${esc((req.owner && req.owner.name) || req.ownerId || '')}</strong>
          <span class="small hz-muted">${esc(req.reason || '')}</span>
        </div>
        <span class="hz-status hz-status--${req.status === 'pending' ? 'neutral' : req.status === 'approved' ? 'ok' : 'neutral'}" data-privacy-outgoing-status="${esc(req.status || '')}">${esc(t('privacy.outgoing.status.' + (req.status || 'pending')))}</span>
        ${req.status === 'pending' ? `<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-privacy-withdraw="${esc(req.id)}">${esc(t('privacy.outgoing.withdraw'))}</button>` : ''}
      </div>`).join('');
    return `
      <section class="hz-card hz-card--flush" style="padding:2px 20px" aria-labelledby="privacyOutgoingH" id="privacyOutgoingSection">
        <div style="padding:16px 2px 4px"><h2 class="heading" id="privacyOutgoingH">${esc(t('privacy.outgoing.title'))}</h2></div>
        ${rows}
      </section>`;
  }

  // —— 「正在共享」：报表链接 + 定向授权（granted/received）+ 组织入口 ——
  function shareLinkRowHtml(link) {
    const api = shareApi();
    const token = link.token || link.id || '';
    // 服务端 status 'live' = 生效中（overview 口径）；兼容 report-shares 原生 'active'。
    const status = link.status === 'live' ? 'active' : (link.status || (api ? api.shareStatus(link, new Date()) : 'unknown'));
    const title = link.title || (link.period && link.period.key ? monthLabel(link.period.key) : t('privacy.sharing.report'));
    const expires = link.expiresAt ? t('privacy.sharing.expires', { time: timeLabel(link.expiresAt) }) : '';
    const opens = Number.isFinite(link.openCount) ? t('privacy.sharing.opens', { n: link.openCount }) : '';
    return `
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)" data-privacy-share="${esc(token)}">
        <div style="flex:1;min-width:180px;display:flex;flex-direction:column;gap:2px">
          <strong style="font:600 15px/20px var(--font-sans)">${esc(title)}</strong>
          <span class="small hz-muted">${esc([expires, opens].filter(Boolean).join(' · '))}</span>
        </div>
        <span class="hz-status hz-status--${status === 'active' ? 'ok' : 'neutral'}" data-privacy-share-status="${esc(status)}">${esc(t('privacy.share.status.' + (['active', 'expired', 'revoked'].includes(status) ? status : 'unknown')))}</span>
        ${status === 'active' ? `<button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-privacy-share-revoke="${esc(token)}" ${local.revokingShare ? 'disabled' : ''}>${esc(local.revokingShare === token ? t('privacy.sharing.revoking') : t('privacy.sharing.stop'))}</button>` : ''}
      </div>`;
  }

  function grantRowHtml(grant, direction) {
    const other = direction === 'granted' ? grant.recipient : grant.owner;
    const otherName = (other && (other.name || other.initials)) || (direction === 'granted' ? grant.recipientId : grant.ownerId) || '';
    const months = Array.isArray(grant.months) && grant.months.length
      ? `${monthLabel(grant.months[0])} – ${monthLabel(grant.months[grant.months.length - 1])}` : '';
    const opened = local.opened[grant.id];
    const error = local.grantErrors[grant.id];
    const canOpen = direction === 'received' && grant.status === 'active';
    const canRevoke = grant.status === 'active';
    return `
      <div style="display:flex;flex-direction:column;gap:8px;padding:10px 0;border-top:1px solid var(--line)" data-privacy-grant="${esc(grant.id)}" data-privacy-grant-direction="${direction}">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span class="hz-avatar hz-avatar--sm">${esc((other && other.initials) || initialsOf(otherName))}</span>
          <div style="flex:1;min-width:180px;display:flex;flex-direction:column;gap:2px">
            <strong style="font:600 15px/20px var(--font-sans)">${esc(otherName)}</strong>
            <span class="small hz-muted">${esc([months, grant.currency, grant.includeCategories ? t('privacy.grant.withcats') : '', grant.duration ? t('privacy.duration.' + grant.duration) : ''].filter(Boolean).join(' · '))}</span>
            ${grant.expiresAt ? `<span class="small hz-muted">${esc(t('privacy.sharing.expires', { time: timeLabel(grant.expiresAt) }))}</span>` : ''}
          </div>
          <span class="hz-status hz-status--${grant.status === 'active' ? 'ok' : 'neutral'}" data-privacy-grant-status="${esc(grant.status || '')}">${esc(grantStatusText(grant.status))}</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${canOpen ? `<button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-privacy-open="${esc(grant.id)}" ${local.busyGrant === grant.id ? 'disabled' : ''}>${esc(local.busyGrant === grant.id ? t('privacy.grant.opening') : t('privacy.grant.open'))}</button>` : ''}
            ${canRevoke ? `<button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-privacy-revoke="${esc(grant.id)}" ${local.busyGrant === grant.id ? 'disabled' : ''}>${esc(t('privacy.sharing.stop'))}</button>` : ''}
          </div>
        </div>
        ${error ? `<p class="qz-formerror" role="alert" data-privacy-grant-error="${esc(grant.id)}">${esc(error)}</p>` : ''}
        ${opened ? `<div data-privacy-opened="${esc(grant.id)}">${summaryTableHtml(opened.summary, { includeCategories: grant.includeCategories })}${opened.ownerHomeCurrency ? `<p class="small hz-muted" data-privacy-home-currency="${esc(grant.id)}" style="margin:4px 0 0">${esc(t('privacy.grant.homecurrency', { currency: opened.ownerHomeCurrency }))}</p>` : ''}<p class="small hz-muted" style="margin:4px 0 0">${esc(t('privacy.grant.openedat', { time: timeLabel(opened.openedAt) }))}</p></div>` : ''}
      </div>`;
  }

  // —— 组织账户共享清单（overview.shares.orgSharings）：每条可取消共享 ——
  // 复用现有 POST /api/organizations/:orgId/unshare {accountId}；成功后刷新。
  function orgSharingsHtml(shares) {
    const orgSharings = Array.isArray(shares.orgSharings) ? shares.orgSharings : [];
    if (!orgSharings.length) return '';
    const rows = orgSharings.map(s => {
      const key = `${s.orgId}|${s.accountId}`;
      const visibility = [
        s.detailVisibility === 'all' ? t('org.visibility.all') : s.detailVisibility === 'filtered' ? t('org.visibility.filtered') : t('org.visibility.none'),
        s.balanceVisibility === 'visible' ? t('org.visibility.visible.short') : t('org.visibility.none.short'),
      ].join(' · ');
      return `
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)" data-privacy-org-sharing="${esc(key)}">
        <div style="flex:1;min-width:180px;display:flex;flex-direction:column;gap:2px">
          <strong style="font:600 15px/20px var(--font-sans)">${esc(s.accountName || s.accountId)}</strong>
          <span class="small hz-muted">${esc([s.orgName, s.currency, visibility].filter(Boolean).join(' · '))}</span>
        </div>
        <button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-privacy-org-unshare="${esc(key)}" ${local.unsharingOrg ? 'disabled' : ''}>${esc(local.unsharingOrg === key ? t('privacy.sharing.revoking') : t('privacy.sharing.orgunshare'))}</button>
      </div>`;
    }).join('');
    return `
        <div style="padding:12px 2px 2px"><span class="label">${esc(t('privacy.sharing.orgsharings'))}</span></div>
        ${rows}`;
  }

  function sharingSectionHtml(overview) {
    const shares = (overview && overview.shares) || {};
    const links = Array.isArray(shares.reportLinks) ? shares.reportLinks : [];
    const grantsData = local.grants;
    const me = viewerIdOf(context);
    // grants 清单未就绪/失败时用 overview.shares.grants（本人授出侧）兜底展示。
    const overviewGranted = (Array.isArray(shares.grants) ? shares.grants : []).map(g => ({ ...g, ownerId: g.ownerId || me }));
    const granted = grantsData && Array.isArray(grantsData.granted) ? grantsData.granted : overviewGranted;
    const received = grantsData && Array.isArray(grantsData.received) ? grantsData.received : [];
    const flags = syncFlags(context);
    return `
      <section class="hz-card hz-card--flush" style="padding:2px 20px" aria-labelledby="privacySharingH" id="privacySharingSection">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 2px 4px;flex-wrap:wrap">
          <h2 class="heading" id="privacySharingH">${esc(t('privacy.sharing.title'))}</h2>
          <button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-view="organizations" id="privacyOrgEntry" ${flags.orgEnabled ? '' : 'hidden'}><span class="hz-i hz-i--users hz-i--sm" aria-hidden="true"></span>${esc(t('privacy.sharing.orgs'))}</button>
        </div>
        <div style="padding:8px 2px 2px"><span class="label">${esc(t('privacy.sharing.links'))}</span></div>
        ${links.length ? links.map(shareLinkRowHtml).join('') : `<p class="small hz-muted" style="padding:8px 0;margin:0" id="privacyLinksEmpty">${esc(t('privacy.sharing.links.empty'))}</p>`}
        ${orgSharingsHtml(shares)}
        <div style="padding:12px 2px 2px"><span class="label">${esc(t('privacy.sharing.granted'))}</span></div>
        ${grantsData && grantsData.error ? `<p class="qz-formerror" role="alert">${esc(grantsData.error)}</p>` : granted.length ? granted.map(g => grantRowHtml(g, 'granted')).join('') : `<p class="small hz-muted" style="padding:8px 0;margin:0">${esc(t('privacy.sharing.granted.empty'))}</p>`}
        <div style="padding:12px 2px 2px"><span class="label">${esc(t('privacy.sharing.received'))}</span></div>
        ${received.length ? received.map(g => grantRowHtml(g, 'received')).join('') : `<p class="small hz-muted" style="padding:8px 0 12px;margin:0">${esc(t('privacy.sharing.received.empty'))}</p>`}
      </section>`;
  }

  // —— 「谁看过，什么时候」：最近 7 天时间线 ——
  function activitySectionHtml() {
    const events = local.activity && Array.isArray(local.activity.events) ? local.activity.events : [];
    const inner = local.activityError
      ? `<p class="qz-formerror" role="alert" id="privacyActivityError">${esc(local.activityError)}</p>
         <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="privacyActivityRetry"><span class="hz-i hz-i--refresh-cw hz-i--sm" aria-hidden="true"></span>${esc(t('common.refresh'))}</button>`
      : local.activity === null
        ? `<div class="qz-empty" role="status" aria-busy="true">${esc(t('privacy.loading'))}</div>`
        : events.length
          ? events.map(event => `
            <div style="display:flex;align-items:flex-start;gap:10px;padding:10px 0;border-top:1px solid var(--line)" data-privacy-event="${esc(event.kind || '')}">
              <span class="hz-avatar hz-avatar--sm">${event.actor ? esc(event.actor.initials || initialsOf(event.actor.name)) : '<span class="hz-i hz-i--eye hz-i--sm" aria-hidden="true"></span>'}</span>
              <div style="flex:1;min-width:160px;display:flex;flex-direction:column;gap:2px">
                <span style="font:600 14px/20px var(--font-sans)">${esc(labelOf(event.label))}</span>
                ${event.context ? `<span class="small hz-muted">${esc(typeof event.context === 'string' ? event.context : labelOf(event.context))}</span>` : ''}
              </div>
              <span class="small hz-muted" style="white-space:nowrap">${esc(timeLabel(event.at))}</span>
            </div>`).join('')
          : `<div class="qz-empty" id="privacyActivityEmpty">${esc(t('privacy.activity.empty'))}</div>`;
    return `
      <section class="hz-card hz-card--flush" style="padding:2px 20px 12px" aria-labelledby="privacyActivityH" id="privacyActivitySection">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 2px 4px"><h2 class="heading" id="privacyActivityH">${esc(t('privacy.activity.title'))}</h2><span class="small hz-muted">${esc(t('privacy.activity.days', { n: (local.activity && local.activity.days) || 7 }))}</span></div>
        ${inner}
      </section>`;
  }

  // —— 「你的默认」：photo / currency / settled 三个真实开关 ——
  function defaultsSectionHtml() {
    // 偏好读取失败（overview.preferences 缺席且 GET preferences 失败）：
    // 如实错误态 + 重试，绝不静默按「全开」渲染假开关。
    const prefs = local.prefs || (local.overview && local.overview.preferences);
    if (!prefs) {
      return `
      <section class="hz-card hz-card--flush" style="padding:2px 20px 12px" aria-labelledby="privacyPrefsH" id="privacyPrefsSection">
        <div style="padding:16px 2px 4px"><h2 class="heading" id="privacyPrefsH">${esc(t('privacy.prefs.title'))}</h2></div>
        <p class="qz-formerror" role="alert" id="privacyPrefsError">${esc(local.prefsError || t('privacy.prefs.loadfailed'))}</p>
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="privacyPrefsRetry"><span class="hz-i hz-i--refresh-cw hz-i--sm" aria-hidden="true"></span>${esc(t('common.refresh'))}</button>
      </section>`;
    }
    const row = (key, icon) => `
      <label class="hz-switchrow" style="min-height:48px;display:flex;align-items:center;gap:12px;padding:10px 0;border-top:1px solid var(--line)">
        <span class="hz-i hz-i--${icon}" aria-hidden="true"></span>
        <span style="flex:1;display:flex;flex-direction:column;gap:2px">
          <span class="label">${esc(t('privacy.prefs.' + key))}</span>
          <span class="small hz-muted">${esc(t('privacy.prefs.' + key + '.note'))}</span>
        </span>
        <input class="hz-switch" type="checkbox" data-privacy-pref="${key}" ${prefs[key] ? 'checked' : ''} ${local.prefsSaving ? 'disabled' : ''} aria-label="${esc(t('privacy.prefs.' + key))}">
      </label>`;
    return `
      <section class="hz-card hz-card--flush" style="padding:2px 20px 12px" aria-labelledby="privacyPrefsH" id="privacyPrefsSection">
        <div style="padding:16px 2px 4px"><h2 class="heading" id="privacyPrefsH">${esc(t('privacy.prefs.title'))}</h2></div>
        ${row('photo', 'eye')}
        ${row('currency', 'wallet')}
        ${row('settled', 'check')}
        ${local.prefsConflict ? `<p class="small" role="status" id="privacyPrefsConflict" style="color:var(--tide);margin:8px 0 0">${esc(t('privacy.prefs.conflict'))}</p>` : ''}
        ${local.prefsError ? `<p class="qz-formerror" role="alert" id="privacyPrefsError">${esc(local.prefsError)}</p>` : ''}
      </section>`;
  }

  // —— 设计稿未实现能力：置灰「即将推出」（不做假功能） ——
  function upcomingSectionHtml() {
    const items = [['phone', 'smartphone'], ['model', 'server'], ['support', 'life-buoy']];
    return `
      <section class="hz-card" style="display:flex;flex-direction:column;gap:8px;opacity:.6" aria-labelledby="privacyUpcomingH" id="privacyUpcomingSection">
        <h2 class="heading" id="privacyUpcomingH">${esc(t('privacy.upcoming.title'))}</h2>
        ${items.map(([key, icon]) => `
          <div style="display:flex;align-items:center;gap:10px;padding:6px 0" aria-disabled="true">
            <span class="hz-i hz-i--${icon}" aria-hidden="true"></span>
            <span style="flex:1" class="small">${esc(t('privacy.upcoming.' + key))}</span>
            <span class="hz-status hz-status--neutral">${esc(t('privacy.upcoming.soon'))}</span>
          </div>`).join('')}
      </section>`;
  }

  // ---------- 动作 ----------
  async function refresh() {
    const version = ++renderVersion;
    await loadAll(version, viewerIdOf(context));
  }

  async function selectViewer(userId) {
    if (local.selectedViewerId === userId) return;
    local.selectedViewerId = userId;
    local.viewerDetail = null; local.viewerError = '';
    const version = renderVersion;
    // 选择条即时更新选中态（不整页重建，保留滚动位置）。
    const seg = $('#privacyViewerSeg');
    if (seg) seg.querySelectorAll('[data-privacy-viewer]').forEach(node => {
      const active = node.getAttribute('data-privacy-viewer') === userId;
      node.classList.toggle('is-active', active);
      node.setAttribute('aria-checked', String(active));
    });
    // 公开访客视角来自 overview 本身（无 /view/public 端点）。
    const viewers = (local.overview && local.overview.viewers) || [];
    if (isPublicViewer(viewers.find(v => v.id === userId))) { paintViewer(); return; }
    await loadViewer(version, viewerIdOf(context), userId);
  }

  async function openPreview(requestId) {
    const req = local.requests && (local.requests.incoming || []).find(r => r.id === requestId);
    local.preview = {
      requestId, data: null, loading: true, error: '', deciding: false,
      months: req && (req.months === 3 || req.months === 6) ? req.months : 6,
      // 「包含分类合计」默认关：即使申请方要了，也由所有者显式确认。
      includeCategories: false,
      duration: '30d',
    };
    paint();
    await fetchPreview();
  }

  async function fetchPreview() {
    const p = local.preview;
    if (!p) return;
    const version = renderVersion;
    const viewerId = viewerIdOf(context);
    const stale = () => identityGuard(version, viewerId)() || local.preview !== p;
    p.loading = true; p.error = '';
    paintPreview();
    try {
      const query = `?includeCategories=${p.includeCategories ? 'true' : 'false'}&months=${p.months}`;
      const data = await privacyFetch(`/api/privacy/requests/${encodeURIComponent(p.requestId)}/preview${query}`);
      if (stale()) return;
      p.data = data;
    } catch (error) {
      if (stale()) return;
      p.error = error.message;
    }
    p.loading = false;
    if (!stale()) paintPreview();
  }

  async function decide(decision) {
    const p = local.preview;
    if (!p || p.deciding) return;
    const version = renderVersion;
    const viewerId = viewerIdOf(context);
    p.deciding = true; p.error = '';
    paintPreview();
    try {
      const body = { decision };
      if (decision === 'approve') {
        body.duration = p.duration;
        body.includeCategories = p.includeCategories;
        body.months = p.months;
        // 审批锚定确认：提交预览所见的确切月份/币种，服务器批准时刻重算
        // 若范围漂移（跨月/时区变更）返回 409 PREVIEW_RANGE_CHANGED 要求重看。
        if (p.data && Array.isArray(p.data.months)) body.previewMonths = p.data.months;
        if (p.data && p.data.currency) body.previewCurrency = p.data.currency;
      }
      await privacyFetch(`/api/privacy/requests/${encodeURIComponent(p.requestId)}/decision`, { method: 'POST', body: JSON.stringify(body) });
      if (identityGuard(version, viewerId)()) return;
      local.preview = null;
      toast(t(decision === 'approve' ? 'privacy.preview.approved' : 'privacy.preview.rejected'));
      await refresh();
    } catch (error) {
      if (identityGuard(version, viewerId)() || local.preview !== p) return;
      p.deciding = false;
      p.error = error.message;
      paintPreview();
    }
  }

  function openRequestForm(ownerId) {
    local.form = { ownerId, reason: '', months: 6, currency: 'CNY', includeCategories: false, sending: false, error: '' };
    paint();
    const input = $('#privacyReason');
    if (input) input.focus();
  }

  async function sendRequest() {
    const f = local.form;
    if (!f || f.sending) return;
    const reason = f.reason.trim();
    if (!reason) { f.error = t('privacy.request.reason.required'); paint(); return; }
    if (reasonLength(reason) > 200) { f.error = t('privacy.request.reason.toolong'); paint(); return; }
    const version = renderVersion;
    const viewerId = viewerIdOf(context);
    f.sending = true; f.error = '';
    paint();
    try {
      await privacyFetch('/api/privacy/requests', { method: 'POST', body: JSON.stringify({ ownerId: f.ownerId, reason, currency: f.currency, months: f.months, includeCategories: f.includeCategories }) });
      if (identityGuard(version, viewerId)()) return;
      local.form = null;
      toast(t('privacy.request.sent'));
      await refresh();
    } catch (error) {
      if (identityGuard(version, viewerId)() || local.form !== f) return;
      f.sending = false;
      f.error = error.code === 'PENDING_EXISTS' ? (error.message || t('privacy.request.pendingexists')) : error.message;
      paint();
    }
  }

  async function withdrawRequest(requestId) {
    const version = renderVersion;
    const viewerId = viewerIdOf(context);
    try {
      await privacyFetch(`/api/privacy/requests/${encodeURIComponent(requestId)}/withdraw`, { method: 'POST' });
      if (identityGuard(version, viewerId)()) return;
      await refresh();
    } catch (error) {
      if (identityGuard(version, viewerId)()) return;
      toast(error.message);
    }
  }

  async function openGrant(grantId) {
    if (local.busyGrant) return;
    const version = renderVersion;
    const viewerId = viewerIdOf(context);
    local.busyGrant = grantId;
    delete local.grantErrors[grantId];
    paint();
    try {
      const data = await privacyFetch(`/api/privacy/grants/${encodeURIComponent(grantId)}/open`, { method: 'POST' });
      if (identityGuard(version, viewerId)()) return;
      local.busyGrant = '';
      local.opened[grantId] = { summary: data.summary, openedAt: data.openedAt, ownerHomeCurrency: data.ownerHomeCurrency || null };
      // 打开会改变 grant 状态（day 型 consumed）：重取权威清单。
      await refresh();
    } catch (error) {
      if (identityGuard(version, viewerId)()) return;
      local.busyGrant = '';
      local.grantErrors[grantId] = error.message;
      if (error.status === 410 || error.status === 409) {
        // 失效/已消费：清除可能残留的旧汇总，再刷新权威状态。
        delete local.opened[grantId];
        try { await refresh(); } catch { /* 刷新失败保留行内错误 */ }
        local.grantErrors[grantId] = error.message;
      }
      paint();
    }
  }

  async function revokeGrant(grantId) {
    if (local.busyGrant) return;
    const version = renderVersion;
    const viewerId = viewerIdOf(context);
    local.busyGrant = grantId;
    paint();
    try {
      await privacyFetch(`/api/privacy/grants/${encodeURIComponent(grantId)}/revoke`, { method: 'POST' });
      if (identityGuard(version, viewerId)()) return;
      local.busyGrant = '';
      delete local.opened[grantId];
      toast(t('privacy.sharing.revoked'));
      await refresh();
    } catch (error) {
      if (identityGuard(version, viewerId)()) return;
      local.busyGrant = '';
      local.grantErrors[grantId] = error.message;
      paint();
    }
  }

  async function revokeShare(token) {
    if (local.revokingShare) return;
    const version = renderVersion;
    const viewerId = viewerIdOf(context);
    local.revokingShare = token;
    paint();
    try {
      await privacyFetch(`/api/report-shares/${encodeURIComponent(token)}`, { method: 'DELETE' });
      if (identityGuard(version, viewerId)()) return;
      local.revokingShare = '';
      toast(t('privacy.sharing.revoked'));
      await refresh();
    } catch (error) {
      if (identityGuard(version, viewerId)()) return;
      local.revokingShare = '';
      toast(error.message);
      paint();
    }
  }

  async function unshareOrgAccount(key) {
    if (local.unsharingOrg) return;
    const [orgId, accountId] = String(key).split('|');
    if (!orgId || !accountId) return;
    const version = renderVersion;
    const viewerId = viewerIdOf(context);
    local.unsharingOrg = key;
    paint();
    try {
      await privacyFetch(`/api/organizations/${encodeURIComponent(orgId)}/unshare`, { method: 'POST', body: JSON.stringify({ accountId }) });
      if (identityGuard(version, viewerId)()) return;
      local.unsharingOrg = '';
      toast(t('privacy.sharing.revoked'));
      await refresh();
    } catch (error) {
      if (identityGuard(version, viewerId)()) return;
      local.unsharingOrg = '';
      toast(error.message);
      paint();
    }
  }

  // 偏好保存：GET 权威 revision → PUT 带 expectedRevision；409 冲突时
  // 刷新重试一次（合并服务端最新值后重放本次开关意图），仍冲突则提示。
  async function savePref(key, value) {
    if (local.prefsSaving) return;
    const version = renderVersion;
    const viewerId = viewerIdOf(context);
    const stale = identityGuard(version, viewerId);
    local.prefsSaving = key; local.prefsError = ''; local.prefsConflict = false;
    paint();
    try {
      if (local.prefsRevision === null || local.prefsRevision === undefined) {
        const fresh = await privacyFetch('/api/privacy/preferences');
        if (stale()) return;
        local.prefs = { ...fresh.preferences };
        local.prefsRevision = fresh.expectedRevision;
      }
      const attempt = async () => {
        // PUT 契约（server/services/privacy.mjs validatePreferencesPayload）：
        // 平铺 {photo?,currency?,settled?,expectedRevision}，只送本次改动键。
        return privacyFetch('/api/privacy/preferences', { method: 'PUT', body: JSON.stringify({ [key]: value, expectedRevision: local.prefsRevision }) });
      };
      let saved;
      try { saved = await attempt(); }
      catch (error) {
        if (!(error.status === 409 && error.code === 'REVISION_CONFLICT')) throw error;
        if (stale()) return;
        // 冲突：刷新权威后重试一次，并提示用户。
        local.prefsConflict = true;
        const fresh = await privacyFetch('/api/privacy/preferences');
        if (stale()) return;
        local.prefs = { ...fresh.preferences };
        local.prefsRevision = fresh.expectedRevision;
        saved = await attempt();
      }
      if (stale()) return;
      local.prefs = { ...saved.preferences };
      local.prefsRevision = saved.expectedRevision;
      local.prefsSaving = '';
      paint();
    } catch (error) {
      if (stale()) return;
      local.prefsSaving = '';
      local.prefsError = error.message;
      // 失败回读权威（开关回弹到真实值，不假装已保存）。
      try {
        const fresh = await privacyFetch('/api/privacy/preferences');
        if (!stale()) { local.prefs = { ...fresh.preferences }; local.prefsRevision = fresh.expectedRevision; }
      } catch { /* 回读失败保留当前展示与错误 */ }
      paint();
    }
  }

  // ---------- mount：页面根委托（render 重建内容零重复绑定） ----------
  function mount(root) {
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#privacyView') : null);
    if (!pageRoot) return [];
    const onClick = async event => {
      if (disposed) return;
      const button = event.target.closest ? event.target.closest('button') : null;
      if (!button) return;
      const d = button.dataset;
      try {
        if (d.privacyViewer) { await selectViewer(d.privacyViewer); return; }
        if (d.privacyRequest) { openRequestForm(d.privacyRequest); return; }
        if (d.privacyPreview) { await openPreview(d.privacyPreview); return; }
        if (d.privacyPreviewRetry) { local.preview = local.preview || { requestId: d.privacyPreviewRetry, months: 6, includeCategories: false, duration: '30d' }; await fetchPreview(); return; }
        if (d.privacyPreviewMonths) {
          if (local.preview && !local.preview.deciding) { local.preview.months = Number(d.privacyPreviewMonths) === 3 ? 3 : 6; await fetchPreview(); }
          return;
        }
        if (d.privacyDuration) {
          if (local.preview && !local.preview.deciding) { local.preview.duration = d.privacyDuration; paintPreview(); }
          return;
        }
        if (d.privacyFormMonths) {
          if (local.form && !local.form.sending) {
            local.form.months = Number(d.privacyFormMonths) === 3 ? 3 : 6;
            const reason = $('#privacyReason'); if (reason) local.form.reason = reason.value;
            paint();
          }
          return;
        }
        if (d.privacyWithdraw) { await withdrawRequest(d.privacyWithdraw); return; }
        if (d.privacyOpen) { await openGrant(d.privacyOpen); return; }
        if (d.privacyRevoke) { await revokeGrant(d.privacyRevoke); return; }
        if (d.privacyShareRevoke) { await revokeShare(d.privacyShareRevoke); return; }
        if (d.privacyOrgUnshare) { await unshareOrgAccount(d.privacyOrgUnshare); return; }
        if (d.view) return; // 壳级委托（actions-legacy）处理 data-view 导航
        if (button.id === 'privacyRefresh' || button.id === 'privacyRetry' || button.id === 'privacyActivityRetry' || button.id === 'privacyPrefsRetry') { await refresh(); return; }
        if (button.id === 'privacyApprove') { await decide('approve'); return; }
        if (button.id === 'privacyReject') { await decide('reject'); return; }
        if (button.id === 'privacySendRequest') {
          const reason = $('#privacyReason'); if (reason && local.form) local.form.reason = reason.value;
          await sendRequest();
          return;
        }
        if (button.id === 'privacyCancelRequest') { local.form = null; paint(); return; }
      } catch (error) {
        toast(error.message || t('msg.operationfailed'));
      }
    };
    const onChange = async event => {
      if (disposed) return;
      const target = event.target;
      if (!target) return;
      if (target.id === 'privacyPreviewCats' && local.preview && !local.preview.deciding) {
        local.preview.includeCategories = Boolean(target.checked);
        await fetchPreview();
        return;
      }
      if (target.id === 'privacyFormCats' && local.form) { local.form.includeCategories = Boolean(target.checked); return; }
      if (target.id === 'privacyFormCurrency' && local.form) { local.form.currency = String(target.value || 'CNY'); return; }
      const prefKey = target.getAttribute && target.getAttribute('data-privacy-pref');
      if (prefKey && ['photo', 'currency', 'settled'].includes(prefKey)) {
        await savePref(prefKey, Boolean(target.checked));
      }
    };
    const onInput = event => {
      if (disposed) return;
      const target = event.target;
      if (target && target.id === 'privacyReason' && local.form) {
        local.form.reason = target.value;
        const count = $('#privacyReasonCount');
        if (count) count.textContent = `${reasonLength(target.value)}/200`;
      }
    };
    pageRoot.addEventListener('click', onClick);
    pageRoot.addEventListener('change', onChange);
    pageRoot.addEventListener('input', onInput);
    const cleanup = () => {
      pageRoot.removeEventListener('click', onClick);
      pageRoot.removeEventListener('change', onChange);
      pageRoot.removeEventListener('input', onInput);
    };
    cleanups.push(cleanup);
    return [cleanup];
  }

  async function render() {
    await refresh();
  }

  function unmount() {
    disposed = true;
    // 离页即清本会话已打开汇总：一次查看仅限当次在页显示，离页/换号后
    // 不复显（重建实例时 local.opened 全新为空）。
    local.opened = {};
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  // 申请表单有未发送草稿：离开视图前 controller.confirmDraftLeave 确认。
  function hasDraft() { return Boolean(local.form && local.form.reason && local.form.reason.trim()); }

  return { id: 'privacy', mount, render, unmount, hasDraft, local };
}