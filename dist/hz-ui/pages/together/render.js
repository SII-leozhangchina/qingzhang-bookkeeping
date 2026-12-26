// =========================================================
// pages/together/render.js — Together 总览渲染（hz-ui-app.js:3303-3412 迁出）
//
// 业务算法复用（迁移手册 §4，不得重写）：
//  - groupFetch/orgFetch：app/legacy-adapter（orgFetch 语义与错误文案
//    「组织请求失败（status）」逐字保留；groupFetch = orgFetch）。
//  - money：window.QingZhangCofferLocal.money 转发。
//  - renderKpi：闭包组件（hz-ui-app.js:631 原样）——本页迁移期经
//    window.QingZhangHzAppRuntime.renderKpi 转发到闭包实现，不复制实现。
//
function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
const $ = (selector) => (typeof document === 'undefined' ? null : document.querySelector(selector));

// 首选闭包 renderKpi（hz-ui-app.js:631，视觉逐字）；闭包缺席时同形本地兜底。
function renderKpi({ icon, label, value, valueCls = '', foot = '', footCls = '' }) {
  const legacy = host().QingZhangHzAppRuntime && host().QingZhangHzAppRuntime.renderKpi;
  if (typeof legacy === 'function') return legacy({ icon, label, value, valueCls, foot, footCls });
  return `<div class="hz-kpi"><span class="hz-kpi__label"><span class="hz-i hz-i--${icon}" aria-hidden="true"></span>${esc(label)}</span><span class="hz-kpi__value${valueCls?' '+valueCls:''}">${value}</span>${foot?`<span class="hz-kpi__foot${footCls?' '+footCls:''}">${foot}</span>`:''}</div>`;
}
const money = (amount, currency) => host().QingZhangCofferLocal.money(amount, currency);
const t = (key, params) => host().QingZhangI18n.t(key, params);
const T = () => host().QingZhangI18n;
const initialsOf = text => String(text || 'U').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || 'U';
const GROUP_KIND_LABELS = { trip:'Trip', home:'Home', event:'Event', gift:'Gift', other:'Other' };

// renderTogether（hz-ui-app.js:3303-3412 原样迁出；仅依赖改经 context/适配层）。
// async function renderTogether() 形状被 tests/coffer-local.test.mjs:1375 钉死。
async function renderTogether(context) {
  const store = context.store;
  const flags = store.getSyncFlags();
  const groupsAvailable = flags.localDevMode || flags.syncMode === 'cloud';
  const orgFetch = context.orgFetch;
  const groupFetch = context.groupFetch;
  const setGroupMode = context.setGroupMode;
  const body = $('#togetherBody');
  if (!body) return;
  body.innerHTML = `<div class="qz-empty">${t('together.loading')}</div>`;
  for (const id of ['togetherJoinBtn', 'togetherNewBtn']) {
    const button = $('#' + id);
    if (button) { button.hidden = !groupsAvailable; button.classList.toggle('qz-hidden', !groupsAvailable); }
  }
  if (!groupsAvailable) {
    let orgsOnly;
    try { orgsOnly = await orgFetch('/api/organizations'); }
    catch (e) { body.innerHTML = `<p class="qz-formerror" role="alert">${esc(e.message)}</p>`; return; }
    if (context.isStale()) return;
    const orgList = orgsOnly.organizations || [];
    setGroupMode({ groupCount: [], inviteCount: 0 });
    const orgCards = orgList.map(o => `
      <button class="hz-card hz-card--link" type="button" data-view="organizations" data-org-open="${esc(o.id)}" style="border:1px solid var(--line);padding:16px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px;text-align:left;font:inherit;color:inherit;cursor:pointer">
        <span style="display:flex;flex-direction:column;gap:4px"><strong style="font:600 15px/20px var(--font-sans)">${esc(o.name)}</strong><span class="small hz-muted">Community · ${o.role === 'admin' ? t('role.admin') : t('role.member')}</span></span>
        <span class="small hz-muted" style="display:flex;align-items:center;gap:6px">${t('org.title')}<span class="hz-i hz-i--chevron-right hz-i--sm" aria-hidden="true"></span></span>
      </button>`).join('');
    body.innerHTML = `
      <section class="hz-card" aria-label="${T().lang()==='en'?'Group splitting availability':'分账可用性'}" style="padding:16px 20px;display:flex;gap:12px;align-items:flex-start">
        <span class="hz-i hz-i--info" aria-hidden="true" style="margin-top:2px"></span>
        <div style="display:flex;flex-direction:column;gap:4px">
          <strong style="font:600 15px/20px var(--font-sans)">${T().lang()==='en'?'Group splitting requires a connected account':'分账需要连接账号'}</strong>
          <span class="small hz-muted">${T().lang()==='en'?'This deployment has no group backend. Communities below remain fully usable.':'当前模式支持查看以下社区。'}</span>
        </div>
      </section>
      <section style="display:flex;flex-direction:column;gap:14px" aria-labelledby="togetherCommsH">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="title-sm" id="togetherCommsH">${T().lang()==='en'?'Communities':'社区'}</h2><span class="hz-count hz-count--quiet">${orgList.length}</span></div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:14px">
          ${orgCards || `<div class="qz-empty" style="grid-column:1/-1">${t('together.orgs.empty')}</div>`}
        </div>
      </section>`;
    context.updateInboxBadge();
    return;
  }
  let groups, orgs;
  try { [groups, orgs] = await Promise.all([groupFetch('/api/groups'), orgFetch('/api/organizations')]); }
  catch (e) { body.innerHTML = `<p class="qz-formerror" role="alert">${esc(e.message)}</p>`; return; }
  if (context.isStale()) return;
  const groupList = groups.groups || [];
  const invitations = groups.invitations || [];
  const orgList = orgs.organizations || [];
  // Home「Your groups」与 Inbox people chip 读这里的结果。
  setGroupMode({ groupCount: groupList, inviteCount: invitations.length });
  // KPI：跨组正/负净额合计（元）+ 活跃组数 + 组织数。多币种正负不能直接相加时按主币种（单一币种才相加）。
  const currencies = new Set(groupList.map(g => g.currency || 'CNY'));
  const sameCurrency = currencies.size <= 1;
  const mainCurrency = sameCurrency ? (currencies[Symbol.iterator] ? [...currencies][0] || 'CNY' : 'CNY') : 'CNY';
  const owed = sameCurrency ? groupList.reduce((sum, g) => sum + (Number(g.myNet) > 0 ? Number(g.myNet) : 0), 0) : null;
  const owe = sameCurrency ? groupList.reduce((sum, g) => sum + (Number(g.myNet) < 0 ? -Number(g.myNet) : 0), 0) : null;
  const netTitle = sameCurrency ? '' : t('together.nosum');
  const kpis = `
    <div class="hz-kpis">
      ${renderKpi({ icon:'arrow-down-left', label:t('together.owed'), value: owed === null ? '—' : money(owed, mainCurrency), foot: groupList.length ? esc(t('together.owedfoot', {n: groupList.length})) : t('home.kpi.owed.empty'), footCls: owed > 0 ? 'qz-amount' : '' })}
      ${renderKpi({ icon:'arrow-up-right', label:T().lang()==='en'?'You owe':'你欠的', value: owe === null ? '—' : money(owe, mainCurrency), foot: owe > 0 ? t('together.settleoffline') : t('together.owednone'), footCls: owe > 0 ? 'qz-amount' : '' })}
      ${renderKpi({ icon:'users', label:T().lang()==='en'?'Groups':'群组', value: String(groupList.length), foot: t('together.groups') })}
      ${renderKpi({ icon:'landmark', label:T().lang()==='en'?'Communities':'社区', value: String(orgList.length), foot: t('together.orgs') })}
    </div>`;
  // Groups 卡片区：每组一张 hz-card--link（组名 + kind + 币种 + 成员头像堆 + Trip so far / You are owed|You owe）。
  const groupCards = groupList.map(g => {
    const net = Number(g.myNet) || 0;
    const netText = net > 0 ? `You are owed ${money(net, g.currency)}` : net < 0 ? `You owe ${money(-net, g.currency)}` : 'All settled';
    const avatars = (g.members || []).slice(0, 4).map(m => `<span class="hz-avatar hz-avatar--sm" title="${esc(m.email || '')}">${esc(initialsOf(m.email))}</span>`).join('');
    return `<button class="hz-card hz-card--link" type="button" data-group-open="${esc(g.id)}" style="border:1px solid var(--line);padding:18px 20px;display:flex;flex-direction:column;gap:10px;text-align:left;font:inherit;color:inherit;cursor:pointer">
      <span style="display:flex;justify-content:space-between;align-items:center;gap:12px"><strong style="font:600 17px/24px var(--font-sans)">${esc(g.name)}</strong><span class="hz-scope hz-scope--shared">${esc(GROUP_KIND_LABELS[g.kind] || g.kind || 'Other')} · ${esc(g.currency)}</span></span>
      <span style="display:flex;gap:2px">${avatars}<span class="small hz-muted" style="margin-left:8px;align-self:center">${g.memberCount} ${T().lang()==='en'?'people':'人'}</span></span>
      <span style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><span class="small hz-muted">${g.myRole === 'admin' ? t('org.members.youadmin') : t('role.member')}</span><span class="small" style="color:${net > 0 ? 'var(--inflow)' : 'var(--ink)'};font-weight:600">${netText}</span></span>
    </button>`;
  }).join('');
  // Communities 卡片区：每组织一张（名称 + 成员数 + 查看入口），点卡片带
  // orgId 路由参数跳 organizations 详情（直达对应社区）。
  const orgCards = orgList.map(o => `
    <button class="hz-card hz-card--link" type="button" data-view="organizations" data-org-open="${esc(o.id)}" style="border:1px solid var(--line);padding:16px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px;text-align:left;font:inherit;color:inherit;cursor:pointer">
      <span style="display:flex;flex-direction:column;gap:4px"><strong style="font:600 15px/20px var(--font-sans)">${esc(o.name)}</strong><span class="small hz-muted">Community · ${o.role === 'admin' ? t('role.admin') : t('role.member')}</span></span>
      <span class="small hz-muted" style="display:flex;align-items:center;gap:6px">${t('org.title')}<span class="hz-i hz-i--chevron-right hz-i--sm" aria-hidden="true"></span></span>
    </button>`).join('');
  body.innerHTML = `
    ${kpis}
    <button class="hz-card hz-card--link" type="button" data-view="privacy" id="togetherPrivacyLink" style="border:1px solid var(--line);padding:14px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px;text-align:left;font:inherit;color:inherit;cursor:pointer">
      <span style="display:flex;align-items:center;gap:10px"><span class="hz-i hz-i--shield-check" aria-hidden="true"></span><span style="display:flex;flex-direction:column;gap:2px"><strong style="font:600 15px/20px var(--font-sans)">${esc(t('privacy.link.title'))}</strong><span class="small hz-muted">${esc(t('privacy.link.note'))}</span></span></span>
      <span class="hz-i hz-i--chevron-right hz-i--sm" aria-hidden="true"></span>
    </button>
    ${invitations.length ? `<section class="hz-card" aria-label="${t('together.invites')}">
      ${invitations.map(inv => `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)">
        <div style="flex:1;min-width:200px"><strong style="font:600 15px/20px var(--font-sans)">${esc(inv.name)}</strong><span class="small hz-muted" style="display:block">${t('together.orginvite')}</span></div>
        <div style="display:flex;gap:8px">
          <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-group-accept="${esc(inv.groupId)}">加入</button>
          <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-group-decline="${esc(inv.groupId)}">${T().lang()==='en'?'Not now':'暂不'}</button>
        </div>
      </div>`).join('')}
    </section>` : ''}
    <section style="display:flex;flex-direction:column;gap:14px" aria-labelledby="togetherGroupsH">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="title-sm" id="togetherGroupsH">${T().lang()==='en'?'Groups':'群组'}</h2><span class="hz-count hz-count--quiet">${groupList.length}</span></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:14px">
        ${groupCards || `<div class="qz-empty" style="grid-column:1/-1">${t('together.groups.empty')}</div>`}
        <button class="hz-card" type="button" data-group-new style="border:1.5px dashed var(--line-strong);padding:18px 20px;display:flex;flex-direction:column;gap:6px;align-items:center;justify-content:center;color:var(--ink-muted);background:none;font:inherit;cursor:pointer;min-height:120px">
          <span class="hz-i hz-i--plus" aria-hidden="true"></span><strong style="font:600 15px/20px var(--font-sans)">${t('together.group.new')}</strong><span class="small hz-muted">${t('together.demo.title')}</span>
        </button>
      </div>
    </section>
    <section style="display:flex;flex-direction:column;gap:14px" aria-labelledby="togetherCommsH">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="title-sm" id="togetherCommsH">${T().lang()==='en'?'Communities':'社区'}</h2><span class="hz-count hz-count--quiet">${orgList.length}</span></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:14px">
        ${orgCards || `<div class="qz-empty" style="grid-column:1/-1">${t('together.orgs.empty')}</div>`}
      </div>
    </section>`;
}

export { renderTogether, initialsOf, GROUP_KIND_LABELS, renderKpi };
