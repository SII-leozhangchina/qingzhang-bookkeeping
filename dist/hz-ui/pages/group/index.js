// =========================================================
// pages/group/index.js — Group 群组页 createPage 工厂（迁移手册 §1.3）
//
// 职责：createPage(context) → { id:'group', mount, render, unmount, hasDraft }。
//  - mount(root)：一次性绑定 #groupView root 委托（成员移除/支出删除/结清/
//    加支出/邀请/退出），同 view 不同 params（group A→B）只 render 不重复绑。
//  - render(params)：params.id 是路由参数（group 带群组 ID，路由规格 param 视图）；
//    权威来源 = 路由/store.runtime（§2 规则 3）；isStale() 防串页（§2 规则 6）。
//  - unmount()：清理监听；groupDetailCache（local）随实例丢弃。
//  - hasDraft()：弹层（openEditor 全屏表单）不属于路由切换范畴（手册 §2 规则 7），
//    本页 body 无内联表单，恒 false。
//
// 动作（hz-ui-app.js:3513-3613 弹层 + :4643-4686 点击分发迁入）：
//  groupNewPrompt / groupJoinPrompt / groupAddExpensePrompt / settle / remove /
//  leave / invite / deleteExpense —— API 请求体逐字保留（手册 §4.4：前端不得改
//  请求体）。
//
// §7 零相对依赖：不 import 兄弟模块；openEditor/askConfirm/toast/option 等
// 经 window.QingZhangHzAppRuntime（registry 桥）复用闭包实现，不重写。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
function runtime() { return host().QingZhangHzAppRuntime || {}; }
const $ = (selector) => (typeof document === 'undefined' ? null : document.querySelector(selector));
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
const t = (key, params) => host().QingZhangI18n.t(key, params);
const T = () => host().QingZhangI18n;
const GROUP_KIND_LABELS = { trip:'Trip', home:'Home', event:'Event', gift:'Gift', other:'Other' };
const initialsOf = text => String(text || 'U').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || 'U';
const option = (value, label, chosen) => { const R = runtime(); return R.option ? R.option(value, label, chosen) : `<option value="${esc(value)}"${value===chosen?' selected':''}>${esc(label)}</option>`; };

function setHidden(el, hidden) {
  if (!el) return;
  el.hidden = Boolean(hidden);
  el.classList.toggle('qz-hidden', Boolean(hidden));
}

export function createPage(context) {
  const store = context.store;
  const local = { groupDetailCache: null };
  let root = null;
  const cleanups = [];
  let disposed = false;
  let renderVersion = 0;
  let currentGroupId = null;

  function groupId() {
    // 路由参数优先（§2 规则 3）；兜底 store.runtime / 桥上的 groupCurrent。
    if (currentGroupId) return currentGroupId;
    const R = runtime();
    if (typeof R.groupCurrent === 'function') return R.groupCurrent();
    const holder = host().QingZhangHzAppRouter;
    return holder ? holder.groupCurrent || null : null;
  }
  function setGroupId(id) {
    currentGroupId = id || null;
    const actions = store.actions || {};
    if (typeof actions.setGroupMode === 'function') {
      const flags = store.getSyncFlags();
      const current = (typeof store.getGroupMode === 'function') ? store.getGroupMode() : null;
      const previous = current || {};
      actions.setGroupMode({ ...previous, current: id || null });
    }
    const R = runtime();
    if (typeof R.syncGroupRoute === 'function') R.syncGroupRoute(id);
  }
  function orgUserId() {
    const flags = store.getSyncFlags();
    const hostWindow = host();
    return flags.localDevMode ? (hostWindow.QingZhangLocalDevAuth?.currentUser()?.id || null) : (hostWindow.QingZhangAuth?.currentUser()?.id || null);
  }

  // ---------- 弹层动作（hz-ui-app.js:3513-3613 原样迁出；依赖经桥/适配层） ----------
  // Start a group 弹层：name / kind 下拉 / currency 下拉。
  function groupNewPrompt() {
    const R = runtime();
    R.openEditor(t('together.group.new'), `
      <label class="qz-field"><span class="qz-label">${t('together.group.name')}</span><input class="hz-input" name="name" maxlength="40" required placeholder="${esc(t('together.group.name.placeholder'))}"></label>
      <label class="qz-field"><span class="qz-label">${T().lang()==='en'?'Type':'类型'}</span><select class="hz-select" name="kind">${Object.entries(GROUP_KIND_LABELS).map(([k, label]) => option(k, label, 'trip')).join('')}</select></label>
      <label class="qz-field"><span class="qz-label">${t('entry.currency')}</span><select class="hz-select" name="currency">${['CNY','USD','EUR','HKD','JPY','GBP'].map(c => option(c, c, 'CNY')).join('')}</select></label>`, async fd => {
      const body = { name: String(fd.get('name') || '').trim(), kind: String(fd.get('kind') || ''), currency: String(fd.get('currency') || '') };
      const result = await context.groupFetch('/api/groups', { method: 'POST', body: JSON.stringify(body) });
      setGroupId(result.id);
      R.toast && R.toast(t('together.group.created', {name: result.name, code: result.inviteCode}));
      context.navigate({ view: 'group', params: { id: result.id } });
    });
  }
  // Join with a code 弹层：6 位码。
  function groupJoinPrompt() {
    const R = runtime();
    R.openEditor(t('together.join'), `
      <label class="qz-field"><span class="qz-label">${t('together.group.invitecode')}</span><input class="hz-input" name="code" maxlength="6" required inputmode="numeric" placeholder="${esc(t('together.group.invitecode.placeholder'))}"></label>`, async fd => {
      const result = await context.groupFetch('/api/groups/join-with-code', { method: 'POST', body: JSON.stringify({ code: String(fd.get('code') || '').trim() }) });
      setGroupId(result.groupId);
      R.toast && R.toast(t('together.group.joined', {name: result.name}));
      context.navigate({ view: 'group', params: { id: result.groupId } });
    });
  }
  // Add expense 弹层：金额 / 描述 / paid_by 下拉 / split 模式三选（hz-seg）/ even 勾选 / shares 正整数 / exact 每人金额。
  function groupAddExpensePrompt() {
    const R = runtime();
    const detail = local.groupDetailCache;
    if (!detail) return;
    const members = (detail.members || []).filter(m => m.status === 'active');
    const me = orgUserId();
    const memberOptions = members.map(m => option(m.userId, m.email, me || members[0]?.userId || '')).join('');
    const memberRows = mode => members.map(m => `
      <label class="qz-checkrow" data-group-split-row="${esc(m.userId)}">
        ${mode === 'even' ? `<input class="hz-check" type="checkbox" name="evenMembers" value="${esc(m.userId)}" checked>` : ''}
        ${mode === 'shares' ? `<input class="hz-input" name="share_${esc(m.userId)}" type="number" min="1" step="1" style="max-width:90px" placeholder="份额">` : ''}
        ${mode === 'exact' ? `<input class="hz-input" name="amount_${esc(m.userId)}" type="number" min="0.01" step="0.01" style="max-width:120px" placeholder="0.00">` : ''}
        <span class="small">${esc(m.email)}</span>
      </label>`).join('');
    R.openEditor(t('together.group.expense'), `
      <label class="qz-field"><span class="qz-label">${esc(t('together.group.amount', {currency: detail.currency || 'CNY'}))}</span><input class="hz-input" name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00"></label>
      <label class="qz-field"><span class="qz-label">${t('together.group.description')}</span><input class="hz-input" name="description" maxlength="80" required placeholder="${esc(t('together.group.description.placeholder'))}"></label>
      <div class="qz-formgrid">
        <label class="qz-field"><span class="qz-label">${t('together.group.payer')}</span><select class="hz-select" name="paid_by">${memberOptions}</select></label>
        <label class="qz-field"><span class="qz-label">${t('entry.date')}</span><input class="hz-input" name="date" type="date" required value="${esc(today())}"></label>
      </div>
      <div class="hz-field"><span class="hz-label">${T().lang()==='en'?'Split mode':'分摊方式'}</span>
        <div class="hz-seg" role="radiogroup" aria-label="${T().lang()==='en'?'Split mode':'分摊方式'}">
          <label><input type="radio" name="splitMode" value="even" checked><span class="hz-seg__item">${t('together.group.split.equal')}</span></label>
          <label><input type="radio" name="splitMode" value="shares"><span class="hz-seg__item">${t('together.group.split.share')}</span></label>
          <label><input type="radio" name="splitMode" value="exact"><span class="hz-seg__item">${t('together.group.split.amount')}</span></label>
        </div></div>
      <div class="qz-field" id="groupEvenSection"><span class="hz-label">${t('together.group.participants')}</span>
        <div class="qz-viewbody" style="gap:8px">${memberRows('even')}</div></div>
      <div class="qz-field qz-hidden" id="groupSharesSection"><span class="hz-label">${t('together.group.shareint')}</span>
        <div class="qz-viewbody" style="gap:8px">${memberRows('shares')}</div></div>
      <div class="qz-field qz-hidden" id="groupExactSection"><span class="hz-label">${t('together.group.amounteach')}</span>
        <div class="qz-viewbody" style="gap:8px">${memberRows('exact')}</div></div>`, async fd => {
      const mode = String(fd.get('splitMode') || 'even');
      const amount = String(fd.get('amount') || '').trim();
      const amountCents = host().QingZhangGroupSettle.toCents(amount);
      if (amountCents === null || amountCents <= 0) throw Error(t('together.group.invalidamount'));
      let split;
      if (mode === 'even') {
        const chosen = fd.getAll('evenMembers').map(String);
        if (!chosen.length) throw Error(t('together.group.keeppayer'));
        split = { members: chosen };
      } else if (mode === 'shares') {
        const shares = {};
        for (const m of members) {
          const raw = String(fd.get(`share_${m.userId}`) || '').trim();
          if (raw) shares[m.userId] = Number(raw);
        }
        if (!Object.keys(shares).length) throw Error(t('together.group.needshare'));
        split = { shares };
      } else {
        const amounts = {};
        for (const m of members) {
          const raw = String(fd.get(`amount_${m.userId}`) || '').trim();
          if (raw) amounts[m.userId] = raw;
        }
        split = { amounts };
      }
      await context.groupFetch(`/api/groups/${groupId()}/expenses`, { method: 'POST', body: JSON.stringify({
        paid_by: String(fd.get('paid_by') || ''), description: String(fd.get('description') || '').trim(),
        amount, date: String(fd.get('date') || ''), split_mode: mode, split,
      }) });
      R.toast && R.toast(t('together.group.expensesaved'));
      await instance.render({ id: groupId() });
    });
    // 分摊模式切换：三段输入区互斥显示（弹层内事件，渲染后绑定）。
    const fields = $('#editorFields');
    const syncSections = () => {
      const mode = fields.querySelector('input[name="splitMode"]:checked')?.value || 'even';
      const even = fields.querySelector('#groupEvenSection'), shares = fields.querySelector('#groupSharesSection'), exact = fields.querySelector('#groupExactSection');
      if (even) setHidden(even, mode !== 'even');
      if (shares) setHidden(shares, mode !== 'shares');
      if (exact) setHidden(exact, mode !== 'exact');
    };
    fields?.querySelectorAll('input[name="splitMode"]').forEach(radio => radio.addEventListener('change', syncSections));
    syncSections();
  }

  // ---------- 页面根委托（hz-ui-app.js:4643-4686 Group 域迁入） ----------
  async function onClick(event) {
    const button = event.target.closest('button, [data-view], a[data-view]');
    if (!button) return;
    if (root && !root.contains(button)) return;
    const d = button.dataset;
    const R = runtime();
    const id = groupId();
    try {
      if (d.groupSettleIndex !== undefined) {
        const transfer = local.groupDetailCache?.settlePath?.[Number(d.groupSettleIndex)];
        if (!transfer) return;
        await context.groupFetch(`/api/groups/${id}/settle`, { method: 'POST', body: JSON.stringify({ from: transfer.from, to: transfer.to, amount: String(transfer.amount) }) });
        R.toast && R.toast(t('together.settled'));
        await instance.render({ id });
        return;
      }
      if (d.groupDelExpense) {
        const expense = (local.groupDetailCache?.expenses || []).find(e => e.id === d.groupDelExpense);
        R.askConfirm(t('together.group.deleteexpense'), T().lang()==='en'?`Delete “${expense?.description || 'this expense'}”? Splits and balances update with it.`:`确认删除「${expense?.description || '这笔支出'}」？分摊与净额会随之更新。`, async () => {
          await context.groupFetch(`/api/groups/${id}/expenses/${d.groupDelExpense}`, { method: 'DELETE' });
          R.toast && R.toast(t('together.group.expensedeleted'));
          await instance.render({ id });
        });
        return;
      }
      if (d.groupRemove) {
        const member = (local.groupDetailCache?.members || []).find(m => m.userId === d.groupRemove);
        R.askConfirm(t('org.members.remove'), T().lang()==='en'?`Removes ${member?.email || 'this member'} from the group along with their expenses and settlements.`:`将把 ${member?.email || '该成员'} 移出群组，其名下支出与结款记录一并删除。`, async () => {
          await context.groupFetch(`/api/groups/${id}/remove-member`, { method: 'POST', body: JSON.stringify({ userId: d.groupRemove }) });
          await instance.render({ id });
        });
        return;
      }
      if (button.id === 'groupAddBtn') return groupAddExpensePrompt();
      if (button.id === 'groupInviteBtn') {
        R.openEditor(t('org.members.invite'), `<label class="qz-field"><span class="qz-label">${T().lang()==='en'?'Their email':'对方邮箱'}</span><input class="hz-input" name="email" type="email" required placeholder="member@example.com"></label>`, async fd => {
          await context.groupFetch(`/api/groups/${id}/invite`, { method: 'POST', body: JSON.stringify({ email: String(fd.get('email')) }) });
          R.toast && R.toast(t('org.members.invited.together') || (T().lang()==='en'?'Invitation sent; it shows on the Together page after they sign in':'邀请已发送，对方登录后会在 Together 页看到'));
          await instance.render({ id });
        });
        return;
      }
      if (button.id === 'groupLeaveBtn') {
        R.askConfirm(t('together.group.leave'), t('org.removewarning'), async () => {
          await context.groupFetch(`/api/groups/${id}/leave`, { method: 'POST' });
          setGroupId(null);
          context.navigate({ view: 'together', params: {} });
        });
        return;
      }
    } catch (error) {
      R.toast && R.toast(String(error && error.message || error));
    }
  }

  function mount(rootEl) {
    root = rootEl && rootEl.id === 'groupView' ? rootEl : $('#groupView');
    if (!root) return [];
    root.addEventListener('click', onClick);
    cleanups.push(() => { root.removeEventListener('click', onClick); });
    // 页面动作经桥暴露（together 页的建组/加入码弹层属本页，闭包钩子
    // renderTogether/renderGroup 由 HzUI 门面继续转发到页面实例）。
    const R = runtime();
    R.groupNewPrompt = groupNewPrompt;
    R.groupJoinPrompt = groupJoinPrompt;
    cleanups.push(() => { if (R.groupNewPrompt === groupNewPrompt) delete R.groupNewPrompt; if (R.groupJoinPrompt === groupJoinPrompt) delete R.groupJoinPrompt; });
    return cleanups;
  }

  async function render(params) {
    const version = ++renderVersion;
    const isStale = () => version !== renderVersion || disposed;
    if (params && params.id !== undefined) { currentGroupId = params.id || null; setGroupId(params.id || null); }
    const renderGroup = runtime().renderGroupPage || null;
    const renderContext = {
      store,
      local,
      groupId: groupId(),
      groupFetch: context.groupFetch,
      isStale,
    };
    if (typeof renderGroup === 'function') await renderGroup(renderContext);
  }

  function unmount() {
    disposed = true;
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
    local.groupDetailCache = null;
    root = null;
    currentGroupId = null;
  }

  function hasDraft() { return false; }

  const instance = { id: 'group', mount, render, unmount, hasDraft, local, groupNewPrompt, groupJoinPrompt };
  return instance;
}

// registry 桥注册：真实页面工厂在此导出，供 registry 装配。
export { createPage as createGroupPage };
