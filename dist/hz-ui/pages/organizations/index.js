// =========================================================
// pages/organizations/ — 组织（账户共享）页（hz-ui-app.js :2951-3292 迁入）
//
// 迁移范围（本文件）：
//  - orgFetch（:2951-2956）经适配层 legacy-adapter.js 复用（不重写）——
//    本页经 window.QingZhangHzAppPages.orgFetch 转发（迁移控制器注入）。
//  - renderOrganizations（:2961-3030，async 多段：list → detail/visible →
//    renderOrgTab）+ renderOrgTab（:3032-3116）模板逐字迁入，含 §2 规则 6
//    的防串页版本号（每次 render 入口 ++renderVersion，await 后丢弃过期）。
//  - orgCreate / orgShareFieldsHtml / orgSharePermissionFields /
//    orgSharingTargets / orgSharingSettings / orgSubmitSharing /
//    orgApplyShareFields / bindOrgSharePreview / orgSaveSharing /
//    orgShareNewPrompt / orgRemoveMember /
//    orgDetailLabel（:3117-3292）：编辑器/确认框动作仍在闭包
//    （editor-modal 是批次 2 范围）——经 window.QingZhangHzAppPages.* 转发
//    （迁移控制器注入前 no-op，记入 remaining）。
//  - orgMode（跨页共享，orgMode.tab）：兼容批次闭包持权威；本页经
//    window.QingZhangHzAppPages.orgMode 读写（迁移控制器注入的代理）。
//  - 页面事件：data-org-tab/data-org-select/data-org-accept/data-org-decline/
//    data-org-edit-share/data-org-unshare/data-org-remove、orgRefresh/orgCreate/
//    orgLeave/orgShareNew/orgInvite/orgAnalyze（原 handleAction :4615-4710）
//    迁页面根委托，动作经桥转发闭包实现（orgFetch 序列与请求体不改）。
//
// §7 零相对依赖：不 import 兄弟模块；依赖来自 window.QingZhang* 与注入 context。
// 例外（与 insights/money-flows 等批次同模式）：本页私有的会话级只读快照
// 子模块 snapshot.js（stale-while-revalidate 的存储半边，纯函数 + 注入
// storage，不依赖任何兄弟页面/应用模块）。
// =========================================================

import { createOrgSnapshotStore, buildOverviewSnapshot } from './snapshot.js';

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
function localeOf() { return host().QingZhangI18n ? host().QingZhangI18n.localeOf() : 'zh-CN'; }
function orgFetch(path, options) { const b = bridge(); return b.orgFetch ? b.orgFetch(path, options) : Promise.reject(Error('组织请求失败（适配层未注入）')); }
function renderKpi(kpi) {
  const b = bridge();
  if (b.chart && typeof b.chart.renderKpi === 'function') return b.chart.renderKpi(kpi);
  return '';
}
function orgError(message) {
  const el = typeof document !== 'undefined' ? document.querySelector('#orgError') : null;
  if (el) { el.textContent = String(message || ''); el.hidden = !message; }
}
function orgModeOf() {
  const b = bridge();
  return b.orgMode || { enabled: false, current: null, detail: null, visible: null, tab: 'overview', orgCount: null };
}
function orgUserId() {
  const flags = syncFlags();
  return flags.localDevMode ? (host().QingZhangLocalDevAuth?.currentUser()?.id || null) : (host().QingZhangAuth?.currentUser()?.id || null);
}
function syncFlags() {
  const holder = host().QingZhangHzAppRouter;
  return (holder && holder.store ? holder.store.getSyncFlags() : {}) || {};
}

// ---------- 会话级只读快照（stale-while-revalidate） ----------
// 存储半边见 ./snapshot.js。绑定 = 已验证 userId + 环境 + 稳定会话 id +
// orgId；全部同步取自当前 auth 会话快照（getSession），绝不异步取令牌
// （刷新会拖慢预览），也绝不持久化令牌或其散列。个人账本设备缓存开关
// 不门控本快照（settings/data.js cache.note 口径）。
const orgSnapshots = createOrgSnapshotStore();
function snapshotAllowed(context) {
  // 金额隐藏偏好（qzcoffer-settings.hideAmounts）视作设备隐私意愿：
  // 开启时不读不写快照；真实渲染路径不受影响。
  try {
    const store = context && context.store;
    const settings = store && typeof store.getSettings === 'function' ? store.getSettings() : null;
    if (settings && settings.hideAmounts === true) return false;
  } catch { /* 读取失败按允许 */ }
  return true;
}
// cloud 会话 token 的 session_id claim（Supabase 签发、服务端已验证的
// 会话标识；这里只做本地解码取 id 区分会话，不作认证用，token 不落盘）。
function cloudSessionId(session) {
  try {
    const payload = String(session?.access_token || '').split('.')[1];
    if (!payload) return null;
    const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    const sid = typeof claims.session_id === 'string' && claims.session_id ? claims.session_id : null;
    return sid && claims.sub === session?.user?.id ? sid : null;
  } catch { return null; }
}
// 同步取当前绑定；仅在 authActive 且 store.currentUserId 与会话用户一致
// 时成立（登出/切换中/会话不匹配 → null，不读不写快照）。orgId 可空（指针）。
function snapshotBinding(context, orgId) {
  const flags = syncFlags();
  if (!flags.authActive) return null;
  const cloud = !flags.localDevMode && flags.syncMode === 'cloud';
  const auth = cloud ? host().QingZhangAuth : host().QingZhangLocalDevAuth;
  let session = null;
  try { session = auth && typeof auth.getSession === 'function' ? auth.getSession() : null; } catch { session = null; }
  const userId = session?.user?.id || null;
  if (!userId || (flags.currentUserId && flags.currentUserId !== userId)) return null;
  const sessionId = cloud ? cloudSessionId(session) : (typeof session.sessionId === 'string' && session.sessionId ? session.sessionId : null);
  if (!sessionId) return null;
  return { userId, env: cloud ? 'cloud' : 'localdev', sessionId, orgId: orgId || null };
}
const sameIdentity = (a, b) => Boolean(a && b && a.userId === b.userId && a.env === b.env && a.sessionId === b.sessionId);
// 结构化 status 判定（orgFetch 错误对象带数字 status；不匹配文案字符串）。
const statusOf = error => (error && Number.isInteger(error.status) ? error.status : null);
const ACCESS_LOST_STATUSES = new Set([401, 403, 404]);

// 只读预览：上次成功概览的显示字段 + 「更新中」提示。仅供显示——
// 不渲染任何写操作/分析入口，不写 orgMode.detail/visible，不生成
// analysisScope（写操作与分析必须等真实数据落地）。
function renderOrgSnapshotPreview(preview, { updating = true } = {}) {
  const cards = (preview.sharings || []).map(s => `
    <article class="hz-card" style="display:flex;flex-direction:column;gap:10px">
      <span class="hz-scope hz-scope--shared"><span class="hz-i hz-i--users" aria-hidden="true"></span>${esc(s.currency)} · ${esc(s.ownerEmail||t('role.member'))} ${T().lang()==='en'?'shares':'共享'}</span>
      <strong style="font:600 17px/24px var(--font-sans)">${esc(s.accountName)}</strong>
      <span class="hz-amount figure-lg" style="font-size:24px;line-height:30px">${s.balanceVisibility==='visible'&&typeof s.balance==='number'?money(s.balance, s.currency):t('org.balhidden')}</span>
      <p class="small hz-muted" style="margin:0">${T().lang()==='en'?'Details: ':''}${orgDetailLabel(s.detailVisibility)}${s.detailVisibility==='filtered'?'（' + (s.filterMode==='existing'?t('org.onlyexisting'):t('org.share.future'))+'）':''}</p>
    </article>`).join('');
  return `
    <div id="orgSnapshotPreview" style="display:flex;flex-direction:column;gap:14px"${updating?' aria-busy="true"':''}>
      <p class="small hz-muted" id="orgStaleNote" role="status" style="margin:0;display:flex;align-items:center;gap:6px"${updating?'':' hidden'}><span class="hz-i hz-i--refresh-cw hz-i--sm" aria-hidden="true"></span>${t('org.snapshot.updating')}</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr));gap:16px">
        ${cards || `<div class="qz-empty" style="grid-column:1/-1">${t('org.members.empty')}</div>`}
      </div>
      <p class="small hz-muted" style="margin:0">${t('org.snapshot.note')}</p>
    </div>`;
}

// ---------- orgDetailLabel（:3031） ----------
function orgDetailLabel(visibility) { return visibility==='all'?t('org.visibility.all'):visibility==='filtered'?t('org.visibility.filtered'):t('org.visibility.none'); }

// ---------- renderOrgTab（:3032-3116 模板逐字迁入） ----------
function renderOrgTabBody(orgMode) {
  const content = $('#orgTabContent');
  if (!content) return;
  const { detail, visible, tab } = orgMode;
  if (!detail) { content.innerHTML = ''; return; }
  const me = orgUserId();
  const isAdmin = (detail.members||[]).some(m => m.userId===me && m.role==='admin');
  if (tab === 'overview') {
    const groups = (detail.sharings||[]).map(s => ({ s, item: (visible.accounts||[]).find(a => a.ownerId===s.ownerId && a.account && a.account.id===s.accountId) }));
    content.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr));gap:16px">
        ${groups.length ? groups.map(({ s, item }) => `
          <article class="hz-card" style="display:flex;flex-direction:column;gap:10px">
            <span class="hz-scope hz-scope--shared"><span class="hz-i hz-i--users" aria-hidden="true"></span>${esc(s.currency)} · ${esc(s.ownerEmail||t('role.member'))} ${T().lang()==='en'?'shares':'共享'}</span>
            <strong style="font:600 17px/24px var(--font-sans)">${esc(s.accountName)}</strong>
            <span class="hz-amount figure-lg" style="font-size:24px;line-height:30px">${s.balanceVisibility==='visible'&&item?money(item.balance, s.currency):t('org.balhidden')}</span>
            <p class="small hz-muted" style="margin:0">${T().lang()==='en'?'Details: ':''}${orgDetailLabel(s.detailVisibility)}${s.detailVisibility==='filtered'?'（' + (s.filterMode==='existing'?t('org.onlyexisting'):t('org.share.future'))+'）':''}${item?` · ${esc(T().lang()==='en'?`${item.rows.length} visible`:`可见 ${item.rows.length} 笔`)}`:''}</p>
            ${s.ownerId===me?`<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:auto">
              <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-org-edit-share="${esc(s.accountId)}">${t('org.members.adjust')}</button>
              <button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-org-unshare="${esc(s.accountId)}">${t('org.members.stop')}</button>
            </div>`:''}
          </article>`).join('') : `<div class="qz-empty" style="grid-column:1/-1">${t('org.members.empty')}</div>`}
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="hz-btn hz-btn--secondary" type="button" id="orgShareNew"><span class="hz-i hz-i--share-2" aria-hidden="true"></span>${t('org.share.new')}</button>
        ${isAdmin?`<button class="hz-btn hz-btn--secondary" type="button" id="orgInvite"><span class="hz-i hz-i--user-plus" aria-hidden="true"></span>${t('org.members.invite')}</button>`:''}
        <button class="hz-btn hz-btn--ghost" type="button" id="orgAnalyze"><span class="hz-i hz-i--chart-pie" aria-hidden="true"></span>${T().lang()==='en'?'Analyze visible entries':'分析可见交易'}</button>
      </div>`;
  } else if (tab === 'transactions') {
    const rows = (visible.rows||[]).slice().sort((a,b) => (b.time||'').localeCompare(a.time||''));
    content.innerHTML = rows.length ? `
      <div class="hz-tablewrap">
        <table class="hz-table">
          <thead><tr><th>${t('tx.col.txncat')}</th><th>${t('tx.col.date')}</th><th>${T().lang()==='en'?'Account / sharer':'账户 / 共享者'}</th><th class="is-num">${t('tx.col.amount')}</th></tr></thead>
          <tbody>
            ${rows.slice(0, 200).map(row => {
              const flow = row.flow || (row.amount>0?'income':'expense');
              const amountCls = flow==='income'?' hz-amount--in':'';
              const sign = flow==='income'?'+':row.amount<0?MINUS:'+';
              return `<tr>
                <td><strong style="font-weight:600">${esc(row.merchant)}</strong><span class="small hz-muted" style="display:block">${esc(row.category||t('common.unclassified'))}</span></td>
                <td>${esc(row.date)}<span class="small hz-muted" style="display:block">${esc((row.time||'').slice(11))}</span></td>
                <td>${esc(row.account||'')}${row.sharedBy?`<span class="small hz-muted" style="display:block">${esc(row.sharedBy)}</span>`:''}</td>
                <td class="is-num"><span class="hz-amount${amountCls}">${sign}${money(Math.abs(row.amount), row.currency||'CNY')}</span></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
      ${rows.length>200?`<p class="small hz-muted" style="margin:0">${esc(t('org.visible.recent', {n: rows.length}))}</p>`:''}` : `<div class="qz-empty">${t('org.visible.none')}</div>`;
  } else {
    const mySharings = (detail.sharings||[]).filter(s => s.ownerId===me);
    content.innerHTML = `
      <section class="hz-card hz-card--flush" style="padding:2px 20px" aria-labelledby="orgMembersH">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 2px 4px"><h2 class="heading" id="orgMembersH">${T().lang()==='en'?'Members':'成员'}</h2><span class="small hz-muted">${(detail.members||[]).length} ${T().lang()==='en'?'people':'人'}</span></div>
        ${(detail.members||[]).map(m => `<div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--line)">
          <span class="hz-avatar hz-avatar--sm">${esc((m.email||'U').slice(0,1).toUpperCase())}</span>
          <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px">
            <strong style="font:600 15px/20px var(--font-sans)">${esc(m.email)}</strong>
            <span class="small hz-muted">${m.role==='admin'?t('role.admin'):t('role.member')} · ${m.status==='active'?t('status.active'):t('status.waiting')}${m.joinedAt?` · ${esc(new Date(m.joinedAt).toLocaleDateString(localeOf()))}`:''}</span>
          </div>
          ${isAdmin&&m.userId!==me?`<button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-org-remove="${esc(m.userId)}">${t('common.remove')}</button>`:m.userId===me?`<button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" id="orgLeave">${t('org.leave')}</button>`:''}
        </div>`).join('')}
      </section>
      <section class="hz-card hz-card--flush" style="padding:2px 20px" aria-labelledby="orgShareH">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 2px 4px"><h2 class="heading" id="orgShareH">${t('org.members.mine')}</h2><span class="small hz-muted">${mySharings.length} ${T().lang()==='en'?'accounts':'个'}</span></div>
        ${mySharings.length ? mySharings.map(s => `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--line)">
          <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px">
            <strong style="font:600 15px/20px var(--font-sans)">${esc(s.accountName)}</strong>
            <span class="small hz-muted">${T().lang()==='en'?'Details':'明细'} ${orgDetailLabel(s.detailVisibility)} · ${T().lang()==='en'?'balance':'余额'} ${s.balanceVisibility==='visible'?t('org.visibility.visible.short'):t('org.visibility.none.short')} · ${s.filterMode==='existing'?t('org.onlyexisting'):t('org.share.future2')}</span>
          </div>
          <div style="display:flex;gap:6px">
            <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-org-edit-share="${esc(s.accountId)}">${t('common.adjust')}</button>
            <button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-org-unshare="${esc(s.accountId)}">${t('common.stop')}</button>
          </div>
        </div>`).join('') : `<p class="small hz-muted" style="padding:12px 0;margin:0">${t('org.share.mine.empty')}</p>`}
        <div style="padding:12px 0"><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="orgShareNew"><span class="hz-i hz-i--plus hz-i--sm" aria-hidden="true"></span>${t('org.share.new')}</button></div>
      </section>
      ${detail.inviteCode?`<section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="orgInviteH">
        <h2 class="heading" id="orgInviteH">${t('org.invitecode')}</h2>
        <span class="hz-address"><span>${esc(detail.inviteCode)}</span></span>
        <p class="small hz-muted" style="margin:0">${t('org.create.codehint')}</p>
      </section>`:''}`;
  }
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  const local = {}; // orgMode（含 tab）跨页共享：读桥注入的 orgMode 代理。
  let disposed = false;
  let renderVersion = 0;
  const cleanups = [];
  const b = () => bridge();

  // ---------- renderOrganizations（:2961-3030；§2 规则 6 版本号防串页） ----------
  // SWR 增量：有有效快照时先渲染只读预览 + 「更新中」，后台照常整段
  // list → detail/visible；期间预览保留；全部成功后原子替换真实数据并
  // 刷新快照。无快照（冷加载）路径与既有行为完全一致。
  async function renderOrganizationsBody(version, isStale, params = {}) {
    const body = $('#organizationsBody');
    if (!body) return;
    const orgMode = orgModeOf();
    local.analysisScope = null;
    const viewerId = orgUserId();
    if (!orgMode.enabled) {
      body.innerHTML = `<div class="qz-empty">${t('org.notenabled')}</div>`;
      return;
    }
    const allowed = snapshotAllowed(context);
    if (!allowed) orgSnapshots.clearAll();
    // 身份绑定同步取自当前会话快照（无 IO）。identity 可为 null（未登录/
    // 旧版会话无稳定 sid）：只禁用快照读写，真实加载渲染照常。每个 await
    // 后复核：有 identity 时比对完整绑定；无 identity 时仍比对 viewerId
    //（无 sid 降级路径下异步结果不得串用户）。
    const identity = snapshotBinding(context, null);
    const identityUnchanged = () => identity
      ? sameIdentity(identity, snapshotBinding(context, null))
      : orgUserId() === viewerId;
    // 目标社区：路由 orgId 参数优先 → orgMode.current → 本会话最近社区
    // 指针（裸 #/organizations 刷新时 list 未返回也能预览上次社区）。
    const requestedOrgId = typeof params.orgId === 'string' && params.orgId ? params.orgId : null;
    if (requestedOrgId) orgMode.current = requestedOrgId;
    if (!orgMode.current && identity && allowed) orgMode.current = orgSnapshots.loadLastOrgId(identity);
    const targetOrgId = orgMode.current || null;
    const binding = identity && targetOrgId ? { ...identity, orgId: targetOrgId } : null;
    const readPreview = bind => {
      if (!bind || !allowed) return null;
      const stored = orgSnapshots.load(bind);
      return stored ? stored.overview : null;
    };
    let preview = readPreview(binding);
    body.innerHTML = `<p class="qz-formerror" id="orgError" role="alert" hidden></p>${preview ? `<div class="qz-viewbody" id="orgMain">${renderOrgSnapshotPreview(preview)}</div>` : `<div class="qz-viewbody" id="orgContent"><div class="qz-empty">${t('org.loading')}</div></div>`}`;
    let list;
    try { list = await orgFetch('/api/organizations'); }
    catch (e) {
      if (isStale() || !identityUnchanged()) return;
      if (ACCESS_LOST_STATUSES.has(statusOf(e))) {
        // list 401/403/404 = 会话/权限失效：立即清 DOM 预览与该用户会话
        // 下全部社区快照（不只当前社区）。
        if (identity) orgSnapshots.dropSession(identity);
        preview = null;
        body.innerHTML = `<p class="qz-formerror" id="orgError" role="alert" hidden></p>`;
      }
      orgError(e.message);
      if (preview) appendRetryToPreview(); // 网络/5xx：保留预览 + 重试
      return;
    }
    if (isStale() || !identityUnchanged()) return; // 旧响应/旧身份不得覆盖（§2 规则 6）
    orgError('');
    const invitations = list.invitations || [];
    const organizations = list.organizations || [];
    // Home「Your groups」卡片读取这里的结果：组织数随刷新更新。
    if (b().setOrgCount) b().setOrgCount(organizations);
    orgMode.orgCount = organizations;
    // fresh list 对账：删除本会话下已不在成员列表的社区快照（另一社区
    // 被撤权后不得再次预览）。
    if (identity) orgSnapshots.pruneToMembers(identity, organizations.map(o => o.id));
    if (binding && !organizations.some(o => o.id === binding.orgId)) preview = null;
    if (!orgMode.current && organizations.length) orgMode.current = organizations[0].id;
    // 目标社区已不在成员列表：回落第一个（与既有默认一致）。
    if (orgMode.current && organizations.length && !organizations.some(o => o.id === orgMode.current)) orgMode.current = organizations[0].id;
    if (!organizations.length) orgMode.current = null;

    // 邀请区 + 组织选择条 + 刷新/创建（真实 list 数据；模板与既有一致）。
    const chromeHtml = `
    ${invitations.length ? `<section class="hz-card" aria-label="${t('org.invites')}">
      ${invitations.map(inv => `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)">
        <div style="flex:1;min-width:200px"><strong style="font:600 15px/20px var(--font-sans)">${esc(inv.name)}</strong><span class="small hz-muted" style="display:block">${T().lang()==='en'?`invites you to join as ${inv.role==='admin'?'admin':'member'}`:`邀请你以${inv.role==='admin'?t('role.admin'):t('role.member')}身份加入`}</span></div>
        <div style="display:flex;gap:8px">
          <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-org-accept="${esc(inv.orgId)}">${t('common.join')}</button>
          <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-org-decline="${esc(inv.orgId)}">${t('org.reject')}</button>
        </div>
      </div>`).join('')}
    </section>` : ''}
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      ${organizations.length ? `<div class="hz-seg" role="radiogroup" aria-label="${t('org.pickorg')}">${organizations.map(o => `<button class="hz-seg__item${orgMode.current===o.id?' is-active':''}" type="button" role="radio" aria-checked="${orgMode.current===o.id}" data-org-select="${esc(o.id)}">${esc(o.name)}${o.role==='admin'?` · ${t('role.admin')}`:''}</button>`).join('')}</div>` : `<p class="small hz-muted" style="margin:0">${t('org.empty')}</p>`}
      <div style="margin-left:auto;display:flex;gap:8px">
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="orgRefresh"><span class="hz-i hz-i--refresh-cw hz-i--sm" aria-hidden="true"></span>${t('common.refresh')}</button>
        <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" id="orgCreate"><span class="hz-i hz-i--plus hz-i--sm" aria-hidden="true"></span>${t('org.create')}</button>
      </div>
    </div>`;
    const currentOrgId = orgMode.current;
    const currentBinding = identity && currentOrgId ? { ...identity, orgId: currentOrgId } : null;
    // list 返回不 blank：预览社区仍选中则原样保留，只补上方真实选择条。
    if (preview && currentOrgId !== (binding && binding.orgId)) preview = null;
    if (!preview && currentOrgId && currentOrgId !== (binding && binding.orgId)) preview = readPreview(currentBinding);
    body.innerHTML = `<p class="qz-formerror" id="orgError" role="alert" hidden></p>${chromeHtml}<div class="qz-viewbody" id="orgMain">${preview ? renderOrgSnapshotPreview(preview) : (currentOrgId && currentOrgId !== (binding && binding.orgId) ? `<div class="qz-empty">${t('org.loading')}</div>` : '')}</div>`;
    if (!currentOrgId) return;
    // 并发 detail/visible：任一权限拒绝（401/403/404）立即失效——不等
    // 另一个请求返回，也不被先到的网络错掩盖（Promise.all 短路会丢后到
    // 的权限错，故逐请求挂失效钩子）；渲染仍等两请求整体 settle。
    let accessLost = null;
    const onSegmentError = e => {
      const status = statusOf(e);
      if (!ACCESS_LOST_STATUSES.has(status)) return;
      if (!accessLost || status === 401) accessLost = e;
      if (isStale() || !identityUnchanged()) return;
      if (currentBinding) orgSnapshots.drop(currentBinding);
      if (status === 401 && identity) orgSnapshots.dropSession(identity);
      if (preview) { preview = null; const main = $('#orgMain'); if (main) main.innerHTML = ''; }
      orgError(e.message);
    };
    const detailPromise = orgFetch(`/api/organizations/${currentOrgId}`);
    // ?intent=view 仅在「成员主动打开」时携带（路由进入/切换社区/显式刷新
    // 按钮，params.intent='view'）；后台加载（保存后 rerenderAfterWrite、
    // SWR 快照刷新、HzUI 钩子重渲染等无 intent 的 render）不带——B 据此
    // 区分 organization-view 访问日志，后台不被描述为「某人打开」。
    // detail 是元数据不记，preview 端点不记。
    const explicitView = params.intent === 'view';
    const visiblePromise = orgFetch(`/api/organizations/${currentOrgId}/visible${explicitView ? '?intent=view' : ''}`);
    detailPromise.catch(onSegmentError);
    visiblePromise.catch(onSegmentError);
    let detail, visible;
    try {
      [detail, visible] = await Promise.all([detailPromise, visiblePromise]);
      if (isStale() || !identityUnchanged()) return; // 第二段 await 后同样检查
      orgMode.detail = detail; orgMode.visible = visible;
    } catch (e) {
      if (isStale() || !identityUnchanged()) return;
      if (accessLost) return; // 失效已在钩子内即时处理（清预览/快照/报错）
      orgError(e.message);
      if (preview) appendRetryToPreview(); // 网络/5xx：保留预览 + 重试
      return;
    }
    if (isStale() || !identityUnchanged() || accessLost) return;
    // 整段全部成功才写快照（最小显示字段）。权限减少以新响应覆盖：
    // sharings/可见性都来自本次 fresh 响应；空 sharings → 清除。
    if (currentBinding) {
      if (!snapshotAllowed(context)) orgSnapshots.drop(currentBinding);
      else if ((detail.sharings || []).length) orgSnapshots.save(currentBinding, buildOverviewSnapshot({ detail, visible }));
      else orgSnapshots.drop(currentBinding);
    }
    const rows = visible.rows || [];
    orgMode.tab ||= 'overview';
    local.analysisScope = { userId:viewerId, orgId:orgMode.current, name:detail.name, rows };
    const byCurrency = {};
    for (const t of rows) {
      const c = t.currency || 'CNY';
      byCurrency[c] = byCurrency[c] || {expense:0, income:0, count:0};
      const s = byCurrency[c];
      if (t.flow==='expense') { s.expense += -t.amount; s.count++; }
      else if (t.flow==='income') { s.income += t.amount; s.count++; }
    }
    const visibleBalances = (visible.accounts||[]).filter(a => a.balance !== null);
    const summaryKpis = [
      ...Object.entries(byCurrency).map(([c, s]) => renderKpi({ icon:'arrow-up-right', label:`${c} · ${T().lang()==='en'?'visible spending':'可见交易支出'}`, value:money(s.expense, c), foot:`${s.count} ${T().lang()==='en'?'visible':'笔可见'} · ${T().lang()==='en'?'income':'收入'} ${money(s.income, c)}` })),
      ...(visibleBalances.length ? Object.entries(visibleBalances.reduce((acc, a) => { acc[a.account.currency||'CNY'] = (acc[a.account.currency||'CNY']||0)+a.balance; return acc; }, {})).map(([c, total]) => renderKpi({ icon:'wallet', label:esc(t('org.overview.kpi', {c})), value:money(total, c), foot:esc(t('org.overview.kpifoot', {n: visibleBalances.length, hidden: (visible.accounts||[]).length>visibleBalances.length?esc(t('org.overview.kpifoothidden', {n: (visible.accounts||[]).length-visibleBalances.length})):''})) })) : []),
    ];
    const tabs = [['overview', t('org.tab.overview')],['transactions', t('org.tab.visible')],['members', t('org.tab.members')]];
    // 原子替换：预览（若有）在同一次 innerHTML 赋值中被真实数据整体换下。
    $('#orgMain').innerHTML = `
    <div class="hz-tabs" role="tablist" aria-label="${t('org.orginfo')}">
      ${tabs.map(([v, n]) => `<button class="hz-tab${orgMode.tab===v?' is-active':''}" type="button" role="tab" aria-selected="${orgMode.tab===v}" data-org-tab="${v}">${n}</button>`).join('')}
    </div>
    <span class="small hz-muted">${(visible.accounts||[]).length} ${T().lang()==='en'?'shared accounts':'个共享账户'} · ${rows.length} ${T().lang()==='en'?'visible entries':'笔可见交易'}</span>
    <div class="hz-kpis">${summaryKpis.join('') || renderKpi({ icon:'users', label:t('org.org'), value:t('org.visible.empty'), foot:t('org.visible.empty2') })}</div>
    <div class="qz-viewbody" id="orgTabContent"></div>`;
    renderOrgTabBody(orgMode);
  }

  // 失败路径的「重试」：附加在预览尾部（现有 hz-btn 风格），点击走
  // orgRefresh 同一入口（render({}) 先重画预览再后台刷新，不先空白）。
  function appendRetryToPreview() {
    const previewEl = $('#orgSnapshotPreview');
    if (!previewEl || $('#orgSnapshotRetry')) return;
    const note = $('#orgStaleNote');
    if (note) note.hidden = true; // 失败时不再宣称「更新中」
    const retry = document.createElement('button');
    retry.className = 'hz-btn hz-btn--secondary hz-btn--sm';
    retry.type = 'button';
    retry.id = 'orgSnapshotRetry';
    retry.innerHTML = `<span class="hz-i hz-i--refresh-cw hz-i--sm" aria-hidden="true"></span>${t('common.refresh')}`;
    previewEl.appendChild(retry);
  }

  function mount(root) {
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#organizationsBody') : null);
    if (!pageRoot) return [];
    // 路由进入本视图（controller.onNavigate 先 mount 后 render）：首次
    // 渲染视为成员主动打开（intent=view 记日志）；之后的后台重渲染不记。
    pendingExplicitView = true;
    // 页面根委托（原 handleAction org 族分支 :4615-4710 迁入；动作本体经桥
    // 转发闭包实现——orgFetch 序列/请求体不改，orgCreate/orgSaveSharing 等
    // 编辑器流程在闭包）。
    const onClick = async event => {
      if (disposed) return;
      const button = event.target.closest ? event.target.closest('button') : null;
      if (!button) return;
      const orgMode = orgModeOf();
      const d = button.dataset;
      try {
        // 选择器/重试/刷新：经路由导航（orgId 是选中社区的路由权威，
        // 与 detail/group 的 id 参数同模式；router.navigate 同 hash 幂等）。
        // navigate 缺席（vm 探针宿主）时退回直渲染。
        const goOrg = async orgId => {
          orgMode.current = orgId || null;
          // 切换社区 = 成员主动打开：置显式标记（同 hash 幂等导航也生效）。
          pendingExplicitView = true;
          if (!(orgId && context.navigate && context.navigate({ view: 'organizations', params: { orgId } }))) await render(orgId ? { orgId, intent: 'view' } : { intent: 'view' });
        };
        if (d.orgSelect) { await goOrg(d.orgSelect); return; }
        if (d.orgTab) { orgMode.tab = d.orgTab; renderOrgTabBody(orgMode); return; }
        if (d.orgAccept) {
          await orgFetch(`/api/organizations/${d.orgAccept}/join`, {method:'POST', body: JSON.stringify({})});
          await goOrg(d.orgAccept);
          if (b().orgShareNewPrompt) b().orgShareNewPrompt();
          return;
        }
        if (d.orgDecline) { await orgFetch(`/api/organizations/${d.orgDecline}/decline`, {method:'POST'}); await render({}); return; }
        if (d.orgEditShare) { if (b().orgSaveSharing) await b().orgSaveSharing(d.orgEditShare); return; }
        if (d.orgUnshare) { if (b().orgUnshare) await b().orgUnshare(d.orgUnshare); return; }
        if (d.orgRemove) { if (b().orgRemoveMember) b().orgRemoveMember(d.orgRemove); return; }
        if (button.id === 'orgCreate') { if (b().orgCreate) await b().orgCreate(); return; }
        if (button.id === 'orgRefresh' || button.id === 'orgSnapshotRetry') { await render({ intent: 'view' }); return; }
        if (button.id === 'orgLeave') {
          const leavingOrgId = orgMode.current || null;
          if (!leavingOrgId) return;
          // 页面内闭环（group 页 groupLeaveBtn 同模式）：不走 orgLeaveFlow
          // 桥——module 壳下闭包 orgMode.current 不同步（恒 null），桥会
          // POST /organizations/null/leave。确认 UI 优先闭包 askConfirm
          //（editorModal，与迁移前同视觉），缺席才退桥/运行时 askConfirm；
          // 全部缺席不执行（不得无确认直接 leave）。
          const legacyAsk = host().QingZhangHzAppLegacyActions?.askConfirm;
          const ask = typeof legacyAsk === 'function' ? legacyAsk : (b().askConfirm || host().QingZhangHzAppRuntime?.askConfirm);
          if (typeof ask !== 'function') return;
          const startIdentity = snapshotBinding(context, leavingOrgId);
          const startViewerId = orgUserId();
          ask(t('org.leave'), t('org.leavewarning'), async () => {
            // 确认时复核：用户/会话/当前社区仍匹配才执行，否则中止不落盘。
            const nowIdentity = snapshotBinding(context, leavingOrgId);
            const identityOk = startIdentity ? sameIdentity(startIdentity, nowIdentity) : orgUserId() === startViewerId;
            if (!identityOk || orgModeOf().current !== leavingOrgId) return;
            await orgFetch(`/api/organizations/${leavingOrgId}/leave`, {method:'POST'});
            if (nowIdentity) orgSnapshots.drop(nowIdentity);
            orgMode.current = null;
            if (!(context.navigate && context.navigate({ view: 'organizations', params: {} }))) await render({});
          });
          return;
        }
        if (button.id === 'orgShareNew') { if (b().orgSaveSharing) await b().orgSaveSharing(); return; }
        if (button.id === 'orgInvite') { if (b().orgInviteFlow) await b().orgInviteFlow(); return; }
        if (button.id === 'orgAnalyze') {
          const scope = local.analysisScope;
          if (!scope?.userId || scope.userId !== orgUserId() || scope.orgId !== orgMode.current) return;
          context.store.setRuntime({ orgAnalysis:scope, analysisBase:{} });
          if (!context.navigate({view:'insights'})) context.store.setRuntime({orgAnalysis:null});
          return;
        }
      } catch (error) {
        const bridgeToast = b().toast;
        if (bridgeToast) bridgeToast(error.message || t('msg.operationfailed'));
      }
    };
    pageRoot.addEventListener('click', onClick);
    const cleanup = () => pageRoot.removeEventListener('click', onClick);
    cleanups.push(cleanup);
    return [cleanup];
  }

  // 显式打开标记（一次性消费）：路由进入/切换社区/刷新按钮置位；
  // 每次 renderOrganizationsBody 读取后清除——后续后台重渲染（保存后
  // rerenderAfterWrite / HzUI 钩子 / SWR）不再带 intent=view。
  let pendingExplicitView = false;

  async function render(params) {
    const version = ++renderVersion;
    const isStale = () => version !== renderVersion || disposed;
    // params 缺席（HzUI 钩子 renderOrganizations()/闭包桥重渲染）时从
    // 路由取当前 orgId——路由是选中社区的权威（刷新/前进后退还原）。
    let effective = params;
    if (!effective || typeof effective.orgId !== 'string') {
      const current = context && typeof context.currentParams === 'function' ? context.currentParams() : null;
      effective = { ...(current || {}), ...(effective || {}) };
    }
    // intent 判定：params.intent='view'（goOrg/刷新按钮显式传入）或
    // 路由进入本视图的首次渲染（onNavigate → render(currentParams())，
    // 页面刚 mount）视为主动打开；其余为后台加载。
    const explicit = (effective && effective.intent === 'view') || pendingExplicitView;
    pendingExplicitView = false;
    await renderOrganizationsBody(version, isStale, { ...(effective || {}), intent: explicit ? 'view' : undefined });
  }

  function unmount() {
    disposed = true;
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() { return false; }

  return { id: 'organizations', mount, render, unmount, hasDraft, local, renderOrganizations: () => render({}), renderOrgTab: () => renderOrgTabBody(orgModeOf()), orgDetailLabel };
}
