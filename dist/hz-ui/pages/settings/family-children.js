// =========================================================
// pages/settings/family-children.js — Settings 家庭面板「孩子（私人）」专用模块
//
// 真实数据契约（server/features/child-profiles.mjs + server/services/child-profiles.mjs，
// localdev 和 cloud 共用接口）：
//  - GET    /api/family-kids/profiles → { profiles:[{id,name,weeklyAllowances,
//    savingGoal,revision,createdAt,updatedAt}], savings:[{id,profileId,amount,
//    note,date,createdAt}], requests:[{id,profileId,amount,note,status,
//    decidedAmount,decidedAt,revision,createdAt,updatedAt}] }。
//    仅返回认证账号（属主）自己的档案与下属数据。
//  - POST   /api/family-kids/profiles {name} → 201 档案（revision 1）。
//  - PATCH  /api/family-kids/profiles/:id { name?/weeklyAllowances?/savingGoal?,
//    expectedRevision } → 409（过期 revision）/ 200 新档案。
//  - POST   /api/family-kids/profiles/:id/savings {amount,note?,date?} → 201 追加记录。
//  - POST   /api/family-kids/profiles/:id/requests {amount,note?} → 201 请求（revision 1）。
//  - POST   /api/family-kids/requests/:id/decision {outcome:'approved'|'half'|
//    'rejected', expectedRevision} → 200 决定（exactly once：已决定的再次决定
//    服务端一律 409「该请求已做出决定，不可再次决定。」）。
//
// 权限语义：这些端点只认「认证 + 属主账号」，与群组成员身份完全无关——同
// 群组其他成员（哪怕组长/admin）也访问不到本账号的孩子档案。本模块如实
// 展示该私有边界提示，且绝不把群组数据混入孩子档案区。
//
// 记录语义（诚实性纪律）：决定（全额/半额/拒绝）只是记录，不自动改动任何
// 余额/储蓄/零花钱；半额的决定金额由服务端按分精度取整（10.01 → 5.01），
// 客户端只展示服务端权威值。
//
// 409 冲突 UX：双语提示 + 自动重读权威数据（load()），草稿（各输入框内容）
// 保留在 local 状态、重读后仍可一键重试；绝不静默覆盖权威数据。
//
// 结构：本模块由 family.js 挂到自己的专属宿主节点（data-family-kids-host），
// 事件监听绑在本模块自己的容器上；render 可重复调用（先摘旧容器再建新），
// dispose 失效在途请求。family.js 只做挂载/卸载接线，不承载本区逻辑。
// 双语：面板内 zh/en 字典（不改共享 i18n.js），语言每次渲染现取
// window.QingZhangI18n.lang()，缺席回落中文。用户可控文本全部 esc() 转义。
// 模块无顶层副作用，Node 可直接 import。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}

// 星期标签（0=周日，与 JS Date.getDay 一致；服务端同一集合）。
// 规则行用自然短语（每周一…每周日 / Every Sunday…Every Saturday），
// 下拉选项用短标签（周日…周六 / Sun…Sat）。
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAY_PHRASE_ZH = ['每周日', '每周一', '每周二', '每周三', '每周四', '每周五', '每周六'];
const WEEKDAY_PHRASE_EN = ['Every Sunday', 'Every Monday', 'Every Tuesday', 'Every Wednesday', 'Every Thursday', 'Every Friday', 'Every Saturday'];
const WEEKDAY_SHORT_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const WEEKDAY_SHORT_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const OUTCOMES = ['approved', 'half', 'rejected'];

// 儿童金额口径：一律固定 CNY 明示（不跟随显示偏好币种换算，也不改全局偏好）。
// 金额统一先转整数分（杜绝浮点误差），再以两位小数展示。
const toCents = value => Math.round(Number(value) * 100);
const cny = cents => `CNY ¥${(Number(cents) / 100).toFixed(2)}`;

// ---------- 模块私有双语文案（key 集合 zh/en 必须一致，回归钉死） ----------
const zh = {
  'kids.title': '孩子（私人）',
  'kids.subtitle': '为孩子建立档案，记录每周零花钱、储蓄目标与孩子的请求。',
  'kids.privacy': '孩子档案按监护人私有：只有创建者账号可以看到并管理这些数据；群组成员身份（包括管理员）不授予任何监护人权限。',
  'kids.cloud': '当前部署未启用孩子档案服务。',
  'kids.fetch.unavailable': '网络功能未就绪，无法读取孩子档案。',
  'kids.loading': '正在读取孩子档案…',
  'kids.load.error': '孩子档案读取失败：{message}',
  'kids.retry': '重试',
  'kids.empty': '还没有孩子档案。在下方为孩子创建一个档案。',
  'kids.count': '{n} 个孩子档案',
  'kids.create.title': '新建孩子档案',
  'kids.create.name.label': '孩子姓名',
  'kids.create.name.placeholder': '例如：小禾',
  'kids.create.btn': '创建档案',
  'kids.creating': '创建中…',
  'kids.create.success': '已创建「{name}」的档案。',
  'kids.err.name': '请输入 1 至 40 个字符的孩子姓名。',
  'kids.err.create': '创建失败：{message}',
  'kids.allowance.title': '每周零花钱',
  'kids.allowance.empty': '还没有每周零花钱规则。',
  'kids.allowance.amount.label': '金额',
  'kids.allowance.weekday.label': '星期',
  'kids.allowance.name.label': '名称（可选）',
  'kids.allowance.add': '添加规则',
  'kids.allowance.adding': '添加中…',
  'kids.allowance.success': '零花钱规则已更新。',
  'kids.allowance.remove': '删除规则',
  'kids.err.allowance.amount': '零花钱金额需为大于 0 的数字。',
  'kids.err.weekday': '请选择有效的星期。',
  'kids.goal.title': '储蓄目标',
  'kids.goal.empty': '还没有储蓄目标。',
  'kids.goal.progress': '已存 {saved} · 目标 {target} · 还差 {remaining}',
  'kids.goal.target.label': '目标金额',
  'kids.goal.name.label': '目标名称（可选）',
  'kids.goal.save': '保存目标',
  'kids.goal.clear': '清除目标',
  'kids.goal.saving': '保存中…',
  'kids.goal.success': '储蓄目标已更新。',
  'kids.err.goal.amount': '储蓄目标金额需为大于 0 的数字。',
  'kids.savings.title': '已记录储蓄',
  'kids.savings.empty': '还没有储蓄记录。',
  'kids.savings.amount.label': '金额',
  'kids.savings.note.label': '备注（可选）',
  'kids.savings.date.label': '日期',
  'kids.savings.add': '记录储蓄',
  'kids.savings.adding': '记录中…',
  'kids.savings.success': '已记录一笔储蓄（记录，不改动任何余额）。',
  'kids.err.savings.amount': '储蓄金额需为大于 0 的数字。',
  'kids.requests.title': '孩子的请求（家长代记）',
  'kids.requests.empty': '还没有请求记录。',
  'kids.requests.amount.label': '金额',
  'kids.requests.note.label': '说明（可选）',
  'kids.requests.add': '记录请求',
  'kids.requests.adding': '记录中…',
  'kids.requests.success': '已记录请求（待决定）。',
  'kids.requests.pending': '待决定',
  'kids.requests.approved': '已全额批准',
  'kids.requests.half': '已半额批准',
  'kids.requests.rejected': '已拒绝',
  'kids.requests.locked': '已决定：该行锁定，不可再改。',
  'kids.requests.decided.amount': '决定金额：{amount}',
  'kids.requests.approve': '全额批准',
  'kids.requests.halfapprove': '半额批准',
  'kids.requests.reject': '拒绝',
  'kids.requests.deciding': '决定中…',
  'kids.requests.recordnote': '决定仅作为记录保存，不会自动改动任何余额、储蓄或零花钱，也不模拟资金变动。',
  'kids.err.requests.amount': '请求金额需为大于 0 的数字。',
  'kids.err.save': '操作失败：{message}',
  'kids.conflict': '数据已被其他会话更新：已重新读取权威数据，你的输入已保留，请重试。',
};
const en = {
  'kids.title': 'Children (private)',
  'kids.subtitle': 'Create a profile for each child and track weekly allowances, savings and their requests.',
  'kids.privacy': 'Child profiles are private per guardian: only the account that created them can see and manage this data. Group membership (including admins) never grants guardian rights.',
  'kids.cloud': 'Child profiles are unavailable in this deployment.',
  'kids.fetch.unavailable': 'The network is not ready, so child profiles cannot be loaded.',
  'kids.loading': 'Loading child profiles…',
  'kids.load.error': 'Could not load child profiles: {message}',
  'kids.retry': 'Retry',
  'kids.empty': 'No child profiles yet. Create one for your child below.',
  'kids.count': '{n} child profiles',
  'kids.create.title': 'New child profile',
  'kids.create.name.label': 'Child’s name',
  'kids.create.name.placeholder': 'e.g. Xiao He',
  'kids.create.btn': 'Create profile',
  'kids.creating': 'Creating…',
  'kids.create.success': 'Created a profile for “{name}”.',
  'kids.err.name': 'The child’s name must be 1–40 characters.',
  'kids.err.create': 'Could not create the profile: {message}',
  'kids.allowance.title': 'Weekly allowances',
  'kids.allowance.empty': 'No weekly allowance rules yet.',
  'kids.allowance.amount.label': 'Amount',
  'kids.allowance.weekday.label': 'Weekday',
  'kids.allowance.name.label': 'Label (optional)',
  'kids.allowance.add': 'Add rule',
  'kids.allowance.adding': 'Adding…',
  'kids.allowance.success': 'Allowance rules updated.',
  'kids.allowance.remove': 'Remove rule',
  'kids.err.allowance.amount': 'The allowance amount must be a number greater than 0.',
  'kids.err.weekday': 'Pick a valid weekday.',
  'kids.goal.title': 'Saving goal',
  'kids.goal.empty': 'No saving goal yet.',
  'kids.goal.progress': 'Saved {saved} · Goal {target} · {remaining} to go',
  'kids.goal.target.label': 'Target amount',
  'kids.goal.name.label': 'Goal label (optional)',
  'kids.goal.save': 'Save goal',
  'kids.goal.clear': 'Clear goal',
  'kids.goal.saving': 'Saving…',
  'kids.goal.success': 'Saving goal updated.',
  'kids.err.goal.amount': 'The goal amount must be a number greater than 0.',
  'kids.savings.title': 'Recorded savings',
  'kids.savings.empty': 'No savings recorded yet.',
  'kids.savings.amount.label': 'Amount',
  'kids.savings.note.label': 'Note (optional)',
  'kids.savings.date.label': 'Date',
  'kids.savings.add': 'Record savings',
  'kids.savings.adding': 'Recording…',
  'kids.savings.success': 'Savings recorded (a record only — nothing else changes).',
  'kids.err.savings.amount': 'The savings amount must be a number greater than 0.',
  'kids.requests.title': 'Child requests (recorded by you)',
  'kids.requests.empty': 'No requests recorded yet.',
  'kids.requests.amount.label': 'Amount',
  'kids.requests.note.label': 'Note (optional)',
  'kids.requests.add': 'Record request',
  'kids.requests.adding': 'Recording…',
  'kids.requests.success': 'Request recorded (pending decision).',
  'kids.requests.pending': 'Pending',
  'kids.requests.approved': 'Fully approved',
  'kids.requests.half': 'Half approved',
  'kids.requests.rejected': 'Rejected',
  'kids.requests.locked': 'Decided: this row is locked and cannot be changed.',
  'kids.requests.decided.amount': 'Decided amount: {amount}',
  'kids.requests.approve': 'Approve in full',
  'kids.requests.halfapprove': 'Approve half',
  'kids.requests.reject': 'Reject',
  'kids.requests.deciding': 'Deciding…',
  'kids.requests.recordnote': 'The decision is kept as a record only: it never changes any balance, savings or allowance, and simulates no money movement.',
  'kids.err.requests.amount': 'The request amount must be a number greater than 0.',
  'kids.err.save': 'The operation failed: {message}',
  'kids.conflict': 'The data was updated by another session: authoritative data has been re-read and your input is kept — please retry.',
};

function interpolate(text, params) {
  let out = String(text);
  if (params) for (const k of Object.keys(params)) out = out.split('{' + k + '}').join(String(params[k]));
  return out;
}

// ---------- createChildrenSection ----------
// context 真实能力子集：{ store, authHeaders, isStale? }（settings/index.js
// panelContext 的真实字段）。请求走全局 fetch（与 settings profile 面板同款：
// 相对路径 + context.authHeaders()），失败反馈保留输入可重试。
export function createChildrenSection(context) {
  const store = (context && context.store) || null;
  let container = null;   // 本模块自己的容器（挂在 family.js 给的宿主节点下）
  let boundContainer = null;
  let disposed = false;
  let loadSeq = 0;        // 取数代数：任何新取数使旧取数结果作废（竞态保护）
  let opSeq = 0;
  const pendingOps = new Set(); // 在途写操作：期间禁用全部动作按钮
  const local = {
    loading: false,
    loadError: null,
    fetchUnavailable: false,   // 云端部署 / fetch 缺席：如实降级
    profiles: null,            // 权威档案（null = 尚未加载完成）
    savings: [],
    requests: [],
    createDraft: '',
    createNotice: '', createError: '',
    drafts: {},                // profileId → 各表单草稿
    notice: {},                // profileId → { ok, error, conflict }
    decidingOp: {},            // requestId → op id（决定按钮「决定中…」）
  };

  function text(key, params) {
    const I = host().QingZhangI18n;
    const lang = (I && typeof I.lang === 'function' && I.lang() === 'en') ? 'en' : 'zh';
    const dict = lang === 'en' ? en : zh;
    return interpolate(dict[key] != null ? dict[key] : key, params);
  }
  function weekdayLabel(day) {
    const I = host().QingZhangI18n;
    const lang = (I && typeof I.lang === 'function' && I.lang() === 'en') ? 'en' : 'zh';
    const phrases = lang === 'en' ? WEEKDAY_PHRASE_EN : WEEKDAY_PHRASE_ZH;
    return phrases[day] != null ? phrases[day] : String(day);
  }
  function weekdayShort(day) {
    const I = host().QingZhangI18n;
    const lang = (I && typeof I.lang === 'function' && I.lang() === 'en') ? 'en' : 'zh';
    const shorts = lang === 'en' ? WEEKDAY_SHORT_EN : WEEKDAY_SHORT_ZH;
    return shorts[day] != null ? shorts[day] : String(day);
  }
  // 已存合计：逐条转整数分后求和（杜绝浮点误差），统一以固定 CNY 展示。
  function savedCentsOf(profileId) {
    return savingsOf(profileId).reduce((total, record) => total + toCents(record.amount), 0);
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
  // 在途禁用：写操作进行中 + 写成功后的权威重读进行中（重读未完成前本地
  // revision 可能过期，禁用按钮防止下一次写用过期快照而 409）。
  let refreshing = 0;
  const busy = () => pendingOps.size > 0 || refreshing > 0;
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

  function draftOf(profileId) {
    if (!local.drafts[profileId]) {
      local.drafts[profileId] = {
        allowanceAmount: '', allowanceWeekday: 1, allowanceLabel: '',
        goalTarget: '', goalLabel: '',
        savingAmount: '', savingNote: '', savingDate: clientToday(),
        requestAmount: '', requestNote: '',
      };
    }
    return local.drafts[profileId];
  }
  function clientToday() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function parseAmount(value) {
    const trimmed = String(value ?? '').trim();
    if (!trimmed) return null;
    const number = Number(trimmed);
    if (!Number.isFinite(number) || number <= 0) return null;
    return number;
  }
  const savingsOf = profileId => local.savings.filter(item => item.profileId === profileId);
  const requestsOf = profileId => local.requests.filter(item => item.profileId === profileId);

  // ---------- 渲染 ----------
  function statusBadge(label) {
    return `<span class="hz-scope hz-scope--private">${esc(label)}</span>`;
  }
  function amountCell(value) {
    return `<span class="qz-amount" style="font-variant-numeric:tabular-nums">${esc(value)}</span>`;
  }

  function allowanceBlock(profile) {
    const pid = profile.id;
    const draft = draftOf(pid);
    const rows = (profile.weeklyAllowances || []).map(rule => `<div class="hz-rows__row" role="row" data-kids-allowance="${esc(rule.id)}">` +
      `<span role="cell">${esc(weekdayLabel(rule.weekday))}${rule.label ? ` · ${esc(rule.label)}` : ''}</span>` +
      `<span role="cell">${amountCell(cny(toCents(rule.amount)))}</span>` +
      `<span role="cell"><button class="hz-textbtn" type="button" data-kids-allowance-remove="${esc(pid)}:${esc(rule.id)}"${busy() ? ' disabled' : ''}>${esc(text('kids.allowance.remove'))}</button></span>` +
      `</div>`).join('');
    const list = (profile.weeklyAllowances || []).length
      ? `<div class="hz-rows" role="table" aria-label="${esc(text('kids.allowance.title'))}" style="--cols:minmax(0,1.6fr) 90px auto;--cols-phone:minmax(0,1fr) auto auto">
          <div class="hz-rows__head" role="row"><span role="columnheader">${esc(text('kids.allowance.title'))}</span><span role="columnheader">${esc(text('kids.allowance.amount.label'))}</span><span role="columnheader"></span></div>
          ${rows}
        </div>`
      : `<p class="small hz-muted" style="margin:0">${esc(text('kids.allowance.empty'))}</p>`;
    const options = WEEKDAYS.map(day => `<option value="${day}"${Number(draft.allowanceWeekday) === day ? ' selected' : ''}>${esc(weekdayShort(day))}</option>`).join('');
    return `<div style="border-top:1px solid var(--line);padding-top:10px;display:flex;flex-direction:column;gap:8px">
      ${list}
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
        <label class="hz-field" style="min-width:110px"><span class="hz-label">${esc(text('kids.allowance.amount.label'))}</span>
          <input class="hz-input" type="text" inputmode="decimal" data-kids-input="allowanceAmount:${esc(pid)}" value="${esc(draft.allowanceAmount)}" placeholder="20"></label>
        <label class="hz-field" style="min-width:96px"><span class="hz-label">${esc(text('kids.allowance.weekday.label'))}</span>
          <select class="hz-select" data-kids-select="allowanceWeekday:${esc(pid)}">${options}</select></label>
        <label class="hz-field" style="min-width:140px;flex:1"><span class="hz-label">${esc(text('kids.allowance.name.label'))}</span>
          <input class="hz-input" type="text" maxlength="40" data-kids-input="allowanceLabel:${esc(pid)}" value="${esc(draft.allowanceLabel)}"></label>
        <button class="hz-btn hz-btn--secondary" type="button" data-kids-allowance-add="${esc(pid)}"${busy() ? ' disabled' : ''}>${esc(text('kids.allowance.add'))}</button>
      </div>
    </div>`;
  }

  function goalBlock(profile) {
    const pid = profile.id;
    const draft = draftOf(pid);
    const goal = profile.savingGoal;
    // 三个数：已存（整数分合计）/ 目标 / 还差（目标−已存，超额显示 0，不出负数）。
    const progress = goal
      ? (() => {
        const targetCents = toCents(goal.targetAmount);
        const savedCents = savedCentsOf(pid);
        const remainingCents = Math.max(0, targetCents - savedCents);
        return `<p class="small" style="margin:0" data-kids-goal-progress="${esc(pid)}">${esc(text('kids.goal.progress', {
          saved: cny(savedCents),
          target: cny(targetCents),
          remaining: cny(remainingCents),
        }))}${goal.label ? ` · ${esc(goal.label)}` : ''}</p>`;
      })()
      : `<p class="small hz-muted" style="margin:0">${esc(text('kids.goal.empty'))}</p>`;
    const clearButton = goal
      ? `<button class="hz-textbtn" type="button" data-kids-goal-clear="${esc(pid)}"${busy() ? ' disabled' : ''}>${esc(text('kids.goal.clear'))}</button>` : '';
    return `<div style="border-top:1px solid var(--line);padding-top:10px;display:flex;flex-direction:column;gap:8px">
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <span class="hz-label" style="margin:0">${esc(text('kids.goal.title'))}</span>${clearButton}
      </div>
      ${progress}
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
        <label class="hz-field" style="min-width:120px"><span class="hz-label">${esc(text('kids.goal.target.label'))}</span>
          <input class="hz-input" type="text" inputmode="decimal" data-kids-input="goalTarget:${esc(pid)}" value="${esc(draft.goalTarget)}" placeholder="100"></label>
        <label class="hz-field" style="min-width:140px;flex:1"><span class="hz-label">${esc(text('kids.goal.name.label'))}</span>
          <input class="hz-input" type="text" maxlength="40" data-kids-input="goalLabel:${esc(pid)}" value="${esc(draft.goalLabel)}"></label>
        <button class="hz-btn hz-btn--secondary" type="button" data-kids-goal-save="${esc(pid)}"${busy() ? ' disabled' : ''}>${esc(text('kids.goal.save'))}</button>
      </div>
    </div>`;
  }

  function savingsBlock(profile) {
    const pid = profile.id;
    const draft = draftOf(pid);
    const rows = savingsOf(pid).map(record => `<div class="hz-rows__row" role="row" data-kids-saving="${esc(record.id)}">` +
      `<span role="cell">${esc(record.date || '')}${record.note ? ` · ${esc(record.note)}` : ''}</span>` +
      `<span role="cell">${amountCell(cny(toCents(record.amount)))}</span>` +
      `</div>`).join('');
    const list = savingsOf(pid).length
      ? `<div class="hz-rows" role="table" aria-label="${esc(text('kids.savings.title'))}" style="--cols:minmax(0,2fr) 90px;--cols-phone:minmax(0,1fr) auto">
          <div class="hz-rows__head" role="row"><span role="columnheader">${esc(text('kids.savings.title'))}</span><span role="columnheader">${esc(text('kids.savings.amount.label'))}</span></div>
          ${rows}
        </div>`
      : `<p class="small hz-muted" style="margin:0">${esc(text('kids.savings.empty'))}</p>`;
    return `<div style="border-top:1px solid var(--line);padding-top:10px;display:flex;flex-direction:column;gap:8px">
      ${list}
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
        <label class="hz-field" style="min-width:110px"><span class="hz-label">${esc(text('kids.savings.amount.label'))}</span>
          <input class="hz-input" type="text" inputmode="decimal" data-kids-input="savingAmount:${esc(pid)}" value="${esc(draft.savingAmount)}" placeholder="10"></label>
        <label class="hz-field" style="min-width:140px;flex:1"><span class="hz-label">${esc(text('kids.savings.note.label'))}</span>
          <input class="hz-input" type="text" maxlength="200" data-kids-input="savingNote:${esc(pid)}" value="${esc(draft.savingNote)}"></label>
        <label class="hz-field" style="min-width:130px"><span class="hz-label">${esc(text('kids.savings.date.label'))}</span>
          <input class="hz-input" type="date" data-kids-input="savingDate:${esc(pid)}" value="${esc(draft.savingDate)}"></label>
        <button class="hz-btn hz-btn--secondary" type="button" data-kids-saving-add="${esc(pid)}"${busy() ? ' disabled' : ''}>${esc(text('kids.savings.add'))}</button>
      </div>
    </div>`;
  }

  function requestRow(request, profileId) {
    const decided = request.status !== 'pending';
    const statusLabel = text(decided ? `kids.requests.${request.status === 'half' ? 'half' : request.status}` : 'kids.requests.pending');
    const decidedBadge = decided
      ? `<span class="small hz-muted">${esc(text('kids.requests.locked'))}${request.decidedAmount != null ? ' ' + esc(text('kids.requests.decided.amount', { amount: cny(toCents(request.decidedAmount)) })) : ''}</span>`
      : `<span style="display:flex;gap:6px;flex-wrap:wrap">
          ${OUTCOMES.map(outcome => `<button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-kids-decide="${esc(request.id)}" data-kids-outcome="${outcome}"${busy() ? ' disabled' : ''}>${esc(text(`kids.requests.${outcome === 'approved' ? 'approve' : outcome === 'half' ? 'halfapprove' : 'reject'}`))}</button>`).join('')}
        </span>`;
    return `<div class="hz-rows__row" role="row" data-kids-request="${esc(request.id)}"${decided ? ' data-kids-request-locked="1"' : ''} style="${decided ? 'opacity:.72' : ''}">` +
      `<span role="cell">${amountCell(cny(toCents(request.amount)))}${request.note ? ` · ${esc(request.note)}` : ''} ${statusBadge(statusLabel)}</span>` +
      `<span role="cell" style="flex-direction:column;align-items:flex-end;gap:4px">${decidedBadge}</span>` +
      `</div>`;
  }

  function requestsBlock(profile) {
    const pid = profile.id;
    const draft = draftOf(pid);
    const rows = requestsOf(pid).map(request => requestRow(request, pid)).join('');
    const list = requestsOf(pid).length
      ? `<div class="hz-rows" role="table" aria-label="${esc(text('kids.requests.title'))}" style="--cols:minmax(0,1.4fr) auto;--cols-phone:minmax(0,1fr) auto">
          <div class="hz-rows__head" role="row"><span role="columnheader">${esc(text('kids.requests.title'))}</span><span role="columnheader"></span></div>
          ${rows}
        </div>`
      : `<p class="small hz-muted" style="margin:0">${esc(text('kids.requests.empty'))}</p>`;
    return `<div style="border-top:1px solid var(--line);padding-top:10px;display:flex;flex-direction:column;gap:8px">
      ${list}
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
        <label class="hz-field" style="min-width:110px"><span class="hz-label">${esc(text('kids.requests.amount.label'))}</span>
          <input class="hz-input" type="text" inputmode="decimal" data-kids-input="requestAmount:${esc(pid)}" value="${esc(draft.requestAmount)}" placeholder="50"></label>
        <label class="hz-field" style="min-width:140px;flex:1"><span class="hz-label">${esc(text('kids.requests.note.label'))}</span>
          <input class="hz-input" type="text" maxlength="200" data-kids-input="requestNote:${esc(pid)}" value="${esc(draft.requestNote)}"></label>
        <button class="hz-btn hz-btn--secondary" type="button" data-kids-request-add="${esc(pid)}"${busy() ? ' disabled' : ''}>${esc(text('kids.requests.add'))}</button>
      </div>
      <span class="small hz-muted">${esc(text('kids.requests.recordnote'))}</span>
    </div>`;
  }

  function profileCard(profile, index) {
    const pid = profile.id;
    const note = local.notice[pid] || {};
    return `<section class="hz-card" data-kids-card="${esc(pid)}" aria-labelledby="kidsCardH${index}" style="display:flex;flex-direction:column;gap:10px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <h3 class="title-sm" id="kidsCardH${index}" style="margin:0">${esc(profile.name)}</h3>
        <span class="small hz-muted">rev ${esc(profile.revision)}</span>
      </div>
      ${note.ok ? `<span class="hz-status hz-status--ok" role="status" data-kids-ok="${esc(pid)}">${esc(note.ok)}</span>` : ''}
      ${note.error ? `<span class="qz-formerror" role="alert" data-kids-error="${esc(pid)}">${esc(note.error)}${note.conflict ? `<br>${esc(text('kids.conflict'))}` : ''}</span>` : ''}
      ${allowanceBlock(profile)}
      ${goalBlock(profile)}
      ${savingsBlock(profile)}
      ${requestsBlock(profile)}
    </section>`;
  }

  function createCard() {
    return `<section class="hz-card" data-kids-create aria-labelledby="kidsCreateH" style="display:flex;flex-direction:column;gap:10px">
      <h3 class="heading" id="kidsCreateH" style="margin:0;font-size:16px">${esc(text('kids.create.title'))}</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <label class="hz-field" style="min-width:180px;flex:1"><span class="hz-label">${esc(text('kids.create.name.label'))}</span>
          <input class="hz-input" id="kidsNewName" maxlength="40" value="${esc(local.createDraft)}" placeholder="${esc(text('kids.create.name.placeholder'))}"></label>
        <button class="hz-btn hz-btn--primary" type="button" id="kidsCreateBtn"${busy() ? ' disabled' : ''}>${busy() ? esc(text('kids.creating')) : esc(text('kids.create.btn'))}</button>
      </div>
      ${local.createNotice ? `<span class="hz-status hz-status--ok" role="status" data-kids-create-ok>${esc(local.createNotice)}</span>` : ''}
      ${local.createError ? `<span class="qz-formerror" role="alert" data-kids-create-error>${esc(local.createError)}</span>` : ''}
    </section>`;
  }

  function listBlock() {
    if (local.loading) return `<div class="qz-empty" data-kids-loading>${esc(text('kids.loading'))}</div>`;
    if (local.loadError) {
      return `<section class="hz-card" data-kids-error-block style="display:flex;flex-direction:column;gap:10px">
        <p class="qz-formerror" role="alert" style="margin:0">${esc(text('kids.load.error', { message: local.loadError }))}</p>
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="kidsRetryBtn">${esc(text('kids.retry'))}</button>
      </section>`;
    }
    const profiles = Array.isArray(local.profiles) ? local.profiles : [];
    if (!profiles.length) return `<div class="qz-empty" data-kids-empty>${esc(text('kids.empty'))}</div>`;
    return `<div style="display:flex;flex-direction:column;gap:16px" data-kids-list>${profiles.map(profileCard).join('')}</div>`;
  }

  function paint() {
    if (disposed || !container) return;
    const unavailable = cloudUnavailable() || !fetchAvailable();
    const head = `<div style="display:flex;flex-direction:column;gap:6px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <h2 class="heading" style="margin:0">${esc(text('kids.title'))}</h2>
          ${statusBadge('private')}
        </div>
        <span class="small hz-muted">${esc(text('kids.subtitle'))}</span>
        <span class="small hz-muted" style="display:flex;gap:8px"><span class="hz-i hz-i--lock hz-i--sm" aria-hidden="true" style="margin-top:3px"></span>${esc(text('kids.privacy'))}</span>
      </div>`;
    if (unavailable) {
      container.innerHTML = `<section class="hz-card hz-card--sunken" data-family-kids style="display:flex;flex-direction:column;gap:8px">
        ${head}
        <div class="qz-empty" data-kids-unavailable>${esc(cloudUnavailable() ? text('kids.cloud') : text('kids.fetch.unavailable'))}</div>
      </section>`;
      return;
    }
    container.innerHTML = `<section class="hz-card hz-card--sunken" data-family-kids style="display:flex;flex-direction:column;gap:14px">
      ${head}
      ${createCard()}
      ${listBlock()}
    </section>`;
  }

  // ---------- 取数（loadSeq 竞态令牌：旧响应晚到一律丢弃；重读在途计入 busy） ----------
  async function load() {
    const token = ++loadSeq;
    if (cloudUnavailable() || !fetchAvailable()) {
      local.loading = false; local.loadError = null; local.fetchUnavailable = true; local.profiles = null;
      if (!isStale(token)) paint();
      return;
    }
    local.loading = true; local.loadError = null; local.fetchUnavailable = false;
    refreshing += 1;
    if (!isStale(token)) paint();
    let payload;
    try { payload = await apiFetch('/api/family-kids/profiles'); }
    catch (error) {
      refreshing -= 1;
      if (isStale(token)) return;
      local.loading = false;
      local.loadError = errorMessage(error);
      paint();
      return;
    }
    refreshing -= 1;
    if (isStale(token)) return;
    local.loading = false;
    local.profiles = Array.isArray((payload || {}).profiles) ? payload.profiles : [];
    local.savings = Array.isArray((payload || {}).savings) ? payload.savings : [];
    local.requests = Array.isArray((payload || {}).requests) ? payload.requests : [];
    paint();
  }

  // ---------- 写操作（在途禁用；晚到的旧响应不覆盖新状态；409 → 重读保留草稿） ----------
  // 返回 { result, failure, stale }；noticeTo 为档案 id 时由本函数统一写
  // 成功/失败/冲突提示，null 表示调用方自管提示（如创建卡）。
  async function runWrite({ token, op, apply, noticeTo }) {
    pendingOps.add(op);
    paint();
    let failure = null;
    let result = null;
    try { result = await apply(); }
    catch (error) { failure = error; }
    pendingOps.delete(op);
    if (isStale(token)) { paint(); return { result: null, failure, stale: true }; } // 晚到的旧操作：只刷新在途标记
    if (failure && noticeTo) {
      const note = local.notice[noticeTo] || (local.notice[noticeTo] = { ok: '', error: '', conflict: false });
      note.ok = '';
      note.error = text('kids.err.save', { message: errorMessage(failure) });
      note.conflict = false;
      if (failure && failure.status === 409) {
        note.conflict = true;            // 双语冲突提示（输入保留，绝不静默覆盖）
        note.error = errorMessage(failure);
        load();                           // 冲突 → 重读权威数据
      }
    }
    paint();
    return { result, failure, stale: false };
  }

  async function createProfile() {
    if (cloudUnavailable() || !fetchAvailable() || busy()) return;
    const name = String(local.createDraft || '').trim();
    if (!name || name.length > 40) { local.createError = text('kids.err.name'); local.createNotice = ''; paint(); return; }
    const token = loadSeq;
    const op = ++opSeq;
    local.createError = ''; local.createNotice = '';
    const { result, failure, stale } = await runWrite({
      token, op, noticeTo: null,
      apply: () => apiFetch('/api/family-kids/profiles', { method: 'POST', body: JSON.stringify({ name }) }),
    });
    if (stale) return; // 晚到的旧操作：不应用旧结果（与 family.js 写操作竞态纪律一致）
    if (failure) {
      local.createError = text('kids.err.create', { message: errorMessage(failure) });
      paint();
      return;
    }
    local.createDraft = '';
    local.createNotice = text('kids.create.success', { name: (result && result.name) || name });
    paint();
    load();
  }

  function profileById(pid) {
    return (Array.isArray(local.profiles) ? local.profiles : []).find(profile => profile.id === pid) || null;
  }
  function noteReset(pid) {
    local.notice[pid] = { ok: '', error: '', conflict: false };
    return local.notice[pid];
  }

  // PATCH 汇总：以权威快照构造完整档案补丁（expectedRevision = 当前 revision）。
  async function patchProfile(pid, buildBody, successKey) {
    const profile = profileById(pid);
    if (!profile) return null;
    const token = loadSeq;
    const op = ++opSeq;
    noteReset(pid);
    const { result } = await runWrite({
      token, op, noticeTo: pid,
      apply: () => apiFetch(`/api/family-kids/profiles/${encodeURIComponent(pid)}`, { method: 'PATCH', body: JSON.stringify(buildBody(profile)) }),
    });
    if (!result) return null;
    local.notice[pid].ok = text(successKey);
    paint();
    load();
    return result;
  }

  async function addAllowance(pid) {
    const draft = draftOf(pid);
    const amount = parseAmount(draft.allowanceAmount);
    if (amount === null) { noteReset(pid); local.notice[pid].error = text('kids.err.allowance.amount'); paint(); return; }
    const weekday = Number(draft.allowanceWeekday);
    if (!WEEKDAYS.includes(weekday)) { noteReset(pid); local.notice[pid].error = text('kids.err.weekday'); paint(); return; }
    const result = await patchProfile(pid, profile => ({
      name: profile.name,
      weeklyAllowances: [
        ...(profile.weeklyAllowances || []).map(rule => ({ id: rule.id, amount: rule.amount, weekday: rule.weekday, label: rule.label || undefined })),
        { amount, weekday, label: draft.allowanceLabel.trim() || undefined },
      ],
      savingGoal: profile.savingGoal,
      expectedRevision: profile.revision,
    }), 'kids.allowance.success');
    if (result) { draft.allowanceAmount = ''; draft.allowanceLabel = ''; }
  }

  async function removeAllowance(pid, ruleId) {
    const profile = profileById(pid);
    if (!profile) return;
    await patchProfile(pid, current => ({
      name: current.name,
      weeklyAllowances: (current.weeklyAllowances || []).filter(rule => rule.id !== ruleId),
      savingGoal: current.savingGoal,
      expectedRevision: current.revision,
    }), 'kids.allowance.success');
  }

  async function saveGoal(pid) {
    const draft = draftOf(pid);
    const amount = parseAmount(draft.goalTarget);
    if (amount === null) { noteReset(pid); local.notice[pid].error = text('kids.err.goal.amount'); paint(); return; }
    const result = await patchProfile(pid, profile => ({
      name: profile.name,
      weeklyAllowances: profile.weeklyAllowances,
      savingGoal: { label: draft.goalLabel.trim() || undefined, targetAmount: amount },
      expectedRevision: profile.revision,
    }), 'kids.goal.success');
    if (result) { draft.goalTarget = ''; draft.goalLabel = ''; }
  }

  async function clearGoal(pid) {
    await patchProfile(pid, profile => ({
      name: profile.name,
      weeklyAllowances: profile.weeklyAllowances,
      savingGoal: null,
      expectedRevision: profile.revision,
    }), 'kids.goal.success');
  }

  async function addSaving(pid) {
    const draft = draftOf(pid);
    const amount = parseAmount(draft.savingAmount);
    if (amount === null) { noteReset(pid); local.notice[pid].error = text('kids.err.savings.amount'); paint(); return; }
    const profile = profileById(pid);
    if (!profile) return;
    const token = loadSeq;
    const op = ++opSeq;
    noteReset(pid);
    const { result } = await runWrite({
      token, op, noticeTo: pid,
      apply: () => apiFetch(`/api/family-kids/profiles/${encodeURIComponent(pid)}/savings`, {
        method: 'POST',
        body: JSON.stringify({ amount, note: draft.savingNote.trim() || undefined, date: draft.savingDate || undefined }),
      }),
    });
    if (!result) return;
    local.notice[pid].ok = text('kids.savings.success');
    draft.savingAmount = ''; draft.savingNote = '';
    paint();
    load();
  }

  async function addRequest(pid) {
    const draft = draftOf(pid);
    const amount = parseAmount(draft.requestAmount);
    if (amount === null) { noteReset(pid); local.notice[pid].error = text('kids.err.requests.amount'); paint(); return; }
    const profile = profileById(pid);
    if (!profile) return;
    const token = loadSeq;
    const op = ++opSeq;
    noteReset(pid);
    const { result } = await runWrite({
      token, op, noticeTo: pid,
      apply: () => apiFetch(`/api/family-kids/profiles/${encodeURIComponent(pid)}/requests`, {
        method: 'POST',
        body: JSON.stringify({ amount, note: draft.requestNote.trim() || undefined }),
      }),
    });
    if (!result) return;
    local.notice[pid].ok = text('kids.requests.success');
    draft.requestAmount = ''; draft.requestNote = '';
    paint();
    load();
  }

  async function decide(requestId, outcome) {
    if (!OUTCOMES.includes(outcome)) return;
    const request = (local.requests || []).find(item => item.id === requestId);
    if (!request) return;
    if (request.status !== 'pending') return; // 已决定：客户端锁定（服务端兜底 exactly once）
    if (local.decidingOp[requestId] != null) return; // 防重复提交
    const pid = request.profileId;
    const token = loadSeq;
    const op = ++opSeq;
    local.decidingOp[requestId] = op;
    noteReset(pid);
    const { result } = await runWrite({
      token, op, noticeTo: pid,
      apply: () => apiFetch(`/api/family-kids/requests/${encodeURIComponent(requestId)}/decision`, {
        method: 'POST',
        body: JSON.stringify({ outcome, expectedRevision: request.revision }),
      }),
    });
    delete local.decidingOp[requestId];
    if (!result) return;
    local.notice[pid].ok = text(`kids.requests.${result.status === 'half' ? 'half' : result.status}`);
    paint();
    load();
  }

  // ---------- 事件委托（绑在本模块容器上；render 重建容器时随旧容器一起摘除） ----------
  function onClick(event) {
    if (disposed) return;
    const target = event && event.target;
    if (!target) return;
    const button = target.closest ? target.closest('button') : (target.tagName === 'BUTTON' ? target : null);
    if (!button || button.disabled) return;
    if (button.id === 'kidsCreateBtn') return void createProfile();
    if (button.id === 'kidsRetryBtn') return void load();
    const dataset = button.dataset || {};
    if (dataset.kidsAllowanceAdd) return void addAllowance(dataset.kidsAllowanceAdd);
    if (dataset.kidsAllowanceRemove) {
      const [pid, ruleId] = String(dataset.kidsAllowanceRemove).split(':');
      return void removeAllowance(pid, ruleId);
    }
    if (dataset.kidsGoalSave) return void saveGoal(dataset.kidsGoalSave);
    if (dataset.kidsGoalClear) return void clearGoal(dataset.kidsGoalClear);
    if (dataset.kidsSavingAdd) return void addSaving(dataset.kidsSavingAdd);
    if (dataset.kidsRequestAdd) return void addRequest(dataset.kidsRequestAdd);
    if (dataset.kidsDecide) return void decide(dataset.kidsDecide, dataset.kidsOutcome);
  }
  function onInput(event) {
    if (disposed) return;
    const target = event && event.target;
    if (!target) return;
    if (target.id === 'kidsNewName') { local.createDraft = target.value == null ? '' : String(target.value); return; }
    const slot = target.dataset && target.dataset.kidsInput;
    if (!slot) return;
    const at = slot.indexOf(':');
    const field = at >= 0 ? slot.slice(0, at) : slot;
    const pid = at >= 0 ? slot.slice(at + 1) : '';
    const draft = draftOf(pid);
    const value = target.value == null ? '' : String(target.value);
    if (field in draft) draft[field] = value;
  }
  function onChange(event) {
    if (disposed) return;
    const target = event && event.target;
    if (!target) return;
    const slot = target.dataset && target.dataset.kidsSelect;
    if (!slot) return;
    const at = slot.indexOf(':');
    const field = at >= 0 ? slot.slice(0, at) : slot;
    const pid = at >= 0 ? slot.slice(at + 1) : '';
    const draft = draftOf(pid);
    const value = Number(target.value);
    if (field === 'allowanceWeekday' && WEEKDAYS.includes(value)) draft.allowanceWeekday = value;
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
      teardown();
      const doc = typeof document === 'undefined' ? null : document;
      const hostEl = (root && typeof root.appendChild === 'function') ? root : null;
      if (!doc || !hostEl) return;
      // 本模块接管宿主节点（family.js 传入的专属空宿主）：清空既有子节点后
      // 挂自己的容器；重复 render 同样安全。
      try { hostEl.innerHTML = ''; } catch { /* 宿主非标准容器时尽力而为 */ }
      container = doc.createElement('div');
      container.id = 'familyKidsSection';
      container.setAttribute('data-family-kids-section', '');
      container.setAttribute('style', 'display:flex;flex-direction:column;gap:14px');
      hostEl.appendChild(container);
      bindContainer(container);
      paint();
      load();
    },
    dispose() {
      disposed = true;
      loadSeq += 1;   // 在途取数/写操作即刻作废
      pendingOps.clear();
      teardown();
    },
  };
}
