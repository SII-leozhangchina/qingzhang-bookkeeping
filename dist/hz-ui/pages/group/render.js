// =========================================================
// pages/group/render.js — Group 群组详情渲染（hz-ui-app.js:3414-3512 迁出）
//
// 业务算法复用（迁移手册 §4，不得重写）：
//  - groupFetch（= orgFetch，错误文案「组织请求失败（status）」保持）。
//  - money：window.QingZhangCofferLocal.money 转发。
//  - renderKpi/renderHbars：闭包组件（hz-ui-app.js:631/636 原样）——经
//    window.QingZhangHzAppRuntime 转发，不复制实现。
//
// 视觉与文案逐字保留（成员行/支出行/结清行/Who paid what/页尾动作按钮与
// 邀请码段落，hz-ui-app.js:3478-3510 的模板字符串原样）。
// groupDetailCache 是页面实例字段（pages/group/local.js）。
//
// §7 零相对依赖：本文件不 import 兄弟模块；依赖经 window.* 与注入 context。
// 异步防串页（§2 规则 6）：context.isStale() 由 createPageFactory 提供。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
const $ = (selector) => (typeof document === 'undefined' ? null : document.querySelector(selector));

function runtimeRender(name, fallback) {
  const R = host().QingZhangHzAppRuntime;
  if (R && typeof R[name] === 'function') return R[name];
  return fallback;
}
// 首选闭包 renderKpi（hz-ui-app.js:631，视觉逐字）；闭包缺席时同形本地兜底。
function renderKpi({ icon, label, value, valueCls = '', foot = '', footCls = '' }) {
  const legacy = runtimeRender('renderKpi', null);
  if (typeof legacy === 'function') return legacy({ icon, label, value, valueCls, foot, footCls });
  return `<div class="hz-kpi"><span class="hz-kpi__label"><span class="hz-i hz-i--${icon}" aria-hidden="true"></span>${esc(label)}</span><span class="hz-kpi__value${valueCls?' '+valueCls:''}">${value}</span>${foot?`<span class="hz-kpi__foot${footCls?' '+footCls:''}">${foot}</span>`:''}</div>`;
}
// 首选闭包 renderHbars（hz-ui-app.js:636，视觉逐字）；闭包缺席时同形本地兜底。
function renderHbars(groups, total, currency, options) {
  const legacy = runtimeRender('renderHbars', null);
  if (typeof legacy === 'function') return legacy(groups, total, currency, options);
  const t = (key, params) => host().QingZhangI18n.t(key, params);
  const money = (amount, currency) => host().QingZhangCofferLocal.money(amount, currency);
  const action = options && options.action ? options.action : '';
  if (!groups.length) return `<div class="qz-empty">${t('chart.empty.range')}</div>`;
  const max = Math.max(...groups.map(g => g.amount), 1);
  return groups.map(g => {
    const width = Math.max(2, Math.min(100, g.amount/(total||1)*100));
    const pct = total ? (g.amount/total*100).toFixed(1) : '0.0';
    return `<div class="hz-hbar"><button class="hz-textbtn" type="button" style="justify-content:flex-start;font-weight:600" ${action?`${action}="${esc(g.name)}"`:''}>${esc(g.name)}</button><span class="figure" style="font-size:14px">${money(g.amount, currency)}<span class="small hz-muted"> · ${pct}%</span></span><div class="hz-hbar__track"><span style="width:${width}%;background:var(--chart-2)"></span></div></div>`;
  }).join('');
}
const money = (amount, currency) => host().QingZhangCofferLocal.money(amount, currency);
const t = (key, params) => host().QingZhangI18n.t(key, params);
const T = () => host().QingZhangI18n;
const localeOf = () => (host().QingZhangI18n ? host().QingZhangI18n.localeOf() : 'zh-CN');
const initialsOf = text => String(text || 'U').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || 'U';
const GROUP_KIND_LABELS = { trip:'Trip', home:'Home', event:'Event', gift:'Gift', other:'Other' };

// orgUserId（hz-ui-app.js:2957-2960 原样；依赖 store 的 localDevMode 标志）。
function orgUserId(localDevMode) {
  const hostWindow = host();
  return localDevMode ? (hostWindow.QingZhangLocalDevAuth?.currentUser()?.id || null) : (hostWindow.QingZhangAuth?.currentUser()?.id || null);
}

// renderGroup（hz-ui-app.js:3414-3512 原样迁出；仅依赖改经 context/适配层）。
// async function renderGroup() 形状被 tests/coffer-local.test.mjs:1377 钉死。
async function renderGroup(context) {
  const store = context.store;
  const local = context.local;
  const flags = store.getSyncFlags();
  const localDevMode = flags.localDevMode;
  const groupFetch = context.groupFetch;
  const groupId = context.groupId;
  const body = $('#groupBody');
  if (!body) return;
  if (!groupId) { body.innerHTML = `<div class="qz-empty">${t('together.group.empty')}</div>`; return; }
  body.innerHTML = `<div class="qz-empty">${t('together.group.loading')}</div>`;
  let detail;
  // ?intent=view 仅在「成员主动打开」时携带（context.explicitView：路由
  // 进入/切组/显式刷新）；写操作后的重渲染与后台预取不带——B 据此区分
  // group-view 访问日志，后台不被描述为「某人打开」。
  try { detail = await groupFetch(`/api/groups/${groupId}${context.explicitView ? '?intent=view' : ''}`); }
  catch (e) { body.innerHTML = `<p class="qz-formerror" role="alert">${esc(e.message)}</p>`; return; }
  if (context.isStale()) return;
  local.groupDetailCache = detail;
  const title = $('#groupTitle');
  if (title) title.textContent = detail.name || t('together.group');
  const me = orgUserId(localDevMode);
  const currency = detail.currency || 'CNY';
  // 成员可读称呼：服务端按 photo 偏好裁剪后下发 name/initials（photo=false
  // 时 email 被置 undefined、name 为首名）。前端一律优先用裁剪后的 name，
  // 缺省回退 email（未裁剪场景），绝不退回整串 userId，也不在 photo=false
  // 时仍露完整姓名/email。initials 同理优先服务端裁剪值。
  const memberName = m => (m && (m.name || m.email)) || '';
  const memberInitials = m => (m && (m.initials || initialsOf(m.name || m.email || ''))) || '?';
  const memberRow = m => {
    const net = Number(detail.net?.[m.userId]) || 0;
    const state = m.status !== 'active' ? (m.status === 'pending' ? t('status.waiting') : t('status.rejected'))
      : net > 0 ? `is owed ${money(net, currency)}` : net < 0 ? `owes ${money(-net, currency)}` : 'settled';
    return `<div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--line)">
      <span class="hz-avatar hz-avatar--sm">${esc(memberInitials(m))}</span>
      <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px">
        <strong style="font:600 15px/20px var(--font-sans)">${esc(memberName(m))}</strong>
        <span class="small hz-muted">${m.role === 'admin' ? t('role.admin') : t('role.member')}${m.joinedAt ? ` · ${esc(new Date(m.joinedAt).toLocaleDateString(localeOf()))}` : ''}</span>
      </div>
      <span class="small" style="color:${net > 0 ? 'var(--inflow)' : 'var(--ink)'};font-weight:600">${state}</span>
      ${detail.myRole === 'admin' && m.userId !== me && m.status === 'active' ? `<button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-group-remove="${esc(m.userId)}">${t('common.remove')}</button>` : ''}
    </div>`;
  };
  const expenseRow = e => {
    const payer = (detail.members || []).find(m => m.userId === e.paid_by);
    const canDelete = e.created_by === me || detail.myRole === 'admin';
    return `<div class="hz-li" style="align-items:flex-start;flex-wrap:wrap">
      <span class="hz-avatar">${esc(payer ? memberInitials(payer) : initialsOf(e.paid_by))}</span>
      <span class="hz-li__main" style="min-width:200px"><span class="hz-li__title">${esc(e.description)}</span><span class="hz-li__sub">${esc(payer ? memberName(payer) : e.paid_by)} ${T().lang()==='en'?'paid':'代付'} · ${esc(e.splitSummary)} · ${esc(e.date)}</span></span>
      <span style="display:flex;gap:10px;align-items:center;margin-left:auto">
        <span class="hz-amount qz-amount">${money(e.amount, currency)}</span>
        ${canDelete ? `<button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-group-del-expense="${esc(e.id)}">${t('common.delete')}</button>` : ''}
      </span>
    </div>`;
  };
  // The simplest way to settle：服务端 settlementPath 建议，逐条 Mark as settled。
  const settleRows = (detail.settlePath || []).map((s, index) => {
    const from = (detail.members || []).find(m => m.userId === s.from);
    const to = (detail.members || []).find(m => m.userId === s.to);
    return `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)">
      <span style="flex:1;min-width:220px" class="small">${esc(from ? memberName(from) : s.from)} pays ${esc(to ? memberName(to) : s.to)}</span>
      <span class="hz-amount qz-amount" style="font-weight:600">${money(s.amount, currency)}</span>
      <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-group-settle-index="${index}">${T().lang()==='en'?'Mark as settled':'标记已结清'}</button>
    </div>`;
  }).join('');
  // Who paid what：代付人合计条形（renderHbars 复用）。
  const paidBy = new Map();
  for (const e of (detail.expenses || [])) paidBy.set(e.paid_by, (paidBy.get(e.paid_by) || 0) + Number(e.amount) || Number(e.amount));
  const paidGroups = [...paidBy.entries()].map(([uid, amount]) => { const m = (detail.members || []).find(x => x.userId === uid); return { name: (m ? memberName(m) : '') || uid, amount }; }).sort((a, b) => b.amount - a.amount);
  const totalPaid = (detail.expenses || []).reduce((sum, e) => sum + Number(e.amount), 0);
  const settlementsHtml = (detail.settlements || []).map(s => {
    const from = (detail.members || []).find(m => m.userId === s.from);
    const to = (detail.members || []).find(m => m.userId === s.to);
    return `<div style="display:flex;align-items:center;gap:12px;padding:8px 0;border-top:1px solid var(--line);flex-wrap:wrap">
      <span class="hz-i hz-i--check-check" aria-hidden="true" style="color:var(--inflow)"></span>
      <span class="small" style="flex:1;min-width:200px">${esc(from ? memberName(from) : s.from)} → ${esc(to ? memberName(to) : s.to)} · ${t('together.settleoffline2')}${s.settledAt ? ` · ${esc(new Date(s.settledAt).toLocaleString(localeOf()))}` : ''}</span>
      <span class="hz-amount qz-amount">${money(s.amount, currency)}</span>
    </div>`;
  }).join('');
  body.innerHTML = `
    <div class="hz-kpis">
      ${renderKpi({ icon:'wallet', label:t('together.group.total'), value: money(totalPaid, currency), foot: `${(detail.expenses || []).length} ${T().lang()==='en'?'entries':'笔'}` })}
      ${renderKpi({ icon:'users', label:T().lang()==='en'?'Members':'成员', value: String((detail.members || []).filter(m => m.status === 'active').length), foot: detail.myRole === 'admin' ? t('org.members.youadmin') : t('role.member') })}
    </div>
    <section class="hz-card hz-card--flush" style="padding:2px 20px" aria-labelledby="groupMembersH">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 2px 4px"><h2 class="heading" id="groupMembersH">${T().lang()==='en'?'Members':'成员'}</h2><span class="small hz-muted">${(detail.members || []).length} ${T().lang()==='en'?'people':'人'}</span></div>
      ${(detail.members || []).map(memberRow).join('')}
      <div style="padding:10px 0;border-top:1px solid var(--line)"><button class="hz-textbtn" type="button" data-view="privacy" id="groupPrivacyLink"><span class="hz-i hz-i--shield-check hz-i--sm" aria-hidden="true"></span>${esc(t('privacy.link.title'))} · ${esc(t('privacy.link.note'))}</button></div>
    </section>
    <section style="display:flex;flex-direction:column;gap:10px" aria-labelledby="groupExpensesH">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px">
        <h2 class="title-sm" id="groupExpensesH">Expenses</h2>
        <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" id="groupAddBtn"><span class="hz-i hz-i--plus hz-i--sm" aria-hidden="true"></span>${t('together.group.expense')}</button>
      </div>
      ${(detail.expenses || []).length ? `<div class="hz-card hz-card--flush" style="overflow:hidden">${(detail.expenses || []).map(expenseRow).join('')}</div>` : `<div class="qz-empty">${t('together.group.expense.empty')}</div>`}
    </section>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:8px" aria-labelledby="groupSettleH">
      <h2 class="heading" id="groupSettleH">The simplest way to settle</h2>
      ${settleRows || `<p class="small hz-muted" style="margin:0">${t('together.group.settle.empty')}</p>`}
    </section>
    <section class="hz-card" style="display:flex;flex-direction:column;gap:8px" aria-labelledby="groupWhoH">
      <h2 class="heading" id="groupWhoH">Who paid what</h2>
      ${renderHbars(paidGroups, totalPaid, currency)}
    </section>
    ${settlementsHtml ? `<section class="hz-card hz-card--flush" style="padding:2px 20px" aria-labelledby="groupHistoryH">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 2px 4px"><h2 class="heading" id="groupHistoryH">Settlements</h2><span class="small hz-muted">${(detail.settlements || []).length} ${T().lang()==='en'?'entries':'笔'}</span></div>
      ${settlementsHtml}
    </section>` : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      ${detail.myRole === 'admin' ? `<button class="hz-btn hz-btn--secondary" type="button" id="groupInviteBtn"><span class="hz-i hz-i--user-plus" aria-hidden="true"></span>${t('together.group.invite')}</button>` : ''}
      <button class="hz-btn hz-btn--ghost hz-btn--danger" type="button" id="groupLeaveBtn">${t('together.group.leave')}</button>
    </div>
    ${detail.inviteCode ? `<p class="small hz-muted" style="margin:0">${t('together.group.invitecode')}:<span class="hz-address"><span>${esc(detail.inviteCode)}</span></span>${t('together.group.invitehint2')}</p>` : ''}`;
}

export { renderGroup, GROUP_KIND_LABELS, initialsOf, renderKpi, renderHbars, orgUserId };
