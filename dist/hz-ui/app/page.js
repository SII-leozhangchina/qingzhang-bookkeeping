// =========================================================
// app/page.js — createPage 挂载协议（迁移手册 §1.3）
//
// 统一工厂签名：createPage(context) → { id, mount, render, unmount, hasDraft }。
//  - mount(root)：一次性绑定（页面根事件委托），返回 cleanup 列表。
//  - render(params)：params = { id?, tab?, return? } 路由参数；同步渲染或
//    启动带版本号的异步渲染。
//  - unmount()：disposed=true + 执行 cleanup（可清理监听）。
//  - hasDraft()：路由切换前的表单草稿保护（§2 规则 7），默认 false。
//
// 版本标识防串页（§2 规则 6）：render 入口 ++renderVersion，所有 await 之后
// 检查 version !== renderVersion || disposed 则丢弃结果。本文件提供
// createPage 工厂与 guardPage 辅助，各页面模块直接复用。
//
// §7 零相对依赖规则：本文件不 import 兄弟模块；全部依赖经 context 参数注入。
// =========================================================

export function createPageFactory(id) {
  // createPageFactory('transactions') → createPage(context) 的部分应用。
  return function bindPage(definition) {
    return function createPage(context) {
      const cleanups = [];
      let disposed = false;
      let renderVersion = 0;
      const local = definition.createLocal ? definition.createLocal() : {};

      function mount(root) {
        if (definition.mount) {
          const cleanup = definition.mount({ ...context, root, local, page: api });
          if (Array.isArray(cleanup)) cleanups.push(...cleanup.filter(Boolean));
          else if (typeof cleanup === 'function') cleanups.push(cleanup);
        }
        return api;
      }
      function render(params) {
        const version = ++renderVersion;
        return definition.render({ ...context, root: null, local, page: api, params: params || {}, version, isStale: () => version !== renderVersion || disposed });
      }
      function unmount() {
        disposed = true;
        while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
      }
      function hasDraft() {
        return definition.hasDraft ? Boolean(definition.hasDraft({ local, context })) : false;
      }
      const api = { id, mount, render, unmount, hasDraft, get disposed() { return disposed; } };
      return api;
    };
  };
}

// 兼容包装（本批次）：旧 renderXxx 仍在 hz-ui-app.js 闭包内运行时，
// 页面注册表先指向「闭包 renderer 的薄包装」——render 即调用旧函数，
// 无 mount/unmount 绑定（旧绑定由闭包 bindUi 一次性完成）。页面批次逐步
// 替换为真正的 createPage 实现（本文件协议不变）。
export function createLegacyCompatPage(id, renderFnName) {
  return function createPage() {
    let params = {};
    return {
      id,
      mount() { return null; },
      render(next) { params = next || {}; },
      unmount() {},
      hasDraft: () => false,
      legacyRender: renderFnName,
      get params() { return params; },
    };
  };
}
