// =========================================================
// pages/settings/family.js — Settings 家庭面板（kind=home 的群组）
//
// 数据契约（server/services/groups.mjs 真实端点，不发明字段/角色/接口）：
//  - GET /api/groups → { groups:[{id,name,kind,currency,memberCount,myRole,myNet}],
//    invitations:[{groupId,name,role,email}] }。仅 kind==='home' 的群组按家庭
//    展示（服务端真实字段是 kind，不是设计稿的 type）；非 home 群组绝不进本
//    面板。收到的邀请不带 kind、且邀请人未加入时无权读组详情（requireMembership
//    403），无法判定是否家庭 → 本面板不展示收到的邀请（接收由「一起记账」页负责）。
//  - POST /api/groups {name, kind:'home', currency} 新建家庭（服务端 KINDS 含
//    home；创建者即 admin；名称 1–40 字、币种 3 个大写字母，客户端同规则预校验）。
//  - GET /api/groups/:id → { members:[{userId,email,role,status,joinedAt}], myRole,
//    inviteCode(仅 admin) }。角色仅 admin/member（服务端真实角色）；status
//    active/pending（declined 已被服务端滤除）。
//  - POST /api/groups/:id/invite {email}（服务端仅 admin；固定授予 member 角色）
//    → {invited}。被邀请人登录后在「一起记账」页（pages/together/index.js）经
//    POST /api/groups/:id/join 接受，或经 /api/groups/join-with-code 用邀请码加入
//    —— 本面板产生的邀请与该接收流程同一端点、同一数据形状衔接。
//  - 儿童权限/儿童钱包：服务端无对应服务与端点 → 如实「未开通」，无假开关、假数据
//    （设计稿 Family.dc.html 的 Junior/Pocket money 区块按真实 API 取舍后不实现）。
//  - 云端与本地开发服务共用家庭接口。
//
// 面板契约：export createPanel(context) → { render(root), dispose() }。
//  - render(root) 可重复调用：先摘除旧容器/旧监听再新建渲染；草稿与加载态
//    存面板 local（重建后按 state 重画，输入不丢）。
//  - dispose() 摘除监听、移除容器节点、失效在途请求（loadSeq/opSeq 双 token：
//    晚到的旧响应不覆盖新状态）。
//  - context 仅使用 store / groupFetch（controllerContext 真实能力子集）；
//    取数口缺席 → 如实「未装配」降级。
// 「孩子（私人）」区：Round 2 起由专用模块 family-children.js 承载（本面板
// 只做挂载/卸载接线——专属宿主节点 data-family-kids-host，云面板不挂载，
// 因为 /api/family-kids 仅 localdev 提供）。旧「儿童权限与儿童钱包」卡的
// 语义保持不变：儿童账户/儿童钱包/儿童权限（junior accounts）服务端仍然
// 没有对应端点，如实「未开通」；孩子档案（家长侧零花钱/储蓄/请求记录）是
// 独立的真实功能，不是儿童账户。
// 双语：面板内 zh/en 字典（不改共享 i18n.js），语言每次渲染现取
// window.QingZhangI18n.lang()，缺席回落中文。模块无顶层副作用，Node 可直接 import。
// =========================================================

import { createChildrenSection } from './family-children.js';

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
function initialsOf(text) {
  return String(text || 'F').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || 'F';
}
// 服务端 invite 的邮箱规则（server/services/groups.mjs 同款）。
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// 币种候选：与 group 页新建弹层同一清单（服务端接受任意 3 个大写字母）。
const CURRENCIES = ['CNY', 'USD', 'EUR', 'HKD', 'JPY', 'GBP'];

// ---------- 面板私有双语文案（key 集合 zh/en 必须一致，回归钉死） ----------
const zh = {
  'fam.title': '家庭',
  'fam.subtitle': '新建家庭、查看成员与角色，并向家人发起邀请。发出的邀请会在对方登录后出现在其「一起记账」页。',
  'fam.cloud.title': '分账后端未接通',
  'fam.cloud.text': '当前部署未启用家庭分账服务。',
  'fam.fetch.unavailable': '群组取数口未装配，无法读取群组数据。',
  'fam.loading': '正在读取群组数据…',
  'fam.load.error': '群组数据读取失败：{message}',
  'fam.retry': '重试',
  'fam.create.title': '新建家庭',
  'fam.create.note': '家庭与旅行、活动等其他分账群组分开保存，互不混杂。',
  'fam.name.label': '家庭名称',
  'fam.name.placeholder': '例如：我们的家',
  'fam.currency.label': '币种',
  'fam.create.btn': '创建家庭',
  'fam.creating': '创建中…',
  'fam.create.success': '已创建「{name}」。',
  'fam.empty': '还没有家庭。创建一个，把家人邀请进来。',
  'fam.count': '{n} 名成员',
  'fam.members.title': '成员',
  'fam.members.col.who': '成员',
  'fam.members.col.role': '角色',
  'fam.members.col.status': '状态',
  'fam.role.admin': '管理员',
  'fam.role.member': '成员',
  'fam.role.you': '（你）',
  'fam.status.active': '已加入',
  'fam.status.pending': '待接受',
  'fam.detail.error': '成员数据读取失败：{message}',
  'fam.invite.title': '邀请成员',
  'fam.invite.email.label': '对方邮箱',
  'fam.invite.btn': '发送邀请',
  'fam.invite.sending': '发送中…',
  'fam.invite.success': '邀请已发送给 {email}：对方登录后在「一起记账」页接受。',
  'fam.invite.role.note': '对方接受邀请后即加入家庭；只有管理员可以邀请。',
  'fam.invite.adminonly': '只有管理员可以邀请成员。',
  'fam.invitecode': '邀请码',
  'fam.invitecode.note': '对方也可以在「一起记账」页用「邀请码加入」凭此码加入。',
  'fam.err.name': '请输入 1 至 40 个字符的家庭名称。',
  'fam.err.currency': '币种需为 3 个字母（如 CNY）。',
  'fam.err.email': '请输入有效的邮箱地址。',
  'fam.err.create': '创建失败：{message}',
  'fam.err.invite': '邀请失败：{message}',
  'fam.child.title': '儿童权限与儿童钱包',
  'fam.child.badge': '未开通',
  'fam.child.text': '当前服务端没有儿童账户、儿童钱包或儿童权限的接口，本面板不提供相关设置，也不展示模拟数据。',
};
const en = {
  'fam.title': 'Family',
  'fam.subtitle': 'Create a family, view members and their roles, and invite family members. Invitations you send appear on their Together page after they sign in.',
  'fam.cloud.title': 'Group backend not connected',
  'fam.cloud.text': 'Family sharing is unavailable in this deployment.',
  'fam.fetch.unavailable': 'No group data channel is wired up, so groups cannot be loaded.',
  'fam.loading': 'Loading groups…',
  'fam.load.error': 'Could not load groups: {message}',
  'fam.retry': 'Retry',
  'fam.create.title': 'Create a family',
  'fam.create.note': 'A family is kept separate from other sharing groups (trips, events…).',
  'fam.name.label': 'Family name',
  'fam.name.placeholder': 'e.g. Our home',
  'fam.currency.label': 'Currency',
  'fam.create.btn': 'Create family',
  'fam.creating': 'Creating…',
  'fam.create.success': 'Created “{name}”.',
  'fam.empty': 'No family yet. Create one and invite your family.',
  'fam.count': '{n} members',
  'fam.members.title': 'Members',
  'fam.members.col.who': 'Member',
  'fam.members.col.role': 'Role',
  'fam.members.col.status': 'Status',
  'fam.role.admin': 'Admin',
  'fam.role.member': 'Member',
  'fam.role.you': '(you)',
  'fam.status.active': 'Joined',
  'fam.status.pending': 'Pending',
  'fam.detail.error': 'Could not load members: {message}',
  'fam.invite.title': 'Invite a member',
  'fam.invite.email.label': 'Their email',
  'fam.invite.btn': 'Send invite',
  'fam.invite.sending': 'Sending…',
  'fam.invite.success': 'Invite sent to {email}: they accept it on their Together page after signing in.',
  'fam.invite.role.note': 'Invitees join the family once they accept; only admins can invite.',
  'fam.invite.adminonly': 'Only admins can invite members.',
  'fam.invitecode': 'Invite code',
  'fam.invitecode.note': 'They can also join with this code via “Join with a code” on the Together page.',
  'fam.err.name': 'Family name must be 1–40 characters.',
  'fam.err.currency': 'Currency must be a 3-letter code (e.g. CNY).',
  'fam.err.email': 'Enter a valid email address.',
  'fam.err.create': 'Could not create the family: {message}',
  'fam.err.invite': 'Could not send the invite: {message}',
  'fam.child.title': 'Children\u2019s permissions & wallets',
  'fam.child.badge': 'Not available',
  'fam.child.text': 'The server has no junior account, junior wallet or permission endpoints, so this panel offers no such settings and shows no simulated data.',
};

function interpolate(text, params) {
  let out = String(text);
  if (params) for (const k of Object.keys(params)) out = out.split('{' + k + '}').join(String(params[k]));
  return out;
}

// ---------- createPanel ----------
export function createPanel(context) {
  const store = (context && context.store) || null;
  let container = null;   // 面板自己的容器节点（挂在调用方给的 root 下）
  let boundContainer = null;
  let disposed = false;
  let renderVersion = 0;  // render 代数（dispose/重复 render 失效一切旧流程）
  let loadSeq = 0;        // 取数代数：任何新取数使旧取数结果作废（竞态保护）
  let opSeq = 0;
  // 「孩子（私人）」专用模块：独立宿主节点 + 自管监听/状态；本面板只在
  // render 挂载、dispose 卸载，不承载其业务逻辑（见 family-children.js）。
  const kidsSection = createChildrenSection(context);
  let kidsHost = null;
  const pendingOps = new Set(); // 在途写操作（创建/邀请）：期间禁用全部动作按钮
  const local = {
    name: '',             // 新建家庭名称草稿
    currency: 'CNY',      // 新建家庭币种草稿
    emails: {},           // groupId → 邀请邮箱草稿
    creatingOp: null,     // 在途创建的 op id（按钮文案「创建中…」）
    invitingOp: {},       // groupId → 在途邀请的 op id
    createNotice: '', createError: '',
    inviteNotice: {},     // groupId → 邀请成功提示
    inviteError: {},      // groupId → 邀请失败提示
    loading: false,
    loadError: null,
    fetchUnavailable: false,
    families: null,       // [{group, detail, error}]；null = 尚未加载完成
  };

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
  function groupFetchFn() {
    return context && typeof context.groupFetch === 'function' ? context.groupFetch : null;
  }
  function cloudUnavailable() {
    const flags = readFlags();
    return flags.localDevMode === false && flags.syncMode !== 'cloud';
  }
  const isStale = token => disposed || token !== loadSeq;
  const busy = () => pendingOps.size > 0;
  const errorMessage = error => String((error && error.message) || error || '');

  // ---------- 渲染 ----------
  function memberRoleLabel(role) {
    return text(role === 'admin' ? 'fam.role.admin' : 'fam.role.member');
  }
  function memberStatusLabel(status) {
    if (status === 'pending') return text('fam.status.pending');
    if (status === 'active') return text('fam.status.active');
    return esc(String(status || '—')); // 未知状态如实展示原值
  }

  function familyCard(family, index) {
    const group = family.group || {};
    const detail = family.detail;
    const gid = String(group.id || '');
    const myRole = detail ? detail.myRole : group.myRole;
    const isAdmin = myRole === 'admin';
    const members = (detail && Array.isArray(detail.members)) ? detail.members : null;
    // 真实成员数：GET /api/groups 的 memberCount 是服务端权威口径（仅已加入
    // status=active 的成员；待接受邀请不计入，单独以「待接受」行展示）。
    // 详情缺失时按同一口径从成员行现算（绝不把待接受算进成员数）。
    const memberCount = group.memberCount != null
      ? group.memberCount
      : (members ? members.filter(member => member.status === 'active').length : 0);
    const currentUserId = readFlags().currentUserId;
    const memberRows = members ? members.map(member => {
      const who = member.email || member.userId || '—';
      const you = currentUserId && member.userId === currentUserId
        ? `<span class="hz-muted">${esc(text('fam.role.you'))}</span>` : '';
      return `<div class="hz-rows__row" role="row" data-family-member="${esc(who)}">` +
        `<span role="cell">${esc(who)} ${you}</span>` +
        `<span role="cell">${esc(memberRoleLabel(member.role))}</span>` +
        `<span role="cell">${memberStatusLabel(member.status)}</span>` +
        `</div>`;
    }).join('') : '';
    const membersBlock = members
      ? `<div class="hz-rows" role="table" aria-label="${esc(text('fam.members.title'))}" style="--cols:minmax(0,2fr) 96px 110px;--cols-phone:minmax(0,1fr) auto auto">
          <div class="hz-rows__head" role="row"><span role="columnheader">${esc(text('fam.members.col.who'))}</span><span role="columnheader">${esc(text('fam.members.col.role'))}</span><span role="columnheader">${esc(text('fam.members.col.status'))}</span></div>
          ${memberRows}
        </div>`
      : `<p class="qz-formerror" role="alert">${esc(text('fam.detail.error', { message: family.error || '' }))} <button class="hz-textbtn" type="button" data-family-retry="${esc(gid)}">${esc(text('fam.retry'))}</button></p>`;
    const inviteBlock = isAdmin
      ? `<div class="hz-field" style="gap:8px;border-top:1px solid var(--line);padding-top:12px">
          <span class="hz-label">${esc(text('fam.invite.email.label'))}</span>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <input class="hz-input" type="email" data-family-email-for="${esc(gid)}" value="${esc(local.emails[gid] || '')}" placeholder="member@example.com" style="flex:1;min-width:200px">
            <button class="hz-btn hz-btn--secondary" type="button" data-family-invite="${esc(gid)}"${busy() ? ' disabled' : ''}>${local.invitingOp[gid] != null ? esc(text('fam.invite.sending')) : esc(text('fam.invite.btn'))}</button>
          </div>
          <span class="hz-hint">${esc(text('fam.invite.role.note'))}</span>
          ${local.inviteNotice[gid] ? `<span class="hz-status hz-status--ok" role="status">${esc(local.inviteNotice[gid])}</span>` : ''}
          ${local.inviteError[gid] ? `<span class="qz-formerror" role="alert">${esc(local.inviteError[gid])}</span>` : ''}
        </div>`
      : `<p class="small hz-muted" style="border-top:1px solid var(--line);padding-top:12px;margin:0">${esc(text('fam.invite.adminonly'))}</p>`;
    const inviteCodeBlock = detail && detail.inviteCode
      ? `<span class="small" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="hz-muted">${esc(text('fam.invitecode'))}</span><code>${esc(detail.inviteCode)}</code><span class="hz-muted">${esc(text('fam.invitecode.note'))}</span></span>`
      : '';
    return `<section class="hz-card" data-family-card="${esc(gid)}" aria-labelledby="familyCardH${index}" style="display:flex;flex-direction:column;gap:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <span class="hz-person" style="gap:12px"><span class="hz-avatar">${esc(initialsOf(group.name))}</span>
          <h2 class="title-sm" id="familyCardH${index}" style="margin:0">${esc(group.name || '—')}</h2></span>
        <span class="hz-scope hz-scope--shared">${esc(group.currency || '')} · ${esc(text('fam.count', { n: memberCount }))}</span>
      </div>
      ${inviteCodeBlock}
      ${membersBlock}
      ${inviteBlock}
    </section>`;
  }

  function createCard() {
    return `<section class="hz-card" data-family-create aria-labelledby="familyCreateH" style="display:flex;flex-direction:column;gap:12px">
      <h2 class="heading" id="familyCreateH">${esc(text('fam.create.title'))}</h2>
      <p class="small hz-muted" style="margin:0">${esc(text('fam.create.note'))}</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:12px">
        <label class="hz-field"><span class="hz-label">${esc(text('fam.name.label'))}</span>
          <input class="hz-input" id="familyNewName" maxlength="40" value="${esc(local.name)}" placeholder="${esc(text('fam.name.placeholder'))}"></label>
        <label class="hz-field"><span class="hz-label">${esc(text('fam.currency.label'))}</span>
          <select class="hz-select" id="familyNewCurrency">${CURRENCIES.map(c => `<option value="${c}"${local.currency === c ? ' selected' : ''}>${c}</option>`).join('')}</select></label>
      </div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <button class="hz-btn hz-btn--primary" type="button" id="familyCreateBtn"${busy() ? ' disabled' : ''}>${local.creatingOp != null ? esc(text('fam.creating')) : esc(text('fam.create.btn'))}</button>
        ${local.createNotice ? `<span class="hz-status hz-status--ok" role="status">${esc(local.createNotice)}</span>` : ''}
        ${local.createError ? `<span class="qz-formerror" role="alert">${esc(local.createError)}</span>` : ''}
      </div>
    </section>`;
  }

  function childCard() {
    return `<section class="hz-card hz-card--sunken" data-family-child aria-labelledby="familyChildH" style="display:flex;flex-direction:column;gap:8px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <h2 class="heading" id="familyChildH" style="margin:0">${esc(text('fam.child.title'))}</h2>
        <span class="hz-status">${esc(text('fam.child.badge'))}</span>
      </div>
      <p class="small hz-muted" style="margin:0;display:flex;gap:8px"><span class="hz-i hz-i--lock hz-i--sm" aria-hidden="true" style="margin-top:3px"></span>${esc(text('fam.child.text'))}</p>
    </section>`;
  }

  function listBlock() {
    if (local.loading) return `<div class="qz-empty" data-family-loading>${esc(text('fam.loading'))}</div>`;
    if (local.loadError) {
      return `<section class="hz-card" data-family-error style="display:flex;flex-direction:column;gap:10px">
        <p class="qz-formerror" role="alert" style="margin:0">${esc(text('fam.load.error', { message: local.loadError }))}</p>
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="familyRetryBtn">${esc(text('fam.retry'))}</button>
      </section>`;
    }
    const families = Array.isArray(local.families) ? local.families : [];
    if (!families.length) return `<div class="qz-empty" data-family-empty>${esc(text('fam.empty'))}</div>`;
    return `<div style="display:flex;flex-direction:column;gap:16px" data-family-list>${families.map(familyCard).join('')}</div>`;
  }

  function paint() {
    if (disposed || !container) return;
    if (cloudUnavailable()) {
      container.innerHTML = `
        <header style="display:flex;flex-direction:column;gap:4px"><h2 class="title-sm" style="margin:0">${esc(text('fam.title'))}</h2><span class="small hz-muted">${esc(text('fam.subtitle'))}</span></header>
        <section class="hz-card" data-family-cloud style="display:flex;gap:12px;align-items:flex-start;padding:16px 20px">
          <span class="hz-i hz-i--info" aria-hidden="true" style="margin-top:2px"></span>
          <div style="display:flex;flex-direction:column;gap:4px">
            <strong style="font:600 15px/20px var(--font-sans)">${esc(text('fam.cloud.title'))}</strong>
            <span class="small hz-muted">${esc(text('fam.cloud.text'))}</span>
          </div>
        </section>`;
      return;
    }
    if (local.fetchUnavailable || !groupFetchFn()) {
      container.innerHTML = `
        <header style="display:flex;flex-direction:column;gap:4px"><h2 class="title-sm" style="margin:0">${esc(text('fam.title'))}</h2><span class="small hz-muted">${esc(text('fam.subtitle'))}</span></header>
        <div class="qz-empty" data-family-unavailable>${esc(text('fam.fetch.unavailable'))}</div>
        ${childCard()}`;
      attachKids();
      return;
    }
    container.innerHTML = `
      <header style="display:flex;flex-direction:column;gap:4px"><h2 class="title-sm" style="margin:0">${esc(text('fam.title'))}</h2><span class="small hz-muted">${esc(text('fam.subtitle'))}</span></header>
      ${createCard()}
      ${listBlock()}
      ${childCard()}`;
    attachKids();
  }

  // 「孩子（私人）」宿主节点：innerHTML 重置会把既有子节点摘下（同一节点
  // 内容与监听都在），重画后原样挂回——专用模块无需随面板重画重建。
  function attachKids() {
    if (disposed || !container || !kidsHost || cloudUnavailable()) return;
    container.appendChild(kidsHost);
  }

  // ---------- 取数（loadSeq 双保险竞态：旧响应晚到一律丢弃） ----------
  async function loadFamilies() {
    const token = ++loadSeq;
    const fetchFn = groupFetchFn();
    if (!fetchFn) { local.loading = false; local.loadError = null; local.fetchUnavailable = true; local.families = null; if (!isStale(token)) paint(); return; }
    local.loading = true; local.loadError = null; local.fetchUnavailable = false;
    if (!isStale(token)) paint();
    let payload;
    try { payload = await fetchFn('/api/groups'); }
    catch (error) {
      if (isStale(token)) return;
      local.loading = false;
      local.loadError = errorMessage(error);
      paint();
      return;
    }
    if (isStale(token)) return;
    // 仅 kind==='home' 是家庭；非 home 群组（trip/event/gift/other）一律不进本面板。
    const homes = (((payload || {}).groups) || []).filter(g => g && g.kind === 'home');
    // 每个家庭拉成员详情；单家失败逐条报错不吞（与 money-flows 群组区同策略）。
    const families = await Promise.all(homes.map(async group => {
      try {
        const detail = await fetchFn(`/api/groups/${encodeURIComponent(String(group.id))}`);
        return { group, detail, error: '' };
      } catch (error) { return { group, detail: null, error: errorMessage(error) }; }
    }));
    if (isStale(token)) return;
    local.loading = false;
    local.families = families;
    paint();
  }

  // ---------- 写操作（服务端真实端点；在途禁用按钮；晚到旧响应不覆盖新状态） ----------
  async function createFamily() {
    const fetchFn = groupFetchFn();
    if (!fetchFn || cloudUnavailable() || busy()) return;
    const name = String(local.name || '').trim();
    const currency = String(local.currency || 'CNY').trim().toUpperCase();
    // 客户端预校验与服务端同规则（不通过不发请求）。
    if (!name || name.length > 40) { local.createError = text('fam.err.name'); local.createNotice = ''; paint(); return; }
    if (!/^[A-Z]{3}$/.test(currency)) { local.createError = text('fam.err.currency'); local.createNotice = ''; paint(); return; }
    const token = loadSeq;
    const op = ++opSeq;
    pendingOps.add(op);
    local.creatingOp = op;
    local.createError = ''; local.createNotice = '';
    paint(); // 在途：按钮禁用 + 「创建中…」
    let created = null;
    let failure = null;
    try { created = await fetchFn('/api/groups', { method: 'POST', body: JSON.stringify({ name, kind: 'home', currency }) }); }
    catch (error) { failure = error; }
    pendingOps.delete(op);
    if (local.creatingOp === op) local.creatingOp = null;
    if (isStale(token)) { paint(); return; } // 晚到的旧操作：只刷新在途标记（按钮恢复），不应用旧结果
    if (failure) { local.createError = text('fam.err.create', { message: errorMessage(failure) }); paint(); return; }
    local.name = '';
    local.createNotice = text('fam.create.success', { name: (created && created.name) || name });
    paint();
    loadFamilies();
  }

  async function inviteMember(groupId) {
    const fetchFn = groupFetchFn();
    if (!fetchFn || cloudUnavailable()) return;
    const gid = String(groupId || '');
    const family = (Array.isArray(local.families) ? local.families : []).find(f => f.group && String(f.group.id) === gid);
    if (!family) return;
    if (local.invitingOp[gid] != null) return; // 防重复提交
    const detail = family.detail;
    if (!detail || detail.myRole !== 'admin') { local.inviteError[gid] = text('fam.invite.adminonly'); local.inviteNotice[gid] = ''; paint(); return; }
    const email = String(local.emails[gid] || '').trim().toLowerCase();
    if (!EMAIL_PATTERN.test(email)) { local.inviteError[gid] = text('fam.err.email'); local.inviteNotice[gid] = ''; paint(); return; }
    const token = loadSeq;
    const op = ++opSeq;
    pendingOps.add(op);
    local.invitingOp[gid] = op;
    local.inviteError[gid] = ''; local.inviteNotice[gid] = '';
    paint(); // 在途：按钮禁用 + 「发送中…」
    let failure = null;
    try { await fetchFn(`/api/groups/${encodeURIComponent(gid)}/invite`, { method: 'POST', body: JSON.stringify({ email }) }); }
    catch (error) { failure = error; }
    pendingOps.delete(op);
    if (local.invitingOp[gid] === op) local.invitingOp[gid] = null;
    if (isStale(token)) { paint(); return; } // 晚到的旧操作：只刷新在途标记，不应用旧结果
    if (failure) { local.inviteError[gid] = text('fam.err.invite', { message: errorMessage(failure) }); paint(); return; }
    local.emails[gid] = '';
    local.inviteNotice[gid] = text('fam.invite.success', { email });
    paint();
    loadFamilies();
  }

  // ---------- 事件委托（绑在面板容器上；render 重建容器时随旧容器一起摘除） ----------
  function onClick(event) {
    if (disposed) return;
    const target = event && event.target;
    if (!target) return;
    const button = target.closest ? target.closest('button') : (target.tagName === 'BUTTON' ? target : null);
    if (!button) return;
    if (button.disabled) return;
    if (button.id === 'familyCreateBtn') return void createFamily();
    if (button.id === 'familyRetryBtn') return void loadFamilies();
    const dataset = button.dataset || {};
    if (dataset.familyInvite) return void inviteMember(dataset.familyInvite);
    if (dataset.familyRetry) return void loadFamilies();
  }
  function onInput(event) {
    if (disposed) return;
    const target = event && event.target;
    if (!target) return;
    const value = target.value == null ? '' : String(target.value);
    if (target.id === 'familyNewName') { local.name = value; return; }
    const forGroup = target.dataset && target.dataset.familyEmailFor;
    if (forGroup) local.emails[forGroup] = value;
  }
  function onChange(event) {
    if (disposed) return;
    const target = event && event.target;
    if (!target || target.id !== 'familyNewCurrency') return;
    const value = String(target.value || '');
    if (CURRENCIES.includes(value)) local.currency = value;
  }
  function bindContainer(el) {
    el.addEventListener('click', onClick);
    el.addEventListener('input', onInput);
    el.addEventListener('change', onChange);
    boundContainer = el;
  }
  function teardown() {
    if (boundContainer) {
      boundContainer.removeEventListener('click', onClick);
      boundContainer.removeEventListener('input', onInput);
      boundContainer.removeEventListener('change', onChange);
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
      // 先清理自身旧状态/旧节点再渲染（可重复调用：切走再切回、外部重渲均安全）。
      teardown();
      const doc = typeof document === 'undefined' ? null : document;
      const hostEl = (root && typeof root.appendChild === 'function') ? root : null;
      if (!doc || !hostEl) return;
      // 面板接管 root：清空既有子节点（装配方先写入的加载占位一并清掉；
      // 自身旧容器已由 teardown 摘除）。与 settings 页其他面板
      // （profile/data 的 replaceChildren）同契约；重复 render 同样安全。
      try { hostEl.innerHTML = ''; } catch { /* root 非标准容器时尽力而为 */ }
      container = doc.createElement('div');
      container.id = 'settingsFamilyPanel';
      container.className = 'qz-viewbody';
      container.setAttribute('data-family-panel', '');
      container.setAttribute('style', 'display:flex;flex-direction:column;gap:20px');
      hostEl.appendChild(container);
      bindContainer(container);
      kidsHost = null; // 旧宿主随旧容器一起废弃；本轮重画后重建
      paint();
      if (!cloudUnavailable()) {
        // 「孩子（私人）」区：专用模块挂到专属宿主（面板自身只做接线）。
        const kidsHostEl = doc.createElement('div');
        kidsHostEl.id = 'familyKidsHost';
        kidsHostEl.setAttribute('data-family-kids-host', '');
        container.appendChild(kidsHostEl);
        kidsHost = kidsHostEl;
        kidsSection.render(kidsHostEl);
      }
      if (!cloudUnavailable() && groupFetchFn()) loadFamilies();
    },
    dispose() {
      disposed = true;
      renderVersion += 1;
      loadSeq += 1;   // 在途取数/写操作即刻作废
      pendingOps.clear();
      kidsSection.dispose(); // 孩子档案区：失效在途请求并摘除自己的容器
      kidsHost = null;
      teardown();
    },
  };
}
