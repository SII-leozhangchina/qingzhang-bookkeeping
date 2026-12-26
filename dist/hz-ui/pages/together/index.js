// =========================================================
// pages/together/index.js — Together 页 createPage 工厂（迁移手册 §1.3）
//
// 职责：createPage(context) → { id:'together', mount, render, unmount, hasDraft }。
//  - mount(root)：一次性绑定 #togetherBody 上的点击/变更委托（同 view 重渲染
//    不重复绑定；root 是 #togetherView section，由 controller 首次 onNavigate 时
//    调用一次并记住 __mounted）。
//  - render(params)：context.isStale() 防串页（§2 规则 6）。
//  - unmount()：清理 root 上的事件监听与 document 级兜底（防泄漏）。
//  - hasDraft()：本页无表单草稿，恒 false。
//
// 事件（hz-ui-app.js:4632-4684 中 Together 域 + 页头按钮）：
//  - data-view="organizations" 卡片：走 context.navigate（手册：switchView 调用
//    一律换成 navigate；本页出现的目标视图仅 organizations）。
//  - data-group-open → group 页（带 id 路由参数）。
//  - data-group-new / togetherNewBtn → groupNewPrompt（group 页动作）。
//  - data-group-accept / data-group-decline → 本页动作。
//  - togetherJoinBtn → groupJoinPrompt（group 页动作）。
//
// §7 零相对依赖：不 import 兄弟模块；页面经 window.QingZhangHzAppRuntime
// （registry 桥）取闭包仍托管的渲染/弹窗原语与 group 页动作。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
function runtime() { return host().QingZhangHzAppRuntime || {}; }
const $ = (selector) => (typeof document === 'undefined' ? null : document.querySelector(selector));
function setHidden(el, hidden) {
  if (!el) return;
  el.hidden = Boolean(hidden);
  el.classList.toggle('qz-hidden', Boolean(hidden));
}

export function createPage(context) {
  const local = {};
  const store = context.store;
  let root = null;
  let boundBody = null;
  const cleanups = [];
  let disposed = false;
  let renderVersion = 0;

  // 页面根委托：handleAction（hz-ui-app.js:4632-4684 的 Together 域）。
  async function onClick(event) {
    const button = event.target.closest('button, [data-view], a[data-view]');
    if (!button) return;
    if (root && !root.contains(button)) return;
    const d = button.dataset;
    const R = runtime();
    try {
      if (d.view && d.view !== 'together') {
        if (d.view === 'organizations') {
          // 社区卡带 data-org-open：经路由 orgId 参数直达对应社区。
          // 壳级全局委托（actions-legacy handleShellAction）也认 data-view
          // 且会丢参数导航——stopPropagation 防止其覆盖本次带参导航。
          event.stopPropagation();
          const params = d.orgOpen ? { orgId: d.orgOpen } : {};
          return context.navigate({ view: 'organizations', params });
        }
        return;
      }
      if (d.groupOpen) {
        store.actions && store.actions.setGroupMode && store.actions.setGroupMode({ current: d.groupOpen });
        if (typeof R.syncGroupRoute === 'function') R.syncGroupRoute(d.groupOpen);
        return context.navigate({ view: 'group', params: { id: d.groupOpen } });
      }
      if (d.groupNew !== undefined && d.groupNew !== false) return context.groupNewPrompt();
      if (button.id === 'togetherNewBtn') return context.groupNewPrompt();
      if (d.groupAccept) {
        const groupFetch = context.groupFetch;
        await groupFetch(`/api/groups/${d.groupAccept}/join`, { method: 'POST', body: JSON.stringify({}) });
        store.actions && store.actions.setGroupMode && store.actions.setGroupMode({ current: d.groupAccept });
        if (typeof R.syncGroupRoute === 'function') R.syncGroupRoute(d.groupAccept);
        return instance.render({});
      }
      if (d.groupDecline) { await context.groupFetch(`/api/groups/${d.groupDecline}/decline`, { method: 'POST' }); return instance.render({}); }
      if (button.id === 'togetherJoinBtn') return context.groupJoinPrompt();
    } catch (error) {
      const body = $('#togetherBody');
      if (body && !disposed) {
        const notice = document.createElement('p');
        notice.className = 'qz-formerror';
        notice.setAttribute('role', 'alert');
        notice.textContent = String(error?.message || error);
        body.replaceChildren(notice);
      }
    }
  }

  function mount(rootEl) {
    root = rootEl && rootEl.id === 'togetherView' ? rootEl : $('#togetherView');
    if (!root) return [];
    const body = root.querySelector('#togetherBody') || $('#togetherBody');
    if (body && boundBody !== body) {
      boundBody = body;
      body.addEventListener('click', onClick);
      cleanups.push(() => { body.removeEventListener('click', onClick); });
    }
    // 页头 Join with a code / Start a group 在 togetherView 头部（不在 #togetherBody
    // 内）；挂 root 级兜底委托（root 含头+身，包含 body 事件，避免双触发：
    // body 命中时 stopPropagation 不需要——root.contains(body) 单链上两个监听
    // 会先后触发同一事件；改为只绑 root 一个监听，body 不单独绑）。
    if (boundBody) {
      const bodyCleanup = cleanups.pop();
      bodyCleanup();
      boundBody = null;
    }
    root.addEventListener('click', onClick);
    cleanups.push(() => { root.removeEventListener('click', onClick); });
    // Keep header actions in sync while the asynchronous list loads.
    const flags = store.getSyncFlags();
    for (const id of ['togetherJoinBtn', 'togetherNewBtn']) {
      const button = root.querySelector('#' + id);
      setHidden(button, !(flags.localDevMode || flags.syncMode === 'cloud'));
    }
    return cleanups;
  }

  async function render(params) {
    const version = ++renderVersion;
    const isStale = () => version !== renderVersion || disposed;
    const renderTogether = runtime().renderTogetherPage || null;
    const renderContext = {
      store,
      orgFetch: context.orgFetch,
      groupFetch: context.groupFetch,
      setGroupMode: next => {
        const actions = store.actions || {};
        if (typeof actions.setGroupMode === 'function') {
          const current = (store.getSyncFlags && typeof store.getGroupMode === 'function') ? store.getGroupMode() : null;
          const previous = current || {};
          actions.setGroupMode({ ...previous, ...(next || {}) });
          const badgeCounts = host().QingZhangHzAppPages?.groupMode;
          if (badgeCounts) Object.assign(badgeCounts, next);
        }
      },
      updateInboxBadge: () => context.updateInboxBadge?.(),
      isStale,
    };
    if (typeof renderTogether === 'function') await renderTogether(renderContext);
  }

  function unmount() {
    disposed = true;
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
    boundBody = null;
    root = null;
  }

  function hasDraft() { return false; }

  const instance = { id: 'together', mount, render, unmount, hasDraft, local };
  return instance;
}

// registry 桥注册（app/registry.js 经 window.QingZhangHzAppModules.registerPage
// 语义覆盖兼容包装）：真实页面工厂在此导出，供 registry 装配。
export { createPage as createTogetherPage };
