// =========================================================
// pages/inbox/ — 收件箱/待办中心页（hz-ui-app.js :2022-2116 迁入）
//
// 迁移范围（本文件）：
//  - inboxSources（三源聚合，tests/coffer-local.test.mjs:1268-1315 钉死口径）。
//  - updateInboxBadge（:2035-2038，被 renderCurrent 每次调用——兼容批次
//    闭包 renderCurrent 仍调用闭包 updateInboxBadge，本页提供同名实现供
//    页面接管后的 controller 调用；徽标形状
//    `if (el) el.textContent = String(inboxSources().total + (groupMode.inviteCount || 0) + orgInviteCount());`
//    逐字保留，tests :1261 断言）。
//  - orgInviteCount（:2040）。
//  - renderInbox（:2041-2116 模板逐字迁入：chips/三源分区/空态）。
//  - 页面局部状态 inboxFilter（:93 'all'）迁页面实例 local。
//  - 事件：data-inbox-filter chips（原 handleAction d.inboxFilter :4502）、
//    data-inbox-import（:4503 openModal('#importModal')）与 data-view="review"
//    跳转迁到页面根委托。
//
// 预算提醒（第四源，本批次接入）：80% 阈值站内提醒作为收件箱新分区，
// 不破坏既有三源口径（inboxSources 的 total/徽标不含提醒——徽标在
// updateInboxBadge 内单独加预算提醒未读数，仅当提醒开启时计入）。
// Settings 通知特性（第五源 + 免打扰投影）在本页的接入点：
//  - 月度小结分区（data-inbox-ntf）：桥 listNotificationItems/
//    notificationsUnreadCount/markNotificationRead（settings-notifications-
//    bridge.js 装配）；条目是账本 notifications.items 的真实快照。
//  - 到期检查：render 时经桥 syncNotificationsOnInboxRead（应用打开/
//    收件箱刷新才可能生成小结；未 opt-in/静音排队 → 零写入）。小结默认
//    关闭（老账本不静默订阅）——「查看零保存」纪律对未订阅账本严格成立；
//    已订阅且真到期时发生一次权威提交（与用户开启偏好同一条通道）。
//  - 免打扰投影：桥 projectAlertsForQuiet 把窗口内未读预算提醒压下
//    （已读历史照常），徽标同口径；quietReleaseAt 给一次性恢复定时器
//    （unmount 清除）。投影纯展示层——快照/读状态绝不改写。
//  - 读取面经页面桥（window.QingZhangHzAppPages 的 listAlerts/
//    alertsUnreadCount/alertsEnabled/markBudgetAlertRead/navigateBudgets，
//    actions-legacy 装配；桥键缺席 → 如实空态，不造假数据）；
//  - 「标为已读」是唯一写动作（一次 expectedRevision 权威提交，409 保持
//    before；查看收件箱本身绝不触发任何保存——listAlerts 是纯读取）；
//  - 行点击/「查看」经 navigateBudgets(month)（store.runtime
//    budgetsFocusMonth 手递 → 预算页 render 消费一次即清除）跳到提醒
//    所在月份的预算页；
//  - 金额口径：提醒快照是整数分（budgetCents/spentCents），展示经
//    QingZhangCofferLocal.money(cents/100, currency)（本页 money() 收元，
//    提醒行用 moneyCents() 换算，不与本页交易行 money 混用）。
//
// 注意：inboxSources 依赖 importDraft（导入会话草稿，闭包 importSession 的
// 引用）。闭包未导出 importSession——兼容批次本页对 ②③ 源（导入批次读
// state.importBatches 可得；还款核对需 importDraft.preview）如实降级：
// importBatches 从闭包 getState() 读；creditPlan 经
// window.QingZhangHzAppPages.importDraft（迁移控制器批次 4 提供前为空）读取，
// 缺席时 repayments/missingSources 为空（如实空态，不造假数据）。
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
  return (h && typeof h.getState === 'function' ? h.getState() : { transactions: [], importBatches: [], accounts: [] }) || { transactions: [], importBatches: [], accounts: [] };
}
function money(n, c) { return host().QingZhangCofferLocal.money(n, c); }
// 提醒快照金额（整数分）→ 展示：cents/100 换回元再走同一 money 格式化
// （零小数币种 JPY/IDR 的精度处理由 money 内部统一，不在此复刻）。
function moneyCents(cents, currency) { return money(cents / 100, currency); }
function localeOf() { return host().QingZhangI18n ? host().QingZhangI18n.localeOf() : 'zh-CN'; }

// ---------- 分类图标（hz-ui-app.js :40-67 同款纯函数） ----------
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

// ---------- orgMode/groupMode 读取（兼容批次经 HzAppRouter/钩子面；缺席时如实 0） ----------
function groupModeInviteCount() {
  const holder = host().QingZhangHzAppRouter;
  return (holder && typeof holder.groupInviteCount === 'number') ? holder.groupInviteCount : 0;
}
function orgInviteCount(local) {
  // hz-ui-app.js:2040 语义：orgCount 为数组（拉取失败/未拉）时为 0，否则 inviteCount。
  const org = (local && local.orgMode) || {};
  return Array.isArray(org.orgCount) ? 0 : (org.inviteCount || 0);
}

// ---------- inboxSources（hz-ui-app.js:2022-2034 逐字语义迁入） ----------
function inboxSources(local) {
  const state = contextState();
  const L = host().QingZhangLedger;
  const pending = L.sort(state.transactions.filter(L.isInboxPending));
  const pendingBatchById = new Map(pending.map(t => [t.id, t.importBatchId]));
  const batches = (Array.isArray(state.importBatches) ? state.importBatches : [])
    .filter(b => b && typeof b.id === 'string' && b.id && !b.undoneAt && Array.isArray(b.transactionIds))
    .map(b => ({ batch: b, count: b.transactionIds.filter(id => pendingBatchById.get(id) === b.id).length }))
    .filter(row => row.count > 0);
  const importDraft = (local && local.importDraft) || { preview: null, repaymentLinks: new Set(), items: [] };
  const credit = importDraft.preview?.creditPlan || {};
  const repayments = (credit.candidates || []).filter(c => !importDraft.repaymentLinks.has(c.entry.id));
  const missingSources = (credit.missingRepaymentSources || []).map(id => ({ id, entry: importDraft.items.find(t => t.id === id) }));
  const total = pending.length + repayments.length + missingSources.length;
  return { pending, batches, repayments, missingSources, total };
}

// ---------- 预算提醒（第四源：80% 阈值站内提醒）读取面 ----------
// 读取经页面桥（actions-legacy 装配的 listAlerts/alertsUnreadCount/
// alertsEnabled，内部走 store 权威 + QingZhangBudgetAlerts 纯函数）。
// 桥键缺席（vm/冒烟宿主、模块未加载）→ null：徽标不计入、分区不渲染
// （如实空态，不造假数据）。listAlerts 是纯读取——查看收件箱绝不触发
// 任何保存；只有用户点「标为已读」才走 markBudgetAlertRead（一次权威提交）。
function budgetAlertsEnabled() {
  const bridge = host().QingZhangHzAppPages;
  try { return Boolean(bridge && typeof bridge.alertsEnabled === 'function' && bridge.alertsEnabled()); } catch { return false; }
}
function budgetAlertsList() {
  const bridge = host().QingZhangHzAppPages;
  if (!bridge || typeof bridge.listAlerts !== 'function') return null;
  try {
    const list = bridge.listAlerts(contextState().transactions, new Date());
    // 免打扰投影（Settings 通知特性）：窗口内未读提醒暂不展示（已读历史
    // 照常）；桥缺席 → 原样。快照/读状态不改写，窗口结束后原 id 恢复。
    if (bridge && typeof bridge.projectAlertsForQuiet === 'function') {
      const projected = bridge.projectAlertsForQuiet(list, new Date());
      return projected && Array.isArray(projected.alerts) ? projected.alerts : list;
    }
    return list;
  } catch { return null; }
}
function budgetAlertsUnread() {
  const bridge = host().QingZhangHzAppPages;
  if (!bridge || typeof bridge.alertsUnreadCount !== 'function') return 0;
  try {
    const now = new Date();
    const list = bridge.listAlerts ? bridge.listAlerts(contextState().transactions, now) : null;
    if (bridge && typeof bridge.projectAlertsForQuiet === 'function' && Array.isArray(list)) {
      const projected = bridge.projectAlertsForQuiet(list, now);
      const visible = projected && Array.isArray(projected.alerts) ? projected.alerts : list;
      return visible.filter(alert => !alert.readAt).length;
    }
    return Number(bridge.alertsUnreadCount(contextState().transactions, now)) || 0;
  } catch { return 0; }
}
// 提醒阈值百分比（展示投影，整数分换算）：零预算有支出按 100%。
function alertPercentOf(alert) {
  if (!Number.isSafeInteger(alert.spentCents) || !Number.isSafeInteger(alert.budgetCents) || alert.budgetCents < 0) return null;
  if (alert.budgetCents === 0) return alert.spentCents > 0 ? 100 : 0;
  return Math.round(alert.spentCents * 100 / alert.budgetCents);
}
function alertTitle(alert) {
  return alert.categoryId === ''
    ? t('budgets.alerts.item.uncategorized', { currency: alert.currency })
    : t('budgets.alerts.item.title', { category: alert.categoryId, currency: alert.currency });
}
function alertBody(alert, percent) {
  return t('budgets.alerts.item.body', {
    spent: moneyCents(alert.spentCents, alert.currency),
    budget: moneyCents(alert.budgetCents, alert.currency),
    percent: percent === null ? '?' : percent,
  });
}

// ---------- 月度小结（第五源：Settings 通知面板生成的上一自然月小结） ----------
// 读取经页面桥（settings-notifications-bridge.js 装配的 listNotificationItems/
// notificationsUnreadCount/markNotificationRead/syncNotificationsOnInboxRead）。
// 桥键缺席 → null：分区不渲染、徽标不计入（如实空态，不造假数据）。
// 生成时机 = 应用打开/收件箱刷新时桥内到期检查（无后台进程；免打扰窗口内
// 排队，窗口结束后下一次刷新投递）——列表读取本身仍是纯读取。
function notificationItems() {
  const bridge = host().QingZhangHzAppPages;
  if (!bridge || typeof bridge.listNotificationItems !== 'function') return null;
  try { return bridge.listNotificationItems('personal'); } catch { return null; }
}
function notificationsUnread() {
  const bridge = host().QingZhangHzAppPages;
  if (!bridge || typeof bridge.notificationsUnreadCount !== 'function') return 0;
  try { return Number(bridge.notificationsUnreadCount('personal')) || 0; } catch { return 0; }
}
// 小结条目文案：面板特性私有 zh/en（不改共享 i18n.js），语言现取。
const NTF_TEXT = {
  zh: {
    'inbox.ntf.title': '月度小结',
    'inbox.ntf.item.title': '{month} 月度小结',
    'inbox.ntf.item.in': '收入 {amount}（{n} 笔）',
    'inbox.ntf.item.out': '支出 {amount}（{n} 笔）',
    'inbox.ntf.item.net': '结余 {amount}',
    'inbox.ntf.item.empty': '上一月没有收支记录。',
    'inbox.ntf.readat': '已读',
    'inbox.ntf.markread': '标为已读',
    'inbox.ntf.note': '来自上一自然月真实账本：按币种分列，不含转账与余额调整，不做折算。',
    'inbox.ntf.unread.aria': '未读',
    'inbox.ntf.quiet.held': '免打扰时段：{n} 条未读预算提醒暂缓显示，{end} 恢复（已读历史照常可见）。',
  },
  en: {
    'inbox.ntf.title': 'Monthly summaries',
    'inbox.ntf.item.title': 'Summary for {month}',
    'inbox.ntf.item.in': 'In {amount} ({n} entries)',
    'inbox.ntf.item.out': 'Out {amount} ({n} entries)',
    'inbox.ntf.item.net': 'Net {amount}',
    'inbox.ntf.item.empty': 'No income or spending last month.',
    'inbox.ntf.readat': 'Read',
    'inbox.ntf.markread': 'Mark as read',
    'inbox.ntf.note': 'From last calendar month\u2019s real ledger: per currency, excluding transfers and balance adjustments, no conversion.',
    'inbox.ntf.unread.aria': 'Unread',
    'inbox.ntf.quiet.held': 'Quiet hours: {n} unread budget alerts are held until {end} (read history stays visible).',
  },
};
function ntfText(key, params) {
  const I = host().QingZhangI18n;
  const dict = (I && typeof I.lang === 'function' && I.lang() === 'en') ? NTF_TEXT.en : NTF_TEXT.zh;
  let out = dict[key] != null ? dict[key] : key;
  if (params) for (const k of Object.keys(params)) out = out.split('{' + k + '}').join(String(params[k]));
  return out;
}
function summaryLine(item) {
  const payload = item && item.payload;
  const rows = payload && Array.isArray(payload.currencies) ? payload.currencies : [];
  if (!rows.length) return ntfText('inbox.ntf.item.empty');
  return rows.map(row => {
    const net = row.netCents >= 0 ? moneyCents(row.netCents, row.currency) : MINUS + moneyCents(-row.netCents, row.currency);
    return `${row.currency}: ${ntfText('inbox.ntf.item.in', { amount: moneyCents(row.incomeCents, row.currency), n: row.incomeCount })} · ${ntfText('inbox.ntf.item.out', { amount: moneyCents(row.expenseCents, row.currency), n: row.expenseCount })} · ${ntfText('inbox.ntf.item.net', { amount: net })}`;
  }).join(' / ');
}

// ---------- updateInboxBadge（hz-ui-app.js:2035-2038 形状保留 + 预算提醒未读） ----------
// 原三源 total + 组邀请 + 组织邀请逐字保留；预算提醒未读数仅当提醒开启
// 时计入（关闭 = 不打扰，徽标回到既有口径）。桥键缺席时为 0。
function updateInboxBadge(local) {
  const el = $('#navInboxCount');
  if (el) el.textContent = String(inboxSources(local).total + (local?.groupMode?.inviteCount || 0) + orgInviteCount(local) + (budgetAlertsEnabled() ? budgetAlertsUnread() : 0) + notificationsUnread());
}

// ---------- renderInbox（hz-ui-app.js:2041-2116 模板逐字迁入） ----------
function renderInboxBody(local) {
  const body = $('#inboxBody');
  if (!body) return;
  const L = host().QingZhangLedger;
  // 分类图标索引整轮只取一次权威账本（逐行取态会让成本随行数线性增长）。
  const state = contextState();
  const { pending, batches, repayments, missingSources, total } = inboxSources(local);
  // leadText（原版 :94）：有未办项时 N things need you，否则 You are all caught up.
  const lead = $('#inboxLead');
  if (lead) lead.textContent = total ? (total === 1 ? t('inbox.lead.one') : t('inbox.lead.n', {n: total})) : t('inbox.lead.done');
  // 筛选 chips（原版 :25/:90）：计数>0 才渲染 hz-chip__count；Scout 无本地数据源置灰；
  // people=组邀请数、club=组织邀请数，有数据时接通（点击跳 Together / 组织视图处理）。
  const chipDefs = [['all', t('inbox.chip.all')], ['needs', t('inbox.chip.needs')], ['scout', t('inbox.chip.scout')], ['people', t('inbox.chip.people')], ['club', t('inbox.chip.club')], ['coffer', t('inbox.chip.coffer')]];
  const chipLive = { people: local?.groupMode?.inviteCount || 0, club: orgInviteCount(local) };
  const chipDisabled = { scout: t('chart.notconnected.scout') };
  const chipsHtml = chipDefs.map(([id, label]) => {
    const disabledTitle = chipDisabled[id];
    const live = chipLive[id] || 0;
    const active = !disabledTitle && local.inboxFilter === id;
    // Needs you / Coffer 的计数：本地全部待办都是 Coffer（账本）域的 needs 项，两个档同为 total。
    const n = disabledTitle ? 0 : live || (id === 'people' || id === 'club' ? 0 : total);
    return `<button class="hz-chip${active ? ' is-active' : ''}" type="button" role="radio" aria-checked="${active ? 'true' : 'false'}"${disabledTitle ? ` disabled title="${disabledTitle}"` : ` data-inbox-filter="${id}"`}>${label}${n > 0 ? `<span class="hz-chip__count">${n}</span>` : ''}</button>`;
  }).join('');
  const timePart = s => { const m = /(\d{1,2}:\d{2})/.exec(String(s || '')); return m ? ` ${m[1]}` : ''; };
  const whenOf = t => `${esc(t.date)}${timePart(t.time)}`;
  // Needs you 区行结构（原版 :32-39）：hz-avatar + hz-li__main(title/sub/when) + 右侧动作；行内容按来源注入。
  // icon 参数可以是完整装饰性标记（分类图标，含用户自选）或既有固定图标 slug。
  const rowShell = (icon, title, sub, whenText, action) => {
    const iconHtml = typeof icon === 'string' && icon.startsWith('<') ? icon : `<span class="hz-i hz-i--${icon}" aria-hidden="true" style="width:55%;height:55%"></span>`;
    return `
    <div class="hz-li" style="align-items:flex-start;flex-wrap:wrap">
      <span class="hz-avatar">${iconHtml}</span>
      <span class="hz-li__main" style="min-width:220px"><span class="hz-li__title">${title}</span><span class="hz-li__sub">${sub}</span><span class="small hz-muted">${whenText}</span></span>
      <span style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-left:auto">${action}</span>
    </div>`;
  };
  const emptyCard = text => `<div class="hz-card hz-card--flush" style="overflow:hidden"><p class="small hz-muted" style="margin:0;padding:14px 20px">${text}</p></div>`;
  const sectionHtml = (hid, label, count, inner) => `
    <section style="display:flex;flex-direction:column;gap:10px" aria-labelledby="${hid}">
      <div style="display:flex;align-items:center;gap:10px"><h2 class="title-sm" id="${hid}">${label}</h2><span class="hz-count hz-count--quiet">${count}</span></div>
      ${inner}
    </section>`;
  // ① 待核对交易：动作跳既有 review 视图（确认分类只在 review 逐条做，不在这里批量确认）。
  const pendingSlice = pending.slice(0, 5);
  const pendingInner = pending.length
    ? `<div class="hz-card hz-card--flush" style="overflow:hidden">${pendingSlice.map(txn => rowShell(
        categoryIconSpan(txn.category, L.flowOf(txn), categoryIconValue(state, txn.category, L.flowOf(txn)), categoryIcon(txn.category, L.flowOf(txn))),
        esc(txn.merchant),
        `${esc(txn.category)} · ${esc(txn.account)} · ${L.flowOf(txn) === 'income' ? '+' : MINUS}${money(Math.abs(txn.amount), txn.currency)}`,
        whenOf(txn),
        `<button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-inbox-review="1">${t('inbox.action.review')}</button>`
      )).join('')}</div>${pending.length > 5 ? `<p class="small hz-muted" style="margin:0">${esc(t('review.confirmcount', {n: pending.length}))}</p>` : ''}`
    : emptyCard(t('review.empty'));
  // ② 导入批次未核对：新批次在前（与 renderTransactions 的批次列表同序）；动作同样跳 review 视图核对条目。
  const batchRows = batches.slice().reverse();
  const batchesInner = batchRows.length
    ? `<div class="hz-card hz-card--flush" style="overflow:hidden">${batchRows.slice(0, 5).map(({ batch, count }) => {
        const ts = Date.parse(batch.importedAt);
        return rowShell(
          'file-spreadsheet',
          esc(batch.label || t('inbox.batch.label')),
          esc(t('inbox.batch.sub', {total: batch.transactionIds?.length || 0, count})),
          Number.isFinite(ts) ? esc(new Date(ts).toLocaleString(localeOf())) : t('inbox.batch.date.unknown'),
          `<button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-inbox-review="1">${t('inbox.action.review')}</button>`
        );
      }).join('')}</div>${batchRows.length > 5 ? `<p class="small hz-muted" style="margin:0">${esc(t('review.batch.pendingcount', {n: batchRows.length}))}</p>` : ''}`
    : emptyCard(t('review.batch.empty'));
  // ③ 还款待核对：动作回到进行中的导入核对（openModal 不 reset，会话草稿原样保留）；无会话时显示空态说明。
  const repaymentRows = [...repayments.map(c => ({ kind: 'link', entry: c.entry })), ...missingSources.map(m => ({ kind: 'source', entry: m.entry, id: m.id }))];
  const repayInner = repaymentRows.length
    ? `<div class="hz-card hz-card--flush" style="overflow:hidden">${repaymentRows.slice(0, 5).map(row => row.kind === 'link'
        ? rowShell('credit-card', esc(row.entry.merchant), esc(t('inbox.repay.link', {amount: money(Math.abs(row.entry.amount), row.entry.currency)})), whenOf(row.entry), `<button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-inbox-import="1">${t('inbox.action.backimport')}</button>`)
        : rowShell('credit-card', esc(row.entry?.merchant || row.id), t('inbox.repay.source'), row.entry ? whenOf(row.entry) : '—', `<button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-inbox-import="1">${t('inbox.action.backimport')}</button>`)
      ).join('')}</div>${repaymentRows.length > 5 ? `<p class="small hz-muted" style="margin:0">${esc(t('review.repayment.pendingcount', {n: repaymentRows.length}))}</p>` : ''}`
    : emptyCard(t('review.repayment.empty'));
  // ④ 预算提醒（80% 阈值）：新分区，不动既有三源口径。仅当提醒开启且桥
  // 键在场时渲染（缺席 → 分区不出现，与「未接通」源不同——这里是真有
  // 数据才显示）；行上「标为已读」（唯一写动作）+「查看」/行点击跳预算页
  // 该提醒所在月份（navigateBudgets 经 runtime 手递）。未读行加视觉区分
  // （hz-chip 计数徽标 + 未读圆点），已读行降透明度。全量渲染（不截断，
  // 已读历史与未读提醒同等可达——徽标仍只计未读）。
  const alertsEnabledNow = budgetAlertsEnabled();
  const alerts = alertsEnabledNow ? (budgetAlertsList() || []) : null;
  // 免打扰暂缓说明（有被压下的未读提醒才显示；恢复时刻来自同一窗口判定）。
  let quietHeldNote = '';
  if (alertsEnabledNow) {
    const bridge = host().QingZhangHzAppPages;
    try {
      if (bridge && typeof bridge.projectAlertsForQuiet === 'function') {
        const raw = bridge.listAlerts ? bridge.listAlerts(contextState().transactions, new Date()) : [];
        const projected = bridge.projectAlertsForQuiet(raw, new Date());
        if (projected && projected.held > 0 && projected.releaseAt) {
          const end = projected.releaseAt;
          const endText = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
          quietHeldNote = `<p class="small hz-muted" style="margin:0" data-inbox-quiet-held>${esc(ntfText('inbox.ntf.quiet.held', { n: projected.held, end: endText }))}</p>`;
        }
      }
    } catch { /* 投影失败不阻断渲染 */ }
  }
  const alertMarking = local.markingRead || new Set();
  const alertsInner = alerts && alerts.length
    ? `<div class="hz-card hz-card--flush" style="overflow:hidden">${alerts.map(alert => {
        const percent = alertPercentOf(alert);
        const unread = !alert.readAt;
        const marking = alertMarking.has(alert.id);
        return `<div class="hz-li${unread ? '' : ' hz-is-read'}" style="align-items:flex-start;flex-wrap:wrap;${unread ? '' : 'opacity:.55'}" data-inbox-alert="${esc(alert.id)}">
      <span class="hz-avatar"><span class="hz-i hz-i--chart-pie" aria-hidden="true" style="width:55%;height:55%"></span></span>
      <span class="hz-li__main" style="min-width:220px"><span class="hz-li__title">${esc(alertTitle(alert))}${unread ? ` <span class="hz-count" aria-label="${esc(t('inbox.alerts.unread.aria'))}">●</span>` : ''}</span><span class="hz-li__sub">${esc(alertBody(alert, percent))}${alert.spentCents > alert.budgetCents ? ` · ${esc(t('budgets.alerts.overspent', { amount: moneyCents(alert.spentCents - alert.budgetCents, alert.currency) }))}` : ''}</span><span class="small hz-muted">${esc(t('inbox.alerts.month', { month: alert.month }))}${alert.readAt ? ` · ${esc(t('inbox.alerts.readat'))}` : ''}</span></span>
      <span style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-left:auto">
        ${unread ? `<button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-inbox-alert-read="${esc(alert.id)}" ${marking ? 'disabled' : ''}>${esc(marking ? t('mm.form.saving') : t('budgets.alerts.markread'))}</button>` : ''}
        <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-inbox-alert-goto="${esc(alert.month)}">${t('inbox.alerts.goto')}</button>
      </span>
    </div>`;
      }).join('')}</div>`
    : emptyCard(t(alertsEnabledNow ? 'budgets.alerts.empty' : 'budgets.alerts.disabled.short'));
  const alertsSection = alertsEnabledNow
    ? sectionHtml('inboxAlertsH', t('inbox.alerts.title'), alerts ? alerts.length : 0, quietHeldNote + alertsInner)
    : '';
  // 免打扰全部压下（可见列表空但确有暂缓）时分区仍要出现——否则用户
  // 看不到「暂缓 N 条、何时恢复」的如实说明（空态吞掉提示 = 假安静）。
  const alertsSectionVisible = alertsEnabledNow && (alertsSection && ((alerts && alerts.length > 0) || quietHeldNote));
  // ⑤ 月度小结（Settings 通知特性）：桥键缺席 → 分区不出现（null）；
  // 有条目才渲染（含已读历史——徽标只计未读）。行上「标为已读」是唯一
  // 写动作（markNotificationRead：一次 expectedRevision 权威提交，409
  // 保持 before）；行体展示真实按币种收支（整数分快照，moneyCents 投影）。
  const ntfItems = notificationItems();
  const ntfMarking = local.markingNtfRead || new Set();
  const ntfInner = ntfItems && ntfItems.length
    ? `<div class="hz-card hz-card--flush" style="overflow:hidden">${ntfItems.map(item => {
        const unread = !item.readAt;
        const marking = ntfMarking.has(item.id);
        const createdTs = Date.parse(item.createdAt);
        return `<div class="hz-li${unread ? '' : ' hz-is-read'}" style="align-items:flex-start;flex-wrap:wrap;${unread ? '' : 'opacity:.55'}" data-inbox-ntf="${esc(item.id)}">
      <span class="hz-avatar"><span class="hz-i hz-i--calendar" aria-hidden="true" style="width:55%;height:55%"></span></span>
      <span class="hz-li__main" style="min-width:220px"><span class="hz-li__title">${esc(ntfText('inbox.ntf.item.title', { month: item.month }))}${unread ? ` <span class="hz-count" aria-label="${esc(ntfText('inbox.ntf.unread.aria'))}">●</span>` : ''}</span><span class="hz-li__sub">${esc(summaryLine(item))}</span><span class="small hz-muted">${Number.isFinite(createdTs) ? esc(new Date(createdTs).toLocaleString(localeOf())) : '—'}${item.readAt ? ` · ${esc(ntfText('inbox.ntf.readat'))}` : ''}</span></span>
      <span style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-left:auto">
        ${unread ? `<button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-inbox-ntf-read="${esc(item.id)}" ${marking ? 'disabled' : ''}>${esc(marking ? t('mm.form.saving') : ntfText('inbox.ntf.markread'))}</button>` : ''}
      </span>
    </div>`;
      }).join('')}</div><p class="small hz-muted" style="margin:0">${esc(ntfText('inbox.ntf.note'))}</p>`
    : '';
  const ntfSection = ntfItems && ntfItems.length
    ? sectionHtml('inboxNtfH', ntfText('inbox.ntf.title'), ntfItems.length, ntfInner)
    : '';
  // 空态（原版 :59-61）：全部源（三源 + 提醒）为空时只渲染 Nothing here；
  // 三源空但提醒存在（含已读历史）时仍渲染提醒分区——列表可见性按提醒
  // 总数 alerts.length 判定，已读历史不该让收件箱消失（徽标另走未读口径，
  // 见 updateInboxBadge：全读后徽标如实为 0）。
  body.innerHTML = `
    <div style="display:flex;gap:6px;flex-wrap:wrap" role="radiogroup" aria-label="${esc(t('inbox.chip.show.aria'))}">${chipsHtml}</div>
    ${total ? `${sectionHtml('inboxPendingH', t('inbox.section.pending'), pending.length, pendingInner)}
    ${sectionHtml('inboxBatchesH', t('inbox.section.batches'), batches.length, batchesInner)}
    ${sectionHtml('inboxRepayH', t('inbox.section.repay'), repayments.length + missingSources.length, repayInner)}
    ${alertsSection}${ntfSection}`
      : `${alertsSectionVisible ? alertsSection : ''}${ntfSection || (alertsSectionVisible ? '' : `<div class="hz-empty hz-pop-in"><span class="hz-cat hz-cat--lg hz-cat--in"><span class="hz-i hz-i--check-check" aria-hidden="true"></span></span><span class="hz-empty__title">${t('inbox.empty.title')}</span><span class="hz-empty__text">${t('inbox.empty.text')}</span></div>`)}`}`;
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  // 页面局部状态（hz-ui-app.js:93 inboxFilter 迁入）；orgMode/groupMode 是
  // 跨页共享 → 读闭包可见面（兼容批次：importDraft/orgMode/groupMode 经
  // window.QingZhangHzAppPages 注入，迁移控制器批次 4 提供前为空——空态如实）。
  // markingRead：在途「标为已读」的提醒 id 集合（行内按钮禁用防双提交；
  // commit 层 inFlight 是最后防线）。查看收件箱本身零写入。
  const local = {
    inboxFilter: 'all',
    markingRead: new Set(),
    markingNtfRead: new Set(),
    get importDraft() { const bridge = host().QingZhangHzAppPages; return bridge && bridge.importDraft; },
    get orgMode() { const bridge = host().QingZhangHzAppPages; return (bridge && bridge.orgMode) || { orgCount: null, inviteCount: 0 }; },
    get groupMode() { const bridge = host().QingZhangHzAppPages; return (bridge && bridge.groupMode) || { inviteCount: 0 }; },
  };
  let disposed = false;
  let renderVersion = 0;
  const cleanups = [];
  let quietTimer = null;   // 免打扰下一边界（进入/退出）的一次性定时器（unmount 清除）

  // 免打扰双边界调度：nextQuietTransition 给出下一次边界（窗口外 → 进入
  // start；窗口内 → 退出 end，跨午夜由纯函数进位）。到点重渲（进入 →
  // 未读提醒压下/徽标回落；退出 → 原 id 恢复/徽标回升/排队小结此时才到期
  // 投递），render 再排下一个边界。每次 render 重排（偏好被改短/关闭时
  // 旧 timer 先清除——取消语义）；disposed 后绝不触发。桥缺席 → 不设
  // timer（refresh-on-open 兜底）。
  function scheduleQuietRelease() {
    if (quietTimer) { clearTimeout(quietTimer); quietTimer = null; }
    if (disposed) return;
    const bridge = host().QingZhangHzAppPages;
    if (!bridge || typeof bridge.nextQuietTransition !== 'function') return;
    let transition = null;
    try { transition = bridge.nextQuietTransition(new Date()); } catch { return; }
    if (!transition || !(transition.at instanceof Date) || Number.isNaN(transition.at.getTime())) return;
    const delay = Math.max(0, transition.at.getTime() - Date.now()) + 50;
    // setTimeout 32 位上限防御（窗口边界 ≤24h，正常远小于上限）；到点
    // render → scheduleQuietRelease 续排下一边界。
    quietTimer = setTimeout(() => {
      quietTimer = null;
      if (disposed) return;
      render({});
    }, Math.min(delay, 2147483647));
  }

  // 标为已读：唯一写动作（一次 expectedRevision 权威提交；失败保持 before，
  // 提交层已 toast 错误，页面在途标记复位即可重试）。
  async function markAlertRead(id) {
    const bridge = host().QingZhangHzAppPages;
    if (!bridge || typeof bridge.markBudgetAlertRead !== 'function' || local.markingRead.has(id)) return;
    local.markingRead.add(id);
    render({});
    try {
      await bridge.markBudgetAlertRead(id);
      if (disposed) return;
    } catch (e) { /* 失败：提交层已提示（toast/存储警告条），这里复位重试入口 */ }
    finally {
      if (!disposed) { local.markingRead.delete(id); render({}); }
    }
  }
  // 月度小结标已读：与 markAlertRead 同款（一次权威提交；失败提交层已
  // toast，页面复位在途标记即可重试；dispose 后晚到响应不写 DOM）。
  async function markNtfRead(id) {
    const bridge = host().QingZhangHzAppPages;
    if (!bridge || typeof bridge.markNotificationRead !== 'function' || local.markingNtfRead.has(id)) return;
    local.markingNtfRead.add(id);
    render({});
    try {
      await bridge.markNotificationRead(id);
      if (disposed) return;
    } catch (e) { /* 失败：提交层已提示，复位重试入口 */ }
    finally {
      if (!disposed) { local.markingNtfRead.delete(id); render({}); }
    }
  }
  // 跳预算页提醒所在月份：经桥 navigateBudgets（store.runtime 手递，
  // 预算页 render 消费一次即清除）；桥缺席（vm/冒烟）无动作。
  function gotoBudgetMonth(month) {
    const bridge = host().QingZhangHzAppPages;
    if (bridge && typeof bridge.navigateBudgets === 'function') bridge.navigateBudgets(month);
    else if (context && context.navigate) context.navigate({ view: 'budgets', params: {} });
  }

  function mount(root) {
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#inboxBody') : null);
    if (!pageRoot) return [];
    // chips 筛选 + 「回到导入核对」 + data-view="review" 跳转 + 预算提醒行
    // 动作（标已读/查看）：页面根委托（原 handleAction d.inboxFilter/
    // d.inboxImport 分支 :4502-4503 迁入 + 本批次提醒行新增）。
    const onClick = event => {
      if (disposed) return;
      const button = event.target.closest ? event.target.closest('button') : null;
      if (!button) return;
      if (button.dataset.inboxFilter) { local.inboxFilter = button.dataset.inboxFilter; render({}); return; }
      if (button.dataset.inboxImport) {
        // 回到进行中的导入核对：不 reset，会话草稿原样保留（openModal('#importModal')）。
        const importModal = typeof document !== 'undefined' ? document.querySelector('#importModal') : null;
        if (importModal) { importModal.hidden = false; importModal.classList.remove('qz-hidden'); }
        return;
      }
      if (button.dataset.inboxAlertRead) { markAlertRead(button.dataset.inboxAlertRead); return; }
      if (button.dataset.inboxNtfRead) { markNtfRead(button.dataset.inboxNtfRead); return; }
      if (button.dataset.inboxAlertGoto) { gotoBudgetMonth(button.dataset.inboxAlertGoto); return; }
      if (button.dataset.inboxReview) { context.navigate({ view: 'review', params: { inbox: '1' } }); return; }
      if (button.dataset.view && !button.dataset.openSettingsTab) { context.navigate({ view: button.dataset.view, params: {} }); return; }
    };
    pageRoot.addEventListener('click', onClick);
    const cleanup = () => pageRoot.removeEventListener('click', onClick);
    cleanups.push(cleanup);
    return [cleanup];
  }

  function render(params) {
    const version = ++renderVersion;
    if (disposed || version !== renderVersion) return;
    renderInboxBody(local);
    updateInboxBadge(local);
    scheduleQuietRelease();
    // 月度小结到期检查（应用打开/收件箱刷新时；无后台进程）：桥缺席
    // no-op；静音窗口内排队零写入；真到期才一次权威提交，完成后重渲
    // （disposed/version 守卫：晚到结果不写已卸载页面）。
    const bridge = host().QingZhangHzAppPages;
    if (bridge && typeof bridge.syncNotificationsOnInboxRead === 'function') {
      Promise.resolve()
        .then(() => bridge.syncNotificationsOnInboxRead({ scope: 'personal' }))
        .then(result => {
          if (disposed || version !== renderVersion) return;
          if (result && result.delivered) { renderInboxBody(local); updateInboxBadge(local); }
        })
        .catch(() => { /* 到期检查失败不阻断收件箱（下次刷新重试） */ });
    }
  }

  function unmount() {
    disposed = true;
    if (quietTimer) { clearTimeout(quietTimer); quietTimer = null; }
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() { return false; }

  return { id: 'inbox', mount, render, unmount, hasDraft, local, inboxSources: () => inboxSources(local), updateInboxBadge: () => updateInboxBadge(local) };
}
